// Edit operations (spec ops.md). Never mutate the input note.
import { type Fill, type Note, type Page, type Stroke, type Sticky, STICKY_MIN, SUPPORTED_FORMAT_VERSION, isStickyChild, isValidFill, isValidSticky, isValidStroke, roundFill, roundSticky, roundStroke } from '../model/note'
import { addPage, deletePage, duplicatePage, insertPages, movePages, setPageBackground, setPageOrder, setPageOrientation, setPaper } from './pageOps'
import { canvasMode, canvasSize, validCanvasBackground } from '../model/canvasRules'
import { LAYER_OPS, applyLayerOp, hiddenTest } from '../model/layers'
import { CANVAS_DEFAULT_NAME, normalizeTitle } from '../model/noteTitle'
import { linkOf, linkTarget, regroupLinks } from '../model/link'
import { round2 } from '../model/number'
import { isKnownShape, shapeCorners, shapePoints, transformShape } from '../model/shape'
import { PEN_WIDTH, type PenTool } from '../model/pen'
import { IMAGE_SIZE_MIN, isAssetHash } from '../model/imageRules'
import { fillHit, isTextBox, selectionBounds, type El } from '../model/select'
import { COLOR_DEFAULT, SIZE_DEFAULT, SIZE_MAX, SIZE_MIN, WIDTH_MIN, cpLen, isBlankText, normalizeNewlines, normalizeRuns, textHeight, validRuns } from '../model/textLayout'

export type Ctx = { rev: string; now: string; editedBy: string; lastSeenRemoteSeq: number; /** New element ids for `paste`, one per pasted element. */ ids?: string[]
  /** Page operations (spec ops.md "Page operations"): UUIDv7 lists the caller makes long enough. */
  revs?: string[]; pageIds?: string[]; elementIds?: string[]; orderRev?: string }
export type Op = { op: string; [k: string]: unknown }
/** `inverse` is null only when a selection op changed nothing (no bounding box): it is not recorded in the history. */
export type OpResult = { note: Note; inverse: Op | null; /** `mergeDown` only (spec/layers.md): the picture would change; the client asks first. */ warning?: 'visualChange' } | { error: string }

export function createNote(a: {
  title: string
  existingTitles: string[]
  background: string
  orientation: string
  /** New-note default paper; `white` (or absent) writes no `paper`. */
  paper?: string
  noteId: string
  pageId: string
  pageRev: string
  metaRev: string
  orderRev: string
  now: string
  editedBy: string
  /** Story 7.4: the cover; absent = none (no key written). */
  coverId?: string
  /** Epic 32: a user paper's asset hash; the first page is then a `custom` background (no paper). */
  customPaper?: string
}): OpResult {
  const title = normalizeTitle(a.title, a.existingTitles)
  if (title === null) return { error: 'titleTooLong' }
  const landscape = a.orientation === 'landscape'
  return {
    note: {
      formatVersion: SUPPORTED_FORMAT_VERSION,
      noteId: a.noteId,
      meta: a.coverId ? { title, coverId: a.coverId } : { title },
      metaRev: a.metaRev,
      metaSeq: 1,
      orderRev: a.orderRev,
      orderSeq: 1,
      pages: [
        {
          id: a.pageId,
          width: landscape ? 842 : 595,
          height: landscape ? 595 : 842,
          background: a.customPaper ? { type: 'custom', asset: a.customPaper } : a.background,
          rev: a.pageRev,
          seq: 1,
          editedAt: a.now,
          editedBy: a.editedBy,
          elements: [],
          ...(a.paper && a.paper !== 'white' && !a.customPaper ? { paper: a.paper } : {}),
        },
      ],
    },
    inverse: { op: 'deleteNote', noteId: a.noteId },
  }
}

const PAGE_OPS = ['addPage', 'deletePage', 'insertPages', 'duplicatePage', 'movePages', 'setPageOrder', 'restorePage', 'setPageBackground', 'setPaper', 'setPageOrientation']

/** Spec `canvas.create`: a one-page canvas; errors in the spec's order. */
export function createCanvas(a: { title: string; existingTitles: string[]; width: number; height: number; background: unknown; noteId: string; pageId: string; pageRev: string; metaRev: string; orderRev: string; now: string; editedBy: string }): OpResult {
  const title = normalizeTitle(a.title, a.existingTitles, CANVAS_DEFAULT_NAME)
  if (title === null) return { error: 'titleTooLong' }
  if (!canvasSize(a.width, a.height).ok) return { error: 'invalidSize' }
  if (!validCanvasBackground(a.background)) return { error: 'invalidBackground' }
  return {
    note: {
      formatVersion: SUPPORTED_FORMAT_VERSION,
      noteId: a.noteId,
      meta: { title, kind: 'canvas' },
      metaRev: a.metaRev,
      metaSeq: 1,
      orderRev: a.orderRev,
      orderSeq: 1,
      pages: [{ id: a.pageId, width: a.width, height: a.height, background: a.background as Page['background'], rev: a.pageRev, seq: 1, editedAt: a.now, editedBy: a.editedBy, elements: [] }],
    },
    inverse: { op: 'deleteNote', noteId: a.noteId },
  }
}

export function applyOp(note: Note, op: Op, ctx: Ctx): OpResult {
  // canvas.ops: checked before any other error of the operation.
  const mode = canvasMode(note)
  if (mode === 'readOnly') return { error: 'readOnly' }
  if (mode === 'canvas' && PAGE_OPS.includes(op.op)) return { error: 'notForCanvas' }
  if (LAYER_OPS.includes(op.op)) return layerOp(note, op, ctx)
  const r = applyOpInner(note, op, ctx)
  // A new element goes on the layer the client names (client state, not part of the op's spec); the ids are the new elements'.
  if (typeof op.layerId === 'string' && 'note' in r && ['createTextBox', 'insertImage', 'paste'].includes(op.op)) {
    const page = findPage(r.note, op.pageId)
    const mine = new Set(ctx.ids ?? [])
    for (const e of page?.elements ?? []) if (mine.has(elId(e) as string) && (e as { type?: unknown }).type !== 'sticky') (e as { layerId?: string }).layerId = op.layerId
  }
  return r
}

