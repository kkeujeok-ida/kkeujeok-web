// The laser pointer (spec/laser.md): what is on screen only. Nothing here touches the note, the history or sync.
import type { LaserMode } from '../../storage/laserSettings'

export const LASER_HOLD_MS = 500
export const LASER_FADE_MS = 500

/** One press: points in the coordinates of the page it started on (document coordinates when `pageId` is null: a press outside every page). */
export type LaserStroke = { pageId: string | null; points: [number, number][] }

/** Tracker strokes stay until the last release, then fade out together; pointer mode keeps only the current spot while pressed. */
export class LaserTrail {
  strokes: LaserStroke[] = []
  pointer: number | null = null
  opacity = 1
  private tracker = true
  private origin = { x: 0, y: 0 }
  private raf = 0

  constructor(private redraw: () => void) {}

  /** `at` and later points are document coordinates; `origin` is the top-left of the page `pageId`. */
  down(pointer: number, pageId: string | null, origin: { x: number; y: number }, at: [number, number], mode: LaserMode): void {
    this.cancel()
    this.stopFade()
    this.tracker = mode === 'tracker'
    if (!this.tracker) this.strokes = []
    this.pointer = pointer
    this.origin = { x: origin.x, y: origin.y }
    this.strokes.push({ pageId, points: [] })
    this.move(at)
  }

  move(at: [number, number]): void {
    if (this.pointer === null || !Number.isFinite(at[0]) || !Number.isFinite(at[1])) return
    const s = this.strokes[this.strokes.length - 1]!
    if (!this.tracker) s.points = []
    s.points.push([at[0] - this.origin.x, at[1] - this.origin.y])
    this.redraw()
  }

  up(): void {
    if (this.pointer === null) return
    this.pointer = null
    if (!this.tracker) return this.clear()
    this.fade()
  }

  /** Drops the press in progress; earlier strokes fade as after a release. */
  cancel(): void {
    if (this.pointer === null) return
    this.pointer = null
    this.strokes.pop()
    if (this.strokes.length > 0) this.fade()
    this.redraw()
  }

  clear(): void {
    this.pointer = null
    this.stopFade()
    if (this.strokes.length === 0) return
    this.strokes = []
    this.redraw()
  }

  private stopFade(): void {
    if (this.raf) cancelAnimationFrame(this.raf)
    this.raf = 0
    this.opacity = 1
  }

  // shortcut: every fade frame redraws the whole page; give the laser its own canvas if that is slow.
  private fade(): void {
    this.stopFade()
    const t0 = performance.now()
    const step = () => {
      const t = (performance.now() - t0 - LASER_HOLD_MS) / LASER_FADE_MS
      if (t >= 1) return this.clear()
      this.raf = requestAnimationFrame(step)
      if (t <= 0) return // held: nothing to repaint
      this.opacity = 1 - t
      this.redraw()
    }
    this.raf = requestAnimationFrame(step)
  }
}

/** A colored glow with a white core, the same width at every zoom. `toScreen` returns null when the stroke's page is gone. */
export function paintLaser(ctx: CanvasRenderingContext2D, trail: LaserTrail, color: string, toScreen: (pageId: string | null, p: [number, number]) => [number, number] | null): void {
  if (trail.strokes.length === 0) return
  ctx.save()
  ctx.globalAlpha = trail.opacity
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  const lines = trail.strokes.map((s) => s.points.map((p) => toScreen(s.pageId, p)).filter((p): p is [number, number] => p !== null))
  for (const [style, width, glow] of [[color, 8, 12], ['#ffffff', 3, 0]] as const) {
    ctx.strokeStyle = ctx.fillStyle = style
    ctx.shadowColor = color
    ctx.shadowBlur = glow
    ctx.lineWidth = width
    for (const pts of lines) {
      if (pts.length === 0) continue
      ctx.beginPath()
      if (pts.length === 1) {
        ctx.arc(pts[0]![0], pts[0]![1], width * 0.75, 0, Math.PI * 2)
        ctx.fill()
      } else {
        pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)))
        ctx.stroke()
      }
    }
  }
  ctx.restore()
}
