// spec rule `stroke.outline.pen` (stroke-geometry.md): the closed polygon of a
// pen stroke, built from the stored points only when drawing; never stored.
import { round2 } from '../model/number'
import { pressureCurve, type PressureCurve } from '../model/pressureCurve'
import { getPressureCurve } from '../storage/pressureCurve'

export const DEDUPE_DISTANCE = 0.01
// The first BASE_PASSES passes average with SMOOTHING_FACTOR; the others weigh less where the points lie farther apart than FAR_GAP (spec: smoothing),
// so a fast stroke's corners stay.
const SMOOTHING_PASSES = 8
const BASE_PASSES = 2
const SMOOTHING_FACTOR = 0.5
const FAR_GAP = 1.5
const SPACING = 1.0
/** Tangent chord: samples i - 2 .. i + 2, about 2 pt either side. */
const TANGENT_REACH = 2
/** Averaging passes of the outline: a live piece reaches this many points beyond itself. */
export const STROKE_SMOOTHING_PASSES = SMOOTHING_PASSES
const MIN_RATIO = 0.25
const MAX_RATIO = 1.75
const CAP_SEGMENTS = 8
const TAPER_MIN = 0.25

function pressure(usePressure: boolean, p: readonly number[], curve: PressureCurve | null): number {
  if (!usePressure) return 0.5
  const v = p[2]
  if (typeof v !== 'number' || !Number.isFinite(v)) return 0.5
  return curve ? pressureCurve(curve, v) : Math.min(1, Math.max(0, v))
}

/** Where a piece of a live stroke sits on the stroke's arc-length grid (spec/stroke-geometry.md step 4): `base` is the arc length from the stroke's start to the piece's first point (in); `jointCum` returns the arc length from the piece's first point to point `jointAt` of the piece's points (out). A whole stroke needs none. */
export type StrokeGrid = { base: number; jointAt?: number; jointCum: number }

