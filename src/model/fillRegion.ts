// spec rule `fill.region` (spec/fill.md): the outline of the area a paint bucket tap fills.
// Pure; ported from test/tools/fill.js (and the Android lib/model/fill_region.dart), which are exact.
import { round2 } from './number'

export const FILL_MAX_POINTS = 2000
/** Largest gap (px) the paint bucket closes; spec/fill.md leaves N to the client. */
export const FILL_GAP_MAX = 8
const EPSILONS = [0.5, 1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024]

type Loop = number[][]
export type FillOutline = { path: Loop[]; simplified?: true }

/** `rgba`: `width * height * 4` bytes, straight (not premultiplied). `color` is `#rrggbb`; `start` a pixel. */
export function fillRegion(a: { rgba: ArrayLike<number>; width: number; height: number; start: readonly [number, number]; color: string; tolerance: number; gap?: number; maxPoints?: number }): FillOutline {
  const { rgba, width: w, height: h } = a
  const [sx, sy] = a.start
  if (!Number.isInteger(sx) || !Number.isInteger(sy) || sx < 0 || sy < 0 || sx >= w || sy >= h) return { path: [] }
  const s = (sy * w + sx) * 4
  const fc = [1, 3, 5].map((i) => parseInt(a.color.slice(i, i + 2), 16))
  if (rgba[s + 3] === 255 && rgba[s] === fc[0] && rgba[s + 1] === fc[1] && rgba[s + 2] === fc[2]) return { path: [] }
  const n = w * h
  const match = new Uint8Array(n)
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const d = Math.max(Math.abs(rgba[p]! - rgba[s]!), Math.abs(rgba[p + 1]! - rgba[s + 1]!), Math.abs(rgba[p + 2]! - rgba[s + 2]!), Math.abs(rgba[p + 3]! - rgba[s + 3]!))
    match[i] = d <= a.tolerance ? 1 : 0
  }
  const loops = contours(mask(match, w, h, sy * w + sx, a.gap ?? 0), w, h)
  const max = a.maxPoints ?? FILL_MAX_POINTS
  const total = (ls: Loop[]) => ls.reduce((t, l) => t + l.length, 0)
  if (total(loops) <= max) return { path: loops }
  const simplify = (eps: number) => loops.map((l) => simplifyLoop(l, eps)).filter((l) => l.length >= 3)
  for (const eps of EPSILONS) {
    const r = simplify(eps)
    if (r.length > 0 && total(r) <= max) return { path: r, simplified: true }
  }
  const r = simplify(EPSILONS[EPSILONS.length - 1]!)
  while (r.length > 1 && total(r) > max) r.pop()
  return { path: r, simplified: true }
}

function flood(open: Uint8Array, w: number, h: number, from: number): Uint8Array {
  const m = new Uint8Array(w * h)
  if (!open[from]) return m
  const stack = [from]
  m[from] = 1
  const go = (j: number) => {
    if (open[j] && !m[j]) {
      m[j] = 1
      stack.push(j)
    }
  }
  while (stack.length) {
    const i = stack.pop()!
    const x = i % w, y = (i - x) / w
    if (x + 1 < w) go(i + 1)
    if (x > 0) go(i - 1)
    if (y + 1 < h) go(i + w)
    if (y > 0) go(i - w)
  }
  return m
}

function mask(match: Uint8Array, w: number, h: number, start: number, gap: number): Uint8Array {
  if (gap <= 0) return flood(match, w, h, start)
  const r = Math.ceil(gap / 2)
  // core: every pixel within Chebyshev distance r matches (the bitmap edge is no barrier). Separable sliding windows: x, then y.
  const rowOk = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    const base = y * w
    let bad = 0
    for (let x = 0; x < w && x <= r; x++) if (!match[base + x]) bad++
    for (let x = 0; x < w; x++) {
      rowOk[base + x] = bad === 0 ? 1 : 0
      const add = x + r + 1, drop = x - r
      if (add < w && !match[base + add]) bad++
      if (drop >= 0 && !match[base + drop]) bad--
    }
  }
  const core = new Uint8Array(w * h)
  for (let x = 0; x < w; x++) {
    let bad = 0
    for (let y = 0; y < h && y <= r; y++) if (!rowOk[y * w + x]) bad++
    for (let y = 0; y < h; y++) {
      core[y * w + x] = bad === 0 && match[y * w + x] ? 1 : 0
      const add = y + r + 1, drop = y - r
      if (add < h && !rowOk[add * w + x]) bad++
      if (drop >= 0 && !rowOk[drop * w + x]) bad--
    }
  }
  if (!core[start]) return flood(match, w, h, start) // start sits in the gap: no closing
  let m = flood(core, w, h, start)
  for (let k = 0; k < r; k++) {
    const next = Uint8Array.from(m)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x
        if (m[i] || !match[i]) continue
        if ((x > 0 && m[i - 1]) || (x < w - 1 && m[i + 1]) || (y > 0 && m[i - w]) || (y < h - 1 && m[i + w])) next[i] = 1
      }
    }
    m = next
  }
  return m
}

