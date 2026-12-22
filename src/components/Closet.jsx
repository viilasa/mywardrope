import { useMemo, useRef, useState } from 'react'
import { CATEGORIES, FORMALITY, swatch } from '../lib/constants'
import ItemEditor from './ItemEditor'
import CameraCapture from './CameraCapture'

export default function Closet({ wardrobe, onStyle }) {
  const { items, loading, error, addItem } = wardrobe
  const [filter, setFilter] = useState('all')
  const [query, setQuery] = useState('')
  const [pending, setPending] = useState([])
  const [editing, setEditing] = useState(null)
  const [cameraOpen, setCameraOpen] = useState(false)
  const [studio, setStudio] = useState(() => localStorage.getItem('studio') !== 'off')
  const studioRef = useRef(studio)
  studioRef.current = studio
  const toggleStudio = () => setStudio((v) => { localStorage.setItem('studio', v ? 'off' : 'on'); return !v })
  const queueRef = useRef(Promise.resolve())
  const cameraRef = useRef(null)
  const uploadRef = useRef(null)

  const counts = useMemo(() => {
    const c = {}
    items.forEach((i) => { c[i.category] = (c[i.category] || 0) + 1 })
    return c
  }, [items])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return items.filter((i) => {
      if (filter !== 'all' && i.category !== filter) return false
      if (!q) return true
      return [i.name, i.subcategory, i.pattern, i.material, ...i.colors, ...i.style_tags].join(' ').toLowerCase().includes(q)
    })
  }, [items, filter, query])

  async function handleFiles(fileList) {
    const files = Array.from(fileList || []).filter((f) => f.type.startsWith('image/') || /\.(heic|heif)$/i.test(f.name))
    if (!files.length) return
    const jobs = files.map((file) => ({ id: crypto.randomUUID(), file, preview: URL.createObjectURL(file), status: 'working' }))
    setPending((p) => [...jobs, ...p])
    // One shared queue, so rapid camera shots upload one after another instead of all at once.
    for (const job of jobs) {
      queueRef.current = queueRef.current.then(async () => {
        const patch = (p) => setPending((list) => list.map((j) => (j.id === job.id ? { ...j, ...p } : j)))
        try {
          await addItem(job.file, {
            studio: studioRef.current,
            onStage: (stage, detail) => patch(stage === 'download' ? { stage, progress: detail } : { stage, note: detail ?? undefined }),
          })
          setPending((p) => p.filter((j) => j.id !== job.id))
          URL.revokeObjectURL(job.preview)
        } catch (e) {
          setPending((p) => p.map((j) => (j.id === job.id ? { ...j, status: 'error', error: e.message } : j)))
        }
      })
    }
  }

  const working = pending.filter((j) => j.status === 'working').length
  const openNativeCamera = () => { setCameraOpen(false); cameraRef.current?.click() }
  const openLibrary = () => { setCameraOpen(false); uploadRef.current?.click() }

  const retry = (job) => {
    setPending((p) => p.filter((j) => j.id !== job.id))
    handleFiles([job.file])
  }
  const dismiss = (job) => {
    URL.revokeObjectURL(job.preview)
    setPending((p) => p.filter((j) => j.id !== job.id))
  }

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
          </div>
          <input className="search" placeholder="Search color, fabric, style…" value={query} onChange={(e) => setQuery(e.target.value)} />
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
              <div className="card-img"><img src={job.preview} alt="" /></div>
              <div className="card-body">
                {job.status === 'working' ? (
                  <p className="muted small"><span className="dot-pulse" /> {stageLabel(job)}</p>
                ) : (
                  <>
                    <p className="error-text small">{job.error}</p>
                    <div className="row gap-s">
                      <button className="btn tiny" onClick={() => retry(job)}>Retry</button>
                      <button className="btn tiny ghost" onClick={() => dismiss(job)}>Dismiss</button>
                    </div>
                  </>
                )}
              </div>
            </div>
          ))}
          {visible.map((item) => (
            <button key={item.id} className="card" onClick={() => setEditing(item.id)}>
              <div className="card-img">
                {wardrobe.urlFor(item) ? <img src={wardrobe.urlFor(item)} alt={item.name} loading="lazy" /> : <div className="img-ph" />}
              </div>
              <div className="card-body">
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
          ))}
        </div>
      )}
      {items.length > 0 && visible.length === 0 && pending.length === 0 && <p className="muted center">Nothing matches that filter.</p>}

      <button className="fab" onClick={() => setCameraOpen(true)} aria-label="Take photo">
        <CameraIcon size={26} />
        {working > 0 && <span className="fab-badge">{working}</span>}
      </button>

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
    case 'upload': return job.note ? 'Kept the original photo' : 'Saving…'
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
