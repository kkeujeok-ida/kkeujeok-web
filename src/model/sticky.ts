// Sticky note geometry and gestures (spec/sticky.md "Drawing" and "Editing").
import { STICKY_MIN, isValidSticky, type Sticky } from './note'

export const STICKY_SIZE = 160
export const STICKY_BAND = 6
/** The band is dragged this far down from the top, in screen px (never less than the drawn band). */
export const STICKY_BAND_HIT_PX = 12
export const STICKY_DEFAULT_COLOR = '#fff3a6'
/** (color name, stored value), in the order shown. */
export const STICKY_COLORS = [
  ['yellow', STICKY_DEFAULT_COLOR],
  ['pink', '#ffc9de'],
  ['blue', '#c5e3ff'],
  ['green', '#cdf0c4'],
  ['white', '#ffffff'],
] as const

/** Half the side of a corner or ⋯ touch target, in screen px at every zoom. */
export const STICKY_HIT_PX = 16

export type StickyPart = 'more' | 'topLeft' | 'topRight' | 'bottomLeft' | 'bottomRight' | 'band' | 'body'
export type StickyRect = { x: number; y: number; width: number; height: number }

export const stickyRect = ({ x, y, width, height }: StickyRect): StickyRect => ({ x, y, width, height })

/** Centre of the ⋯ button. */
export const stickyMoreCenter = (r: StickyRect): [number, number] => [r.x + r.width - 18, r.y + STICKY_BAND / 2]

const inside = (r: StickyRect, x: number, y: number) => x >= r.x && y >= r.y && x < r.x + r.width && y < r.y + r.height

/**
 * The topmost well-formed sticky of `elements` at page point (x, y) and the part hit; `slack` is
 * STICKY_HIT_PX in page pt. Within one note: ⋯, corner, band.
 */
export function stickyHit(elements: readonly unknown[], x: number, y: number, slack: number): { sticky: Sticky; part: StickyPart } | null {
  const near = (cx: number, cy: number) => Math.abs(x - cx) <= slack && Math.abs(y - cy) <= slack
  for (let i = elements.length - 1; i >= 0; i--) {
    const s = elements[i]
    if (!isValidSticky(s)) continue
    const right = s.x + s.width, bottom = s.y + s.height
    const part: StickyPart | null = near(...stickyMoreCenter(s)) ? 'more'
      : near(s.x, s.y) ? 'topLeft'
      : near(right, s.y) ? 'topRight'
      : near(s.x, bottom) ? 'bottomLeft'
      : near(right, bottom) ? 'bottomRight'
      : !inside(s, x, y) ? null
      : y < s.y + Math.max(STICKY_BAND, (slack * STICKY_BAND_HIT_PX) / STICKY_HIT_PX) ? 'band' : 'body'
    if (part) return { sticky: s, part }
  }
  return null
}

/** True when page point (x, y) is on a note: what is under it gets no pointer. */
export const stickyCovers = (elements: readonly unknown[], x: number, y: number) =>
  elements.some((e) => isValidSticky(e) && inside(e, x, y))

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, hi))

/** A new note centred on (x, y), moved to lie inside the page. */
export const stickyCreateAt = (x: number, y: number, pageW: number, pageH: number): StickyRect => ({
  x: clamp(x - STICKY_SIZE / 2, 0, pageW - STICKY_SIZE),
  y: clamp(y - STICKY_SIZE / 2, 0, pageH - STICKY_SIZE),
  width: STICKY_SIZE,
  height: STICKY_SIZE,
})

/** How many ids `ops.paste` needs for `elements`: one each, then one for every child of each well-formed sticky. */
export const pasteIdCount = (elements: readonly unknown[]) =>
  elements.reduce<number>((n, e) => (isValidSticky(e) ? n + e.elements.length : n), elements.length)

/** The topmost well-formed sticky at page point (x, y), or undefined. */
export const stickyUnder = (elements: readonly unknown[], x: number, y: number): Sticky | undefined =>
  elements.filter(isValidSticky).reverse().find((s) => inside(s, x, y))

