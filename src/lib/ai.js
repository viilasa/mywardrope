import { supabase } from './supabase'

async function invoke(name, body) {
  const { data, error } = await supabase.functions.invoke(name, { body })
  if (error) {
    let msg = error.message
    try {
      const j = await error.context.json()
      if (j?.error) msg = j.error
    } catch { /* not JSON */ }
    if (/Failed to send a request/i.test(msg)) {
      msg = `Couldn't reach the "${name}" Edge Function. Is it deployed? (see README)`
    }
    throw new Error(msg)
  }
  if (data?.error) throw new Error(data.error)
  return data
}

export const analyzeItem = (image) => invoke('analyze-item', { image })
export const generateOutfits = (brief) => invoke('generate-outfits', brief)