/** Steps 1-4: the resampled `(x, y, q)` of a stroke (one sample for one kept point, none for no points). The pencil texture reads the same samples. */
export function strokeSamples(
  usePressure: boolean,
  points: readonly (readonly number[])[],
  curve: PressureCurve = getPressureCurve(),
  sizeOf?: (p: readonly number[]) => number,
  from?: number,
  to?: number,
  grid?: StrokeGrid,
): { x: number[]; y: number[]; q: number[]; m: number[]; s: number[]; length: number } {
  const useCurve = usePressure && points.some((p) => p[2] !== 0.5) ? curve : null
  // 1. Prepare: dedupe against the last kept point.
  const xs: number[] = []
  const ys: number[] = []
  const qs: number[] = []
  const ms: number[] = []
  const src: number[] = [] // index in `points` of each kept point
  let at = -1
  for (const p of points) {
    at++
    const x = p[0]!
    const y = p[1]!
    if (xs.length > 0 && Math.hypot(x - xs[xs.length - 1]!, y - ys[ys.length - 1]!) < DEDUPE_DISTANCE) continue
    xs.push(x)
    ys.push(y)
    src.push(at)
    qs.push(pressure(usePressure, p, useCurve))
    ms.push(sizeOf ? sizeOf(p) : 1)
  }
  if (xs.length < 2) return { x: xs, y: ys, q: qs, m: ms, s: xs.map(() => 0), length: 0 }

  // 3. Smooth x, y and q; the ends stay.
  const wt: number[] = xs.map(() => SMOOTHING_FACTOR)
  for (let pass = 0; pass < SMOOTHING_PASSES; pass++) {
    if (pass >= BASE_PASSES) {
      for (let i = 1; i < xs.length - 1; i++) {
        const g = (Math.hypot(xs[i]! - xs[i - 1]!, ys[i]! - ys[i - 1]!) + Math.hypot(xs[i + 1]! - xs[i]!, ys[i + 1]! - ys[i]!)) / 2
        wt[i] = g <= FAR_GAP ? SMOOTHING_FACTOR : (SMOOTHING_FACTOR * FAR_GAP) / g
      }
    }
    for (const a of sizeOf ? [xs, ys, qs, ms] : [xs, ys, qs]) {
      const old = a.slice()
      for (let i = 1; i < a.length - 1; i++) {
        a[i] = old[i]! + wt[i]! * ((old[i - 1]! + old[i + 1]!) / 2 - old[i]!)
      }
    }
  }

  // A piece of a live stroke: smoothed with its neighbours, then cut to `from`..`to` (indices in `points`) so its ends match the whole stroke.
  if (from !== undefined || to !== undefined) {
    const a = from === undefined ? 0 : src.findIndex((i) => i >= from)
    let b = to === undefined ? xs.length - 1 : -1
    if (to !== undefined) for (let i = src.length - 1; i >= 0; i--) if (src[i]! <= to) { b = i; break }
    if (a < 0 || b < a) return { x: [], y: [], q: [], m: [], s: [], length: 0 }
    for (const l of [xs, ys, qs, ms, src]) l.splice(b + 1), l.splice(0, a)
    if (xs.length < 2) return { x: xs, y: ys, q: qs, m: ms, s: xs.map(() => 0), length: 0 }
  }

  // 4. Resample on the stroke's arc-length grid (spacing from its start), so a piece of a live stroke gets the samples the whole stroke gets.
  const cum: number[] = [0]
  for (let i = 1; i < xs.length; i++) {
    cum.push(cum[i - 1]! + Math.hypot(xs[i]! - xs[i - 1]!, ys[i]! - ys[i - 1]!))
  }
  const total = cum[cum.length - 1]!
  if (grid && grid.jointAt !== undefined) {
    let k = -1
    for (let i = src.length - 1; i >= 0; i--) if (src[i]! <= grid.jointAt) { k = i; break }
    grid.jointCum = k < 0 ? 0 : cum[k]!
  }
  const base = grid?.base ?? 0
  const sx: number[] = [xs[0]!]
  const sy: number[] = [ys[0]!]
  const sq: number[] = [qs[0]!]
  const sm: number[] = [ms[0]!]
  const ss: number[] = [0]
  let seg = 1
  for (let g = Math.floor(base / SPACING + 1e-9) + 1; ; g++) {
    const target = g * SPACING - base
    if (target >= total - 1e-9) break
    if (target <= 1e-9) continue
    while (seg < cum.length - 1 && cum[seg]! < target) seg++
    const len = cum[seg]! - cum[seg - 1]!
    const t = len <= 0 ? 0 : Math.min(1, Math.max(0, (target - cum[seg - 1]!) / len))
    // On the Catmull-Rom curve through the smoothed points, not the straight chord.
    const ia = Math.max(seg - 2, 0)
    const ib = Math.min(seg + 1, xs.length - 1)
    const cr = (p0: number, p1: number, p2: number, p3: number) =>
      0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t * t * t)
    sx.push(cr(xs[ia]!, xs[seg - 1]!, xs[seg]!, xs[ib]!))
    sy.push(cr(ys[ia]!, ys[seg - 1]!, ys[seg]!, ys[ib]!))
    sq.push(qs[seg - 1]! + (qs[seg]! - qs[seg - 1]!) * t)
    sm.push(ms[seg - 1]! + (ms[seg]! - ms[seg - 1]!) * t)
    ss.push(target)
  }
  // A grid sample a hair before the end would make a tiny last segment.
  if (ss.length > 1 && total - ss[ss.length - 1]! < SPACING / 4) for (const l of [sx, sy, sq, sm, ss]) l.pop()
  sx.push(xs[xs.length - 1]!)
  sy.push(ys[ys.length - 1]!)
  sq.push(qs[qs.length - 1]!)
  sm.push(ms[ms.length - 1]!)
  ss.push(total)
  return { x: sx, y: sy, q: sq, m: sm, s: ss, length: total }
}

