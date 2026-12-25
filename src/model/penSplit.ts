// The split toolbar's pens and color cells (spec/toolbar-split.md pen.splitRead, pen.splitOps).
import { PEN_DEFAULTS, PEN_TOOLS, PEN_WIDTH, paletteFamily, type Pen, type PenTool } from './pen'
import { toolOpacity } from './brush'

export type SplitPen = Pen & { widths: number[]; widthIndex: number }
export type Family = 'pen' | 'highlighter'
export type SplitColors = Record<Family, string[]>
export type SplitState = { pens: SplitPen[]; selected: number; colors: SplitColors }
export type SplitOp =
  | { type: 'selectPen' | 'selectColor' | 'selectWidth' | 'deleteColor' | 'deletePen'; index: number }
  | { type: 'addColor'; color: string }
  | { type: 'editColor'; index: number; color: string }
  | { type: 'editWidth' | 'setOpacity'; value: number }
  | { type: 'addPen' | 'setKind'; tool: PenTool }

export const PENS_MAX = 12
export const COLORS_MAX = 8

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const isKind = (v: unknown): v is PenTool => (PEN_TOOLS as readonly unknown[]).includes(v)
const isHex = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)
const isIndex = (v: unknown, length: number): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < length
const roundTo = (v: number, k: number) => Math.floor(v * k + 0.5 + 1e-9) / k
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
const fitWidth = (tool: PenTool, v: number) => clamp(roundTo(v, 10), PEN_WIDTH[tool].min, PEN_WIDTH[tool].max)
export const defaultWidths = (tool: PenTool) => [0.5, 1, 2].map((f) => fitWidth(tool, PEN_DEFAULTS[tool].width * f))

export const newSplitPen = (tool: PenTool, color: string): SplitPen => {
  const widths = defaultWidths(tool)
  return { tool, color, width: widths[1]!, usePressure: PEN_DEFAULTS[tool].usePressure, widths, widthIndex: 1 }
}

/** A pen whose `width` was changed outside the ops (gesture, `[` `]`): the selected width cell takes it. */
export const syncWidth = (p: Pen | SplitPen): SplitPen => {
  const s = p as Partial<SplitPen> & Pen
  const widthIndex = s.widthIndex ?? 1
  const widths = [...(s.widths ?? defaultWidths(p.tool))]
  widths[widthIndex] = p.width
  return { ...p, widths, widthIndex }
}

function readPen(p: Record<string, unknown>): SplitPen {
  const tool = p.tool as PenTool
  const { min, max } = PEN_WIDTH[tool]
  const w = p.widths
  const widths = Array.isArray(w) && w.length === 3 && w.every((v) => typeof v === 'number' && v >= min && v <= max) ? [...(w as number[])] : defaultWidths(tool)
  const widthIndex = isIndex(p.widthIndex, 3) ? p.widthIndex : 1
  return {
    tool,
    color: (p.color as string).toLowerCase(),
    width: widths[widthIndex]!,
    usePressure: p.usePressure as boolean,
    ...(isObject(p.brush) && Object.keys(p.brush).length > 0 && { brush: p.brush }),
    ...(p.lineMode === true && { lineMode: true }),
    ...(typeof p.market === 'string' && p.market !== '' && { market: p.market }),
    widths,
    widthIndex,
  }
}

export function splitRead({ stored, palette }: { stored?: unknown; palette: SplitColors }): SplitState {
  const s = isObject(stored) ? stored : {}
  const saved = isObject(s.colors) ? s.colors : {}
  const cells = (f: Family): string[] => {
    const list = saved[f]
    if (Array.isArray(list) && list.length >= 1 && list.length <= COLORS_MAX && list.every(isHex)) {
      const low = list.map((c) => c.toLowerCase())
      if (new Set(low).size === low.length) return low
    }
    return palette[f].slice(0, 3)
  }
  const colors = { pen: cells('pen'), highlighter: cells('highlighter') }
  const list = s.pens
  const valid = Array.isArray(list) && list.length >= 1 && list.length <= PENS_MAX && list.every((p) => isObject(p) && isKind(p.tool) && isHex(p.color) && typeof p.usePressure === 'boolean')
  const pens = valid ? (list as Record<string, unknown>[]).map(readPen) : (['pen', 'fountain', 'highlighter'] as const).map((t) => newSplitPen(t, colors[paletteFamily(t)][0]!))
  return { pens, selected: isIndex(s.selected, pens.length) ? s.selected : 0, colors }
}

