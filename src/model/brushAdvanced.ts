// Spec rules of spec/brush-advanced.md: brush.advanced.params, .stabilize and the pure parts of .asset (accept, alpha, referenced).
import { round2 } from './number'

const HASH = /^[0-9a-f]{64}$/
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

/** The tools that ignore every shape field (polygon and band kinds). */
const NO_ADVANCED = ['highlighter', 'tape', 'marker']
/** The six stamp kinds; they ignore `texture` (the kind decides the grain). */
const STAMP_KIND_TOOLS = ['airbrush', 'paintbrush', 'watercolor', 'crayon', 'charcoal', 'spray']
const FLIPS = ['none', 'h', 'v', 'hv']
export type Flip = 'none' | 'h' | 'v' | 'hv'

export type AdvancedParams = {
  tip: { asset: string; scale: number; rotation: number; flip: Flip } | null
  texture: { kind: 'none' | 'pencil' | 'asset'; asset?: string; scale: number; strength: number }
  spacing: number | null
  scatter: number | null
  sizeJitter: number | null
  opacityJitter: number | null
  angleJitter: number | null
  rotation: number
  stabilizer: number
}

/** `brush.advanced.params`: what a client reads from `brush` (`brush` any JSON value). */
export function advancedParams(tool: unknown, brush: unknown): AdvancedParams {
  const b = isObj(brush) ? brush : {}
  const ignored = typeof tool === 'string' && NO_ADVANCED.includes(tool)
  const num = (k: string, lo: number, hi: number) => (!ignored && isNum(b[k]) && b[k] >= lo && b[k] <= hi ? (b[k] as number) : null)
  let tip: AdvancedParams['tip'] = null
  const t = b.tip
  if (!ignored && isObj(t) && typeof t.asset === 'string' && HASH.test(t.asset)) {
    tip = {
      asset: t.asset,
      scale: isNum(t.scale) && t.scale >= 0.25 && t.scale <= 4 ? t.scale : 1,
      rotation: isNum(t.rotation) && t.rotation >= 0 && t.rotation <= 360 ? t.rotation : 0,
      flip: (typeof t.flip === 'string' && FLIPS.includes(t.flip) ? t.flip : 'none') as Flip,
    }
  }
  const grainTool = !ignored && !(typeof tool === 'string' && STAMP_KIND_TOOLS.includes(tool))
  const texture: AdvancedParams['texture'] = { kind: grainTool && tool === 'pencil' ? 'pencil' : 'none', scale: 1, strength: 1 }
  if (grainTool && typeof b.texture === 'string') {
    const m = /^asset:([0-9a-f]{64})$/.exec(b.texture)
    if (b.texture === 'none' || b.texture === 'pencil') texture.kind = b.texture
    else if (m) (texture.kind = 'asset', (texture.asset = m[1]))
  }
  if (grainTool && isNum(b.textureScale) && b.textureScale >= 0.25 && b.textureScale <= 4) texture.scale = b.textureScale
  if (grainTool && isNum(b.textureStrength) && b.textureStrength >= 0 && b.textureStrength <= 1) texture.strength = b.textureStrength
  return {
    tip,
    texture,
    spacing: num('spacing', 0.01, 2),
    scatter: num('scatter', 0, 4),
    sizeJitter: num('sizeJitter', 0, 1),
    opacityJitter: num('opacityJitter', 0, 1),
    angleJitter: num('angleJitter', 0, 1),
    rotation: num('rotation', 0, 360) ?? 0,
    stabilizer: Number.isInteger(b.stabilizer) && (b.stabilizer as number) >= 0 && (b.stabilizer as number) <= 100 ? (b.stabilizer as number) : 0,
  }
}

/** `brush.advanced.stabilize`: the exponentially smoothed pointer path. `live` false keeps the raw last point. Same count of points. */
export function stabilizePoints(stabilizer: unknown, points: readonly (readonly number[])[], live: boolean): number[][] {
  const S = Number.isInteger(stabilizer) && (stabilizer as number) >= 0 && (stabilizer as number) <= 100 ? (stabilizer as number) : 0
  if (S === 0 || points.length < 2) return points.map((p) => [...p])
  const a = 1 - (0.8 * S) / 100
  let sx = points[0]![0]!, sy = points[0]![1]!
  const out = points.map((p, i) => {
    if (i > 0) {
      sx += a * (p[0]! - sx)
      sy += a * (p[1]! - sy)
    }
    return [round2(sx), round2(sy), ...p.slice(2)]
  })
  if (!live) out[out.length - 1] = [...points[points.length - 1]!]
  return out
}

