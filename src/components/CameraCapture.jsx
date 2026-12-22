import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Full-screen in-app camera. Every shutter press hands a JPEG File to onCapture,
 * which saves it to the closet in the background, so you can keep shooting.
 */
export default function CameraCapture({ onCapture, onClose, onFallback, onPickFromLibrary, working = 0 }) {
  const videoRef = useRef(null)
  const streamRef = useRef(null)
  const [facing, setFacing] = useState('environment')
  const [canFlip, setCanFlip] = useState(false)
  const [torch, setTorch] = useState({ supported: false, on: false })
  const [status, setStatus] = useState('starting') // starting | live | error
  const [errMsg, setErrMsg] = useState('')
  const [flash, setFlash] = useState(false)
  const [shots, setShots] = useState([]) // object URLs of this session's thumbnails
  const [toast, setToast] = useState(null)

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
  }, [])

  // Start / restart the stream whenever the facing direction changes.
  useEffect(() => {
    let cancelled = false
    async function start() {
      setStatus('starting')
      stop()
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        setErrMsg("Live camera needs a secure (https) page. Use your phone's camera instead.")
        setStatus('error')
        return
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1920 } },
        })
        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return }
        streamRef.current = stream
        const video = videoRef.current
        video.srcObject = stream
        await video.play().catch(() => {})
        const track = stream.getVideoTracks()[0]
        const caps = track.getCapabilities?.() || {}
        setTorch({ supported: !!caps.torch, on: false })
        const devices = await navigator.mediaDevices.enumerateDevices()
        setCanFlip(devices.filter((d) => d.kind === 'videoinput').length > 1)
        setStatus('live')
      } catch (e) {
        if (cancelled) return
        setErrMsg(
          e?.name === 'NotAllowedError'
            ? 'Camera access was blocked. Allow it in your browser settings, or use your phone camera instead.'
            : e?.name === 'NotFoundError'
              ? 'No camera found on this device.'
              : `Couldn't start the camera (${e?.message || e?.name || 'unknown error'}).`
        )
        setStatus('error')
      }
    }
    start()
    return () => { cancelled = true }
  }, [facing, stop])

  // Stop the camera, free thumbnails and unlock scrolling when the camera closes.
  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => {
      stop()
      document.body.style.overflow = prev
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose, stop])

  const shotsRef = useRef(shots)
  shotsRef.current = shots
  useEffect(() => () => shotsRef.current.forEach((u) => URL.revokeObjectURL(u)), [])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 1600)
    return () => clearTimeout(t)
  }, [toast])

  async function toggleTorch() {
    const track = streamRef.current?.getVideoTracks()[0]
    if (!track) return
    try {
      await track.applyConstraints({ advanced: [{ torch: !torch.on }] })
      setTorch((t) => ({ ...t, on: !t.on }))
    } catch { /* torch not actually available */ }
  }

  async function shoot() {
    const video = videoRef.current
    if (status !== 'live' || !video?.videoWidth) return
    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    canvas.getContext('2d').drawImage(video, 0, 0)
    const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.92))
    if (!blob) return
    navigator.vibrate?.(30)
    setFlash(true)
    setTimeout(() => setFlash(false), 180)
    const file = new File([blob], `closet-${Date.now()}.jpg`, { type: 'image/jpeg' })
    setShots((s) => [URL.createObjectURL(blob), ...s].slice(0, 12))
    setToast('Saving to your closet…')
    onCapture(file)
  }

  return (
    <div className="cam" role="dialog" aria-modal="true" aria-label="Camera">
      <video ref={videoRef} className={facing === 'user' ? 'cam-video mirror' : 'cam-video'} playsInline muted autoPlay />
      {flash && <div className="cam-flash" />}

      {status === 'live' && (
        <div className="cam-guide" aria-hidden="true">
          <div className="cam-frame" />
          <p>Lay one piece flat or hang it on a plain background</p>
        </div>
      )}

      <div className="cam-top">
        <button className="cam-round" onClick={onClose} aria-label="Close camera">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
        <div className="cam-pill">
          {shots.length > 0 ? `${shots.length} taken` : 'In-app camera'}
          {working > 0 && <> · <span className="dot-pulse light" />saving {working}</>}
        </div>
        {torch.supported ? (
          <button className={torch.on ? 'cam-round on' : 'cam-round'} onClick={toggleTorch} aria-label="Toggle flash">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" /></svg>
          </button>
        ) : <span className="cam-round ghost" />}
      </div>

      {status === 'starting' && <div className="cam-center"><div className="spinner light" /></div>}

      {status === 'error' && (
        <div className="cam-center">
          <div className="cam-error">
            <p>{errMsg}</p>
            <button className="btn primary block" onClick={onFallback}>Use phone camera</button>
            <button className="btn block cam-ghost-btn" onClick={onPickFromLibrary}>Choose from photos</button>
          </div>
        </div>
      )}

      {toast && <div className="cam-toast">{toast}</div>}

      <div className="cam-bottom">
        <button className="cam-thumb" onClick={shots.length ? onClose : onPickFromLibrary}
          aria-label={shots.length ? 'Done, view closet' : 'Choose from photos'}>
          {shots[0] ? <img src={shots[0]} alt="" /> : (
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="2" /><path d="M21 16l-5-5-9 9" /></svg>
          )}
        </button>
        <button className="cam-shutter" onClick={shoot} disabled={status !== 'live'} aria-label="Take photo">
          <span />
        </button>
        {shots.length > 0 ? (
          <button className="cam-done" onClick={onClose}>Done</button>
        ) : canFlip ? (
          <button className="cam-round" onClick={() => setFacing((f) => (f === 'environment' ? 'user' : 'environment'))} aria-label="Switch camera">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><path d="M9 13a3 3 0 0 1 5.2-2M15 13a3 3 0 0 1-5.2 2" /><path d="M14.5 9.5v1.6h-1.6M9.5 16.5v-1.6h1.6" /></svg>
          </button>
        ) : <span className="cam-round ghost" />}
      </div>
    </div>
  )
}
