export const CATEGORIES = [
  { id: 'top', label: 'Tops' },
  { id: 'bottom', label: 'Bottoms' },
  { id: 'dress', label: 'One-pieces' },
  { id: 'outerwear', label: 'Outerwear' },
  { id: 'shoes', label: 'Shoes' },
  { id: 'bag', label: 'Bags' },
  { id: 'accessory', label: 'Accessories' },
]
export const SEASONS = ['spring', 'summer', 'autumn', 'winter']
// Where a piece gets worn. Stored lowercase in items.wear_tags; people can add their own too.
export const WEAR_TAGS = ['work', 'home', 'outside', 'party', 'gym', 'travel']
export const wearLabel = (t = '') => t.charAt(0).toUpperCase() + t.slice(1)
export const cleanTag = (t = '') => t.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 24)
export const FORMALITY = ['', 'Lounge', 'Casual', 'Smart casual', 'Business', 'Black tie']
// Quick style directions for the stylist brief.
export const VIBES = ['Quiet luxury', 'Old money', 'Relaxed tailoring', 'Clean minimal', 'Tonal', 'Streetwear', 'Preppy', 'Korean minimal', 'Resort', 'Boho', 'Y2K']
export const OCCASIONS = ['Everyday', 'Work', 'Date night', 'Brunch', 'Party', 'Travel', 'Wedding guest', 'Gym']
export const WEATHER = ['Hot', 'Warm', 'Mild', 'Cool', 'Cold', 'Rainy']

// Best-effort mapping from color names to swatches for the UI.
const SWATCH = {
  black: '#1b1b1b', white: '#fafafa', cream: '#f1e9d8', ivory: '#f6f1e4', beige: '#d9c7a7', tan: '#c19a6b',
  camel: '#b5835a', brown: '#6b4a32', grey: '#8f8f8f', gray: '#8f8f8f', charcoal: '#3b3b3b', navy: '#1f2a44',
  blue: '#3b6bb5', 'light blue': '#a9c6e8', denim: '#4a6890', teal: '#2a7a7a', green: '#3f7d4e', olive: '#6b6b3a',
  khaki: '#b9ad85', yellow: '#e8c547', mustard: '#c9a227', orange: '#e07b39', rust: '#a8482b', red: '#c0392b',
  burgundy: '#6d1f2c', maroon: '#6d1f2c', pink: '#f0a8bc', blush: '#f2c9c3', purple: '#6c4a8f', lavender: '#b9a7d8',
  gold: '#c9a54b', silver: '#c0c0c0', multicolor: 'conic-gradient(#e07b39,#e8c547,#3f7d4e,#3b6bb5,#6c4a8f,#e07b39)',
}
export function swatch(name = '') {
  const n = name.toLowerCase().trim()
  if (SWATCH[n]) return SWATCH[n]
  const key = Object.keys(SWATCH).find((k) => n.includes(k))
  return key ? SWATCH[key] : '#cbbfae'
}