/** New text box in a sticky `stickyW` wide, tapped at `x`: left edge and width that keep it inside, at most `widest`, at least 80. */
export function stickyTextBox(x: number, stickyW: number, widest: number): { x: number; width: number } {
  const width = Math.max(STICKY_MIN, Math.min(widest, stickyW - x))
  return { x: Math.max(0, Math.min(x, stickyW - width)), width }
}

// The part of a->b inside `r` as a [from, to] fraction, or null.
function span(a: readonly number[], b: readonly number[], r: StickyRect): [number, number] | null {
  let from = 0, to = 1
  for (const [p, d, lo, hi] of [[a[0]!, b[0]! - a[0]!, r.x, r.x + r.width], [a[1]!, b[1]! - a[1]!, r.y, r.y + r.height]] as const) {
    if (d === 0) {
      if (p < lo || p >= hi) return null
      continue
    }
    const t1 = (lo - p) / d, t2 = (hi - p) / d
    from = Math.max(from, Math.min(t1, t2))
    to = Math.min(to, Math.max(t1, t2))
  }
  return from < to ? [from, to] : null
}

/** The runs of `path` outside every rect: a page eraser does nothing while over a sticky. `[path]` itself when nothing is cut. */
export function outsideRuns(path: number[][], rects: readonly StickyRect[]): number[][][] {
  if (path.length === 1) return rects.some((r) => inside(r, path[0]![0]!, path[0]![1]!)) ? [] : [path]
  const out: number[][][] = []
  let open = false, cut = false
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i]!, b = path[i + 1]!
    const at = (t: number) => (t === 0 ? a : t === 1 ? b : [a[0]! + (b[0]! - a[0]!) * t, a[1]! + (b[1]! - a[1]!) * t])
    const hidden = rects.flatMap((r) => {
      const s = span(a, b, r)
      return s ? [s] : []
    }).sort((x, y) => x[0] - y[0])
    cut ||= hidden.length > 0
    const joined = open
    open = false
    let from = 0
    for (const [s, e] of [...hidden, [1, 1] as const]) {
      if (s > from) {
        if (from === 0 && joined) out[out.length - 1]!.push(at(s))
        else out.push([at(from), at(s)])
        open = s === 1
      }
      from = Math.max(from, e)
    }
  }
  return cut ? out : [path]
}

/**
 * A page erase that went around stickies as one `insertElements` (one undo step), since an eraser op takes one path
 * only. `targets` is the eraser preview: struck elements kept, their pieces `<id>~<j>` after them. Null: nothing struck.
 */
export function eraseRunsOp(pageId: string, targets: { elements: readonly unknown[]; fadeIds: ReadonlySet<string> }, newId: () => string) {
  const { elements, fadeIds } = targets
  if (fadeIds.size === 0) return null
  const left = (elements as { id: string }[]).filter((e) => !fadeIds.has(e.id))
  const items = left.flatMap((e, index) => {
    const i = e.id.lastIndexOf('~')
    return i > 0 && fadeIds.has(e.id.slice(0, i)) ? [{ index, element: { ...e, id: newId() } }] : []
  })
  return { op: 'insertElements', pageId, removeIds: [...fadeIds], items }
}

/**
 * `start` after dragging `part` by (dx, dy): the band moves, a corner resizes with the opposite corner
 * fixed. Kept inside the page, at least 80 x 80.
 */
export function stickyDrag(start: StickyRect, part: StickyPart, dx: number, dy: number, pageW: number, pageH: number): StickyRect {
  const { x, y, width, height } = start
  if (part === 'band') return { x: clamp(x + dx, 0, pageW - width), y: clamp(y + dy, 0, pageH - height), width, height }
  if (part === 'more' || part === 'body') return start
  const left = part === 'topLeft' || part === 'bottomLeft'
  const top = part === 'topLeft' || part === 'topRight'
  const w = clamp(width + (left ? -dx : dx), STICKY_MIN, left ? x + width : pageW - x)
  const h = clamp(height + (top ? -dy : dy), STICKY_MIN, top ? y + height : pageH - y)
  return { x: left ? x + width - w : x, y: top ? y + height - h : y, width: w, height: h }
}