/** Mean drawing pressure of `points`: the flat alpha of a pencil polygon fallback. */
export function meanPressure(usePressure: boolean, points: readonly (readonly number[])[], curve: PressureCurve = getPressureCurve()): number {
  if (points.length === 0) return 0.5
  const useCurve = usePressure && points.some((p) => p[2] !== 0.5) ? curve : null
  return points.reduce((a, p) => a + pressure(usePressure, p, useCurve), 0) / points.length
}

/**
 * `minRatio`/`maxRatio`/`taper` are the kind changes of pen-kinds.md (fountain: 0.2, 1.6, taper; pencil: 0.6, 1.3); the defaults are the pen.
 * `points` are `[x, y, pressure, t]`. Returns `[]` for no points. `curve` defaults to the device setting (pen-feel.md).
 * A mouse stores 0.5 for every point: a stroke with no other pressure gets no curve.
 */
export function strokeOutline(
  width: number,
  usePressure: boolean,
  points: readonly (readonly number[])[],
  curve: PressureCurve = getPressureCurve(),
  minRatio = MIN_RATIO,
  maxRatio = MAX_RATIO,
  taper = false,
  flat = false,
  sizeOf?: (p: readonly number[]) => number,
  taperHead = true,
  taperTail = true,
  from?: number,
  to?: number,
  grid?: StrokeGrid,
): number[][] {
  const smp = strokeSamples(usePressure, points, curve, sizeOf, from, to, grid)
  const { x: sx, y: sy, q: sq, m: sm, s: ps, length: total } = smp
  if (sx.length === 0) return []

  const radius = (q: number) => flat ? width / 2 : (width / 2) * (q < 0.5 ? minRatio + (1 - minRatio) * (q / 0.5) : 1 + (maxRatio - 1) * ((q - 0.5) / 0.5))

  // 2. One point: a 16-point circle.
  if (sx.length === 1) {
    const r = radius(sq[0]!) * sm[0]!
    if (flat) return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([dx, dy]) => [round2(sx[0]! + dx! * r), round2(sy[0]! + dy! * r)])
    return Array.from({ length: 16 }, (_, k) => [
      round2(sx[0]! + r * Math.cos((2 * Math.PI * k) / 16)),
      round2(sy[0]! + r * Math.sin((2 * Math.PI * k) / 16)),
    ])
  }
  const n = sx.length - 1

  // Fountain taper: the radius narrows toward both ends (pen-kinds.md).
  const g: number[] = new Array(n + 1).fill(1)
  // The head taper counts from the stroke's own start (grid base), so a piece that is not the first still tapers when the stroke is short; the tail taper only on the piece that holds the stroke's end.
  const both = taperHead && taperTail
  const taperLength = both ? Math.min(3 * width, total / 2) : 3 * width
  if (taper && taperLength >= 1e-9) {
    const base = grid?.base ?? 0
    for (let i = 0; i <= n; i++) {
      const s = ps[i]!
      const d = taperTail ? Math.min(base + s, total - s) : base + s
      g[i] = TAPER_MIN + (1 - TAPER_MIN) * Math.min(1, d / taperLength)
    }
  }

  // 5. Tangents (never NaN).
  const tx: number[] = new Array(n + 1).fill(1)
  const ty: number[] = new Array(n + 1).fill(0)
  for (let i = 0; i <= n; i++) {
    const a = Math.max(0, i - TANGENT_REACH)
    const b = Math.min(n, i + TANGENT_REACH)
    let dx = sx[b]! - sx[a]!
    let dy = sy[b]! - sy[a]!
    let len = Math.hypot(dx, dy)
    if (len < 1e-9 && i > 0) {
      dx = sx[i]! - sx[i - 1]!
      dy = sy[i]! - sy[i - 1]!
      len = Math.hypot(dx, dy)
    }
    if (len < 1e-9) {
      if (i > 0) {
        tx[i] = tx[i - 1]!
        ty[i] = ty[i - 1]!
      }
    } else {
      tx[i] = dx / len
      ty[i] = dy / len
    }
  }

  // 6-8. Sides, caps, polygon. Normal N = (-Ty, Tx).
  const left: number[][] = []
  const right: number[][] = []
  for (let i = 0; i <= n; i++) {
    const r = radius(sq[i]!) * g[i]! * sm[i]!
    left.push([sx[i]! - r * ty[i]!, sy[i]! + r * tx[i]!])
    right.push([sx[i]! + r * ty[i]!, sy[i]! - r * tx[i]!])
  }
  const rEnd = radius(sq[n]!) * g[n]! * sm[n]!
  const rStart = radius(sq[0]!) * g[0]! * sm[0]!
  const endCap: number[][] = []
  const startCap: number[][] = []
  for (let k = 1; k < (flat ? 0 : CAP_SEGMENTS); k++) {
    const phi = (Math.PI * k) / CAP_SEGMENTS
    const c = Math.cos(phi)
    const s = Math.sin(phi)
    endCap.push([sx[n]! + rEnd * (-ty[n]! * c + tx[n]! * s), sy[n]! + rEnd * (tx[n]! * c + ty[n]! * s)])
    startCap.push([sx[0]! - rStart * (-ty[0]! * c + tx[0]! * s), sy[0]! - rStart * (tx[0]! * c + ty[0]! * s)])
  }
  return [...left, ...endCap, ...right.reverse(), ...startCap].map((p) => [round2(p[0]!), round2(p[1]!)])
}

