// Rules of the library record (spec/market.md market.record, market.recordDuplicates, market.choices). Pure.
import { brushAssetRefs } from './brushAdvanced'
import { isPdfBackground, type PageBox } from './pdfRules'
import { isPackName, type PackIcon } from './userIcon'

/** A paper page of a diary (market.diary output). */
export type DiaryPaper = PageBox & { page: number }

export type LibraryRecord = {
  productId: string
  version: number
  kind: 'brush' | 'paper' | 'cover' | 'diary' | 'iconpack'
  name: string
  assets: string[]
  /** `brush` only. */
  tool?: string
  brush?: Record<string, unknown>
  icon?: string
  /** `diary` only; `cover` is a page number. */
  pageCount?: number
  cover?: number | null
  papers?: DiaryPaper[]
  /** `iconpack` only. */
  icons?: PackIcon[]
}

const PRODUCT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const HASH = /^[0-9a-f]{64}$/
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

export function isLibraryRecord(json: unknown): json is LibraryRecord {
  if (!isObj(json)) return false
  const { productId, version, kind, name, assets, tool, brush } = json
  if (typeof productId !== 'string' || !PRODUCT_ID.test(productId)) return false
  if (!Number.isInteger(version) || (version as number) < 1) return false
  if (typeof name !== 'string' || !name || [...name].length > 60) return false
  if (!Array.isArray(assets) || !assets.every((a) => typeof a === 'string' && HASH.test(a))) return false
  if (kind === 'paper' || kind === 'cover' || kind === 'diary') {
    if (assets.length !== 1 || ['tool', 'brush', 'icon'].some((k) => Object.hasOwn(json, k))) return false
    return kind !== 'diary' || isDiaryMarks(json, assets[0] as string)
  }
  if (kind === 'iconpack') {
    if (assets.length !== 0 || ['tool', 'brush', 'icon'].some((k) => Object.hasOwn(json, k))) return false
    const { icons } = json
    return Array.isArray(icons) && icons.length >= 1 && icons.length <= 100 && icons.every((e) => isObj(e) && isPackName(e.name) && typeof e.svg === 'string')
  }
  if (kind !== 'brush' || typeof tool !== 'string' || !tool || !isObj(brush)) return false
  if (Object.hasOwn(json, 'icon') && typeof json.icon !== 'string') return false
  const named = new Set(brushAssetRefs(brush))
  return assets.length === named.size && new Set(assets).size === named.size && assets.every((a) => named.has(a as string))
}

function isDiaryMarks({ pageCount, cover, papers }: Record<string, unknown>, asset: string): boolean {
  const page = (v: unknown, below: number) => Number.isInteger(v) && (v as number) >= 0 && (v as number) < below
  const positive = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v > 0
  if (!Number.isInteger(pageCount) || (pageCount as number) < 1 || (pageCount as number) > 500) return false
  if (cover !== null && !page(cover, pageCount as number)) return false
  let last = -1
  return (
    Array.isArray(papers) &&
    papers.every((p) => {
      if (!isObj(p) || !page(p.page, pageCount as number) || (p.page as number) <= last) return false
      last = p.page as number
      return isPdfBackground({ ...p, type: 'pdf', asset }) && positive(p.width) && positive(p.height)
    })
  )
}

/** `market.record`. */
export const marketRecord = (i: { json: unknown }) => ({ ok: isLibraryRecord(i.json) })

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** `market.recordDuplicates`: `items` is not empty. */
export function marketRecordDuplicates(i: { items: { id: string; version: number; createdTime: string }[] }) {
  const sorted = [...i.items].sort((a, b) => b.version - a.version || cmp(a.createdTime, b.createdTime) || cmp(a.id, b.id))
  return { keep: sorted[0]!.id, trash: sorted.slice(1).map((x) => x.id) }
}

/** `market.choices`: `records` are valid, with distinct `productId`. */
export function marketChoices(i: { kind: Exclude<LibraryRecord['kind'], 'diary' | 'iconpack'>; local: readonly string[]; records: readonly LibraryRecord[] }) {
  const mine = i.records.filter((r) => r.kind === i.kind).sort((a, b) => cmp(a.productId, b.productId))
  const listed = new Set(i.local)
  const items: { asset?: string; productId: string | null }[] =
    i.kind === 'brush'
      ? mine.map((r) => ({ productId: r.productId }))
      : [
          ...i.local.map((asset) => ({ asset, productId: null })),
          ...mine.flatMap((r) => {
            const asset = r.assets[0]!
            if (listed.has(asset)) return []
            listed.add(asset)
            return [{ asset, productId: r.productId }]
          }),
        ]
  return { items, userCount: i.local.length }
}
