import { useEffect, useMemo, useRef, useState } from 'react'
import { generateOutfits } from '../lib/ai'
import { OCCASIONS, WEATHER, VIBES } from '../lib/constants'
import { closetCapacity } from '../../supabase/functions/_shared/closet.ts'
import OutfitBoard from './OutfitBoard'
import { useToast } from './Toaster'

// Results already paid for, so asking the same brief again (or coming back to this tab) costs nothing.
// Keyed by the brief plus a fingerprint of the closet: changing either asks the AI again.
const cache = new Map()
let lastSession = null // { userId, form, key }

const closetFingerprint = (items) =>
  items.map((i) => [i.id, i.category, i.formality, i.notes, i.colors.join('/'), (i.wear_tags ?? []).join('/')].join(':')).sort().join('|')

export default function Stylist({ wardrobe, likes, userId, anchorId, setAnchorId, goToCloset }) {
  const restored = lastSession?.userId === userId ? lastSession.form : null
  const [occasion, setOccasion] = useState(restored?.occasion ?? 'Everyday')
  const [customOccasion, setCustomOccasion] = useState(restored?.customOccasion ?? '')
  const [weather, setWeather] = useState(restored?.weather ?? 'Mild')
  const [vibe, setVibe] = useState(restored?.vibe ?? '')
  const [count, setCount] = useState(restored?.count ?? 3)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const [result, setResult] = useState(() => (restored && cache.get(lastSession.key)) || null)
  const [hearting, setHearting] = useState({})
  const { toast } = useToast()
  const resultsRef = useRef(null)

  const anchor = wardrobe.items.find((i) => i.id === anchorId)
  const effectiveOccasion = customOccasion.trim() || occasion
  const capacity = useMemo(() => closetCapacity(wardrobe.items, anchor?.id), [wardrobe.items, anchor?.id])
  const looks = Math.max(1, Math.min(count, capacity.max))

  // Keep the slider inside what the closet can actually make.
  useEffect(() => { if (capacity.max > 0 && count > capacity.max) setCount(capacity.max) }, [capacity.max, count])

  const key = JSON.stringify([effectiveOccasion, weather, vibe.trim(), looks, anchor?.id ?? null, closetFingerprint(wardrobe.items)])
  const hasCurrent = cache.has(key)

  useEffect(() => {
    lastSession = { userId, key, form: { occasion, customOccasion, weather, vibe, count } }
  }, [userId, key, occasion, customOccasion, weather, vibe, count])

  // On phones the results sit below the brief, so bring them into view.
  const showResults = () => {
    if (window.matchMedia('(max-width: 900px)').matches) {
      requestAnimationFrame(() => resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
    }
  }

  async function run({ fresh = false } = {}) {
    setErr(null)
    if (capacity.max === 0) return setErr(capacity.missing)
    if (!fresh && cache.has(key)) { setResult(cache.get(key)); showResults(); return }
    setBusy(true)
    showResults()
    try {
      // "New ideas" tells the stylist what's already on screen so it brings different looks.
      const avoid = fresh && result ? result.outfits.map((o) => o.item_ids) : []
      const data = await generateOutfits({ occasion: effectiveOccasion, weather, vibe, count: looks, anchor_id: anchor?.id ?? null, avoid })
      if (!data.outfits.length && !data.verdict) setErr("Couldn't build a complete outfit from your closet for this brief. Try another occasion or add pieces.")
      else cache.set(key, data)
      setResult(data)
    } catch (e) { setErr(e.message) } finally { setBusy(false) }
  }

  async function heart(outfit, idx) {
    setHearting((h) => ({ ...h, [idx]: true }))
    try {
      const nowLiked = await likes.toggle(outfit, effectiveOccasion)
      if (nowLiked) toast({ type: 'like', message: `Added “${outfit.name}” to liked looks` })
      else toast({ message: 'Removed from liked looks', action: { label: 'Undo', onClick: () => likes.like(outfit, effectiveOccasion).catch(() => {}) } })
    } catch (e) { toast({ type: 'error', message: e.message }) } finally {
      setHearting((h) => ({ ...h, [idx]: false }))
    }
  }

  if (!wardrobe.loading && capacity.max === 0 && !anchor) {
    return (
      <section className="center-block">
        <div className="panel narrow center">
          <h1 className="display">Not enough to style yet</h1>
          <p className="muted">{capacity.missing}</p>
          <button className="btn primary" onClick={goToCloset}>Go to closet</button>
        </div>
      </section>
    )
  }

  return (
    <section className="stylist">
      <aside className="panel brief">
        <p className="eyebrow">The brief</p>
        <h1 className="display">What are we dressing for?</h1>

        {anchor && (
          <div className="anchor">
            <img src={wardrobe.urlFor(anchor)} alt="" />
            <div>
              <p className="tiny-text muted">Building around</p>
              <p className="small strong">{anchor.name}</p>
            </div>
            <button className="icon-btn" onClick={() => setAnchorId(null)} aria-label="Clear">×</button>
          </div>
        )}

        <div className="field"><span>Occasion</span>
          <div className="chips">
            {OCCASIONS.map((o) => (
              <button key={o} className={!customOccasion && occasion === o ? 'chip active' : 'chip'}
                onClick={() => { setOccasion(o); setCustomOccasion('') }}>{o}</button>
            ))}
          </div>
          <input value={customOccasion} onChange={(e) => setCustomOccasion(e.target.value)} placeholder="…or describe it: job interview at a startup" />
        </div>

        <div className="field"><span>Weather</span>
          <div className="chips">
            {WEATHER.map((w) => (
              <button key={w} className={weather === w ? 'chip active' : 'chip'} onClick={() => setWeather(w)}>{w}</button>
            ))}
          </div>
        </div>

        <div className="field"><span>Vibe (optional)</span>
          <div className="chips">
            {VIBES.map((v) => (
              <button key={v} type="button" className={vibe === v ? 'chip active' : 'chip'} onClick={() => setVibe(vibe === v ? '' : v)}>{v}</button>
            ))}
          </div>
          <input value={vibe} onChange={(e) => setVibe(e.target.value)} placeholder="…or your own: effortless, a pop of colour" aria-label="Vibe" />
        </div>

        {capacity.max > 1 && (
          <label className="field"><span>How many looks: {looks}</span>
            <input type="range" min="1" max={capacity.max} value={looks} onChange={(e) => setCount(Number(e.target.value))} />
          </label>
        )}
        {capacity.max === 0 && <p className="notice error">{capacity.missing}</p>}
        {capacity.hint && capacity.max > 0 && <p className="notice info small">{capacity.hint}</p>}

        <button className="btn primary block lg" onClick={() => run({ fresh: hasCurrent })} disabled={busy || capacity.max === 0}>
          {busy ? <><span className="dot-pulse light" /> Styling…</> : hasCurrent ? '↻ New ideas' : '✦ Create outfits'}
        </button>
        {err && <p className="notice error">{err}</p>}
      </aside>

      <div className="results" ref={resultsRef}>
        {busy && !result && <SkeletonLooks n={looks} />}
        {!busy && !result && (
          <div className="empty-results">
            <p className="display i">“Style is a way to say who you are without having to speak.”</p>
            <p className="muted small">Set the brief and let the AI pull looks from your {wardrobe.items.length} pieces.</p>
          </div>
        )}
        {result && (
          <div className={busy ? 'looks dim' : 'looks'}>
            {result.verdict && (
              <div className={result.outfits.length ? 'verdict panel' : 'verdict panel full'}>
                <p className="eyebrow">{result.outfits.length ? 'An honest note' : 'Nothing here is right for this, yet'}</p>
                <p className="verdict-text">{result.verdict}</p>
                {!result.outfits.length && result.wardrobe_gap && (
                  <p className="verdict-fix"><span className="strong">What would fix it:</span> {result.wardrobe_gap}</p>
                )}
              </div>
            )}
            {result.outfits.map((o, idx) => {
              const liked = !!likes.findLike(o.item_ids)
              return (
                <article key={idx} className="look panel">
                  <OutfitBoard itemIds={o.item_ids} wardrobe={wardrobe} />
                  <div className="look-body">
                    {o.aesthetic && <span className="aesthetic">{o.aesthetic}</span>}
                    <div className="row between">
                      <h3 className="display">{o.name}</h3>
                      <HeartButton liked={liked} busy={hearting[idx]} onClick={() => heart(o, idx)} />
                    </div>
                    {o.color_story && <p className="color-story">{o.color_story}</p>}
                    {o.why_it_works && <p>{o.why_it_works}</p>}
                    {o.styling_tip && <p className="styling-tip"><span aria-hidden="true">✦</span> {o.styling_tip}</p>}
                  </div>
                </article>
              )
            })}
            {result.wardrobe_gap && result.outfits.length > 0 && (
              <div className="gap">
                <p className="eyebrow">Would unlock more looks</p>
                <p>{result.wardrobe_gap}</p>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  )
}

export function HeartButton({ liked, busy, onClick }) {
  return (
    <button className={liked ? 'heart on' : 'heart'} onClick={onClick} disabled={busy}
      aria-pressed={liked} aria-label={liked ? 'Unlike this look' : 'Like this look'} title={liked ? 'Liked: tap to remove' : 'Like'}>
      <svg viewBox="0 0 24 24" width="20" height="20" fill={liked ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
        <path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z" />
      </svg>
    </button>
  )
}

function SkeletonLooks({ n }) {
  return (
    <div className="looks">
      {Array.from({ length: Math.min(n, 4) }).map((_, i) => (
        <div key={i} className="look panel skeleton"><div className="sk-board" /><div className="sk-line" /><div className="sk-line short" /></div>
      ))}
    </div>
  )
}