/** spec/layers.md `layers.ops` on the page `op.pageId`; the inverse is a `restoreLayers` of that page. */
function layerOp(note: Note, op: Op, ctx: Ctx): OpResult {
  const i = note.pages.findIndex((p) => p.id === op.pageId)
  if (i < 0) return { error: 'pageNotFound' }
  const r = applyLayerOp(note.pages[i]!, op, ctx)
  if ('error' in r) return r
  const next = structuredClone(note)
  next.pages[i] = r.page
  return { note: next, inverse: { ...r.inverse, pageId: op.pageId }, ...(r.warning && { warning: r.warning }) }
}

function applyOpInner(note: Note, op: Op, ctx: Ctx): OpResult {
  switch (op.op) {
    case 'addStroke':
    case 'addFill':
      return addStroke(note, op, ctx)
    case 'removeStroke':
      return removeStroke(note, op, ctx)
    case 'move':
    case 'scale':
    case 'rotate':
      return transformOp(note, op, ctx)
    case 'replaceElements':
      return replaceElements(note, op, ctx)
    case 'reshapeStroke':
      return reshapeStroke(note, op, ctx)
    case 'setStrokeColor':
    case 'setStrokeWidth':
      return strokeOp(note, op, ctx)
    case 'setLink':
      return setLink(note, op, ctx)
    case 'delete':
      return deleteOp(note, op, ctx)
    case 'insertElements':
      return insertElements(note, op, ctx)
    case 'eraseStrokes':
    case 'erasePartial':
      return eraseOp(note, op, ctx)
    case 'paste':
      return paste(note, op, ctx)
    case 'createTextBox':
      return createTextBox(note, op, ctx)
    case 'insertImage':
      return insertImage(note, op, ctx)
    case 'editText':
    case 'setTextBoxWidth':
      return editText(note, op, ctx)
    case 'addPage':
      return addPage(note, op, ctx)
    case 'deletePage':
      return deletePage(note, op, ctx)
    case 'insertPages':
      return insertPages(note, op, ctx)
    case 'duplicatePage':
      return duplicatePage(note, op, ctx)
    case 'movePages':
      return movePages(note, op, ctx)
    case 'setPageOrder':
      return setPageOrder(note, op, ctx)
    case 'setPageBackground':
      return setPageBackground(note, op, ctx)
    case 'setPaper':
      return setPaper(note, op, ctx)
    case 'setPageOrientation':
      return setPageOrientation(note, op, ctx)
    case 'createSticky':
      return createSticky(note, op, ctx)
    case 'editSticky':
      return editSticky(note, op, ctx)
    case 'inSticky':
      return inSticky(note, op, ctx)
    default:
      return { error: 'unknownOp' }
  }
}

function touch(page: Page, ctx: Ctx) {
  page.rev = ctx.rev
  page.seq = Math.max(page.seq, ctx.lastSeenRemoteSeq) + 1
  page.editedAt = ctx.now
  page.editedBy = ctx.editedBy
}

const findPage = (n: Note, id: unknown) => n.pages.find((p) => p.id === id)
const elId = (e: unknown) => (e as { id?: unknown }).id
// A stored `height` of a text box is ignored and dropped on any write.
const noHeight = <T extends El>(e: T): T => {
  if (isTextBox(e)) delete e.height
  return e
}

function addStroke(note: Note, op: Op, ctx: Ctx): OpResult {
  const next = structuredClone(note)
  const page = findPage(next, op.pageId)
  if (!page) return { error: 'pageNotFound' }
  // addFill (spec/fill.md) is the same insert for a fill element.
  const fill = op.op === 'addFill'
  if (fill ? !isValidFill(op.fill) : !isValidStroke(op.stroke)) return { error: fill ? 'invalidFill' : 'invalidStroke' }
  const stroke = structuredClone(fill ? op.fill : op.stroke) as Stroke | Fill
  if (fill) roundFill(stroke as Fill)
  else roundStroke(stroke as Stroke)
  if (page.elements.some((e) => elId(e) === stroke.id)) return { error: 'duplicateId' }
  let index = page.elements.length
  if ('index' in op) {
    const i = op.index
    if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i > index) {
      return { error: 'indexOutOfRange' }
    }
    index = i
  }
  page.elements.splice(index, 0, stroke)
  touch(page, ctx)
  return { note: next, inverse: { op: 'removeStroke', pageId: op.pageId, strokeId: stroke.id } }
}

function removeStroke(note: Note, op: Op, ctx: Ctx): OpResult {
  const next = structuredClone(note)
  const page = findPage(next, op.pageId)
  if (!page) return { error: 'pageNotFound' }
  const index = page.elements.findIndex(
    (e) => elId(e) === op.strokeId && ['stroke', 'fill', 'sticky'].includes((e as { type?: string }).type!),
  )
  if (index < 0) return { error: 'strokeNotFound' }
  const [removed] = page.elements.splice(index, 1)
  touch(page, ctx)
  // insertElements, not createSticky: a kept sticky may hold what create rejects.
  if ((removed as { type?: unknown }).type === 'sticky') return { note: next, inverse: { op: 'insertElements', pageId: op.pageId, items: [{ index, element: removed }] } }
  const fill = (removed as { type?: unknown }).type === 'fill'
  return { note: next, inverse: fill ? { op: 'addFill', pageId: op.pageId, fill: removed, index } : { op: 'addStroke', pageId: op.pageId, stroke: removed, index } }
}

