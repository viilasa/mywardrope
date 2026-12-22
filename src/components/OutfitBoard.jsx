// Collage of the outfit's pieces. Missing (deleted) items are skipped.
export default function OutfitBoard({ itemIds, wardrobe }) {
  const byId = new Map(wardrobe.items.map((i) => [i.id, i]))
  const pieces = itemIds.map((id) => byId.get(id)).filter(Boolean)
  return (
    <div className={`board n${Math.min(pieces.length, 6)}`}>
      {pieces.map((p) => (
        <figure key={p.id} className="board-piece" title={p.name}>
          {wardrobe.urlFor(p) ? <img src={wardrobe.urlFor(p)} alt={p.name} loading="lazy" /> : <div className="img-ph" />}
          <figcaption>{p.name}</figcaption>
        </figure>
      ))}
      {pieces.length === 0 && <p className="muted small center">These pieces were removed from your closet.</p>}
    </div>
  )
}
