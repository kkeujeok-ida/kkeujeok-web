// The first page as a PNG of `width` x `height` pixels with its background and
// every element (spec drive-layout "Library list summary"), drawn by the writing
// screen's renderer. Null when it cannot be drawn: no canvas, no 2D context, a
// failed encode. Never throws.
import type { Page } from '../model/note'
import { StrokePathCache, paintPage } from '../render/pagePainter'
import type { ImageSource } from '../render/imagePainter'
import { isCustomBackground } from '../model/note'

type Surface = { ctx: CanvasRenderingContext2D; toPng: () => Promise<Uint8Array | null> }

function surface(width: number, height: number): Surface | null {
  if (typeof OffscreenCanvas === 'function') {
    const c = new OffscreenCanvas(width, height)
    const ctx = c.getContext('2d') as CanvasRenderingContext2D | null
    if (!ctx) return null
    return {
      ctx,
      toPng: async () => new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer()),
    }
  }
  if (typeof document === 'undefined') return null
  const c = document.createElement('canvas')
  c.width = width
  c.height = height
  const ctx = c.getContext('2d')
  if (!ctx) return null
  return {
    ctx,
    toPng: () =>
      new Promise((resolve) =>
        c.toBlob((b) => (b ? void b.arrayBuffer().then((a) => resolve(new Uint8Array(a)), () => resolve(null)) : resolve(null)), 'image/png'),
      ),
  }
}

type ReadAsset = (hash: string) => Promise<{ bytes: Uint8Array } | null | undefined>

/** The custom paper of `page` decoded from bytes on this device; null when there is none, or not within `ms`. */
async function customPicture(page: Page, read: ReadAsset | undefined, ms: number): Promise<ImageBitmap | null> {
  if (!read || !isCustomBackground(page.background)) return null
  const decoded = read(page.background.asset)
    .then((rec) => (rec ? createImageBitmap(new Blob([rec.bytes as BlobPart])) : null))
    .catch(() => null)
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<'late'>((r) => (timer = setTimeout(() => r('late'), ms)))
  const got = await Promise.race([decoded, late])
  clearTimeout(timer)
  if (got !== 'late') return got
  void decoded.then((b) => b?.close())
  return null
}

/** `readAsset` gives the stored bytes of a custom paper (never fetched); without them the page is plain. */
export async function renderThumbnail(page: Page, width: number, height: number, readAsset?: ReadAsset, timeoutMs = 3000): Promise<Uint8Array | null> {
  let paper: ImageBitmap | null = null
  try {
    const s = surface(width, height)
    if (!s || !(page.width > 0)) return null
    const scale = width / page.width
    const cache = new StrokePathCache()
    paper = await customPicture(page, readAsset, timeoutMs)
    const bmp = paper
    // Only the paper is given: image elements stay grey boxes.
    const images: ImageSource | undefined = bmp
      ? { bitmap: () => bmp, state: (h) => (isCustomBackground(page.background) && h === page.background.asset ? 'ready' : 'downloading'), pending: () => false, labels: { downloading: '', failed: '', broken: '' } }
      : undefined
    paintPage(s.ctx, page, { scale, offsetX: 0, offsetY: 0 }, cache, null, null, images, null, false, undefined, null, true) // uploaded to Drive: original colors
    cache.dispose()
    return await s.toPng()
  } catch {
    return null
  } finally {
    paper?.close()
  }
}
