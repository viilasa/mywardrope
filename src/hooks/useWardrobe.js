import { useCallback, useEffect, useState } from 'react'
import { supabase, BUCKET } from '../lib/supabase'
import { prepareImage } from '../lib/image'
import { analyzeItem } from '../lib/ai'
import { studioShot, StudioSkip } from '../lib/studio'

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
  const tryStudio = async (file, onStage) => {
    try {
      onStage?.('studio', null)
      const blob = await studioShot(file, { onProgress: (p) => onStage?.('download', p) })
      return await prepareImage(blob, 1500)
    } catch (e) {
      console.warn('Studio shot skipped:', e)
      onStage?.('studio-skipped', e instanceof StudioSkip ? e.message : null)
      return null
    }
  }

  /**
   * Photo → (optional studio shot) → upload → AI tagging → DB row.
   * With studio on, the original photo is kept too so the studio shot can be undone.
   */
  const addItem = useCallback(async (file, { studio = false, onStage } = {}) => {
    const original = await prepareImage(file)
    const shot = studio ? await tryStudio(file, onStage) : null
    const main = shot ?? original
    const id = crypto.randomUUID()
    const originalPath = `${userId}/${id}.jpg`
    const path = shot ? studioOf(originalPath) : originalPath
    const uploaded = []
    const cleanup = () => uploaded.length && supabase.storage.from(BUCKET).remove(uploaded)

    try {
      onStage?.('upload')
      await upload(originalPath, original.blob); uploaded.push(originalPath)
      if (shot) { await upload(path, shot.blob); uploaded.push(path) }

      onStage?.('ai')
      const tags = await analyzeItem(main.aiDataUrl)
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

  /** Turn an existing item's photo into a studio shot (the current photo becomes the kept original). */
  const makeStudio = useCallback(async (item, onStage) => {
    const { data: signed } = await supabase.storage.from(BUCKET).createSignedUrl(item.image_path, 300)
    if (!signed?.signedUrl) throw new Error("Couldn't load the photo.")
    const src = await (await fetch(signed.signedUrl)).blob()
    const blob = await studioShot(src, { onProgress: (p) => onStage?.('download', p) })
    const shot = await prepareImage(blob, 1500)
    const path = studioOf(item.image_path)
    await upload(path, shot.blob)
    const { data, error } = await supabase.from('items')
      .update({ image_path: path }).eq('id', item.id).select().single()
    if (error) { await supabase.storage.from(BUCKET).remove([path]); throw new Error(error.message) }
    setUrls((u) => ({ ...u, [path]: URL.createObjectURL(shot.blob) }))
    setItems((prev) => prev.map((i) => (i.id === item.id ? data : i)))
    return data
  }, [userId])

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

  const urlFor = useCallback((item) => (item ? urls[item.image_path] : undefined), [urls])

  return { items, loading, error, addItem, updateItem, deleteItem, makeStudio, revertStudio, urlFor }
}
