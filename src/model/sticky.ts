// Sticky note geometry and gestures (spec/sticky.md "Drawing" and "Editing").
import { STICKY_MIN, isValidSticky, type Sticky } from './note'

export const STICKY_SIZE = 160
export const STICKY_BAND = 24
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
export const stickyMoreCenter = (r: StickyRect): [number, number] => [r.x + r.width - 18, r.y + 12]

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
      : y < s.y + STICKY_BAND ? 'band' : 'body'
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
