// Import of a tip or texture image (spec/brush-advanced.md `brush.advanced.asset`): the picked file is checked, converted to the
// ink mask (a black PNG with the mask as alpha), checked again, and stored as the asset `<sha256>` of the converted bytes.
import { type AssetError, brushAssetAccept } from '../model/brushAdvanced'
import type { AssetStore } from '../storage/assetStore'
import { sha256Hex } from '../util/sha256'
import { maskCanvas } from './brushAssets'

export type BrushImportError = AssetError | 'blank' | 'storeFailed'

const hex = (b: Uint8Array) => [...b.subarray(0, 12)].map((x) => x.toString(16).padStart(2, '0')).join('')

export async function importBrushImage(file: Blob, store: AssetStore): Promise<{ hash: string } | { error: BrushImportError }> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let bmp: ImageBitmap | null = null
  try {
    bmp = await createImageBitmap(new Blob([bytes as BlobPart]), { premultiplyAlpha: 'none' })
  } catch {
    // not decodable: `accept` tells unsupported (by the bytes) from unreadable
  }
  try {
    const a = brushAssetAccept({ head: hex(bytes), size: bytes.length, width: bmp?.width ?? 0, height: bmp?.height ?? 0 })
    if ('error' in a) return a
    const mask = maskCanvas(bmp!)
    if (!mask) return { error: 'blank' }
    const blob = await new Promise<Blob | null>((r) => mask.toBlob(r, 'image/png'))
    if (!blob) return { error: 'unreadable' }
    const out = new Uint8Array(await blob.arrayBuffer())
    const b = brushAssetAccept({ head: hex(out), size: out.length, width: mask.width, height: mask.height })
    if ('error' in b) return b
    const hash = await sha256Hex(out)
    try {
      await store.put(hash, 'png', out)
    } catch {
      return { error: 'storeFailed' }
    }
    return { hash }
  } finally {
    bmp?.close()
  }
}