/** The outline of a stroke by its `tool`. */
export const strokeOutlineFor = (
  tool: string | undefined,
  width: number,
  usePressure: boolean,
  points: readonly (readonly number[])[],
  curve?: PressureCurve,
  sizeOf?: (p: readonly number[]) => number,
  taperHead = true,
  taperTail = true,
  from?: number,
  to?: number,
  grid?: StrokeGrid,
): number[][] =>
  tool === 'fountain'
    ? strokeOutline(width, usePressure, points, curve, 0.2, 1.6, true, false, sizeOf, taperHead, taperTail, from, to, grid)
    : tool === 'pencil'
      ? strokeOutline(width, usePressure, points, curve, 0.6, 1.3, false, false, sizeOf, true, true, from, to, grid)
      : tool === 'tape' || tool === 'marker'
        ? strokeOutline(width, usePressure, points, curve, 0.5, 1, false, true, undefined, true, true, from, to, grid)
        : strokeOutline(width, usePressure, points, curve, MIN_RATIO, MAX_RATIO, false, false, sizeOf, true, true, from, to, grid)

/**
 * The polygon as a path (fill non-zero). A pen outline is the union of capsules: one between every two neighbouring samples (centre and radius read back
 * from the left and right point of the sample), each the convex hull of the two discs. Nothing folds at a sharp turn, and a piece of a live stroke joins the
 * next without a cap or a notch (spec/stroke-geometry.md, "Drawing"). `flat` (tape, marker) is a chain of quads; a short polygon and a 16-point circle are
 * drawn as before.
 */