// ---- brush.advanced.asset
export type AssetError = 'unsupported' | 'tooLarge' | 'unreadable' | 'tooManyPixels'
/** Largest side (px) and bytes of a brush image. */
export const BRUSH_ASSET_SIDE = 1024
export const BRUSH_ASSET_BYTES = 2097152

/** `fn: "accept"`: `head` is the first 12 bytes as lowercase hex. */
export function brushAssetAccept(o: { head: string; size: number; width: number; height: number }): { ext: 'png' | 'webp' } | { error: AssetError } {
  const png = o.head.startsWith('89504e470d0a1a0a')
  const webp = o.head.length >= 24 && o.head.slice(0, 8) === '52494646' && o.head.slice(16, 24) === '57454250'
  if (!png && !webp) return { error: 'unsupported' }
  if (o.size > BRUSH_ASSET_BYTES) return { error: 'tooLarge' }
  if (!(o.width >= 1 && o.height >= 1)) return { error: 'unreadable' }
  if (o.width > BRUSH_ASSET_SIDE || o.height > BRUSH_ASSET_SIDE) return { error: 'tooManyPixels' }
  return { ext: png ? 'png' : 'webp' }
}

/** `fn: "alpha"`: straight 8-bit RGBA bytes (4 per pixel) to the ink mask, one value per pixel. */
export function brushAssetAlpha(rgba: ArrayLike<number>): { mode: 'alpha' | 'luminance'; alpha: Uint8Array } | { error: 'blank' } {
  const n = Math.floor(rgba.length / 4)
  let hasAlpha = false
  for (let i = 0; i < n && !hasAlpha; i++) hasAlpha = rgba[i * 4 + 3]! < 255
  const alpha = new Uint8Array(n)
  let any = false
  for (let i = 0; i < n; i++) {
    const v = hasAlpha ? rgba[i * 4 + 3]! : 255 - Math.floor((2126 * rgba[i * 4]! + 7152 * rgba[i * 4 + 1]! + 722 * rgba[i * 4 + 2]! + 5000) / 10000)
    alpha[i] = v
    if (v > 0) any = true
  }
  return any ? { mode: hasAlpha ? 'alpha' : 'luminance', alpha } : { error: 'blank' }
}

/** The assets one `brush` names (tip first, then texture), valid hashes only. */
export function brushAssetRefs(brush: unknown): string[] {
  if (!isObj(brush)) return []
  const out: string[] = []
  const t = brush.tip
  if (isObj(t) && typeof t.asset === 'string' && HASH.test(t.asset)) out.push(t.asset)
  const m = typeof brush.texture === 'string' ? /^asset:([0-9a-f]{64})$/.exec(brush.texture) : null
  if (m) out.push(m[1]!)
  return out
}

/** `fn: "referenced"`: the brush assets of every stroke of the note, sorted, without duplicates. */
export function brushReferenced(note: { pages?: readonly { elements?: readonly unknown[] }[] }): string[] {
  const set = new Set<string>()
  // Strokes inside a sticky note refer to assets too.
  const inside = (e: unknown): readonly unknown[] => (isObj(e) && e.type === 'sticky' && Array.isArray(e.elements) ? e.elements : [e])
  for (const p of note.pages ?? []) for (const e of (p.elements ?? []).flatMap(inside)) if (isObj(e) && e.type === 'stroke') brushAssetRefs(e.brush).forEach((h) => set.add(h))
  return [...set].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
}

// ---- brush.advanced.blend
export type BlendName = 'normal' | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten'
const BLEND: Record<BlendName, [string, string]> = {
  normal: ['srcOver', 'source-over'],
  multiply: ['multiply', 'multiply'],
  screen: ['screen', 'screen'],
  overlay: ['overlay', 'overlay'],
  darken: ['darken', 'darken'],
  lighten: ['lighten', 'lighten'],
}
const MIRROR: Record<BlendName, BlendName> = { normal: 'normal', multiply: 'screen', screen: 'multiply', overlay: 'overlay', darken: 'lighten', lighten: 'darken' }
export const BLEND_NAMES = Object.keys(BLEND) as BlendName[]

