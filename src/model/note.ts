// Note model (spec note-format.md, note.formatVersion). A note is plain JSON
// so fields this client does not know ride along untouched at every level.
import { round2 } from './number'
import type { PenTool } from './pen'
import { isKnownBackground } from './pdfRules'
import { validCanvasBackground } from './canvasRules'

export const SUPPORTED_FORMAT_VERSION = 4
export const BACKGROUNDS = ['plain', 'lined', 'grid', 'dot', 'grid-s', 'dot-s', 'cornell', 'cornell-lined', 'lined-wide'] as const
export const PAPERS = ['white', 'cream', 'black'] as const
export type Paper = (typeof PAPERS)[number]

/** The page `paper` as drawn: one of PAPERS, else white (spec page-background.md). */
export const effectivePaper = (paper: unknown): Paper => (PAPERS.find((p) => p === paper) ?? 'white')

/** A `type: "custom"` background with a 64-hex asset (spec custom.md); a malformed one is read as plain. Drawn in 32.5. */
export const isCustomBackground = (bg: unknown): bg is { type: 'custom'; asset: string } =>
  isObj(bg) && bg.type === 'custom' && typeof bg.asset === 'string' && /^[0-9a-f]{64}$/.test(bg.asset)

type Extra = { [unknown: string]: unknown }
export type Stroke = Extra & {
  id: string
  type: 'stroke'
  tool: PenTool
  color: string
  width: number
  usePressure: boolean
  points: number[][]
}
export type Page = Extra & {
  id: string
  width: number
  height: number
  /** A pattern name, a PDF reference or a custom-image object (spec pdf.md, custom.md). */
  background: string | Extra
  /** `white` (absent), `cream` or `black`; anything else draws as white. */
  paper?: string
  rev: string
  seq: number
  editedAt: string
  editedBy: string
  elements: unknown[]
}
export type Note = Extra & {
  formatVersion: number
  noteId: string
  meta: Extra & { title: string; coverId?: string; /** `note` or absent; `canvas` (spec canvas.md); read as is. */ kind?: unknown }
  metaRev: string
  metaSeq: number
  orderRev: string
  orderSeq: number
  pages: Page[]
}

export type ReadStatus = 'ok' | 'unsupportedVersion' | 'unreadable'
export type NoteReadResult = { result: ReadStatus; writable: boolean; note?: Note }

const isObj = (v: unknown): v is Extra => typeof v === 'object' && v !== null && !Array.isArray(v)
const isStr = (v: unknown): v is string => typeof v === 'string'
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v)

const V3_TOOLS: readonly string[] = ['pen', 'highlighter', 'fountain', 'pencil', 'tape']
// version >= 4: any string tool is kept (spec/brush-kinds.md); drawing the new kinds is Story 35.3.
function validElement(e: unknown, version: number = SUPPORTED_FORMAT_VERSION): boolean {
  if (!isObj(e) || !isStr(e.id) || !isStr(e.type)) return false
  if (e.type === 'fill') {
    // A fill is a note-format 4 element: in an older file it is unreadable (spec/fill.md).
    return (
      version >= 4 &&
      isStr(e.color) &&
      isInt(e.tolerance) &&
      Array.isArray(e.path) &&
      e.path.every((l) => Array.isArray(l) && l.length >= 3 && l.every((p) => Array.isArray(p) && p.length === 2 && p.every(isNum)))
    )
  }
  if (e.type !== 'stroke') return true
  return (
    (version >= 4 ? isStr(e.tool) : V3_TOOLS.includes(e.tool as string)) &&
    isStr(e.color) &&
    isNum(e.width) &&
    typeof e.usePressure === 'boolean' &&
    Array.isArray(e.points) &&
    e.points.every((p) => Array.isArray(p) && (p.length === 4 || p.length === 6) && p.every(isNum))
  )
}

export type Fill = Extra & { id: string; type: 'fill'; color: string; path: number[][][]; tolerance: number }
export const isValidFill = (e: unknown): e is Fill => isObj(e) && e.type === 'fill' && validElement(e)

export const isValidStroke = (e: unknown): e is Stroke => isObj(e) && e.type === 'stroke' && validElement(e)

function validPage(p: unknown, version: number): boolean {
  return (
    isObj(p) &&
    isStr(p.id) &&
    isNum(p.width) && p.width > 0 &&
    isNum(p.height) && p.height > 0 &&
    (isKnownBackground(p.background) || validCanvasBackground(p.background)) &&
    isStr(p.rev) &&
    isInt(p.seq) &&
    isStr(p.editedAt) &&
    isStr(p.editedBy) &&
    Array.isArray(p.elements) &&
    p.elements.every((e) => validElement(e, version))
  )
}

