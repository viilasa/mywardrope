import { useCallback, useEffect, useRef, useState } from 'react'
import { retitle } from '../lib/retitle'
import { supabase, BUCKET } from '../lib/supabase'
import { prepareImage } from '../lib/image'
import { analyzeItem } from '../lib/ai'
import { studioShot, AlreadyClean, Cancelled } from '../lib/studio'
import { useToast } from '../components/Toaster'

const SIGN_SECONDS = 60 * 60 * 6

// A studio shot is stored as "<id>.studio.jpg" next to its untouched original "<id>.jpg",
// so the file name alone says whether a piece has a studio shot and where its original is.
const STUDIO_SUFFIX = '.studio.jpg'
export const isStudio = (item) => !!item?.image_path?.endsWith(STUDIO_SUFFIX)
const originalOf = (path) => (path.endsWith(STUDIO_SUFFIX) ? path.slice(0, -STUDIO_SUFFIX.length) + '.jpg' : null)
const studioOf = (path) => path.replace(/(\.studio)?\.jpg$/, STUDIO_SUFFIX)

// Brand + "wear for" tags live in two newer columns (supabase/brand_tags.sql). Until that SQL has run,
// saving works as before and the new fields are simply left out.
const EXTRA_FIELDS = ['brand', 'wear_tags']
const isMissingColumn = (e) => !!e && (e.code === 'PGRST204' || e.code === '42703' || /(brand|wear_tags)/.test(e.message || ''))
const withoutExtras = (patch) => Object.fromEntries(Object.entries(patch).filter(([k]) => !EXTRA_FIELDS.includes(k)))
const normalize = (item) => (item ? { ...item, brand: item.brand ?? '', wear_tags: item.wear_tags ?? [] } : item)

