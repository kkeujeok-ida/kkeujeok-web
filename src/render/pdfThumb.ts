// One page of a PDF on its own canvas, outside the note painter: the market's page thumbnails and a diary's cover.
import { CUSTOM_MAX_BYTES, CUSTOM_SIDE_MAX, CUSTOM_SIDE_MIN, customAccept } from '../model/customRules'
import { browserPdfjs, type PdfJs } from '../model/pdfParse'

export type PdfDoc = Awaited<ReturnType<PdfJs['getDocument']>['promise']>

export async function openPdf(bytes: Uint8Array, load: () => Promise<PdfJs> = browserPdfjs): Promise<PdfDoc> {
  const lib = await load()
  // pdf.js takes over the buffer it is given: it gets a copy.
  return lib.getDocument({ data: bytes.slice(), verbosity: 0 }).promise
}

/** Page `index` (from 0) on white, in the pixels `size` gives for its size at scale 1. */
export async function renderPdfPage(doc: PdfDoc, index: number, size: (w: number, h: number) => [number, number] | null): Promise<HTMLCanvasElement | null> {
  const page = await doc.getPage(index + 1)
  const v = page.getViewport({ scale: 1 })
  const to = size(v.width, v.height)
  if (!to) return null
  const canvas = Object.assign(document.createElement('canvas'), { width: to[0], height: to[1] })
  const kx = to[0] / v.width
  await page.render({ canvas, viewport: page.getViewport({ scale: kx }), transform: [1, 0, 0, to[1] / v.height / kx, 0, 0] }).promise
  page.cleanup()
  return canvas
}

/** The pixel size of a diary cover (spec/market.md "New note from a diary"); null past 64 to 1. */
export function diaryCoverSize(w: number, h: number): [number, number] | null {
  const long = Math.max(w, h)
  const short = Math.min(w, h)
  if (!(short > 0) || long / short > CUSTOM_SIDE_MAX / CUSTOM_SIDE_MIN) return null
  const side = Math.min(CUSTOM_SIDE_MAX, Math.max(1024, Math.ceil((CUSTOM_SIDE_MIN * long) / short)))
  const to = (v: number) => Math.round((v * side) / long)
  return [to(w), to(h)]
}

const jpeg = (c: HTMLCanvasElement, quality: number) => new Promise<Blob | null>((resolve) => c.toBlob(resolve, 'image/jpeg', quality))

/** A JPEG of `canvas` that passes `custom.accept`: lower quality, then size; null when none fits. */
export async function coverJpeg(canvas: HTMLCanvasElement): Promise<Uint8Array | null> {
  let c = canvas
  while (Math.min(c.width, c.height) >= CUSTOM_SIDE_MIN) {
    for (const quality of [0.9, 0.75, 0.6]) {
      const blob = await jpeg(c, quality)
      if (!blob) return null
      if (blob.size > CUSTOM_MAX_BYTES) continue
      const bytes = new Uint8Array(await blob.arrayBuffer())
      const head = [...bytes.subarray(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('')
      return 'ext' in customAccept({ head, size: bytes.length, width: c.width, height: c.height, count: 0 }) ? bytes : null
    }
    const next = Object.assign(document.createElement('canvas'), { width: Math.round(c.width * 0.75), height: Math.round(c.height * 0.75) })
    next.getContext('2d')?.drawImage(c, 0, 0, next.width, next.height)
    c = next
  }
  return null
}
