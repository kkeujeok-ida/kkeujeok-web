// Receiving a product (spec/market.md "GET .../file" and "Library record"): download, verify, then the assets and the
// record on this browser. Port of kkeujeok-client/lib/market/receive.dart.
import { brushAssetAccept } from '../model/brushAdvanced'
import { CUSTOM_MAX_BYTES } from '../model/customRules'
import { isLibraryRecord, type LibraryRecord } from '../model/marketRecord'
import { MARKET_ICONPACK_BYTES, readIconpack } from '../model/userIcon'
import { readBrushFile } from '../render/brushFile'
import type { PdfJs } from '../model/pdfParse'
import type { ImageHost } from '../render/imageHost'
import type { AssetStore } from '../storage/assetStore'
import type { LibraryStore } from '../storage/libraryStore'
import type { SyncDeviceStore } from '../storage/syncDevice'
import { turnTool } from '../storage/toolsOff'
import { sha256Hex } from '../util/sha256'
import { MarketError, type Card, type MarketApi } from './api'
import { checkDiary, checkFile } from './sources'
import { MARKET_BRUSH_BYTES, MARKET_BRUSH_UNPACKED_BYTES, MARKET_DIARY_BYTES, marketBrush, type DiaryMarks } from './validation'

export type ReceiveDeps = {
  assets: Pick<AssetStore, 'put'>
  library: LibraryStore
  device: Pick<SyncDeviceStore, 'adoptAccount'>
  /** The Drive account of this browser. */
  account: () => { sub: string; email: string } | null
  /** The record is saved here: repaint and upload. */
  received: () => void
  /** Removes a received item (spec/market.md "Library record"). Rejects when this browser cannot be written. */
  remove: (productId: string) => Promise<void>
  /** The pictures of the received papers and covers. */
  images?: Pick<ImageHost, 'userUrl' | 'subscribe'>
  /** The bytes of a received asset, from this browser or from Drive; null when neither has them. */
  asset?: (hash: string) => Promise<Uint8Array | null>
  /** pdf.js; tests pass the Node build. */
  pdfjs?: () => Promise<PdfJs>
}

/** The page marks of a file response, typed; anything else is an invalid file. */
function marksOf(v: unknown): DiaryMarks {
  const { cover, papers } = (v ?? {}) as { cover?: unknown; papers?: unknown }
  if ((cover !== null && !Number.isInteger(cover)) || !Array.isArray(papers) || !papers.every(Number.isInteger)) throw new MarketError('invalidFile')
  return { cover: cover as number | null, papers: papers as number[] }
}

/** The record keys that come from the file; an update replaces them all and keeps every other key. */
const CONTENT_KEYS = ['assets', 'tool', 'brush', 'icon', 'icons', 'pageCount', 'cover', 'papers']

