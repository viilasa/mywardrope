import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import OutfitBoard from './OutfitBoard'

export default function Saved({ wardrobe, goToStylist }) {
  const [outfits, setOutfits] = useState(null)
  const [err, setErr] = useState(null)

  useEffect(() => {
    supabase.from('outfits').select('*').order('created_at', { ascending: false })
      .then(({ data, error }) => { if (error) setErr(error.message); else setOutfits(data) })
  }, [])

  async function remove(o) {
    const { error } = await supabase.from('outfits').delete().eq('id', o.id)
    if (error) return setErr(error.message)
    setOutfits((list) => list.filter((x) => x.id !== o.id))
  }

  return (
    <section>
      <div className="section-head">
        <div>
          <p className="eyebrow">Lookbook</p>
          <h1 className="display">Saved looks</h1>
        </div>
      </div>
      {err && <p className="notice error">{err}</p>}
      {outfits === null ? (
        <div className="center-block"><div className="spinner" /></div>
      ) : outfits.length === 0 ? (
        <div className="panel narrow center">
          <p className="muted">No saved looks yet. Tap ♡ on any outfit the stylist creates.</p>
          <button className="btn primary" onClick={goToStylist}>Open the stylist</button>
        </div>
      ) : (
        <div className="looks saved-grid">
          {outfits.map((o) => (
            <article key={o.id} className="look panel">
              <OutfitBoard itemIds={o.item_ids} wardrobe={wardrobe} />
              <div className="look-body">
                <div className="row between">
                  <h3 className="display">{o.name}</h3>
                  <button className="icon-btn" onClick={() => remove(o)} aria-label="Remove look">×</button>
                </div>
                {o.occasion && <p className="color-story">{o.occasion}</p>}
                <p>{o.why_it_works}</p>
                {o.styling_tip && <p className="tip"><strong>Stylist tip</strong> {o.styling_tip}</p>}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  )
}
