import { useCallback, useEffect, useState } from 'react'
import { supabase, BUCKET } from '../lib/supabase'
import { prepareImage } from '../lib/image'
import { analyzeItem } from '../lib/ai'

const SIGN_SECONDS = 60 * 60 * 6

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

  /** Photo → resize → upload → AI tagging → DB row. */
  const addItem = useCallback(async (file) => {
    const { blob, aiDataUrl } = await prepareImage(file)
    const path = `${userId}/${crypto.randomUUID()}.jpg`

    const up = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg' })
    if (up.error) throw new Error(`Upload failed: ${up.error.message}`)

    let tags
    try {
      tags = await analyzeItem(aiDataUrl)
      if (!tags.is_clothing) throw new Error("That doesn't look like a clothing item — try a clearer photo.")
    } catch (e) {
      await supabase.storage.from(BUCKET).remove([path])
      throw e
    }

    const { is_clothing: _ignored, ...fields } = tags
    const { data, error } = await supabase.from('items').insert({ ...fields, image_path: path }).select().single()
    if (error) {
      await supabase.storage.from(BUCKET).remove([path])
      throw new Error(error.message)
    }
    setUrls((u) => ({ ...u, [path]: URL.createObjectURL(blob) }))
    setItems((prev) => [data, ...prev])
    return data
  }, [userId])

  const updateItem = useCallback(async (id, patch) => {
    const { data, error } = await supabase.from('items').update(patch).eq('id', id).select().single()
    if (error) throw new Error(error.message)
    setItems((prev) => prev.map((i) => (i.id === id ? data : i)))
    return data
  }, [])

  const deleteItem = useCallback(async (item) => {
    const { error } = await supabase.from('items').delete().eq('id', item.id)
    if (error) throw new Error(error.message)
    await supabase.storage.from(BUCKET).remove([item.image_path])
    setItems((prev) => prev.filter((i) => i.id !== item.id))
  }, [])

  const urlFor = useCallback((item) => (item ? urls[item.image_path] : undefined), [urls])

  return { items, loading, error, addItem, updateItem, deleteItem, urlFor }
}
