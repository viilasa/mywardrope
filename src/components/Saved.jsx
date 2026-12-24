import { useState } from 'react'
import OutfitBoard from './OutfitBoard'
import { HeartButton } from './Stylist'
import { useToast } from './Toaster'

/** Grid of liked looks with an unlike heart. Used by the Liked tab and the Profile page. */
export function LikedGrid({ likes, wardrobe, limit }) {
  const [busy, setBusy] = useState({})
  const [err, setErr] = useState(null)
  const { toast } = useToast()
  const list = limit ? likes.likes.slice(0, limit) : likes.likes

  async function unlike(o) {
    setBusy((b) => ({ ...b, [o.id]: true }))
    try {
      await likes.unlike(o.id)
      toast({
        message: `Removed “${o.name}”`,
        action: { label: 'Undo', onClick: () => likes.like({ name: o.name, item_ids: o.item_ids, why_it_works: o.why_it_works, styling_tip: o.styling_tip }, o.occasion).catch(() => {}) },
      })
    } catch (e) { setErr(e.message) } finally { setBusy((b) => ({ ...b, [o.id]: false })) }
  }

  return (
    <>
      {err && <p className="notice error">{err}</p>}
      <div className="looks saved-grid">
        {list.map((o) => (
          <article key={o.id} className="look panel">
            <OutfitBoard itemIds={o.item_ids} wardrobe={wardrobe} />
            <div className="look-body">
              <div className="row between">
                <h3 className="display">{o.name}</h3>
                <HeartButton liked busy={busy[o.id]} onClick={() => unlike(o)} />
              </div>
              {o.occasion && <p className="color-story">{o.occasion}</p>}
              {o.why_it_works && <p>{o.why_it_works}</p>}
              {o.styling_tip && <p className="styling-tip"><span aria-hidden="true">✦</span> {o.styling_tip}</p>}
            </div>
          </article>
        ))}
      </div>
    </>
  )
}

export default function Saved({ wardrobe, likes, goToStylist }) {
  return (
    <section>
      <div className="section-head">
        <div>
          <p className="eyebrow">Lookbook</p>
          <h1 className="display">Liked looks</h1>
        </div>
      </div>
      {likes.error && <p className="notice error">{likes.error}</p>}
      {likes.likes === null ? (
        <div className="center-block"><div className="spinner" /></div>
      ) : likes.likes.length === 0 ? (
        <div className="panel narrow center">
          <p className="muted">No liked looks yet. Tap the heart on any outfit the stylist creates.</p>
          <button className="btn primary" onClick={goToStylist}>Open the stylist</button>
        </div>
      ) : (
        <LikedGrid likes={likes} wardrobe={wardrobe} />
      )}
    </section>
  )
}