// Selection ops (spec ops.md, transform.md). Errors in spec order: pageNotFound, emptySelection, own parameter, elementNotFound.
function transformOp(note: Note, op: Op, ctx: Ctx): OpResult {
  const next = structuredClone(note)
  const page = findPage(next, op.pageId)
  if (!page) return { error: 'pageNotFound' }
  const ids = new Set(Array.isArray(op.ids) ? op.ids : [])
  if (ids.size === 0) return { error: 'emptySelection' }
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : NaN)
  if (op.op === 'scale' && !(num(op.sx) > 0 && num(op.sy) > 0)) return { error: 'invalidScale' }
  const els = page.elements as El[]
  const have = new Set(els.map((e) => e?.id))
  if (![...ids].every((i) => have.has(i))) return { error: 'elementNotFound' }
  const chosen = els.filter((e) => ids.has(e?.id))
  const before = structuredClone(chosen).map(noHeight)
  const bounds = selectionBounds(chosen)
  if (!bounds) return { note, inverse: null }

  let f: (x: number, y: number) => [number, number]
  let sx = 1, sy = 1, turn = 0
  if (op.op === 'move') {
    const dx = num(op.dx), dy = num(op.dy)
    f = (x, y) => [x + dx, y + dy]
  } else if (op.op === 'scale') {
    sx = op.sx as number
    sy = op.sy as number
    const [ax, ay] = op.anchor as [number, number]
    f = (x, y) => [ax + (x - ax) * sx, ay + (y - ay) * sy]
  } else {
    turn = num(op.angle)
    const r = (turn * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r)
    const rx = (bounds.left + bounds.right) / 2, ry = (bounds.top + bounds.bottom) / 2
    f = (x, y) => [rx + (x - rx) * c - (y - ry) * s, ry + (x - rx) * s + (y - ry) * c]
  }
  for (const e of chosen) {
    if (e.type === 'sticky') {
      // Only its centre follows: a sticky is never resized or turned.
      if (isValidSticky(e)) {
        const [cx, cy] = f(e.x + e.width / 2, e.y + e.height / 2)
        const s = e as unknown as { x: number; y: number; width: number; height: number }
        s.x = round2(cx - s.width / 2)
        s.y = round2(cy - s.height / 2)
      }
      continue
    }
    if (e.type === 'fill') {
      // A fill is an even-odd polygon: every point of its path is mapped.
      for (const l of (e.path as number[][][] | undefined) ?? []) {
        for (const p of l) {
          const [x, y] = f(p[0]!, p[1]!)
          p[0] = round2(x)
          p[1] = round2(y)
        }
      }
    } else if (e.type === 'stroke') {
      // A shape stroke follows its `shape`; its points are made again (spec shape.md). A collapsed one (scale to 0) stays as it is.
      if (isKnownShape(e.shape)) {
        if (transformShape(e.shape, f, sx, sy, turn)) e.points = shapeCorners(e.shape)!
        continue
      }
      for (const p of (e.points as number[][] | undefined) ?? []) {
        const [x, y] = f(p[0]!, p[1]!)
        p[0] = round2(x)
        p[1] = round2(y)
      }
    } else {
      const text = isTextBox(e)
      const w = e.width as number, h = text ? textHeight(e) : (e.height as number)
      const [cx, cy] = f((e.x as number) + w / 2, (e.y as number) + h / 2)
      if (text) {
        delete e.height
        if (op.op === 'scale') {
          scaleText(e, sx, cx, cy)
        } else {
          e.x = round2(cx - w / 2)
          e.y = round2(cy - h / 2)
          e.width = round2(w)
          if (op.op === 'rotate') e.rotation = turned(e, turn)
        }
        continue
      }
      // spec/transform.md "Images": a side never goes under sizeMin (before rounding).
      const img = e.type === 'image'
      const nw = img ? Math.max(IMAGE_SIZE_MIN, w * sx) : w * sx
      const nh = img ? Math.max(IMAGE_SIZE_MIN, h * sy) : h * sy
      e.x = round2(cx - nw / 2)
      e.y = round2(cy - nh / 2)
      e.width = round2(nw)
      e.height = round2(nh)
      // round2 can reach 360 (359.999): stored as 0.
      if (op.op === 'rotate') e.rotation = turned(e, turn)
    }
  }
  touch(page, ctx)
  return { note: next, inverse: { op: 'replaceElements', pageId: op.pageId, elements: before } }
}

/** A partial-erase piece is a plain stroke: no `shape` (spec shape.md). */
const plainClone = (e: unknown) => {
  const c = structuredClone(e) as El
  delete c.shape
  return c
}

// round2 can reach 360 (359.999): stored as 0.
const turned = (e: El, turn: number) => round2((((((e.rotation as number | undefined) ?? 0) + turn) % 360) + 360) % 360) % 360

// spec/transform.md "Text boxes": scale. (cx, cy) is the mapped center; only sx scales the text.
function scaleText(e: El, sx: number, cx: number, cy: number) {
  const clampSize = (v: number) => round2(Math.min(SIZE_MAX, Math.max(SIZE_MIN, v)))
  const nw = Math.max(WIDTH_MIN, round2((e.width as number) * sx))
  e.width = nw
  e.size = clampSize(((e.size as number | undefined) ?? SIZE_DEFAULT) * sx)
  if (Array.isArray(e.runs)) {
    for (const r of e.runs as El[]) if (r.size !== undefined && r.size !== null) r.size = clampSize((r.size as number) * sx)
    e.runs = normalizeRuns(e.runs, cpLen(e.text as string))
  }
  e.x = round2(cx - nw / 2)
  e.y = round2(cy - textHeight(e) / 2)
}

// Inverse-only: each given element replaces the page element with its id, in place.
function replaceElements(note: Note, op: Op, ctx: Ctx): OpResult {
  const next = structuredClone(note)
  const page = findPage(next, op.pageId)
  if (!page) return { error: 'pageNotFound' }
  const given = structuredClone((op.elements as El[]) ?? [])
  const at = given.map((g) => page.elements.findIndex((e) => elId(e) === g.id))
  if (at.some((i) => i < 0)) return { error: 'elementNotFound' }
  const before = at.map((i) => page.elements[i])
  at.forEach((i, k) => (page.elements[i] = given[k]))
  touch(page, ctx)
  return { note: next, inverse: { op: 'replaceElements', pageId: op.pageId, elements: before } }
}

