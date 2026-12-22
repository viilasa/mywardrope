import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'

// App-wide toasts + confirm dialog.
//   const { toast, confirm } = useToast()
//   toast({ message: 'Saved', type: 'success' })
//   toast({ message: 'Deleted', action: { label: 'Undo', onClick: undo }, onExpire: commit })
//   if (await confirm({ title: 'Sign out?', confirmLabel: 'Sign out', danger: true })) ...

const ToastContext = createContext(null)
const MAX_TOASTS = 3

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([])
  const [dialog, setDialog] = useState(null)
  const timers = useRef(new Map())

  const close = useCallback((id, reason) => {
    clearTimeout(timers.current.get(id))
    timers.current.delete(id)
    setToasts((list) => {
      const t = list.find((x) => x.id === id)
      // Anything that wasn't "Undo"-ed is final: run onExpire (e.g. really delete).
      if (t && reason !== 'action') queueMicrotask(() => t.onExpire?.())
      return list.filter((x) => x.id !== id)
    })
  }, [])

  const toast = useCallback((opts) => {
    const raw = typeof opts === 'string' ? { message: opts } : opts
    // "Undo" and "expire" are mutually exclusive and each must run at most once.
    let settled = false
    const once = (fn) => () => { if (settled) return; settled = true; fn?.() }
    const t = { ...raw, onExpire: once(raw.onExpire), action: raw.action && { ...raw.action, onClick: once(raw.action.onClick) } }
    const id = crypto.randomUUID()
    const duration = t.duration ?? (t.action ? 6000 : t.type === 'error' ? 5000 : 3000)
    setToasts((list) => {
      const next = [...list, { ...t, id, duration }]
      // Too many on screen: retire the oldest (its onExpire still runs).
      next.slice(0, Math.max(0, next.length - MAX_TOASTS)).forEach((old) => queueMicrotask(() => close(old.id, 'overflow')))
      return next
    })
    timers.current.set(id, setTimeout(() => close(id, 'timeout'), duration))
    return id
  }, [close])

  const confirm = useCallback((opts) => new Promise((resolve) => setDialog({ ...opts, resolve })), [])
  const answer = (ok) => { dialog?.resolve(ok); setDialog(null) }

  // Leaving the page: commit pending actions (like an undoable delete) right away.
  useEffect(() => {
    const flush = () => setToasts((list) => { list.forEach((t) => t.onExpire?.()); return [] })
    window.addEventListener('pagehide', flush)
    return () => window.removeEventListener('pagehide', flush)
  }, [])

  const value = useMemo(() => ({ toast, confirm, dismiss: (id) => close(id, 'dismiss') }), [toast, confirm, close])

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toasts" aria-live="polite" aria-atomic="false">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.type || 'info'}`} role={t.type === 'error' ? 'alert' : 'status'}>
            <ToastIcon type={t.type} />
            <span className="toast-msg">{t.message}</span>
            {t.action && (
              <button className="toast-action" onClick={() => { t.action.onClick(); close(t.id, 'action') }}>{t.action.label}</button>
            )}
            <button className="toast-x" onClick={() => close(t.id, 'dismiss')} aria-label="Dismiss">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
            {t.action && <span className="toast-timer" style={{ animationDuration: `${t.duration}ms` }} />}
          </div>
        ))}
      </div>
      {dialog && <ConfirmDialog {...dialog} onAnswer={answer} />}
    </ToastContext.Provider>
  )
}

export function useToast() {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast must be used inside <ToastProvider>')
  return ctx
}

function ConfirmDialog({ title, message, confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger, onAnswer }) {
  const okRef = useRef(null)
  useEffect(() => {
    okRef.current?.focus()
    const onKey = (e) => e.key === 'Escape' && onAnswer(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onAnswer])
  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onAnswer(false)}>
      <div className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="dlg-title" aria-describedby={message ? 'dlg-msg' : undefined}>
        <h2 id="dlg-title" className="dialog-title">{title}</h2>
        {message && <p id="dlg-msg" className="muted">{message}</p>}
        <div className="dialog-actions">
          <button className="btn" onClick={() => onAnswer(false)}>{cancelLabel}</button>
          <button ref={okRef} className={danger ? 'btn danger-solid' : 'btn primary'} onClick={() => onAnswer(true)}>{confirmLabel}</button>
        </div>
      </div>
    </div>
  )
}

function ToastIcon({ type }) {
  const common = { viewBox: '0 0 24 24', width: 18, height: 18, fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', className: 'toast-icon', 'aria-hidden': true }
  if (type === 'success') return <svg {...common}><circle cx="12" cy="12" r="9" /><path d="M8 12.5l2.7 2.7L16 9.8" /></svg>
  if (type === 'error') return <svg {...common}><circle cx="12" cy="12" r="9" /><path d="M12 7.5v5.5M12 16.5v.01" /></svg>
  if (type === 'delete') return <svg {...common}><path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 12.5h9l1-12.5" /></svg>
  if (type === 'like') return <svg {...common} fill="currentColor" stroke="none"><path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z" /></svg>
  return <svg {...common}><circle cx="12" cy="12" r="9" /><path d="M12 11v5.5M12 7.5v.01" /></svg>
}
