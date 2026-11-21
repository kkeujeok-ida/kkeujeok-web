// spec/canvas.md: canvas.kind and canvas.size (port of the Android lib/model/canvas_rules.dart).
import type { Note } from './note'

export const CANVAS_MIN_SIDE = 64
export const CANVAS_MAX_SIDE = 4096 // draft until Story 33.8
export const CANVAS_PRESETS: readonly (readonly [number, number])[] = [[1080, 1080], [1920, 1080], [595, 842]]
/** Short names of CANVAS_PRESETS, same order (shown beside the size). */
export const CANVAS_PRESET_NAMES = ['insta', 'fhd', 'a4'] as const
/** Spec `canvas.newName`: the size text and the preset short name (or null). */
export function canvasPresetLabel(width: number, height: number): { size: string; name: string | null } {
  const i = CANVAS_PRESETS.findIndex(([w, h]) => w === width && h === height)
  return { size: `${width}×${height}`, name: i < 0 ? null : CANVAS_PRESET_NAMES[i]! }
}
export const CANVAS_MAX_EXPORT_PIXELS = 33554432 // 2^25, draft
export type CanvasMode = 'note' | 'canvas' | 'readOnly'
export type CanvasSizeOut = { ok: true } | { ok: false; side: 'width' | 'height'; reason: 'invalid' | 'notInteger' | 'tooSmall' | 'tooLarge' }

/** Width is judged first, then height. */
export function canvasSize(width: unknown, height: unknown): CanvasSizeOut {
  for (const [side, v] of [['width', width], ['height', height]] as const) {
    const reason =
      typeof v !== 'number' || !Number.isFinite(v) ? 'invalid' : !Number.isInteger(v) ? 'notInteger' : v < CANVAS_MIN_SIDE ? 'tooSmall' : v > CANVAS_MAX_SIDE ? 'tooLarge' : null
    if (reason) return { ok: false, side, reason }
  }
  return { ok: true }
}

/** spec canvas.exportSize: pixel size and alpha of the PNG, or an error. */
export function canvasExportSize(width: number, height: number, scale: unknown, background: unknown):
  { pixelWidth: number; pixelHeight: number; alpha: boolean } | { error: 'invalidScale' | 'exportTooLarge' } {
  if (scale !== 1 && scale !== 2) return { error: 'invalidScale' }
  const pixelWidth = Math.trunc(width) * scale, pixelHeight = Math.trunc(height) * scale
  if (pixelWidth * pixelHeight > CANVAS_MAX_EXPORT_PIXELS) return { error: 'exportTooLarge' }
  return { pixelWidth, pixelHeight, alpha: background === 'transparent' }
}

/** `"transparent"` or `{type: "color", value: "#rrggbb"}` (lowercase). */
export const validCanvasBackground = (b: unknown): boolean => {
  if (b === 'transparent') return true
  const o = b as { type?: unknown; value?: unknown } | null
  return typeof o === 'object' && o !== null && o.type === 'color' && typeof o.value === 'string' && /^#[0-9a-f]{6}$/.test(o.value)
}

export function canvasModeOf(kind: unknown, pages: readonly { width?: unknown; height?: unknown; background?: unknown }[]): CanvasMode {
  if (kind === undefined || kind === null || kind === 'note') return 'note'
  if (kind !== 'canvas' || pages.length !== 1) return 'readOnly'
  const p = pages[0]!
  return canvasSize(p.width, p.height).ok && validCanvasBackground(p.background) ? 'canvas' : 'readOnly'
}

export const canvasMode = (n: Note): CanvasMode => canvasModeOf(n.meta.kind, n.pages)

/** The page as a PNG export draws it: a white ground, or none (`ground` false). The file's background is not used. */
export const canvasGround = <P extends { background?: unknown }>(page: P, ground: boolean): P => ({ ...page, background: ground ? { type: 'color', value: '#ffffff' } : 'transparent' })

/** Story 50.3: the box of a canvas in the 3:4 card thumbnail, in percent of the card (keeps the canvas ratio, never larger than the card). */
export function canvasThumbBox(width: number, height: number): { width: number; height: number } {
  const r = width / height
  return r >= 0.75 ? { width: 100, height: (0.75 / r) * 100 } : { width: (r / 0.75) * 100, height: 100 }
}