export function outlinePath(polygon: readonly (readonly number[])[], flat = false): Path2D {
  const path = new Path2D()
  const n = polygon.length
  const cap = flat ? 0 : 7
  const sides = Math.floor((n - 2 * cap) / 2)
  if (n >= 8 && sides >= 2 && !(n === 16 && !flat)) {
    const lo = (i: number) => polygon[i]!
    const ro = (i: number) => polygon[2 * sides + cap - 1 - i]!
    if (flat) {
      for (let j = 0; j + 1 < sides; j++) {
        const q = [lo(j), lo(j + 1), ro(j + 1), ro(j)]
        let area = 0
        for (let k = 0; k < 4; k++) area += q[k]![0]! * q[(k + 1) % 4]![1]! - q[(k + 1) % 4]![0]! * q[k]![1]!
        const ring = area > 0 ? q.slice().reverse() : q
        ring.forEach((p, i) => (i === 0 ? path.moveTo(p[0]!, p[1]!) : path.lineTo(p[0]!, p[1]!)))
        path.closePath()
      }
      return path
    }
    const c = (i: number): [number, number] => [(lo(i)[0]! + ro(i)[0]!) / 2, (lo(i)[1]! + ro(i)[1]!) / 2]
    const rad = (i: number) => Math.hypot(lo(i)[0]! - ro(i)[0]!, lo(i)[1]! - ro(i)[1]!) / 2
    for (let i = 0; i + 1 < sides; i++) capsule(path, c(i), rad(i), c(i + 1), rad(i + 1))
    return path
  }
  if (n < 8) {
    polygon.forEach((p, i) => (i === 0 ? path.moveTo(p[0]!, p[1]!) : path.lineTo(p[0]!, p[1]!)))
    if (n > 0) path.closePath()
    return path
  }
  const mid = (i: number, j: number): [number, number] => [(polygon[i]![0]! + polygon[j]![0]!) / 2, (polygon[i]![1]! + polygon[j]![1]!) / 2]
  const [x0, y0] = mid(n - 1, 0)
  path.moveTo(x0, y0)
  for (let i = 0; i < n; i++) {
    const [mx, my] = mid(i, (i + 1) % n)
    path.quadraticCurveTo(polygon[i]![0]!, polygon[i]![1]!, mx, my)
  }
  path.closePath()
  return path
}

/** Arc segments per half circle: a thin pen needs few, a thick one more. */
const arcSteps = (r: number) => (r < 1 ? 3 : r < 3 ? 5 : 8)

/** The convex hull of the discs (a, ra) and (b, rb) added to `path`, wound the same way whatever the direction, so non-zero fills their union. */
function capsule(path: Path2D, a: readonly [number, number], ra: number, b: readonly [number, number], rb: number): void {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const len = Math.hypot(dx, dy)
  const ring = (pts: [number, number][]) => {
    pts.forEach((p, i) => (i === 0 ? path.moveTo(p[0], p[1]) : path.lineTo(p[0], p[1])))
    path.closePath()
  }
  // One disc holds the other (or they coincide): the bigger disc is the hull.
  if (len < 1e-9 || Math.abs(ra - rb) >= len * 0.999) {
    const big = ra >= rb
    const ctr = big ? a : b
    const r = big ? ra : rb
    const k = arcSteps(r) * 2
    ring(Array.from({ length: k }, (_, i) => [ctr[0] + r * Math.cos((2 * Math.PI * i) / k), ctr[1] + r * Math.sin((2 * Math.PI * i) / k)] as [number, number]))
    return
  }
  const theta = Math.atan2(dy, dx)
  const beta = Math.acos(Math.min(1, Math.max(-1, (ra - rb) / len)))
  const pts: [number, number][] = []
  // The far side of disc A, from the tangent point on one side to the other.
  let from = theta + beta
  let span = 2 * Math.PI - 2 * beta
  let k = Math.max(2, Math.ceil((span / Math.PI) * arcSteps(ra)))
  for (let i = 0; i <= k; i++) {
    const t = from + (span * i) / k
    pts.push([a[0] + ra * Math.cos(t), a[1] + ra * Math.sin(t)])
  }
  // The near side of disc B, back to the start.
  from = theta - beta
  span = 2 * beta
  k = Math.max(2, Math.ceil((span / Math.PI) * arcSteps(rb)))
  for (let i = 0; i <= k; i++) {
    const t = from + (span * i) / k
    pts.push([b[0] + rb * Math.cos(t), b[1] + rb * Math.sin(t)])
  }
  ring(pts)
}
