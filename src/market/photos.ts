// Promo photos are shrunk before sending (spec/market.md): at most 500 KB, sides 64..4096.
import { CUSTOM_SIDE_MAX, CUSTOM_SIDE_MIN } from '../model/customRules'

export const PHOTO_BYTES = 512_000

/** The first 12 bytes as lowercase hex, as the image rules read them. */
export const headHex = async (file: Blob) => [...new Uint8Array(await file.slice(0, 12).arrayBuffer())].map((b) => b.toString(16).padStart(2, '0')).join('')

type Picture = { width: number; height: number; close(): void }

export interface PhotoIo<B extends Picture = ImageBitmap> {
  decode(file: Blob): Promise<B>
  encode(image: B, width: number, height: number, quality: number): Promise<Blob | null>
}

const browserIo: PhotoIo = {
  decode: (file) => createImageBitmap(file),
  encode(image, width, height, quality) {
    const canvas = Object.assign(document.createElement('canvas'), { width, height })
    const g = canvas.getContext('2d')
    if (!g) return Promise.resolve(null)
    g.fillStyle = 'white' // JPEG has no alpha: transparent parts would turn black
    g.fillRect(0, 0, width, height)
    g.drawImage(image, 0, 0, width, height)
    return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
  },
}

/** The photo as it is when it already fits, else a smaller JPEG; null when it cannot be read or made to fit. */
export async function shrinkPhoto<B extends Picture = ImageBitmap>(file: Blob, io = browserIo as unknown as PhotoIo<B>): Promise<Blob | null> {
  let image: B
  try {
    image = await io.decode(file)
  } catch {
    return null
  }
  try {
    const { width, height } = image
    const long = Math.max(width, height)
    const short = Math.min(width, height)
    const head = await headHex(file)
    const type = head.startsWith('ffd8ff') ? 'image/jpeg' : head.startsWith('89504e470d0a1a0a') ? 'image/png' : null
    if (type && file.size <= PHOTO_BYTES && short >= CUSTOM_SIDE_MIN && long <= CUSTOM_SIDE_MAX) return file.slice(0, file.size, type)
    for (let scale = Math.min(1, CUSTOM_SIDE_MAX / long); Math.round(short * scale) >= CUSTOM_SIDE_MIN; scale *= 0.75) {
      for (const quality of [0.85, 0.7]) {
        const out = await io.encode(image, Math.round(width * scale), Math.round(height * scale), quality)
        if (!out) return null
        if (out.size <= PHOTO_BYTES) return out
      }
    }
    return null
  } finally {
    image.close()
  }
}
