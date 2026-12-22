import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { STYLE_FOCUS, STYLES } from '../hooks/useProfile'
import { LikedGrid } from './Saved'
import { useToast } from './Toaster'

const SIZE_FIELDS = [
  { id: 'top', label: 'Tops', placeholder: 'M' },
  { id: 'bottom', label: 'Bottoms', placeholder: '32 / M' },
  { id: 'dress', label: 'Dresses', placeholder: '10 / M' },
  { id: 'shoes', label: 'Shoes', placeholder: 'UK 9' },
]

const formFrom = (p) => ({
  display_name: p?.display_name ?? '',
  style_focus: p?.style_focus ?? 'any',
  favorite_styles: p?.favorite_styles ?? [],
  sizes: p?.sizes ?? {},
  city: p?.city ?? '',
  studio_default: p?.studio_default ?? true,
})

export default function Profile({ user, profileState, itemCount, wardrobe, likes, goToLiked, goToStylist }) {
  const { profile, loading, error, missingTable, avatarSrc, save, uploadAvatar, removeAvatar } = profileState
  const [form, setForm] = useState(() => formFrom(profile))
  const [status, setStatus] = useState(null) // { type, text }
  const [saving, setSaving] = useState(false)
  const [avatarBusy, setAvatarBusy] = useState(false)
  const fileRef = useRef(null)
  const { toast } = useToast()

  useEffect(() => { if (profile) setForm(formFrom(profile)) }, [profile])

  const dirty = profile && JSON.stringify(formFrom(profile)) !== JSON.stringify(form)
  const set = (k, v) => { setForm((f) => ({ ...f, [k]: v })); setStatus(null) }
  const toggleStyle = (s) => set('favorite_styles', form.favorite_styles.includes(s)
    ? form.favorite_styles.filter((x) => x !== s) : [...form.favorite_styles, s])

  async function onSave() {
    setSaving(true); setStatus(null)
    try {
      await save({ ...form, display_name: form.display_name.trim(), city: form.city.trim() })
      toast({ type: 'success', message: 'Profile saved' })
    } catch (e) { setStatus({ type: 'error', text: e.message }) } finally { setSaving(false) }
  }

  async function onAvatar(file) {
    if (!file) return
    setAvatarBusy(true); setStatus(null)
    try {
      await uploadAvatar(file)
      toast({ type: 'success', message: 'Profile photo updated' })
    } catch (e) { toast({ type: 'error', message: e.message }) } finally { setAvatarBusy(false) }
  }

  const providers = user.app_metadata?.providers || [user.app_metadata?.provider].filter(Boolean)
  const name = form.display_name || user.email

  return (
    <section className="profile">
      <div className="section-head">
        <div>
          <p className="eyebrow">Your account</p>
          <h1 className="display">Profile</h1>
        </div>
      </div>

      {missingTable && (
        <p className="notice error">
          Profiles aren't set up on the database yet. Run <code>supabase/profiles.sql</code> in the Supabase SQL Editor, then reload.
        </p>
      )}
      {error && <p className="notice error">{error}</p>}

      <div className="panel profile-card">
        <div className="avatar-row">
          <button className="avatar lg" onClick={() => fileRef.current?.click()} disabled={!profile || avatarBusy} aria-label="Change profile photo">
            {avatarSrc ? <img src={avatarSrc} alt="" referrerPolicy="no-referrer" /> : <span>{(name || '?')[0].toUpperCase()}</span>}
            {avatarBusy && <span className="avatar-busy"><span className="spinner light" /></span>}
          </button>
          <div className="avatar-meta">
            <p className="strong">{name}</p>
            <p className="muted small">
              {itemCount} piece{itemCount === 1 ? '' : 's'} in your closet · {likes.likes?.length ?? 0} liked look{likes.likes?.length === 1 ? '' : 's'}
            </p>
            <div className="row gap-s wrap">
              <button className="btn tiny" onClick={() => fileRef.current?.click()} disabled={!profile || avatarBusy}>Change photo</button>
              {profile?.avatar_path && (
                <button className="btn tiny ghost" disabled={avatarBusy} onClick={() => removeAvatar()
                  .then(() => toast({ message: 'Profile photo removed' }))
                  .catch((e) => toast({ type: 'error', message: e.message }))}>Remove</button>
              )}
            </div>
          </div>
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { onAvatar(e.target.files?.[0]); e.target.value = '' }} />
        </div>

        <label className="field"><span>Display name</span>
          <input value={form.display_name} onChange={(e) => set('display_name', e.target.value)} placeholder="Your name" disabled={!profile} maxLength={60} />
        </label>
      </div>

      <div className="panel profile-card">
        <h2 className="card-heading">Style preferences</h2>
        <p className="muted small">The stylist uses these when it puts outfits together.</p>

        <div className="field"><span>I mostly wear</span>
          <div className="segmented">
            {STYLE_FOCUS.map((s) => (
              <button key={s.id} className={form.style_focus === s.id ? 'active' : ''} onClick={() => set('style_focus', s.id)} disabled={!profile}>{s.label}</button>
            ))}
          </div>
        </div>

        <div className="field"><span>Styles I love</span>
          <div className="chips">
            {STYLES.map((s) => (
              <button key={s} className={form.favorite_styles.includes(s) ? 'chip active' : 'chip'} onClick={() => toggleStyle(s)} disabled={!profile}>{s}</button>
            ))}
          </div>
        </div>

        <div className="field"><span>My sizes</span>
          <div className="size-grid">
            {SIZE_FIELDS.map((f) => (
              <label key={f.id} className="size-field">
                <small>{f.label}</small>
                <input value={form.sizes[f.id] ?? ''} placeholder={f.placeholder} maxLength={12} disabled={!profile}
                  onChange={(e) => set('sizes', { ...form.sizes, [f.id]: e.target.value })} />
              </label>
            ))}
          </div>
        </div>

        <label className="field"><span>Home city</span>
          <input value={form.city} onChange={(e) => set('city', e.target.value)} placeholder="e.g. Mumbai" disabled={!profile} maxLength={80} />
        </label>
      </div>

      <div className="panel profile-card">
        <div className="row between">
          <h2 className="card-heading">Liked outfits</h2>
          {likes.likes?.length > 2 && <button className="link-btn" onClick={goToLiked}>See all {likes.likes.length}</button>}
        </div>
        {likes.likes === null ? (
          <div className="center-block"><div className="spinner" /></div>
        ) : likes.likes.length === 0 ? (
          <p className="muted small">Looks you heart in the stylist are saved here. <button className="link-btn" onClick={goToStylist}>Open the stylist</button></p>
        ) : (
          <div className="profile-likes"><LikedGrid likes={likes} wardrobe={wardrobe} limit={2} /></div>
        )}
      </div>

      <div className="panel profile-card">
        <h2 className="card-heading">App</h2>
        <div className="setting-row">
          <div>
            <p className="strong">Studio shots for new photos</p>
            <p className="muted small">Remove the background and fix the lighting when you add a piece.</p>
          </div>
          <button className={form.studio_default ? 'studio-toggle on' : 'studio-toggle'} role="switch" aria-checked={form.studio_default}
            onClick={() => set('studio_default', !form.studio_default)} disabled={!profile}>
            <span className="studio-knob" /> {form.studio_default ? 'On' : 'Off'}
          </button>
        </div>
      </div>

      <AccountCard user={user} providers={providers} />

      <div className={dirty || status ? 'save-bar show' : 'save-bar'}>
        {status && <p className={`notice ${status.type}`}>{status.text}</p>}
        {dirty && (
          <div className="row gap-s">
            <button className="btn ghost" onClick={() => { setForm(formFrom(profile)); setStatus(null) }} disabled={saving}>Discard</button>
            <button className="btn primary" onClick={onSave} disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button>
          </div>
        )}
      </div>
    </section>
  )
}