// Shared front of the selection ops: page, ids, own parameter check, elementNotFound (spec order).
function select(next: Note, op: Op, own: () => string | null): { page: Page; idx: number[] } | { error: string } {
  const page = findPage(next, op.pageId)
  if (!page) return { error: 'pageNotFound' }
  const ids = new Set(Array.isArray(op.ids) ? op.ids : [])
  if (ids.size === 0) return { error: 'emptySelection' }
  const bad = own()
  if (bad) return { error: bad }
  const have = new Set(page.elements.map(elId))
  if (![...ids].every((i) => have.has(i))) return { error: 'elementNotFound' }
  return { page, idx: page.elements.flatMap((e, i) => (ids.has(elId(e)) ? [i] : [])) }
}

// reshapeStroke (spec/shape.md): new `points` and `shape` of one stroke. `shape` absent keeps it, null removes it.
function reshapeStroke(note: Note, op: Op, ctx: Ctx): OpResult {
  const next = structuredClone(note)
  const page = findPage(next, op.pageId)
  if (!page) return { error: 'pageNotFound' }
  const el = page.elements.find((e) => elId(e) === op.id && (e as { type?: unknown }).type === 'stroke') as Stroke | undefined
  if (!el) return { error: 'strokeNotFound' }
  const pts = op.points
  if (!Array.isArray(pts) || pts.length === 0 || !pts.every((p) => Array.isArray(p) && (p.length === 4 || p.length === 6) && p.every((n) => typeof n === 'number' && Number.isFinite(n)))) return { error: 'invalidStroke' }
  const inverse = { op: 'reshapeStroke', pageId: op.pageId, id: op.id, shape: structuredClone(el.shape ?? null), points: structuredClone(el.points) }
  el.points = structuredClone(pts) as number[][]
  if ('shape' in op) {
    if (op.shape == null) delete el.shape
    else el.shape = structuredClone(op.shape) as Stroke['shape']
  }
  roundStroke(el)
  touch(page, ctx)
  return { note: next, inverse }
}

// setStrokeColor / setStrokeWidth: strokes only.
function strokeOp(note: Note, op: Op, ctx: Ctx): OpResult {
  const next = structuredClone(note)
  const color = op.op === 'setStrokeColor'
  let width = 0
  const r = select(next, op, () => {
    if (color) return typeof op.color === 'string' && /^#[0-9a-f]{6}$/.test(op.color) ? null : 'invalidColor'
    const w = op.width
    if (typeof w !== 'number' || !Number.isFinite(w) || Math.abs(w) > 100) return 'invalidWidth'
    width = Math.sign(w) * Math.round(Math.abs(w) * 10) / 10 // half away from zero
    return width >= 0.5 && width <= 30 ? null : 'invalidWidth'
  })
  if ('error' in r) return r
  const strokes = r.idx.filter((i) => (r.page.elements[i] as El).type === 'stroke')
  if (strokes.length === 0) return { note, inverse: null }
  const before = strokes.map((i) => structuredClone(r.page.elements[i]))
  for (const i of strokes) {
    const el = r.page.elements[i] as El
    // Each stroke is clamped to its own tool's range (spec/ops.md).
    if (color) el.color = op.color
    else if (el.tool as string in PEN_WIDTH) el.width = Math.min(PEN_WIDTH[el.tool as PenTool].max, Math.max(PEN_WIDTH[el.tool as PenTool].min, width)) // an unknown tool keeps its width (brush-kinds.md)
  }
  touch(r.page, ctx)
  return { note: next, inverse: { op: 'replaceElements', pageId: op.pageId, elements: before } }
}

// spec/link.md: the selected elements and every element of a link they are in.
function setLink(note: Note, op: Op, ctx: Ctx): OpResult {
  const next = structuredClone(note)
  const to = op.link === null ? null : linkTarget(op.link)
  const r = select(next, op, () =>
    op.link === null || (to && ('url' in to || next.pages.some((p) => p.id === to.page))) ? null : 'invalidLink')
  if ('error' in r) return r
  const picked = new Set(r.idx.map((i) => r.page.elements[i] as El))
  const links = new Set([...picked].map((e) => linkOf(e)?.id))
  const els = (r.page.elements as El[]).filter((e) => {
    const id = linkOf(e)?.id
    return (picked.has(e) || (id !== undefined && links.has(id))) && (to !== null || 'link' in e)
  })
  if (els.length === 0) return { note, inverse: null }
  const before = structuredClone(els)
  for (const e of els) {
    if (to) e.link = { id: ctx.ids![0], ...to }
    else delete e.link
  }
  touch(r.page, ctx)
  return { note: next, inverse: { op: 'replaceElements', pageId: op.pageId, elements: before } }
}

function deleteOp(note: Note, op: Op, ctx: Ctx): OpResult {
  const next = structuredClone(note)
  const r = select(next, op, () => null)
  if ('error' in r) return r
  const items = r.idx.map((index) => ({ index, element: noHeight(r.page.elements[index] as El) }))
  for (const i of [...r.idx].reverse()) r.page.elements.splice(i, 1)
  touch(r.page, ctx)
  return { note: next, inverse: { op: 'insertElements', pageId: op.pageId, items } }
}

// Inverse-only: puts elements back at their indices, in the given order.
// With `removeIds` those elements go first (elementNotFound before duplicateId); the inverse then removes the inserted ids again.
function insertElements(note: Note, op: Op, ctx: Ctx): OpResult {
  const next = structuredClone(note)
  const page = findPage(next, op.pageId)
  if (!page) return { error: 'pageNotFound' }
  const items = structuredClone((op.items as { index: unknown; element: El }[]) ?? [])
  const withRemoval = Array.isArray(op.removeIds)
  const removed: { index: number; element: El }[] = []
  if (withRemoval) {
    const ids = new Set(op.removeIds as unknown[])
    const have = new Set(page.elements.map(elId))
    if (![...ids].every((i) => have.has(i))) return { error: 'elementNotFound' }
    page.elements.forEach((e, index) => ids.has(elId(e)) && removed.push({ index, element: e as El }))
    page.elements = page.elements.filter((e) => !ids.has(elId(e)))
  }
  const seen = new Set(page.elements.map(elId))
  for (const it of items) if (seen.size === seen.add(it.element.id).size) return { error: 'duplicateId' }
  for (const it of items) {
    const i = it.index
    if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i > page.elements.length) return { error: 'indexOutOfRange' }
    page.elements.splice(i, 0, it.element)
  }
  touch(page, ctx)
  const ids = items.map((it) => it.element.id)
  return {
    note: next,
    inverse: withRemoval ? { op: 'insertElements', pageId: op.pageId, removeIds: ids, items: removed } : { op: 'delete', pageId: op.pageId, ids },
  }
}

