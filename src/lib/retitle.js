// Keeps a piece's title in step with its details. Edits the existing title word by word
// ("Navy Floral Shirt" + colour black -> "Black Floral Shirt") so a good AI name survives,
// and only rebuilds it from scratch when the title gives nothing to work with.

const SINGULAR = { top: 'top', bottom: 'bottoms', dress: 'dress', outerwear: 'jacket', shoes: 'shoes', bag: 'bag', accessory: 'accessory' }
const PLAIN = new Set(['solid', 'plain', 'none', 'n/a'])

const list = (v) => (Array.isArray(v) ? v : String(v ?? '').split(',')).map((x) => String(x).trim()).filter(Boolean)
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const words = (s) => s.replace(/\b\w/g, (c) => c.toUpperCase())
const squash = (s) => s.replace(/\s{2,}/g, ' ').trim()

const parts = (f) => {
  const pattern = String(f.pattern ?? '').trim()
  return {
    brand: String(f.brand ?? '').trim(),
    color: list(f.colors)[0] ?? '',
    pattern: PLAIN.has(pattern.toLowerCase()) ? '' : pattern,
    material: String(f.material ?? '').trim(),
    type: String(f.subcategory ?? '').trim() || SINGULAR[f.category] || '',
  }
}

/** A fresh title from a piece's details, e.g. "Zara Black Striped Shirt". */
export function buildTitle(f) {
  const p = parts(f)
  return words(squash([p.brand, p.color, p.pattern || p.material, p.type].join(' '))) || 'Untitled piece'
}

// Write `to` in the same style as the word it replaces.
const like = (to, from) => (from === from.toUpperCase() && from.length > 1 ? to.toUpperCase()
  : /^[A-Z]/.test(from) ? words(to) : to.toLowerCase())
const titleCase = (title) => /\b[A-Z]/.test(title)

/**
 * The title `name` had for details `before`, updated for details `after`.
 * Fields that didn't change leave the title alone; a title the user wrote keeps its wording.
 */
export function retitle(name, before, after) {
  const a = parts(before), b = parts(after)
  let out = String(name ?? '').trim()
  if (!out) return buildTitle(after)
  const find = (w) => w && new RegExp(`\\b${esc(w)}\\b`, 'i').exec(out)
  const fmt = (w) => (titleCase(out) ? words(w) : w.toLowerCase())

  for (const key of ['brand', 'color', 'pattern', 'material', 'type']) {
    const from = a[key], to = b[key]
    if (from.toLowerCase() === to.toLowerCase()) continue
    const hit = find(from)
    if (hit) { out = squash(out.slice(0, hit.index) + (to ? like(to, hit[0]) : '') + out.slice(hit.index + hit[0].length)); continue }
    if (!to) continue // old value wasn't in the title, nothing to take out

    if (key === 'brand') out = `${fmt(to)} ${out}`
    else if (key === 'color') {
      const br = find(b.brand)
      out = br && br.index === 0 ? `${out.slice(0, br[0].length)} ${fmt(to)}${out.slice(br[0].length)}` : `${fmt(to)} ${out}`
    } else if (key === 'pattern' || key === 'material') {
      const t = find(b.type) // goes just before the garment word, if the title has one
      if (t) out = `${out.slice(0, t.index)}${fmt(to)} ${out.slice(t.index)}`
    } else return buildTitle(after) // the garment changed and the title never named it
    out = squash(out)
  }
  return out || buildTitle(after)
}
