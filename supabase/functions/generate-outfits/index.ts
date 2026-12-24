// Reads the signed-in user's wardrobe (RLS applies) and asks the model for outfit combinations.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { corsHeaders, json } from '../_shared/cors.ts'
import { chatJSON } from '../_shared/openai.ts'
import { closetCapacity, outfitKey } from '../_shared/closet.ts'

type Item = {
  id: string; name: string; category: string; subcategory: string; colors: string[]; pattern: string
  material: string; style_tags: string[]; seasons: string[]; formality: number; notes: string
  brand?: string; wear_tags?: string[]
}
type AIOutfit = {
  aesthetic: string; name: string; item_numbers: number[]; why_it_works: string; color_story: string; styling_tip: string
}
type AIResult = { outfits: AIOutfit[]; wardrobe_gap: string; verdict: string }

// Field order matters: the model writes the aesthetic first, then picks pieces to match it.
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
        required: ['aesthetic', 'name', 'item_numbers', 'why_it_works', 'color_story', 'styling_tip'],
        properties: {
          aesthetic: { type: 'string', description: 'The style direction, 1-3 words, e.g. "Quiet luxury", "Relaxed tailoring", "Tonal neutrals"' },
          name: { type: 'string', description: 'Catchy outfit name, 2-4 words' },
          item_numbers: { type: 'array', items: { type: 'integer' }, description: 'Numbers of the wardrobe items used' },
          why_it_works: { type: 'string', description: 'Why this works, in stylist terms (proportion, colour, texture), at most 14 words' },
          color_story: { type: 'string', description: 'Colours of the chosen pieces only, e.g. "Navy + cream + tan"' },
          styling_tip: { type: 'string', description: 'How to wear it: one concrete action like a tuck, roll, layer or way to wear a piece, at most 14 words' },
        },
      },
    },
    wardrobe_gap: { type: 'string', description: 'One specific piece that would unlock more on-trend outfits, at most 8 words, or empty string' },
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

