import type { Key } from '../i18n'

export const PEN_TOOLS = ['pen', 'highlighter', 'fountain', 'pencil', 'tape', 'marker', 'airbrush', 'paintbrush', 'watercolor', 'crayon', 'charcoal', 'spray'] as const
/** The seven brush kinds of Epic 35 (spec brush-kinds.md). A stroke of another `tool` is a newer app's: kept, drawn as a pen. */
export const KIND_TOOLS = ['airbrush', 'marker', 'paintbrush', 'watercolor', 'crayon', 'charcoal', 'spray'] as const
export type PenTool = (typeof PEN_TOOLS)[number]

// A pen slot as the toolbar holds it (spec pen.md `pen.defaultSlots`).
export type Pen = {
  tool: PenTool
  color: string // `#rrggbb`, written to strokes as is
  width: number // pt
  usePressure: boolean
  /** Draws only straight lines (spec shape.md, a device slot property; absent = off). */
  lineMode?: boolean
  /** Optional brush settings (spec/brush.md), only what differs from the tool default; copied into each new stroke. */
  brush?: Record<string, unknown>
  /** The `productId` of the received brush picked into this slot (a device slot property, never written to strokes). */
  market?: string
}

export const defaultPen: Pen = { tool: 'pen', color: '#000000', width: 2.0, usePressure: true }

/** The shape tool's own pen (spec/shape.md): black, 2.0, no pressure (a shape is one thickness). */
export const defaultShapePen: Pen = { tool: 'pen', color: '#000000', width: 2.0, usePressure: false }

// The slots a device starts with (spec pen.md): black pen, blue pen, yellow highlighter.
export const defaultPenSlots: readonly Pen[] = [
  defaultPen,
  { tool: 'pen', color: '#1971c2', width: 2.0, usePressure: true },
  { tool: 'highlighter', color: '#ffe066', width: 14, usePressure: false },
]

/** Width range in pt per tool (spec pen.md). */
export const PEN_WIDTH: Record<PenTool, { min: number; max: number }> = {
  pen: { min: 0.5, max: 10 },
  highlighter: { min: 4, max: 30 },
  fountain: { min: 0.5, max: 8 },
  pencil: { min: 0.5, max: 6 },
  tape: { min: 8, max: 30 },
  airbrush: { min: 4, max: 60 },
  marker: { min: 2, max: 40 },
  paintbrush: { min: 1, max: 40 },
  watercolor: { min: 4, max: 60 },
  crayon: { min: 2, max: 30 },
  charcoal: { min: 2, max: 40 },
  spray: { min: 6, max: 80 },
}

/** Width default and `usePressure` default per tool (spec pen.md). */
export const PEN_DEFAULTS: Record<PenTool, { width: number; usePressure: boolean }> = {
  pen: { width: 2, usePressure: true },
  highlighter: { width: 14, usePressure: false },
  fountain: { width: 1.5, usePressure: true },
  pencil: { width: 1.5, usePressure: true },
  tape: { width: 20, usePressure: false },
  airbrush: { width: 20, usePressure: true },
  marker: { width: 10, usePressure: false },
  paintbrush: { width: 6, usePressure: true },
  watercolor: { width: 16, usePressure: true },
  crayon: { width: 8, usePressure: true },
  charcoal: { width: 10, usePressure: true },
  spray: { width: 24, usePressure: false },
}

/** The palette (and stored-palette key) a tool uses: tape draws with the highlighter's (spec pen.md `pen.kinds`). */
export const paletteFamily = (tool: PenTool): 'pen' | 'highlighter' => (tool === 'highlighter' || tool === 'tape' ? 'highlighter' : 'pen')

/** Palette colors in grid order (spec pen.md `pen.palette`). */
export const PEN_PALETTE: Record<'pen' | 'highlighter', { columns: number; rows: number; colors: string[] }> = {
  pen: {
    columns: 6,
    rows: 2,
    colors: ['#000000', '#2f9e44', '#1971c2', '#e03131', '#f59f00', '#495057', '#f76707', '#0c8599', '#3b5bdb', '#9c36b5', '#d6336c', '#7f5539'],
  },
  highlighter: { columns: 6, rows: 1, colors: ['#ffe066', '#8ce99a', '#74c0fc', '#faa2c1', '#ffc078', '#d0bfff'] },
}

/** Spec pen.md `pen.switchKind`: the kind's default width and usePressure; the color stays within a palette family, else when it is in the kind's palette. The same kind resets only the width. */
export const switchKind = (slot: Pen, to: PenTool): Pen => {
  const d = PEN_DEFAULTS[to]
  const colors = PEN_PALETTE[paletteFamily(to)].colors
  // Leaving a received brush drops its settings, also for its own tool.
  if (to === slot.tool && !slot.market) return { ...slot, width: d.width }
  return { ...(slot.lineMode && { lineMode: true }), tool: to, color: paletteFamily(to) === paletteFamily(slot.tool) || colors.includes(slot.color.toLowerCase()) ? slot.color : colors[0]!, ...d }
}

/** `v` clamped to the tool's range and rounded to 0.1, so no 2.3000000000000003 is stored. */
export const snapWidth = (v: number, tool: PenTool): number => {
  const { min, max } = PEN_WIDTH[tool]
  return Math.round(Math.min(max, Math.max(min, v)) * 10) / 10
}

/** The color of the text and selection menus: one ink, independent of the slot list. */
export const inkColors: readonly string[] = [defaultPen.color]

// Palette hex -> color name key (spec pen.md `pen.palette`, both palettes).
const COLOR_KEY: Record<string, Key> = {
  '#000000': 'editor.color.black',
  '#495057': 'editor.color.darkGray',
  '#e03131': 'editor.color.red',
  '#f76707': 'editor.color.orange',
  '#f59f00': 'editor.color.yellow',
  '#2f9e44': 'editor.color.green',
  '#0c8599': 'editor.color.teal',
  '#1971c2': 'editor.color.blue',
  '#3b5bdb': 'editor.color.indigo',
  '#9c36b5': 'editor.color.purple',
  '#d6336c': 'editor.color.pink',
  '#7f5539': 'editor.color.brown',
  '#ffe066': 'editor.color.yellow',
  '#8ce99a': 'editor.color.green',
  '#74c0fc': 'editor.color.sky',
  '#faa2c1': 'editor.color.pink',
  '#ffc078': 'editor.color.orange',
  '#d0bfff': 'editor.color.lavender',
  // sticky note colors (spec/sticky.md)
  '#fff3a6': 'editor.color.yellow',
  '#ffc9de': 'editor.color.pink',
  '#c5e3ff': 'editor.color.blue',
  '#cdf0c4': 'editor.color.green',
  '#ffffff': 'editor.color.white',
}

export const colorNameKey = (hex: string): Key => COLOR_KEY[hex.toLowerCase()] ?? 'editor.colorCustom'