// ---- eraser (spec/erase.md) ----
export const ERASER_MIN = 2
export const ERASER_MAX = 40
type Pt = readonly number[]
const EPS = 1e-9

function segDist(a: Pt, b: Pt, p: Pt): number {
  const dx = b[0]! - a[0]!, dy = b[1]! - a[1]!, l2 = dx * dx + dy * dy
  const t = l2 ? Math.max(0, Math.min(1, ((p[0]! - a[0]!) * dx + (p[1]! - a[1]!) * dy) / l2)) : 0
  return Math.hypot(p[0]! - (a[0]! + t * dx), p[1]! - (a[1]! + t * dy))
}
const cross = (o: Pt, a: Pt, b: Pt) => (a[0]! - o[0]!) * (b[1]! - o[1]!) - (a[1]! - o[1]!) * (b[0]! - o[0]!)
function segSegDist(a: Pt, b: Pt, c: Pt, d: Pt): number {
  const d1 = cross(a, b, c), d2 = cross(a, b, d), d3 = cross(c, d, a), d4 = cross(c, d, b)
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0
  return Math.min(segDist(a, b, c), segDist(a, b, d), segDist(c, d, a), segDist(c, d, b))
}

/**
 * What an eraser path does to a page: the touched strokes (page index) and, for each, its pieces (point lists, in point order).
 * Pure; the width is already validated. `eraseOp` and the live preview both use it, so they cannot differ.
 */
export function erasePieces(page: Page, path: readonly Pt[], width: number): { index: number; pieces: number[][][] }[] {
  const r0 = width / 2 + EPS
  const pathDist = (p: Pt) => {
    if (path.length === 1) return Math.hypot(p[0]! - path[0]![0]!, p[1]! - path[0]![1]!)
    let m = Infinity
    for (let i = 1; i < path.length; i++) m = Math.min(m, segDist(path[i - 1]!, path[i]!, p))
    return m
  }
  const pathSeg = (a: Pt, b: Pt) => {
    if (path.length === 1) return segDist(a, b, path[0]!)
    let m = Infinity
    for (let i = 1; i < path.length; i++) m = Math.min(m, segSegDist(a, b, path[i - 1]!, path[i]!))
    return m
  }
  const out: { index: number; pieces: number[][][] }[] = []
  // A stroke whose box is farther than r from the path's box cannot be touched (keeps the live preview cheap).
  let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity]
  for (const p of path) [x0, x1, y0, y1] = [Math.min(x0, p[0]!), Math.max(x1, p[0]!), Math.min(y0, p[1]!), Math.max(y1, p[1]!)]
  ;[x0, x1, y0, y1] = [x0 - r0, x1 + r0, y0 - r0, y1 + r0]
  const hid = hiddenTest(page) // an element on a hidden layer is not hit
  page.elements.forEach((e, index) => {
    const el = e as El
    if (hid?.(el)) return
    // A fill goes whole when an eraser point is inside it (spec/fill.md); it never splits.
    if (el.type === 'fill') return void (path.some((p) => fillHit(el, [p[0]!, p[1]!])) && out.push({ index, pieces: [] }))
    if (el.type !== 'stroke') return
    const tape = el.tool === 'tape'
    const r = tapeReach(el, r0)
    // Reject by the stored points' box first (corners bound the dense ring), before any shapePoints rebuild.
    const raw = (el.points as number[][] | undefined) ?? []
    if (raw.length > 0) {
      const bb = boxOf(raw)
      if (!(bb[0] <= x1 + (r - r0) && bb[1] >= x0 - (r - r0) && bb[2] <= y1 + (r - r0) && bb[3] >= y0 - (r - r0))) return
    }
    const pts = erasePoints(el)
    const erased = pts.map((p) => pathDist(p) <= r)
    const cut = pts.slice(1).map((p, i) => pathSeg(pts[i]!, p) <= r)
    if (!erased.some(Boolean) && !cut.some(Boolean)) return
    out.push({ index, pieces: tape ? [] : piecesOf(pts, erased, cut) }) // a tape is removed whole, never split
  })
  return out
}

/** The points an eraser cuts: a shape stroke stores only its corners, so it is cut along its dense points (spec shape.md). */
const erasePoints = (el: El): number[][] => (isKnownShape(el.shape) ? shapePoints(el.shape)! : (el.points as number[][] | undefined) ?? [])

/** The reach of an eraser of radius `r` on `el`: a tape is touched by its whole band (center line + width / 2). */
const tapeReach = (el: El, r: number): number => (el.tool === 'tape' && typeof el.width === 'number' ? r + el.width / 2 : r)

/** The stroke's surviving point runs (>= 2 points) given which points are erased and which segments are cut. */
function piecesOf(pts: number[][], erased: readonly boolean[], cut: readonly boolean[]): number[][][] {
  const pieces: number[][][] = []
  let cur: number[][] = []
  const flush = () => {
    if (cur.length > 1) pieces.push(cur)
    cur = []
  }
  pts.forEach((p, i) => {
    if (erased[i]) return flush()
    if (i > 0 && cut[i - 1]) flush()
    cur.push(p)
  })
  flush()
  return pieces
}

// [minX, maxX, minY, maxY] by plain loop (no Math.min(...spread) on big arrays).
function boxOf(pts: number[][]): [number, number, number, number] {
  let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity
  for (const p of pts) {
    if (p[0]! < a) a = p[0]!
    if (p[0]! > b) b = p[0]!
    if (p[1]! < c) c = p[1]!
    if (p[1]! > d) d = p[1]!
  }
  return [a, b, c, d]
}