function AccountCard({ user, providers }) {
  const hasPassword = providers.includes('email')
  const [pw, setPw] = useState('')
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const { toast, confirm } = useToast()

  async function signOut() {
    const ok = await confirm({ title: 'Sign out?', message: 'Your closet stays saved. Sign back in any time.', confirmLabel: 'Sign out', danger: true })
    if (ok) await supabase.auth.signOut()
  }

  async function changePassword(e) {
    e.preventDefault()
    setBusy(true); setMsg(null)
    const { error } = await supabase.auth.updateUser({ password: pw })
    setBusy(false)
    if (error) return setMsg({ type: 'error', text: error.message })
    setPw('')
    toast({ type: 'success', message: hasPassword ? 'Password updated' : 'Password set. You can now also sign in with email' })
  }

  return (
    <div className="panel profile-card">
      <h2 className="card-heading">Account</h2>
      <div className="setting-row">
        <div>
          <p className="muted small">Email</p>
          <p className="strong">{user.email}</p>
        </div>
        <span className="provider-badges">
          {providers.map((p) => <span key={p} className="badge">{p === 'google' ? 'Google' : p === 'email' ? 'Email' : p}</span>)}
        </span>
      </div>
      <p className="muted small">You stay signed in on this device until you sign out.</p>

      <form className="pw-form" onSubmit={changePassword}>
        <label className="field"><span>{hasPassword ? 'New password' : 'Add a password'}</span>
          <input type="password" minLength={6} required value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" placeholder="At least 6 characters" />
        </label>
        <button className="btn" disabled={busy || pw.length < 6}>{busy ? 'Saving…' : hasPassword ? 'Update password' : 'Set password'}</button>
      </form>
      {msg && <p className={`notice ${msg.type}`}>{msg.text}</p>}

      <button className="btn danger block signout" onClick={signOut}>Sign out</button>
    </div>
  )
}