/** The state after `op`; an op that cannot be done changes nothing. */
export function splitApply(state: SplitState, op: SplitOp): SplitState {
  const next = structuredClone(state)
  const { pens, colors } = next
  const pen = pens[next.selected]!
  const cells = colors[paletteFamily(pen.tool)]
  switch (op.type) {
    case 'selectPen':
      if (isIndex(op.index, pens.length)) next.selected = op.index
      break
    case 'selectColor':
      if (isIndex(op.index, cells.length)) pen.color = cells[op.index]!
      break
    case 'addColor': {
      if (!isHex(op.color)) break
      const c = op.color.toLowerCase()
      if (!cells.includes(c)) {
        if (cells.length >= COLORS_MAX) break
        cells.push(c)
      }
      pen.color = c
      break
    }
    case 'editColor': {
      if (!isIndex(op.index, cells.length) || !isHex(op.color)) break
      const c = op.color.toLowerCase()
      if (!cells.includes(c)) cells[op.index] = c
      pen.color = c
      break
    }
    case 'deleteColor': {
      if (cells.length <= 1 || !isIndex(op.index, cells.length)) break
      const [gone] = cells.splice(op.index, 1)
      if (pen.color === gone) pen.color = cells[Math.min(op.index, cells.length - 1)]!
      break
    }
    case 'selectWidth':
      if (!isIndex(op.index, 3)) break
      pen.widthIndex = op.index
      pen.width = pen.widths[op.index]!
      break
    case 'editWidth':
      if (!Number.isFinite(op.value)) break
      pen.width = pen.widths[pen.widthIndex] = fitWidth(pen.tool, op.value)
      break
    case 'setOpacity': {
      if (paletteFamily(pen.tool) === 'highlighter' || !Number.isFinite(op.value)) break
      const v = roundTo(clamp(op.value, 0.05, 1), 100)
      const brush: Record<string, unknown> = { ...pen.brush }
      if (v === toolOpacity(pen.tool)) delete brush.opacity
      else brush.opacity = v
      if (Object.keys(brush).length) pen.brush = brush
      else delete pen.brush
      break
    }
    case 'addPen':
      if (pens.length >= PENS_MAX || !isKind(op.tool)) break
      pens.push(newSplitPen(op.tool, colors[paletteFamily(op.tool)][0]!))
      next.selected = pens.length - 1
      break
    case 'deletePen':
      if (pens.length <= 1 || !isIndex(op.index, pens.length)) break
      pens.splice(op.index, 1)
      if (op.index < next.selected) next.selected -= 1
      else if (op.index === next.selected) next.selected = Math.min(op.index, pens.length - 1)
      break
    case 'setKind': {
      if (!isKind(op.tool)) break
      if (op.tool !== pen.tool) {
        const to = paletteFamily(op.tool)
        const color = to === paletteFamily(pen.tool) || colors[to].includes(pen.color) ? pen.color : colors[to][0]!
        Object.assign(pen, newSplitPen(op.tool, color))
      }
      delete pen.brush
      delete pen.market
      break
    }
  }
  return next
}

/** A patch from the pen settings popover: `tool` (kind icon, preset, received brush) is setKind, the rest goes onto the current pen; the color and width cells are never patched. */
export function splitPatch(state: SplitState, patch: Partial<Pen>): SplitState {
  const { tool, ...rest } = patch
  const next = tool === undefined ? structuredClone(state) : splitApply(state, { type: 'setKind', tool })
  delete rest.color
  delete rest.width
  next.pens[next.selected] = { ...next.pens[next.selected]!, ...rest }
  return next
}