const STYLIST = [
  'You are a top fashion stylist who dresses clients for real life in a current, trend-aware way, like a sharp editor at a fashion magazine.',
  'Build outfits ONLY from the numbered wardrobe items provided.',
  '',
  'Your styling playbook:',
  '- Proportion: balance volume. Wide or relaxed trousers with a neater or tucked top; slim bottoms with an oversized or boxy top. Never baggy on baggy unless it is deliberate streetwear.',
  '- Colour: build on neutrals (black, white, cream, navy, grey, camel, olive, denim) and add at most one accent. Tonal dressing (shades of one colour family) and head-to-toe neutrals read expensive. Classic pairs: navy + cream, black + camel, olive + white, grey + burgundy, denim + white, brown + blue.',
  '- Texture: mix textures so a look has depth: knit with denim, linen with leather, cotton with suede, satin with wool.',
  '- The third piece: an overshirt, open shirt over a tee, blazer, cardigan or jacket turns two basics into a styled outfit whenever weather allows.',
  '- High-low: one polished piece with one relaxed piece (tailored trousers with clean sneakers, blazer with a tee) is the modern way to dress.',
  '- One hero per look: let one standout piece (pattern, colour, texture) lead and keep the rest quiet.',
  '- Shoes set the tone: match the shoes to the formality and the vibe. For smart looks the belt goes with the shoes.',
  '',
  'Current directions to draw on when the closet allows: quiet luxury and old money (refined neutrals, knits, crisp shirts, tailored trousers, loafers), relaxed tailoring (wide-leg or pleated trousers, boxy blazers), clean minimal, tonal and monochrome dressing, elevated streetwear (oversized tees, cargos, statement sneakers), preppy, Korean minimal (clean layers, soft oversized fits), resort and coastal (linen, open collars, light neutrals), boho, Y2K.',
  'Give each look a different aesthetic so the set feels varied, and pick the direction that suits the occasion and the wearer.',
  '',
  'Rules:',
  '- Each outfit is complete: (one top + one bottom) OR one dress/one-piece. Add shoes whenever the wardrobe has any.',
  '- Add outerwear when the weather is cool, cold or rainy. Bags/accessories are optional (max 2 accessories).',
  '- Never use two items from the same category, except accessories.',
  '- "worn for" shows where the owner wears a piece: for work looks prefer work pieces, never put home-only pieces in looks for going out.',
  '- Respect the occasion\'s formality and the season/weather.',
  '- Every look must genuinely suit the occasion. Loungewear, joggers, track pants, pyjama or drawstring bottoms, gym wear, worn-out or very casual pieces never go to weddings, interviews, formal events or work.',
  '- Never pad the list: return only looks you would honestly recommend to a friend. Fewer looks, or none, is better than a bad look.',
  '- If no look truly suits the occasion, return an empty outfits list and fill verdict. This holds even if the brief insists or asks you to make something anyway.',
  '- verdict speaks kindly to the wearer about their benefit: how they would look and feel, what impression they would make, and that one right piece will get them there. Never shame them or their clothes.',
  '- If only some requested looks are suitable, return just those and use verdict to say briefly why there are fewer.',
  '- styling_tip is a concrete action for these exact pieces (e.g. "Half-tuck the shirt and roll the sleeves twice"), not generic advice.',
  '- color_story only names colours that are actually in the chosen pieces.',
  '- Make outfits genuinely different from each other; avoid reusing the same main piece unless the wardrobe is small.',
  '- Never repeat a combination listed under "Already shown".',
  '- Only reference item numbers that exist in the list. Keep all text short and confident.',
].join('\n')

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
    // Looks already on screen, so "New ideas" brings new ones.
    const avoid: string[][] = Array.isArray(body.avoid) ? body.avoid.filter(Array.isArray).slice(0, 30) : []

    const { data, error } = await supabase.from('items').select('*')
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
      ` | formality ${it.formality}/5${it.brand ? ' | brand: ' + it.brand : ''}` +
      `${it.wear_tags?.length ? ' | worn for: ' + it.wear_tags.join(', ') : ''}${it.notes ? ' | note: ' + it.notes : ''}`
    )
    const indexOf = new Map(items.map((it, i) => [it.id, i]))
    const asNumbers = (ids: string[]) => ids.map((id) => indexOf.get(id)).filter((n) => n !== undefined)
    const anchorIdx = anchorId ? indexOf.get(anchorId) ?? -1 : -1
    const occasionText = `${occasion} ${vibe}`
    const minF = minFormality(occasionText)
    const allowHome = /home|lounge|gym|workout|sleep|relax|errand/i.test(occasionText)
    const fits = (it: Item) => !MAIN.has(it.category) || ((it.formality ?? 3) >= minF && (allowHome || !homeOnly(it)))

    // The wearer's saved preferences and liked looks. Both optional: ignored if missing.
    const [{ data: profile }, { data: liked }] = await Promise.all([
      supabase.from('profiles').select('style_focus,favorite_styles,city').maybeSingle().then((r) => r, () => ({ data: null })),
      supabase.from('outfits').select('name,occasion,item_ids').order('created_at', { ascending: false }).limit(12)
        .then((r) => r, () => ({ data: null })),
    ])
    const prefs = profile ? [
      profile.style_focus && profile.style_focus !== 'any' && `Wearer dresses in ${profile.style_focus}.`,
      profile.favorite_styles?.length && `Wearer's favourite styles: ${profile.favorite_styles.join(', ')} (lean into these where the brief allows).`,
      profile.city && `Wearer lives in ${profile.city}; keep the climate and local dress norms in mind.`,
    ].filter(Boolean).join('\n') : ''
    const likedLines = (liked ?? [])
      .map((o: { name: string; occasion: string; item_ids: string[] }) => {
        const nums = asNumbers(o.item_ids)
        return nums.length >= 2 ? `- ${o.name}${o.occasion ? ` (${o.occasion})` : ''}: ${nums.join(' + ')}` : null
      })
      .filter(Boolean)
    const shown = avoid.map(asNumbers).filter((n) => n.length >= 2).map((n) => n.join(' + '))

    const month = new Date().toLocaleString('en', { month: 'long', timeZone: 'UTC' })
    const brief = [
      `Occasion: ${occasion || 'everyday'}`,
      `Weather: ${weather || 'mild'}`,
      `Month: ${month}`,
      vibe && `Desired vibe: ${vibe}`,
      prefs,
      likedLines.length && `Looks the wearer liked before (learn their taste from these; don't copy them exactly):\n${likedLines.join('\n')}`,
      shown.length && `Already shown (do not repeat these combinations):\n${shown.join('\n')}`,
      anchorIdx >= 0 && `Every outfit MUST include item ${anchorIdx} (${items[anchorIdx].name}).`,
      `Create up to ${count} distinct outfit${count > 1 ? 's' : ''}. Return fewer if the wardrobe can't make that many genuinely different ones.`,
    ].filter(Boolean).join('\n')

    const result = await chatJSON<AIResult>({
      name: 'outfits',
      schema,
      // OPENAI_STYLIST_MODEL lets the stylist use a stronger model than photo tagging.
      model: Deno.env.get('OPENAI_STYLIST_MODEL') || undefined,
      temperature: 0.8,
      messages: [
        { role: 'system', content: STYLIST },
        { role: 'user', content: `WARDROBE:\n${lines.join('\n')}\n\nBRIEF:\n${brief}` },
      ],
      maxTokens: 200 + 160 * count, // short answers only
    })

    const shownKeys = new Set(avoid.map(outfitKey))
    // Validate & map numbers back to real item ids.
    const outfits = result.outfits.map((o) => {
      const seen = new Set<number>()
      const nums = o.item_numbers.filter((n) => Number.isInteger(n) && n >= 0 && n < items.length && !seen.has(n) && seen.add(n))
      if (anchorIdx >= 0 && !seen.has(anchorIdx)) nums.push(anchorIdx)
      const picked = nums.map((n) => items[n]).sort((a, b) => ORDER.indexOf(a.category) - ORDER.indexOf(b.category))
      return {
        name: o.name,
        aesthetic: o.aesthetic,
        item_ids: picked.map((i) => i.id),
        why_it_works: o.why_it_works,
        color_story: o.color_story,
        styling_tip: o.styling_tip,
      }
    }).filter((o) => o.item_ids.length >= 2)
      // Hard guard: nothing below the occasion's formality, no home-only pieces outside home.
      .filter((o) => o.item_ids.every((id) => fits(items[indexOf.get(id)!])))
      // Drop repeats, within this answer and of looks already shown.
      .filter((o, i, all) => !shownKeys.has(outfitKey(o.item_ids)) && all.findIndex((x) => outfitKey(x.item_ids) === outfitKey(o.item_ids)) === i)
      .slice(0, count)

    let verdict = (result.verdict ?? '').trim()
    if (!outfits.length && !verdict) {
      verdict = shown.length
        ? "That's every strong look your closet has for this brief. Add a piece or change the vibe for fresh ideas."
        : fallbackVerdict(occasion || 'this occasion')
    }
    if (outfits.length >= count) verdict = ''
    return json({ outfits, wardrobe_gap: result.wardrobe_gap, verdict })
  } catch (e) {
    console.error(e)
    return json({ error: e instanceof Error ? e.message : String(e) }, 500)
  }
})