function validNote(m: Extra): boolean {
  if (!isInt(m.formatVersion) || m.formatVersion < 1) return false
  const meta = m.meta
  if (!isObj(meta) || !isStr(meta.title)) return false
  if ('coverId' in meta && !isStr(meta.coverId)) return false
  return (
    isStr(m.noteId) &&
    isStr(m.metaRev) &&
    isInt(m.metaSeq) &&
    isStr(m.orderRev) &&
    isInt(m.orderSeq) &&
    Array.isArray(m.pages) &&
    m.pages.every((p) => validPage(p, m.formatVersion as number))
  )
}

/** Spec `note.formatVersion` steps 2-3 on an already parsed JSON value. */
export function validateNote(json: unknown): NoteReadResult {
  if (!isObj(json)) return { result: 'unreadable', writable: false }
  if (isInt(json.formatVersion) && json.formatVersion > SUPPORTED_FORMAT_VERSION) {
    return { result: 'unsupportedVersion', writable: false }
  }
  if (!validNote(json)) return { result: 'unreadable', writable: false }
  return { result: 'ok', writable: true, note: structuredClone(json) as Note }
}

export function roundStroke(s: Stroke): void {
  s.width = round2(s.width)
  s.points = s.points.map((p) => p.map(round2))
}

/** Rounds every point of a fill's `path` in place. */
export function roundFill(f: Fill): void {
  f.path = f.path.map((l) => l.map((p) => p.map(round2)))
}

/** Smallest side of a sticky note, page pt (spec/sticky.md). */
export const STICKY_MIN = 80

export type Sticky = Extra & { id: string; type: 'sticky'; x: number; y: number; width: number; height: number; color: string; elements: (Extra & { id: string; type: string })[] }

/** A sticky note with a usable shape (spec/sticky.md); others are kept as read but never drawn or edited. Child types are not checked. */
export const isValidSticky = (e: unknown): e is Sticky =>
  isObj(e) && e.type === 'sticky' && isStr(e.id) && isNum(e.x) && isNum(e.y) &&
  isNum(e.width) && e.width >= STICKY_MIN && isNum(e.height) && e.height >= STICKY_MIN &&
  isStr(e.color) && /^#[0-9a-f]{6}$/.test(e.color) &&
  Array.isArray(e.elements) && e.elements.every((k) => isObj(k) && isStr(k.id) && isStr(k.type))

/** A child a sticky may be created with: a valid stroke or a text box. */
export const isStickyChild = (e: unknown): boolean =>
  isValidStroke(e) || (isObj(e) && e.type === 'text' && isStr(e.id) && isStr(e.text) && isNum(e.x) && isNum(e.y) && isNum(e.width))

const roundKeys = (o: Extra, keys: string[]) => {
  for (const k of keys) if (isNum(o[k])) o[k] = round2(o[k] as number)
}

/** Rounds the defined numbers of a sticky and its stroke/text children in place; anything else stays. */
export function roundSticky(s: Extra): void {
  roundKeys(s, ['x', 'y', 'width', 'height'])
  if (!Array.isArray(s.elements)) return
  for (const e of s.elements as unknown[]) {
    if (isValidStroke(e)) roundStroke(e)
    else if (isObj(e) && e.type === 'text') {
      roundKeys(e, ['x', 'y', 'width', 'rotation', 'size'])
      if (Array.isArray(e.runs)) for (const r of e.runs as unknown[]) if (isObj(r)) roundKeys(r, ['size'])
    }
  }
}

/** What gets written: a deep copy with every defined number through round2. */
export function toWritableJson(note: Note): Note {
  const j = structuredClone(note)
  j.formatVersion = SUPPORTED_FORMAT_VERSION // spec: always write the newest version
  j.metaSeq = round2(j.metaSeq)
  j.orderSeq = round2(j.orderSeq)
  for (const p of j.pages) {
    p.width = round2(p.width)
    p.height = round2(p.height)
    p.seq = round2(p.seq)
    const bg = p.background
    if (typeof bg === 'object' && bg !== null) {
      if (Array.isArray(bg.box) && bg.box.every((n) => typeof n === 'number' && Number.isFinite(n))) bg.box = bg.box.map(round2)
      if (typeof bg.userUnit === 'number' && Number.isFinite(bg.userUnit)) bg.userUnit = round2(bg.userUnit)
    }
    for (const e of p.elements) {
      if (isValidStroke(e)) roundStroke(e)
      else if (isValidFill(e)) roundFill(e)
      else if (isValidSticky(e)) roundSticky(e) // a malformed one is written as read
    }
  }
  return j
}
