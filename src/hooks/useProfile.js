import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase, BUCKET } from '../lib/supabase'

export const STYLE_FOCUS = [
  { id: 'any', label: 'Any' },
  { id: 'womenswear', label: 'Womenswear' },
  { id: 'menswear', label: 'Menswear' },
]
export const STYLES = ['minimal', 'classic', 'smart casual', 'streetwear', 'sporty', 'preppy', 'bohemian', 'edgy', 'romantic', 'vintage', 'workwear', 'ethnic']

const defaultsFor = (user) => ({
  id: user.id,
  display_name: user.user_metadata?.full_name || user.user_metadata?.name || user.email?.split('@')[0] || '',
  avatar_url: user.user_metadata?.avatar_url || null,
})

// The table doesn't exist yet (supabase/profiles.sql hasn't been run).
const isMissingTable = (e) => e && (e.code === '42P01' || e.code === 'PGRST205' || /could not find the table|does not exist/i.test(e.message))

/** The signed-in user's profile row (public.profiles), created on first visit if missing. */
export function useProfile(user) {
  const [profile, setProfile] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [missingTable, setMissingTable] = useState(false)
  const [avatarSrc, setAvatarSrc] = useState(null)
  // Supabase hands out a new user object on every token refresh; only reload when the account changes.
  const userRef = useRef(user)
  userRef.current = user
  const uid = user.id

  const resolveAvatar = useCallback(async (p) => {
    if (p?.avatar_path) {
      const { data } = await supabase.storage.from(BUCKET).createSignedUrl(p.avatar_path, 60 * 60 * 6)
      setAvatarSrc(data?.signedUrl || p.avatar_url || null)
    } else {
      setAvatarSrc(p?.avatar_url || userRef.current.user_metadata?.avatar_url || null)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      setLoading(true)
      let { data, error } = await supabase.from('profiles').select('*').eq('id', uid).maybeSingle()
      // Normally the sign-up trigger creates the row; this covers accounts made before it existed.
      if (!error && !data) {
        ;({ data, error } = await supabase.from('profiles').upsert(defaultsFor(userRef.current)).select().single())
      }
      if (cancelled) return
      if (isMissingTable(error)) setMissingTable(true)
      else if (error) setError(error.message)
      else { setProfile(data); resolveAvatar(data) }
      setLoading(false)
    })()
    return () => { cancelled = true }
  }, [uid, resolveAvatar])

  const save = useCallback(async (patch) => {
    const { data, error } = await supabase.from('profiles').update(patch).eq('id', user.id).select().single()
    if (error) throw new Error(isMissingTable(error) ? 'Profiles are not set up yet. Run supabase/profiles.sql first.' : error.message)
    setProfile(data)
    return data
  }, [user.id])

  /** Square-crop, resize and upload a new profile picture; the old upload is removed. */
  const uploadAvatar = useCallback(async (file) => {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const side = Math.min(bmp.width, bmp.height)
    const c = document.createElement('canvas')
    c.width = c.height = 400
    c.getContext('2d').drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 400, 400)
    bmp.close?.()
    const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.88))
    const path = `${user.id}/avatar-${crypto.randomUUID()}.jpg`
    const up = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg' })
    if (up.error) throw new Error(`Upload failed: ${up.error.message}`)
    const old = profile?.avatar_path
    try {
      await save({ avatar_path: path })
    } catch (e) {
      await supabase.storage.from(BUCKET).remove([path])
      throw e
    }
    if (old) await supabase.storage.from(BUCKET).remove([old])
    setAvatarSrc(URL.createObjectURL(blob))
  }, [user.id, profile, save])

  const removeAvatar = useCallback(async () => {
    const old = profile?.avatar_path
    const p = await save({ avatar_path: null })
    if (old) await supabase.storage.from(BUCKET).remove([old])
    resolveAvatar(p)
  }, [profile, save, resolveAvatar])

  return { profile, loading, error, missingTable, avatarSrc, save, uploadAvatar, removeAvatar }
}
