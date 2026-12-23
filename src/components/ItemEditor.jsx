import { useEffect, useRef, useState } from 'react'
import { CATEGORIES, SEASONS, FORMALITY, WEAR_TAGS, wearLabel, cleanTag } from '../lib/constants'
import { isStudio } from '../hooks/useWardrobe'
import { useToast } from './Toaster'
import { retitle } from '../lib/retitle'

const toList = (s) => s.split(',').map((x) => x.trim()).filter(Boolean)
// Details that show up in a title: changing one updates the title to match.
const TITLE_FIELDS = new Set(['brand', 'colors', 'pattern', 'material', 'subcategory', 'category'])

export default function ItemEditor({ item, wardrobe, onClose, onStyle }) {
  const [form, setForm] = useState(() => ({
    name: item.name, category: item.category, subcategory: item.subcategory, pattern: item.pattern,
    material: item.material, colors: item.colors.join(', '), style_tags: item.style_tags.join(', '),
    seasons: item.seasons, formality: item.formality, notes: item.notes,
    brand: item.brand ?? '', wear_tags: item.wear_tags ?? [],
  }))
  // The title and details it was last written for. Every edit re-derives the title from here,
  // so typing a colour letter by letter never mangles it; editing the title by hand moves the base.
  const titleBase = useRef(null)
  if (!titleBase.current) titleBase.current = { name: item.name, form }
  const [newTag, setNewTag] = useState('')
  const tagsReady = wardrobe.tagsReady !== false
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const { toast } = useToast()
  const [studioBusy, setStudioBusy] = useState(null) // null | label
  const studioCtrl = useRef(null)
  const bulkBusy = wardrobe.jobs.some((j) => j.itemId === item.id) // a bulk studio shot is already on it

  async function studio() {
    const ctrl = new AbortController()
    studioCtrl.current = ctrl
    setStudioBusy('Removing background…'); setErr(null)
    try {
      await wardrobe.makeStudio(item, (stage, p) => stage === 'download' && !ctrl.signal.aborted && setStudioBusy(`Getting studio tools ready… ${Math.round(p * 100)}%`), ctrl.signal)
      toast({ type: 'success', message: 'Studio shot ready' })
    } catch (e) {
      if (e.name === 'Cancelled' || e.name === 'AbortError') return
      if (e.name === 'AlreadyClean') return toast({ type: 'info', message: 'This photo is already clean, so nothing was changed' })
      setErr(e.name === 'StudioSkip' || /cut out|separate/i.test(e.message) ? `${e.message}. Try a photo with a plainer background.` : e.message)
    } finally {
      if (studioCtrl.current === ctrl) { studioCtrl.current = null; setStudioBusy(null) }
    }
  }
  const cancelStudio = () => { studioCtrl.current?.abort(); studioCtrl.current = null; setStudioBusy(null) }
  // Closing the editor stops a studio shot that's still running.
  useEffect(() => () => studioCtrl.current?.abort(), [])

  async function revert() {
    setStudioBusy('Restoring original…'); setErr(null)
    try {
      await wardrobe.revertStudio(item)
      toast({ type: 'success', message: 'Original photo restored' })
    } catch (e) { setErr(e.message) } finally { setStudioBusy(null) }
  }
  const set = (k) => (e) => {
    const value = e.target.value
    setForm((f) => {
      const next = { ...f, [k]: value }
      if (k === 'name') titleBase.current = { name: value, form: next }
      else if (TITLE_FIELDS.has(k)) next.name = retitle(titleBase.current.name, titleBase.current.form, next)
      return next
    })
  }

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  async function save() {
    setBusy(true); setErr(null)
    try {
      const { brand, wear_tags, ...rest } = form
      await wardrobe.updateItem(item.id, {
        ...rest, ...(tagsReady ? { brand: brand.trim(), wear_tags } : {}), colors: toList(form.colors), style_tags: toList(form.style_tags), formality: Number(form.formality),
      })
      toast({ type: 'success', message: 'Changes saved' })
      onClose()
    } catch (e) { setErr(e.message) } finally { setBusy(false) }
  }

  // Undoable delete: the piece disappears now and is only really deleted when the toast runs out.
  function remove() {
    studioCtrl.current?.abort()
    const pending = wardrobe.softDelete(item)
    onClose()
    toast({
      type: 'delete',
      message: `Deleted “${item.name}”`,
      action: { label: 'Undo', onClick: pending.undo },
      onExpire: () => pending.commit().catch((e) => toast({ type: 'error', message: `Couldn't delete: ${e.message}` })),
    })
  }

  const toggleWear = (t) => setForm((f) => ({
    ...f, wear_tags: f.wear_tags.includes(t) ? f.wear_tags.filter((x) => x !== t) : [...f.wear_tags, t],
  }))
  function addCustomTag(e) {
    e?.preventDefault()
    const t = cleanTag(newTag)
    if (t && !form.wear_tags.includes(t)) setForm((f) => ({ ...f, wear_tags: [...f.wear_tags, t] }))
    setNewTag('')
  }
  const wearOptions = [...new Set([...WEAR_TAGS, ...form.wear_tags])]

  const toggleSeason = (s) => setForm((f) => ({
    ...f, seasons: f.seasons.includes(s) ? f.seasons.filter((x) => x !== s) : [...f.seasons, s],
  }))

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={`Edit ${item.name}`}>
        <div className="modal-img">
          <img src={wardrobe.urlFor(item)} alt={item.name} />
          {studioBusy && (
            <div className="modal-img-busy">
              <span><span className="dot-pulse" /> {studioBusy}
                {studioCtrl.current && (
                  <button className="job-cancel" onClick={cancelStudio} aria-label="Cancel studio shot" title="Cancel">
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
                  </button>
                )}
              </span>
            </div>
          )}
          <div className="studio-actions">
            {isStudio(item) ? (
              <button className="btn tiny" onClick={revert} disabled={!!studioBusy || busy}>↺ Use original photo</button>
            ) : (
              <button className="btn tiny" onClick={studio} disabled={!!studioBusy || busy || bulkBusy}>
                {bulkBusy ? 'Studio shot in progress…' : '✦ Make studio shot'}
              </button>
            )}
          </div>
        </div>
        <div className="modal-form">
          <div className="row between">
            <p className="eyebrow">AI-tagged · edit anything</p>
            <button className="icon-btn" onClick={onClose} aria-label="Close">×</button>
          </div>
          <input className="title-input" value={form.name} onChange={set('name')} aria-label="Title" />
          <p className="tiny-text muted title-hint">Updates as you change brand, colour, pattern, material or type</p>

          {tagsReady && (
            <>
              <label className="field"><span>Brand</span>
                <input value={form.brand} onChange={set('brand')} placeholder="e.g. Zara, Uniqlo, Levi's" maxLength={60} />
              </label>
              <div className="field"><span>Wear for</span>
                <div className="chips">
                  {wearOptions.map((t) => (
                    <button key={t} type="button" className={form.wear_tags.includes(t) ? 'chip active' : 'chip'} onClick={() => toggleWear(t)}>{wearLabel(t)}</button>
                  ))}
                  <form className="tag-add" onSubmit={addCustomTag}>
                    <input value={newTag} onChange={(e) => setNewTag(e.target.value)} placeholder="+ Own tag" maxLength={24} aria-label="Add your own tag" />
                    {newTag.trim() && <button type="submit" className="chip active">Add</button>}
                  </form>
                </div>
              </div>
            </>
          )}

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
