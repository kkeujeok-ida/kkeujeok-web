// Gesture bindings (spec/gestures.md): a per-browser setting, not in the note and not synced. The whole resolved object is stored on every change.
import { type Bindings, gesturesResolve } from '../model/gestures'

export const GESTURES_KEY = 'kkeujeok.gestures'

function browserStorage(): Pick<Storage, 'getItem' | 'setItem'> | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

export function readGestures(storage = browserStorage()): Bindings {
  try {
    const raw = storage?.getItem(GESTURES_KEY)
    return gesturesResolve(raw == null ? null : JSON.parse(raw))
  } catch {
    return gesturesResolve(null) // blocked storage or junk
  }
}

let current = readGestures()
const listeners = new Set<() => void>()

export const getGestures = () => current
export const subscribeGestures = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn))

export function setGestures(v: Bindings): void {
  current = v
  try {
    browserStorage()?.setItem(GESTURES_KEY, JSON.stringify(v)) // blocked storage: this session only
  } catch {
    // kept for this session only
  }
  listeners.forEach((fn) => fn())
}

// One-finger scroll while a finger does not write (spec/gestures.md): default on, only a stored 'false' is off.
export const ONE_FINGER_SCROLL_KEY = 'kkeujeok.oneFingerScroll'

export function readOneFingerScroll(storage = browserStorage()): boolean {
  try {
    return storage?.getItem(ONE_FINGER_SCROLL_KEY) !== 'false'
  } catch {
    return true
  }
}

let oneFinger = readOneFingerScroll()
export const getOneFingerScroll = () => oneFinger

export function setOneFingerScroll(v: boolean): void {
  oneFinger = v
  try {
    browserStorage()?.setItem(ONE_FINGER_SCROLL_KEY, String(v)) // blocked storage: this session only
  } catch {
    // kept for this session only
  }
  listeners.forEach((fn) => fn())
}

// Eraser diameter and the default size of new text boxes, set by the size gesture (device-local, defaults 12 and 16).
export const TOOL_SIZES_KEY = 'kkeujeok.toolSizes'
export type ToolSizes = { eraser: number; text: number }
export const ERASER_RANGE = { lo: 2, hi: 40, step: 0.1 }
export const TEXT_RANGE = { lo: 8, hi: 96, step: 1 }
const SIZE_DEFAULTS: ToolSizes = { eraser: 12, text: 16 }

export function readToolSizes(storage = browserStorage()): ToolSizes {
  try {
    const v = JSON.parse(storage?.getItem(TOOL_SIZES_KEY) ?? 'null') as Record<string, unknown> | null
    const ok = (x: unknown, r: { lo: number; hi: number }): x is number => typeof x === 'number' && x >= r.lo && x <= r.hi
    return { eraser: ok(v?.eraser, ERASER_RANGE) ? v.eraser : SIZE_DEFAULTS.eraser, text: ok(v?.text, TEXT_RANGE) ? v.text : SIZE_DEFAULTS.text }
  } catch {
    return { ...SIZE_DEFAULTS }
  }
}

let sizes = readToolSizes()
export const getToolSizes = () => sizes

export function setToolSizes(patch: Partial<ToolSizes>): void {
  sizes = { ...sizes, ...patch }
  try {
    browserStorage()?.setItem(TOOL_SIZES_KEY, JSON.stringify(sizes))
  } catch {
    // kept for this session only
  }
}
