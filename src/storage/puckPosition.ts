// Drawing puck position (spec/toolbar-draw.md Position): a device setting (localStorage), not in the note and not synced.
export const PUCK_KEY = 'kkeujeok.puckPos'
export const PUCK_R = 32 // the puck centre stays this far from every edge
export type PuckPos = { fx: number; fy: number }
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const round4 = (n: number) => Math.round(n * 10000) / 10000
const frac = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1

function browserStorage(): Store | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

/** Keeps a centre inside [32, size - 32] per axis; a viewport under 64 gets the middle. */
export function clampPuck(c: { x: number; y: number }, w: number, h: number) {
  const fit = (v: number, total: number) => (total < 2 * PUCK_R ? total / 2 : clamp(v, PUCK_R, total - PUCK_R))
  return { x: fit(c.x, w), y: fit(c.y, h) }
}

/** The centre while nothing is stored: right edge (left edge when left-handed), lower part. */
export const defaultPuck = (w: number, h: number, leftHanded: boolean) => clampPuck({ x: leftHanded ? 48 : w - 48, y: h - 160 }, w, h)

/** The stored fractions turned into a clamped centre, or the default. */
export const puckCenter = (pos: PuckPos | null, w: number, h: number, leftHanded: boolean) => (pos ? clampPuck({ x: pos.fx * w, y: pos.fy * h }, w, h) : defaultPuck(w, h, leftHanded))

export function readPuck(storage: Store | undefined = browserStorage()): PuckPos | null {
  try {
    const v = JSON.parse(storage?.getItem(PUCK_KEY) ?? 'null') as Record<string, unknown> | null
    return v && frac(v.fx) && frac(v.fy) ? { fx: v.fx, fy: v.fy } : null
  } catch {
    return null
  }
}

let session: PuckPos | null | undefined // what this session wrote wins, even when saving failed
export const getPuck = (): PuckPos | null => (session !== undefined ? session : (session = readPuck()))
const listeners = new Set<() => void>()
export const subscribePuck = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn))

/** Stores the centre (px) as fractions of the viewport; `null` deletes it (Settings: reset). */
export function setPuck(center: { x: number; y: number } | null, w = 0, h = 0, storage: Store | undefined = browserStorage()): void {
  session = center && w > 0 && h > 0 ? { fx: round4(clamp(center.x / w, 0, 1)), fy: round4(clamp(center.y / h, 0, 1)) } : null
  try {
    if (session) storage?.setItem(PUCK_KEY, JSON.stringify(session))
    else storage?.removeItem(PUCK_KEY)
  } catch {
    // kept for this session only
  }
  listeners.forEach((fn) => fn())
}
