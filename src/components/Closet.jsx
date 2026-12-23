import { useEffect, useMemo, useRef, useState } from 'react'
import { CATEGORIES, FORMALITY, WEAR_TAGS, wearLabel, cleanTag, swatch } from '../lib/constants'
import { isStudio } from '../hooks/useWardrobe'
import ItemEditor from './ItemEditor'
import CameraCapture from './CameraCapture'
import { useToast } from './Toaster'

const XIcon = () => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
)

export default function Closet({ wardrobe, onStyle, profileState }) {
  const { items, loading, error, jobs, addPhotos, cancelJob, retryJob, dismissJob } = wardrobe
  const { toast } = useToast()
  // New photos show as their own cards; studio shots for existing pieces show on that piece's card.
  const pending = jobs.filter((j) => j.kind !== 'studio')
  const itemJobs = useMemo(() => new Map(jobs.filter((j) => j.itemId).map((j) => [j.itemId, j])), [jobs])

  // ── Select mode: pick many pieces, then make studio shots or delete them in one go ──
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState(() => new Set())
  const exitSelect = () => { setSelecting(false); setSelected(new Set()); setTagPanel(false) }
  const toggleSelect = (id) => setSelected((s) => {
    const next = new Set(s)
    if (next.has(id)) next.delete(id); else next.add(id)
    return next
  })
  useEffect(() => {
    if (!selecting) return
    const onKey = (e) => e.key === 'Escape' && exitSelect()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selecting])
  // Forget selections of pieces that were deleted meanwhile.
  useEffect(() => {
    setSelected((s) => {
      const ids = new Set(items.map((i) => i.id))
      const next = new Set([...s].filter((id) => ids.has(id)))
      return next.size === s.size ? s : next
    })
  }, [items])
  const [filter, setFilter] = useState('all')
  const [wear, setWear] = useState(null) // 'wear for' tag filter
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState(null)
  const [cameraOpen, setCameraOpen] = useState(false)
  // The studio switch is saved on the user's profile (falls back to this device if profiles aren't set up).
  const profile = profileState?.profile
  const [localStudio, setLocalStudio] = useState(() => localStorage.getItem('studio') !== 'off')
  const studio = profile ? profile.studio_default : localStudio
  const toggleStudio = () => {
    const next = !studio
    localStorage.setItem('studio', next ? 'on' : 'off')
    setLocalStudio(next)
    if (profile) profileState.save({ studio_default: next }).catch(() => {})
  }
  const cameraRef = useRef(null)
  const uploadRef = useRef(null)

  const counts = useMemo(() => {
    const c = {}
    items.forEach((i) => { c[i.category] = (c[i.category] || 0) + 1 })
    return c
  }, [items])

  const wearCounts = useMemo(() => {
    const c = {}
    items.forEach((i) => i.wear_tags.forEach((t) => { c[t] = (c[t] || 0) + 1 }))
    return c
  }, [items])
  const wearList = [...WEAR_TAGS.filter((t) => wearCounts[t]), ...Object.keys(wearCounts).filter((t) => !WEAR_TAGS.includes(t)).sort()]

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return items.filter((i) => {
      if (filter !== 'all' && i.category !== filter) return false
      if (wear && wearCounts[wear] && !i.wear_tags.includes(wear)) return false
      if (!q) return true
      return [i.name, i.brand, i.subcategory, i.pattern, i.material, ...i.colors, ...i.style_tags, ...i.wear_tags].join(' ').toLowerCase().includes(q)
    })
  }, [items, filter, wear, wearCounts, query])

  // Photos are processed by a shared background queue (useWardrobe), so they keep going
  // while you browse other pieces, open the editor or switch tabs.
  function handleFiles(fileList) {
    const files = Array.from(fileList || []).filter((f) => f.type.startsWith('image/') || /\.(heic|heif)$/i.test(f.name))
    addPhotos(files, { studio })
  }

  const selectedItems = items.filter((i) => selected.has(i.id))
  const studioable = selectedItems.filter((i) => !isStudio(i) && !itemJobs.has(i.id))
  const allVisibleSelected = visible.length > 0 && visible.every((i) => selected.has(i.id))
  const selectAll = () => setSelected(allVisibleSelected ? new Set() : new Set(visible.map((i) => i.id)))

  function bulkStudio() {
    const n = wardrobe.studioItems(studioable)
    const skipped = selectedItems.length - n
    if (skipped) toast({ type: 'info', message: `${n} queued · ${skipped} already ${skipped > 1 ? 'have' : 'has'} a studio shot` })
    exitSelect()
  }

  const [tagPanel, setTagPanel] = useState(false)
  const [bulkBrand, setBulkBrand] = useState('')
  const [bulkTag, setBulkTag] = useState('')
  const tagOptions = [...new Set([...WEAR_TAGS, ...Object.keys(wearCounts)])]
  async function applyBulk({ tag, brand }) {
    const list = selectedItems
    if (!list.length) return
    try {
      const { removed } = await wardrobe.tagItems(list, { tag, brand })
      const n = list.length + (list.length > 1 ? ' pieces' : ' piece')
      toast({ type: 'success', message: tag ? (removed ? `Removed “${wearLabel(tag)}” from ${n}` : `Tagged ${n} “${wearLabel(tag)}”`) : (brand ? `Brand set to ${brand} on ${n}` : `Brand cleared on ${n}`) })
    } catch (e) { toast({ type: 'error', message: e.message }) }
  }

  function bulkDelete() {
    const list = selectedItems
    if (!list.length) return
    const pendingDelete = wardrobe.softDeleteMany(list)
    exitSelect()
    toast({
      type: 'delete',
      message: list.length === 1 ? `Deleted “${list[0].name}”` : `Deleted ${list.length} pieces`,
      action: { label: 'Undo', onClick: pendingDelete.undo },
      onExpire: () => pendingDelete.commit().catch((e) => toast({ type: 'error', message: e.message })),
    })
  }

  const working = jobs.filter((j) => j.status !== 'error').length
  const openNativeCamera = () => { setCameraOpen(false); cameraRef.current?.click() }
  const openLibrary = () => { setCameraOpen(false); uploadRef.current?.click() }


  const editingItem = items.find((i) => i.id === editing)

  return (
    <section>
      <div className="section-head">
        <div>
          <p className="eyebrow">Your wardrobe</p>
          <h1 className="display">The Closet</h1>
        </div>
        <div className="add-actions">
          <button className="btn primary hide-mobile" onClick={() => setCameraOpen(true)}>
            <CameraIcon /> Take photo
          </button>
          <button className="btn" onClick={() => uploadRef.current?.click()}><UploadIcon /> Upload</button>
          <button className={studio ? 'studio-toggle on' : 'studio-toggle'} onClick={toggleStudio} role="switch" aria-checked={studio}
            title="Remove the background and fix the lighting for a clean product photo">
            <span className="studio-knob" /> Studio shots
          </button>
          <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden
            onChange={(e) => { handleFiles(e.target.files); e.target.value = '' }} />
          <input ref={uploadRef} type="file" accept="image/*" multiple hidden
            onChange={(e) => { handleFiles(e.target.files); e.target.value = '' }} />
        </div>
      </div>

      {items.length > 0 && (
        <div className="toolbar">
          <div className="chips">
            <button className={filter === 'all' ? 'chip active' : 'chip'} onClick={() => setFilter('all')}>
              All <span>{items.length}</span>
            </button>
            {CATEGORIES.filter((c) => counts[c.id]).map((c) => (
              <button key={c.id} className={filter === c.id ? 'chip active' : 'chip'} onClick={() => setFilter(c.id)}>
                {c.label} <span>{counts[c.id]}</span>
              </button>
            ))}
            {wearList.length > 0 && <span className="chip-sep" aria-hidden="true" />}
            {wearList.map((t) => (
              <button key={t} className={wear === t ? 'chip wear active' : 'chip wear'} onClick={() => setWear(wear === t ? null : t)}>
                {wearLabel(t)} <span>{wearCounts[t]}</span>
              </button>
            ))}
          </div>
          <div className="toolbar-right">
            <input className="search" placeholder="Search color, fabric, style…" value={query} onChange={(e) => setQuery(e.target.value)} />
            <button className={selecting ? 'btn select-btn active' : 'btn select-btn'} onClick={() => (selecting ? exitSelect() : setSelecting(true))}>
              {selecting ? 'Done' : 'Select'}
            </button>
          </div>
        </div>
      )}

      {error && <p className="notice error">{error}</p>}
      {loading ? (
        <div className="center-block"><div className="spinner" /></div>
      ) : items.length === 0 && pending.length === 0 ? (
        <DropZone onFiles={handleFiles} onPick={() => uploadRef.current?.click()} onCamera={() => setCameraOpen(true)} />
      ) : (
        <div className="grid">
          {pending.map((job) => (
            <div key={job.id} className={`card pending ${job.status}`}>
              <div className="card-img">
                <img src={job.preview} alt="" />
                {job.status !== 'error' && (
                  <button className="job-cancel" onClick={() => cancelJob(job.id)} aria-label="Cancel this photo" title="Cancel">
                    <XIcon />
                  </button>
                )}
              </div>
              <div className="card-body">
                {job.status === 'queued' ? (
                  <p className="muted small">Waiting…</p>
                ) : job.status === 'working' ? (
                  <p className="muted small"><span className="dot-pulse" /> {stageLabel(job)}</p>
                ) : (
                  <>
                    <p className="error-text small">{job.error}</p>
                    <div className="row gap-s">
                      <button className="btn tiny" onClick={() => retryJob(job.id)}>Retry</button>
                      <button className="btn tiny ghost" onClick={() => dismissJob(job.id)}>Dismiss</button>
                    </div>
                  </>
                )}
              </div>
            </div>
          ))}
          {visible.map((item) => {
            const job = itemJobs.get(item.id)
            const isSel = selected.has(item.id)
            return (
            <div key={item.id} className={`card-wrap${isSel ? ' selected' : ''}${selecting ? ' selecting' : ''}`}>
            <button className="card" onClick={() => (selecting ? toggleSelect(item.id) : setEditing(item.id))}
              aria-pressed={selecting ? isSel : undefined}>
              <div className="card-img">
                {wardrobe.urlFor(item) ? <img src={wardrobe.urlFor(item)} alt={item.name} loading="lazy" /> : <div className="img-ph" />}
                {job && (
                  <div className={`card-busy ${job.status}`}>
                    <span>{job.status === 'queued' ? 'Waiting…' : <><span className="dot-pulse" /> {stageLabel(job)}</>}</span>
                  </div>
                )}
              </div>
              <div className="card-body">
                {item.brand && <p className="card-brand">{item.brand}</p>}
                <p className="card-title">{item.name}</p>
                <div className="row between">
                  <div className="swatches">
                    {item.colors.slice(0, 4).map((c) => (
                      <span key={c} className="swatch" style={{ background: swatch(c) }} title={c} />
                    ))}
                  </div>
                  <span className="muted tiny-text">{FORMALITY[item.formality]}</span>
                </div>
              </div>
            </button>
            {job && !selecting && (
              <button className="job-cancel" onClick={() => cancelJob(job.id)} aria-label={`Cancel studio shot for ${item.name}`} title="Cancel">
                <XIcon />
              </button>
            )}
            {selecting && <span className="select-check" aria-hidden="true">{isSel ? '✓' : ''}</span>}
            </div>
            )
          })}
        </div>
      )}
      {items.length > 0 && visible.length === 0 && pending.length === 0 && <p className="muted center">Nothing matches that filter.</p>}

      {selecting ? (
        <div className="bulk-bar" role="toolbar" aria-label="Bulk edit">
          <div className="bulk-top">
            <span className="bulk-count">{selected.size ? `${selected.size} selected` : 'Tap pieces to select'}</span>
            <button className="link-btn" onClick={selectAll}>{allVisibleSelected ? 'Clear' : 'Select all'}</button>
          </div>
          {tagPanel && (
            <div className="bulk-tags">
              <p className="eyebrow">Wear for · tap to add, tap again to remove</p>
              <div className="chips">
                {tagOptions.map((t) => {
                  const all = selectedItems.length > 0 && selectedItems.every((i) => i.wear_tags.includes(t))
                  return <button key={t} className={all ? 'chip active' : 'chip'} disabled={!selectedItems.length} onClick={() => applyBulk({ tag: t })}>{wearLabel(t)}</button>
                })}
                <form className="tag-add" onSubmit={(e) => { e.preventDefault(); const t = cleanTag(bulkTag); if (t) applyBulk({ tag: t }); setBulkTag('') }}>
                  <input value={bulkTag} onChange={(e) => setBulkTag(e.target.value)} placeholder="+ Own tag" maxLength={24} aria-label="Add your own tag" />
                </form>
              </div>
              <form className="bulk-brand" onSubmit={(e) => { e.preventDefault(); applyBulk({ brand: bulkBrand.trim() }) }}>
                <input value={bulkBrand} onChange={(e) => setBulkBrand(e.target.value)} placeholder="Brand for all selected" maxLength={60} aria-label="Brand" />
                <button className="btn" type="submit" disabled={!selectedItems.length}>Set brand</button>
              </form>
            </div>
          )}
          <div className="bulk-actions">
            <button className="btn" disabled={!studioable.length} onClick={bulkStudio}
              title="Remove backgrounds and fix lighting; photos that are already clean are left as they are">
              ✦ Studio{studioable.length ? ` (${studioable.length})` : ''}
            </button>
            {wardrobe.tagsReady !== false && (
              <button className={tagPanel ? 'btn active-soft' : 'btn'} onClick={() => setTagPanel((v) => !v)}>Tag</button>
            )}
            <button className="btn danger" disabled={!selected.size} onClick={bulkDelete}>Delete</button>
            <button className="btn primary" onClick={exitSelect}>Done</button>
          </div>
        </div>
      ) : (
        <button className="fab" onClick={() => setCameraOpen(true)} aria-label="Take photo">
          <CameraIcon size={26} />
          {working > 0 && <span className="fab-badge">{working}</span>}
        </button>
      )}

      {cameraOpen && (
        <CameraCapture
          onCapture={(file) => handleFiles([file])}
          onClose={() => setCameraOpen(false)}
          onFallback={openNativeCamera}
          onPickFromLibrary={openLibrary}
          working={working}
        />
      )}

      {editingItem && (
        <ItemEditor item={editingItem} wardrobe={wardrobe} onClose={() => setEditing(null)}
          onStyle={() => { setEditing(null); onStyle(editingItem.id) }} />
      )}
    </section>
  )
}

