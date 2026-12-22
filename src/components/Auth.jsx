import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

export default function Auth() {
  const [mode, setMode] = useState('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  const [googleBusy, setGoogleBusy] = useState(false)

  // If Google sign-in was cancelled or failed, Supabase sends us back with the reason in the URL.
  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.slice(1) || window.location.search)
    const reason = params.get('error_description') || params.get('error')
    if (reason) {
      setMsg({ type: 'error', text: `Google sign-in didn't complete: ${reason.replace(/\+/g, ' ')}` })
      window.history.replaceState(null, '', window.location.pathname)
    }
  }, [])

  async function google() {
    setGoogleBusy(true)
    setMsg(null)
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin, queryParams: { prompt: 'select_account' } },
    })
    // On success the browser is already leaving for Google; only errors land here.
    if (error) {
      setGoogleBusy(false)
      setMsg({ type: 'error', text: error.message })
    }
  }

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setMsg(null)
    const fn = mode === 'signin' ? supabase.auth.signInWithPassword : supabase.auth.signUp
    const { data, error } = await fn.call(supabase.auth, { email, password })
    setBusy(false)
    if (error) return setMsg({ type: 'error', text: error.message })
    if (mode === 'signup' && !data.session) {
      setMsg({ type: 'info', text: 'Check your inbox to confirm your email, then sign in.' })
      setMode('signin')
    }
  }

  return (
    <div className="auth">
      <section className="auth-hero">
        <p className="eyebrow">Your closet, re-imagined</p>
        <h1 className="display xl">Snap your clothes.<br /><em>Wear something new</em> every day.</h1>
        <p className="lede">
          Photograph each piece once. AI tags it, files it, and styles complete outfits from what you
          already own — for any occasion and any weather.
        </p>
        <ol className="steps">
          <li><span>01</span> Snap or upload a photo</li>
          <li><span>02</span> AI catalogues color, fabric &amp; style</li>
          <li><span>03</span> Get outfit combinations on demand</li>
        </ol>
      </section>

      <form className="panel auth-card" onSubmit={submit}>
        <h2 className="display">{mode === 'signin' ? 'Welcome back' : 'Create your wardrobe'}</h2>
        <button type="button" className="btn block google-btn" onClick={google} disabled={googleBusy || busy}>
          <GoogleLogo /> {googleBusy ? 'Opening Google…' : 'Continue with Google'}
        </button>
        <div className="or"><span>or use email</span></div>
        <label className="field">
          <span>Email</span>
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
        </label>
        <label className="field">
          <span>Password</span>
          <input type="password" required minLength={6} value={password} onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} />
        </label>
        {msg && <p className={`notice ${msg.type}`}>{msg.text}</p>}
        <button className="btn primary block" disabled={busy || googleBusy}>
          {busy ? 'One moment…' : mode === 'signin' ? 'Sign in' : 'Sign up'}
        </button>
        <p className="muted small center">
          {mode === 'signin' ? 'New here?' : 'Already have an account?'}{' '}
          <button type="button" className="link-btn" onClick={() => { setMode(mode === 'signin' ? 'signup' : 'signin'); setMsg(null) }}>
            {mode === 'signin' ? 'Create an account' : 'Sign in'}
          </button>
        </p>
      </form>
    </div>
  )
}

function GoogleLogo() {
  return (
    <svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  )
}
