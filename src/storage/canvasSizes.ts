// Custom and recently used canvas sizes of the new-canvas dialog (localStorage; session-only when blocked).
export type Size = readonly [number, number]
const KEY = 'kkeujeok.canvasSizes'
export const RECENT_MAX = 3
export const CUSTOM_MAX = 12

const same = (a: Size, b: Size) => a[0] === b[0] && a[1] === b[1]

/** `s` first, the others after it without a duplicate, at most `max`. */
export function pushSize(list: readonly Size[], s: Size, max: number): Size[] {
  return [s, ...list.filter((x) => !same(x, s))].slice(0, max)
}

type Store = { custom: Size[]; recent: Size[] }
const valid = (v: unknown): v is Size => Array.isArray(v) && v.length === 2 && v.every((n) => Number.isInteger(n))

export function readSizes(): Store {
  try {
    const j = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? 'null') as Partial<Record<keyof Store, unknown>> | null
    const pick = (v: unknown, max: number) => (Array.isArray(v) ? (v.filter(valid) as Size[]).slice(0, max) : [])
    return { custom: pick(j?.custom, CUSTOM_MAX), recent: pick(j?.recent, RECENT_MAX) }
  } catch {
    return { custom: [], recent: [] }
  }
}

export function writeSizes(s: Store) {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(s))
  } catch {
    // session-only
  }
}
