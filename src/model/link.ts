// Links the person puts on elements (spec link.md).
import { hiddenTest } from './layers'
import type { Page } from './note'
import { trimTitle } from './noteTitle'
import { round2 } from './number'
import { HIDDEN } from './pdfRules'
import { selectionBounds, type Bounds, type El } from './select'
import { stickyUnder } from './sticky'

export const LINK_COLOR = '#3b82f6'
const URL_MAX = 2048
const WEB = /^https?:\/\/[^/?#]/i
const TOLERANCE = 6
const MIN_LINE = 12

export type LinkTo = { page: string } | { url: string }
export type LinkBox = { id: string; to: LinkTo; box: [number, number, number, number]; line: [number, number, number] }

/** `link.url`: the address to store, or null when it is refused. */
export function linkUrl(text: string): string | null {
  const t = trimTitle(text)
  const cps = [...t]
  const ok = cps.length <= URL_MAX && !cps.some((c) => trimTitle(c) === '') && !HIDDEN.test(t) && WEB.test(t)
  return ok ? t : null
}

/** The target `v` names, or null when it is not exactly one well-formed target. */
export function linkTarget(v: unknown): LinkTo | null {
  if (v === null || typeof v !== 'object') return null
  const l = v as { page?: unknown; url?: unknown }
  if ('page' in l === 'url' in l) return null
  if ('page' in l) return typeof l.page === 'string' && l.page !== '' ? { page: l.page } : null
  return typeof l.url === 'string' && linkUrl(l.url) === l.url ? { url: l.url } : null
}

/** The link of an element when it is well formed, else null. */
export function linkOf(e: unknown): { id: string; to: LinkTo } | null {
  const l = (e as { link?: { id?: unknown } } | null)?.link
  const to = linkTarget(l)
  return to && typeof l!.id === 'string' && l!.id !== '' ? { id: l!.id, to } : null
}

/** `link.layout`: the links of a page. `move` maps an element's box (a selection being dragged). */
export function linkLayout(page: Page, move?: (e: El, b: Bounds) => Bounds): LinkBox[] {
  const groups = new Map<string, { to: LinkTo; b: Bounds }>()
  let hidden: ReturnType<typeof hiddenTest> | undefined
  for (const e of page.elements as El[]) {
    const l = linkOf(e)
    if (!l) continue
    if (hidden === undefined) hidden = hiddenTest(page)
    if (hidden?.(e)) continue
    let b = selectionBounds([e])
    if (!b) continue
    const g = e.type === 'stroke' && typeof e.width === 'number' ? e.width / 2 : 0
    b = { left: b.left - g, top: b.top - g, right: b.right + g, bottom: b.bottom + g }
    if (move) b = move(e, b)
    const old = groups.get(l.id)?.b
    if (old) b = { left: Math.min(old.left, b.left), top: Math.min(old.top, b.top), right: Math.max(old.right, b.right), bottom: Math.max(old.bottom, b.bottom) }
    groups.delete(l.id) // re-inserted: the order is that of the last element
    groups.set(l.id, { to: l.to, b })
  }
  return [...groups].flatMap(([id, { to, b }]) => {
    if (!(b.right > 0 && b.bottom > 0 && b.left < page.width && b.top < page.height)) return []
    const half = Math.max(b.right - b.left, MIN_LINE) / 2
    const cx = (b.left + b.right) / 2
    return [{
      id,
      to,
      box: [round2(b.left), round2(b.top), round2(b.right), round2(b.bottom)],
      line: [round2(cx - half), round2(Math.min(b.bottom + 2, page.height - 1)), round2(cx + half)],
    }]
  })
}

/** `link.hit`: the link at a page point, or null. */
export function linkHit(page: Page, x: number, y: number): { id: string; to: LinkTo } | null {
  const links = linkLayout(page)
  if (links.length === 0) return null
  const cover = stickyUnder(page.elements, x, y)
  const only = cover && linkOf(cover)?.id
  links.reverse()
  const near = (by: number) => links.find(({ id, box, line }) =>
    (!cover || id === only) &&
    x >= Math.min(box[0], line[0]) - by && x <= Math.max(box[2], line[2]) + by &&
    y >= box[1] - by && y <= Math.max(box[3], line[1]) + by)
  const l = near(0) ?? near(TOLERANCE)
  return l ? { id: l.id, to: l.to } : null
}

/** The copies of one link are one new link: its id is the new id of its first copy (`ops.link`). Edits `copies`. */
export function regroupLinks(copies: readonly unknown[]): void {
  const ids = new Map<string, string>()
  for (const c of copies as { id: string; link?: object }[]) {
    const l = linkOf(c)
    if (!l) continue
    if (!ids.has(l.id)) ids.set(l.id, c.id)
    c.link = { ...c.link, id: ids.get(l.id)! }
  }
}
