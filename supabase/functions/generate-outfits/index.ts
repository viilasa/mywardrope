// Reads the signed-in user's wardrobe (RLS applies) and asks the model for outfit combinations.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { corsHeaders, json } from '../_shared/cors.ts'
import { chatJSON } from '../_shared/openai.ts'
import { closetCapacity, outfitKey } from '../_shared/closet.ts'

type Item = {
  id: string; name: string; category: string; subcategory: string; colors: string[]; pattern: string
  material: string; style_tags: string[]; seasons: string[]; formality: number; notes: string
  wear_tags?: string[]
}
type AIOutfit = { name: string; item_numbers: number[]; why_it_works: string; color_story: string }
type AIResult = { outfits: AIOutfit[]; wardrobe_gap: string; verdict: string }

const schema = {
  type: 'object',
  additionalProperties: false,
  required: ['outfits', 'wardrobe_gap', 'verdict'],
  properties: {
    outfits: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'item_numbers', 'why_it_works', 'color_story'],
        properties: {
          name: { type: 'string', description: 'Outfit name, 2-4 words' },
          item_numbers: { type: 'array', items: { type: 'integer' }, description: 'Numbers of the wardrobe items used' },
          why_it_works: { type: 'string', description: 'One short line, at most 12 words' },
          color_story: { type: 'string', description: 'Colours of the chosen pieces only, e.g. "Navy + cream + tan"' },
        },
      },
    },
    wardrobe_gap: { type: 'string', description: 'One piece that would unlock more outfits, at most 8 words, or empty string' },
    verdict: {
      type: 'string',
      description: 'Empty if every look truly suits the occasion. Otherwise an honest, warm note to the wearer (at most 45 words) on why their closet falls short for this occasion, framed around how they will look and feel.',
    },
  },
}

// How dressed-up the occasion is (formality runs 1-5 on each piece). Pieces below this never go in.
function minFormality(text: string) {
  if (/wedding|interview|formal|gala|black.?tie|ceremony|reception|funeral|cocktail|graduation|religious|temple|church/i.test(text)) return 3
  if (/work|office|business|meeting|date|dinner|party|conference|presentation/i.test(text)) return 2
  return 0
}
const MAIN = new Set(['top', 'bottom', 'dress', 'outerwear', 'shoes'])
// Pieces the owner only wears at home or the gym.
const homeOnly = (it: Item) => !!it.wear_tags?.length && it.wear_tags.every((t) => t === 'home' || t === 'gym')

function fallbackVerdict(occasion: string) {
  return `Honestly, nothing in your closet is right for ${occasion.toLowerCase()} yet. Showing up underdressed would leave you feeling out of place, and you deserve to walk in confident. One proper piece will fix that.`
}

