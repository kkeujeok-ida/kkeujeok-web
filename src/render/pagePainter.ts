// Paper, background and strokes of one page onto a 2D canvas context (AD-11).
// The context's own transform is the device pixel ratio; the viewport maps
// page points (pt, top-left origin) into CSS pixels of the canvas.
import { isPdfBackground, patternOf } from '../model/pdfRules'
import { effectivePaper, isCustomBackground, isValidStroke, type Page, type Stroke, isValidSticky, type Sticky } from '../model/note'
import { STICKY_BAND, stickyMoreCenter } from '../model/sticky'
import { shapeRings } from '../model/shape'
import { pageBackground } from './pageBackground'
import { outlinePath, strokeOutlineFor, strokeSamples, STROKE_SMOOTHING_PASSES, type StrokeGrid } from './strokeOutline'
import { brushAlpha, brushAlphaFactor, brushCurves, brushResolve, tiltSizeFactor } from '../model/brush'
import { getPressureCurve } from '../storage/pressureCurve'
import { smoothPoints } from '../model/smooth'
import { getSmooth } from '../storage/smooth'
import { highlighterOutline, highlighterPath } from './highlighterOutline'
import { drawableImage, paintImage, type ImageSource } from './imagePainter'
import { dotHex, inkHex, invertLayers, lineHex, paperHex } from '../model/invert'
import { customGround } from './customPaper'
import { isAllDark } from '../storage/theme'
import { drawableText, paintTextBox } from './textPainter'
import { type PencilStampV2, PencilTextures, PencilWalk, pencilDensity, pencilStampsV2 } from './pencilTexture'
import { brushAssets } from './brushAssets'
import { type StampPlan, stampPlan } from './advancedStamps'
import { opacityPressureCurve } from '../model/curve'
import { brushBlend } from '../model/brushAdvanced'
import { LINK_COLOR, linkLayout } from '../model/link'
import { composite, isPlainLayers, layerIdOf, pageLayers } from '../model/layers'
import { meanPressure } from './strokeOutline'

/** page point = (local - offset) / scale. Only 2.12 (zoom/pan) changes it. */
export type PageViewport = { scale: number; offsetX: number; offsetY: number }

const finitePositive = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0

/** The whole page fitted and centered in a `width` x `height` area. */
export function fitViewport(width: number, height: number, pageW: number, pageH: number): PageViewport {
  if (!finitePositive(width) || !finitePositive(height) || !finitePositive(pageW) || !finitePositive(pageH)) {
    return { scale: 1, offsetX: 0, offsetY: 0 }
  }
  const scale = Math.min(width / pageW, height / pageH)
  return { scale, offsetX: (width - pageW * scale) / 2, offsetY: (height - pageH * scale) / 2 }
}

export const ZOOM_MIN = 0.5
export const ZOOM_MAX = 8

/** `gap` above, below (and the toolbar side) of the visible area; there is no side margin, so a width fit is the full view width; `extraBottom` more room under a page that is scrolled to its end. */
/** `extraTop`: room above the first page that can be scrolled into (the [페이지 추가] button sits there). */
export type ViewInsets = { gap: number; extraBottom: number; extraTop?: number }
/** A scrollbar thumb as fractions (0..1) of its track. */
export type Thumb = { start: number; size: number }

export const clampScale = (s: number, min = ZOOM_MIN) => Math.min(ZOOM_MAX, Math.max(min, s))
/** Spec zoom.snap: a scale within 10% of the width-fit scale shows as that scale. */
export function snapScale(scale: number, fitScale: number, min = ZOOM_MIN): number {
  const f = clampScale(fitScale, min)
  const s = clampScale(scale, min)
  return f * 0.9 <= s && s <= f * 1.1 ? f : s
}
/** A page this close to the view width (float error of a width fit) counts as fitting. */
const FIT_EPS = 0.01
const IDENTITY: PageViewport = { scale: 1, offsetX: 0, offsetY: 0 }

/** The padded area (left, top, width, height without extraBottom), or null when nothing fits. */
function area(w: number, h: number, pageW: number, pageH: number, ins: ViewInsets) {
  const gap = Number.isFinite(ins.gap) && ins.gap > 0 ? ins.gap : 0
  const extra = Number.isFinite(ins.extraBottom) && ins.extraBottom > 0 ? ins.extraBottom : 0
  if (![w, h, pageW, pageH].every(finitePositive)) return null
  const aw = w
  const ah = h - gap * 2 - extra
  if (aw <= 0 || ah <= 0) return null
  const top = Number.isFinite(ins.extraTop) && (ins.extraTop ?? 0) > 0 ? (ins.extraTop as number) : 0
  return { gap, extra, top, aw, ah }
}

/** Page point under the local position (x, y). */
export function toPage(vp: PageViewport, x: number, y: number): [number, number] {
  return [(x - vp.offsetX) / vp.scale, (y - vp.offsetY) / vp.scale]
}

/**
 * `vp` moved into range: an axis where the page fits is centered in the padded
 * area; on a larger one the page may not leave a gap at either edge. The area
 * excludes `extraBottom`, so the end of the page can rise above the toolbar.
 */
export function clampViewport(vp: PageViewport, w: number, h: number, pageW: number, pageH: number, ins: ViewInsets): PageViewport {
  const a = area(w, h, pageW, pageH, ins)
  if (!a || !finitePositive(vp.scale)) return vp
  const axis = (o: number, len: number, avail: number, gap: number, top = 0) => {
    if (len <= avail + FIT_EPS) return gap + (avail - len) / 2
    return Math.min(gap + top, Math.max(gap + avail - len, Number.isFinite(o) ? o : gap))
  }
  return {
    scale: vp.scale,
    offsetX: axis(vp.offsetX, pageW * vp.scale, a.aw, 0),
    offsetY: axis(vp.offsetY, pageH * vp.scale, a.ah, a.gap, a.top),
  }
}

/** The page as wide as the padded area (scale kept in the zoom range), top aligned. */
export function fitWidthViewport(w: number, h: number, pageW: number, pageH: number, ins: ViewInsets): PageViewport {
  const a = area(w, h, pageW, pageH, ins)
  if (!a) return IDENTITY
  const scale = clampScale(a.aw / pageW)
  return clampViewport({ scale, offsetX: 0, offsetY: a.gap }, w, h, pageW, pageH, ins)
}

/** The whole page inside the padded area, centered. */
export function fitPageViewport(w: number, h: number, pageW: number, pageH: number, ins: ViewInsets, min = ZOOM_MIN): PageViewport {
  const a = area(w, h, pageW, pageH, ins)
  if (!a) return IDENTITY
  const scale = clampScale(Math.min(a.aw / pageW, a.ah / pageH), min)
  return clampViewport({ scale, offsetX: 0, offsetY: 0 }, w, h, pageW, pageH, ins)
}

/** `scale` (in range) with the page point under (fx, fy) staying under it. Not clamped to the page. */
export function zoomAbout(vp: PageViewport, fx: number, fy: number, scale: number, min = ZOOM_MIN): PageViewport {
  const s = clampScale(scale, min)
  const [px, py] = toPage(vp, fx, fy)
  return { scale: s, offsetX: fx - px * s, offsetY: fy - py * s }
}

/** Scrollbar thumbs of `vp`; an axis whose page is not larger than the area has none. */
export function scrollMetrics(vp: PageViewport, w: number, h: number, pageW: number, pageH: number, ins: ViewInsets) {
  const a = area(w, h, pageW, pageH, ins)
  const none = { x: null as Thumb | null, y: null as Thumb | null }
  if (!a) return none
  const thumb = (o: number, len: number, avail: number, extra: number, gap: number, top = 0): Thumb | null => {
    if (len <= avail + FIT_EPS) return null
    const total = len + extra + top
    const view = avail + extra
    return { start: Math.min(1, Math.max(0, (gap + top - o) / total)), size: Math.min(1, view / total) }
  }
  return {
    x: thumb(vp.offsetX, pageW * vp.scale, a.aw, 0, 0),
    y: thumb(vp.offsetY, pageH * vp.scale, a.ah, a.extra, a.gap, a.top),
  }
}

