// Resize photos in the browser: a ~1200px JPEG for storage and a small one for the AI (cheaper + faster).
async function loadBitmap(file) {
  if ('createImageBitmap' in window) {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }) } catch { /* fall through */ }
  }
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    return img
  } finally {
    URL.revokeObjectURL(url)
  }
}

function draw(src, maxDim) {
  const w = src.width, h = src.height
  const scale = Math.min(1, maxDim / Math.max(w, h))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(w * scale)
  canvas.height = Math.round(h * scale)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(src, 0, 0, canvas.width, canvas.height)
  return canvas
}

export async function prepareImage(file, maxDim = 1200) {
  const bmp = await loadBitmap(file)
  const big = draw(bmp, maxDim)
  const blob = await new Promise((res, rej) =>
    big.toBlob((b) => (b ? res(b) : rej(new Error('Could not process image'))), 'image/jpeg', 0.85)
  )
  const aiDataUrl = draw(bmp, 512).toDataURL('image/jpeg', 0.8)
  bmp.close?.()
  return { blob, aiDataUrl }
}