/**
 * Incremental eraser (story 15.8): feed path points one by one; only the new segment is tested, against strokes whose cached box it can reach.
 * `erased`/`cut` flags only ever turn on (min over segments <= r == any segment <= r), so `targets()` equals `eraseTargets` of the whole path.
 * Bound to one page object: a changed page needs a new scan.
 */
export class EraseScan {
  private readonly r: number
  private boxes: ([number, number, number, number] | null)[] = []
  private dense: (number[][] | undefined)[] = []
  private hit = new Map<number, { erased: boolean[]; cut: boolean[]; els: Page['elements'] }>()
  private last: Pt | null = null
  private cache: { elements: Page['elements']; fadeIds: Set<string> } | null = null
  private readonly hid: ((e: unknown) => boolean) | null
  constructor(readonly page: Page, width: number, readonly partial: boolean) {
    this.hid = hiddenTest(page)
    this.r = width / 2 + EPS
  }

  /** The next point starts a new path: no segment joins it to the one before. */
  lift(): void {
    this.last = null
  }

  push(p: Pt): void {
    const q = this.last
    this.last = p
    const { r: r0 } = this
    const [sx0, sx1, sy0, sy1] = q ? [Math.min(q[0]!, p[0]!) - r0, Math.max(q[0]!, p[0]!) + r0, Math.min(q[1]!, p[1]!) - r0, Math.max(q[1]!, p[1]!) + r0] : [p[0]! - r0, p[0]! + r0, p[1]! - r0, p[1]! + r0]
    const els = this.page.elements
    for (let index = 0; index < els.length; index++) {
      const el = els[index] as El
      if (this.hid?.(el)) continue
      if (el.type === 'fill') {
        if (!this.hit.has(index) && fillHit(el, [p[0]!, p[1]!])) {
          this.hit.set(index, { erased: [], cut: [], els: EMPTY })
          this.cache = null
        }
        continue
      }
      if (el.type !== 'stroke') continue
      const pts = (this.dense[index] ??= erasePoints(el))
      if (pts.length === 0) continue
      const bb = (this.boxes[index] ??= boxOf(pts))
      const r = tapeReach(el, r0)
      const m = r - r0
      if (!(bb[0] <= sx1 + m && bb[1] >= sx0 - m && bb[2] <= sy1 + m && bb[3] >= sy0 - m)) continue
      let st = this.hit.get(index)
      let changed = false
      const flags = () => (st ??= { erased: pts.map(() => false), cut: pts.slice(1).map(() => false), els: [] })
      for (let i = 0; i < pts.length; i++) {
        const d = q ? segDist(q, p, pts[i]!) : Math.hypot(pts[i]![0]! - p[0]!, pts[i]![1]! - p[1]!)
        if (d <= r && !(st?.erased[i])) (flags().erased[i] = true), (changed = true)
        if (i > 0 && !(st?.cut[i - 1])) {
          const c = q ? segSegDist(pts[i - 1]!, pts[i]!, q, p) : segDist(pts[i - 1]!, pts[i]!, p)
          if (c <= r) (flags().cut[i - 1] = true), (changed = true)
        }
      }
      if (changed && st) {
        this.hit.set(index, st)
        st.els = []
        this.cache = null
      }
    }
  }

  /** Same shape as `eraseTargets`; the array and the piece objects of unchanged strokes are reused between calls. */
  targets(): { elements: Page['elements']; fadeIds: Set<string> } {
    if (this.cache) return this.cache
    const fadeIds = new Set<string>()
    const elements: Page['elements'] = []
    this.page.elements.forEach((e, index) => {
      const st = this.hit.get(index)
      elements.push(e)
      if (!st) return
      const id = (e as El).id as string
      fadeIds.add(id)
      if (!this.partial || (e as El).tool === 'tape' || (e as El).type === 'fill') return
      if (st.els.length === 0) {
        const pieces = piecesOf(erasePoints(e as El), st.erased, st.cut)
        st.els = pieces.map((points, j) => ({ ...(plainClone(e) as object), id: `${id}~${j}`, points }) as unknown as Page['elements'][number])
        if (st.els.length === 0) st.els = EMPTY
      }
      if (st.els !== EMPTY) elements.push(...st.els)
    })
    return (this.cache = { elements, fadeIds })
  }
}
const EMPTY: Page['elements'] = []

/** The page's elements after the erase: a touched stroke is gone (stroke mode) or replaced in place by its pieces; `idOf` names piece `j` of `orig`. */
export function erasedElements(page: Page, hits: ReturnType<typeof erasePieces>, partial: boolean, idOf: (orig: El, j: number) => string): Page['elements'] {
  const byIndex = new Map(hits.map((h) => [h.index, h.pieces]))
  return page.elements.flatMap((e, index) => {
    const pieces = byIndex.get(index)
    if (!pieces) return [e]
    if (!partial) return []
    return pieces.map((points, j) => ({ ...(plainClone(e) as object), id: idOf(e as El, j), points }) as unknown as Page['elements'][number])
  })
}

/**
 * The live eraser preview of `page`: the elements with every struck stroke kept in place (its id in `fadeIds`, drawn translucent) and, in partial mode, its surviving pieces right after it (opaque).
 * Same `erasePieces` as the commit, so the preview cannot differ from the result. `EraseScan` is the incremental version the writer uses.
 */
export function eraseTargets(page: Page, path: readonly Pt[], width: number, partial: boolean): { elements: Page['elements']; fadeIds: Set<string> } {
  const hits = erasePieces(page, path, width)
  const byIndex = new Map(hits.map((h) => [h.index, h.pieces]))
  const fadeIds = new Set<string>()
  const elements = page.elements.flatMap((e, index) => {
    const pieces = byIndex.get(index)
    if (!pieces) return [e]
    fadeIds.add((e as El).id as string)
    if (!partial) return [e]
    return [e, ...pieces.map((points, j) => ({ ...(plainClone(e) as object), id: `${(e as El).id as string}~${j}`, points }) as unknown as Page['elements'][number])]
  })
  return { elements, fadeIds }
}