/** What an edit could change in a finished stroke's outline. */
function cacheKey(s: Stroke): string {
  const pts = s.points
  const first = pts[0]
  const last = pts[pts.length - 1]
  // A cheap digest of every point, so an edit in the middle invalidates too.
  let h = 0
  for (const p of pts) h = (Math.imul(h, 31) + Math.round(p[0]! * 100) + Math.imul(Math.round(p[1]! * 100), 7) + Math.round(p[2]! * 100)) | 0
  return [s.id, s.tool, pts.length, s.width, s.usePressure ? 1 : 0, JSON.stringify(getPressureCurve()), JSON.stringify(s.brush ?? null), getSmooth(), brushAssets.version(), first?.[0], first?.[1], last?.[0], last?.[1], h].join('|')
}

const strokePath = (s: Pick<Stroke, 'tool' | 'width' | 'usePressure' | 'points'> & { brush?: unknown; shape?: unknown }): Path2D => {
  const rings = shapeRings(s) // a shape is a closed outline of one width: no pressure, taper or smoothing
  if (rings) {
    const path = new Path2D()
    for (const ring of rings) {
      ring.forEach((p, i) => (i === 0 ? path.moveTo(p[0]!, p[1]!) : path.lineTo(p[0]!, p[1]!)))
      path.closePath()
    }
    return path
  }
  return polygonsPath(s.tool, piecePolygons(s, s.points))
}

type Polys = number[][][]
const polygonsPath = (tool: unknown, polys: Polys): Path2D => (tool === 'highlighter' ? highlighterPath(polys) : outlinePath(polys[0] ?? [], tool === 'tape' || tool === 'marker'))

/**
 * The polygons of `points` of stroke `s` (all its points, or a piece of a live stroke). `head`/`tail`: the piece starts/ends at the stroke's own
 * start/end (only the fountain taper cares). `cutFrom`/`cutTo` are indices in `points`. Smoothing is screen only: export and print call the outlines directly.
 */
function piecePolygons(s: Pick<Stroke, 'tool' | 'width' | 'usePressure'> & { brush?: unknown }, points: readonly (readonly number[])[], head = true, tail = true, cutFrom?: number, cutTo?: number, grid?: StrokeGrid): Polys {
  const level = getSmooth()
  const pts = smoothPoints(points, level)
  const dense = level > 0 && points.length >= 3 ? 2 : 1 // smoothing doubles the indices
  const from = cutFrom === undefined ? undefined : cutFrom * dense
  const to = cutTo === undefined ? undefined : cutTo * dense
  // The grid's joint index is in `points`; the outline counts smoothed points.
  const g: StrokeGrid | undefined = grid && { base: grid.base, jointAt: grid.jointAt === undefined ? undefined : grid.jointAt * dense, jointCum: 0 }
  if (s.tool === 'highlighter') return highlighterOutline(s.width, pts.slice(from ?? 0, to === undefined ? undefined : to + 1))
  if (s.brush === undefined) {
    const out = strokeOutlineFor(s.tool, s.width, s.usePressure, pts, undefined, undefined, head, tail, from, to, g)
    if (grid && g) grid.jointCum = g.jointCum
    return [out]
  }
  const b = brushResolve(s.tool, s.brush)
  const tc = brushCurves(s.brush).sizeTiltCurve // the new field, or the old tiltTarget/tiltCurve (brush.legacyTilt)
  const size = tc ? (p: readonly number[]) => tiltSizeFactor(p, tc as number[]) : undefined
  const out = strokeOutlineFor(s.tool, s.width, s.usePressure, pts, b.pressureCurve ?? undefined, size, head, tail, from, to, g)
  if (grid && g) grid.jointCum = g.jointCum
  return [out]
}

/** True when stroke `s` is drawn with an alpha per point: a pen or fountain stroke (no stamps, no shape) with an opacity pressure or tilt curve (spec/brush.md "Drawing per-point alpha"). */
export function perPointAlpha(s: { tool?: unknown; brush?: unknown; shape?: unknown }): boolean {
  if (s.tool !== 'pen' && s.tool !== 'fountain') return false
  if (s.brush === undefined || s.shape || brushDraw({ ...s, points: [] }).grain) return false
  const b = brushCurves(s.brush)
  return b.opacityTiltCurve !== null || (!b.curvesOff.includes('opacityPressure') && opacityPressureCurve(s.brush) !== null)
}

export type AlphaPiece = { poly: number[][]; alpha: number }

/**
 * The pieces of a `perPointAlpha` stroke: one quad per gap between outline samples, each starting half a gap early so neighbours overlap, plus the
 * two round caps. Draw them in order with `fillAlphaPieces`. Arguments as `piecePolygons`.
 */
export function alphaPieces(s: Stroke, points: readonly (readonly number[])[], head = true, tail = true, cutFrom?: number, cutTo?: number, grid?: StrokeGrid): AlphaPiece[] {
  const poly = piecePolygons(s, points, head, tail, cutFrom, cutTo, grid)[0] ?? []
  const level = getSmooth()
  const pts = smoothPoints(points, level)
  const dense = level > 0 && points.length >= 3 ? 2 : 1
  const b = { ...brushResolve(s.tool, s.brush), ...brushCurves(s.brush) }
  const up = s.usePressure
  const oc = b.curvesOff.includes('opacityPressure') ? null : opacityPressureCurve(s.brush)
  const num = (p: readonly number[], i: number) => (p.length > i && typeof p[i] === 'number' ? p[i]! : null)
  const alphaOf = (p: readonly number[]) => brushAlpha({ opacity: b.opacity, opacityPressureCurve: oc, opacityTiltCurve: b.opacityTiltCurve, pressure: num(p, 2), tilt: num(p, 4), usePressure: up })
  // Same samples as the outline; the size channel carries the alpha instead.
  const a = strokeSamples(up, pts, (b.pressureCurve ?? undefined) as never, alphaOf, cutFrom === undefined ? undefined : cutFrom * dense, cutTo === undefined ? undefined : cutTo * dense, grid && { base: grid.base, jointAt: undefined, jointCum: 0 }).m
  if (poly.length === 0 || a.length === 0) return []
  if (a.length === 1) return [{ poly, alpha: a[0]! }]
  // polygon = left(n), end cap(7), right reversed(n), start cap(7)
  const n = a.length
  const l = (i: number) => poly[i]!
  const r = (i: number) => poly[n + 7 + (n - 1 - i)]!
  const mid = (p: number[], q: number[]) => [(p[0]! + q[0]!) / 2, (p[1]! + q[1]!) / 2]
  return [
    { poly: [r(0), ...poly.slice(2 * n + 7), l(0)], alpha: a[0]! },
    ...Array.from({ length: n - 1 }, (_, i) => ({
      poly: [i === 0 ? l(0) : mid(l(i - 1), l(i)), l(i + 1), r(i + 1), i === 0 ? r(0) : mid(r(i - 1), r(i))],
      alpha: (a[i]! + a[i + 1]!) / 2,
    })),
    { poly: [l(n - 1), ...poly.slice(n, n + 7), r(n - 1)], alpha: a[n - 1]! },
  ]
}

const piecePath = (poly: readonly (readonly number[])[]) => {
  const path = new Path2D()
  poly.forEach((q, i) => (i === 0 ? path.moveTo(q[0]!, q[1]!) : path.lineTo(q[0]!, q[1]!)))
  path.closePath()
  return path
}