// Directions: 0 right, 1 down, 2 left, 3 up (y down).
const DX = [1, 0, -1, 0]
const DY = [0, 1, 0, -1]

function contours(m: Uint8Array, w: number, h: number): Loop[] {
  const ex: number[] = [], ey: number[] = [], ed: number[] = []
  const from = new Map<number, number[]>() // vertex -> edge indices, creation order
  const add = (x: number, y: number, d: number) => {
    const k = y * (w + 1) + x
    const l = from.get(k)
    if (l) l.push(ex.length)
    else from.set(k, [ex.length])
    ex.push(x)
    ey.push(y)
    ed.push(d)
  }
  const at = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && m[y * w + x] === 1
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!at(x, y)) continue
      if (!at(x, y - 1)) add(x, y, 0)
      if (!at(x + 1, y)) add(x + 1, y, 1)
      if (!at(x, y + 1)) add(x + 1, y + 1, 2)
      if (!at(x - 1, y)) add(x, y + 1, 3)
    }
  }
  const used = new Uint8Array(ex.length)
  const loops: Loop[] = []
  const prio = [1, 0, 3] // right (d+1), straight, left (d+3)
  for (let first = 0; first < ex.length; first++) {
    if (used[first]) continue
    const dirs: number[] = [], pts: number[][] = []
    let e = first
    for (;;) {
      used[e] = 1
      pts.push([ex[e]!, ey[e]!])
      dirs.push(ed[e]!)
      const nx = ex[e]! + DX[ed[e]!]!, ny = ey[e]! + DY[ed[e]!]!
      let best = -1, bestP = 9
      for (const c of from.get(ny * (w + 1) + nx) ?? []) {
        if (used[c] && c !== first) continue
        const p = prio.indexOf((ed[c]! - ed[e]! + 4) % 4)
        if (p < bestP) [bestP, best] = [p, c]
      }
      e = best
      if (e === first) break
    }
    const len = pts.length
    loops.push(pts.filter((_, i) => dirs[(i + len - 1) % len] !== dirs[i]))
  }
  return loops
}

function rdp(pts: Loop, lo: number, hi: number, eps: number, keep: boolean[]): void {
  let best = -1, bi = -1
  const a = pts[lo]!, b = pts[hi]!
  const dx = b[0]! - a[0]!, dy = b[1]! - a[1]!
  const l2 = dx * dx + dy * dy
  for (let i = lo + 1; i < hi; i++) {
    const px = pts[i]![0]! - a[0]!, py = pts[i]![1]! - a[1]!
    const cr = dx * py - dy * px
    const d2 = l2 === 0 ? px * px + py * py : (cr * cr) / l2
    if (d2 > eps * eps && d2 > best) [best, bi] = [d2, i]
  }
  if (bi < 0) return
  keep[bi] = true
  rdp(pts, lo, bi, eps, keep)
  rdp(pts, bi, hi, eps, keep)
}

function simplifyLoop(loop: Loop, eps: number): Loop {
  const n = loop.length
  if (n <= 3) return loop
  let far = 1, fd = -1
  for (let i = 1; i < n; i++) {
    const d = (loop[i]![0]! - loop[0]![0]!) ** 2 + (loop[i]![1]! - loop[0]![1]!) ** 2
    if (d > fd) [fd, far] = [d, i]
  }
  const keep = new Array<boolean>(n).fill(false)
  keep[0] = keep[far] = true
  rdp(loop, 0, far, eps, keep)
  const rot = [...loop.slice(far), loop[0]!]
  const keep2 = new Array<boolean>(rot.length).fill(false)
  keep2[0] = keep2[rot.length - 1] = true
  rdp(rot, 0, rot.length - 1, eps, keep2)
  const out: Loop = []
  for (let i = 0; i < n; i++) if (keep[i] && i !== far) out.push(loop[i]!)
  out.push(loop[far]!)
  for (let i = 1; i < rot.length - 1; i++) if (keep2[i]) out.push(rot[i]!)
  return out
}

/** The outline in page pt: `(ox + px / scale, oy + py / scale)` rounded to 2 decimals (spec/fill.md "Page pt"). */
export const fillPathToPage = (path: Loop[], scale: number, ox = 0, oy = 0): Loop[] => path.map((l) => l.map((p) => [round2(ox + p[0]! / scale), round2(oy + p[1]! / scale)]))

/** spec rule `fill.pick`: the colour of one composite pixel; alpha 0 gives null (the colour stays), else the raw RGB, lower-case. */
export const fillPick = (r: number, g: number, b: number, a: number): string | null => (a === 0 ? null : '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join(''))
