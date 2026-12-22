// Reads the signed-in user's wardrobe (RLS applies) and asks the model for outfit combinations.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { corsHeaders, json } from '../_shared/cors.ts'
import { chatJSON } from '../_shared/openai.ts'

type Item = {
  id: string; name: string; category: string; subcategory: string; colors: string[]; pattern: string
  material: string; style_tags: string[]; seasons: string[]; formality: number; notes: string
}
type AIOutfit = { name: string; item_numbers: number[]; why_it_works: string; styling_tip: string; color_story: string }
type AIResult = { outfits: AIOutfit[]; wardrobe_gap: string }

const schema = {
  type: 'object',
  additionalProperties: false,
  required: ['outfits', 'wardrobe_gap'],
  properties: {
    outfits: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'item_numbers', 'why_it_works', 'styling_tip', 'color_story'],
        properties: {
          name: { type: 'string', description: 'Evocative 2-5 word outfit name' },
          item_numbers: { type: 'array', items: { type: 'integer' }, description: 'Numbers of the wardrobe items used' },
          why_it_works: { type: 'string', description: '1-2 sentences on why this combination works for the brief' },
          styling_tip: { type: 'string', description: 'One concrete tip: tuck, roll, layer, accessorize...' },
          color_story: { type: 'string', description: 'Very short, e.g. "Navy + cream + tan"' },
        },
      },
    },
    wardrobe_gap: { type: 'string', description: 'One piece that would unlock many more outfits for this brief, or empty string' },
  },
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
    const count = Math.min(6, Math.max(1, Number(body.count) || 3))
    const anchorId: string | null = body.anchor_id ?? null

    const { data, error } = await supabase
      .from('items')
      .select('id,name,category,subcategory,colors,pattern,material,style_tags,seasons,formality,notes')
    if (error) throw error
    const items = (data ?? []) as Item[]

    const hasBase = items.some((i) => i.category === 'dress') ||
      (items.some((i) => i.category === 'top') && items.some((i) => i.category === 'bottom'))
    if (!hasBase) {
      return json({ error: 'Add at least one top and one bottom (or a dress/jumpsuit) so I can build outfits.' }, 400)
    }

    const lines = items.map((it, i) =>
      `${i}: ${it.name} | ${it.category}${it.subcategory ? '/' + it.subcategory : ''} | colors: ${it.colors.join(', ') || '?'}` +
      ` | ${it.pattern} | ${it.material || '?'} | style: ${it.style_tags.join(', ')} | seasons: ${it.seasons.join(', ')}` +
      ` | formality ${it.formality}/5${it.notes ? ' | note: ' + it.notes : ''}`
    )
    const anchorIdx = anchorId ? items.findIndex((i) => i.id === anchorId) : -1

    const brief = [
      `Occasion: ${occasion || 'everyday'}`,
      `Weather: ${weather || 'mild'}`,
      vibe && `Desired vibe: ${vibe}`,
      anchorIdx >= 0 && `Every outfit MUST include item ${anchorIdx} (${items[anchorIdx].name}).`,
      `Create ${count} distinct outfit${count > 1 ? 's' : ''}.`,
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
            '- Respect the occasion\'s formality and the season/weather. Use real color theory (neutrals, complementary, tonal).',
            '- Make outfits genuinely different from each other; avoid reusing the same main piece unless the wardrobe is small.',
            '- Only reference item numbers that exist in the list.',
          ].join('\n'),
        },
        { role: 'user', content: `WARDROBE:\n${lines.join('\n')}\n\nBRIEF:\n${brief}` },
      ],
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
        styling_tip: o.styling_tip,
        color_story: o.color_story,
      }
    }).filter((o) => o.item_ids.length >= 2)

    return json({ outfits, wardrobe_gap: result.wardrobe_gap })
  } catch (e) {
    console.error(e)
    return json({ error: e instanceof Error ? e.message : String(e) }, 500)
  }
})
