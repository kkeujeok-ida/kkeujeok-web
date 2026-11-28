// What can be uploaded: the user's own brush presets, papers and covers, or a picked file. Both are checked
// with the market.* rules; nothing here changes the user's data.
import { CUSTOM_MAX_BYTES } from '../model/customRules'
import { exportBrushFile, readBrushFile } from '../render/brushFile'
import type { AssetStore } from '../storage/assetStore'
import type { BrushPreset } from '../storage/brushPresets'
import type { UserAsset } from '../storage/userAssets'
import type { NewProduct } from './api'
import { headHex } from './photos'
import { MARKET_BRUSH_BYTES, MARKET_BRUSH_UNPACKED_BYTES, marketBrush, marketImage } from './validation'

export type Kind = NewProduct['kind']
export type Item = { file: Blob; fileName: string }
export type ItemError = { error: string; reason?: string | undefined }

/** The error the server would give for this file, or null. */
export async function checkFile(kind: Kind, file: Blob): Promise<ItemError | null> {
  if (kind === 'brush') {
    if (file.size > MARKET_BRUSH_BYTES) return { error: 'tooLarge' } // not worth reading
    const r = marketBrush(await readBrushFile(new Uint8Array(await file.arrayBuffer()), MARKET_BRUSH_UNPACKED_BYTES))
    return r.ok ? null : { error: r.error, reason: 'reason' in r ? r.reason : undefined }
  }
  let width = 0
  let height = 0
  const head = await headHex(file)
  if (file.size <= CUSTOM_MAX_BYTES) {
    try {
      const bmp = await createImageBitmap(file)
      ;[width, height] = [bmp.width, bmp.height]
      bmp.close()
    } catch {
      return { error: 'unsupported' }
    }
  }
  const r = marketImage({ fn: 'image', head, size: file.size, width, height })
  return r.ok ? null : { error: r.error }
}

const checked = async (kind: Kind, item: Item): Promise<Item | ItemError> => (await checkFile(kind, item.file)) ?? item

export const pickedItem = (kind: Kind, file: File) => checked(kind, { file, fileName: file.name })

export async function presetItem(preset: BrushPreset, store: AssetStore): Promise<Item | ItemError> {
  // A preset without brush settings still has to make a valid file.
  const r = await exportBrushFile({ name: preset.name, tool: preset.tool, brush: preset.brush ?? {} }, store)
  if ('error' in r) return { error: r.error === 'assetMissing' ? 'notOnDevice' : r.error }
  return checked('brush', { file: new Blob([r.bytes as BlobPart]), fileName: r.fileName })
}

export async function userItem(kind: 'paper' | 'cover', asset: UserAsset, store: AssetStore): Promise<Item | ItemError> {
  const r = await store.get(asset.hash)
  if (!r) return { error: 'notOnDevice' }
  const file = new Blob([r.bytes as BlobPart], { type: asset.ext === 'png' ? 'image/png' : 'image/jpeg' })
  return checked(kind, { file, fileName: `${kind}.${asset.ext}` })
}