/** Saves nothing unless the file passes the SHA-256 and the upload check. Rejects with a [MarketError]. With `old`, an update of that record. */
export async function receiveProduct(api: MarketApi, card: Pick<Card, 'productId' | 'kind' | 'title'>, d: ReceiveDeps, old?: LibraryRecord): Promise<LibraryRecord> {
  // A sign-out or switch during the download must not write the data back.
  const sub = d.account()?.sub
  const sameAccount = () => {
    const a = d.account()
    if (!a || a.sub !== sub) throw new MarketError('storeFailed')
    return a
  }

  const brush = card.kind === 'brush'
  const file = await api.file(card.productId)
  const bytes = await api.download(file.url, brush ? MARKET_BRUSH_BYTES : card.kind === 'diary' ? MARKET_DIARY_BYTES : card.kind === 'iconpack' ? MARKET_ICONPACK_BYTES : CUSTOM_MAX_BYTES)
  if ((await sha256Hex(bytes)) !== file.sha256) throw new MarketError('invalidFile')

  const head = { productId: card.productId, version: file.version, kind: card.kind, name: card.title }
  const files: [hash: string, ext: string, bytes: Uint8Array][] = []
  let record: unknown
  if (brush) {
    const read = await readBrushFile(bytes, MARKET_BRUSH_UNPACKED_BYTES)
    const r = marketBrush(read)
    if (!r.ok) throw new MarketError('invalidFile')
    const refs = [...new Set(r.assets)]
    for (const h of refs) {
      const a = brushAssetAccept(read.facts[h]!)
      files.push([h, 'ext' in a ? a.ext : 'png', read.data.get(h)!])
    }
    const json = read.json as { icon?: unknown }
    record = { ...head, assets: refs, tool: r.tool, brush: r.brush, ...(Object.hasOwn(json, 'icon') && { icon: json.icon }) }
  } else if (card.kind === 'iconpack') {
    const r = readIconpack(bytes)
    if (!r.ok) throw new MarketError('invalidFile')
    record = { ...head, assets: [], icons: r.icons }
  } else if (card.kind === 'diary') {
    const r = await checkDiary(new Blob([bytes as BlobPart]), marksOf(file.pages), d.pdfjs)
    if (!r.ok) throw new MarketError('invalidFile')
    files.push([file.sha256, 'pdf', bytes])
    record = { ...head, assets: [file.sha256], pageCount: r.pageCount, cover: r.cover, papers: r.papers }
  } else {
    if (await checkFile(card.kind, new Blob([bytes as BlobPart]))) throw new MarketError('invalidFile')
    files.push([file.sha256, bytes[0] === 0xff ? 'jpg' : 'png', bytes])
    record = { ...head, assets: [file.sha256] }
  }
  if (old) record = { ...Object.fromEntries(Object.entries(old).filter(([k]) => !CONTENT_KEYS.includes(k))), ...(record as object) }
  if (!isLibraryRecord(record)) throw new MarketError('invalidFile')

  let kept = true
  try {
    const a = sameAccount()
    if (!(await d.device.adoptAccount(a.sub, a.email))) throw new MarketError('storeFailed')
    for (const [hash, ext, b] of files) {
      sameAccount()
      await d.assets.put(hash, ext, b)
    }
    // `update`: an item removed during the download stays removed.
    if (old) kept = await d.library.update(record, sameAccount().sub)
    else await d.library.add(record, sameAccount().sub)
  } catch {
    throw new MarketError('storeFailed')
  }
  if (!kept) throw new MarketError('removed')
  // A brush turned off before starts enabled again.
  if (brush && !old) turnTool(card.productId, false)
  d.received()
  return record
}

// One receive per product at a time, shared by every popup that shows it. Updates have their own: an update is not a
// receive, so [받기] never waits for one.
const inFlight = new Map<string, Promise<LibraryRecord>>()
const updating = new Map<string, Promise<LibraryRecord>>()
export const receiving = (productId: string) => inFlight.get(productId)

function once(map: typeof inFlight, productId: string, run: () => Promise<LibraryRecord>): Promise<LibraryRecord> {
  let p = map.get(productId)
  if (!p) {
    p = run().finally(() => void map.delete(productId))
    map.set(productId, p)
  }
  return p
}
export const receiveOnce = (api: MarketApi, card: Card, d: ReceiveDeps) => once(inFlight, card.productId, () => receiveProduct(api, card, d))
/** A receive of the same product again, under its current title. */
export const updateOnce = (api: MarketApi, record: LibraryRecord, d: ReceiveDeps) =>
  once(updating, record.productId, async () => {
    const { title } = await api.detail(record.productId)
    return receiveProduct(api, { productId: record.productId, kind: record.kind, title }, d, record)
  })

/** The server's latest version per product; a failed request or an absent product offers nothing. */
export async function latestVersions(api: Pick<MarketApi, 'versions'>, ids: string[]): Promise<Record<string, number>> {
  const out: Record<string, number> = {}
  for (let i = 0; i < ids.length; i += 100) {
    try {
      for (const v of await api.versions(ids.slice(i, i + 100))) out[v.productId] = v.version
    } catch {
      // the items keep working
    }
  }
  return out
}

export const receiveErrorKey = (code: string) => (code === 'offline' ? 'market.offline' : code === 'invalidFile' ? 'market.receive.invalid' : code === 'notFound' ? 'market.error.notFound' : code === 'removed' ? 'market.update.removed' : 'market.failed')