function stageLabel(job) {
  switch (job.stage) {
    case 'download': return `Getting studio tools ready… ${Math.round((job.progress || 0) * 100)}%`
    case 'studio': return 'Removing background…'
    case 'studio-skipped':
    case 'upload':
      if (job.note === 'clean') return 'Already clean, kept as is'
      return job.note ? 'Kept the original photo' : 'Saving…'
    case 'ai': return 'Tagging with AI…'
    default: return 'Preparing…'
  }
}

function DropZone({ onFiles, onPick, onCamera }) {
  const [over, setOver] = useState(false)
  return (
    <div
      className={over ? 'dropzone over' : 'dropzone'}
      onDragOver={(e) => { e.preventDefault(); setOver(true) }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); onFiles(e.dataTransfer.files) }}
      onClick={onPick}
    >
      <div className="hanger">
        <svg viewBox="0 0 64 64" width="56" height="56"><path d="M32 14a6 6 0 0 1 6 6c0 3-2 4.5-4 5.6V28l20 12.5c2 1.3 1.1 4.5-1.3 4.5H11.3c-2.4 0-3.3-3.2-1.3-4.5L30 28v-4.2c0-1.2 1-2 2-2a2.5 2.5 0 1 0-2.5-2.6" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </div>
      <h2 className="display">Your closet is empty</h2>
      <p className="muted hide-mobile">Drop photos here or click to upload. Lay each piece flat or hang it against a plain background for best results.</p>
      <p className="muted show-mobile">Snap each piece laid flat or on a hanger against a plain background.</p>
      <div className="dropzone-actions" onClick={(e) => e.stopPropagation()}>
        <button className="btn primary lg" onClick={onCamera}><CameraIcon /> Take a photo</button>
        <button className="btn lg" onClick={onPick}><UploadIcon /> Upload photos</button>
      </div>
    </div>
  )
}

function UploadIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" />
    </svg>
  )
}

function CameraIcon({ size = 18 }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" /><circle cx="12" cy="13.5" r="3.5" />
    </svg>
  )
}
