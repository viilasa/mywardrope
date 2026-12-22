// Main-thread side of the studio pipeline: hands photos to a background worker and lets callers cancel.
import { StudioSkip } from './studioCore'

export { StudioSkip }

export class Cancelled extends Error { name = 'Cancelled' }

const small = () => window.matchMedia?.('(pointer: coarse)').matches

let worker = null
let workerBroken = false
const waiting = new Map() // id → { resolve, reject, onProgress, blob, options }

function getWorker() {
  if (worker || workerBroken) return worker
  try {
    worker = new Worker(new URL('./studio.worker.js', import.meta.url), { type: 'module' })
  } catch {
    workerBroken = true
    return null
  }
  worker.onmessage = ({ data }) => {
    const job = waiting.get(data.id)
    if (!job) return
    if (data.type === 'progress') return job.onProgress?.(data.p)
    waiting.delete(data.id)
    if (data.type === 'done') job.resolve(data.blob)
    else job.reject(data.name === 'StudioSkip' ? new StudioSkip(data.message) : new Error(data.message))
  }
  worker.onerror = (e) => {
    // The worker script itself failed to load (very old browser): fall back to the main thread.
    e.preventDefault?.()
    workerBroken = true
    resetWorker(new Error('worker-unavailable'))
  }
  return worker
}

function resetWorker(reason) {
  worker?.terminate()
  worker = null
  for (const [, job] of waiting) job.reject(reason)
  waiting.clear()
}

/** Stop one job: kill the worker, then restart any other jobs that were sharing it. */
function cancelJob(id) {
  waiting.delete(id)
  worker?.terminate()
  worker = null
  if (!waiting.size) return
  const w = getWorker()
  for (const [otherId, job] of waiting) {
    if (w) w.postMessage({ id: otherId, blob: job.blob, options: job.options })
    else job.reject(new Error('worker-unavailable'))
  }
}

async function onMainThread(file, opts) {
  const { studioShotCore } = await import('./studioCore')
  return studioShotCore(file, opts)
}

/**
 * Photo (File/Blob) → studio product shot (JPEG Blob).
 * Pass an AbortSignal to cancel: a running job is stopped immediately.
 */
export function studioShot(file, { onProgress, signal, backdrop } = {}) {
  if (signal?.aborted) return Promise.reject(new Cancelled('Cancelled'))
  const options = { backdrop, small: small() }
  const w = getWorker()
  if (!w) return onMainThread(file, { ...options, onProgress })

  const id = crypto.randomUUID()
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      // Inference can't be interrupted from outside, so stop the worker. The next job starts a fresh one
      // (the model is cached, so that only takes a moment).
      cancelJob(id)
      reject(new Cancelled('Cancelled'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    const done = (fn) => (v) => { signal?.removeEventListener('abort', onAbort); fn(v) }
    waiting.set(id, {
      onProgress, blob: file, options,
      resolve: done(resolve),
      reject: done((e) => (e?.message === 'worker-unavailable' ? onMainThread(file, { ...options, onProgress }).then(resolve, reject) : reject(e))),
    })
    w.postMessage({ id, blob: file, options })
  })
}