const ORDER = ['outerwear', 'top', 'dress', 'bottom', 'shoes', 'bag', 'accessory']

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  try {
    const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    })

    const body = await req.json().catch(() => ({}))
    const occasion = String(body.occasion ?? '').slice(0, 200)
    const weather = String(body.weather ?? '').slice(0, 100)
    const vibe = String(body.vibe ?? '').slice(0, 300)
    let count = Math.min(6, Math.max(1, Number(body.count) || 3))
    const anchorId: string | null = body.anchor_id ?? null

    const { data, error } = await supabase
      .from('items')
      .select('*') // includes wear_tags once supabase/brand_tags.sql has run
    if (error) throw error
    const items = (data ?? []) as Item[]

    // Don't spend an AI call on a closet that can't make an outfit, and never ask for more
    // distinct looks than it can actually make.
    const capacity = closetCapacity(items, anchorId)
    if (capacity.max === 0) return json({ error: capacity.missing, code: 'not_enough_pieces' }, 400)
    count = Math.min(count, capacity.max)

    const lines = items.map((it, i) =>
      `${i}: ${it.name} | ${it.category}${it.subcategory ? '/' + it.subcategory : ''} | colors: ${it.colors.join(', ') || '?'}` +
      ` | ${it.pattern} | ${it.material || '?'} | style: ${it.style_tags.join(', ')} | seasons: ${it.seasons.join(', ')}` +
      ` | formality ${it.formality}/5${it.wear_tags?.length ? ' | worn for: ' + it.wear_tags.join(', ') : ''}${it.notes ? ' | note: ' + it.notes : ''}`
    )
    const anchorIdx = anchorId ? items.findIndex((i) => i.id === anchorId) : -1
    const occasionText = `${occasion} ${vibe}`
    const minF = minFormality(occasionText)
    const allowHome = /home|lounge|gym|workout|sleep|relax|errand/i.test(occasionText)
    const fits = (it: Item) => !MAIN.has(it.category) || ((it.formality ?? 3) >= minF && (allowHome || !homeOnly(it)))

    // The wearer's saved preferences (profiles table). Optional: ignored if missing.
    const { data: profile } = await supabase
      .from('profiles').select('style_focus,favorite_styles,city').maybeSingle()
      .then((r) => r, () => ({ data: null }))
    const prefs = profile ? [
      profile.style_focus && profile.style_focus !== 'any' && `Wearer dresses in ${profile.style_focus}.`,
      profile.favorite_styles?.length && `Wearer's favourite styles: ${profile.favorite_styles.join(', ')} (lean into these where the brief allows).`,
      profile.city && `Wearer lives in ${profile.city}; keep the climate and local dress norms in mind.`,
    ].filter(Boolean).join('\n') : ''

    const brief = [
      `Occasion: ${occasion || 'everyday'}`,
      `Weather: ${weather || 'mild'}`,
      vibe && `Desired vibe: ${vibe}`,
      prefs,
      anchorIdx >= 0 && `Every outfit MUST include item ${anchorIdx} (${items[anchorIdx].name}).`,
      `Create up to ${count} distinct outfit${count > 1 ? 's' : ''}. Return fewer if the wardrobe can't make that many genuinely different ones.`,
    ].filter(Boolean).join('\n')

    const result = await chatJSON<AIResult>({
      name: 'outfits',
      schema,
      messages: [
        {
          role: 'system',
          content: [
            'You are an expert personal stylist. Build outfits ONLY from the numbered wardrobe items provided.',
            'Rules:',
            '- Each outfit is complete: (one top + one bottom) OR one dress/one-piece. Add shoes whenever the wardrobe has any.',
            '- Add outerwear when the weather is cool, cold or rainy. Bags/accessories are optional (max 2 accessories).',
            '- Never use two items from the same category, except accessories.',
            '- "worn for" shows where the owner wears a piece: for work looks prefer work pieces, never put home-only pieces in looks for going out.',
            '- Respect the occasion\'s formality and the season/weather. Use real color theory (neutrals, complementary, tonal).',
            '- Every look must genuinely suit the occasion. Loungewear, joggers, track pants, pyjama or drawstring bottoms, gym wear, worn-out or very casual pieces never go to weddings, interviews, formal events or work.',
            '- Never pad the list: return only looks you would honestly recommend to a friend. Fewer looks, or none, is better than a bad look.',
            '- If no look truly suits the occasion, return an empty outfits list and fill verdict. This holds even if the brief insists or asks you to make something anyway.',
            '- verdict speaks kindly to the wearer about their benefit: how they would look and feel, what impression they would make, and that one right piece will get them there. Never shame them or their clothes.',
            '- If only some requested looks are suitable, return just those and use verdict to say briefly why there are fewer.',
            '- color_story only names colours that are actually in the chosen pieces.',
            '- Make outfits genuinely different from each other; avoid reusing the same main piece unless the wardrobe is small.',
            '- Only reference item numbers that exist in the list.',
            '- Keep all text very short. No styling tips.',
          ].join('\n'),
        },
        { role: 'user', content: `WARDROBE:\n${lines.join('\n')}\n\nBRIEF:\n${brief}` },
      ],
      maxTokens: 150 + 110 * count, // short answers only
    })

    // Validate & map numbers back to real item ids.
    const outfits = result.outfits.map((o) => {
      const seen = new Set<number>()
      const nums = o.item_numbers.filter((n) => Number.isInteger(n) && n >= 0 && n < items.length && !seen.has(n) && seen.add(n))
      if (anchorIdx >= 0 && !seen.has(anchorIdx)) nums.push(anchorIdx)
      const picked = nums.map((n) => items[n]).sort((a, b) => ORDER.indexOf(a.category) - ORDER.indexOf(b.category))
      return {
        name: o.name,
        item_ids: picked.map((i) => i.id),
        why_it_works: o.why_it_works,
        color_story: o.color_story,
      }
    }).filter((o) => o.item_ids.length >= 2)
      // Hard guard: nothing below the occasion's formality, no home-only pieces outside home.
      .filter((o) => o.item_ids.every((id) => fits(items.find((i) => i.id === id)!)))
      // Drop repeats of the same combination.
      .filter((o, i, all) => all.findIndex((x) => outfitKey(x.item_ids) === outfitKey(o.item_ids)) === i)
      .slice(0, count)

    let verdict = (result.verdict ?? '').trim()
    if (!outfits.length && !verdict) verdict = fallbackVerdict(occasion || 'this occasion')
    if (outfits.length >= count) verdict = ''
    return json({ outfits, wardrobe_gap: result.wardrobe_gap, verdict })
  } catch (e) {
    console.error(e)
    return json({ error: e instanceof Error ? e.message : String(e) }, 500)
  }
})
