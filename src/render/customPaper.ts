// A transparent custom paper (spec custom.md): whether a decoded picture has any pixel with alpha < 255, and its
// lightness-inverted copy for a dark ground. Both are worked out once per picture, never per frame.
import { invertColor } from '../model/invert'
import { isCustomBackground } from '../model/note'
import type { ImageSource } from './imagePainter'

export type CustomGround = { inverted(): CanvasImageSource }

type Host = ImageSource & { subscribe(fn: () => void): () => void; thumbPdf(hash: string): void }
let host: Host | undefined
export const setCustomPaperHost = (h: Host) => void (host = h)
/** For a preview drawn without a host: the app's one, only for a page with a custom paper. Never fetches. */
export function customPaperHost(page: { background: unknown }): Host | undefined {
  if (!host || !isCustomBackground(page.background)) return undefined
  host.thumbPdf(page.background.asset) // marks stored bytes as here
  return host
}

const cache = new WeakMap<object, CustomGround | null>()

/** `invert.color` on the RGB of straight RGBA pixels, in place; alpha is kept. */
// shortcut: one conversion per unique color on the main thread, quick for line art; move to a worker if a
// transparent photo (millions of colors) stalls the page.
export function invertPixels(d: Uint8ClampedArray): void {
  const memo = new Map<number, number[]>()
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue
    const key = (d[i]! << 16) | (d[i + 1]! << 8) | d[i + 2]!
    let c = memo.get(key)
    if (!c) memo.set(key, (c = invertColor({ color: `#${key.toString(16).padStart(6, '0')}` }).rgb))
    d[i] = c[0]!
    d[i + 1] = c[1]!
    d[i + 2] = c[2]!
  }
}

function canvasOf(w: number, h: number): HTMLCanvasElement | OffscreenCanvas {
  return typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h })
}

function hasAlpha(d: Uint8ClampedArray): boolean {
  for (let i = 3; i < d.length; i += 4) if (d[i] !== 255) return true
  return false
}

function read(img: CanvasImageSource): CustomGround | null {
  const { width, height } = img as { width: number; height: number }
  const canvas = canvasOf(width, height)
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | null
  if (!ctx) return null
  ctx.drawImage(img, 0, 0)
  if (!hasAlpha(ctx.getImageData(0, 0, width, height).data)) return null
  let done = false
  return {
    inverted() {
      if (!done) {
        const data = ctx.getImageData(0, 0, width, height) // read again: the pixels are not held until needed
        invertPixels(data.data)
        ctx.putImageData(data, 0, 0)
        done = true
      }
      return canvas
    },
  }
}

/** null: the picture is opaque, or its pixels cannot be read (it is then drawn as an opaque one). */
export function customGround(img: CanvasImageSource): CustomGround | null {
  let g = cache.get(img as object)
  if (g === undefined) {
    try {
      g = read(img)
    } catch {
      g = null
    }
    cache.set(img as object, g)
  }
  return g
}

/** The inverted PNG of a transparent image file, or null when it is opaque (PDF export on black paper). */
export async function invertedPaperPng(bytes: Uint8Array): Promise<Uint8Array | null> {
  const bmp = await createImageBitmap(new Blob([bytes as BlobPart]))
  try {
    const canvas = customGround(bmp)?.inverted() as HTMLCanvasElement | OffscreenCanvas | undefined
    if (!canvas) return null
    const blob = 'convertToBlob' in canvas ? await canvas.convertToBlob({ type: 'image/png' }) : await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'))
    if (!blob) throw new Error('png encode failed')
    return new Uint8Array(await blob.arrayBuffer())
  } finally {
    bmp.close()
  }
}
