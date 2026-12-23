// Looks at one clothing photo and returns structured tags for the wardrobe.
import { corsHeaders, json } from '../_shared/cors.ts'
import { chatJSON } from '../_shared/openai.ts'

const CATEGORIES = ['top', 'bottom', 'dress', 'outerwear', 'shoes', 'bag', 'accessory']
const SEASONS = ['spring', 'summer', 'autumn', 'winter']
const WEAR = ['work', 'home', 'outside', 'party', 'gym', 'travel']

const schema = {
  type: 'object',
  additionalProperties: false,
  required: ['is_clothing', 'name', 'category', 'subcategory', 'colors', 'pattern', 'material', 'style_tags', 'seasons', 'formality', 'brand', 'wear_tags'],
  properties: {
    is_clothing: { type: 'boolean', description: 'false if the photo does not show a wearable item' },
    name: { type: 'string', description: 'Short descriptive name, e.g. "Cream cable-knit sweater"' },
    category: { type: 'string', enum: CATEGORIES },
    subcategory: { type: 'string', description: 'e.g. t-shirt, jeans, blazer, sneakers, jumpsuit, watch' },
    colors: { type: 'array', items: { type: 'string' }, description: 'Main colors, most dominant first, plain names (navy, olive, cream)' },
    pattern: { type: 'string', description: 'solid, striped, plaid, floral, graphic, denim-wash, etc.' },
    material: { type: 'string', description: 'Best guess: cotton, denim, wool, leather, linen, knit, synthetic...' },
    style_tags: { type: 'array', items: { type: 'string' }, description: '2-4 tags: casual, minimal, streetwear, classic, sporty, boho, smart-casual, formal, edgy...' },
    seasons: { type: 'array', items: { type: 'string', enum: SEASONS } },
    formality: { type: 'integer', description: '1 = loungewear/gym, 2 = casual, 3 = smart casual, 4 = business, 5 = black tie' },
    brand: { type: 'string', description: 'Brand ONLY if a logo or label is clearly readable in the photo, otherwise empty string. Never guess.' },
    wear_tags: { type: 'array', items: { type: 'string', enum: WEAR }, description: '1-3 places this is typically worn: work (office/business), home (lounge/sleep/indoors), outside (errands, going out, everyday out), party, gym, travel' },
  },
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  try {
    const { image } = await req.json()
    if (typeof image !== 'string' || !image.startsWith('data:image/')) {
      return json({ error: 'Send { image: "data:image/jpeg;base64,..." }' }, 400)
    }
    if (image.length > 4_000_000) return json({ error: 'Image too large — resize before sending.' }, 413)

    const result = await chatJSON<Record<string, unknown>>({
      name: 'clothing_item',
      schema,
      messages: [
        {
          role: 'system',
          content:
            'You are a meticulous fashion stylist cataloguing a client\'s wardrobe from photos. ' +
            'Describe the single main garment or accessory in the photo. Use "dress" for any one-piece (dresses, jumpsuits, rompers). ' +
            'Use "accessory" for belts, hats, scarves, jewelry, watches, sunglasses. Be precise about colors.',
        },
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Catalogue this item.' },
            { type: 'image_url', image_url: { url: image, detail: 'low' } },
          ],
        },
      ],
    })

    const f = Math.round(Number(result.formality))
    result.formality = Number.isFinite(f) ? Math.min(5, Math.max(1, f)) : 3
    result.brand = typeof result.brand === 'string' ? result.brand.trim().slice(0, 60) : ''
    result.wear_tags = Array.isArray(result.wear_tags) ? [...new Set(result.wear_tags.filter((t) => WEAR.includes(t as string)))].slice(0, 3) : []
    return json(result)
  } catch (e) {
    console.error(e)
    return json({ error: e instanceof Error ? e.message : String(e) }, 500)
  }
})