/**
 * Draws `pieces` in one layer; a later piece replaces what is under it (erase, then draw), so seams and self-crossings are not darker.
 * shortcut: the anti-aliased edge pixels of two neighbouring pieces can make a seam on the outer edge a little darker; upgrade by clipping to a union path.
 */
export function fillAlphaPieces(ctx: CanvasRenderingContext2D, pieces: readonly AlphaPiece[], color: unknown, fade = 1, dark = false): void {
  if (pieces.length === 0) return
  const c = typeof color === 'string' && COLOR.test(color) ? color : '#000000'
  const hex = dark ? inkHex(c.slice(0, 7)) : c.slice(0, 7)
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
  const m = ctx.getTransform()
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const p of pieces) for (const [x, y] of p.poly) {
    const dx = m.a * x! + m.c * y! + m.e, dy = m.b * x! + m.d * y! + m.f
    x0 = Math.min(x0, dx); y0 = Math.min(y0, dy); x1 = Math.max(x1, dx); y1 = Math.max(y1, dy)
  }
  const bx = Math.floor(x0) - 1, by = Math.floor(y0) - 1
  const w = Math.ceil(x1) + 1 - bx, h = Math.ceil(y1) + 1 - by
  let layer: HTMLCanvasElement | null = null
  let g: CanvasRenderingContext2D | null = null
  try {
    if (w > 0 && h > 0 && w * h < 6e7) {
      layer = document.createElement('canvas')
      layer.width = w
      layer.height = h
      g = layer.getContext('2d')
    }
  } catch { g = null }
  if (!layer || !g) {
    // no offscreen canvas: pieces drawn straight over the paper (seams may show)
    for (const p of pieces) fill(ctx, piecePath(p.poly), hex, 'pen', p.alpha * fade)
    return
  }
  g.setTransform(m.a, m.b, m.c, m.d, m.e - bx, m.f - by)
  for (const p of pieces) {
    const path = piecePath(p.poly)
    g.globalCompositeOperation = 'destination-out'
    g.fillStyle = '#000'
    g.fill(path, 'nonzero')
    g.globalCompositeOperation = 'source-over'
    g.fillStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${Math.min(1, Math.max(0, p.alpha * fade))})`
    g.fill(path, 'nonzero')
  }
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.drawImage(layer, bx, by)
  ctx.restore()
}

type Pts = readonly (readonly number[])[]
/** The points after the Prepare step (stroke-geometry.md): one closer than 0.01 pt to the last kept one is dropped. */
export function keptPoints(points: Pts): (readonly number[])[] {
  const out: (readonly number[])[] = []
  for (const p of points) {
    const l = out[out.length - 1]
    if (l && Math.hypot(p[0]! - l[0]!, p[1]! - l[1]!) < 0.01) continue
    out.push(p)
  }
  return out
}

/** Length of the raw polyline from kept point `i` to the tip. */
function tailLength(kept: readonly (readonly number[])[], i: number): number {
  let len = 0
  for (let k = kept.length - 1; k > i; k--) len += Math.hypot(kept[k]![0]! - kept[k - 1]![0]!, kept[k]![1]! - kept[k - 1]![1]!)
  return len
}

/**
 * What is kept of the stroke being drawn (spec rule `stroke.liveFreeze`). Pens: the kept points are cut into pieces of `CHUNK` points sharing
 * their joint; a piece that ends inside the frozen part (all but the last three) is built once and kept. Smoothing and resampling look at the
 * neighbours, so a piece is built from a window around it and cut back to its own points. Stamps: the live list is append-only.
 */
export class LiveCache {
  static readonly CHUNK = 8
  /** Points a piece is built beyond its own: Catmull-Rom 2, one per smoothing pass of the outline, one per two averaging passes of `stroke.smooth`; never under 6. */
  static get MARGIN() {
    return Math.max(6, 2 + STROKE_SMOOTHING_PASSES + Math.ceil(getSmooth() / 2))
  }
  /** The polygons of the closed pieces, in order, and of the open piece built by the last `pathOf`. */
  polygons: Polys = []
  openPolygons: Polys = []
  stamps: PencilStampV2[] = []
  /** Per-point alpha stroke (`perPointAlpha`): the closed pieces (alpha fixed once made) and the open piece of the last `pathOf`. */
  frozenAlpha: AlphaPiece[] = []
  openAlpha: AlphaPiece[] = []
  private key: string | null = null
  private frozen: Path2D | null = null // made on first use: a cache can exist where Path2D does not
  private start = 0
  /** Arc length of the smoothed stroke up to point `start`: the grid anchor of the next piece (spec/stroke-geometry.md step 4). */
  private cum = 0
  private kept = 0
  private first: readonly number[] | null = null
  private joint: readonly number[] | null = null
  private walk = new PencilWalk()
  private stampKept = 0
  private stampLast: readonly number[] | null = null

  private reset() {
    this.frozen = null
    this.polygons = []
    this.openPolygons = []
    this.stamps = []
    this.frozenAlpha = []
    this.openAlpha = []
    this.start = this.kept = this.stampKept = 0
    this.cum = 0
    this.first = this.joint = this.stampLast = null
    this.walk = new PencilWalk()
  }

  private sync(s: Stroke, extra: string) {
    const key = JSON.stringify([s.id, s.tool, s.width, s.usePressure, s.brush ?? null, s.color, extra, getSmooth(), getPressureCurve(), brushAssets.version()])
    if (key !== this.key) {
      this.reset()
      this.key = key
    }
  }

  /** Forgets the stroke (pen up or cancel; the next pen down starts clean). */
  clear() {
    if (this.key === null) return
    this.reset()
    this.key = null
  }

  /** The live pen stroke as its kept `frozen` part and the `open` piece. */
  pathOf(s: Stroke): { frozen: Path2D; open: Path2D } {
    this.sync(s, 'path')
    const kept = keptPoints(s.points)
    const same = (a: readonly number[] | null, p: readonly number[] | undefined) => !!a && !!p && a[0] === p[0] && a[1] === p[1]
    if (kept.length < this.kept || (kept.length && this.first && !same(this.first, kept[0])) || (this.joint && !same(this.joint, kept[this.start]))) {
      this.reset()
      this.key = null
      return this.pathOf(s)
    }
    this.kept = kept.length
    if (kept.length) this.first ??= kept[0]!
    const frozen = Math.max(0, kept.length - 3)
    const { CHUNK } = LiveCache
    const MARGIN = LiveCache.MARGIN
    const pp = perPointAlpha(s)
    // Built from a window around the piece and cut back to its own points: its ends then match what the whole stroke gives at pen up.
    for (;;) {
      const e = this.start + CHUNK - 1
      if (e > frozen - 1 || e + MARGIN > kept.length - 1) break
      // The fountain taper reaches back from the tip: keep that part open.
      if (s.tool === 'fountain' && (tailLength(kept, Math.min(e + 2, kept.length - 1)) < 4 * s.width || (this.start === 0 && tailLength(kept, 0) < 6 * s.width))) break
      const ws = Math.max(0, this.start - MARGIN)
      // The next piece starts at point `e`: its arc length is the new anchor.
      const grid: StrokeGrid = { base: this.cum, jointAt: e - ws, jointCum: 0 }
      if (pp) this.frozenAlpha.push(...alphaPieces(s, kept.slice(ws, e + MARGIN + 1), this.start === 0, false, this.start - ws, e - ws, grid))
      else {
        const polys = piecePolygons(s, kept.slice(ws, e + MARGIN + 1), this.start === 0, false, this.start - ws, e - ws, grid)
        this.polygons.push(...polys)
        ;(this.frozen ??= new Path2D()).addPath(polygonsPath(s.tool, polys))
      }
      this.cum += grid.jointCum
      this.start = e
      this.joint = kept[this.start]!
    }
    const ws = Math.max(0, this.start - MARGIN)
    if (pp) {
      this.openAlpha = alphaPieces(s, kept.slice(ws), this.start === 0, true, this.start - ws, undefined, { base: this.cum, jointCum: 0 })
      return { frozen: this.frozen ?? new Path2D(), open: new Path2D() }
    }
    this.openPolygons = piecePolygons(s, kept.slice(ws), this.start === 0, true, this.start - ws, undefined, { base: this.cum, jointCum: 0 })
    return { frozen: this.frozen ?? new Path2D(), open: polygonsPath(s.tool, this.openPolygons) }
  }

  /** The stamps of the live pencil stroke, with the new ones added. */
  stampsOf(s: Stroke): PencilStampV2[] {
    this.sync(s, 'stamps')
    const kept = keptPoints(s.points)
    const last = this.stampLast
    if (kept.length < this.stampKept || (this.stampKept > 0 && !(last && last[0] === kept[this.stampKept - 1]![0] && last[1] === kept[this.stampKept - 1]![1]))) {
      this.reset()
      this.key = null
      return this.stampsOf(s)
    }
    this.stamps.push(...stampsOf(s, true, this.walk))
    this.stampKept = kept.length
    this.stampLast = kept.length ? kept[kept.length - 1]! : null
    return this.stamps
  }
}

/** The engine of a stroke with the images that are on this device (spec/brush-advanced.md "When the asset is not there"). */
const planOf = (tool: unknown, brush: unknown): StampPlan => {
  const p = stampPlan(tool, brush)
  return p.params.tip || p.texture === 'asset' || p.params.texture.kind === 'asset'
    ? stampPlan(tool, brush, { tip: p.params.tip ? brushAssets.ready(p.params.tip.asset) : true, texture: p.params.texture.asset ? brushAssets.ready(p.params.texture.asset) : true })
    : p
}

/** Layer alpha of a stroke from its brush, whether it is drawn through stamps (grain), and the plan. */
const brushDraw = (s: { tool?: unknown; brush?: unknown; usePressure?: boolean; points: readonly (readonly number[])[] }) => {
  const plan = planOf(s.tool, s.brush)
  return {
    alpha: brushAlphaFactor(s.tool, s.brush, s.points, s.usePressure !== false),
    // the six stamp kinds ignore `texture`: the kind is the look (brush-kinds.md); a custom tip or pencil texture makes stamps
    grain: plan.engine === 'stamps',
    plan,
  }
}

/** Outlines of finished strokes by stroke id, so a repaint rebuilds none. */
export class StrokePathCache {
  private byId = new Map<string, { key: string; path: Path2D }>()
  private stampsById = new Map<string, { key: string; stamps: PencilStampV2[] }>()
  private alphaById = new Map<string, { key: string; pieces: AlphaPiece[] }>()
  /** The stroke being drawn: its frozen part is kept between frames. */
  readonly live = new LiveCache()
  /** The pencil stamp image; set `textures.onReady` to repaint when it is loaded. */
  readonly textures = new PencilTextures()

  pathOf(s: Stroke): Path2D {
    const key = cacheKey(s)
    const hit = this.byId.get(s.id)
    if (hit && hit.key === key) return hit.path
    const path = strokePath(s)
    this.byId.set(s.id, { key, path })
    return path
  }

  /** Stamps of a finished pencil stroke; rebuilt only when the stroke changes. */
  stampsOf(s: Stroke): PencilStampV2[] {
    const key = cacheKey(s)
    const hit = this.stampsById.get(s.id)
    if (hit && hit.key === key) return hit.stamps
    const stamps = stampsOf(s)
    this.stampsById.set(s.id, { key, stamps })
    return stamps
  }

  /** Pieces of a finished per-point alpha stroke; rebuilt only when the stroke changes. */
  alphaOf(s: Stroke): AlphaPiece[] {
    const key = cacheKey(s)
    const hit = this.alphaById.get(s.id)
    if (hit && hit.key === key) return hit.pieces
    const pieces = alphaPieces(s, s.points)
    this.alphaById.set(s.id, { key, pieces })
    return pieces
  }

  /** Forgets strokes that are no longer on the page. */
  keepOnly(ids: ReadonlySet<string>): void {
    for (const id of this.byId.keys()) if (!ids.has(id)) this.byId.delete(id)
    for (const id of this.stampsById.keys()) if (!ids.has(id)) this.stampsById.delete(id)
    for (const id of this.alphaById.keys()) if (!ids.has(id)) this.alphaById.delete(id)
  }

  /** One offscreen canvas per layer (spec/layers.md, AD-22): a layer that did not change is composed from here, not redrawn. */
  private layerCv = new Map<string, { canvas: HTMLCanvasElement; g: CanvasRenderingContext2D; els: unknown[]; key: string }>()
  private scratchCv: HTMLCanvasElement | null = null

  /** The layer's canvas sized like `ctx`'s, with `ctx`'s transform; `fresh` when it must be drawn (changed, or `still` is false). Null: no canvas support. */
  layerSurface(id: string, ctx: CanvasRenderingContext2D, els: unknown[], flags: string, still: boolean): { ctx: CanvasRenderingContext2D; fresh: boolean } | null {
    if (typeof document === 'undefined' || !ctx.canvas?.width) return null
    const t = ctx.getTransform()
    const key = `${[t.a, t.b, t.c, t.d, t.e, t.f, ctx.canvas.width, ctx.canvas.height].join()}|${flags}`
    let e = this.layerCv.get(id)
    if (!e) {
      const canvas = document.createElement('canvas')
      const g = canvas.getContext('2d')
      if (!g) return null
      this.layerCv.set(id, (e = { canvas, g, els: [], key: '' }))
    }
    const same = still && e.key === key && e.els.length === els.length && els.every((x, i) => x === e!.els[i])
    if (!same) {
      e.canvas.width = ctx.canvas.width
      e.canvas.height = ctx.canvas.height
      e.g.setTransform(t)
      e.els = els
      e.key = still ? key : ''
    }
    return { ctx: e.g, fresh: !same }
  }

  /** Frees the canvases of layers that are gone or hidden. */
  keepLayers(ids: ReadonlySet<string>): void {
    for (const [id, e] of this.layerCv) if (!ids.has(id)) (e.canvas.width = 0, this.layerCv.delete(id))
  }

  /** A blank-able canvas the size of `like`'s, for a layer plus the stroke in progress. */
  scratch(like: CanvasRenderingContext2D): CanvasRenderingContext2D | null {
    if (typeof document === 'undefined') return null
    const c = (this.scratchCv ??= document.createElement('canvas'))
    if (c.width !== like.canvas.width || c.height !== like.canvas.height) {
      c.width = like.canvas.width
      c.height = like.canvas.height
    }
    return c.getContext('2d')
  }

  /** Kept for callers; the shared stamp needs no freeing. */
  dispose(): void {
    this.textures.onReady = null
    for (const e of this.layerCv.values()) e.canvas.width = 0
    this.layerCv.clear()
    if (this.scratchCv) this.scratchCv.width = 0
  }
}

/** Eraser preview opacity: the design token `components.eraser.preview-opacity`, read from the element's computed style. */
let previewOpacity: number | null = null
export function eraserPreviewOpacity(el: Element): number {
  if (previewOpacity !== null) return previewOpacity
  const n = parseFloat(getComputedStyle(el).getPropertyValue('--components-eraser-preview-opacity'))
  return (previewOpacity = n >= 0 && n <= 1 ? n : 0.35)
}

const MAX_BACKGROUND_ITEMS = 100000
const COLOR = /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/
const HIGHLIGHTER_ALPHA = 0.4
// A highlighter stroke is one layer (one fill) composited once: 0.4 opacity, multiply (spec stroke-geometry.md).
// All Dark (`dark`): pens use the corrected inverted ink; a highlighter keeps its color with normal alpha (spec invert.md).
/** The default layer alpha of a one-layer band: the marker's 0.8 (brush-kinds.md); `brushDraw` alpha is relative to it. */
const bandAlpha = (tool: unknown) => (tool === 'marker' ? 0.8 : 1)
const fill = (ctx: CanvasRenderingContext2D, path: Path2D, color: unknown, tool?: unknown, alpha = 1, dark = false) => {
  const c = typeof color === 'string' && COLOR.test(color) ? color : '#000000'
  ctx.fillStyle = dark && tool !== 'highlighter' && tool !== 'tape' ? // a tape is a cover color: drawn as stored (invert.md)
     inkHex(c.slice(0, 7)) : c
  if (tool !== 'highlighter') {
    if (alpha === 1) return ctx.fill(path, 'nonzero')
    ctx.save()
    ctx.globalAlpha = alpha
    ctx.fill(path, 'nonzero')
    return ctx.restore()
  }
  ctx.save()
  ctx.globalAlpha = HIGHLIGHTER_ALPHA * alpha
  if (!dark) ctx.globalCompositeOperation = 'multiply'
  ctx.fill(path, 'nonzero')
  ctx.restore()
}

/** Stamps of a stroke (spec stroke.texture.stamps). `live` with a `walk`: only the stamps new since the walk's last call. */
function stampsOf(s: Stroke, live = false, walk?: PencilWalk): PencilStampV2[] {
  const b = { ...brushResolve(s.tool, s.brush), ...brushCurves(s.brush) }
  const up = s.usePressure
  const oc = b.curvesOff.includes('opacityPressure') ? null : opacityPressureCurve(s.brush)
  const num = (p: readonly number[], i: number) => (p.length > i && typeof p[i] === 'number' ? p[i]! : null)
  const plan = planOf(s.tool, s.brush)
  return pencilStampsV2({
    tool: s.tool,
    row: plan.row,
    adv: plan.adv,
    id: s.id,
    width: s.width,
    usePressure: up,
    points: s.points,
    density: b.density,
    opacityFactor: b.opacity,
    live,
    walk,
    curve: !up ? null : b.pressureCurve && !b.curvesOff.includes('pressure') ? b.pressureCurve : getPressureCurve(),
    densityCurve: !up ? null : b.densityPressureCurve,
    // shortcut: with no opacity curve the alpha is the constant brush opacity; upgrade with a per-point cache if curves make live frames slow.
    alphaOf: oc || b.opacityTiltCurve ? (p) => brushAlpha({ opacity: b.opacity, opacityPressureCurve: oc, opacityTiltCurve: b.opacityTiltCurve, pressure: num(p, 2), tilt: num(p, 4), usePressure: up }) : undefined,
  })
}

/** A page-sized scratch layer for a grain stroke. */
let scratch: HTMLCanvasElement | null = null
let blendLayer: HTMLCanvasElement | null = null

/**
 * Draws a stroke with its blend mode (spec/brush-advanced.md `brush.advanced.blend`): the whole stroke goes into its own layer, which is composed
 * onto `ctx` once, over everything already there. `dark`: a dark ground mirrors the mode. Normal (and highlighter, tape) draw straight into `ctx`.
 * shortcut: the layer is as big as the canvas for every blended stroke; upgrade to the stroke's bounds if many blended strokes make frames slow.
 */
function blended(ctx: CanvasRenderingContext2D, s: { tool?: unknown; brush?: unknown }, dark: boolean, draw: (c: CanvasRenderingContext2D) => void) {
  const mode = brushBlend(s.tool, s.brush, dark).canvas
  const cv = ctx.canvas as HTMLCanvasElement
  if (mode === 'source-over' || s.tool === 'highlighter' || s.tool === 'tape' || !cv?.width) return draw(ctx)
  if (!blendLayer) blendLayer = document.createElement('canvas')
  blendLayer.width = cv.width
  blendLayer.height = cv.height
  const g = blendLayer.getContext('2d')
  if (!g) return draw(ctx)
  g.setTransform(ctx.getTransform())
  draw(g)
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalCompositeOperation = mode as GlobalCompositeOperation
  ctx.drawImage(blendLayer, 0, 0)
  ctx.restore()
}

/** A pen, fountain or pencil polygon through a custom texture: alpha times `1 - strength * (1 - G)`, the image tiled from the page's top-left (spec/brush-advanced.md "Grain"). */
function paintGrain(ctx: CanvasRenderingContext2D, s: Stroke, path: Path2D, plan: StampPlan, fade: number, dark: boolean) {
  const tile = brushAssets.grainTile(plan.params.texture.asset!, plan.params.texture.strength)
  const cv = ctx.canvas as HTMLCanvasElement
  if (!tile || !cv?.width) return fill(ctx, path, s.color, s.tool === 'pencil' ? 'pencil' : s.tool, fade * brushDraw(s).alpha, dark)
  if (!scratch) scratch = document.createElement('canvas')
  scratch.width = cv.width
  scratch.height = cv.height
  const g = scratch.getContext('2d')!
  const m = ctx.getTransform()
  g.setTransform(m)
  fill(g, path, s.color, s.tool, fade * brushDraw(s).alpha, dark)
  g.globalCompositeOperation = 'destination-in'
  const pat = g.createPattern(tile, 'repeat')
  if (pat) {
    pat.setTransform(new DOMMatrix().scale(plan.params.texture.scale))
    g.fillStyle = pat
    g.fillRect(-1e5, -1e5, 2e5, 2e5)
  }
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.drawImage(scratch, 0, 0)
  ctx.restore()
}

/** Draws a pencil stroke: stamps along its path (they are the stroke), or the plain alpha polygon without the stamp image. */
function paintPencil(ctx: CanvasRenderingContext2D, s: Stroke, path: () => Path2D, stamps: () => PencilStampV2[], textures: PencilTextures, fade: number, dark: boolean) {
  const bd = brushDraw(s)
  const col = typeof s.color === 'string' && COLOR.test(s.color) ? s.color.slice(0, 7) : '#000000'
  if (bd.plan.engine === 'polygon' && bd.plan.texture === 'asset') return paintGrain(ctx, s, path(), bd.plan, fade, dark)
  const tip = bd.plan.tip
  const asset = tip && tip.source === 'asset' ? brushAssets.tinted(tip.asset, dark ? inkHex(col) : col) : null
  const flip = tip && tip.source === 'asset' ? tip.flip : 'none'
  const img: CanvasImageSource[] | null = asset ? [asset] : bd.grain && !(tip && tip.source === 'asset') ? textures.tipsFor(s.tool, dark ? inkHex(col) : col) : null
  if (!img) return fill(ctx, path(), s.color, 'pencil', fade * bd.alpha * pencilDensity(meanPressure(s.usePressure, s.points)).density, dark)
  const m = ctx.getTransform()
  const f = fade // opacity, pressure and tilt alpha are inside each stamp
  ctx.save()
  for (const t of stamps()) {
    const c = Math.cos((t.angle * Math.PI) / 180), n = Math.sin((t.angle * Math.PI) / 180)
    ctx.setTransform(m.a * c + m.c * n, m.b * c + m.d * n, -m.a * n + m.c * c, -m.b * n + m.d * c, m.a * t.x + m.c * t.y + m.e, m.b * t.x + m.d * t.y + m.f)
    ctx.globalAlpha = Math.min(1, t.alpha * f)
    const im = img[Math.min(t.variant, img.length - 1)]!
    if (asset) {
      // contained in a square of side `size`, mirrored before it is turned (the turn is in the matrix above)
      const [iw, ih] = [asset.width, asset.height]
      const [w, h] = iw >= ih ? [t.size, (t.size * ih) / iw] : [(t.size * iw) / ih, t.size]
      if (flip !== 'none') ctx.scale(flip.includes('h') ? -1 : 1, flip.includes('v') ? -1 : 1)
      ctx.drawImage(im, -w / 2, -h / 2, w, h)
    } else ctx.drawImage(im, -t.size / 2, -t.size / 2, t.size, t.size)
  }
  ctx.restore()
}

/** One stroke drawn alone, as the pen popover preview: the stamps or grain of the pencil family, else the plain polygon. */
export function paintStrokeAlone(ctx: CanvasRenderingContext2D, s: Stroke, textures: PencilTextures) {
  const bd = brushDraw(s)
  blended(ctx, s, false, (c) => {
    if (s.tool === 'pencil' || bd.grain || bd.plan.texture === 'asset') paintPencil(c, s, () => strokePath(s), () => stampsOf(s), textures, 1, false)
    else fill(c, strokePath(s), s.color, s.tool, bd.alpha * bandAlpha(s.tool), false)
  })
}

/** A 2D affine as canvas `transform(a, b, c, d, e, f)` takes it. */
export type Affine = [number, number, number, number, number, number]

const mul = (p: Affine, q: Affine): Affine => [
  p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1],
  p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3],
  p[0] * q[4] + p[2] * q[5] + p[4], p[1] * q[4] + p[3] * q[5] + p[5],
]

/**
 * The canvas matrix of a selection drag, in page coordinates: move by (dx, dy), scale (sx, sy) about `anchor`,
 * then turn by `turn` degrees about `pivot` (the maths of the ops; one or two of them occur at a time).
 * A stroke's width scales with it (the preview is a canvas transform; the committed op keeps the width).
 */
export function selectionMatrix(o: { dx?: number; dy?: number; sx?: number; sy?: number; anchor?: readonly [number, number]; turn?: number; pivot?: readonly [number, number] }): Affine {
  const { dx = 0, dy = 0, sx = 1, sy = 1, anchor = [0, 0], turn = 0, pivot = [0, 0] } = o
  const t = (turn * Math.PI) / 180, c = Math.cos(t), n = Math.sin(t)
  const T = (x: number, y: number): Affine => [1, 0, 0, 1, x, y]
  return mul(mul(mul(mul(mul(T(pivot[0], pivot[1]), [c, n, -n, c, 0, 0]), T(-pivot[0], -pivot[1])), T(anchor[0], anchor[1])), [sx, 0, 0, sy, 0, 0]), mul(T(-anchor[0], -anchor[1]), T(dx, dy)))
}

const drawableFill = (e: unknown): e is { id: string; color: string; path: number[][][] } => {
  const f = e as { type?: unknown; id?: unknown; color?: unknown; path?: unknown } | null
  return f?.type === 'fill' && typeof f.id === 'string' && typeof f.color === 'string' && Array.isArray(f.path)
}

function paintStickyBase(ctx: CanvasRenderingContext2D, s: Sticky) {
  ctx.fillStyle = s.color
  ctx.fillRect(s.x, s.y, s.width, s.height)
  ctx.fillStyle = 'rgba(0,0,0,0.08)'
  ctx.fillRect(s.x, s.y, s.width, STICKY_BAND)
}

function paintStickyEdge(ctx: CanvasRenderingContext2D, s: Sticky) {
  ctx.strokeStyle = 'rgba(0,0,0,0.2)'
  ctx.lineWidth = 1
  ctx.strokeRect(s.x, s.y, s.width, s.height)
}

/** The ⋯ button, the resize mark (bottom right) and the edge. Same sizes and colors as Android. */
function paintStickyControls(ctx: CanvasRenderingContext2D, s: Sticky) {
  const [mx, my] = stickyMoreCenter(s)
  const dot = (x: number, r: number, fill: string) => {
    ctx.fillStyle = fill
    ctx.beginPath()
    ctx.arc(x, my, r, 0, Math.PI * 2)
    ctx.fill()
  }
  for (const dx of [-4, 0, 4]) dot(mx + dx, 1.2, 'rgba(0,0,0,0.55)')
  ctx.strokeStyle = 'rgba(0,0,0,0.35)'
  ctx.lineWidth = 1.5
  ctx.beginPath()
  const right = s.x + s.width, bottom = s.y + s.height
  for (const [x, y, sx, sy] of [[right, bottom, -1, -1]] as const) {
    const cx = x + 3 * sx, cy = y + 3 * sy
    ctx.moveTo(cx + 8 * sx, cy)
    ctx.lineTo(cx, cy)
    ctx.lineTo(cx, cy + 8 * sy)
  }
  ctx.stroke()
  paintStickyEdge(ctx, s)
}

/**
 * Draws `page` (clipped to its bounds) and the optional in-progress stroke
 * `live`. Never throws on bad data: an element that cannot be drawn is skipped.
 */
export function paintPage(
  ctx: CanvasRenderingContext2D,
  page: Page,
  viewport: PageViewport,
  cache: StrokePathCache,
  live?: Stroke | null,
  /** A text box being edited: this draft is drawn in place of the stored element `id` (or on top when it is new). */
  draft?: { id: string; el: Record<string, unknown> } | null,
  /** Where the pictures of image elements come from; none (a thumbnail) draws grey boxes. */
  images?: ImageSource,
  /** Strokes (by id) drawn at `alpha` of their opacity: the ones the eraser would remove. */
  fade?: { ids: ReadonlySet<string>; alpha: number } | null,
  /** Draw in All Dark; default: the current theme. A copy that is saved or exported passes false. */
  allDark: boolean = isAllDark(),
  /** Ids of answer tapes that are open (screen state, pen-kinds.md): drawn as an outline only. */
  openTapes?: ReadonlySet<string>,
  /** A selection being dragged: these elements are drawn through `m` (page coordinates) instead of in place. Display only. */
  selPreview?: { ids: ReadonlySet<string>; m: Affine } | null,
  /** A canvas page (transparent or color ground) draws a white ground whatever the file says; false keeps the file's ground (PNG export). */
  canvasWhite = false,
  /** The sticky that `live` / `draft` are in (their coordinates are then relative to it); none: the page. */
  inSticky?: { live?: string; draft?: string },
  /** false leaves out a sticky's ⋯ button and resize marks (exported files). */
  stickyMarks = true,
  /** false leaves out link underlines (what the fill tool and eyedropper read). */
  linkLines = true,
): void {
  const { width: w, height: h } = page
  const { scale, offsetX, offsetY } = viewport
  if (!finitePositive(w) || !finitePositive(h)) return
  if (!finitePositive(scale) || !Number.isFinite(offsetX) || !Number.isFinite(offsetY)) return
  ctx.save()
  try {
    ctx.translate(offsetX, offsetY)
    ctx.scale(scale, scale)
    ctx.beginPath()
    ctx.rect(0, 0, w, h)
    ctx.clip()

    // A PDF page inverts nothing, so one rule decides for every layer.
    const raw = page.background as unknown
    const isCanvasGround = raw === 'transparent' || (typeof raw === 'object' && raw !== null && (raw as { type?: unknown }).type === 'color')
    const bgv: unknown = canvasWhite && isCanvasGround ? { type: 'color', value: '#ffffff' } : raw
    const canvasBg = bgv === 'transparent' || (typeof bgv === 'object' && bgv !== null && (bgv as { type?: unknown }).type === 'color')
    const custom = isCustomBackground(page.background) // no pattern: the image is over the paper
    const found = custom && images && images.state((page.background as { asset: string }).asset) === 'ready' ? images.bitmap((page.background as { asset: string }).asset) : null
    const customImg = found && found !== 'broken' ? found : null
    // Null for an opaque or missing paper, which is drawn as before.
    const ground = customImg ? customGround(customImg) : null
    const shownPage = ground ? { ...page, transparent: true } : page
    let dark = !canvasBg && allDark && invertLayers({ page: shownPage, layer: 'paper' }).invert
    const name = patternOf(page.background)
    // A highlighter multiplied onto black paper vanishes: it composites source-over there (spec invert.md).
    let hlOver = !canvasBg && (custom ? !!ground : patternOf(page.background) === page.background) && effectivePaper(page.paper) === 'black'
    // A huge page would make the pattern explode: paper only past this count.
    const count = name === 'dot' ? (w / 28) * (h / 28) : name === 'dot-s' ? (w / 14) * (h / 14) : name === 'grid' ? (w + h) / 28 : name === 'grid-s' ? (w + h) / 14 : h / 28
    const bg = custom || count > MAX_BACKGROUND_ITEMS ? pageBackground('plain', w, h, custom && !ground ? 'white' : page.paper) : pageBackground(name, w, h, page.paper)
    if (bgv !== 'transparent') {
      ctx.fillStyle = dark ? paperHex() : canvasBg ? ((bgv as { value: string }).value) : bg.paper
      ctx.fillRect(0, 0, w, h)
    }
    if (bg.lines.length > 0) {
      ctx.strokeStyle = dark ? lineHex() : bg.lineColor
      ctx.lineWidth = bg.lineWidth
      ctx.beginPath()
      for (const [x1, y1, x2, y2] of bg.lines) {
        ctx.moveTo(x1!, y1!)
        ctx.lineTo(x2!, y2!)
      }
      ctx.stroke()
    }
    if (bg.dots.length > 0) {
      ctx.fillStyle = dark ? dotHex() : bg.dotColor
      ctx.beginPath()
      for (const [x, y] of bg.dots) {
        ctx.moveTo(x! + bg.dotRadius, y!)
        ctx.arc(x!, y!, bg.dotRadius, 0, Math.PI * 2)
      }
      ctx.fill()
    }

    if (customImg) {
      // Cover fit, centered, overflow clipped by the page clip; a transparent one is inverted on a dark ground (spec custom.md).
      const iw = (customImg as { width: number }).width, ih = (customImg as { height: number }).height
      const k = Math.max(w / iw, h / ih)
      ctx.drawImage(ground && (dark || hlOver) ? ground.inverted() : customImg, (iw - w / k) / 2, (ih - h / k) / 2, w / k, h / k, 0, 0, w, h)
    }
    if (images?.pdf && isPdfBackground(page.background)) {
      // The part of the page on screen, for the sharp tile of a zoomed view.
      const dpr = ctx.getTransform().a / scale || 1 // the transform already holds the page scale
      const x0 = -offsetX / scale, y0 = -offsetY / scale
      const vis = { x0: Math.max(0, x0), y0: Math.max(0, y0), x1: Math.min(w, x0 + ctx.canvas.width / dpr / scale), y1: Math.min(h, y0 + ctx.canvas.height / dpr / scale) }
      images.pdf.paint(ctx, page, vis, scale * dpr)
    }

    const ids = new Set<string>()
    const elements: unknown = page.elements
    // Partial erase: pieces `<id>~<j>` of a faded stroke; its faded copy is clipped to skip them so nothing composites twice.
    const pieces = new Map<string, unknown[]>()
    if (fade && Array.isArray(elements)) {
      for (const e of [...elements, ...elements.filter(isValidSticky).flatMap((s) => s.elements)]) {
        const id = (e as { id?: unknown } | null)?.id
        const i = typeof id === 'string' ? id.lastIndexOf('~') : -1
        if (i > 0 && fade.ids.has((id as string).slice(0, i))) {
          const k = (id as string).slice(0, i)
          pieces.set(k, [...(pieces.get(k) ?? []), e])
        }
      }
    }
    let ink = dark ? inkHex : undefined
    let drafted = false
    let boxDraft = inSticky?.draft ? null : draft // the draft of what `drawEls` is drawing now
    // The elements of `list` drawn onto `ctx` (the page's, or a layer's offscreen canvas).
    const drawEls = (ctx: CanvasRenderingContext2D, list: unknown[]) => {
    for (const e of list) {
      const moved = !!selPreview && selPreview.ids.has((e as { id?: string } | null)?.id as string)
      if (moved) {
        ctx.save()
        ctx.transform(...selPreview!.m)
      }
      try {
        if (boxDraft && (e as { id?: unknown } | null)?.id === boxDraft.id) {
          drafted = true
          paintTextBox(ctx, boxDraft.el, ink)
        } else if (drawableText(e)) paintTextBox(ctx, e, ink)
        else if (drawableFill(e)) {
          // Opaque, even-odd, no outline; its color is ink in All Dark (spec/fill.md).
          const p = new Path2D()
          for (const l of e.path) {
            if (!Array.isArray(l) || l.length < 3) continue
            l.forEach((q: number[], i: number) => (i === 0 ? p.moveTo(q[0]!, q[1]!) : p.lineTo(q[0]!, q[1]!)))
            p.closePath()
          }
          ctx.save()
          ctx.globalAlpha = fade?.ids.has(e.id) ? fade.alpha : 1
          ctx.fillStyle = ink ? ink(e.color) : e.color
          ctx.fill(p, 'evenodd')
          ctx.restore()
        }
        else if (drawableImage(e)) paintImage(ctx, e, images, allDark ? invertLayers({ page: shownPage, element: e as { type: string } }).underlay : undefined)
        if (!isValidStroke(e)) continue
        ids.add(e.id)
        const pcs = pieces.get(e.id)
        if (pcs) {
          ctx.save()
          const hole = new Path2D()
          hole.rect(-1e5, -1e5, 2e5, 2e5)
          // shortcut: even-odd clip, a self-overlapping piece leaks a sliver of the faded copy.
          for (const p of pcs) if (isValidStroke(p)) hole.addPath(cache.pathOf(p))
          ctx.clip(hole, 'evenodd')
        }
        const fa = fade?.ids.has(e.id) ? fade.alpha : 1
        if (e.tool === 'tape' && openTapes?.has(e.id)) {
          ctx.save()
          ctx.globalAlpha = 0.6 * fa
          ctx.lineWidth = 1.5 / scale
          ctx.strokeStyle = COLOR.test(e.color) ? e.color : '#000000'
          ctx.stroke(cache.pathOf(e))
          ctx.restore()
        } else {
          const bd = brushDraw(e)
          blended(ctx, e, dark || hlOver, (c) => {
            if (e.tool === 'pencil' || bd.grain || bd.plan.texture === 'asset') paintPencil(c, e, () => cache.pathOf(e), () => cache.stampsOf(e), cache.textures, fa, dark)
            else if (perPointAlpha(e)) fillAlphaPieces(c, cache.alphaOf(e), e.color, fa, dark)
            else fill(c, cache.pathOf(e), e.color, e.tool, fa * bd.alpha * bandAlpha(e.tool), dark || (e.tool === 'highlighter' && hlOver))
          })
        }
        if (pcs) ctx.restore()
      } catch {
        // one bad element must not hide the rest
      } finally {
        // `continue` above (images, text, fills) must not leak the drag transform
        if (moved) ctx.restore()
      }
    }
    }
    // The stroke in progress, onto `ctx`.
    const drawLive = (ctx: CanvasRenderingContext2D) => {
    if (live && isValidStroke(live)) {
      try {
        const bd = brushDraw(live)
        const cached = !(live as { shape?: unknown }).shape // a shape has no pen points to freeze: built each frame
        blended(ctx, live, dark || hlOver, (c) => {
          if (live.tool === 'pencil' || bd.grain || bd.plan.texture === 'asset') paintPencil(c, live, () => strokePath(live), () => (cached ? cache.live.stampsOf(live) : stampsOf(live)), cache.textures, 1, dark)
          else if (cached && perPointAlpha(live)) {
            cache.live.pathOf(live)
            fillAlphaPieces(c, [...cache.live.frozenAlpha, ...cache.live.openAlpha], live.color, 1, dark)
          } else if (!cached) fill(c, strokePath(live), live.color, live.tool, bd.alpha * bandAlpha(live.tool), dark || (live.tool === 'highlighter' && hlOver))
          else {
            const lp = cache.live.pathOf(live)
            if ((live.tool as string) !== 'highlighter' && live.tool !== 'marker' && bd.alpha === 1) {
              fill(c, lp.frozen, live.color, live.tool, 1, dark || (live.tool === 'highlighter' && hlOver))
              fill(c, lp.open, live.color, live.tool, 1, dark || (live.tool === 'highlighter' && hlOver))
            } else {
              // one layer, so the overlap of the pieces is not drawn twice
              const all = new Path2D(lp.frozen)
              all.addPath(lp.open)
              fill(c, all, live.color, live.tool, bd.alpha * bandAlpha(live.tool), dark || (live.tool === 'highlighter' && hlOver))
            }
          }
        })
      } catch {
        // the stroke in progress is skipped for this frame
      }
    }
    }
    const ls = pageLayers(page)
    const grouped = Array.isArray(elements) && !isPlainLayers(page)
    // Drawn into one layer per group, composed once (spec/layers.md `layers.composite`); path caches are kept for hidden layers too.
    const drawLayers = () => {
      const { groups } = composite(page as { layers?: unknown; elements: unknown[] })
      for (const e of elements as unknown[]) if (isValidStroke(e)) ids.add(e.id)
      const lv = !inSticky?.live && live && isValidStroke(live) ? layerIdOf(ls, live) : null
      const cacheable = !fade && !selPreview && !boxDraft
      for (const g of groups) {
        const list = (elements as unknown[]).filter((e) => layerIdOf(ls, e) === g.layerId)
        const hasLive = lv === g.layerId
        const still = cacheable && !list.some((e) => (e as { type?: unknown } | null)?.type === 'image') // a picture may arrive later
        const off = cache.layerSurface(g.layerId, ctx, list, `${dark}${hlOver}${allDark}${cache.textures.images ? 1 : 0}${brushAssets.version()}`, still)
        if (off?.fresh) drawEls(off.ctx, list)
        let src: CanvasRenderingContext2D | null = off?.ctx ?? null
        if (off && hasLive) {
          // the stroke in progress sits on its layer: a copy of the cached layer plus the stroke
          const tmp = cache.scratch(ctx)
          if (tmp) {
            tmp.save()
            tmp.setTransform(1, 0, 0, 1, 0, 0)
            tmp.clearRect(0, 0, tmp.canvas.width, tmp.canvas.height)
            tmp.drawImage(off.ctx.canvas, 0, 0)
            tmp.setTransform(ctx.getTransform())
            drawLive(tmp)
            tmp.restore()
            src = tmp
          }
        }
        if (!src) {
          // no offscreen canvas: drawn straight, without opacity or blend
          drawEls(ctx, list)
          if (hasLive) drawLive(ctx)
          continue
        }
        ctx.save()
        ctx.setTransform(1, 0, 0, 1, 0, 0)
        ctx.globalAlpha = g.opacity
        ctx.globalCompositeOperation = brushBlend('pen', { blend: g.blend }, false).canvas as GlobalCompositeOperation
        ctx.drawImage(src.canvas, 0, 0)
        ctx.restore()
      }
      cache.keepLayers(new Set(groups.map((g) => g.layerId)))
    }
    if (grouped) drawLayers()
    else drawEls(ctx, Array.isArray(elements) ? elements : [])
    const drawNewDraft = () => {
      if (!boxDraft || drafted) return
      try {
        paintTextBox(ctx, boxDraft.el, ink)
      } catch {
        // the draft is skipped for this frame
      }
    }
    drawNewDraft()
    if (!grouped && !inSticky?.live) drawLive(ctx)
    // Link underlines (spec/link.md): derived, so they follow a dragged selection. Never inverted.
    const links = !linkLines ? [] : linkLayout({ ...page, elements: Array.isArray(elements) ? elements : [] }, (e, box) => {
      if (!selPreview?.ids.has(e.id as string)) return box
      const [a, b, c, d, tx, ty] = selPreview.m
      const at = (x: number, y: number): [number, number] => [a * x + c * y + tx, b * x + d * y + ty]
      if (e.type === 'sticky') {
        const cx = (box.left + box.right) / 2, cy = (box.top + box.bottom) / 2
        const [nx, ny] = at(cx, cy)
        return { left: box.left + nx - cx, top: box.top + ny - cy, right: box.right + nx - cx, bottom: box.bottom + ny - cy }
      }
      const ps = [at(box.left, box.top), at(box.right, box.top), at(box.right, box.bottom), at(box.left, box.bottom)]
      const xs = ps.map((q) => q[0]), ys = ps.map((q) => q[1])
      return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) }
    })
    ctx.fillStyle = LINK_COLOR
    for (const { line: [x1, y, x2] } of links) ctx.fillRect(x1, y - 0.5, x2 - x1, 1)
    // Above every layer and the stroke in progress, in array order. A sticky is never inverted, so its
    // content is not either (spec/sticky.md).
    dark = false
    hlOver = false
    ink = undefined
    for (const stored of Array.isArray(elements) ? elements : []) {
      if (!isValidSticky(stored)) continue
      let s: Sticky = stored
      if (selPreview?.ids.has(s.id)) {
        // A dragged selection moves a sticky's centre only, as the ops do.
        const [a, b, c, d, e, f] = selPreview.m
        const cx = s.x + s.width / 2, cy = s.y + s.height / 2
        s = { ...s, x: s.x + a * cx + c * cy + e - cx, y: s.y + b * cx + d * cy + f - cy }
      }
      paintStickyBase(ctx, s)
      ctx.save()
      ctx.beginPath()
      ctx.rect(s.x, s.y, s.width, s.height)
      ctx.clip()
      ctx.translate(s.x, s.y)
      boxDraft = inSticky?.draft === s.id ? draft : null
      drafted = false
      drawEls(ctx, s.elements.filter((k) => drawableText(k) || isValidStroke(k)))
      drawNewDraft()
      if (inSticky?.live === s.id) drawLive(ctx)
      ctx.restore()
      ;(stickyMarks ? paintStickyControls : paintStickyEdge)(ctx, s)
    }
    cache.keepOnly(ids)
    if (!(live && isValidStroke(live))) cache.live.clear()
  } finally {
    ctx.restore()
  }
}

/** A `pageW` x `pageH` box (a page, or two side by side) as tall as the padded area, starting at its left edge. */
export function fitHeightViewport(w: number, h: number, pageW: number, pageH: number, ins: ViewInsets): PageViewport {
  const a = area(w, h, pageW, pageH, ins)
  if (!a) return IDENTITY
  const scale = clampScale(a.ah / pageH)
  return clampViewport({ scale, offsetX: 0, offsetY: a.gap }, w, h, pageW, pageH, ins)
}

/** Spec rule `stroke.liveFreeze`: how many kept points are frozen while the pen is down (all but the last three), and for a pencil `stamps` how many `live` stamps lie at or before the length of the frozen polyline. */
export function liveFreeze(points: Pts, stamps?: { tool?: string; id: string; width: number; usePressure: boolean; density?: number }) {
  const kept = keptPoints(points)
  const frozen = Math.max(0, kept.length - 3)
  let frozenStamps: number | undefined
  if (stamps) {
    let lk = 0
    for (let i = 1; i < frozen; i++) lk += Math.hypot(kept[i]![0]! - kept[i - 1]![0]!, kept[i]![1]! - kept[i - 1]![1]!)
    const nominal: number[] = []
    pencilStampsV2({ ...stamps, points, live: true, nominal })
    frozenStamps = frozen === 0 ? 0 : nominal.filter((s) => s <= lk + 1e-9).length
  }
  return { keptCount: kept.length, frozenCount: frozen, ...(frozenStamps === undefined ? {} : { frozenStamps }) }
}
