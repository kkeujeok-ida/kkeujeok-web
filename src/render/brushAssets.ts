// The tip and texture images of brushes (spec/brush-advanced.md "brush.advanced.asset"): the stored PNG decoded to an ink mask
// (black, alpha = the mask), tinted per colour. An image that is not on the device yet is not ready: the stroke is drawn with
// the kind's own look and again when it arrives (`refresh`). The bytes come from the asset store through `use`.
import { brushAssetAlpha } from '../model/brushAdvanced'

type Entry = HTMLCanvasElement | 'loading' | 'absent' | 'broken'

let read: ((hash: string) => Promise<Uint8Array | null>) | null = null
let changed: (() => void) | null = null
const masks = new Map<string, Entry>()
const tints = new Map<string, HTMLCanvasElement>()
let version = 0
const listeners = new Set<() => void>()

const canvasOf = (w: number, h: number) => {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}

/** A decoded image as the stored ink mask: black with the mask as alpha. Null when the image is blank. */
export function maskCanvas(src: CanvasImageSource & { width: number; height: number }): HTMLCanvasElement | null {
  const c = canvasOf(src.width, src.height)
  const g = c.getContext('2d', { willReadFrequently: true })
  if (!g) return null
  g.drawImage(src, 0, 0)
  const img = g.getImageData(0, 0, c.width, c.height)
  const m = brushAssetAlpha(img.data)
  if ('error' in m) return null
  for (let i = 0; i < m.alpha.length; i++) {
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = 0
    img.data[i * 4 + 3] = m.alpha[i]!
  }
  g.putImageData(img, 0, 0)
  return c
}

async function load(hash: string) {
  masks.set(hash, 'loading')
  try {
    const bytes = await read?.(hash)
    if (!bytes) return void masks.set(hash, 'absent')
    const bmp = await createImageBitmap(new Blob([bytes as BlobPart]), { premultiplyAlpha: 'none' })
    const m = maskCanvas(bmp)
    bmp.close()
    masks.set(hash, m ?? 'broken')
    if (m) {
      version++
      changed?.()
      listeners.forEach((f) => f())
    }
  } catch {
    masks.set(hash, 'broken')
  }
}

export const brushAssets = {
  /** Changes whenever an image became ready: part of the drawing caches' keys. */
  version: () => version,
  /** Where the bytes come from, and what to call when an image became ready (repaint). */
  use(source: (hash: string) => Promise<Uint8Array | null>, onChange: () => void) {
    read = source
    changed = onChange
  },
  /** Called when an image became ready (the pen popover preview). */
  subscribe(fn: () => void) {
    listeners.add(fn)
    return () => void listeners.delete(fn)
  },
  /** An image not found is looked for again (bytes may have arrived). */
  refresh() {
    for (const [h, e] of masks) if (e === 'absent') masks.delete(h)
  },
  /** The ink mask of `hash`, or null while it is not here or not decodable. Starts the read. */
  mask(hash: string): HTMLCanvasElement | null {
    const e = masks.get(hash)
    if (e === undefined && read) void load(hash)
    return typeof e === 'object' ? e : null
  },
  ready: (hash: string) => brushAssets.mask(hash) !== null,
  /** The mask in `color` (RGB of the stroke, alpha of the mask). */
  tinted(hash: string, color: string): HTMLCanvasElement | null {
    const m = brushAssets.mask(hash)
    if (!m) return null
    const key = `${hash}${color}`
    let t = tints.get(key)
    if (!t) {
      t = canvasOf(m.width, m.height)
      const g = t.getContext('2d')!
      g.drawImage(m, 0, 0)
      g.globalCompositeOperation = 'source-in'
      g.fillStyle = color
      g.fillRect(0, 0, t.width, t.height)
      if (tints.size > 64) tints.clear()
      tints.set(key, t)
    }
    return t
  },
  /** The multiplier tile of a grain: alpha `1 - strength * (1 - G)` (black). */
  grainTile(hash: string, strength: number): HTMLCanvasElement | null {
    const m = brushAssets.mask(hash)
    if (!m) return null
    const key = `g${hash}${strength}`
    let t = tints.get(key)
    if (!t) {
      t = canvasOf(m.width, m.height)
      const g = t.getContext('2d', { willReadFrequently: true })!
      g.drawImage(m, 0, 0)
      const img = g.getImageData(0, 0, t.width, t.height)
      for (let i = 3; i < img.data.length; i += 4) img.data[i] = Math.round(255 * (1 - strength * (1 - img.data[i]! / 255)))
      g.putImageData(img, 0, 0)
      if (tints.size > 64) tints.clear()
      tints.set(key, t)
    }
    return t
  },
}
