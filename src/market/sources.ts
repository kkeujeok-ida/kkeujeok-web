// What can be uploaded: the user's own brush presets, papers and covers, or a picked file. Both are checked
// with the market.* rules; nothing here changes the user's data.
import { CUSTOM_MAX_BYTES } from '../model/customRules'
import { browserPdfjs, probePdf, type PdfJs } from '../model/pdfParse'
import { PDF_HEAD_HEX } from '../model/pdfRules'
import { iconpackBytes, isPackName, MARKET_ICONPACK_BYTES, readIconpack, type CatalogIcon } from '../model/userIcon'
import { exportBrushFile, readBrushFile } from '../render/brushFile'
import type { AssetStore } from '../storage/assetStore'
import type { BrushPreset } from '../storage/brushPresets'
import type { UserAsset } from '../storage/userAssets'
import type { NewProduct } from './api'
import { headHex } from './photos'
import { MARKET_BRUSH_BYTES, MARKET_BRUSH_UNPACKED_BYTES, MARKET_DIARY_BYTES, marketBrush, marketDiary, marketImage, type DiaryMarks } from './validation'

export type Kind = NewProduct['kind']
/** `pageCount`: a `diary` only. */
export type Item = { file: Blob; fileName: string; pageCount?: number }
/** `index`: the icon of a refused pack, from 0. */
export type ItemError = { error: string; reason?: string | undefined; index?: number | undefined }

const NO_MARKS: DiaryMarks = { cover: null, papers: [] }

/** `market.diary` of a file, with this browser's PDF reader. */
export async function checkDiary(file: Blob, pages: DiaryMarks = NO_MARKS, load: () => Promise<PdfJs> = browserPdfjs) {
  // A file the rule refuses by its head or size is not parsed.
  const head = [...new Uint8Array(await file.slice(0, 5).arrayBuffer())].map((b) => b.toString(16).padStart(2, '0')).join('')
  if (head !== PDF_HEAD_HEX || file.size > MARKET_DIARY_BYTES) return marketDiary({ size: file.size, head, parse: { status: 'corrupt' }, pages })
  const p = await probePdf(file, load, new AbortController().signal, () => {})
  return marketDiary({ size: p.size, head: p.head, parse: p.parse, pages })
}

/** The error the server would give for this file, or null. */
export async function checkFile(kind: Exclude<Kind, 'diary'>, file: Blob): Promise<ItemError | null> {
  if (kind === 'iconpack') {
    if (file.size > MARKET_ICONPACK_BYTES) return { error: 'tooLarge' }
    const r = readIconpack(new Uint8Array(await file.arrayBuffer()))
    return r.ok ? null : { error: r.error, index: r.index, reason: r.reason }
  }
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

const checked = async (kind: Exclude<Kind, 'diary'>, item: Item): Promise<Item | ItemError> => (await checkFile(kind, item.file)) ?? item

export async function pickedItem(kind: Kind, file: File): Promise<Item | ItemError> {
  if (kind !== 'diary') return checked(kind, { file, fileName: file.name })
  const r = await checkDiary(file)
  return r.ok ? { file, fileName: file.name, pageCount: r.pageCount } : { error: r.error }
}

/** One pack of the chosen icons; an icon without a name gets `fallback`. */
export function iconsItem(icons: readonly CatalogIcon[], fallback: (n: number) => string): Promise<Item | ItemError> {
  const bytes = iconpackBytes(icons.map((c, i) => ({ name: isPackName(c.name) ? c.name : fallback(i + 1), svg: c.svg })))
  return checked('iconpack', { file: new Blob([bytes as BlobPart]), fileName: 'icons.kkjicons' })
}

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