export function useWardrobe(userId) {
  const [items, setItemsRaw] = useState([])
  const setItems = useCallback((next) => setItemsRaw((prev) => {
    const list = typeof next === 'function' ? next(prev) : next
    return list.map(normalize)
  }), [])
  const [urls, setUrls] = useState({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [tagsReady, setTagsReady] = useState(null) // null = not known yet, false = columns missing

  /** Insert/update a row; if the brand/tag columns don't exist yet, retry without them. */
  const writeItem = useCallback(async (run, patch) => {
    let res = await run(patch)
    if (res.error && isMissingColumn(res.error) && EXTRA_FIELDS.some((k) => k in patch)) {
      setTagsReady(false)
      const rest = withoutExtras(patch)
      if (!Object.keys(rest).length) throw new Error('Brand and tags need a quick database update first (supabase/brand_tags.sql).')
      res = await run(rest)
    } else if (!res.error && EXTRA_FIELDS.some((k) => k in patch)) setTagsReady(true)
    if (res.error) throw new Error(res.error.message)
    return res.data
  }, [])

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
        if (data.length) setTagsReady('wear_tags' in data[0])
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

  /**
   * Try the studio treatment; returns null (keep the plain photo) if the photo is already clean
   * (reported as note 'clean') or no garment could be cut out (note 'nocut').
   */
  const tryStudio = async (file, onStage, signal) => {
    try {
      onStage?.('studio', null)
      const blob = await studioShot(file, { signal, onProgress: (p) => onStage?.('download', p) })
      return await prepareImage(blob, 1500)
    } catch (e) {
      if (e instanceof Cancelled) throw e
      if (!(e instanceof AlreadyClean)) console.warn('Studio shot skipped:', e)
      onStage?.('studio-skipped', e instanceof AlreadyClean ? 'clean' : 'nocut')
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
      const data = await writeItem(
        (row) => supabase.from('items').insert(row).select().single(),
        { ...fields, brand: fields.brand ?? '', wear_tags: fields.wear_tags ?? [], image_path: path })

      setUrls((u) => ({ ...u, [path]: URL.createObjectURL(main.blob) }))
      setItems((prev) => [data, ...prev])
      return data
    } catch (e) {
      await cleanup()
      throw e
    }
  }, [userId, writeItem, setItems])

  // ── Background job queue ──────────────────────────────────────────────
  // Lives here (not in a page) so photos keep processing while you switch tabs or edit other pieces.
  // Several jobs run at once: while one photo is in background removal, others upload and get AI-tagged.
  // Two kinds of job: 'add' (a new photo) and 'studio' (studio shot for a piece already in the closet).
  const [jobs, setJobs] = useState([])
  const { toast } = useToast()
  const toastRef = useRef(toast)
  toastRef.current = toast
  const queueRef = useRef([])
  const controllers = useRef(new Map())
  const active = useRef(0)
  const tally = useRef({ added: [], studio: 0, clean: 0, nocut: 0 })
  const addItemRef = useRef(addItem)
  addItemRef.current = addItem
  const makeStudioRef = useRef(null)

  const patchJob = (id, p) => setJobs((list) => list.map((j) => (j.id === id ? { ...j, ...p } : j)))
  const dropJob = useCallback((id) => {
    setJobs((list) => {
      const job = list.find((j) => j.id === id)
      if (job?.preview) URL.revokeObjectURL(job.preview)
      return list.filter((j) => j.id !== id)
    })
  }, [])

  // One summary toast when everything has finished, not one per photo.
  const summarize = () => {
    const t = tally.current
    tally.current = { added: [], studio: 0, clean: 0, nocut: 0 }
    const parts = []
    if (t.added.length === 1) parts.push(`Added “${t.added[0].name}”`)
    else if (t.added.length > 1) parts.push(`${t.added.length} pieces added`)
    if (t.studio) parts.push(`${t.studio} studio shot${t.studio > 1 ? 's' : ''} made`)
    if (t.clean) parts.push(`${t.clean} already clean, left as ${t.clean > 1 ? 'they are' : 'it is'}`)
    if (t.nocut) parts.push(`${t.nocut} kept as the original photo`)
    if (parts.length) toastRef.current({ type: t.added.length || t.studio || t.clean ? 'success' : 'info', message: parts.join(' · ') })
  }

  const runJob = async (job, ctrl) => {
    patchJob(job.id, { status: 'working', stage: 'prepare' })
    const onStage = (stage, detail) => {
      if (ctrl.signal.aborted) return
      if (stage === 'studio-skipped' && detail) tally.current[detail]++
      patchJob(job.id, stage === 'download' ? { stage, progress: detail } : { stage, note: detail ?? undefined })
    }
    try {
      if (job.kind === 'studio') {
        await makeStudioRef.current(job.item, onStage, ctrl.signal)
        tally.current.studio++
      } else {
        const item = await addItemRef.current(job.file, { studio: job.studio, signal: ctrl.signal, onStage })
        tally.current.added.push(item)
      }
      dropJob(job.id)
    } catch (e) {
      if (e instanceof Cancelled || ctrl.signal.aborted) return
      if (job.kind === 'studio') {
        // Pieces already in the closet just stay as they are; the summary says how many.
        if (e instanceof AlreadyClean) tally.current.clean++
        else if (e.name === 'StudioSkip') tally.current.nocut++
        else toastRef.current({ type: 'error', message: `Studio shot for “${job.item.name}” failed: ${e.message}` })
        dropJob(job.id)
      } else {
        patchJob(job.id, { status: 'error', error: e.message })
        toastRef.current({ type: 'error', message: `A photo couldn't be added: ${e.message}` })
      }
    }
  }

  const limit = () => (window.matchMedia?.('(pointer: coarse)').matches ? 2 : 3)
  const pump = () => {
    while (active.current < limit() && queueRef.current.length) {
      const job = queueRef.current.shift()
      const ctrl = controllers.current.get(job.id)
      if (!ctrl || ctrl.signal.aborted) continue
      active.current++
      runJob(job, ctrl).finally(() => {
        active.current--
        controllers.current.delete(job.id)
        pump()
        if (!active.current && !queueRef.current.length) summarize()
      })
    }
  }

  const enqueue = (job) => {
    controllers.current.set(job.id, new AbortController())
    queueRef.current.push(job)
    pump()
  }

  /** Queue photos for saving (studio → upload → AI tags). Returns immediately. */
  const addPhotos = useCallback((files, { studio = false } = {}) => {
    const fresh = Array.from(files).map((file) => ({
      id: crypto.randomUUID(), kind: 'add', file, studio, preview: URL.createObjectURL(file), status: 'queued',
    }))
    if (!fresh.length) return
    setJobs((list) => [...fresh, ...list])
    fresh.forEach(enqueue)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const jobsRef = useRef(jobs)
  jobsRef.current = jobs

  /** Bulk: make studio shots for pieces already in the closet (skips ones that have one or are busy). */
  const studioItems = useCallback((list) => {
    const busyIds = new Set(jobsRef.current.filter((j) => j.kind === 'studio').map((j) => j.itemId))
    const fresh = list.filter((i) => !isStudio(i) && !busyIds.has(i.id)).map((item) => ({
      id: crypto.randomUUID(), kind: 'studio', item, itemId: item.id, status: 'queued',
    }))
    if (!fresh.length) return 0
    setJobs((l) => [...l, ...fresh])
    fresh.forEach(enqueue)
    return fresh.length
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  /** Stop a photo that's waiting or processing; anything already uploaded is removed. */
  const cancelJob = useCallback((id) => {
    controllers.current.get(id)?.abort()
    controllers.current.delete(id)
    queueRef.current = queueRef.current.filter((j) => j.id !== id)
    dropJob(id)
  }, [dropJob])

  const retryJob = useCallback((id) => {
    const job = jobsRef.current.find((j) => j.id === id)
    if (!job) return
    const again = { ...job, status: 'queued', error: undefined, stage: undefined, note: undefined }
    setJobs((list) => list.map((j) => (j.id === id ? again : j)))
    enqueue(again)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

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
    onStage?.('studio', null)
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
  makeStudioRef.current = makeStudio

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
    const data = await writeItem((p) => supabase.from('items').update(p).eq('id', id).select().single(), patch)
    setItems((prev) => prev.map((i) => (i.id === id ? data : i)))
    return data
  }, [writeItem, setItems])

  /**
   * Bulk: add a "wear for" tag to every piece in the list, or remove it from all of them
   * if they all have it already. Also sets the brand on all of them when one is given.
   */
  const tagItems = useCallback(async (list, { tag, brand } = {}) => {
    const allHave = tag && list.every((i) => i.wear_tags.includes(tag))
    const results = await Promise.allSettled(list.map((item) => {
      const patch = {}
      if (tag) patch.wear_tags = allHave ? item.wear_tags.filter((t) => t !== tag) : [...new Set([...item.wear_tags, tag])]
      if (brand != null && brand !== item.brand) { patch.brand = brand; patch.name = retitle(item.name, item, { ...item, brand }) }
      return updateItem(item.id, patch)
    }))
    const failed = results.filter((r) => r.status === 'rejected').length
    if (failed) throw new Error(`${failed} piece${failed > 1 ? 's' : ''} couldn't be updated`)
    return { removed: !!allHave }
  }, [updateItem])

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

  /** Bulk undoable delete: like softDelete, for many pieces at once (also stops their studio jobs). */
  const softDeleteMany = useCallback((list) => {
    const ids = new Set(list.map((i) => i.id))
    jobsRef.current.filter((j) => ids.has(j.itemId)).forEach((j) => cancelJob(j.id))
    const each = list.map((item) => softDelete(item))
    return {
      undo: () => each.forEach((p) => p.undo()),
      commit: async () => {
        const results = await Promise.allSettled(each.map((p) => p.commit()))
        const failed = results.filter((r) => r.status === 'rejected').length
        if (failed) throw new Error(`${failed} piece${failed > 1 ? 's' : ''} couldn't be deleted`)
      },
    }
  }, [softDelete, cancelJob])

  const urlFor = useCallback((item) => (item ? urls[item.image_path] : undefined), [urls])

  return {
    items, loading, error, tagsReady, addItem, updateItem, tagItems, deleteItem, softDelete, softDeleteMany, makeStudio, revertStudio, urlFor,
    jobs, addPhotos, studioItems, cancelJob, retryJob, dismissJob: dropJob,
  }
}
