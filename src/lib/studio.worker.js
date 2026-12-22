// Runs the studio pipeline off the main thread so the app never freezes while a photo is processed.
import { studioShotCore } from './studioCore'

self.onmessage = async ({ data }) => {
  const { id, blob, options } = data
  try {
    const out = await studioShotCore(blob, {
      ...options,
      onProgress: (p) => self.postMessage({ id, type: 'progress', p }),
    })
    self.postMessage({ id, type: 'done', blob: out })
  } catch (e) {
    self.postMessage({ id, type: 'error', name: e?.name, message: e?.message || String(e) })
  }
}