function eraseOp(note: Note, op: Op, ctx: Ctx): OpResult {
  const next = structuredClone(note)
  const page = findPage(next, op.pageId)
  if (!page) return { error: 'pageNotFound' }
  const path = op.path as number[][]
  if (!Array.isArray(path) || path.length === 0) return { error: 'emptyPath' }
  const w = op.width
  const width = typeof w === 'number' && Number.isFinite(w) && Math.abs(w) <= 1000 ? Math.sign(w) * Math.round(Math.abs(w) * 10) / 10 : NaN
  if (!(width >= ERASER_MIN && width <= ERASER_MAX)) return { error: 'invalidEraserWidth' }
  const hits = erasePieces(page, path, width)
  if (hits.length === 0) return { note, inverse: null }
  const partial = op.op === 'erasePartial'
  const items = hits.map((h) => ({ index: h.index, element: structuredClone(page.elements[h.index]) as El }))
  const newIds: string[] = []
  page.elements = erasedElements(page, hits, partial, () => {
    const id = ctx.ids![newIds.length]!
    newIds.push(id)
    return id
  })
  touch(page, ctx)
  return { note: next, inverse: { op: 'insertElements', pageId: op.pageId, ...(partial ? { removeIds: newIds } : {}), items } }
}

// paste: copies with new ids, centered, nudged off equal boxes.
function paste(note: Note, op: Op, ctx: Ctx): OpResult {
  const next = structuredClone(note)
  const page = findPage(next, op.pageId)
  if (!page) return { error: 'pageNotFound' }
  const src = (Array.isArray(op.elements) ? op.elements : []) as El[]
  if (src.length === 0) return { error: 'emptySelection' }
  const copies = src.map((e, i) => ({ ...noHeight(structuredClone(e)), id: ctx.ids![i] }) as El)
  regroupLinks(copies)
  // A sticky's children get new ids too, after those of the elements.
  let nextId = src.length
  for (const c of copies) if (isValidSticky(c)) for (const k of c.elements) (k as { id: string }).id = ctx.ids![nextId++]!
  let dx = 0, dy = 0
  const c = (op.target as { center?: [number, number] } | undefined)?.center
  const union = selectionBounds(copies)
  if (c && union) {
    dx = c[0] - (union.left + union.right) / 2
    dy = c[1] - (union.top + union.bottom) / 2
  }
  const key = (e: El) => {
    const b = selectionBounds([e])
    return b ? [b.left, b.top, b.right, b.bottom].map(round2).join() : null
  }
  const taken = new Set(page.elements.map((e) => key(e as El)))
  const shifted = (sx: number, sy: number) =>
    copies.map((s) => {
      const e = structuredClone(s)
      if (e.type === 'fill') {
        for (const l of (e.path as number[][][] | undefined) ?? []) {
          for (const p of l) {
            p[0] = round2(p[0]! + sx)
            p[1] = round2(p[1]! + sy)
          }
        }
      } else if (e.type === 'stroke') {
        for (const p of (e.points as number[][] | undefined) ?? []) {
          p[0] = round2(p[0]! + sx)
          p[1] = round2(p[1]! + sy)
        }
      } else if (selectionBounds([e])) {
        e.x = round2((e.x as number) + sx)
        e.y = round2((e.y as number) + sy)
      }
      return e
    })
  let out = shifted(dx, dy)
  for (let k = 1; k <= 20; k++) {
    if (!out.some((e) => { const m = key(e); return m !== null && taken.has(m) })) break
    out = shifted(dx + 12 * k, dy + 12 * k)
  }
  page.elements.push(...(out as unknown as Page['elements']))
  touch(page, ctx)
  return { note: next, inverse: { op: 'delete', pageId: op.pageId, ids: out.map((e) => e.id) } }
}

// ---- text box operations (spec/ops.md "Text box operations") ----

const widthOk = (w: unknown) => typeof w === 'number' && Number.isFinite(w) && round2(w) >= WIDTH_MIN

function createTextBox(note: Note, op: Op, ctx: Ctx): OpResult {
  const next = structuredClone(note)
  const page = findPage(next, op.pageId)
  if (!page) return { error: 'pageNotFound' }
  if (!widthOk(op.width)) return { error: 'invalidWidth' }
  const runs = op.runs === undefined ? [] : op.runs
  if (!validRuns(runs)) return { error: 'invalidRuns' }
  const text = normalizeNewlines(op.text as string)
  if (isBlankText(text)) return { note, inverse: null }
  const id = ctx.ids![0]!
  page.elements.push({
    id, type: 'text', x: round2(op.x as number), y: round2(op.y as number), width: round2(op.width as number), rotation: 0,
    text, runs: normalizeRuns(runs as unknown[], cpLen(text)),
    size: SIZE_DEFAULT, color: COLOR_DEFAULT, bold: false, italic: false,
  })
  touch(page, ctx)
  return { note: next, inverse: { op: 'delete', pageId: op.pageId, ids: [id] } }
}

// editText and setTextBoxWidth share the error order and the lookup.
function editText(note: Note, op: Op, ctx: Ctx): OpResult {
  const width = op.op === 'setTextBoxWidth'
  const next = structuredClone(note)
  const page = findPage(next, op.pageId)
  if (!page) return { error: 'pageNotFound' }
  if (width ? !widthOk(op.width) : !validRuns(op.runs)) return { error: width ? 'invalidWidth' : 'invalidRuns' }
  const index = page.elements.findIndex((e) => elId(e) === op.id)
  if (index < 0) return { error: 'elementNotFound' }
  const e = page.elements[index] as El
  if (e.type !== 'text') return { error: 'notTextBox' }
  const before = structuredClone(e)
  delete before.height
  delete e.height
  touch(page, ctx)
  if (width) {
    e.width = round2(op.width as number)
  } else {
    const text = normalizeNewlines(op.text as string)
    if (isBlankText(text)) {
      page.elements.splice(index, 1)
      return { note: next, inverse: { op: 'insertElements', pageId: op.pageId, items: [{ index, element: before }] } }
    }
    e.text = text
    e.runs = normalizeRuns(op.runs as unknown[], cpLen(text))
  }
  return { note: next, inverse: { op: 'replaceElements', pageId: op.pageId, elements: [before] } }
}