/** The blend name `brush` stores, or `normal` for an absent or unknown value (the stored value is never touched). */
export const brushBlendName = (brush: unknown): BlendName =>
  isObj(brush) && typeof brush.blend === 'string' && Object.hasOwn(BLEND, brush.blend) ? (brush.blend as BlendName) : 'normal'

/** `brush.advanced.blend`: the effective mode of a stroke layer. `dark`: a dark ground (the highlighter draws source-over there). */
export function brushBlend(tool: unknown, brush: unknown, dark = false): { blend: BlendName; flutter: string; canvas: string } {
  const name: BlendName = tool === 'highlighter' ? (dark ? 'normal' : 'multiply') : tool === 'tape' ? 'normal' : dark ? MIRROR[brushBlendName(brush)] : brushBlendName(brush)
  return { blend: name, flutter: BLEND[name][0], canvas: BLEND[name][1] }
}

// ---- brush.advanced.package
export type PackageFacts = { sha256: string; head: string; size: number; width: number; height: number }
export type PackageError = 'tooLarge' | 'notGzip' | 'notJson' | 'wrongFormat' | 'unsupportedVersion' | 'badTool' | 'badName' | 'badBrush' | 'badAssets' | 'tooManyAssets' | 'assetMissing' | 'hashMismatch' | 'assetRejected'
export const BRUSH_FILE_BYTES = 8388608
const byUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** `fn: "check"`: validates a read `.kkjbrush` (the client decodes each asset entry into `facts`, `null` when it cannot). */
export function brushPackageCheck(o: { container: 'ok' | 'notGzip' | 'notJson'; gzipSize: number; json: unknown; facts: Record<string, PackageFacts | null | undefined> }):
  | { ok: true; tool: string; name: string | null; brush: Record<string, unknown>; assets: string[] }
  | { ok: false; error: PackageError; asset?: string; reason?: string } {
  const fail = (error: PackageError, asset?: string, reason?: string) => ({ ok: false as const, error, ...(asset && { asset }), ...(reason && { reason }) })
  if (o.gzipSize > BRUSH_FILE_BYTES) return fail('tooLarge')
  if (o.container !== 'ok') return fail(o.container)
  const j = o.json
  if (!isObj(j) || j.format !== 'kkeujeok-brush') return fail('wrongFormat')
  if (j.version !== 1) return fail('unsupportedVersion')
  if (typeof j.tool !== 'string' || j.tool === '') return fail('badTool')
  if ('name' in j && (typeof j.name !== 'string' || j.name.length > 64)) return fail('badName')
  if (!isObj(j.brush)) return fail('badBrush')
  if ('assets' in j && !isObj(j.assets)) return fail('badAssets')
  const assets = isObj(j.assets) ? j.assets : {}
  if (Object.keys(assets).length > 4) return fail('tooManyAssets')
  const refs = [...new Set(brushAssetRefs(j.brush))].sort(byUnit)
  for (const h of refs) {
    if (!Object.hasOwn(assets, h)) return fail('assetMissing', h)
    const f = o.facts?.[h]
    if (typeof assets[h] !== 'string' || !f) return fail('badAssets', h)
    if (f.sha256 !== h) return fail('hashMismatch', h)
    const a = brushAssetAccept(f)
    if ('error' in a) return fail('assetRejected', h, a.error)
  }
  return { ok: true, tool: j.tool, name: typeof j.name === 'string' ? j.name : null, brush: j.brush, assets: refs }
}

/** `fn: "build"`: the package JSON of a brush; `assets` maps hash to the base64 of the stored bytes. */
export function brushPackageBuild(o: { name?: string; tool: string; brush: unknown; assets: Record<string, string> }): { json: Record<string, unknown> } | { error: 'assetMissing'; asset: string } {
  const refs = [...new Set(brushAssetRefs(o.brush))].sort(byUnit)
  const out: Record<string, string> = {}
  for (const h of refs) {
    if (typeof o.assets?.[h] !== 'string') return { error: 'assetMissing', asset: h }
    out[h] = o.assets[h]!
  }
  return { json: { format: 'kkeujeok-brush', version: 1, ...(o.name !== undefined && { name: o.name }), tool: o.tool, brush: o.brush, assets: out } }
}
