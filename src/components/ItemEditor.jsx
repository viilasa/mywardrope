import { useEffect, useState } from 'react'
import { CATEGORIES, SEASONS, FORMALITY } from '../lib/constants'

const toList = (s) => s.split(',').map((x) => x.trim()).filter(Boolean)

export default function ItemEditor({ item, wardrobe, onClose, onStyle }) {
  const [form, setForm] = useState(() => ({
    name: item.name, category: item.category, subcategory: item.subcategory, pattern: item.pattern,
    material: item.material, colors: item.colors.join(', '), style_tags: item.style_tags.join(', '),
    seasons: item.seasons, formality: item.formality, notes: item.notes,
  }))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  async function save() {
    setBusy(true); setErr(null)
    try {
      await wardrobe.updateItem(item.id, {
        ...form, colors: toList(form.colors), style_tags: toList(form.style_tags), formality: Number(form.formality),
      })
      onClose()
    } catch (e) { setErr(e.message) } finally { setBusy(false) }
  }

  async function remove() {
    if (!window.confirm(`Remove "${item.name}" from your closet?`)) return
    setBusy(true)
    try { await wardrobe.deleteItem(item); onClose() } catch (e) { setErr(e.message); setBusy(false) }
  }

  const toggleSeason = (s) => setForm((f) => ({
    ...f, seasons: f.seasons.includes(s) ? f.seasons.filter((x) => x !== s) : [...f.seasons, s],
  }))

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={`Edit ${item.name}`}>
        <div className="modal-img">
          <img src={wardrobe.urlFor(item)} alt={item.name} />
        </div>
        <div className="modal-form">
          <div className="row between">
            <p className="eyebrow">AI-tagged · edit anything</p>
            <button className="icon-btn" onClick={onClose} aria-label="Close">×</button>
          </div>
          <input className="title-input" value={form.name} onChange={set('name')} />

          <div className="two-col">
            <label className="field"><span>Category</span>
              <select value={form.category} onChange={set('category')}>
                {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </label>
            <label className="field"><span>Type</span><input value={form.subcategory} onChange={set('subcategory')} /></label>
            <label className="field"><span>Colors</span><input value={form.colors} onChange={set('colors')} placeholder="navy, white" /></label>
            <label className="field"><span>Pattern</span><input value={form.pattern} onChange={set('pattern')} /></label>
            <label className="field"><span>Material</span><input value={form.material} onChange={set('material')} /></label>
            <label className="field"><span>Style tags</span><input value={form.style_tags} onChange={set('style_tags')} /></label>
          </div>

          <div className="field"><span>Seasons</span>
            <div className="chips">
              {SEASONS.map((s) => (
                <button key={s} type="button" className={form.seasons.includes(s) ? 'chip active' : 'chip'} onClick={() => toggleSeason(s)}>{s}</button>
              ))}
            </div>
          </div>

          <label className="field"><span>Formality — {FORMALITY[form.formality]}</span>
            <input type="range" min="1" max="5" value={form.formality} onChange={set('formality')} />
          </label>
          <label className="field"><span>Notes for the stylist</span>
            <input value={form.notes} onChange={set('notes')} placeholder="e.g. runs small, favourite piece, only for work" />
          </label>

          {err && <p className="notice error">{err}</p>}
          <div className="row between wrap gap-s modal-actions">
            <button className="btn ghost danger" onClick={remove} disabled={busy}>Delete</button>
            <div className="row gap-s">
              <button className="btn" onClick={onStyle} disabled={busy}>✦ Style this piece</button>
              <button className="btn primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
