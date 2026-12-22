import { useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { generateOutfits } from '../lib/ai'
import { OCCASIONS, WEATHER } from '../lib/constants'
import OutfitBoard from './OutfitBoard'

export default function Stylist({ wardrobe, anchorId, setAnchorId, goToCloset }) {
  const [occasion, setOccasion] = useState('Everyday')
  const [customOccasion, setCustomOccasion] = useState('')
  const [weather, setWeather] = useState('Mild')
  const [vibe, setVibe] = useState('')
  const [count, setCount] = useState(3)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const [result, setResult] = useState(null)
  const [saved, setSaved] = useState({})
  const resultsRef = useRef(null)
  // On phones the results sit below the brief, so bring them into view.
  const showResults = () => {
    if (window.matchMedia('(max-width: 900px)').matches) {
      requestAnimationFrame(() => resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
    }
  }

  const anchor = wardrobe.items.find((i) => i.id === anchorId)
  const effectiveOccasion = customOccasion.trim() || occasion

  async function run() {
    setBusy(true); setErr(null); setSaved({})
    showResults()
    try {
      const data = await generateOutfits({ occasion: effectiveOccasion, weather, vibe, count, anchor_id: anchor?.id ?? null })
      setResult(data)
      if (!data.outfits.length) setErr('The stylist could not build a complete outfit from your closet — try adding more pieces.')
    } catch (e) { setErr(e.message) } finally { setBusy(false) }
  }

  async function save(outfit, idx) {
    setSaved((s) => ({ ...s, [idx]: 'saving' }))
    const { error } = await supabase.from('outfits').insert({
      name: outfit.name, occasion: effectiveOccasion, item_ids: outfit.item_ids,
      why_it_works: outfit.why_it_works, styling_tip: outfit.styling_tip,
    })
    setSaved((s) => ({ ...s, [idx]: error ? undefined : 'saved' }))
    if (error) setErr(error.message)
  }

  if (!wardrobe.loading && wardrobe.items.length < 2) {
    return (
      <section className="center-block">
        <div className="panel narrow center">
          <h1 className="display">Your stylist needs material</h1>
          <p className="muted">Add a few pieces first — at least a top and a bottom (or a dress) — and some shoes.</p>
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

        <label className="field"><span>Vibe (optional)</span>
          <input value={vibe} onChange={(e) => setVibe(e.target.value)} placeholder="effortless, monochrome, a pop of color…" />
        </label>

        <label className="field"><span>How many looks — {count}</span>
          <input type="range" min="1" max="6" value={count} onChange={(e) => setCount(Number(e.target.value))} />
        </label>

        <button className="btn primary block lg" onClick={run} disabled={busy}>
          {busy ? <><span className="dot-pulse light" /> Styling…</> : '✦ Create outfits'}
        </button>
        {err && <p className="notice error">{err}</p>}
      </aside>

      <div className="results" ref={resultsRef}>
        {busy && !result && <SkeletonLooks n={count} />}
        {!busy && !result && (
          <div className="empty-results">
            <p className="display i">“Style is a way to say who you are without having to speak.”</p>
            <p className="muted small">Set the brief and let the AI pull looks from your {wardrobe.items.length} pieces.</p>
          </div>
        )}
        {result && (
          <div className={busy ? 'looks dim' : 'looks'}>
            {result.outfits.map((o, idx) => (
              <article key={idx} className="look panel">
                <OutfitBoard itemIds={o.item_ids} wardrobe={wardrobe} />
                <div className="look-body">
                  <div className="row between">
                    <h3 className="display">{o.name}</h3>
                    <button className={saved[idx] === 'saved' ? 'heart on' : 'heart'} onClick={() => save(o, idx)}
                      disabled={!!saved[idx]} aria-label="Save look">
                      {saved[idx] === 'saved' ? '♥' : '♡'}
                    </button>
                  </div>
                  {o.color_story && <p className="color-story">{o.color_story}</p>}
                  <p>{o.why_it_works}</p>
                  <p className="tip"><strong>Stylist tip</strong> {o.styling_tip}</p>
                </div>
              </article>
            ))}
            {result.wardrobe_gap && (
              <div className="gap">
                <p className="eyebrow">Wardrobe gap</p>
                <p>{result.wardrobe_gap}</p>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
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
