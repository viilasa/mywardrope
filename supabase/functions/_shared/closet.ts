// How many genuinely different outfits can this closet make?
// Shared by the app (to skip the AI call entirely) and the generate-outfits function (as a guard).
// An outfit's "base" is one top + one bottom, or one dress/one-piece: distinct outfits need distinct bases.

export type Piece = { id: string; category: string }

export type Capacity = {
  max: number            // most distinct outfits worth asking for (0 = can't build one)
  missing: string | null // what to add when max is 0
  hint: string | null    // gentle note when the closet is thin
}

export const MAX_LOOKS = 6

export function closetCapacity(items: Piece[], anchorId?: string | null): Capacity {
  const count = (c: string) => items.filter((i) => i.category === c).length
  const tops = count('top'), bottoms = count('bottom'), dresses = count('dress'), shoes = count('shoes')
  const anchor = anchorId ? items.find((i) => i.id === anchorId) : undefined

  let bases = tops * bottoms + dresses
  if (anchor?.category === 'top') bases = bottoms
  else if (anchor?.category === 'bottom') bases = tops
  else if (anchor?.category === 'dress') bases = 1

  const max = Math.min(MAX_LOOKS, bases)

  let missing: string | null = null
  if (max === 0) {
    if (anchor?.category === 'top') missing = 'Add a bottom to style this top.'
    else if (anchor?.category === 'bottom') missing = 'Add a top to style this piece.'
    else if (!tops && !bottoms && !dresses) missing = 'Add a top and a bottom (or a dress) to get outfits.'
    else if (!bottoms && !dresses) missing = 'Add a bottom (or a dress) to get outfits.'
    else missing = 'Add a top (or a dress) to get outfits.'
  }

  let hint: string | null = null
  if (max > 0 && max < 3) hint = `Your closet has enough for ${max} distinct look${max > 1 ? 's' : ''}. Add more pieces for more.`
  else if (max > 0 && shoes === 0) hint = 'Add shoes to complete your looks.'

  return { max, missing, hint }
}

/** Key for an outfit's main pieces, used to drop duplicates and to match liked looks. */
export const outfitKey = (ids: string[]) => [...ids].sort().join(',')