// spec/ops.md ops.insertImage: the bytes are the caller's business (already stored).
function insertImage(note: Note, op: Op, ctx: Ctx): OpResult {
  const next = structuredClone(note)
  const page = findPage(next, op.pageId)
  if (!page) return { error: 'pageNotFound' }
  const px = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= 1
  const side = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && round2(v) >= 1
  const fin = (v: unknown) => typeof v === 'number' && Number.isFinite(v)
  if (!px(op.pxWidth) || !px(op.pxHeight) || !side(op.width) || !side(op.height) || !fin(op.x) || !fin(op.y)) return { error: 'invalidSize' }
  if (!isAssetHash(op.asset)) return { error: 'invalidAsset' }
  if (op.ext !== 'jpg' && op.ext !== 'png' && op.ext !== 'webp') return { error: 'unsupportedExt' }
  const id = ctx.ids![0]!
  page.elements.push({
    id, type: 'image', x: round2(op.x as number), y: round2(op.y as number), width: round2(op.width as number), height: round2(op.height as number),
    rotation: 0, asset: op.asset, ext: op.ext, pxWidth: op.pxWidth, pxHeight: op.pxHeight,
  } as unknown as Page['elements'][number])
  touch(page, ctx)
  return { note: next, inverse: { op: 'delete', pageId: op.pageId, ids: [id] } }
}

// ---- sticky note operations (spec/sticky.md) ----

function createSticky(note: Note, op: Op, ctx: Ctx): OpResult {
  const next = structuredClone(note)
  const page = findPage(next, op.pageId)
  if (!page) return { error: 'pageNotFound' }
  const s = structuredClone(op.sticky) as Sticky
  if (typeof s !== 'object' || s === null) return { error: 'badValue' }
  roundSticky(s)
  if (!isValidSticky(s) || !s.elements.every(isStickyChild)) return { error: 'badValue' }
  if (page.elements.some((e) => elId(e) === s.id) || new Set(s.elements.map(elId)).size !== s.elements.length) return { error: 'duplicateId' }
  let index = page.elements.length
  if ('index' in op) {
    const i = op.index
    if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i > index) return { error: 'indexOutOfRange' }
    index = i
  }
  page.elements.splice(index, 0, s)
  touch(page, ctx)
  return { note: next, inverse: { op: 'removeStroke', pageId: op.pageId, strokeId: s.id } }
}

const findSticky = (page: Page, id: unknown) => page.elements.find((e): e is Sticky => elId(e) === id && isValidSticky(e))

function editSticky(note: Note, op: Op, ctx: Ctx): OpResult {
  const next = structuredClone(note)
  const page = findPage(next, op.pageId)
  if (!page) return { error: 'pageNotFound' }
  const s = findSticky(page, op.stickyId)
  if (!s) return { error: 'stickyNotFound' }
  const change: Record<string, unknown> = {}
  for (const k of ['x', 'y', 'width', 'height']) {
    if (!(k in op)) continue
    const v = op[k]
    if (typeof v !== 'number' || !Number.isFinite(v)) return { error: 'badValue' }
    const r = round2(v)
    if ((k === 'width' || k === 'height') && r < STICKY_MIN) return { error: 'badValue' }
    change[k] = r
  }
  if ('color' in op) {
    if (typeof op.color !== 'string' || !/^#[0-9a-f]{6}$/.test(op.color)) return { error: 'badValue' }
    change.color = op.color
  }
  const keys = Object.keys(change).filter((k) => s[k] !== change[k])
  if (keys.length === 0) return { note, inverse: null }
  const inverse: Op = { op: 'editSticky', pageId: op.pageId, stickyId: op.stickyId }
  for (const k of keys) {
    inverse[k] = s[k]
    s[k] = change[k]
  }
  touch(page, ctx)
  return { note: next, inverse }
}

const STICKY_INNER_OPS = [
  'addStroke', 'removeStroke', 'eraseStrokes', 'erasePartial', 'createTextBox', 'editText', 'setTextBoxWidth', 'delete',
  'insertElements', 'replaceElements', // inverses of the above
]

// Not allowed in a sticky, or would put a fill, image or sticky into one. Unknown element types pass so that undo can restore a kept child.
function badInner(op: Op): boolean {
  const banned = (e: unknown) => ['fill', 'image', 'sticky'].includes((e as { type?: string } | null | undefined)?.type!)
  return (
    !STICKY_INNER_OPS.includes(op.op) ||
    banned(op.stroke) ||
    (Array.isArray(op.items) && op.items.some((i) => banned((i as { element?: unknown } | null)?.element))) ||
    (Array.isArray(op.elements) && op.elements.some(banned))
  )
}

function inSticky(note: Note, op: Op, ctx: Ctx): OpResult {
  const next = structuredClone(note)
  const page = findPage(next, op.pageId)
  if (!page) return { error: 'pageNotFound' }
  const s = findSticky(page, op.stickyId)
  if (!s) return { error: 'stickyNotFound' }
  const raw = op.inner as Op | null | undefined
  if (typeof raw !== 'object' || raw === null || badInner(raw)) return { error: 'badValue' }
  const inner: Op = { ...raw, pageId: page.id }
  delete inner.layerId
  // The inner op runs on a page that holds only the sticky's elements.
  const virtual: Page = { ...page, elements: s.elements }
  delete virtual.layers
  const r = applyOpInner({ ...next, pages: [virtual] }, inner, ctx)
  if ('error' in r) return r
  if (!r.inverse) return { note, inverse: null }
  // An undo that could not run (an eraser on a kept fill) refuses the op.
  if (badInner(r.inverse)) return { error: 'badValue' }
  s.elements = r.note.pages[0]!.elements as Sticky['elements']
  touch(page, ctx)
  return { note: next, inverse: { op: 'inSticky', pageId: op.pageId, stickyId: op.stickyId, inner: r.inverse } }
}
