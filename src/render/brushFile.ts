// The brush file `.kkjbrush` (spec/brush-advanced.md `brush.advanced.package`): gzip of UTF-8 JSON with the settings and the asset images.
import { BRUSH_FILE_BYTES, type PackageFacts, brushPackageBuild, brushPackageCheck, brushAssetAccept, brushAssetRefs } from '../model/brushAdvanced'
import { pipe } from '../model/kkjCodec'
import type { AssetStore } from '../storage/assetStore'
import { sha256Hex } from '../util/sha256'
import { maskCanvas } from './brushAssets'

export type BrushFileError = { error: string; asset?: string; reason?: string }
export type BrushFile = { tool: string; name: string | null; brush: Record<string, unknown>; assets: string[] }

const b64 = (b: Uint8Array) => {
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return btoa(s)
}
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
const hex = (b: Uint8Array) => [...b.subarray(0, 12)].map((x) => x.toString(16).padStart(2, '0')).join('')

/** The file name of an exported brush: its name (file-system safe) plus `.kkjbrush`. */
export const brushFileName = (name: string) => `${name.replace(/[\/:*?"<>|\u0000-\u001f]/g, '_').replace(/[. ]+$/, '') || 'brush'}.kkjbrush`

/** The bytes of a brush file, or an error when a named asset is not on this device. */
export async function exportBrushFile(o: { name: string; tool: string; brush: unknown }, store: AssetStore): Promise<{ bytes: Uint8Array; fileName: string } | BrushFileError> {
  const assets: Record<string, string> = {}
  for (const h of new Set(brushAssetRefs(o.brush))) {
    const r = await store.get(h)
    if (r) assets[h] = b64(r.bytes)
  }
  const built = brushPackageBuild({ name: o.name.slice(0, 64), tool: o.tool, brush: o.brush, assets })
  if ('error' in built) return built
  return { bytes: await pipe(new TextEncoder().encode(JSON.stringify(built.json)), new CompressionStream('gzip')), fileName: brushFileName(o.name) }
}

/** gunzip that stops past `max` bytes (null), so a gzip bomb is not held in memory; throws on bytes that are not gzip. */
async function gunzip(bytes: Uint8Array, max: number): Promise<Uint8Array | null> {
  const stream = new DecompressionStream('gzip')
  const writer = stream.writable.getWriter()
  // Errors surface through the readable side below.
  writer.write(bytes as Uint8Array<ArrayBuffer>).catch(() => {})
  writer.close().catch(() => {})
  const reader = stream.readable.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if ((size += value.length) > max) {
      reader.cancel().catch(() => {})
      return null
    }
    chunks.push(value)
  }
  const out = new Uint8Array(size)
  chunks.reduce((at, c) => (out.set(c, at), at + c.length), 0)
  return out
}

/** The input of the `check` rules from the bytes of a brush file; stores nothing. `unpackedSize` is `maxRaw + 1` past the cap. */
export async function readBrushFile(bytes: Uint8Array, maxRaw: number) {
  let unpackedSize = 0
  let container: 'ok' | 'notGzip' | 'notJson' = 'ok'
  let json: unknown = null
  if (bytes.length <= BRUSH_FILE_BYTES) {
    try {
      if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) throw 0
      const raw = await gunzip(bytes, maxRaw)
      unpackedSize = raw ? raw.length : maxRaw + 1
      try {
        if (!raw) throw 0
        json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw))
      } catch {
        container = 'notJson'
      }
    } catch {
      container = 'notGzip'
    }
  }
  const facts: Record<string, PackageFacts | null> = {}
  const data = new Map<string, Uint8Array>()
  const assets = (json as { assets?: unknown } | null)?.assets
  const refs = brushAssetRefs((json as { brush?: unknown } | null)?.brush)
  if (container === 'ok' && assets && typeof assets === 'object') {
    for (const h of new Set(refs)) {
      const s = (assets as Record<string, unknown>)[h]
      if (typeof s !== 'string') continue
      try {
        const b = unb64(s)
        const bmp = await createImageBitmap(new Blob([b as BlobPart]), { premultiplyAlpha: 'none' })
        facts[h] = { sha256: await sha256Hex(b), head: hex(b), size: b.length, width: bmp.width, height: bmp.height }
        data.set(h, b)
        bmp.close()
      } catch {
        facts[h] = null
      }
    }
  }
  return { container, gzipSize: bytes.length, unpackedSize, json, facts, data }
}

/** Reads and checks a brush file; stores its assets on success, nothing on an error. */
export async function importBrushFile(file: Blob, store: AssetStore): Promise<BrushFile | BrushFileError> {
  const read = await readBrushFile(new Uint8Array(await file.arrayBuffer()), 4 * BRUSH_FILE_BYTES)
  const { facts, data } = read
  const r = brushPackageCheck(read)
  if (!r.ok) return r
  // The check cannot see a blank mask (the client converts on import): same conversion as a picked image.
  for (const h of r.assets) {
    const b = data.get(h)!
    const bmp = await createImageBitmap(new Blob([b as BlobPart]), { premultiplyAlpha: 'none' })
    const blank = maskCanvas(bmp) === null
    bmp.close()
    if (blank) return { error: 'assetRejected', asset: h, reason: 'blank' }
  }
  try {
    for (const h of r.assets) {
      const a = brushAssetAccept(facts[h]!)
      await store.put(h, 'ext' in a ? a.ext : 'png', data.get(h)!)
    }
  } catch {
    return { error: 'storeFailed' }
  }
  return { tool: r.tool, name: r.name, brush: r.brush, assets: r.assets }
}
