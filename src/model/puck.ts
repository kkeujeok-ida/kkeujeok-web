// Drawing puck rules of spec/toolbar-draw.md: puck.arc, puck.hit, puck.value (same results as test/tools/puck.js).
export const PUCK_ITEMS = ['brush', 'eraser', 'fill', 'eyedropper', 'shape', 'lasso', 'color', 'size', 'opacity', 'undo', 'redo'] as const
export type PuckItemId = (typeof PUCK_ITEMS)[number]

const R1 = 136, R2 = 192, PITCH1 = 22.5, PITCH2 = 16, SAFE = 32, MAX_FULL = 16
const CANCEL_R = 40, BAND = 164, OUTER = 232, HIT_CAP = 30, EDIT_PX = 240
export const ITEM_SIZE = 48
const rad = (d: number) => (d * Math.PI) / 180
const norm = (a: number) => ((a % 360) + 360) % 360
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))

type Run = { start: number; end: number; full?: boolean }
export type Ring = { radius: number; start: number; end: number; angles: number[] }
export type ArcResult = { mode: 'full' | 'arc'; rings: Ring[] } | { mode: 'noRoom'; rings?: undefined }

const free = (W: number, H: number, cx: number, cy: number, r: number, th: number) => {
  const x = cx + r * Math.sin(rad(th)), y = cy - r * Math.cos(rad(th))
  return x >= SAFE - 1e-9 && x <= W - SAFE + 1e-9 && y >= SAFE - 1e-9 && y <= H - SAFE + 1e-9
}

function bestArc(W: number, H: number, cx: number, cy: number, r: number): Run | null {
  const f = Array.from({ length: 360 }, (_, t) => free(W, H, cx, cy, r, t))
  if (f.every(Boolean)) return { full: true, start: 0, end: 360 }
  if (!f.some(Boolean)) return null
  const runs: Run[] = []
  const t0 = f.findIndex((v, i) => v && !f[(i + 359) % 360])
  for (let k = 0; k < 360; ) {
    const t = (t0 + k) % 360
    if (!f[t]) { k++; continue }
    let len = 0
    while (f[(t0 + k + len) % 360] && k + len < 360) len++
    runs.push({ start: t, end: t + len - 1 })
    k += len
  }
  const toward = W / 2 === cx && H / 2 === cy ? 0 : norm((Math.atan2(W / 2 - cx, -(H / 2 - cy)) * 180) / Math.PI)
  const dist = (r0: Run) => { const d = Math.abs(norm((r0.start + r0.end) / 2) - toward); return Math.min(d, 360 - d) }
  runs.sort((a, b) => (b.end - b.start) - (a.end - a.start) || dist(a) - dist(b) || a.start - b.start)
  return runs[0]!
}

const cap = (span: number, pitch: number) => Math.floor(span / pitch) + 1
const spread = (arc: Run, m: number, rev: boolean) => {
  const a = Array.from({ length: m }, (_, j) => norm(m === 1 ? (arc.start + arc.end) / 2 : arc.start + (j * (arc.end - arc.start)) / (m - 1)))
  return rev ? a.reverse() : a
}

/** puck.arc: where the `count` items go around a puck at (cx, cy) in a width x height viewport. */
export function puckArc({ width: W, height: H, cx, cy, count: n, leftHanded }: { width: number; height: number; cx: number; cy: number; count: number; leftHanded: boolean }): ArcResult {
  const rev = !!leftHanded
  const a1 = bestArc(W, H, cx, cy, R1)
  if (a1?.full && n <= MAX_FULL) {
    return { mode: 'full', rings: [{ radius: R1, start: 0, end: 360, angles: Array.from({ length: n }, (_, i) => norm(((rev ? -1 : 1) * (i * 360)) / n)) }] }
  }
  const a2 = bestArc(W, H, cx, cy, R2)
  if (!a1 || !a2) return { mode: 'noRoom' }
  const s1 = a1.full ? { start: a1.start, end: a1.end - 1 } : a1
  const s2 = a2.full ? { start: 0, end: 359 } : a2
  const c1 = cap(s1.end - s1.start, PITCH1), c2 = cap(s2.end - s2.start, PITCH2)
  let k1 = Math.min(c1, Math.floor(n / 2)), k2 = n - k1
  if (k2 > c2) { k2 = c2; k1 = n - k2 }
  if (k1 > c1) return { mode: 'noRoom' }
  return { mode: 'arc', rings: [
    { radius: R1, start: s1.start, end: s1.end, angles: spread(s1, k1, rev) },
    { radius: R2, start: s2.start, end: s2.end, angles: spread(s2, k2, rev) },
  ] }
}

/** puck.hit: the id of the item under the pointer offset (dx, dy) from the puck centre, or null. */
export function puckHit({ items, dx, dy }: { items: { id: string; ring: number; angle: number }[]; dx: number; dy: number }): { id: string | null } {
  const d = Math.hypot(dx, dy)
  if (d <= CANCEL_R || d > OUTER) return { id: null }
  const ring = d <= BAND ? 1 : 2
  const its = items.filter((i) => i.ring === ring)
  if (!its.length) return { id: null }
  const th = norm((Math.atan2(dx, -dy) * 180) / Math.PI)
  const angs = its.map((i) => norm(i.angle)).sort((a, b) => a - b)
  let gap = 360
  for (let i = 0; i < angs.length; i++) gap = Math.min(gap, i + 1 < angs.length ? angs[i + 1]! - angs[i]! : angs[0]! + 360 - angs[i]!)
  const half = angs.length === 1 ? HIT_CAP : Math.min(HIT_CAP, gap / 2)
  let best: { id: string } | null = null, bd = Infinity
  for (const it of its) {
    const df = Math.abs(norm(it.angle) - th), e = Math.min(df, 360 - df)
    if (e < bd) { bd = e; best = it }
  }
  return { id: best && bd <= half ? best.id : null }
}

const rnd = (x: number) => (x < 0 ? -Math.round(-x) : Math.round(x))

/** puck.value: the value after the pointer moved `dy` (down positive) from where the edit started. */
export function puckValue({ kind, start, dy, lo, hi, step }: { kind: 'size' | 'opacity'; start: number; dy: number; lo: number; hi: number; step: number }): { value: number } {
  let x: number
  if (kind === 'size') {
    const l = Math.log(lo), L = Math.log(hi) - l
    x = Math.exp(l + clamp((Math.log(clamp(start, lo, hi)) - l) / L - dy / EDIT_PX, 0, 1) * L)
  } else {
    x = clamp(clamp(start, 0, 100) - (dy / EDIT_PX) * 100, 0, 100)
  }
  return { value: clamp(rnd(x / step) * step, lo, hi) }
}

/** Stepper / `[` `]` step: size x or / 1.12 (at least one grid step), opacity 5; clamped. */
export function stepValue(kind: 'size' | 'opacity', v: number, dir: 1 | -1, lo: number, hi: number, step: number): number {
  const next = kind === 'opacity' ? v + 5 * dir : dir > 0 ? Math.max(v * 1.12, v + step) : Math.min(v / 1.12, v - step)
  return clamp(Math.round(next / step) * step, lo, hi)
}

/** Size text: below 10 one decimal; 10 and above one decimal with a trailing `.0` dropped. */
export const sizeText = (v: number) => (v < 10 ? v.toFixed(1) : v.toFixed(1).replace(/\.0$/, ''))

export const itemPos = (c: { x: number; y: number }, radius: number, angle: number) => ({ x: c.x + radius * Math.sin(rad(angle)), y: c.y - radius * Math.cos(rad(angle)) })
