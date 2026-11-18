// Stroke smoothing level: a device setting (localStorage), default off; not in the note, not synced.
import { SMOOTH_MAX } from '../model/smooth'

// `kkeujeok.smooth` held the old scale (one step = half a pass); `kkeujeok.smooth2` holds passes.
export const SMOOTH_KEY = 'kkeujeok.smooth2'
const OLD_KEY = 'kkeujeok.smooth'

function browserStorage(): Pick<Storage, 'getItem' | 'setItem'> | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

/** 0..SMOOTH_MAX. An old build stored a name: it maps to a level. */
export function readSmooth(storage = browserStorage()): number {
  try {
    const v = storage?.getItem(SMOOTH_KEY)
    const n = Number(v)
    if (v != null && Number.isInteger(n)) return Math.min(SMOOTH_MAX, Math.max(0, n))
    // Not saved on the new scale yet: carry the old setting over to the same smoothing.
    const o = storage?.getItem(OLD_KEY)
    const old: Record<string, number> = { light: 2, normal: 3, strong: 4 }
    if (o != null && o in old) return old[o]!
    const m = Number(o)
    return o != null && Number.isInteger(m) ? Math.ceil(Math.min(10, Math.max(0, m)) / 2) : 0
  } catch {
    return 0
  }
}

let current = readSmooth()
const listeners = new Set<() => void>()

export const getSmooth = () => current
export const subscribeSmooth = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn))

export function setSmooth(v: number): void {
  current = v
  try {
    browserStorage()?.setItem(SMOOTH_KEY, String(v)) // blocked storage: this session only
  } catch {
    // kept for this session only
  }
  listeners.forEach((fn) => fn())
}
