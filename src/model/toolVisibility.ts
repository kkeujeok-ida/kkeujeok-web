// tools.offList / tools.slots (spec/tool-visibility.md).
import { PEN_TOOLS, type PenTool } from './pen'

const OTHER_TOOLS = ['eraser', 'lasso', 'text', 'image', 'shape', 'fill', 'pick', 'laser', 'sticky']

const isPen = (id: string): boolean => (PEN_TOOLS as readonly string[]).includes(id)
/** A received brush is turned off by its `productId` (a UUIDv7). */
const BRUSH_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
/** `paper:<id>` and `cover:<id>`; the plain background is always on. */
const ART_ID = /^(paper|cover):./
const isKnown = (id: string): boolean => isPen(id) || OTHER_TOOLS.includes(id) || BRUSH_ID.test(id) || (ART_ID.test(id) && id !== 'paper:plain')

/** The stored value as a list of off ids; unknown ids are kept. */
export function readOffList(stored: unknown): string[] {
  return Array.isArray(stored) ? [...new Set(stored.filter((v): v is string => typeof v === 'string'))] : []
}

/** The pen kinds that are on; never empty (`pen` when every kind is listed). */
export function enabledPens(off: readonly string[]): PenTool[] {
  const on = PEN_TOOLS.filter((t) => !off.includes(t))
  return on.length ? on : ['pen']
}

/** False for an unknown id and for the only pen kind that is on. */
export function canDisable(off: readonly string[], id: string): boolean {
  const on: readonly string[] = enabledPens(off)
  return isKnown(id) && !(on.length === 1 && on[0] === id)
}

/** The list after turning `id` off or on; unchanged when that is not allowed. */
export function setToolOff(off: readonly string[], id: string, turnOff: boolean): string[] {
  if (turnOff) return canDisable(off, id) && !off.includes(id) ? [...off, id] : [...off]
  return off.filter((v) => v !== id || !isKnown(v))
}

export function toolSlots(slots: readonly string[], off: readonly string[], selected: number): { visible: number[]; selected: number | null; add: PenTool | null } {
  const on = enabledPens(off)
  const visible = slots.flatMap((kind, i) => (!isPen(kind) || (on as string[]).includes(kind) ? [i] : []))
  return {
    visible,
    selected: visible.includes(selected) ? selected : (visible[0] ?? null),
    add: visible.length ? null : on[0]!,
  }
}
