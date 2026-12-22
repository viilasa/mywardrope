import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase, BUCKET } from '../lib/supabase'
import { prepareImage } from '../lib/image'
import { analyzeItem } from '../lib/ai'
import { studioShot, StudioSkip, Cancelled } from '../lib/studio'
import { useToast } from '../components/Toaster'

const SIGN_SECONDS = 60 * 60 * 6

// A studio shot is stored as "<id>.studio.jpg" next to its untouched original "<id>.jpg",
// so the file name alone says whether a piece has a studio shot and where its original is.
const STUDIO_SUFFIX = '.studio.jpg'
export const isStudio = (item) => !!item?.image_path?.endsWith(STUDIO_SUFFIX)
const originalOf = (path) => (path.endsWith(STUDIO_SUFFIX) ? path.slice(0, -STUDIO_SUFFIX.length) + '.jpg' : null)
const studioOf = (path) => path.replace(/(\.studio)?\.jpg$/, STUDIO_SUFFIX)

export function useWardrobe(userId) {
  const [items, setItems] = useState([])
  const [urls, setUrls] = useState({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  const sign = useCallback(async (paths) => {
    if (!paths.length) return
    const { data } = await supabase.storage.from(BUCKET).createSignedUrls(paths, SIGN_SECONDS)
    if (!data) return
    setUrls((u) => {
      const next = { ...u }
      data.forEach((d) => { if (d.signedUrl && d.path) next[d.path] = d.signedUrl })
      return next
    })
  }, [])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      setLoading(true)
      const { data, error } = await supabase.from('items').select('*').order('created_at', { ascending: false })
      if (cancelled) return
      if (error) setError(error.message)
      else {
        setItems(data)
        await sign(data.map((i) => i.image_path))
      }
      setLoading(false)
    })()
    return () => { cancelled = true }
  }, [userId, sign])

  const upload = async (path, blob) => {
    const up = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg' })
    if (up.error) throw new Error(`Upload failed: ${up.error.message}`)
  }

  /** Try the studio treatment; returns null (keep the plain photo) if no garment could be cut out. */
  const tryStudio = async (file, onStage, signal) => {
    try {
      onStage?.('studio', null)
      const blob = await studioShot(file, { signal, onProgress: (p) => onStage?.('download', p) })
      return await prepareImage(blob, 1500)
    } catch (e) {
      if (e instanceof Cancelled) throw e
      console.warn('Studio shot skipped:', e)
      onStage?.('studio-skipped', e instanceof StudioSkip ? e.message : null)
      return null
    }
  }

  /**
   * Photo → (optional studio shot) → upload → AI tagging → DB row.
   * With studio on, the original photo is kept too so the studio shot can be undone.
   * Cancelling (signal) at any point removes anything already uploaded.
   */
  const addItem = useCallback(async (file, { studio = false, onStage, signal } = {}) => {
    const check = () => { if (signal?.aborted) throw new Cancelled('Cancelled') }
    const original = await prepareImage(file)
    check()
    const shot = studio ? await tryStudio(file, onStage, signal) : null
    check()
    const main = shot ?? original
    const id = crypto.randomUUID()
    const originalPath = `${userId}/${id}.jpg`
    const path = shot ? studioOf(originalPath) : originalPath
    const uploaded = []
    const cleanup = () => uploaded.length && supabase.storage.from(BUCKET).remove(uploaded)

    try {
      onStage?.('upload')
      await upload(originalPath, original.blob); uploaded.push(originalPath)
      check()
      if (shot) { await upload(path, shot.blob); uploaded.push(path) }
      check()

      onStage?.('ai')
      const tags = await analyzeItem(main.aiDataUrl)
      check()
      if (!tags.is_clothing) throw new Error("That doesn't look like a clothing item. Try a clearer photo.")

      const { is_clothing: _ignored, ...fields } = tags
      const { data, error } = await supabase.from('items')
        .insert({ ...fields, image_path: path }).select().single()
      if (error) throw new Error(error.message)

      setUrls((u) => ({ ...u, [path]: URL.createObjectURL(main.blob) }))
      setItems((prev) => [data, ...prev])
      return data
    } catch (e) {
      await cleanup()
      throw e
    }
  }, [userId])

  // ── Background job queue ──────────────────────────────────────────────
  // Lives here (not in a page) so photos keep processing while you switch tabs or edit other pieces.
  const [jobs, setJobs] = useState([])
  const { toast } = useToast()
  const toastRef = useRef(toast)
  toastRef.current = toast
  const queueRef = useRef([])
  const controllers = useRef(new Map())
  const running = useRef(false)
  const addItemRef = useRef(addItem)
  addItemRef.current = addItem

  const patchJob = (id, p) => setJobs((list) => list.map((j) => (j.id === id ? { ...j, ...p } : j)))
  const dropJob = useCallback((id) => {
    setJobs((list) => {
      const job = list.find((j) => j.id === id)
      if (job) URL.revokeObjectURL(job.preview)
      return list.filter((j) => j.id !== id)
    })
  }, [])

  const pump = useCallback(async () => {
    if (running.current) return
    running.current = true
    let added = []
    while (queueRef.current.length) {
      const job = queueRef.current.shift()
      const ctrl = controllers.current.get(job.id)
      if (!ctrl || ctrl.signal.aborted) continue
      patchJob(job.id, { status: 'working', stage: 'prepare' })
      try {
        const item = await addItemRef.current(job.file, {
          studio: job.studio,
          signal: ctrl.signal,
          onStage: (stage, detail) => {
            if (ctrl.signal.aborted) return
            patchJob(job.id, stage === 'download' ? { stage, progress: detail } : { stage, note: detail ?? undefined })
          },
        })
        dropJob(job.id)
        added.push(item)
      } catch (e) {
        if (!(e instanceof Cancelled)) {
          patchJob(job.id, { status: 'error', error: e.message })
          toastRef.current({ type: 'error', message: `A photo couldn't be added: ${e.message}` })
        }
      } finally {
        controllers.current.delete(job.id)
      }
    }
    running.current = false
    // One summary toast when the queue empties, not one per photo.
    if (added.length === 1) toastRef.current({ type: 'success', message: `Added “${added[0].name}” to your closet` })
    else if (added.length > 1) toastRef.current({ type: 'success', message: `${added.length} pieces added to your closet` })
    added = []
  }, [dropJob])

  const enqueue = (job) => {
    controllers.current.set(job.id, new AbortController())
    queueRef.current.push(job)
    pump()
  }

  /** Queue photos for saving (studio → upload → AI tags). Returns immediately. */
  const addPhotos = useCallback((files, { studio = false } = {}) => {
    const fresh = Array.from(files).map((file) => ({
      id: crypto.randomUUID(), file, studio, preview: URL.createObjectURL(file), status: 'queued',
    }))
    if (!fresh.length) return
    setJobs((list) => [...fresh, ...list])
    fresh.forEach(enqueue)
  }, [pump]) // eslint-disable-line react-hooks/exhaustive-deps

  /** Stop a photo that's waiting or processing; anything already uploaded is removed. */
  const cancelJob = useCallback((id) => {
    controllers.current.get(id)?.abort()
    controllers.current.delete(id)
    queueRef.current = queueRef.current.filter((j) => j.id !== id)
    dropJob(id)
  }, [dropJob])

  const jobsRef = useRef(jobs)
  jobsRef.current = jobs
  const retryJob = useCallback((id) => {
    const job = jobsRef.current.find((j) => j.id === id)
    if (!job) return
    const again = { ...job, status: 'queued', error: undefined, stage: undefined, note: undefined }
    setJobs((list) => list.map((j) => (j.id === id ? again : j)))
    enqueue(again)
  }, [pump]) // eslint-disable-line react-hooks/exhaustive-deps

  // Warn before closing or reloading the page while photos are still being saved.
  const busy = jobs.some((j) => j.status !== 'error')
  useEffect(() => {
    if (!busy) return
    const warn = (e) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [busy])

  /** Turn an existing item's photo into a studio shot (the current photo becomes the kept original). */
  const makeStudio = useCallback(async (item, onStage, signal) => {
    const check = () => { if (signal?.aborted) throw new Cancelled('Cancelled') }
    const { data: signed } = await supabase.storage.from(BUCKET).createSignedUrl(item.image_path, 300)
    if (!signed?.signedUrl) throw new Error("Couldn't load the photo.")
    const src = await (await fetch(signed.signedUrl, { signal })).blob()
    const blob = await studioShot(src, { signal, onProgress: (p) => onStage?.('download', p) })
    const shot = await prepareImage(blob, 1500)
    check()
    const path = studioOf(item.image_path)
    await upload(path, shot.blob)
    if (signal?.aborted) { await supabase.storage.from(BUCKET).remove([path]); check() }
    const { data, error } = await supabase.from('items')
      .update({ image_path: path }).eq('id', item.id).select().single()
    if (error) { await supabase.storage.from(BUCKET).remove([path]); throw new Error(error.message) }
    setUrls((u) => ({ ...u, [path]: URL.createObjectURL(shot.blob) }))
    setItems((prev) => prev.map((i) => (i.id === item.id ? data : i)))
    return data
  }, [])

  /** Go back to the original photo and delete the studio shot. */
  const revertStudio = useCallback(async (item) => {
    const original = originalOf(item.image_path)
    if (!original) return item
    await sign([original])
    const { data, error } = await supabase.from('items')
      .update({ image_path: original }).eq('id', item.id).select().single()
    if (error) throw new Error(error.message)
    await supabase.storage.from(BUCKET).remove([item.image_path])
    setItems((prev) => prev.map((i) => (i.id === item.id ? data : i)))
    return data
  }, [sign])

  const updateItem = useCallback(async (id, patch) => {
    const { data, error } = await supabase.from('items').update(patch).eq('id', id).select().single()
    if (error) throw new Error(error.message)
    setItems((prev) => prev.map((i) => (i.id === id ? data : i)))
    return data
  }, [])

  const deleteItem = useCallback(async (item) => {
    const { error } = await supabase.from('items').delete().eq('id', item.id)
    if (error) throw new Error(error.message)
    await supabase.storage.from(BUCKET).remove([item.image_path, originalOf(item.image_path)].filter(Boolean))
    setItems((prev) => prev.filter((i) => i.id !== item.id))
  }, [])

  /**
   * Undoable delete: the piece disappears now; call commit() to really delete it, or undo() to bring it back.
   */
  const softDelete = useCallback((item) => {
    let index = -1
    setItems((prev) => { index = prev.findIndex((i) => i.id === item.id); return prev.filter((i) => i.id !== item.id) })
    const restore = () => setItems((prev) => {
      if (prev.some((i) => i.id === item.id)) return prev
      const next = [...prev]
      next.splice(index < 0 ? 0 : Math.min(index, next.length), 0, item)
      return next
    })
    let done = false
    return {
      undo: () => { if (done) return; done = true; restore() },
      commit: async () => {
        if (done) return
        done = true
        try {
          const { error } = await supabase.from('items').delete().eq('id', item.id)
          if (error) throw new Error(error.message)
          await supabase.storage.from(BUCKET).remove([item.image_path, originalOf(item.image_path)].filter(Boolean))
        } catch (e) {
          restore()
          throw e
        }
      },
    }
  }, [])

  const urlFor = useCallback((item) => (item ? urls[item.image_path] : undefined), [urls])

  return {
    items, loading, error, addItem, updateItem, deleteItem, softDelete, makeStudio, revertStudio, urlFor,
    jobs, addPhotos, cancelJob, retryJob, dismissJob: dropJob,
  }
}
