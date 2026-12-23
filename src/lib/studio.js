// Main-thread side of the studio pipeline: checks whether a photo needs work at all, then hands it to a
// small pool of background workers (so several photos can be processed at once) and lets callers cancel.
import { StudioSkip, AlreadyClean, assessPhoto } from './studioCore'

export { StudioSkip, AlreadyClean }

export class Cancelled extends Error { name = 'Cancelled' }

const small = () => !!window.matchMedia?.('(pointer: coarse)').matches

// Background removal is heavy (each worker holds its own copy of the model), so phones and smaller
// computers use one worker; computers with plenty of cores run two photos side by side.
const poolSize = () => (small() || (navigator.hardwareConcurrency || 4) < 8 ? 1 : 2)

let workerBroken = false
const slots = [] // { worker, job } (job is the photo it is working on, or null when idle)
const queue = [] // jobs waiting for a free worker
// job: { id, blob, options, onProgress, resolve, reject, toMainThread }

function makeWorker(slot) {
  const w = new Worker(new URL('./studio.worker.js', import.meta.url), { type: 'module' })
  w.onmessage = ({ data }) => {
    const job = slot.job
    if (!job || data.id !== job.id) return
    if (data.type === 'progress') return job.onProgress?.(data.p)
    slot.job = null
    if (data.type === 'done') job.resolve(data.blob)
    else job.reject(data.name === 'StudioSkip' ? new StudioSkip(data.message) : new Error(data.message))
    pump()
  }
  w.onerror = (e) => {
    // The worker script itself failed (very old browser): run everything on the main thread instead.
    e.preventDefault?.()
    workerBroken = true
    const job = slot.job
    slot.job = null
    w.terminate()
    slot.worker = null
    job?.toMainThread()
    queue.splice(0).forEach((j) => j.toMainThread())
  }
  return w
}

function pump() {
  while (queue.length) {
    let slot = slots.find((s) => !s.job)
    if (!slot && slots.length < poolSize()) { slot = { worker: null, job: null }; slots.push(slot) }
    if (!slot) return
    if (!slot.worker) {
      try { slot.worker = makeWorker(slot) } catch {
        workerBroken = true
        queue.splice(0).forEach((j) => j.toMainThread())
        return
      }
    }
    const job = queue.shift()
    slot.job = job
    slot.worker.postMessage({ id: job.id, blob: job.blob, options: job.options })
  }
}

/** Stop one job. A running one can't be interrupted from outside, so its worker is replaced. */
function cancelJob(id) {
  const qi = queue.findIndex((j) => j.id === id)
  if (qi >= 0) { queue.splice(qi, 1); return }
  const slot = slots.find((s) => s.job?.id === id)
  if (!slot) return
  slot.worker?.terminate()
  slot.worker = null // a fresh one starts for the next job (the model is cached, so that's quick)
  slot.job = null
  pump()
}

async function onMainThread(file, opts) {
  const { studioShotCore } = await import('./studioCore')
  return studioShotCore(file, opts)
}

/**
 * Photo (File/Blob) → studio product shot (JPEG Blob).
 * Throws AlreadyClean if the photo is already a clean product shot (keep it as it is),
 * StudioSkip if no garment could be cut out, Cancelled if the signal aborts.
 */
export async function studioShot(file, { onProgress, signal, backdrop } = {}) {
  if (signal?.aborted) throw new Cancelled('Cancelled')
  if ((await assessPhoto(file)) === 'clean') throw new AlreadyClean('Already a clean product photo')
  if (signal?.aborted) throw new Cancelled('Cancelled')

  const options = { backdrop, small: small() }
  if (workerBroken || typeof Worker === 'undefined') return onMainThread(file, { ...options, onProgress })

  const id = crypto.randomUUID()
  return new Promise((resolve, reject) => {
    const onAbort = () => { cancelJob(id); finish(); reject(new Cancelled('Cancelled')) }
    const finish = () => signal?.removeEventListener('abort', onAbort)
    signal?.addEventListener('abort', onAbort, { once: true })
    queue.push({
      id, blob: file, options, onProgress,
      resolve: (v) => { finish(); resolve(v) },
      reject: (e) => { finish(); reject(e) },
      toMainThread: () => onMainThread(file, { ...options, onProgress }).then(
        (v) => { finish(); resolve(v) },
        (e) => { finish(); reject(e) }),
    })
    pump()
  })
}
