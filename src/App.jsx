import { useEffect, useState } from 'react'
import { supabase, isConfigured } from './lib/supabase'
import { useWardrobe } from './hooks/useWardrobe'
import Auth from './components/Auth'
import Closet from './components/Closet'
import Stylist from './components/Stylist'
import Saved from './components/Saved'

export default function App() {
  const [session, setSession] = useState(undefined)

  useEffect(() => {
    if (!isConfigured) return
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => sub.subscription.unsubscribe()
  }, [])

  if (!isConfigured) {
    return (
      <div className="center-page">
        <div className="panel narrow">
          <h1 className="display">Almost there</h1>
          <p>Copy <code>.env.example</code> to <code>.env</code>, add your Supabase URL and anon key, then restart <code>npm run dev</code>.</p>
        </div>
      </div>
    )
  }
  if (session === undefined) return <div className="center-page"><div className="spinner" /></div>
  if (!session) return <Auth />
  return <Shell key={session.user.id} user={session.user} />
}

const ICONS = {
  closet: <path d="M12 6.5a2 2 0 1 1 2 2c-.8.3-2 .9-2 2v1l8.4 5.2c.9.6.5 1.8-.5 1.8H4.1c-1 0-1.4-1.2-.5-1.8L12 11.5" />,
  stylist: <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z" />,
  saved: <path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z" />,
}

const TABS = [
  { id: 'closet', label: 'Closet' },
  { id: 'stylist', label: 'Stylist' },
  { id: 'saved', label: 'Saved', longLabel: 'Saved looks' },
]

function Shell({ user }) {
  const [tab, setTab] = useState('closet')
  const [anchorId, setAnchorId] = useState(null)
  const wardrobe = useWardrobe(user.id)

  const go = (id) => { setTab(id); window.scrollTo({ top: 0 }) }
  const styleThis = (id) => { setAnchorId(id); go('stylist') }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">M</span>
          <span className="brand-name">MyCloth<em>AI</em></span>
        </div>
        <nav className="tabs">
          {TABS.map((t) => (
            <button key={t.id} className={tab === t.id ? 'tab active' : 'tab'} onClick={() => go(t.id)}
              aria-current={tab === t.id ? 'page' : undefined}>
              <svg className="tab-icon" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor"
                strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ICONS[t.id]}</svg>
              <span className="tab-label">{t.longLabel ? <><span className="hide-mobile">{t.longLabel}</span><span className="show-mobile">{t.label}</span></> : t.label}</span>
              {t.id === 'closet' && wardrobe.items.length > 0 && <span className="count">{wardrobe.items.length}</span>}
            </button>
          ))}
        </nav>
        <button className="link-btn" onClick={() => supabase.auth.signOut()} title={user.email}>Sign out</button>
      </header>

      <main className="main">
        {tab === 'closet' && <Closet wardrobe={wardrobe} onStyle={styleThis} />}
        {tab === 'stylist' && (
          <Stylist wardrobe={wardrobe} anchorId={anchorId} setAnchorId={setAnchorId} goToCloset={() => go('closet')} />
        )}
        {tab === 'saved' && <Saved wardrobe={wardrobe} goToStylist={() => go('stylist')} />}
      </main>
    </div>
  )
}
