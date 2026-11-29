// Rules of user icons and icon packs (spec/usericon.md, spec/market.md market.iconpack). Needs DOMParser (toolicon.*).
import { sha256Hex } from '../util/sha256'
import type { LibraryRecord } from './marketRecord'
import { parseToolIcon, validateToolIcon, type ToolIcon } from './toolIcon'

export const MARKET_ICONPACK_BYTES = 1_048_576

export type IconEntry = { icon: string | null; changedAt: string } & Record<string, unknown>
export type Assignments = Record<string, IconEntry>
export type PackIcon = { name: string; svg: string }

const HASH = /^[0-9a-f]{64}$/
const TIME = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d:[0-5]\d\.\d{3}Z$/
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** The text of an icon: one leading U+FEFF removed. */
export const iconText = (svg: string) => (svg.charCodeAt(0) === 0xfeff ? svg.slice(1) : svg)
export const iconHash = (text: string) => sha256Hex(new TextEncoder().encode(text))

/** `usericon.add` */
export async function userIconAdd({ svg, existing }: { svg: string; existing: readonly string[] }) {
  const text = iconText(svg)
  const check = validateToolIcon(text)
  if (!check.ok) return check
  const { name, viewBox } = parseToolIcon(text)!
  const sha256 = await iconHash(text)
  return { ok: true as const, sha256, name, viewBox, file: `${sha256}.svg`, kkeujeokId: `icon:${sha256}`, new: !existing.includes(sha256) }
}

/** The valid entries of a `tools` object. */
export function iconEntries(tools: unknown): Assignments {
  if (!isObj(tools)) return {}
  const valid = (e: unknown) =>
    isObj(e) && (e.icon === null || (typeof e.icon === 'string' && HASH.test(e.icon))) && typeof e.changedAt === 'string' && TIME.test(e.changedAt)
  return Object.fromEntries(Object.entries(tools).filter(([, e]) => valid(e))) as Assignments
}

/** Equal JSON values, whatever the key order. */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && sameJson((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
}

/** `usericon.assign` `fn: "set"` */
export function userIconSet(i: { tools: unknown; tool: string; icon: string | null; toolViewBox: readonly number[]; iconViewBox: readonly number[] | null; now: string }) {
  if (i.icon !== null && !sameJson(i.toolViewBox, i.iconViewBox)) return { ok: false as const, error: 'viewBox' }
  const tools = iconEntries(i.tools)
  const before = tools[i.tool]?.changedAt
  const changedAt = before !== undefined && before >= i.now ? new Date(Date.parse(before) + 1).toISOString() : i.now
  return { ok: true as const, tools: { ...tools, [i.tool]: { icon: i.icon, changedAt } } as Assignments }
}

/** `usericon.assign` `fn: "merge"`; `upload`: the result differs from `remote` as given. */
export function userIconMerge({ local, remote }: { local: unknown; remote: unknown }) {
  const tools = iconEntries(local)
  for (const [id, r] of Object.entries(iconEntries(remote))) {
    const l = Object.hasOwn(tools, id) ? tools[id]! : undefined
    // `null` is the smallest icon.
    if (!l || r.changedAt > l.changedAt || (r.changedAt === l.changedAt && (r.icon ?? '') > (l.icon ?? ''))) tools[id] = r
  }
  return { tools, upload: !sameJson(tools, remote) }
}

export const userIconAssign = (i: { fn: 'set' | 'merge' }) =>
  i.fn === 'set' ? userIconSet(i as unknown as Parameters<typeof userIconSet>[0]) : userIconMerge(i as unknown as { local: unknown; remote: unknown })

export type CatalogIcon = { sha256: string; name: string | null; productId: string | null; svg: string; icon: ToolIcon }

/** Every icon there is, in picker order (`usericon.choices` without the viewBox filter). */
export async function iconCatalog(user: readonly { sha256: string; svg: string }[], records: readonly LibraryRecord[]): Promise<CatalogIcon[]> {
  const out: CatalogIcon[] = []
  const listed = new Set<string>()
  const add = async (raw: string, sha256: string | null, name: string | null, productId: string | null) => {
    const svg = iconText(raw)
    const hash = await iconHash(svg)
    if ((sha256 !== null && hash !== sha256) || listed.has(hash)) return
    const icon = parseToolIcon(svg)
    if (!icon) return
    listed.add(hash)
    out.push({ sha256: hash, name: productId === null ? icon.name : name, productId, svg, icon })
  }
  for (const u of user) await add(u.svg, u.sha256, null, null)
  const packs = records.filter((r) => r.kind === 'iconpack').sort((a, b) => (a.productId < b.productId ? -1 : 1))
  for (const r of packs) for (const e of r.icons ?? []) await add(e.svg, null, e.name, r.productId)
  return out
}

export const fitsViewBox = (icon: ToolIcon, viewBox: readonly number[]) => sameJson(icon.viewBox, viewBox)

/** `usericon.choices` */
export async function userIconChoices(i: { viewBox: readonly number[]; assigned: string | null; user: readonly { sha256: string; svg: string }[]; records: readonly LibraryRecord[] }) {
  const items = (await iconCatalog(i.user, i.records))
    .filter((c) => fitsViewBox(c.icon, i.viewBox))
    .map(({ sha256, name, productId }) => ({ sha256, name, productId }))
  return { items, icon: items.some((x) => x.sha256 === i.assigned) ? i.assigned : null }
}

/** A pack entry name: 1..40 UTF-16 units, no control character, no lone surrogate. */
export const isPackName = (v: unknown): v is string => typeof v === 'string' && v.length >= 1 && v.length <= 40 && !/[\x00-\x1f\x7f]|\p{Cs}/u.test(v)

/** `market.iconpack` */
export function marketIconpack(i: { size: number; container: string; json: unknown }) {
  const fail = (error: string, index?: number, reason?: string) => ({ ok: false as const, error, ...(index !== undefined && { index }), ...(reason !== undefined && { reason }) })
  if (i.size > MARKET_ICONPACK_BYTES) return fail('tooLarge')
  if (i.container !== 'ok') return fail('notJson')
  const json = i.json
  if (!isObj(json) || json.format !== 'kkeujeok.iconpack') return fail('wrongFormat')
  if (json.version !== 1) return fail('unsupportedVersion')
  const list = json.icons
  if (!Array.isArray(list) || list.length < 1 || list.length > 100) return fail('badIconCount')
  const icons: PackIcon[] = []
  for (const [index, e] of list.entries()) {
    if (!isObj(e) || !isPackName(e.name)) return fail('badName', index)
    if (typeof e.svg !== 'string') return fail('badIcon', index, 'notString')
    const check = validateToolIcon(iconText(e.svg))
    if (!check.ok) return fail('badIcon', index, check.code)
    icons.push({ name: e.name, svg: e.svg })
  }
  return { ok: true as const, icons }
}

/** The file of a pack, read and checked. */
export function readIconpack(bytes: Uint8Array) {
  let json: unknown = null
  let container = 'ok'
  try {
    json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes), (_, v) => {
      if (typeof v === 'number' && !Number.isFinite(v)) throw new Error('not JSON')
      return v as unknown
    })
  } catch {
    container = 'notJson'
  }
  return marketIconpack({ size: bytes.length, container, json })
}

export const iconpackBytes = (icons: readonly PackIcon[]) => new TextEncoder().encode(JSON.stringify({ format: 'kkeujeok.iconpack', version: 1, icons }))
