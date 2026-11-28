// Gesture bindings and rules from spec/gestures.md.
export const GESTURE_IDS = ['twoPinch', 'twoDrag', 'threeHorizontal', 'threeVertical', 'fourHorizontal', 'fourVertical'] as const
export type GestureId = (typeof GESTURE_IDS)[number]
export const ACTION_IDS = ['zoom', 'pan', 'noteMove', 'brushSize', 'opacity', 'none'] as const
export type ActionId = (typeof ACTION_IDS)[number]
export type Bindings = Record<GestureId, ActionId>

const ALLOWED_ON: Record<string, string[]> = {
  zoom: ['twoPinch'],
  pan: ['twoDrag'],
  noteMove: ['threeHorizontal', 'fourHorizontal'],
  brushSize: ['threeVertical', 'fourVertical'],
  opacity: ['threeVertical', 'fourVertical'],
}

export const DEFAULT_GESTURES: Readonly<Bindings> = {
  twoPinch: 'zoom',
  twoDrag: 'pan',
  threeHorizontal: 'noteMove',
  threeVertical: 'brushSize',
  fourHorizontal: 'none',
  fourVertical: 'none',
}

const known = (a: unknown): a is ActionId => (ACTION_IDS as readonly unknown[]).includes(a)
export const gestureAllows = (g: string, a: string): boolean => a === 'none' || (ALLOWED_ON[a]?.includes(g) ?? false)
/** The actions a picker offers on `g`, in table order. */
export const actionsFor = (g: GestureId): ActionId[] => ACTION_IDS.filter((a) => gestureAllows(g, a))

export function gesturesResolve(stored: unknown): Bindings {
  const m = stored && typeof stored === 'object' && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {}
  const out = {} as Bindings
  const used = new Set<string>()
  for (const g of GESTURE_IDS) {
    const v = m[g]
    let a: ActionId = known(v) && gestureAllows(g, v) ? v : DEFAULT_GESTURES[g]
    if (a !== 'none' && used.has(a)) a = 'none'
    used.add(a)
    out[g] = a
  }
  return out
}

export function gesturesAssign({ bindings, gesture, action }: { bindings: Bindings; gesture: string; action: string }): { bindings: Bindings; cleared: GestureId[]; error?: 'incompatible' } {
  if (!(GESTURE_IDS as readonly string[]).includes(gesture) || !known(action) || !gestureAllows(gesture, action)) return { bindings, cleared: [], error: 'incompatible' }
  const out = { ...bindings }
  const cleared: GestureId[] = []
  if (action !== 'none') {
    for (const g of GESTURE_IDS) {
      if (g !== gesture && out[g] === action) {
        out[g] = 'none'
        cleared.push(g)
      }
    }
  }
  out[gesture as GestureId] = action
  return { bindings: out, cleared }
}

export function gesturesAxis({ dx, dy }: { dx: number; dy: number }): 'none' | 'horizontal' | 'vertical' {
  const ax = Math.abs(dx), ay = Math.abs(dy)
  if (Math.max(ax, ay) < 16) return 'none'
  if (ax >= 1.5 * ay) return 'horizontal'
  if (ay >= 1.5 * ax) return 'vertical'
  return 'none'
}

export function gesturesValue({ start, dy, lo, hi, step }: { start: number; dy: number; lo: number; hi: number; step: number }): { value: number } {
  const x = Math.min(hi, Math.max(lo, start - (dy * (hi - lo)) / 300))
  const q = x / step
  const r = q < 0 ? -Math.floor(-q + 0.5) : Math.floor(q + 0.5) // half away from zero
  return { value: Math.min(hi, Math.max(lo, r * step)) }
}

export type DoubleTapIn = {
  first: { x: number; y: number; up: number }
  second: { x: number; y: number; down: number }
  kind: string
  fingers: number
  fingerWrites: boolean
  tool: string
  onTarget: boolean
}

export function gesturesDoubleTap(i: DoubleTapIn): { fire: boolean } {
  const gap = i.second.down - i.first.up
  const fire =
    i.kind === 'touch' && i.fingers === 1 && !i.fingerWrites && i.tool !== 'text' && i.tool !== 'lasso' && i.tool !== 'laser' && !i.onTarget &&
    gap >= 0 && gap <= 300 && Math.hypot(i.second.x - i.first.x, i.second.y - i.first.y) <= 24
  return { fire }
}
