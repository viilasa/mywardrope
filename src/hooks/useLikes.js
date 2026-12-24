import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { outfitKey } from '../../supabase/functions/_shared/closet.ts'

/**
 * Liked outfits, stored per user in the "outfits" table (row-level security: each user sees only theirs).
 * Shared by the Stylist (heart), the Liked tab and the Profile page so they always agree.
 */
export function useLikes(userId) {
  const [likes, setLikes] = useState(null) // null while loading
  const [error, setError] = useState(null)

  useEffect(() => {
    let cancelled = false
    supabase.from('outfits').select('*').order('created_at', { ascending: false })
      .then(({ data, error }) => {
        if (cancelled) return
        if (error) setError(error.message)
        else setLikes(data)
      })
    return () => { cancelled = true }
  }, [userId])

  const byKey = useMemo(() => new Map((likes ?? []).map((o) => [outfitKey(o.item_ids), o])), [likes])
  const findLike = useCallback((itemIds) => byKey.get(outfitKey(itemIds)), [byKey])

  const like = useCallback(async (outfit, occasion = '') => {
    const { data, error } = await supabase.from('outfits').insert({
      name: outfit.name, occasion, item_ids: outfit.item_ids, why_it_works: outfit.why_it_works || '', styling_tip: outfit.styling_tip || '',
    }).select().single()
    if (error) throw new Error(error.message)
    setLikes((list) => [data, ...(list ?? [])])
    return data
  }, [])

  const unlike = useCallback(async (id) => {
    const prev = likes
    setLikes((list) => (list ?? []).filter((o) => o.id !== id)) // optimistic
    const { error } = await supabase.from('outfits').delete().eq('id', id)
    if (error) { setLikes(prev); throw new Error(error.message) }
  }, [likes])

  /** Like ↔ unlike. Returns the new liked state. */
  const toggle = useCallback(async (outfit, occasion) => {
    const existing = findLike(outfit.item_ids)
    if (existing) { await unlike(existing.id); return false }
    await like(outfit, occasion)
    return true
  }, [findLike, like, unlike])

  return { likes, error, findLike, toggle, like, unlike }
}
