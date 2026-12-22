// The writing surface of one open note: pointer input -> addStroke ops on a
// History -> serial saves, and the canvas that shows the page (with its zoom
// and pan view). No React here.
import { stabilizePoints } from '../../model/brushAdvanced'
import { newId } from '../../model/ids'
import { fillPathToPage, fillPick, fillRegion } from '../../model/fillRegion'
import { HOLD_DISTANCE, HOLD_MS, lineSnapEnd, straightenActive } from '../../model/straighten'
import { getStraighten } from '../../storage/straighten'
import { pageOutOfBounds } from '../../model/pageBounds'
import { isPdfBackground, pdfLinkHit } from '../../model/pdfRules'
import { TAPE_TAP_SLOP, isTapeTap, tapeAt } from '../../model/tapeHit'
import { strokeOutlineFor } from '../../render/strokeOutline'
import { handlePoint, holdResize, isKnownShape, recognizeTilted, shapeCorners, shapeFromDrag, shapeResize, shapeRotate, type Shape, type ShapeKind } from '../../model/shape'
import { round2 } from '../../model/number'
import { elementClipboard } from '../../model/elementClipboard'
import { isTextBox, selectLasso, selectRect, selectTap, selectionBounds, selectionFrame, type Bounds, type El } from '../../model/select'
import { cpIndex, formatAt, formatRange, retextRuns, type TextFormat } from '../../model/textEdit'
import { COLOR_DEFAULT, SIZE_DEFAULT, WIDTH_MIN, cpLen, isBlankText, layoutText, normalizeNewlines, normalizeRuns, textHeight, type Run } from '../../model/textLayout'
import { imageInitialSize } from '../../model/imageRules'
import type { ImageHost } from '../../render/imageHost'
import { type EraserMode } from '../../storage/eraserSettings'
import type { LastView } from '../../storage/lastView'
import { LASER_COLORS, type LaserSettings } from '../../storage/laserSettings'
import { LaserTrail, paintLaser } from './laser'
import { isValidSticky, type Sticky } from '../../model/note'
import { STICKY_DEFAULT_COLOR, STICKY_HIT_PX, eraseRunsOp, outsideRuns, pasteIdCount, stickyCovers, stickyCreateAt, stickyDrag, stickyHit, stickyMoreCenter, stickyRect, stickyTextBox, stickyUnder, type StickyPart, type StickyRect } from '../../model/sticky'
import { ERASER_RANGE, TEXT_RANGE, getGestures, getOneFingerScroll, getToolSizes } from '../../storage/gestures'
import { gesturesAxis, gesturesTwoFinger, gesturesValue, gesturesDoubleTap, type GestureId, type TwoFingerMode } from '../../model/gestures'
import { brushResolve } from '../../model/brush'
import { EraseScan, applyOp, erasePieces } from '../../ops/ops'
import { linkHit, linkOf, type LinkTo } from '../../model/link'
import { type Layer, onlyLayer, pageLayers, shownElements } from '../../model/layers'
import { ROTATE_GAP, paintSelection, selectionColors } from '../../render/selectionPainter'
import type { Op } from '../../ops/ops'
import type { Page, Stroke } from '../../model/note'
import { PEN_WIDTH, defaultShapePen, type Pen } from '../../model/pen'
import { type History, touched } from '../../ops/history'
import type { Note } from '../../model/note'
import { canvasMode } from '../../model/canvasRules'
import { type ResolveResult, resolveConflict } from '../../ops/resolveConflict'
import { commitMerge } from '../../sync/commitMerge'
import { sidecarKey } from '../../sync/conflicts'
import { type Conflict, type MergeCtx, type RequeueResult, type Sidecar, mergeRequeue } from '../../sync/merge'
import {
  clampScale,
  clampViewport,
  fitHeightViewport,
  fitPageViewport,
  ZOOM_MIN,
  fitWidthViewport,
  paintPage,
  selectionMatrix,
  type Affine,
  eraserPreviewOpacity,
  scrollMetrics,
  StrokePathCache,
  toPage,
  snapScale,
  zoomAbout,
  type PageViewport,
  type Thumb,
  type ViewInsets,
} from '../../render/pagePainter'
import { PAGE_GAP, TURN_MS, WheelLock, easeOutCurve, layoutSlots, nearestUnit, pageSnap, turnOffset, type AxisUnit, type Unit } from '../../render/viewLayout'
import { DEFAULT_VIEW, effectiveView, type PageViewMode } from '../../storage/viewMode'
import type { NoteStore } from '../../storage/noteStore'
import { SaveQueue, markUnsaved, trackSave } from '../../storage/saveQueue'

export type WriterMessage =
  | 'saveFailed'
  | 'strokeNotAdded'
  | 'fillFailed'
  | 'fillSimplified'
  | 'eyedropperTransparent'
  | 'historyNotApplied'
  | 'imageTooLarge'
  | 'imageConverted'
  | 'imageConvertFailed'
  | 'imageUnsupported'
  | 'imageUnreadable'
  | 'imageStoreFailed'
  | 'exportPngTooLarge'
  | 'exportPngFailed'
  | 'linkNotInNote'
  | 'linkOpenFailed'

/** `ox`, `oy`: where the page of the stroke starts in the continuous scroll; `points` are in that page's coordinates. */
/** Line straightening state of one stroke (pen-feel.md pen.straighten): `anchor` is the still-detection anchor, `dead` once a second pointer came. */
type Hold = { /** A recognized shape shown while held (shape.recognizeTilted) and following the pen (shape.holdResize): `shape0` as recognized, `p0` the pen then; `flash` briefly thickens it. */ shape?: Shape; shape0?: Shape; p0?: number[]; flash?: boolean; anchor: number[] | null; timer: ReturnType<typeof setTimeout> | undefined; active: boolean; dead: boolean }
type Drawing = { line?: boolean; /** Shape tool: the kind being dragged, and whether Shift locks the ratio. */ shape?: string; lock?: boolean; /** The sticky the stroke is in; `points` and `ox`, `oy` are then of it. */ sticky?: string;  id: number; strokeId: string; type: string; t0: number; points: number[][]; pageId: string; ox: number; oy: number; hold?: Hold }
const POINTER_TYPES = ['pen', 'mouse', 'touch']
/** A second finger this soon after the first turns the stroke into a gesture. */
const SECOND_FINGER_MS = 150
const ANIMATION_MS = 150
const WHEEL_ZOOM = 0.002
export const ZOOM_STEP = 1.25
export const ARROW_STEP = 40
/** Scrolling this far past an end adds a page (Story 6.5, tune by use). */
export { PAGE_GAP }

export type FitMode = 'width' | 'page' | 'free'
// Who owns the pointers: nobody, a touch stroke, a touch outside the page, a
// two-finger gesture, fingers to ignore until all lift, a pen/mouse, a pan drag.
type Mode = 'none' | 'stroke' | 'idle' | 'gesture' | 'ignored' | 'pen' | 'pan' | 'lasso' | 'xform' | 'erase' | 'laser' | 'sticky'
type PickState = { pointer: number; sx: number; sy: number; scale: number; w: number; h: number; px: Uint8Array | null; loaded: Promise<void>; x: number; y: number }
export type Tool = 'pen' | 'eraser' | 'lasso' | 'text' | 'shape' | 'fill' | 'pick' | 'laser' | 'sticky'
/** A sticky's ⋯ button on screen, canvas CSS px (its centre). */
export type StickyNode = { pageId: string; id: string; x: number; y: number }
/** A press on a sticky's band, corner or ⋯: `from` is the press in document coordinates, (x, y) in client px. */
type StickyPress = { pointer: number; pageId: string; sticky: Sticky; part: StickyPart; from: [number, number]; x: number; y: number; rect: StickyRect; moved: boolean }
/** What a size/opacity gesture changes (spec/gestures.md gestures.value targets); `value` is the number the editor writes. */
export type GestureValue = { target: 'penWidth' | 'opacity' | 'eraser' | 'text'; value: number }
type GestureTarget = { target: GestureValue['target']; start: number; lo: number; hi: number; step: number }
/** An eraser gesture: one press to release is one operation. `path` is in the coordinates of the page it started on; `preview` is that page's elements with the struck strokes marked (drawn translucent). */
type Erase = { id: number; type: string; temporary: boolean; pageId: string | null; ox: number; oy: number; path: number[][]; scan: EraseScan | null; scanned: number; preview: ReturnType<EraseScan['targets']> | null; src: Page | null; /** The sticky it erases in (`path`, `ox`, `oy` are of it); none: the page, around its stickies. */ sticky?: string }
/** What an eraser gesture did: `touched` is false when it hit no stroke; `temporary` is a pen-button erase under another tool. */
export type ErasedInfo = { pointerType: string; touched: boolean; temporary: boolean }
/** A press and release this close together (ms) and this near (CSS px) are a double click. */
const DOUBLE_MS = 450
const DOUBLE_SLOP = 8
const TAP_SLOP = 10 // a tap that travels farther is not a tap (as the Android client)
/** A text box being edited (Story 4.10). `el` holds the box without its text and runs; `before` is the stored content of an existing box. */
type Edit = {
  pageId: string
  /** The sticky the box is in; `el.x`, `el.y` are then relative to it. */
  sticky?: string
  id: string
  isNew: boolean
  el: El
  text: string
  runs: Run[]
  before: { text: string; runs: Run[] } | null
  sel: [number, number]
  /** Format for the next typed text, set at a caret by the bar or Ctrl+B / Ctrl+I; dropped when the caret moves. */
  pending: { at: number; props: Record<string, unknown> } | null
}
/** What the editing overlay needs: the box on the canvas (CSS px), its content and the format at the selection. */
export type EditInfo = {
  id: string
  left: number
  top: number
  width: number
  height: number
  scale: number
  rotation: number
  text: string
  size: number
  /** The canvas size, for placing the bar. */
  w: number
  h: number
  format: TextFormat
}
/** A lasso drag or click: `path` is in document coordinates, `x`/`y` the client start (to tell a click from a drag). */
type Lasso = { id: number; shift: boolean; alt: boolean; x: number; y: number; moved: boolean; path: [number, number][] }
/** A drag shorter than this (CSS px) is a click. */
const CLICK_SLOP = 4
/** Smallest radius (CSS px) that hits a handle; a box smaller than this on both sides is grabbed inside first. */
const HANDLE_HIT = 24
const SMALL_BOX = 48
const MIN_SCALE = 0.05
/** Arrow-key nudges this close together are one undo step. */
const NUDGE_MS = 500
/** A selection drag: `start`/`cur` and `b` (the selection bounds) are in the coordinates of the selection's page. `corner`: 0 tl, 1 tr, 2 bl, 3 br; for `reshape` the handle: line 0/1, triangle 0..2, rect/circle 0 nw, 1 ne, 2 se, 3 sw, 4 rotate. */
type Xform = { id: number; kind: 'move' | 'scale' | 'rotate' | 'width' | 'reshape'; corner: number; slot: Slot; ids: string[]; b: Bounds; /** The turn of the selection frame in degrees; `b` is the frame's box, centered where the selection is. */ angle: number; start: [number, number]; cur: [number, number]; shift: boolean; down: { x: number; y: number; doc: [number, number]; shift: boolean; alt: boolean } }
/** The selection box in canvas CSS px, and the canvas size, for the floating menu. */
export type SelectionBox = { left: number; top: number; right: number; bottom: number; w: number; h: number; /** The selection holds a stroke ([색]/[두께] apply) and the width of the first one. */ strokes?: boolean; width?: number; /** A lone sticky is never resized or turned. */ fixed?: boolean; /** Only stickies: they are on no layer. */ stickiesOnly?: boolean; /** Where the (first) link of the selection goes. */ link?: LinkTo }

/** Where a followed link goes: a PDF page number, a page id of the note, or an address. */
export type LinkGoal = { page: number | string } | { uri: string }

const loneSticky = (els: readonly El[]) => els.length === 1 && els[0]!.type === 'sticky'

/** What a screen point (CSS px) grabs of the selection box `l,t,r,b`: its inside (move), the rotate handle or a corner (0 tl, 1 tr, 2 bl, 3 br). */
export function hitSelection(l: number, t: number, r: number, b: number, x: number, y: number): 'move' | 'rotate' | number | null {
  const inside = (pad: number) => x >= l - pad && x <= r + pad && y >= t - pad && y <= b + pad
  if (r - l < SMALL_BOX && b - t < SMALL_BOX && inside(6)) return 'move' // handles would cover it
  if (Math.hypot(x - (l + r) / 2, y - (t - ROTATE_GAP)) <= HANDLE_HIT) return 'rotate'
  let best = -1
  let bd = HANDLE_HIT
  for (const [i, [cx, cy]] of ([[l, t], [r, t], [l, b], [r, b]] as const).entries()) {
    const d = Math.hypot(x - cx, y - cy)
    if (d <= bd) {
      best = i
      bd = d
    }
  }
  if (best >= 0) return best
  return inside(0) ? 'move' : null
}
/** `page`: index of the current page (the one in view, or the one a page key moved to); `pages`: how many there are. */
export type TapeNode = { id: string; left: number; top: number; width: number; height: number; open: boolean }
export type ViewInfo = { scale: number; x: Thumb | null; y: Thumb | null; page: number; pages: number; /** Canvas view rotation in radians (display only). */ rot: number }
/** A page and where it starts in the document (see `layoutSlots`); `unit` is the group it is shown with. */
type Slot = { page: Page; x: number; y: number; unit: number }
export type ResolveApplied = Extract<ResolveResult, { result: 'resolved' }> & { used: string }

const clamp01 = (n: number) => Math.min(1, Math.max(0, n))

/** `[tilt, azimuth]` in degrees (spec/brush.md) of a pen event, or null when upright or not reported. */
export function penLean(e: Pick<PointerEvent, 'tiltX' | 'tiltY' | 'altitudeAngle' | 'azimuthAngle'>): [number, number] | null {
  const deg = 180 / Math.PI
  let tilt: number
  let az: number
  if (Number.isFinite(e.altitudeAngle) && Number.isFinite(e.azimuthAngle)) {
    tilt = 90 - e.altitudeAngle * deg
    az = e.azimuthAngle * deg
  } else {
    const tx = Math.tan((e.tiltX || 0) / deg)
    const ty = Math.tan((e.tiltY || 0) / deg)
    tilt = Math.atan(Math.hypot(tx, ty)) * deg
    az = Math.atan2(ty, tx) * deg
  }
  if (!(tilt > 0)) return null
  return [Math.min(90, tilt), ((az % 360) + 360) % 360]
}

export class Writer {
  private caches = new Map<string, StrokePathCache>() // one per page; a page off screen is not painted
  private queue: SaveQueue
  private canvas: HTMLCanvasElement | null = null
  private drawing: Drawing | null = null
  private erase: Erase | null = null
  private eraseFrame = 0
  /** The mouse or pen last moved over the canvas (not a finger): the eraser ring shows. */
  private ring = false
  private mode: Mode = 'none'
  private touches = new Map<number, { x: number; y: number }>() // client positions
  private firstId = -1
  private firstDown = 0
  private penId = -1
  private pan: { id: number; x: number; y: number } | null = null
  private gesture: { a: number; b: number; s0: number; d0: number; p0: [number, number]; f0: [number, number]; /** gestures.twoFinger, and the fingers at the start in client px. */ mode: TwoFingerMode; next: TwoFingerMode; a0: [number, number]; b0: [number, number]; v0: PageViewport; rot0: number } | null = null
  /** Three or four fingers landed together (spec/gestures.md): `start` is where each landed; `target` is set when a vertical axis locks on a size/opacity binding. */
  private multi: { n: number; start: Map<number, { x: number; y: number }>; axis: 'none' | 'horizontal' | 'vertical'; off: boolean; cancelled: boolean; target: GestureTarget | null; dy0: number; value: number } | null = null
  /** The size/opacity gesture shows `v` (live) and, with `final`, asks the editor to write it; null hides the text without writing. */
  onGestureValue: (v: GestureValue | null, final?: boolean) => void = () => {}
  /** The press of the finger that may be a first or second tap of a one-finger double tap, and the previous tap (spec/gestures.md). */
  private tap: { x: number; y: number; down: number; moved: boolean; onTarget: boolean } | null = null
  private tapPrev: { x: number; y: number; up: number } | null = null
  private hand = false
  private handUsed = false
  private viewport: PageViewport = { scale: 1, offsetX: 0, offsetY: 0 }
  /** Where the note was last looked at (spec page-view "Last place"); set before `attach`. */
  resumeAt: LastView | null = null
  /** The view made from `resumeAt`: while `viewport` is still this one, a new layout or document places it again. */
  private resumed: PageViewport | null = null
  private fitMode: FitMode = 'width'
  private wheelAsk: { shown: number; value: number } | null = null
  private laidOut = false
  private layoutKey = ''
  private ins: ViewInsets = { gap: 0, extraBottom: 0 }
  private anim: { from: PageViewport; to: PageViewport; t0: number; raf: number; turn: boolean; rot?: { from: number; to: number } } | null = null
  private wheelLock = new WheelLock()
  /** A finger or pen drag moved a turned view (it snaps when every contact is up): the unit it started on and its last speed along the axis. */
  private dragged: { unit: number; v: number; t: number } | null = null
  private cssW = 0
  private cssH = 0
  private dpr = 1
  private finalizing: Promise<void> | null = null
  private tool: Tool = 'pen'
  /** How the laser looks and behaves; set by the editor from the device setting. */
  laserSettings: LaserSettings = { mode: 'tracker', color: 'red' }
  /** The laser overlay (spec/laser.md): never `drawing`, an op or a save. */
  readonly laser = new LaserTrail(() => this.redraw())
  private laserId = -1
  private stickyPress: StickyPress | null = null
  /** A tap on a ⋯ button (or its keyboard button): the editor opens the bubble. */
  onStickyMenu: (pageId: string, id: string) => void = () => {}
  /** The ⋯ buttons on screen (for the keyboard/screen-reader buttons); called when they changed. */
  onStickies: (nodes: StickyNode[]) => void = () => {}
  private lastStickies = ''
  /** The kind the shape tool draws (spec shape.md `shape.fromDrag`). */
  shapeKind: ShapeKind = 'rect'
  /** The shape tool's own pen (spec/shape.md): used by a dragged shape; a held, recognized shape keeps the slot pen. */
  shapePen: Pen = defaultShapePen
  private edit: Edit | null = null
  private lastEdit = ''
  private lastTap: { t: number; x: number; y: number } | null = null
  /** Undo depth right after a one-point stroke: a double click on a text box takes that dot back. */
  private lastDot: number | null = null
  private lasso: Lasso | null = null
  private xform: Xform | null = null
  private nudgeRun: { key: string; depth: number; timer: ReturnType<typeof setTimeout> } | null = null
  private lastBox = ''
  /** Last pointer position over the canvas (client px), null once it left: where Ctrl+V pastes. */
  private pointer: { x: number; y: number } | null = null
  /** The images of this note (bytes, sync state, decoded pictures); none: image elements are grey boxes and nothing can be inserted. */
  images: ImageHost | null = null
  /** The way the pages are laid out; set by the editor from the device setting. */
  private storedView: PageViewMode = DEFAULT_VIEW
  /** The layout on screen: a phone shows 1 page; the stored value is kept. */
  private get isCanvas(): boolean {
    return canvasMode(this.history.note) === 'canvas'
  }

  /** A canvas never zooms out past its whole-canvas fit; a note down to ZOOM_MIN. */
  get minZoom(): number {
    if (!this.isCanvas || !this.page || !(this.cssW > 0 && this.cssH > 0)) return ZOOM_MIN
    const p = this.history.note.pages[0]!
    return fitPageViewport(this.cssW, this.cssH, p.width, p.height, this.ins, 0).scale
  }

  private get viewMode(): PageViewMode {
    if (this.isCanvas) return { pagination: 'scroll', direction: 'vertical', pages: 1 } // one fixed page
    return effectiveView(this.storedView, { w: globalThis.innerWidth, h: globalThis.innerHeight })
  }
  /** A pen is known on this device: one finger moves the view instead of writing. */
  penOnly = false
  /** The first pen pointer was seen (hover included). Called once. */
  onPenSeen: () => void = () => {}
  private penSeen = false
  /** Keep the aspect ratio when resizing (Shift flips it for one drag). UI state, not saved. */
  ratioLock = true
  /** Selection is UI state (never in the note): the page and the ids of its selected elements. */
  private selection: { pageId: string; ids: Set<string> } | null = null
  /** Padding and the room under the page's end; the editor knows the toolbar. */
  insets: () => ViewInsets = () => ({ gap: 0, extraBottom: 0 })
  /** Another tab holds the note: view, zoom and pan only (spec 2.13). */
  readOnly = false
  /** How the eraser works; set by the editor from the device setting. */
  eraserMode: EraserMode = 'stroke'
  /** An eraser gesture ended (after its operation, if any, is in the history). */
  onErased: (info: ErasedInfo) => void = () => {}
  /** Called with the number of selected elements whenever the selection changed. */
  onSelection: (n: number, kind?: 'line' | 'shape') => void = () => {}
  /** Called when the box the floating menu hangs on changed (null: no editable selection). */
  onBox: (b: SelectionBox | null) => void = () => {}
  /** Called when the text box being edited (or its place, content or format) changed; null when none. */
  onEdit: (i: EditInfo | null) => void = () => {}
  /** Answer tapes on screen with their box in canvas CSS px (for the keyboard/screen-reader buttons); called when it changed. */
  onTapes: (tapes: TapeNode[]) => void = () => {}
  /** Open answer tapes: screen state only, never in the note, ops or history (pen-kinds.md). Replaced, not edited. */
  private openTapes: ReadonlySet<string> = new Set()
  /** A press that began on a tape and may end as its toggle. */
  /** Paint bucket options (spec/fill.md): a device choice, not stored in the note. */
  fillTolerance = 16
  fillGap = 0
  /** The paint bucket's own color (spec/fill.md), `#rrggbb`: never the pen's. */
  fillColor = '#000000'
  /** The region source: the active layer's own elements, or everything visible (spec/layers.md, Story 37.10). */
  fillSource: 'active' | 'all' = 'all'
  private fillTap: { pointer: number; x: number; y: number; pageId: string; at: [number, number] } | null = null
  private filling = false
  /** The eyedropper press going on: the Light raster of its page (null until drawn, or when it failed) and the finger. */
  private pick: PickState | null = null
  /** The eyedropper press ended: the colour (lower-case #rrggbb), or null for a transparent spot or a failed read. The owner gives the colour to a tool and selects the earlier tool again (`tools.fillEyedropper`). */
  onPickEnd: (hex: string | null) => void = () => {}
  private tapeTap: { pointer: number; id: string; x: number; y: number; t: number } | null = null
  /** A press that began on a link and may end as following it. */
  private linkTap: { pointer: number; pageId: string; link: LinkGoal; x: number; y: number; t: number } | null = null
  /** A link on page `pageId` was tapped; the editor goes there or asks. */
  onLink: (pageId: string, link: LinkGoal) => void = () => {}
  private lastTapes = ''
  private tapeBox = new WeakMap<object, { left: number; top: number; right: number; bottom: number }>()
  /** Called whenever the view (scale, scrollbars) changed. */
  onView: (v: ViewInfo) => void = () => {}
  /** Someone tried to write or undo on a page with an unresolved conflict (Story 3.20). */
  onBlocked: () => void = () => {}
  /**
   * A page whose conflict was detected while a stroke was being drawn on it: the version on screen stays
   * the one the person was writing on (never saved); the stored note has the Drive version. Dropped with the editor.
   */
  private held: Page | null = null
  private strokeWaiters: ((pageId: string | null) => void)[] = []
  /** The page a page key moved to; it stays current until the person scrolls. */
  private forced: string | null = null // a page id

  constructor(
    readonly history: History,
    readonly store: NoteStore,
    private pen: () => Pen,
    private message: (m: WriterMessage) => void,
    private editedBy: () => string,
    private onChange: () => void = () => {},
  ) {
    this.queue = new SaveQueue(store, () => message('saveFailed'))
  }

  get leaving() {
    return this.finalizing !== null
  }

  /** Every page of the document (the held version stands in for its page), with its place. */
  private slots(): { list: Slot[]; units: Unit[]; w: number; h: number } {
    const pages = this.history.note.pages.map((p0) => (this.held && this.held.id === p0.id ? this.held : p0))
    const d = layoutSlots(pages, this.viewMode)
    return { list: d.list.map((l) => ({ page: pages[l.index]!, x: l.x, y: l.y, unit: l.unit })), units: d.units, w: d.w, h: d.h }
  }

  /** Index in `list` of the current page: the one a page key moved to, else the one at the middle of the view (the left page of a two-page unit). */
  private currentIndex(list: Slot[], units?: Unit[], raw = false): number {
    if (list.length < 2) return 0
    let i = list.findIndex((s) => s.page.id === this.forced)
    if (i < 0) i = this.middleIndex(list, this.viewport)
    return this.viewMode.pages === 2 && !raw ? (units ?? this.slots().units)[list[i]!.unit]!.first : i
  }

  /** Index of the page at the middle of the view `v`. */
  private middleIndex(list: Slot[], v: PageViewport): number {
    const side = this.viewMode.direction !== 'vertical'
    const [mx, my] = toPage(v, this.cssW / 2, this.cssH / 2)
    const i = list.findIndex((s) => (side ? mx < s.x + s.page.width + PAGE_GAP / 2 : my < s.y + s.page.height + PAGE_GAP / 2))
    return i < 0 ? list.length - 1 : i
  }

  /** What is at the middle of the view, to come back to; null for a canvas and before the first layout. */
  place(): LastView | null {
    const { list } = this.slots()
    if (!this.laidOut || this.isCanvas || list.length === 0) return null
    const v = this.anim?.to ?? this.viewport
    const s = list[this.middleIndex(list, v)]!
    const [x, y] = toPage(v, this.cssW / 2, this.cssH / 2)
    return { pageId: s.page.id, x: x - s.x, y: y - s.y }
  }

  /** Puts `resumeAt` back at the middle of the view, at the width fit. False when there is none or its page is gone. */
  private resume(): boolean {
    const r = this.resumeAt
    const s = r && !this.isCanvas && this.slots().list.find((p) => p.page.id === r.pageId)
    if (!r || !s) return false
    this.forced = s.page.id // the fit of a sideways view is the one of this page's unit
    const { scale } = this.fitFor('width')
    this.forced = null
    let v = this.clamp({ scale, offsetX: this.cssW / 2 - (s.x + r.x) * scale, offsetY: this.cssH / 2 - (s.y + r.y) * scale })
    if (this.viewMode.pagination === 'turn') {
      // A turned view rests on a unit, whatever the size it was left in; the start of the note keeps its gap.
      const { units, vp, off } = this.turnAxis(v)
      if (off > 0) v = this.withAxisOffset(v, turnOffset(units, vp, s.unit, s.unit, off))
    }
    this.viewport = this.resumed = v
    this.fitMode = 'free'
    return true
  }

  /** The id of the page actually in view (the right page of a two-page unit stays itself). */
  private inView(): string | undefined {
    const { list, units } = this.slots()
    return list[this.currentIndex(list, units, true)]?.page.id
  }

  private get current(): Slot | undefined {
    const { list, units } = this.slots()
    return list[this.currentIndex(list, units)]
  }

  private get page(): Page | undefined {
    return this.current?.page
  }

  /** The page under a document point, or undefined between pages and outside them. */
  private hit(dx: number, dy: number): Slot | undefined {
    return this.slots().list.find((s) => dx >= s.x && dy >= s.y && dx <= s.x + s.page.width && dy <= s.y + s.page.height)
  }

  private cacheOf(pageId: string): StrokePathCache {
    let c = this.caches.get(pageId)
    if (!c) {
      this.caches.set(pageId, (c = new StrokePathCache()))
      c.textures.onReady = () => this.redraw()
    }
    return c
  }

  /** The page on screen has an unresolved conflict: no stroke, no undo (Story 3.20). */
  get pageLocked(): boolean {
    const p = this.page
    return !!p && this.history.isLocked(p.id)
  }

  /** Resolves when no stroke is in progress. The value is the page of a stroke that was added meanwhile, else null. */
  strokeEnd(): Promise<string | null> {
    if (!this.drawing) return Promise.resolve(null)
    return new Promise((resolve) => this.strokeWaiters.push(resolve))
  }

  private releaseStrokeWaiters(pageId: string | null): void {
    const w = this.strokeWaiters
    this.strokeWaiters = []
    w.forEach((f) => f(pageId))
  }

  /** Wires `canvas` for input and drawing; the returned function unwires it. */
  attach(canvas: HTMLCanvasElement): () => void {
    this.canvas = canvas
    const on = (type: string, f: (e: PointerEvent) => void) => {
      canvas.addEventListener(type, f as EventListener)
      return () => canvas.removeEventListener(type, f as EventListener)
    }
    const offs = [
      on('pointerdown', (e) => this.onDown(e)),
      on('pointermove', (e) => this.onMove(e)),
      on('pointerup', (e) => this.onUp(e)),
      on('pointercancel', (e) => this.onCancel(e)),
      on('lostpointercapture', (e) => this.onCancel(e)),
      on('pointerleave', () => {
        this.pointer = null
        if (this.tool === 'eraser' && !this.erase) this.redraw()
      }),
      on('contextmenu', (e) => e.preventDefault()),
      // The middle button must not autoscroll or paste (Linux).
      on('mousedown', (e) => e.button === 1 && e.preventDefault()),
      on('auxclick', (e) => e.button === 1 && e.preventDefault()),
    ]
    const onWheel = (e: WheelEvent) => this.onWheel(e)
    canvas.addEventListener('wheel', onWheel, { passive: false })
    const relayout = () => this.layout()
    // A window that lost focus may never deliver the release.
    const onBlur = () => {
      this.linkTap = null
      this.laser.cancel()
      this.stickyPress = null
      if (this.drawing) this.finishStroke()
      this.finishErase()
      this.touches.clear()
      this.pan = null
      this.gesture = null
      this.lasso = null
      this.xform = null
      this.mode = 'none'
      canvas.classList.remove('is-panning')
      this.setHand(false)
      this.dragged = null
      this.snap()
    }
    globalThis.addEventListener?.('blur', onBlur)
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(relayout) : null
    ro?.observe(canvas)
    globalThis.addEventListener?.('resize', relayout)
    this.layout()
    // Glyphs are drawn with Pretendard: load both weights and repaint when they arrive.
    const fonts = (globalThis.document as Document | undefined)?.fonts
    const repaint = () => this.redraw()
    void Promise.all([fonts?.load('400 16px Pretendard'), fonts?.load('600 16px Pretendard')]).then(repaint, () => {})
    fonts?.addEventListener?.('loadingdone', repaint)
    return () => {
      fonts?.removeEventListener?.('loadingdone', repaint)
      offs.forEach((off) => off())
      this.laser.clear()
      canvas.removeEventListener('wheel', onWheel)
      this.stopAnim()
      ro?.disconnect()
      globalThis.removeEventListener?.('resize', relayout)
      globalThis.removeEventListener?.('blur', onBlur)
      if (this.canvas === canvas) this.canvas = null
    }
  }

  /**
   * Sizes the backing store and, when the canvas size changed, the view: a
   * fit mode is fitted again, a free view keeps the page point at the center.
   * Calling it again with nothing changed leaves the view alone.
   */
  layout(): void {
    const c = this.canvas
    if (!c || !this.page) return
    const r = c.getBoundingClientRect()
    const oldW = this.cssW
    const oldH = this.cssH
    this.dpr = globalThis.devicePixelRatio > 0 ? globalThis.devicePixelRatio : 1
    const w = Math.max(1, Math.round(r.width * this.dpr))
    const h = Math.max(1, Math.round(r.height * this.dpr))
    if (c.width !== w) c.width = w
    if (c.height !== h) c.height = h
    const ins = this.insets()
    const key = [r.width, r.height, ins.gap, ins.extraBottom, ins.extraTop ?? 0].join()
    // A canvas that measures nothing (hidden) keeps the last good size and view.
    if (r.width > 0 && r.height > 0) {
      // The page in view before the size changes stays the current one.
      const keep = this.laidOut && key !== this.layoutKey ? this.inView() : undefined
      this.cssW = r.width
      this.cssH = r.height
      this.ins = ins
      if (key !== this.layoutKey) {
        this.layoutKey = key
        if (this.anim) {
          // Continue from where the animation was headed.
          this.viewport = this.anim.to
          this.stopAnim()
        }
        if ((!this.laidOut || this.viewport === this.resumed) && this.resume()) {
          // resume() placed the view
        } else if (!this.laidOut || this.fitMode !== 'free') {
          if (keep) this.forced = keep
          const v = this.fitFor(this.fitMode === 'page' ? 'page' : 'width')
          this.viewport = keep && this.fitMode === 'width' ? this.atStart(v) : v
        } else {
          const [px, py] = toPage(this.viewport, oldW / 2, oldH / 2)
          const s = this.viewport.scale
          this.viewport = this.clamp({ scale: s, offsetX: r.width / 2 - px * s, offsetY: r.height / 2 - py * s })
        }
        this.laidOut = true
        this.onView(this.info())
      }
    }
    this.redraw()
  }

  private fitFor(mode: 'width' | 'page'): PageViewport {
    if (this.isCanvas) {
      const p = this.history.note.pages[0]!
      return this.clamp(fitPageViewport(this.cssW, this.cssH, p.width, p.height, this.ins, 0))
    }
    const d = this.slots()
    if (this.viewMode.direction === 'vertical') {
      if (mode === 'width') return fitWidthViewport(this.cssW, this.cssH, d.w, d.h, this.ins)
      // A whole page, the current one; with one page that is the whole document.
      const cur = d.list[this.currentIndex(d.list, d.units)]!
      const v = fitPageViewport(this.cssW, this.cssH, cur.page.width, cur.page.height, this.ins)
      return this.clamp({ scale: v.scale, offsetX: v.offsetX, offsetY: v.offsetY - cur.y * v.scale })
    }
    // Side by side: the current unit as tall as the area ('width') or whole in it ('page').
    const u = d.units[d.list[this.currentIndex(d.list, d.units)]!.unit]!
    // 'width' fits the tallest page of the layout, so a mix of heights never leaves a vertical range.
    const v = mode === 'width' ? fitHeightViewport(this.cssW, this.cssH, u.w, d.h, this.ins) : fitPageViewport(this.cssW, this.cssH, u.w, u.h, this.ins)
    return this.clamp({ scale: v.scale, offsetX: (mode === 'width' ? 0 : v.offsetX) - u.x * v.scale, offsetY: mode === 'width' ? v.offsetY : v.offsetY - u.y * v.scale })
  }

  /** Width fit asked by the user: vertical keeps the document point at the view's vertical middle (as zoom +/- does). */
  private fitWidthHere(): PageViewport {
    const to = this.fitFor('width')
    if (this.isCanvas || this.viewMode.direction !== 'vertical') return to
    const v = this.anim?.to ?? this.viewport
    const mid = this.cssH / 2
    return this.clamp({ ...to, offsetY: mid - ((mid - v.offsetY) / v.scale) * to.scale })
  }

  /** `v` moved so that the current page (unit) starts the view along the page axis. */
  private atStart(v: PageViewport): PageViewport {
    const d = this.slots()
    const u = d.units[d.list[this.currentIndex(d.list, d.units)]!.unit]!
    return this.clamp(this.viewMode.direction === 'vertical' ? { ...v, offsetY: this.ins.gap - u.y * v.scale } : { ...v, offsetX: -u.x * v.scale })
  }

  /** The way pages are laid out. The page in view stays in view; the view starts at the mode's width fit. */
  setViewMode(m: PageViewMode): void {
    if (m.pagination === this.storedView.pagination && m.direction === this.storedView.direction && m.pages === this.storedView.pages) return
    const id = this.canvas && this.page ? this.inView() : undefined
    this.snap()
    this.storedView = m
    if (!this.canvas || !this.page) return
    if (this.viewport === this.resumed && this.resume()) return this.setView(this.viewport, 'free')
    if (id) this.forced = id
    this.setView(this.atStart(this.fitFor('width')), 'width')
  }

  private clamp(v: PageViewport): PageViewport {
    if (this.isCanvas && v.scale < this.minZoom) v = { ...v, scale: this.minZoom }
    const d = this.slots()
    return clampViewport(v, this.cssW, this.cssH, d.w, d.h, this.ins)
  }

  /** The scale to show (the target while animating), the scrollbars of what is on screen and the current page. */
  info(): ViewInfo {
    const d = this.slots()
    const v = this.anim?.to ?? this.viewport
    const m = d.list.length > 0 ? scrollMetrics(v, this.cssW, this.cssH, d.w, d.h, this.ins) : { x: null, y: null }
    return { scale: v.scale, ...m, page: this.currentIndex(d.list, d.units), pages: d.list.length, rot: this.rot }
  }

  /** The size of the document changed (a page came or went): the view is fitted or clamped again. */
  private docChanged(before: string): void {
    if (!this.canvas || !this.page) return this.redraw()
    // Pages of one size can change places without a new size.
    if (this.viewport === this.resumed && this.resume()) return this.setView(this.viewport, 'free')
    if (this.docKey() === before) return this.redraw()
    this.snap()
    this.viewport = this.fitMode === 'free' ? this.clamp(this.viewport) : this.fitFor(this.fitMode)
    this.redraw()
    this.onView(this.info())
  }

  private docKey(): string {
    const d = this.slots()
    return `${d.list.length}:${d.w}x${d.h}`
  }

  /** Moves so that page `i` (0-based) starts the view. */
  goToPage(i: number): void {
    const { list, units } = this.slots()
    if (list.length === 0 || this.busy()) return
    const k = Math.min(list.length - 1, Math.max(0, i))
    const v = this.anim?.to ?? this.viewport
    const u = units[list[k]!.unit]!
    this.forced = list[k]!.page.id
    const at = this.viewMode.direction === 'vertical' ? { offsetX: v.offsetX, offsetY: this.ins.gap - u.y * v.scale } : { offsetX: -u.x * v.scale, offsetY: v.offsetY }
    this.goTo(this.clamp({ scale: v.scale, ...at }), 'free')
  }

  /** PgUp / PgDn: the page before / after the current one (the unit, in the two-page view). */
  pageStep(d: -1 | 1): void {
    const { list, units } = this.slots()
    if (list.length === 0) return
    if (this.viewMode.pagination === 'turn') return void this.turnMove(d, true)
    const cur = this.currentIndex(list, units)
    if (this.viewMode.pages !== 2) return this.goToPage(cur + d)
    this.goToPage(units[Math.min(units.length - 1, Math.max(0, list[cur]!.unit + d))]!.first)
  }

  private setView(v: PageViewport, fit: FitMode): void {
    this.viewport = v
    this.fitMode = fit
    this.redraw()
    this.onView(this.info())
  }

  private stopAnim(): void {
    if (this.anim) globalThis.cancelAnimationFrame?.(this.anim.raf)
    this.anim = null
  }

  /** Ends a running zoom animation at its target. */
  private snap(): void {
    const a = this.anim
    if (!a) return
    this.stopAnim()
    if (a.rot) this.rot = a.rot.to
    this.setView(a.to, this.fitMode)
  }

  /** A stroke is being drawn or the note is not on disk yet: closing the tab now would lose it. */
  unsaved(): boolean {
    return this.drawing !== null || this.queue.pending || (this.edit !== null && !isBlankText(this.edit.text))
  }

  /** A stroke, a gesture or a pan is going on. */
  busy(): boolean {
    return this.drawing !== null || this.stickyPress !== null || this.mode === 'gesture' || this.mode === 'pan' || this.mode === 'lasso' || this.mode === 'xform' || this.mode === 'erase'
  }

  /** Moves to `to`; at once when the system asks for no motion. Not under a stroke or a drag. */
  private goTo(to: PageViewport, fit: FitMode, turn = false, rotTo?: number): void {
    if (this.busy()) return
    const from = this.viewport
    this.stopAnim()
    const still =
      typeof globalThis.matchMedia !== 'function' ||
      typeof globalThis.requestAnimationFrame !== 'function' ||
      globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (still) {
      if (rotTo !== undefined) this.rot = rotTo
      return this.setView(to, fit)
    }
    this.fitMode = fit
    const step = (now: number) => {
      const a = this.anim
      if (!a) return
      const t = Math.max(0, Math.min(1, (now - a.t0) / (a.turn ? TURN_MS : ANIMATION_MS)))
      if (t >= 1) return this.snap()
      const k = a.turn ? easeOutCurve(t) : 1 - (1 - t) * (1 - t) // ease out
      const lerp = (x: number, y: number) => x + (y - x) * k
      this.viewport = {
        scale: lerp(a.from.scale, a.to.scale),
        offsetX: lerp(a.from.offsetX, a.to.offsetX),
        offsetY: lerp(a.from.offsetY, a.to.offsetY),
      }
      if (a.rot) this.rot = lerp(a.rot.from, a.rot.to)
      this.redraw()
      this.onView(this.info())
      a.raf = globalThis.requestAnimationFrame(step)
    }
    this.anim = { from, to, t0: globalThis.performance?.now() ?? 0, raf: 0, turn, ...(rotTo !== undefined && { rot: { from: this.rot, to: rotTo } }) }
    this.anim.raf = globalThis.requestAnimationFrame(step)
    this.onView(this.info())
  }

  /** Scale x `factor` about the center of the canvas; steps build on a running animation's target. */
  zoomBy(factor: number): void {
    if (!this.page || this.busy()) return
    this.forced = null
    const base = this.anim?.to ?? this.viewport
    const z = zoomAbout(base, this.cssW / 2, this.cssH / 2, snapScale(base.scale * factor, this.fitFor('width').scale, this.minZoom), this.minZoom)
    this.goTo(this.clamp(z), 'free')
  }

  /** Width or whole-page fit; the mode stays until the view is changed by hand. */
  fit(mode: 'width' | 'page'): void {
    if (!this.page || this.busy()) return
    this.goTo(mode === 'width' ? this.fitWidthHere() : this.fitFor(mode), mode)
  }

  /** Scrolls the view by (dx, dy) CSS px: positive moves right / down over the page. Not under a stroke or drag. */
  panBy(dx: number, dy: number): void {
    if (this.busy()) return
    this.movePan(dx, dy)
  }

  /** Wheel and arrow scrolling: side by side with nothing to scroll up or down, a vertical move goes sideways. */
  scroll(dx: number, dy: number): void {
    if (this.busy()) return
    const sideways = this.viewMode.direction !== 'vertical' && this.info().y === null
    this.movePan(sideways ? dx + dy : dx, sideways ? 0 : dy)
  }

  /** Units along the direction axis in the scrolled space (screen px), the viewport length and the offset of `v`. */
  private turnAxis(v: PageViewport): { units: AxisUnit[]; vp: number; off: number } {
    const vertical = this.viewMode.direction === 'vertical'
    const units = this.slots().units.map((u) => ({ start: (vertical ? u.y : u.x) * v.scale, size: (vertical ? u.h : u.w) * v.scale }))
    return { units, vp: vertical ? this.cssH : this.cssW, off: -(vertical ? v.offsetY : v.offsetX) }
  }

  private withAxisOffset(v: PageViewport, off: number): PageViewport {
    return this.clamp(this.viewMode.direction === 'vertical' ? { ...v, offsetY: -off } : { ...v, offsetX: -off })
  }

  private turnAt(): number {
    const a = this.turnAxis(this.viewport)
    return nearestUnit(a.units, a.vp, a.off)
  }

  /**
   * One unit toward `d` with the turn slide. Without `force` (wheel, arrows) a zoomed unit that still has room that
   * way is left to scroll: false. `probe` only asks.
   */
  private turnMove(d: -1 | 1, force = false, probe = false): boolean {
    if (!this.page || this.busy() || !(d === 1 || d === -1)) return false
    const v = this.anim?.to ?? this.viewport
    const { units, vp, off } = this.turnAxis(v)
    if (units.length === 0) return false
    const cur = nearestUnit(units, vp, off)
    const u = units[cur]!
    if (!force && u.size > vp && (d > 0 ? off < u.start + u.size - vp - 0.5 : off > u.start + 0.5)) return false
    if (probe) return true
    this.forced = null
    const target = Math.min(units.length - 1, Math.max(0, cur + d))
    this.goTo(this.withAxisOffset(v, turnOffset(units, vp, target, cur, off)), 'free', true)
    return true
  }

  /** The previous / next edge buttons: one unit, also from a zoomed unit. */
  turnBy(d: -1 | 1): void {
    this.turnMove(d, true)
  }

  /** An arrow key in a turned view: along the direction axis turns one unit (true); the other axis is left to scroll. */
  turnArrow(dx: number, dy: number): boolean {
    if (this.viewMode.pagination !== 'turn') return false
    const along = this.viewMode.direction === 'vertical' ? dy : dx
    return along !== 0 && this.turnMove(Math.sign(along) as -1 | 1)
  }

  /** Every contact is up after a drag: slide to the unit it settles on (spec pageview.snap). */
  private turnSettle(): void {
    const d = this.dragged
    this.dragged = null
    if (!d || !this.page || this.viewMode.pagination !== 'turn') return
    const { units, vp, off } = this.turnAxis(this.viewport)
    if (units.length === 0) return
    const v = (globalThis.performance?.now() ?? 0) - d.t < 100 ? d.v : 0
    const r = pageSnap(units, vp, off, v, Math.min(d.unit, units.length - 1))
    this.forced = null
    this.goTo(this.withAxisOffset(this.viewport, r.offset), 'free', true)
  }

  /** A finger or pen drag of the view; in a turned view it remembers the start unit and the speed for the snap. */
  private drag(sx: number, sy: number): void {
    const c = Math.cos(-this.rot), s = Math.sin(-this.rot)
    const dx = sx * c - sy * s, dy = sx * s + sy * c

    if (this.viewMode.pagination === 'turn') {
      const now = globalThis.performance?.now() ?? 0
      const along = this.viewMode.direction === 'vertical' ? dy : dx
      const prev = this.dragged
      const dt = prev ? now - prev.t : 0
      const inst = dt > 0 ? (along / dt) * 1000 : 0
      this.dragged = { unit: prev?.unit ?? this.turnAt(), v: prev && dt > 0 ? prev.v * 0.5 + inst * 0.5 : inst, t: now }
    }
    this.movePan(dx, dy)
  }

  private movePan(dx: number, dy: number): void {
    if (!this.page) return
    this.forced = null // scrolling by hand: the page in view is the current one again
    this.snap()
    const v = this.viewport
    this.changeView(this.clamp({ ...v, offsetX: v.offsetX - dx, offsetY: v.offsetY - dy }))
  }

  /** Sets a free view; a result equal to the current view does not leave a fit mode. */
  private changeView(n: PageViewport): void {
    const v = this.viewport
    if (n.scale === v.scale && n.offsetX === v.offsetX && n.offsetY === v.offsetY) return
    this.setView(n, 'free')
  }

  /** The hand tool (Space held). True when the release must not also click a focused button. */
  setHand(on: boolean): boolean {
    if (on === this.hand) return false
    this.hand = on
    const used = this.handUsed
    if (on) this.handUsed = false
    this.canvas?.classList.toggle('is-hand', on)
    return !on && used
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault() // never the browser's own zoom or scroll
    if (this.leaving || !this.page) return
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.cssH : 1
    let dx = e.deltaX * unit
    let dy = e.deltaY * unit
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return
    this.snap()
    if (e.ctrlKey) {
      if (this.busy()) return
      this.forced = null
      const [fx, fy] = this.local(e.clientX, e.clientY)
      // The wheel keeps counting from the scale it asked for, so it leaves the snap (spec zoom.snap).
      const cur = this.viewport.scale
      const asked = clampScale((this.wheelAsk?.shown === cur ? this.wheelAsk.value : cur) * Math.exp(-dy * WHEEL_ZOOM), this.minZoom)
      const shown = snapScale(asked, this.fitFor('width').scale, this.minZoom)
      this.wheelAsk = { shown, value: asked }
      const z = zoomAbout(this.viewport, fx, fy, shown, this.minZoom)
      this.setView(this.clamp(z), 'free')
      return
    }
    if (e.shiftKey) {
      dx = dx || dy
      dy = 0
    }
    if (this.viewMode.pagination === 'turn') {
      const along = this.viewMode.direction === 'vertical' ? dy : Math.abs(dx) >= Math.abs(dy) ? dx : dy
      const d = Math.sign(along) as -1 | 1
      if (this.turnMove(d, false, true)) {
        if (this.wheelLock.hit(e.timeStamp, along)) this.turnMove(d)
        return
      }
    }
    this.scroll(dx, dy)
  }

  redraw(): void {
    const c = this.canvas
    if (!c || !this.page) return
    this.emitBox()
    this.emitEdit()
    let ctx: CanvasRenderingContext2D | null = null
    try {
      ctx = c.getContext('2d')
    } catch {
      // no canvas support: nothing to draw on
    }
    if (!ctx) return
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    ctx.clearRect(0, 0, this.cssW, this.cssH)
    if (this.rot !== 0) {
      ctx.translate(this.cssW / 2, this.cssH / 2)
      ctx.rotate(this.rot)
      ctx.translate(-this.cssW / 2, -this.cssH / 2)
    }
    // ponytail: the stroke in progress is rebuilt from all its points on every
    // event (O(n)), and wheel/pinch repaint per event; make both incremental /
    // rAF-coalesced if 2.15 measures them slow.
    const vp = this.viewport
    for (const [id, c] of [...this.caches]) if (!this.history.note.pages.some((p) => p.id === id)) (c.dispose(), this.caches.delete(id))
    this.images?.watch(this.history.note)
    this.pruneTapes()
    const live = this.drawing ? this.strokeOf(this.drawing) : null
    const draft = this.edit ? { pageId: this.edit.pageId, id: this.edit.id, el: this.draftEl(this.edit), sticky: this.edit.sticky } : null
    for (const s of this.slots().list) {
      // A page that is off screen is not painted.
      const top = vp.offsetY + s.y * vp.scale
      const left = vp.offsetX + s.x * vp.scale
      if (top > this.cssH || top + s.page.height * vp.scale < 0 || left > this.cssW || left + s.page.width * vp.scale < 0) continue
      const at = { scale: vp.scale, offsetX: left, offsetY: top }
      const er = this.erase
      // The preview is a snapshot: the page changed mid-gesture (undo, remote update), so recompute it.
      if (er && er.pageId === s.page.id && er.preview && er.src !== s.page) {
        er.src = s.page
        er.scan = this.scanOf(s.page, er)
        er.scanned = er.path.length
        er.preview = er.scan?.targets() ?? null
      }
      const pv = er && er.pageId === s.page.id ? er.preview : null
      let shown = !pv ? s.page : !er!.sticky ? { ...s.page, elements: pv.elements }
        : { ...s.page, elements: s.page.elements.map((el) => ((el as El).id === er!.sticky ? { ...(el as El), elements: pv.elements } : el)) as Page['elements'] }
      const sd = this.stickyPress
      if (sd?.moved && sd.pageId === s.page.id) shown = { ...shown, elements: shown.elements.map((el) => ((el as El).id === sd.sticky.id ? { ...sd.sticky, ...sd.rect } : el)) as Page['elements'] }
      const xf = this.xform
      const sp = xf && xf.slot.page.id === s.page.id ? this.selMatrix(xf) : null
      paintPage(ctx, shown, at, this.cacheOf(s.page.id), this.drawing?.pageId === s.page.id ? live : null, draft && draft.pageId === s.page.id ? draft : null, this.images ?? undefined, pv ? { ids: pv.fadeIds, alpha: eraserPreviewOpacity(c) } : null, undefined, this.openTapes, sp, true, { live: this.drawing?.sticky, draft: draft?.pageId === s.page.id ? draft.sticky : undefined })
    }
    this.emitTapes()
    this.emitStickies()
    if (this.ring && this.pointer && (this.tool === 'eraser' || this.erase)) {
      const [rx, ry] = this.local(this.pointer.x, this.pointer.y)
      ctx.save()
      ctx.beginPath()
      ctx.arc(rx, ry, (getToolSizes().eraser * vp.scale) / 2, 0, Math.PI * 2)
      ctx.lineWidth = 1
      ctx.strokeStyle = selectionColors(c).outline
      ctx.stroke()
      ctx.restore()
    }
    if (this.pick) this.paintLoupe(ctx, this.pick)
    // Over the page clip: the box and its handles may stand outside the page.
    const sel = this.selected()
    const fr = sel ? this.frameOf(sel.els) : null
    const b = fr?.b ?? null
    const path = this.lasso?.moved ? this.lasso.path : null
    if (b || path) {
      // A drag shows the box as it would end up (the elements change on release).
      const pv = this.xform && b ? this.preview(this.xform) : { b, angle: fr?.angle ?? 0 }
      const pb = pv.b
      const rs = this.reshapeTarget()
      // A line or triangle shows its vertex handles and no box.
      const vertex = rs && this.isVertex(rs.el)
      const box = !vertex && pb && sel ? { left: pb.left + sel.slot.x, top: pb.top + sel.slot.y, right: pb.right + sel.slot.x, bottom: pb.bottom + sel.slot.y } : null
      const ts = this.textSel()
      const rop = vertex && this.xform?.kind === 'reshape' ? this.reshapeOp(this.xform) : null
      paintSelection(ctx, vp, box, path, selectionColors(c), pv.angle, vertex ? this.vertexHandles(rs.el, rs.slot, rop) : ts && !this.xform ? [ts.l, ts.r] : [], !(sel && loneSticky(sel.els)))
    }
    if (this.laser.strokes.length > 0) {
      const list = this.slots().list
      paintLaser(ctx, this.laser, LASER_COLORS[this.laserSettings.color], (pageId, p) => {
        const o = pageId === null ? { x: 0, y: 0 } : list.find((s) => s.page.id === pageId)
        return o ? [vp.offsetX + (o.x + p[0]) * vp.scale, vp.offsetY + (o.y + p[1]) * vp.scale] : null
      })
    }
  }

  /** A tape that is gone (deleted, undone away) forgets that it was open; one that returns comes back closed. */
  private pruneTapes(): void {
    if (this.openTapes.size === 0) return
    const live = new Set<string>()
    for (const p of this.history.note.pages) for (const e of p.elements as El[]) if (e.tool === 'tape' && typeof e.id === 'string') live.add(e.id)
    if ([...this.openTapes].some((id) => !live.has(id))) this.openTapes = new Set([...this.openTapes].filter((id) => live.has(id)))
  }

  /** Toggles one tape (also on a read-only or conflicted page: it changes nothing in the note). */
  toggleTape(id: string): void {
    const o = new Set(this.openTapes)
    if (!o.delete(id)) o.add(id)
    this.openTapes = o
    this.redraw()
  }

  private emitTapes(): void {
    const v = this.viewport
    const nodes: TapeNode[] = []
    for (const s of this.slots().list) {
      for (const e of s.page.elements as El[]) {
        if (e.tool !== 'tape' || typeof e.id !== 'string' || !Array.isArray(e.points) || typeof e.width !== 'number') continue
        let b = this.tapeBox.get(e)
        if (!b) {
          const poly = strokeOutlineFor('tape', e.width, false, e.points)
          if (poly.length === 0) continue
          b = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity }
          for (const p of poly) { // no spread: a long tape would overflow the call stack
            b.left = Math.min(b.left, p[0]!); b.right = Math.max(b.right, p[0]!)
            b.top = Math.min(b.top, p[1]!); b.bottom = Math.max(b.bottom, p[1]!)
          }
          this.tapeBox.set(e, b)
        }
        const left = v.offsetX + (b.left + s.x) * v.scale
        const top = v.offsetY + (b.top + s.y) * v.scale
        const width = (b.right - b.left) * v.scale
        const height = (b.bottom - b.top) * v.scale
        if (left > this.cssW || top > this.cssH || left + width < 0 || top + height < 0) continue
        nodes.push({ id: e.id, left, top, width, height, open: this.openTapes.has(e.id) })
      }
    }
    const key = JSON.stringify(nodes)
    if (key === this.lastTapes) return
    this.lastTapes = key
    this.onTapes(nodes)
  }

  private emitStickies(): void {
    const v = this.viewport
    const nodes: StickyNode[] = []
    for (const s of this.slots().list) {
      for (const e of s.page.elements as unknown[]) {
        if (!isValidSticky(e)) continue
        const [mx, my] = stickyMoreCenter(e)
        const x = v.offsetX + (mx + s.x) * v.scale
        const y = v.offsetY + (my + s.y) * v.scale
        if (x >= -STICKY_HIT_PX && y >= -STICKY_HIT_PX && x <= this.cssW + STICKY_HIT_PX && y <= this.cssH + STICKY_HIT_PX) nodes.push({ pageId: s.page.id, id: e.id, x, y })
      }
    }
    const key = JSON.stringify(nodes)
    if (key === this.lastStickies) return
    this.lastStickies = key
    this.onStickies(nodes)
  }

  // ---- sticky notes (spec/sticky.md)

  /** The sticky part under document point (dx, dy), with its page. */
  private stickyAt(dx: number, dy: number): { slot: Slot; sticky: Sticky; part: StickyPart } | null {
    const slack = STICKY_HIT_PX / this.viewport.scale
    for (const slot of this.slots().list) {
      if (dx < slot.x - slack || dy < slot.y - slack || dx > slot.x + slot.page.width + slack || dy > slot.y + slot.page.height + slack) continue
      const hit = stickyHit(slot.page.elements, dx - slot.x, dy - slot.y, slack)
      if (hit) return { slot, ...hit }
    }
    return null
  }

  /** Document point (dx, dy) is on a sticky: what is under it gets no pointer. */
  private covered(dx: number, dy: number): boolean {
    const s = this.hit(dx, dy)
    return !!s && stickyCovers(s.page.elements, dx - s.x, dy - s.y)
  }

  /** Takes a press on a band, corner or ⋯: the tool does not get it. */
  private stickyDown(e: PointerEvent): boolean {
    if (this.tool === 'laser' || this.tool === 'lasso' || this.stickyPress) return false
    const p = this.point(e, e.timeStamp)
    const hit = p && this.stickyAt(p[0]!, p[1]!)
    if (!p || !hit || hit.part === 'body' || !this.canEdit(hit.slot.page.id)) return false
    e.preventDefault()
    this.tapeTap = null
    this.stickyPress = { pointer: e.pointerId, pageId: hit.slot.page.id, sticky: hit.sticky, part: hit.part, from: [p[0]!, p[1]!], x: e.clientX, y: e.clientY, rect: stickyRect(hit.sticky), moved: false }
    return true
  }

  private stickyMove(e: PointerEvent): void {
    const d = this.stickyPress!
    // A tap with a little jitter changes nothing.
    d.moved ||= Math.hypot(e.clientX - d.x, e.clientY - d.y) > CLICK_SLOP
    const page = this.history.note.pages.find((p) => p.id === d.pageId)
    const p = this.point(e, e.timeStamp)
    if (!d.moved || !page || !p) return
    d.rect = stickyDrag(stickyRect(d.sticky), d.part, p[0]! - d.from[0], p[1]! - d.from[1], page.width, page.height)
    this.redraw()
  }

  private stickyUp(e: PointerEvent): void {
    this.stickyMove(e)
    const d = this.stickyPress!
    this.stickyPress = null
    if (this.leaving) return
    if (d.part === 'more') {
      if (!d.moved) this.openStickyMenu(d.pageId, d.sticky.id)
      return
    }
    const a = stickyRect(d.sticky), b = d.rect
    if (a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height) return this.redraw()
    this.stickyOp({ op: 'editSticky', pageId: d.pageId, stickyId: d.sticky.id, ...b })
  }

  /** The stored well-formed sticky, or undefined when it is gone. */
  sticky(pageId: string, id: string): Sticky | undefined {
    const els: readonly unknown[] = this.history.note.pages.find((p) => p.id === pageId)?.elements ?? []
    return els.filter(isValidSticky).find((e) => e.id === id)
  }

  openStickyMenu(pageId: string, id: string): void {
    if (this.tool === 'laser' || this.tool === 'lasso' || this.busy() || !this.canEdit(pageId) || !this.sticky(pageId, id)) return
    this.onStickyMenu(pageId, id)
  }

  /** `inner` as it applies to the page, or into the sticky `stickyId`. */
  private onTarget(pageId: string, stickyId: string | undefined, inner: Op): Op {
    return stickyId ? { op: 'inSticky', pageId, stickyId, inner } : inner
  }

  /** One undoable sticky operation; false when nothing was done. */
  stickyOp(op: Op & { pageId: string }): boolean {
    if (!this.canEdit(op.pageId)) return false
    return this.applyEdit(op) === null
  }

  private createSticky(t: { pageId: string; at: [number, number] }): void {
    const page = this.history.note.pages.find((p) => p.id === t.pageId)
    if (!page) return
    const sticky = { id: newId(), type: 'sticky', ...stickyCreateAt(t.at[0], t.at[1], page.width, page.height), color: STICKY_DEFAULT_COLOR, elements: [] }
    this.stickyOp({ op: 'createSticky', pageId: t.pageId, sticky })
  }

  /** The selected elements that still exist (undo or a merge may have removed some), with their page's place. */
  private selected(): { slot: Slot; els: El[] } | null {
    const sel = this.selection
    const slot = sel && this.slots().list.find((s) => s.page.id === sel.pageId)
    if (!sel) return null
    const els = slot ? (slot.page.elements as El[]).filter((e) => sel.ids.has(e?.id as string)) : []
    // Ids that undo or a merge removed are dropped for good, so a redo does not bring the box back.
    if (els.length !== sel.ids.size) {
      this.selection = els.length > 0 ? { pageId: sel.pageId, ids: new Set(els.map((e) => e.id as string)) } : null
      this.onSelection(els.length)
    }
    return slot && els.length > 0 ? { slot, els } : null
  }

  get selectedCount(): number {
    return this.selected()?.els.length ?? 0
  }

  private setSelection(pageId: string, ids: Iterable<string>): void {
    const set = new Set(ids)
    const same = this.selection?.pageId === pageId && this.selection.ids.size === set.size && [...set].every((i) => this.selection!.ids.has(i))
    if (!same) this.selTurn = 0
    this.selection = set.size > 0 ? { pageId, ids: set } : null
    this.redraw()
    const one = set.size === 1 ? this.selected()?.els[0] : null
    this.onSelection(set.size, one && one.type === 'stroke' ? (isKnownShape(one.shape) ? 'shape' : !('shape' in one) && (one.points as unknown[]).length === 2 ? 'line' : undefined) : undefined)
  }

  clearSelection(): void {
    if (this.selection) this.setSelection('', [])
  }

  /** The tool for pointer input; the pen tool has no selection. */
  setTool(t: Tool): void {
    if (t === this.tool) return
    this.commitEdit() // another tool confirms the box
    const was = this.tool
    this.tool = t
    this.laser.clear()
    this.stickyPress = null
    this.canvas?.classList.toggle('is-eraser', t === 'eraser')
    if (t !== 'lasso') this.clearSelection()
    if (was === 'eraser' || t === 'eraser') this.redraw() // the ring
  }

  get currentTool(): Tool {
    return this.tool
  }

  /** Story 6.9: selects the elements of page `pageId` that stand outside it; the count (0: none, or the page is unknown). */
  selectOutOfBounds(pageId: string): number {
    const page = this.history.note.pages.find((p) => p.id === pageId)
    if (!page || this.busy()) return 0
    const ids = pageOutOfBounds(page.width, page.height, page.elements as El[])
    this.setSelection(ids.length > 0 ? pageId : '', ids)
    return ids.length
  }

  /** Ctrl+A: every element of the current page. */
  selectAll(): void {
    const s = this.current
    if (s) this.setSelection(s.page.id, (shownElements(s.page) as El[]).filter((e) => e?.type !== 'sticky' || isValidSticky(e)).map((e) => e?.id as string).filter((id) => typeof id === 'string'))
  }

  private clearNudge(): void {
    if (this.nudgeRun) clearTimeout(this.nudgeRun.timer)
    this.nudgeRun = null
  }

  /** Editing the page is allowed: not read-only, not closing, no unresolved conflict. */
  private canEdit(pageId: string): boolean {
    return !this.readOnly && !this.leaving && !this.history.isLocked(pageId)
  }

  /** How far the selection was turned since it was picked (degrees): the angle of the frame of strokes and groups. */
  private selTurn = 0

  /** The angle of the selection frame: a single box element uses its own rotation, strokes and groups the turn so far. */
  private selAngle(els: readonly El[]): number {
    if (loneSticky(els)) return 0
    const one = els.length === 1 ? els[0]! : null
    if (one && one.type !== 'stroke' && typeof one.rotation === 'number') return one.rotation
    if (one && isKnownShape(one.shape) && one.shape.kind !== 'triangle') return one.shape.rotation as number
    return this.selTurn
  }

  /** The selection box turned with the selection, in page coordinates (a plain box centered where the frame is) and its angle. */
  private frameOf(els: readonly El[]): { b: Bounds; angle: number } | null {
    const angle = this.selAngle(els)
    const f = selectionFrame(els, angle)
    if (!f) return null
    return { b: { left: f.cx - f.w / 2, right: f.cx + f.w / 2, top: f.cy - f.h / 2, bottom: f.cy + f.h / 2 }, angle }
  }

  private emitBox(): void {
    const sel = this.selected()
    const b = sel && this.canEdit(sel.slot.page.id) ? selectionBounds(sel.els) : null
    const v = this.viewport
    const box = b && sel && {
      left: v.offsetX + (b.left + sel.slot.x) * v.scale,
      top: v.offsetY + (b.top + sel.slot.y) * v.scale,
      right: v.offsetX + (b.right + sel.slot.x) * v.scale,
      bottom: v.offsetY + (b.bottom + sel.slot.y) * v.scale,
      w: this.cssW,
      h: this.cssH,
      strokes: sel.els.some((e) => e.type === 'stroke'),
      width: sel.els.find((e) => e.type === 'stroke')?.width as number | undefined,
      fixed: loneSticky(sel.els),
      stickiesOnly: sel.els.every((e) => e.type === 'sticky'),
      link: sel.els.map((e) => linkOf(e)?.to).find(Boolean),
    }
    const key = JSON.stringify(box)
    if (key === this.lastBox) return
    this.lastBox = key
    this.onBox(box)
  }

  /** A press on the selection box or a handle starts a move, resize or rotation. False: the press is for the lasso. */
  private xformDown(e: PointerEvent): boolean {
    const sel = this.selected()
    if (!sel || !this.canEdit(sel.slot.page.id)) return false
    const fr = this.frameOf(sel.els)
    if (!fr) return false
    const { b, angle } = fr
    const v = this.viewport
    const [lx, ly] = this.local(e.clientX, e.clientY)
    const sx = (x: number) => v.offsetX + (x + sel.slot.x) * v.scale
    const sy = (y: number) => v.offsetY + (y + sel.slot.y) * v.scale
    // The corners, the rotate handle and the inside are tested in the frame of the selection: a turned box is hit where it is drawn.
    const [fx, fy] = this.intoFrame(lx, ly, (sx(b.left) + sx(b.right)) / 2, (sy(b.top) + sy(b.bottom)) / 2, angle)
    let hit: ReturnType<typeof hitSelection> | 'width' = hitSelection(sx(b.left), sy(b.top), sx(b.right), sy(b.bottom), fx, fy)
    // A lone sticky only moves, from anywhere on it.
    if (loneSticky(sel.els)) hit = fx >= sx(b.left) - 6 && fx <= sx(b.right) + 6 && fy >= sy(b.top) - 6 && fy <= sy(b.bottom) + 6 ? 'move' : null
    // The side handles of a single text box change its width; a corner at least as near wins (short boxes).
    const ts = this.textSel()
    let side = -1
    if (ts && !e.shiftKey && !e.altKey) {
      const dl = Math.hypot(lx - (v.offsetX + ts.l[0] * v.scale), ly - (v.offsetY + ts.l[1] * v.scale))
      const dr = Math.hypot(lx - (v.offsetX + ts.r[0] * v.scale), ly - (v.offsetY + ts.r[1] * v.scale))
      const corner = Math.min(...([[b.left, b.top], [b.right, b.top], [b.left, b.bottom], [b.right, b.bottom]] as const).map(([cx, cy]) => Math.hypot(fx - sx(cx), fy - sy(cy))))
      if (Math.min(dl, dr) <= HANDLE_HIT && Math.min(dl, dr) < corner) side = dl <= dr ? 0 : 1
    }
    const [dx, dy] = toPage(v, lx, ly)
    const at: [number, number] = [dx - sel.slot.x, dy - sel.slot.y]
    if (side >= 0) hit = 'width'
    // A single line or shape has its own handles (spec/shape.md, Editing).
    let reshape = -1
    const rs = this.reshapeTarget()
    if (rs && side < 0) {
      if (this.isVertex(rs.el)) {
        const d = this.vertexHandles(rs.el, rs.slot).map(([px, py]) => Math.hypot(lx - (v.offsetX + px * v.scale), ly - (v.offsetY + py * v.scale)))
        const best = Math.min(...d)
        if (best <= HANDLE_HIT) reshape = d.indexOf(best)
        else if (hit !== 'move') hit = null
      } else if (hit === 'rotate') reshape = 4
      else if (typeof hit === 'number') reshape = [0, 1, 3, 2][hit]!
    }
    if (hit === null && side < 0 && reshape < 0) return false
    // Shift or Alt on the inside is the lasso's toggle / rectangle. On a handle it starts the drag; a click without a drag is the lasso's (see onUp).
    if ((e.shiftKey || e.altKey) && hit === 'move' && reshape < 0) return false
    // A press inside the box on an element that is not selected picks that element (lasso/tap path), it does not move.
    if (hit === 'move') {
      const id = selectTap(shownElements(sel.slot.page) as El[], at)
      if (id !== null && !sel.els.some((x) => x.id === id)) return false
    }
    this.mode = 'xform'
    const width = side >= 0
    this.xform = {
      id: e.pointerId,
      kind: reshape >= 0 ? 'reshape' : width ? 'width' : hit === 'move' || hit === 'rotate' ? (hit as 'move' | 'rotate') : 'scale',
      corner: reshape >= 0 ? reshape : width ? side : typeof hit === 'number' ? hit : -1,
      slot: sel.slot,
      ids: sel.els.map((x) => x.id as string),
      b,
      angle,
      start: at,
      cur: at,
      shift: e.shiftKey,
      down: { x: e.clientX, y: e.clientY, doc: [dx, dy], shift: e.shiftKey, alt: e.altKey },
    }
    e.preventDefault()
    try {
      this.canvas?.focus({ preventScroll: true })
    } catch {
      // focus is a convenience
    }
    return true
  }

  /** A screen point `(x, y)` turned back by `angle` degrees about `(cx, cy)`: where it lies in the selection frame. */
  private intoFrame(x: number, y: number, cx: number, cy: number, angle: number): [number, number] {
    if (!angle) return [x, y]
    const a = (-angle * Math.PI) / 180
    const dx = x - cx, dy = y - cy
    return [cx + dx * Math.cos(a) - dy * Math.sin(a), cy + dx * Math.sin(a) + dy * Math.cos(a)]
  }

  /** The op the drag would make, or null when it changes nothing. */
  private xformOp(x: Xform): Op | null {
    const base = { pageId: x.slot.page.id, ids: x.ids }
    const { b } = x
    const dx = x.cur[0] - x.start[0]
    const dy = x.cur[1] - x.start[1]
    if (x.kind === 'width') {
      const w = this.widthDrag(x)
      return w === null ? null : { op: 'setTextBoxWidth', pageId: base.pageId, id: x.ids[0], width: w }
    }
    if (x.kind === 'move') return dx || dy ? { op: 'move', ...base, dx, dy } : null
    if (x.kind === 'reshape') return this.reshapeOp(x)
    if (x.kind === 'rotate') {
      const cx = (b.left + b.right) / 2
      const cy = (b.top + b.bottom) / 2
      const turn = Math.atan2(x.cur[1] - cy, x.cur[0] - cx) - Math.atan2(x.start[1] - cy, x.start[0] - cx)
      let angle = ((((turn * 180) / Math.PI + 180) % 360) + 360) % 360 - 180
      // Near a multiple of 45 degrees (turned since the pick) it snaps there.
      const total = x.angle + angle
      const snapped = Math.round(total / 45) * 45
      if (Math.abs(total - snapped) <= 4) angle = snapped - x.angle
      return Number.isFinite(angle) && Math.abs(angle) > 1e-9 ? { op: 'rotate', ...base, angle } : null
    }
    // The anchor is the opposite corner; (vx, vy) runs from it to the grabbed corner.
    const right = x.corner % 2 === 1
    const bottom = x.corner >= 2
    if (x.angle) return this.turnedScale(x, base, right, bottom)
    const anchor: [number, number] = [right ? b.left : b.right, bottom ? b.top : b.bottom]
    const vx = (right ? b.right : b.left) - anchor[0]
    const vy = (bottom ? b.bottom : b.top) - anchor[1]
    const nx = vx + dx
    const ny = vy + dy
    let sx = vx ? nx / vx : 1
    let sy = vy ? ny / vy : 1
    if (this.ratioLock !== x.shift) {
      const d = vx * vx + vy * vy
      if (d === 0) return null
      sx = sy = (nx * vx + ny * vy) / d
    }
    sx = Math.max(MIN_SCALE, sx)
    sy = Math.max(MIN_SCALE, sy)
    return Number.isFinite(sx) && Number.isFinite(sy) && (sx !== 1 || sy !== 1) ? { op: 'scale', ...base, sx, sy, anchor } : null
  }

  /** A corner drag on a turned selection: the box keeps its shape (both axes scale alike) and the opposite corner stays. */
  private turnedScale(x: Xform, base: { pageId: string; ids: string[] }, right: boolean, bottom: boolean): Op | null {
    const { b } = x
    const cx = (b.left + b.right) / 2, cy = (b.top + b.bottom) / 2
    const local = (p: readonly [number, number]) => this.intoFrame(p[0], p[1], cx, cy, x.angle)
    const [ax, ay] = [right ? b.left : b.right, bottom ? b.top : b.bottom]
    const vx = (right ? b.right : b.left) - ax
    const vy = (bottom ? b.bottom : b.top) - ay
    const [sx0, sy0] = local(x.start)
    const [cx1, cy1] = local(x.cur)
    const nx = vx + cx1 - sx0
    const ny = vy + cy1 - sy0
    const d = vx * vx + vy * vy
    if (d === 0) return null
    const k = Math.max(MIN_SCALE, (nx * vx + ny * vy) / d)
    if (!Number.isFinite(k) || Math.abs(k - 1) < 1e-3) return null
    const a = (x.angle * Math.PI) / 180
    const ox = ax - cx, oy = ay - cy
    const anchor: [number, number] = [cx + ox * Math.cos(a) - oy * Math.sin(a), cy + ox * Math.sin(a) + oy * Math.cos(a)]
    return { op: 'scale', ...base, sx: k, sy: k, anchor }
  }

  /** The drag in progress as a canvas matrix for the selected elements (page coordinates); null when nothing moves or it is no move/scale/turn. */
  private selMatrix(x: Xform): { ids: Set<string>; m: Affine } | null {
    if (x.kind === 'width' || x.kind === 'reshape') return null
    const op = this.xformOp(x)
    if (!op) return null
    const ids = new Set(x.ids)
    if (op.op === 'move') return { ids, m: selectionMatrix({ dx: op.dx as number, dy: op.dy as number }) }
    if (op.op === 'scale') return { ids, m: selectionMatrix({ sx: op.sx as number, sy: op.sy as number, anchor: op.anchor as [number, number] }) }
    if (op.op === 'rotate') {
      // The op turns the elements about the center of their plain bounds.
      const pb = selectionBounds(x.slot.page.elements.filter((e) => ids.has((e as El).id as string)) as El[])
      if (!pb) return null
      return { ids, m: selectionMatrix({ turn: op.angle as number, pivot: [(pb.left + pb.right) / 2, (pb.top + pb.bottom) / 2] }) }
    }
    return null
  }

  /** The selection box as the drag stands: bounds in page coordinates and its turn in degrees. */
  private preview(x: Xform): { b: Bounds; angle: number } {
    const op = this.xformOp(x)
    const { b, angle } = x
    if (!op) return { b, angle }
    if (op.op === 'reshapeStroke') {
      const sh = op.shape as Shape | undefined
      if (sh && sh.kind !== 'triangle') {
        const o = sh as unknown as Record<'x' | 'y' | 'width' | 'height' | 'rotation', number>
        return { b: { left: o.x, right: o.x + o.width, top: o.y, bottom: o.y + o.height }, angle: o.rotation }
      }
      const xs = (op.points as number[][]).map((p) => p[0]!), ys = (op.points as number[][]).map((p) => p[1]!)
      return { b: { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) }, angle: 0 }
    }
    if (op.op === 'setTextBoxWidth') {
      const el = x.slot.page.elements.find((e) => (e as El).id === x.ids[0]) as El | undefined
      return { b: (el && selectionBounds([{ ...el, width: op.width }])) || b, angle }
    }
    if (op.op === 'move') {
      const dx = op.dx as number
      const dy = op.dy as number
      return { b: { left: b.left + dx, right: b.right + dx, top: b.top + dy, bottom: b.bottom + dy }, angle }
    }
    const [cx, cy] = [(b.left + b.right) / 2, (b.top + b.bottom) / 2]
    if (op.op === 'rotate') {
      // The op turns the elements about the center of their plain bounds.
      const sel = x.slot.page.elements.filter((e) => x.ids.includes((e as El).id as string)) as El[]
      const pb = selectionBounds(sel)
      const [px, py] = pb ? [(pb.left + pb.right) / 2, (pb.top + pb.bottom) / 2] : [cx, cy]
      const t = ((op.angle as number) * Math.PI) / 180
      const nx = px + (cx - px) * Math.cos(t) - (cy - py) * Math.sin(t)
      const ny = py + (cx - px) * Math.sin(t) + (cy - py) * Math.cos(t)
      const hw = (b.right - b.left) / 2, hh = (b.bottom - b.top) / 2
      return { b: { left: nx - hw, right: nx + hw, top: ny - hh, bottom: ny + hh }, angle: angle + (op.angle as number) }
    }
    const [ax, ay] = op.anchor as [number, number]
    const sx = op.sx as number
    const sy = op.sy as number
    if (angle) {
      const nx = ax + (cx - ax) * sx
      const ny = ay + (cy - ay) * sy
      const hw = ((b.right - b.left) / 2) * sx, hh = ((b.bottom - b.top) / 2) * sy
      return { b: { left: nx - hw, right: nx + hw, top: ny - hh, bottom: ny + hh }, angle }
    }
    return { b: { left: ax + (b.left - ax) * sx, right: ax + (b.right - ax) * sx, top: ay + (b.top - ay) * sy, bottom: ay + (b.bottom - ay) * sy }, angle: 0 }
  }

  /** The one selected stroke that is a 2-point line or a known shape: its handles reshape it. */
  private reshapeTarget(): { el: El; slot: Slot } | null {
    if (this.tool !== 'lasso') return null
    const sel = this.selected()
    if (!sel || sel.els.length !== 1 || !this.canEdit(sel.slot.page.id)) return null
    const el = sel.els[0]!
    if (el.type !== 'stroke') return null
    if (isKnownShape(el.shape)) return { el, slot: sel.slot }
    return !('shape' in el) && (el.points as unknown[]).length === 2 ? { el, slot: sel.slot } : null
  }

  /** Lines and triangles have vertex handles; rect and circle a frame. */
  private isVertex(el: El): boolean {
    return !isKnownShape(el.shape) || el.shape.kind === 'triangle'
  }

  /** The vertex handles of a line or triangle in document coordinates, from `op` while a reshape drag is under way. */
  private vertexHandles(el: El, slot: Slot, op: Op | null = null): [number, number][] {
    const sh = (op ? op.shape : el.shape) as Shape | undefined
    const v = (sh && sh.kind === 'triangle' ? sh.vertices : op ? op.points : el.points) as number[][]
    return v.map((p) => [p[0]! + slot.x, p[1]! + slot.y])
  }

  /** The `reshapeStroke` op a handle drag (or a keyboard step: `to` given) makes, or null when nothing changes. */
  private reshapeOp(x: Pick<Xform, 'slot' | 'ids' | 'corner' | 'shift' | 'cur'>, to: readonly number[] = x.cur, snap = true): Op | null {
    const el = x.slot.page.elements.find((e) => (e as El).id === x.ids[0]) as El | undefined
    if (!el || el.type !== 'stroke') return null
    let ns: Shape | null = null
    let points: number[][]
    if (isKnownShape(el.shape)) {
      const sh = el.shape
      ns = x.corner === 4 ? { ...sh, rotation: shapeRotate(sh, to) } : shapeResize(sh, sh.kind === 'triangle' ? `v${x.corner}` : ['nw', 'ne', 'se', 'sw'][x.corner]!, to, this.ratioLock !== x.shift)
      const np = ns && shapeCorners(ns)
      if (!np) return null
      points = np
    } else {
      const old = el.points as number[][]
      const [nx, ny] = snap ? lineSnapEnd(old[1 - x.corner]!, to) : [to[0]!, to[1]!] // a key step is exact, the snap would undo a 1 pt perpendicular step
      points = old.map((p, i) => (i === x.corner ? [round2(nx), round2(ny), ...p.slice(2)] : [...p]))
    }
    if (JSON.stringify(points) === JSON.stringify(el.points) && JSON.stringify(ns) === JSON.stringify(el.shape ?? null)) return null
    return { op: 'reshapeStroke', pageId: x.slot.page.id, id: el.id, ...(ns ? { shape: ns } : {}), points }
  }

  /** Ctrl+Arrow: moves the last handle (line end, triangle v2, rect/circle se corner) by (dx, dy) pt; a run within 500 ms is one undo step. False: not a single line or shape. */
  resizeStep(dx: number, dy: number): boolean {
    const rs = this.reshapeTarget()
    if (!rs || this.busy()) return false
    const sh = rs.el.shape
    const line = !isKnownShape(sh)
    const at = line ? (rs.el.points as number[][])[1]! : handlePoint(sh, 2)
    const op = this.reshapeOp({ slot: rs.slot, ids: [rs.el.id as string], corner: line ? 1 : 2, shift: false, cur: [0, 0] }, [at[0]! + dx, at[1]! + dy], false)
    return op ? this.nudgeWith(op, `${rs.slot.page.id}:${rs.el.id}:r`) : true
  }

  /** A single selected text box that can be edited: the points of its two side handles (document coordinates). */
  private textSel(): { el: El; l: [number, number]; r: [number, number] } | null {
    if (this.tool !== 'lasso') return null
    const sel = this.selected()
    if (!sel || sel.els.length !== 1 || !this.canEdit(sel.slot.page.id)) return null
    const el = sel.els[0]!
    if (!isTextBox(el)) return null
    const w = Math.max(WIDTH_MIN, el.width as number)
    const a = (((el.rotation as number | undefined) ?? 0) * Math.PI) / 180
    const cx = (el.x as number) + w / 2 + sel.slot.x
    const cy = (el.y as number) + textHeight(el) / 2 + sel.slot.y
    const ux = (Math.cos(a) * w) / 2, uy = (Math.sin(a) * w) / 2
    return { el, l: [cx - ux, cy - uy], r: [cx + ux, cy + uy] }
  }

  /** The width a side-handle drag would give, or null for no change. */
  private widthDrag(x: Xform): number | null {
    const el = x.slot.page.elements.find((e) => (e as El).id === x.ids[0]) as El | undefined
    if (!el || !isTextBox(el)) return null
    const w = Math.max(WIDTH_MIN, el.width as number)
    const a = (((el.rotation as number | undefined) ?? 0) * Math.PI) / 180
    const along = (x.cur[0] - x.start[0]) * Math.cos(a) + (x.cur[1] - x.start[1]) * Math.sin(a)
    const nw = Math.max(WIDTH_MIN, w + (x.corner === 1 ? along : -along))
    return Number.isFinite(nw) && Math.abs(nw - w) >= 0.01 ? nw : null
  }

  /** Applies one edit: it is one undo step and joins the save queue. Returns the error code or null. */
  private applyEdit(op: Op, extra: { ids?: string[] } = {}): string | null {
    this.clearNudge() // nudge() reads its run before calling this and sets a new one after
    this.lastDot = null
    const err = this.history.doOp(op, { ...this.ctx(), ...extra })
    if (err === 'pageReadOnly') this.onBlocked()
    else if (err === 'elementNotFound') this.clearSelection() // the selection is stale
    else if (err) this.message('historyNotApplied')
    this.redraw()
    if (!err) {
      this.queue.commit(this.history.note)
      this.onChange()
    }
    return err
  }

  private finishXform(): void {
    const x = this.xform
    this.xform = null
    const op = x && this.xformOp(x)
    if (op && op.op === 'rotate') this.selTurn += op.angle as number
    if (op) this.applyEdit(op)
    else this.redraw()
  }

  /** The selection when it can be edited now (not mid-drag), with its bounds in page coordinates. */
  private editable() {
    const sel = this.selected()
    const b = sel && selectionBounds(sel.els)
    return sel && b && !this.busy() && this.canEdit(sel.slot.page.id) ? { sel, b } : null
  }

  /** [복사] / Ctrl+C: the selected elements (page order) into the tab's clipboard. Works read-only; the note and the selection stay. */
  copySelection(): boolean {
    const sel = this.selected()
    if (!sel || this.leaving) return false
    elementClipboard.set(sel.els)
    return true
  }

  /** [잘라내기] / Ctrl+X: copy, then delete (undo brings the elements back, the clipboard stays). */
  cutSelection(): boolean {
    const sel = this.editable()?.sel
    if (!sel) return false
    const els = structuredClone(sel.els)
    // The clipboard is replaced only once the delete went through.
    if (!this.deleteSelection()) return false
    elementClipboard.set(els)
    return true
  }

  /** [삭제] / Delete. */
  deleteSelection(): boolean {
    const e = this.editable()
    return !!e && !this.applyEdit({ op: 'delete', pageId: e.sel.slot.page.id, ids: e.sel.els.map((x) => x.id) })
  }

  /** [색]: every stroke of the selection (one op). */
  setSelectionColor(color: string): boolean {
    const e = this.editable()
    return !!e && !this.applyEdit({ op: 'setStrokeColor', pageId: e.sel.slot.page.id, ids: e.sel.els.map((x) => x.id), color })
  }

  /** [링크]: puts, changes or (null) removes the link of the selection (one op, spec link.md). */
  setSelectionLink(link: LinkTo | null): boolean {
    const e = this.editable()
    return !!e && !this.applyEdit({ op: 'setLink', pageId: e.sel.slot.page.id, ids: e.sel.els.map((x) => x.id), link }, { ids: [newId()] })
  }

  /** [두께]: every stroke of the selection (one op). */
  setSelectionWidth(width: number): boolean {
    const e = this.editable()
    return !!e && !this.applyEdit({ op: 'setStrokeWidth', pageId: e.sel.slot.page.id, ids: e.sel.els.map((x) => x.id), width })
  }

  /**
   * Ctrl+V: the clipboard goes centered on the pointer when it is over a page, else on the middle of the view; the new
   * elements become the selection. False: empty clipboard or the page cannot be edited.
   */
  pasteClipboard(): boolean {
    const elements = elementClipboard.get()
    if (elements.length === 0) return false
    const target = this.pasteTarget()
    if (!target) return false
    const { slot, at } = target
    const all = Array.from({ length: pasteIdCount(elements) }, () => newId())
    const ids = all.slice(0, elements.length)
    const err = this.applyEdit({ op: 'paste', pageId: slot.page.id, ...this.layerField(slot.page), elements, target: { pageId: slot.page.id, center: at } }, { ids: all })
    if (err) return false
    this.setSelection(slot.page.id, ids)
    return true
  }

  /** Plain text from the system clipboard (a paste event): a new text box, half the page wide, centered like pasted elements. */
  pasteText(text: string): boolean {
    const t = normalizeNewlines(text)
    if (isBlankText(t)) return false
    const target = this.pasteTarget()
    if (!target) return false
    const { slot, at } = target
    const width = slot.page.width / 2
    const h = layoutText({ type: 'text', width, text: t, runs: [], size: SIZE_DEFAULT }).height
    const id = newId()
    const err = this.applyEdit({ op: 'createTextBox', pageId: slot.page.id, ...this.layerField(slot.page), x: at[0] - width / 2, y: at[1] - h / 2, width, text: t, runs: [] }, { ids: [id] })
    if (err) return false
    this.setSelection(slot.page.id, [id])
    return true
  }

  /**
   * An image file from the file picker, a drop or a paste (Story 4.13): converted when needed, stored, then one `insertImage`
   * (one undo step) centered on `clientAt` when that is over a page (a drop), else on the pointer or the middle of the view.
   * Not an image: nothing happens. Resolves to whether an image went in.
   */
  async insertImage(file: Blob, clientAt?: { x: number; y: number } | 'center'): Promise<boolean> {
    const host = this.images
    if (!host || this.readOnly || this.leaving) return false
    const p = await host.prepare(file)
    if (this.readOnly || this.leaving) return false // changed while the file was read
    if ('error' in p) {
      const m = { tooLarge: 'imageTooLarge', convertFailed: 'imageConvertFailed', unsupported: 'imageUnsupported', unreadable: 'imageUnreadable', storeFailed: 'imageStoreFailed' } as const
      if (p.error !== 'ignored') this.message(m[p.error])
      return false
    }
    // Only after the bytes are stored; the page is chosen now, not when the file was picked.
    const target = this.pasteTarget(clientAt)
    if (!target) return false
    const { slot, at } = target
    // A drop on a sticky: it takes no image, and the page under it gets none.
    if (typeof clientAt === 'object' && this.covered(at[0] + slot.x, at[1] + slot.y)) return false
    const size = imageInitialSize(p.pxWidth, p.pxHeight, slot.page.width, slot.page.height)
    const id = newId()
    const err = this.applyEdit(
      { op: 'insertImage', pageId: slot.page.id, ...this.layerField(slot.page), asset: p.hash, ext: p.ext, pxWidth: p.pxWidth, pxHeight: p.pxHeight, width: size.width, height: size.height, x: at[0] - size.width / 2, y: at[1] - size.height / 2 },
      { ids: [id] },
    )
    if (err) return false
    this.setSelection(slot.page.id, [id])
    if (p.converted) this.message('imageConverted')
    return true
  }

  /** Where Ctrl+V puts things: `clientAt` or the pointer when it is over a page, else the middle of the view. Null when nothing can be pasted there. */
  private pasteTarget(clientAt?: { x: number; y: number } | 'center'): { slot: Slot; at: [number, number] } | null {
    if (this.busy() || !this.canvas) return null
    let at: [number, number] | null = null
    let slot: Slot | undefined
    const from = clientAt === 'center' ? null : (clientAt ?? this.pointer)
    if (from) {
      const [lx, ly] = this.local(from.x, from.y)
      const [dx, dy] = toPage(this.viewport, lx, ly)
      slot = this.hit(dx, dy)
      if (slot) at = [dx - slot.x, dy - slot.y]
    }
    if (!slot || !at) {
      const [dx, dy] = toPage(this.viewport, this.cssW / 2, this.cssH / 2)
      slot = this.hit(dx, dy) ?? this.current
      if (!slot) return null
      at = [dx - slot.x, dy - slot.y]
      // Over a gap between pages: the current page's middle.
      if (!this.hit(dx, dy)) at = [slot.page.width / 2, slot.page.height / 2]
    }
    if (!this.canEdit(slot.page.id) || at.some((v) => !Number.isFinite(v))) return null
    return { slot, at }
  }

  // ---- text boxes (Story 4.10) ----

  get editing(): boolean {
    return this.edit !== null
  }

  /** The stored box under the edit, or undefined once it is gone (undo, a merge). */
  private stored(ed: Edit): El | undefined {
    const els = ed.sticky ? this.sticky(ed.pageId, ed.sticky)?.elements : this.history.note.pages.find((p) => p.id === ed.pageId)?.elements
    return (els as El[] | undefined)?.find((e) => e?.id === ed.id)
  }

  private draftEl(ed: Edit): El {
    return { ...ed.el, text: ed.text, runs: ed.runs }
  }

  private startEdit(slot: Slot, el: El, isNew: boolean, sticky?: string): void {
    this.clearSelection()
    const text = isNew ? '' : (el.text as string)
    const runs = isNew ? [] : (normalizeRuns(Array.isArray(el.runs) ? el.runs : [], cpLen(text)))
    const { text: _t, runs: _r, ...rest } = el
    const end = cpLen(text)
    this.edit = { pageId: slot.page.id, sticky, id: el.id as string, isNew, el: rest, text, runs, before: isNew ? null : { text, runs }, sel: [end, end], pending: null }
    this.lastEdit = ''
    this.redraw()
  }

  /** A new empty box with its top-left at (x, y) of the page, half the page wide, in edit; in a sticky: of it, and kept inside. */
  private startNew(slot: Slot, x: number, y: number, sticky?: Sticky): void {
    const half = slot.page.width / 2
    const at = sticky ? stickyTextBox(x, sticky.width, half) : { x, width: half }
    const el: El = { id: newId(), type: 'text', x: at.x, y, width: at.width, rotation: 0, size: getToolSizes().text, color: COLOR_DEFAULT, bold: false, italic: false }
    this.startEdit(slot, el, true, sticky?.id)
  }

  /** Text tool + Enter: a new box in the page at the middle of the view. */
  createTextAtCenter(): boolean {
    if (this.edit || this.busy() || !this.canvas || this.readOnly || this.leaving) return false
    const [dx, dy] = toPage(this.viewport, this.cssW / 2, this.cssH / 2)
    const slot = this.hit(dx, dy) ?? this.current
    if (!slot) return false
    if (!this.canEdit(slot.page.id)) return !this.onBlockedIfLocked(slot.page.id)
    const inside = this.hit(dx, dy) !== undefined
    const w = slot.page.width / 2
    const x = Math.min(Math.max(0, (inside ? dx - slot.x : slot.page.width / 2) - w / 2), Math.max(0, slot.page.width - w))
    const y = Math.max(0, inside ? dy - slot.y : slot.page.height / 2)
    this.startNew(slot, x, y)
    return true
  }

  /** The blocked notice of a press; a press on a link is not a try to write. */
  private blockedPress(): void {
    if (!this.linkTap) this.onBlocked()
  }

  private onBlockedIfLocked(pageId: string): boolean {
    if (!this.readOnly && this.history.isLocked(pageId)) {
      this.blockedPress()
      return true
    }
    return false
  }

  /** Text tool: a press on a text box edits it; on any other spot of a page it starts a box there. */
  private textDown(e: PointerEvent): void {
    e.preventDefault()
    if (this.readOnly) return
    const s = this.under(e)
    if (!s) return
    if (this.onBlockedIfLocked(s.page.id)) return
    const p = this.point(e, e.timeStamp, undefined, s)!
    // On a sticky the box is looked for, and made, in it.
    const on = stickyUnder(s.page.elements, p[0]!, p[1]!)
    const x = p[0]! - (on?.x ?? 0), y = p[1]! - (on?.y ?? 0)
    // On an existing text box: edit it. Anywhere else (strokes and images do not block): a new box.
    const boxes = ((on ? on.elements : shownElements(s.page)) as El[]).filter(isTextBox)
    const hit = boxes.find((b) => b.id === selectTap(boxes, [x, y]))
    if (hit) return this.startEdit(s, hit, false, on?.id)
    this.startNew(s, x, y, on)
  }

  /** Paint bucket and sticky tool: a press remembers its spot; the tap (release near it) fills the area or makes a note there. */
  private fillDown(e: PointerEvent): void {
    e.preventDefault()
    const s = this.under(e)
    if (!s || this.onBlockedIfLocked(s.page.id)) return
    const p = this.point(e, e.timeStamp, undefined, s)!
    if (this.covered(p[0]! + s.x, p[1]! + s.y)) return
    this.fillTap = { pointer: e.pointerId, x: e.clientX, y: e.clientY, pageId: s.page.id, at: [p[0]!, p[1]!] }
  }

  /** Eyedropper: a press rasters the page in Light colors; a loupe follows the finger; the release picks (`fill.pick`). */
  private pickDown(e: PointerEvent): void {
    e.preventDefault()
    const s = this.under(e)
    if (!s) return
    const { page } = s
    const scale = Math.min(2, Math.sqrt(4e6 / (page.width * page.height)))
    const pk: PickState = { pointer: e.pointerId, sx: s.x, sy: s.y, scale, w: Math.ceil(page.width * scale), h: Math.ceil(page.height * scale), px: null, loaded: Promise.resolve(), x: e.clientX, y: e.clientY }
    this.pick = pk
    pk.loaded = (async () => {
      try {
        const [{ renderPageRaster }, { sharedAssetStore }] = await Promise.all([import('../../export/pageRaster'), import('../../sync/imageWiring')])
        pk.px = await renderPageRaster(page, pk.w, pk.h, sharedAssetStore(), { scale, alpha: true, rgba: true })
      } catch {
        /* px stays null: the release says it failed */
      }
      if (this.pick === pk) this.redraw()
    })()
    this.redraw()
  }

  /** Byte offset in the raster of the pixel under the finger, or null off the page or before the raster is there. */
  private pickPixel(pk: PickState): number | null {
    const [dx, dy] = toPage(this.viewport, ...this.local(pk.x, pk.y))
    const x = Math.floor((dx - pk.sx) * pk.scale), y = Math.floor((dy - pk.sy) * pk.scale)
    return !pk.px || !(x >= 0 && y >= 0 && x < pk.w && y < pk.h) ? null : (y * pk.w + x) * 4
  }

  private pickColor(pk: PickState): string | null {
    const o = this.pickPixel(pk)
    return o === null ? null : fillPick(pk.px![o]!, pk.px![o + 1]!, pk.px![o + 2]!, pk.px![o + 3]!)
  }

  private async pickEnd(pk: PickState): Promise<void> {
    await pk.loaded
    if (this.pick === pk) this.pick = null
    this.redraw()
    if (!pk.px) {
      this.message('fillFailed')
      return this.onPickEnd(null)
    }
    const c = this.pickColor(pk)
    if (c === null) this.message('eyedropperTransparent') // transparent, or released off the page
    this.onPickEnd(c)
  }

  /** The loupe: the pixels around the finger magnified in a circle, and a chip with the colour a release would pick. */
  private paintLoupe(ctx: CanvasRenderingContext2D, pk: PickState): void {
    const R = 44, N = 9, cell = (2 * R) / N
    const [fx, fy] = this.local(pk.x, pk.y)
    const up = fy > 2 * R + 90 // above the finger, else below
    const cx = fx, cy = fy + (up ? -R - 56 : R + 56)
    const o = this.pickPixel(pk)
    const hex = this.pickColor(pk)
    ctx.save()
    ctx.beginPath()
    ctx.arc(cx, cy, R, 0, Math.PI * 2)
    ctx.clip()
    ctx.fillStyle = '#fff'
    ctx.fillRect(cx - R, cy - R, 2 * R, 2 * R)
    if (o !== null && pk.px) {
      const p = o / 4, px0 = p % pk.w, py0 = Math.floor(p / pk.w)
      for (let j = 0; j < N; j++) {
        for (let i = 0; i < N; i++) {
          const x = px0 + i - (N >> 1), y = py0 + j - (N >> 1)
          if (x < 0 || y < 0 || x >= pk.w || y >= pk.h) continue
          const q = (y * pk.w + x) * 4
          ctx.fillStyle = `rgba(${pk.px[q]},${pk.px[q + 1]},${pk.px[q + 2]},${pk.px[q + 3]! / 255})`
          ctx.fillRect(cx - R + i * cell, cy - R + j * cell, cell + 0.5, cell + 0.5)
        }
      }
      ctx.lineWidth = 2
      ctx.strokeStyle = '#000'
      ctx.strokeRect(cx - cell / 2, cy - cell / 2, cell, cell)
    }
    ctx.restore()
    ctx.beginPath()
    ctx.arc(cx, cy, R - 1, 0, Math.PI * 2)
    ctx.lineWidth = 3
    ctx.strokeStyle = 'rgba(0,0,0,0.54)'
    ctx.stroke()
    const by = cy + (up ? R + 4 : -R - 28)
    ctx.fillStyle = '#fff'
    ctx.strokeStyle = 'rgba(0,0,0,0.26)'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.roundRect(cx - 40, by, 80, 24, 12)
    ctx.fill()
    ctx.stroke()
    if (hex) {
      ctx.fillStyle = hex
      ctx.beginPath()
      ctx.arc(cx - 26, by + 12, 7, 0, Math.PI * 2)
      ctx.fill()
      ctx.strokeStyle = 'rgba(0,0,0,0.38)'
      ctx.stroke()
    }
    ctx.fillStyle = '#222'
    ctx.font = '11px sans-serif'
    ctx.textBaseline = 'middle'
    ctx.fillText(hex ?? '--', cx - 14, by + 12)
  }

  /**
   * Rasters the page in Light colors, finds the region (`fill.region`) and adds one `fill` element (one undo step).
   * shortcut: runs on the main thread, a 4 MP page can stall a moment; move it to a worker if that shows.
   */
  private async fill(t: { pageId: string; at: [number, number] }): Promise<void> {
    if (this.filling) return
    this.filling = true
    try {
      const page = this.history.note.pages.find((p) => p.id === t.pageId)
      if (!page) return
      const scale = Math.min(2, Math.sqrt(4e6 / (page.width * page.height)))
      const wPx = Math.ceil(page.width * scale), hPx = Math.ceil(page.height * scale)
      const color = this.fillColor.slice(0, 7)
      const tolerance = this.fillTolerance, gap = this.fillGap
      const [{ renderPageRaster }, { sharedAssetStore }] = await Promise.all([import('../../export/pageRaster'), import('../../sync/imageWiring')])
      const layerId = this.layerField(page).layerId
      // [활성 레이어]: only that layer's elements, drawn alone (visible, opacity 1, normal) on the page ground.
      const src = this.fillSource === 'active' && layerId ? onlyLayer(page, layerId) : page
      const rgba = await renderPageRaster(src, wPx, hPx, sharedAssetStore(), { scale, alpha: true, rgba: true })
      if (!rgba) return this.message('fillFailed')
      const out = fillRegion({ rgba, width: wPx, height: hPx, start: [Math.floor(t.at[0] * scale), Math.floor(t.at[1] * scale)], color, tolerance, gap })
      // The note may have changed while the raster was made.
      if (!this.canEdit(t.pageId) || !this.history.note.pages.some((p) => p.id === t.pageId)) return
      if (out.path.length === 0) return // same color or off the page: no operation
      const err = this.applyEdit({ op: 'addFill', pageId: t.pageId, fill: { id: newId(), type: 'fill', ...(layerId && { layerId }), color, path: fillPathToPage(out.path, scale), tolerance } })
      if (!err && out.simplified) this.message('fillSimplified')
    } catch {
      this.message('fillFailed')
    } finally {
      this.filling = false
    }
  }

  /**
   * A second press right after the first, on a text box, in any tool: edit it. Takes the dot the pen drew on the
   * first press back. True: the press is used up.
   */
  private doubleDown(e: PointerEvent): boolean {
    const prev = this.lastTap
    const dot = this.lastDot // only the dot of the press right before this one counts
    this.lastDot = null
    this.lastTap = { t: e.timeStamp, x: e.clientX, y: e.clientY }
    if (this.tool === 'eraser' || this.tool === 'laser') return false
    if (e.pointerType === 'pen' && (this.tool === 'pen' || this.tool === 'shape')) return false // stylus taps are ink
    if (this.tool === 'lasso' && this.onHandle(e)) return false
    const at = this.point(e, e.timeStamp)
    if (at && this.stickyAt(at[0]!, at[1]!)) return false
    if (!prev || e.button !== 0 || e.timeStamp - prev.t > DOUBLE_MS || Math.hypot(e.clientX - prev.x, e.clientY - prev.y) > DOUBLE_SLOP) return false
    const s = this.under(e)
    if (!s || this.readOnly || !this.canEdit(s.page.id)) return false
    const p = this.point(e, e.timeStamp, undefined, s)!
    const boxes = (shownElements(s.page) as El[]).filter(isTextBox)
    const id = selectTap(boxes, [p[0]!, p[1]!])
    const el = boxes.find((b) => b.id === id)
    if (!el) return false
    this.lastTap = null
    if (dot === this.history.undoDepth) this.replay('undo')
    e.preventDefault()
    this.startEdit(s, el, false)
    return true
  }

  /** The press lands on a handle of the selection (a corner, the rotate handle or a text box side). */
  private onHandle(e: PointerEvent): boolean {
    const sel = this.selected()
    const fr = sel && this.frameOf(sel.els)
    if (!sel || !fr || loneSticky(sel.els)) return false
    const { b } = fr
    const v = this.viewport
    const [lx, ly] = this.local(e.clientX, e.clientY)
    const rs = this.reshapeTarget()
    if (rs && this.isVertex(rs.el) && this.vertexHandles(rs.el, rs.slot).some(([px, py]) => Math.hypot(lx - (v.offsetX + px * v.scale), ly - (v.offsetY + py * v.scale)) <= HANDLE_HIT)) return true
    const sx = (x: number) => v.offsetX + (x + sel.slot.x) * v.scale
    const sy = (y: number) => v.offsetY + (y + sel.slot.y) * v.scale
    const [fx, fy] = this.intoFrame(lx, ly, (sx(b.left) + sx(b.right)) / 2, (sy(b.top) + sy(b.bottom)) / 2, fr.angle)
    const hit = hitSelection(sx(b.left), sy(b.top), sx(b.right), sy(b.bottom), fx, fy)
    if (hit === 'rotate' || typeof hit === 'number') return true
    const ts = this.textSel()
    return !!ts && [ts.l, ts.r].some(([x, y]) => Math.hypot(lx - (v.offsetX + x * v.scale), ly - (v.offsetY + y * v.scale)) <= HANDLE_HIT)
  }

  /** The overlay's view of the edit: the box in CSS px on the canvas. Null when not editing. */
  editInfo(): EditInfo | null {
    const ed = this.edit
    if (!ed) return null
    const slot = this.slots().list.find((s) => s.page.id === ed.pageId)
    const sticky = ed.sticky ? this.sticky(ed.pageId, ed.sticky) : undefined
    if (!slot || (ed.sticky && !sticky) || (!ed.isNew && !this.stored(ed))) {
      this.edit = null // the page or the box went away under the edit
      return null
    }
    const v = this.viewport
    const el = this.draftEl(ed)
    const w = Math.max(WIDTH_MIN, ed.el.width as number)
    return {
      id: ed.id,
      left: v.offsetX + (slot.x + (sticky?.x ?? 0) + (ed.el.x as number)) * v.scale,
      top: v.offsetY + (slot.y + (sticky?.y ?? 0) + (ed.el.y as number)) * v.scale,
      width: w * v.scale,
      height: textHeight(el) * v.scale,
      scale: v.scale,
      rotation: (ed.el.rotation as number | undefined) ?? 0,
      text: ed.text,
      size: (ed.el.size as number | undefined) ?? SIZE_DEFAULT,
      w: this.cssW,
      h: this.cssH,
      format: formatAt(ed.el, ed.text, ed.runs, ed.sel, ed.pending && ed.pending.at === ed.sel[0] && ed.sel[0] === ed.sel[1] ? ed.pending.props : null),
    }
  }

  private emitEdit(): void {
    const info = this.editInfo()
    const key = JSON.stringify(info)
    if (key === this.lastEdit) return
    this.lastEdit = key
    this.onEdit(info)
  }

  /** The overlay's text changed (also during an IME composition): the runs follow, `sel` is the caret / selection in UTF-16 units. */
  editInput(value: string, selStart: number, selEnd: number): void {
    const ed = this.edit
    if (!ed) return
    const text = normalizeNewlines(value)
    ed.runs = retextRuns(ed.text, text, ed.runs, ed.pending?.props ?? {}, cpIndex(text, selEnd))
    ed.text = text
    ed.pending = null
    ed.sel = [cpIndex(text, selStart), cpIndex(text, selEnd)]
    this.redraw()
  }

  /** The caret or selection moved (UTF-16 units). A caret that moved drops the format waiting for the next input. */
  editSelect(selStart: number, selEnd: number): void {
    const ed = this.edit
    if (!ed) return
    const sel: [number, number] = [cpIndex(ed.text, selStart), cpIndex(ed.text, selEnd)]
    if (sel[0] === ed.sel[0] && sel[1] === ed.sel[1]) return
    ed.sel = sel
    if (ed.pending && (sel[0] !== sel[1] || sel[0] !== ed.pending.at)) ed.pending = null
    this.redraw()
  }

  /** Bar / Ctrl+B / Ctrl+I: the property on the selected text, or on the next input when there is no selection. */
  editFormat(props: Record<string, unknown>): void {
    const ed = this.edit
    if (!ed) return
    const [a, b] = ed.sel[0] <= ed.sel[1] ? ed.sel : [ed.sel[1], ed.sel[0]]
    if (a === b) ed.pending = { at: a, props: { ...ed.pending?.props, ...props } }
    else ed.runs = formatRange(ed.runs, cpLen(ed.text), a, b, props)
    this.redraw()
  }

  /** A side handle of the box in edit: `dx` page points along the box; the left handle only narrows or widens. */
  editWidth(dx: number, right: boolean): void {
    const ed = this.edit
    if (!ed || !Number.isFinite(dx)) return
    const slot = this.slots().list.find((s) => s.page.id === ed.pageId)
    if (!slot) return
    const w = Math.max(WIDTH_MIN, ed.el.width as number) + (right ? dx : -dx)
    const max = (ed.sticky ? this.sticky(ed.pageId, ed.sticky)?.width : undefined) ?? slot.page.width
    ed.el = { ...ed.el, width: Math.round(Math.min(max, Math.max(WIDTH_MIN, w)) * 100) / 100 }
    this.redraw()
  }

  /** Ends the edit: one `createTextBox` (new) or `editText` (changed), nothing for a blank new box or no change. */
  commitEdit(): void {
    const ed = this.edit
    if (!ed) return
    this.edit = null
    this.lastEdit = ''
    const apply = (op: Op, extra?: { ids: string[] }) => this.applyEdit(this.onTarget(ed.pageId, ed.sticky, op), extra)
    try {
      // A sticky that went away takes the edit with it: nothing goes on the page.
      if (ed.sticky && !this.sticky(ed.pageId, ed.sticky)) return
      if (this.readOnly || this.leaving || this.history.isLocked(ed.pageId)) {
        this.onBlockedIfLocked(ed.pageId)
      } else if (ed.isNew) {
        if (!isBlankText(ed.text)) {
          apply({ op: 'createTextBox', pageId: ed.pageId, ...(ed.sticky ? {} : this.layerField(this.history.note.pages.find((p) => p.id === ed.pageId))), x: ed.el.x, y: ed.el.y, width: ed.el.width, text: ed.text, runs: ed.runs }, { ids: [ed.id] })
        }
      } else {
        if (ed.before && (ed.text !== ed.before.text || JSON.stringify(ed.runs) !== JSON.stringify(ed.before.runs))) {
          apply({ op: 'editText', pageId: ed.pageId, id: ed.id, text: ed.text, runs: ed.runs })
        }
        // A new width on a stored box is its own op (and undo step).
        const stored = this.stored(ed)
        if (stored && typeof stored.width === 'number' && Math.abs((ed.el.width as number) - stored.width) > 0.01) {
          apply({ op: 'setTextBoxWidth', pageId: ed.pageId, id: ed.id, width: ed.el.width })
        }
      }
    } finally {
      this.redraw()
      this.onEdit(null)
    }
  }

  /** [크게]/[작게]: scales the selection by `factor` on both axes about the center of its box. */
  scaleSelection(factor: number): boolean {
    const e = this.editable()
    if (!e) return false
    const anchor = [(e.b.left + e.b.right) / 2, (e.b.top + e.b.bottom) / 2]
    return !this.applyEdit({ op: 'scale', pageId: e.sel.slot.page.id, ids: e.sel.els.map((x) => x.id), sx: factor, sy: factor, anchor })
  }

  /** [90° 회전] and the like: clockwise degrees about the center of the selection. */
  rotateSelection(angle: number): boolean {
    const e = this.editable()
    if (!e) return false
    const err = this.applyEdit({ op: 'rotate', pageId: e.sel.slot.page.id, ids: e.sel.els.map((x) => x.id), angle })
    if (!err) this.selTurn += angle
    return !err
  }

  /** Arrow keys: moves the selection by (dx, dy) page pt; a run within 500 ms is one undo step. False: nothing to move, the key is free. */
  nudge(dx: number, dy: number): boolean {
    const e = this.editable()
    if (!e) return false
    const ids = e.sel.els.map((x) => x.id as string)
    return this.nudgeWith({ op: 'move', pageId: e.sel.slot.page.id, ids, dx, dy }, `${e.sel.slot.page.id}:${ids.join()}`)
  }

  private nudgeWith(op: Op, key: string): boolean {
    const run = this.nudgeRun
    const depth = this.history.undoDepth
    if (this.applyEdit(op)) return true
    // Nothing else was recorded since the last nudge: this record folds into it.
    if (run && run.key === key && run.depth === depth && this.history.undoDepth === depth + 1) this.history.foldLastUndo()
    if (run) clearTimeout(run.timer)
    const timer = setTimeout(() => (this.nudgeRun = null), NUDGE_MS)
    this.nudgeRun = { key, depth: this.history.undoDepth, timer }
    return true
  }

  private lassoDown(e: PointerEvent): void {
    if (this.xformDown(e)) return
    const d = toPage(this.viewport, ...this.local(e.clientX, e.clientY))
    this.mode = 'lasso'
    this.lasso = { id: e.pointerId, shift: e.shiftKey, alt: e.altKey, x: e.clientX, y: e.clientY, moved: false, path: [d] }
    e.preventDefault()
    try {
      this.canvas?.focus({ preventScroll: true })
    } catch {
      // focus is a convenience
    }
  }

  /** The lasso ended: a click picks one element, a drag selects by the lasso (Alt: its rectangle). */
  private lassoUp(): void {
    const l = this.lasso
    this.lasso = null
    if (!l) return
    const at = l.path[0]!
    // The page the gesture started on, else the current one; judged in that page's coordinates.
    const slot = this.hit(at[0], at[1]) ?? this.current
    if (!slot) return this.redraw()
    const els = shownElements(slot.page) as El[]
    const loc = ([x, y]: [number, number]): [number, number] => [x - slot.x, y - slot.y]
    if (!l.moved) {
      const id = selectTap(els, loc(at))
      if (l.shift) {
        if (!id) return this.redraw()
        const ids = new Set(this.selection?.pageId === slot.page.id ? this.selection.ids : [])
        if (!ids.delete(id)) ids.add(id)
        return this.setSelection(slot.page.id, ids)
      }
      this.setSelection(slot.page.id, id ? [id] : [])
      // A placeholder that failed to download tries again when it is tapped.
      const hit = id ? els.find((e) => e?.id === id) : undefined
      if (hit?.type === 'image' && typeof hit.asset === 'string' && this.images?.state(hit.asset) === 'failed') this.images.retry(hit.asset)
      // [다시 시도] on the placeholder of a PDF page that failed.
      else if (!hit && this.images?.pdf?.state(slot.page) === 'failed') this.images.retry((slot.page.background as { asset: string }).asset)
      return
    }
    const end = l.path[l.path.length - 1]!
    const ids = l.alt ? selectRect(els, [...loc(at), ...loc(end)]) : selectLasso(els, l.path.map(loc))
    this.setSelection(slot.page.id, ids)
  }

  private build(points: number[][], id: string, straight = false, shape?: Shape, pen: Pen = this.pen(), layerId?: string): Stroke {
    return { id, type: 'stroke', ...(layerId && { layerId }), tool: pen.tool, color: pen.color, width: pen.width, usePressure: pen.usePressure && !straight, ...(pen.brush && { brush: structuredClone(pen.brush) }), ...(shape && { shape }), points }
  }

  /** The stroke a drawing shows and stores; null for a shape drag under 4 pt (no stroke). */
  private strokeOf(d: Drawing, live = true): Stroke | null {
    const held = d.hold?.shape
    const layerId = d.sticky ? undefined : this.newLayerId(d.pageId)
    if (held) {
      const st = this.build(shapeCorners(held)!, d.strokeId, true, held, this.pen(), layerId)
      return d.hold!.flash ? { ...st, width: st.width * 1.6 } : st
    }
    if (!d.shape) return this.build(this.shown(d, live), d.strokeId, !!(d.hold?.active || d.line), undefined, this.pen(), layerId)
    const shape = shapeFromDrag(d.shape, d.points[0]!, d.points[d.points.length - 1]!, !!d.lock)
    const points = shape && shapeCorners(shape)
    return shape && points ? this.build(points, d.strokeId, true, shape, this.shapePen, layerId) : null
  }

  private local(x: number, y: number): [number, number] {
    const r = this.canvas!.getBoundingClientRect()
    const lx = x - r.left, ly = y - r.top
    if (this.rot === 0) return [lx, ly]
    // The view is turned by `rot` about its center: turn the point back.
    const cx = this.cssW / 2, cy = this.cssH / 2
    const c = Math.cos(-this.rot), s = Math.sin(-this.rot)
    return [cx + (lx - cx) * c - (ly - cy) * s, cy + (lx - cx) * s + (ly - cy) * c]
  }

  /** Canvas view rotation (Story 40.2): display only, never saved or exported; the page layer is drawn turned and input is turned back by `local`. */
  private rot = 0
  private twist: { prev: number; acc: number; rot0: number; locked: boolean } | null = null

  /** Puts a turned canvas view upright. */
  resetRotation(): void {
    if (this.rot === 0) return
    this.rot = 0
    this.redraw()
    this.onView(this.info())
  }

  /** Two fingers turning a canvas: the angle between them moves `rot` (past a small dead zone). */
  private twistView(): void {
    const g = this.gesture
    const pa = g && this.touches.get(g.a)
    const pb = g && this.touches.get(g.b)
    if (!g || !pa || !pb || this.history.note.meta.kind !== 'canvas') return
    const ang = Math.atan2(pb.y - pa.y, pb.x - pa.x)
    const t = (this.twist ??= { prev: ang, acc: 0, rot0: this.rot, locked: false })
    let d = ang - t.prev
    if (d > Math.PI) d -= 2 * Math.PI
    if (d < -Math.PI) d += 2 * Math.PI
    t.prev = ang
    t.acc += d
    if (!t.locked && Math.abs(t.acc) < 0.1) return
    t.locked = true
    this.rot = t.rot0 + t.acc
    this.redraw()
    this.onView(this.info())
  }

  /** `[x, y, pressure, t]` of an event in the coordinates of the page that starts at `o`, or null when its position is not a number. */
  private point(e: PointerEvent, t0: number, pressure?: number, o: { x: number; y: number } = { x: 0, y: 0 }): number[] | null {
    if (!this.canvas) return null
    const [dx, dy] = toPage(this.viewport, ...this.local(e.clientX, e.clientY))
    const x = dx - o.x
    const y = dy - o.y
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null
    let q = pressure
    if (q === undefined) {
      q = e.pointerType === 'pen' ? (Number.isFinite(e.pressure) ? clamp01(e.pressure) : 0.5) : 0.5
    }
    const dt = e.timeStamp - t0
    const p = [x, y, q, Number.isFinite(dt) ? Math.max(0, dt) : 0]
    const lean = e.pointerType === 'pen' ? penLean(e) : null
    return lean ? [...p, ...lean] : p
  }

  /** The page under the pointer of `e`, if any. */
  private under(e: PointerEvent): Slot | undefined {
    const p = this.point(e, e.timeStamp)
    return p ? this.hit(p[0]!, p[1]!) : undefined
  }

  private capture(e: PointerEvent): void {
    try {
      // Moves and the release arrive even outside the canvas or the window.
      this.canvas?.setPointerCapture(e.pointerId)
    } catch {
      // not capturable (synthetic event): still handled while over the canvas
    }
  }

  /** Starts a stroke at `e` when it is on the page. */
  private begin(e: PointerEvent): void {
    if (this.readOnly || (this.tool !== 'pen' && this.tool !== 'shape')) return
    const s = this.under(e)
    if (!s) return
    if (this.history.isLocked(s.page.id)) return this.blockedPress() // a page waiting for its conflict to be settled
    const at = this.point(e, e.timeStamp, undefined, s)!
    // A press on a sticky's body writes into it.
    const on = stickyUnder(s.page.elements, at[0]!, at[1]!)
    e.preventDefault()
    try {
      this.canvas?.focus({ preventScroll: true })
    } catch {
      // focus is a convenience
    }
    const o = { x: s.x + (on?.x ?? 0), y: s.y + (on?.y ?? 0) }
    const p = this.point(e, e.timeStamp, undefined, o)!
    const d: Drawing = { id: e.pointerId, strokeId: newId(), type: e.pointerType, t0: e.timeStamp, points: [p], pageId: s.page.id, ox: o.x, oy: o.y, sticky: on?.id }
    if (this.tool === 'shape') {
      d.shape = this.shapeKind // shape tool: no hold detection, no line mode
      d.lock = e.shiftKey
    } else if (this.pen().lineMode) d.line = true // line drawing: no hold detection
    else if (getStraighten()) {
      d.hold = { anchor: null, timer: undefined, active: false, dead: false }
      this.holdPoint(d, p)
    }
    this.drawing = d
    this.redraw()
  }

  /** The points to show and store: the first and last raw point once straightened. */
  private shown(d: Drawing, live = true): number[][] {
    if (!(d.hold?.active || d.line) || d.points.length < 2) {
      // brush.advanced.stabilize: the smoothed path is what the stroke stores; the raw last point ends a finished stroke
      const S = this.pen().brush?.stabilizer
      return S ? stabilizePoints(S, d.points, live) : d.points
    }
    const a = d.points[0]!, b = d.points[d.points.length - 1]!
    return [a, [...lineSnapEnd(a, b), ...b.slice(2)]]
  }

  /** Still detection: a point farther than HOLD_DISTANCE (screen px) from the anchor becomes the anchor and restarts the timer. */
  private holdPoint(d: Drawing, p: number[]): void {
    const h = d.hold
    if (!h || h.dead || h.active) return
    const k = this.viewport.scale
    if (h.shape0 && h.p0) { // a shape is shown: it follows the pen, no second check (shape.holdResize)
      h.shape = holdResize(h.shape0, h.p0, p)
      return
    }
    if (h.anchor && Math.hypot((p[0]! - h.anchor[0]!) * k, (p[1]! - h.anchor[1]!) * k) <= HOLD_DISTANCE) return
    h.anchor = p
    clearTimeout(h.timer)
    h.timer = setTimeout(() => this.holdFire(d), HOLD_MS)
  }

  private holdFire(d: Drawing): void {
    const h = d.hold
    if (this.drawing !== d || !h?.anchor || h.dead || h.active) return
    const { shape: found, line } = recognizeTilted(d.points) // shapes first, then the line rule
    if (found && shapeCorners(found)) {
      h.shape = h.shape0 = found
      h.p0 = d.points[d.points.length - 1]!.slice(0, 2)
      h.flash = true
      setTimeout(() => {
        h.flash = false
        if (this.drawing === d) this.redraw()
      }, 150)
      navigator.vibrate?.(15)
      return this.redraw()
    }
    if (!line) return // neither a shape nor straight: the stroke stays as drawn
    const k = this.viewport.scale
    const samples = d.points.map((q) => [q[3]!, q[0]! * k, q[1]! * k])
    if (!straightenActive({ enabled: true, tool: this.pen().tool, palm: false, secondPointer: false, at: h.anchor[3]! + HOLD_MS, samples })) return
    h.active = true
    this.redraw()
  }

  /** A second pointer: no straightening for the rest of this stroke, and the raw points show again. */
  private holdCancel(d: Drawing | null): void {
    const h = d?.hold
    if (!h || h.dead) return
    clearTimeout(h.timer)
    h.dead = true
    if (h.shape) {
      h.shape = h.shape0 = undefined
      this.redraw()
    }
    if (h.active) {
      h.active = false
      this.redraw()
    }
  }

  /** Esc while a recognized shape follows the pen: the shape goes and the stroke stays as drawn. False when there is none. */
  cancelHeldShape(): boolean {
    const d = this.drawing
    if (!d?.hold?.shape) return false
    this.holdCancel(d)
    return true
  }

  /** A laser press: on any page, read-only or conflicted too, and outside the pages. */
  private laserDown(e: PointerEvent): void {
    const at = this.laserAt(e)
    if (!at) return
    const s = this.hit(at[0], at[1])
    this.laser.down(e.pointerId, s ? s.page.id : null, s ?? { x: 0, y: 0 }, at, this.laserSettings.mode)
  }

  private laserAt(e: PointerEvent): [number, number] | null {
    const p = this.point(e, e.timeStamp)
    return p ? [p[0]!, p[1]!] : null
  }

  /** Drops the stroke in progress: no op, no save. */
  private discardStroke(): void {
    this.laser.cancel()
    if (this.stickyPress) {
      this.stickyPress = null
      this.redraw()
    }
    if (!this.drawing) return
    if (this.drawing.hold) clearTimeout(this.drawing.hold.timer)
    this.drawing = null
    this.redraw()
    this.releaseStrokeWaiters(null)
  }

  private notePen(e: PointerEvent): void {
    if (e.pointerType !== 'pen' || this.penSeen) return
    this.penSeen = true
    this.onPenSeen()
  }

  private onDown(e: PointerEvent): void {
    this.notePen(e)
    this.pointer = { x: e.clientX, y: e.clientY }
    if (this.leaving || !this.page) return
    if (!POINTER_TYPES.includes(e.pointerType)) return
    if (this.mode === 'gesture' && e.pointerType !== 'touch') return // no ink while the canvas is being turned
    if (this.drawing && e.pointerId !== this.drawing.id) this.holdCancel(this.drawing)
    this.snap() // a running zoom ends at its target before new input
    this.layout() // the canvas may have moved or resized; the view stays unless its size changed
    const editing = this.edit !== null // a press that confirms a text box follows no link
    // A press on the canvas outside the box confirms it; with the text tool that press is used up.
    if (this.edit) {
      this.commitEdit()
      if (this.tool === 'text') return void e.preventDefault()
    }
    // Decided once, at the press: the pen's barrel button (2) or eraser end (32) erases whatever the tool.
    const side = e.pointerType === 'pen' && ((e.buttons & (2 | 32)) !== 0 || e.button === 2 || e.button === 5)
    if (e.pointerType !== 'touch') this.ring = true
    if (this.mode === 'none' && !side && this.doubleDown(e)) return
    this.tapeTap = null
    this.linkTap = null
    // A press on a tape may become its toggle: not in select, eraser, text or hand mode, nor from a side button or a second finger.
    if (this.mode === 'none' && !side && !this.hand && e.button === 0 && this.tool !== 'lasso' && this.tool !== 'eraser' && this.tool !== 'text' && this.tool !== 'fill' && this.tool !== 'pick' && this.tool !== 'laser' && this.tool !== 'sticky') {
      const s = this.under(e)
      const p = s && this.point(e, e.timeStamp, undefined, s)
      const id = s && p && !this.covered(p[0]! + s.x, p[1]! + s.y) ? tapeAt(shownElements(s.page) as El[], [p[0]!, p[1]!]) : null
      if (id) this.tapeTap = { pointer: e.pointerId, id, x: e.clientX, y: e.clientY, t: e.timeStamp }
    }
    // A finger or the left button on a link may follow it; the stylus draws.
    if (this.mode === 'none' && !editing && !side && e.pointerType !== 'pen' && e.button === 0) {
      const l = this.linkUnder(e)
      if (l) this.linkTap = { pointer: e.pointerId, ...l, x: e.clientX, y: e.clientY, t: e.timeStamp }
    }
    if (e.pointerType === 'touch') return this.touchDown(e)
    const middle = e.pointerType === 'mouse' && e.button === 1
    if (side && this.readOnly && this.tool !== 'laser') return
    if (e.button !== 0 && !middle && !side) return
    if (this.ownedBy(e.pointerId)) this.onCancel(e) // its release was lost
    if (this.mode === 'pen' || this.mode === 'pan' || this.mode === 'lasso' || this.mode === 'xform' || this.mode === 'erase' || this.mode === 'laser' || this.mode === 'sticky') return
    // A pen or mouse takes over: the touch stroke or gesture is dropped. Fingers
    // still down stay in `touches`, so they never turn into ink.
    this.discardStroke()
    this.gesture = null
    this.capture(e)
    if (side && this.hand) return // the hand tool: a barrel press is neither a pan nor ink
    // A sticky's handles, whatever the tool; a barrel press without contact is a hover.
    if (!middle && !this.hand && (!side || (e.buttons & (1 | 32)) !== 0) && this.stickyDown(e)) {
      this.mode = 'sticky'
      this.penId = e.pointerId
      return
    }
    // Before the erase branch: the laser never changes the note, with a pen button too.
    if (this.tool === 'laser' && !middle && !this.hand) {
      e.preventDefault()
      this.mode = 'laser'
      this.laserId = e.pointerId
      // A barrel press without contact is a hover: the tip contact arrives as a move.
      if (side && (e.buttons & (1 | 32)) === 0) return
      return this.laserDown(e)
    }
    if ((this.tool === 'eraser' || side) && !middle && !this.hand && !this.readOnly) return this.eraseDown(e, side && this.tool !== 'eraser')
    // The lasso selects on every page, read-only or conflicted too; before the pan branches so it never leaks into a pan.
    if (this.tool === 'lasso' && !middle && !this.hand) return this.lassoDown(e)
    if (this.tool === 'text' && !middle && !this.hand && !this.readOnly && !this.onLockedPage(e)) return this.textDown(e)
    if ((this.tool === 'fill' || this.tool === 'sticky') && !middle && !this.hand && !this.readOnly) return this.fillDown(e)
    if (this.tool === 'pick' && !middle && !this.hand && !this.readOnly) return this.pickDown(e)
    // Read-only: pen and mouse drags pan (touch took its own path above). So do they on a conflicted page.
    const blocked = !this.readOnly && !middle && !this.hand && this.onLockedPage(e)
    if (middle || this.readOnly || blocked || (this.hand && e.pointerType === 'mouse')) {
      if (blocked) this.blockedPress()
      this.mode = 'pan'
      this.pan = { id: e.pointerId, x: e.clientX, y: e.clientY }
      this.handUsed = true
      e.preventDefault()
      this.canvas?.classList.add('is-panning')
      return
    }
    this.mode = 'pen'
    this.penId = e.pointerId
    this.begin(e)
  }

  private eraseDown(e: PointerEvent, temporary: boolean): void {
    const s = this.under(e)
    const locked = !!s && this.history.isLocked(s.page.id)
    if (locked) this.blockedPress()
    e.preventDefault()
    try {
      this.canvas?.focus({ preventScroll: true })
    } catch {
      // focus is a convenience
    }
    this.mode = 'erase'
    const at = s && this.point(e, e.timeStamp, undefined, s)
    const on = s && at ? stickyUnder(s.page.elements, at[0]!, at[1]!) : undefined
    this.erase = { id: e.pointerId, type: e.pointerType, temporary, pageId: s && !locked ? s.page.id : null, ox: (s?.x ?? 0) + (on?.x ?? 0), oy: (s?.y ?? 0) + (on?.y ?? 0), path: [], scan: null, scanned: 0, preview: null, src: null, sticky: on?.id }
    this.erasePush([e])
  }

  /** Adds the events' points to the eraser path (skipping a repeat of the last one) and refreshes the preview. */
  private erasePush(evs: readonly PointerEvent[]): void {
    const d = this.erase
    if (!d) return
    const page = d.pageId ? this.history.note.pages.find((p) => p.id === d.pageId) : undefined
    if (page) {
      for (const ev of evs) {
        const p = this.point(ev, ev.timeStamp, undefined, { x: d.ox, y: d.oy })
        const last = d.path[d.path.length - 1]
        if (p && !(last && last[0] === p[0] && last[1] === p[1])) d.path.push([p[0]!, p[1]!])
      }
      // Incremental: only the new path points are tested (EraseScan); a changed page restarts the scan.
      if (d.src !== page || !d.scan) {
        d.src = page
        d.scan = this.scanOf(page, d)
      } else this.scanPush(d.scan, page, d, d.scanned)
      d.scanned = d.path.length
      d.preview = d.scan?.targets() ?? null
    }
    this.eraseFrame ||= requestAnimationFrame(() => {
      this.eraseFrame = 0
      this.redraw()
    })
  }

  /** What the gesture erases: the page, or its sticky's elements as a page; undefined once the sticky is gone. */
  private eraseSource(page: Page, d: Erase): Page | undefined {
    if (!d.sticky) return page
    const s = this.sticky(page.id, d.sticky)
    return s && ({ ...page, elements: s.elements, layers: undefined } as Page)
  }

  private scanOf(page: Page, d: Erase): EraseScan | null {
    const src = this.eraseSource(page, d)
    if (d.path.length === 0 || !src) return null
    const sc = new EraseScan(src, getToolSizes().eraser, this.eraserMode === 'partial')
    this.scanPush(sc, page, d, 0)
    return sc
  }

  /** Feeds `d.path` from `from` on; a page erase does nothing while over a sticky. */
  private scanPush(sc: EraseScan, page: Page, d: Erase, from: number): void {
    const rects = d.sticky ? [] : (page.elements as unknown[]).filter(isValidSticky)
    for (let i = from; i < d.path.length; i++) {
      if (rects.length === 0) sc.push(d.path[i]!)
      else
        for (const run of outsideRuns(d.path.slice(Math.max(0, i - 1), i + 1), rects)) {
          sc.lift()
          for (const p of run) sc.push(p)
        }
    }
  }

  /** Ends the eraser gesture: one operation for the whole path, one history step. */
  private finishErase(): void {
    const d = this.erase
    this.erase = null
    if (this.eraseFrame) cancelAnimationFrame(this.eraseFrame)
    this.eraseFrame = 0
    if (!d) return
    const page = d.pageId ? this.history.note.pages.find((p) => p.id === d.pageId) : undefined
    const src = page && this.eraseSource(page, d)
    let touched = false
    if (page && src && d.path.length > 0 && !this.readOnly) {
      const partial = this.eraserMode === 'partial'
      const rects = d.sticky ? [] : (page.elements as unknown[]).filter(isValidSticky)
      const runs = outsideRuns(d.path, rects)
      let op: Op | null
      let hit: boolean
      let count = 0
      if (runs.length !== 1 || runs[0] !== d.path) {
        // The path crossed a sticky: what it covers there stays.
        const targets = this.scanOf(page, d)?.targets()
        op = targets ? eraseRunsOp(page.id, targets, newId) : null
        hit = op !== null
      } else {
        const hits = erasePieces(src, d.path, getToolSizes().eraser)
        count = partial ? hits.reduce((n, h) => n + h.pieces.length, 0) : 0
        hit = hits.length > 0
        op = this.onTarget(page.id, d.sticky, { op: partial ? 'erasePartial' : 'eraseStrokes', pageId: page.id, path: d.path, width: getToolSizes().eraser })
      }
      const err = op && this.history.doOp(op, { ...this.ctx(), ids: Array.from({ length: count }, newId) })
      if (err) this.message('strokeNotAdded')
      else if (hit) {
        touched = true
        this.queue.commit(this.history.note)
        this.onChange()
      }
    }
    this.redraw()
    this.onErased({ pointerType: d.type, touched, temporary: d.temporary })
  }

  /** `e` lands on a page that is locked by a conflict. */
  private onLockedPage(e: PointerEvent): boolean {
    const s = this.under(e)
    return !!s && this.history.isLocked(s.page.id)
  }

  private touchDown(e: PointerEvent): void {
    this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY })
    this.capture(e)
    if (this.mode === 'none') {
      // A new finger while others are still down is never input.
      if (this.touches.size > 1) {
        this.mode = 'ignored'
        return
      }
      this.firstId = e.pointerId
      this.firstDown = e.timeStamp
      this.mode = 'idle'
      // A finger works a sticky's handles with pen-only too.
      if (this.stickyDown(e)) {
        this.mode = 'stroke'
        return
      }
      if (this.tool === 'text' && !this.readOnly && !this.onLockedPage(e)) this.textDown(e)
      if ((this.tool === 'fill' || this.tool === 'sticky') && !this.readOnly) this.fillDown(e)
      if (this.tool === 'pick' && !this.readOnly) this.pickDown(e)
      if (this.tool === 'laser') this.laserDown(e) // pen-only too
      else if (!this.penOnly) this.begin(e)
      if (this.drawing || this.laser.pointer === e.pointerId) this.mode = 'stroke'
    } else if ((this.mode === 'stroke' || this.mode === 'idle') && this.touches.size === 2) {
      // Over a stroke a later finger is ignored; where nothing was drawn it always starts a gesture.
      // Pen only: the pointing finger is not ink, so a second finger pans or pinches whenever it lands.
      if (this.mode === 'idle' || e.timeStamp - this.firstDown <= SECOND_FINGER_MS || (this.penOnly && this.laser.pointer !== null)) this.startGesture(this.firstId, e.pointerId)
    } else if (this.mode === 'gesture') this.moreFingers(e)
    if (this.touches.size > 1) this.tap = null
    else if (this.penOnly && this.mode === 'idle') this.tap = { x: e.clientX, y: e.clientY, down: e.timeStamp, moved: false, onTarget: this.tapOnTarget(e) }
  }

  /** The link a press at `e` would follow, a note's own before a PDF's: none when the tool, a sticky, tape, text box or handle takes it. */
  private linkUnder(e: PointerEvent): { pageId: string; link: LinkGoal } | null {
    if (this.hand || this.tool === 'laser') return null
    const s = this.under(e)
    if (!s) return null
    if (this.tool !== 'pen' && this.tool !== 'shape' && !this.readOnly && !this.history.isLocked(s.page.id)) return null
    const p = this.point(e, e.timeStamp, undefined, s)
    if (!p) return null
    const own = linkHit(s.page, p[0]!, p[1]!)
    if (own) {
      const els = shownElements(s.page) as El[]
      const text = selectTap(els.filter(isTextBox), [p[0]!, p[1]!], 0)
      const sticky = this.stickyAt(p[0]! + s.x, p[1]! + s.y)
      // Under a sticky nothing else is hit: the link is then the sticky's own.
      const free = (!sticky || sticky.part === 'body') && !this.onHandle(e) && (this.covered(p[0]! + s.x, p[1]! + s.y) ||
        (tapeAt(els, [p[0]!, p[1]!]) === null && (text === null || linkOf(els.find((x) => x.id === text))?.id === own.id)))
      return free ? { pageId: s.page.id, link: 'url' in own.to ? { uri: own.to.url } : own.to } : null
    }
    const bg = s.page.background
    const read = isPdfBackground(bg) && this.images?.pdf?.links?.(s.page)
    if (!read) return null
    const link = pdfLinkHit({ box: bg.box, rotate: bg.rotate, userUnit: bg.userUnit, ...read, point: [p[0]!, p[1]!] })
    if (!link) return null
    const els = shownElements(s.page) as El[]
    if (this.covered(p[0]! + s.x, p[1]! + s.y) || this.stickyAt(p[0]! + s.x, p[1]! + s.y) || this.onHandle(e)) return null
    if (tapeAt(els, [p[0]!, p[1]!]) !== null || selectTap(els.filter(isTextBox), [p[0]!, p[1]!]) !== null) return null
    return { pageId: s.page.id, link }
  }

  /** The release of a link press: whatever the press started is dropped, without a trace. */
  private followLink(e: PointerEvent, pageId: string, link: LinkGoal): void {
    this.discardStroke()
    this.lastTap = null
    this.tapPrev = null
    this.fillTap = null
    if (this.pick) {
      this.pick = null
      this.onPickEnd(null)
    }
    if (this.lasso) {
      this.lasso = null
      this.mode = 'none'
    }
    if (this.erase) {
      this.erase = null
      this.mode = 'none'
    }
    this.release(e.pointerId)
    this.canvas?.style.removeProperty('cursor')
    this.redraw()
    this.onLink(pageId, link)
  }

  /** The press lands on something that takes the tap itself: a text box, a tape, a handle, or a fill / eyedropper tool. */
  private tapOnTarget(e: PointerEvent): boolean {
    if (this.tool === 'fill' || this.tool === 'pick' || this.tool === 'sticky') return true
    if (this.onHandle(e) || this.linkUnder(e)) return true
    const s = this.under(e)
    const p = s && this.point(e, e.timeStamp, undefined, s)
    if (!s || !p) return false
    if (this.covered(p[0]! + s.x, p[1]! + s.y)) return true
    const els = shownElements(s.page) as El[]
    return selectTap(els.filter(isTextBox), [p[0]!, p[1]!]) !== null || tapeAt(els, [p[0]!, p[1]!]) !== null
  }

  /** A finger that ends a one-finger tap: the second of two quick taps takes the view back to fit width (gestures.doubleTap). */
  private tapEnd(e: PointerEvent): void {
    const t = this.tap
    this.tap = null
    if (!t || t.moved || this.mode !== 'idle' || e.pointerId !== this.firstId || this.touches.size !== 1 || this.leaving) return void (this.tapPrev = null)
    const prev = this.tapPrev
    if (prev && gesturesDoubleTap({ first: prev, second: { x: t.x, y: t.y, down: t.down }, kind: 'touch', fingers: 1, fingerWrites: !this.penOnly, tool: this.tool, onTarget: t.onTarget }).fire) {
      this.tapPrev = null
      return this.fitUpright()
    }
    this.tapPrev = { x: t.x, y: t.y, up: e.timeStamp }
  }

  /** Display only: fit width and, on a canvas, rotation 0 together. Nothing when already so. */
  private fitUpright(): void {
    if (!this.page || this.busy()) return
    const to = this.fitWidthHere()
    const cur = this.anim?.to ?? this.viewport
    const same = (a: number, b: number) => Math.abs(a - b) < 1e-6
    if (same(cur.scale, to.scale) && same(cur.offsetX, to.offsetX) && same(cur.offsetY, to.offsetY) && this.rot === 0) return
    this.forced = null
    this.goTo(to, 'width', false, 0)
  }

  /** A later finger while a gesture runs: within the landing window it makes the touch a 3- or 4-finger one; after it, the touch is off. */
  private moreFingers(e: PointerEvent): void {
    const m = this.multi
    const inWindow = e.timeStamp - this.firstDown <= SECOND_FINGER_MS
    if (!m) {
      const g = this.gesture
      if (!g || this.touches.size < 3 || this.touches.size > 4 || !inWindow) return // a late third finger is ignored, as before
      // The two fingers moved next to nothing in the landing window: put the view back and start over.
      this.viewport = g.v0
      this.rot = g.rot0
      this.twist = null
      this.gesture = null
      this.redraw()
      this.onView(this.info())
      this.multi = { n: this.touches.size, start: new Map([...this.touches].map(([id, p]) => [id, { ...p }])), axis: 'none', off: false, cancelled: false, target: null, dy0: 0, value: 0 }
      return
    }
    if (m.off) return
    if (inWindow && m.axis === 'none' && this.touches.size === m.n + 1 && this.touches.size <= 4) {
      m.n++
      m.start.set(e.pointerId, { x: e.clientX, y: e.clientY })
    } else {
      m.off = true // a later finger turns the touch off until every finger is up
      this.onGestureValue(null)
    }
  }

  /** The size/opacity target of the current tool, or null when the tool ignores it. */
  private gestureTarget(action: 'brushSize' | 'opacity'): GestureTarget | null {
    if (this.tool === 'eraser') return action === 'brushSize' ? { target: 'eraser', start: getToolSizes().eraser, ...ERASER_RANGE } : null
    if (this.tool === 'text') return action === 'brushSize' ? { target: 'text', start: getToolSizes().text, ...TEXT_RANGE } : null
    if (this.tool !== 'pen') return null // lasso, shape, fill, eyedropper: nothing
    const pen = this.pen()
    if (action === 'brushSize') return { target: 'penWidth', start: pen.width, lo: PEN_WIDTH[pen.tool].min, hi: PEN_WIDTH[pen.tool].max, step: 0.1 }
    if (pen.tool === 'highlighter' || pen.tool === 'tape') return null // fixed opacity
    return { target: 'opacity', start: brushResolve(pen.tool, pen.brush).opacity, lo: 0.05, hi: 1, step: 0.01 }
  }

  /** Mean displacement of the fingers since they landed. */
  private multiMove(): void {
    const m = this.multi
    if (!m || m.off) return
    let dx = 0, dy = 0
    for (const [id, s] of m.start) {
      const p = this.touches.get(id)
      if (p) {
        dx += p.x - s.x
        dy += p.y - s.y
      }
    }
    dx /= m.start.size
    dy /= m.start.size
    if (m.axis === 'none') {
      m.axis = gesturesAxis({ dx, dy })
      if (m.axis === 'vertical') {
        const action = getGestures()[`${m.n === 3 ? 'three' : 'four'}Vertical` as GestureId]
        m.dy0 = dy
        m.target = action === 'brushSize' || action === 'opacity' ? this.gestureTarget(action) : null
      }
      // noteMove on a horizontal axis: web has no previous / next note, so nothing happens.
    }
    const t = m.target
    if (m.axis !== 'vertical' || !t) return
    m.value = gesturesValue({ start: t.start, dy: dy - m.dy0, lo: t.lo, hi: t.hi, step: t.step }).value
    this.onGestureValue({ target: t.target, value: m.value })
  }

  /** Every finger of a 3/4-finger touch is handled when the first one lifts: write the value, or drop it when cancelled. */
  private endMulti(): void {
    const m = this.multi
    this.multi = null
    if (!m) return
    if (m.off || m.cancelled || !m.target || m.axis !== 'vertical') return void (m.target && this.onGestureValue(null))
    this.onGestureValue({ target: m.target.target, value: m.value }, true)
  }

  private startGesture(a: number, b: number): void {
    this.fillTap = null
    this.pick = null
    this.twist = null
    this.discardStroke()
    this.mode = 'gesture'
    const pa = this.touches.get(a)!
    const pb = this.touches.get(b)!
    const [fx, fy] = this.local((pa.x + pb.x) / 2, (pa.y + pb.y) / 2)
    this.multi = null
    this.gesture = {
      a,
      b,
      s0: this.viewport.scale,
      d0: Math.max(1, Math.hypot(pa.x - pb.x, pa.y - pb.y)),
      p0: toPage(this.viewport, fx, fy),
      f0: [fx, fy],
      mode: 'undecided',
      next: 'undecided',
      a0: [pa.x, pa.y],
      b0: [pb.x, pb.y],
      v0: this.viewport,
      rot0: this.rot,
    }
  }

  private pinch(): void {
    const g = this.gesture
    const pa = g && this.touches.get(g.a)
    const pb = g && this.touches.get(g.b)
    if (!g || !pa || !pb) return
    this.forced = null
    this.twistView()
    const b = getGestures()
    const gap = Math.max(1, Math.hypot(pa.x - pb.x, pa.y - pb.y))
    if (g.mode === 'undecided') {
      const pan = b.twoDrag === 'pan', zoom = b.twoPinch === 'zoom', turned = Math.abs(this.twist?.acc ?? 0) >= 0.1
      const next = gesturesTwoFinger({ mode: g.mode, pan, zoom, turned, a0: g.a0, b0: g.b0, a: [pa.x, pa.y], b: [pb.x, pb.y] })
      // The fingers report one after the other: a mode counts once two events in a row give it, so one finger running ahead decides nothing.
      if (next === g.next || !pan || !zoom) g.mode = next
      g.next = next
      if (g.mode === 'undecided') return
      if (pan && zoom) {
        // What it took to decide is not part of the zoom or the scroll.
        g.d0 = gap
        if (!turned) g.p0 = toPage(this.viewport, ...this.local((pa.x + pb.x) / 2, (pa.y + pb.y) / 2))
      }
    }
    if (this.viewMode.pagination === 'turn') this.dragged ??= { unit: this.turnAt(), v: 0, t: 0 }
    // twoPinch / twoDrag only split what the two fingers do (spec/gestures.md): none keeps the scale, or the start point.
    const [fx, fy] = b.twoDrag === 'pan' ? this.local((pa.x + pb.x) / 2, (pa.y + pb.y) / 2) : g.f0
    const s = g.mode === 'zoom' ? snapScale((g.s0 * gap) / g.d0, this.fitFor('width').scale, this.minZoom) : g.s0
    this.changeView(this.clamp({ scale: s, offsetX: fx - g.p0[0] * s, offsetY: fy - g.p0[1] * s }))
  }

  private ownedBy(id: number): boolean {
    return (this.mode === 'pen' && this.penId === id) || (this.mode === 'pan' && this.pan?.id === id) || (this.mode === 'lasso' && this.lasso?.id === id) || (this.mode === 'xform' && this.xform?.id === id) || (this.mode === 'erase' && this.erase?.id === id) || (this.mode === 'laser' && this.laserId === id) || (this.mode === 'sticky' && this.penId === id)
  }

  private onMove(e: PointerEvent): void {
    this.notePen(e)
    this.pointer = { x: e.clientX, y: e.clientY }
    if (this.pick?.pointer === e.pointerId) {
      this.pick.x = e.clientX
      this.pick.y = e.clientY
      this.redraw()
    }
    if (this.tapeTap?.pointer === e.pointerId && Math.hypot(e.clientX - this.tapeTap.x, e.clientY - this.tapeTap.y) >= TAPE_TAP_SLOP) this.tapeTap = null
    const lt = this.linkTap
    if (lt?.pointer === e.pointerId && Math.hypot(e.clientX - lt.x, e.clientY - lt.y) >= TAPE_TAP_SLOP) this.linkTap = null
    if (this.leaving) return
    if (e.pointerType === 'mouse' && this.canvas) {
      if (e.buttons === 0 && this.linkUnder(e)) this.canvas.style.cursor = 'pointer'
      else if (this.canvas.style.cursor) this.canvas.style.removeProperty('cursor')
    }
    if (e.pointerType !== 'touch') this.ring = true
    // The button came up where we could not see it: end the stroke or drag.
    if (e.buttons === 0 && e.pointerType !== 'touch' && this.ownedBy(e.pointerId)) return this.onCancel(e)
    const t = this.touches.get(e.pointerId)
    if (t) {
      if (this.tap && e.pointerId === this.firstId && Math.hypot(e.clientX - this.tap.x, e.clientY - this.tap.y) > TAP_SLOP) this.tap.moved = true
      const [px, py] = [t.x, t.y]
      t.x = e.clientX
      t.y = e.clientY
      // A pen is known: one finger drags the view.
      if (this.penOnly && this.mode === 'idle' && this.touches.size === 1 && e.pointerId === this.firstId) {
        if (getOneFingerScroll()) this.drag(px - e.clientX, py - e.clientY)
        return
      }
      if (this.mode === 'gesture' && this.multi) {
        this.multiMove()
        return
      }
      if (this.mode === 'gesture' && (e.pointerId === this.gesture?.a || e.pointerId === this.gesture?.b)) {
        this.pinch()
        return
      }
    }
    // A pen with its button held: the tip touching or leaving is only a move.
    if (this.mode === 'laser' && this.laserId === e.pointerId && e.pointerType === 'pen') {
      const contact = (e.buttons & (1 | 32)) !== 0
      if (contact && this.laser.pointer !== e.pointerId) this.laserDown(e)
      else if (!contact && this.laser.pointer === e.pointerId) this.laser.up()
    }
    // Sticky tool: a drag pans or does nothing, it never makes a note.
    const ft = this.fillTap
    if (this.tool === 'sticky' && ft?.pointer === e.pointerId && Math.hypot(e.clientX - ft.x, e.clientY - ft.y) > CLICK_SLOP) this.fillTap = null
    if (this.stickyPress?.pointer === e.pointerId) return this.stickyMove(e)
    if (this.laser.pointer === e.pointerId) {
      const co = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : []
      for (const ev of co.length > 0 ? co : [e]) {
        const at = this.laserAt(ev)
        if (at) this.laser.move(at)
      }
      return
    }
    if (this.mode === 'pan' && this.pan && e.pointerId === this.pan.id) {
      const { x, y } = this.pan
      this.pan.x = e.clientX
      this.pan.y = e.clientY
      this.drag(x - e.clientX, y - e.clientY)
      return
    }
    if (this.mode === 'xform' && this.xform && e.pointerId === this.xform.id) {
      const x = this.xform
      const [dx, dy] = toPage(this.viewport, ...this.local(e.clientX, e.clientY))
      if (Number.isFinite(dx) && Number.isFinite(dy)) x.cur = [dx - x.slot.x, dy - x.slot.y]
      x.shift = e.shiftKey
      this.redraw()
      return
    }
    if (this.mode === 'lasso' && this.lasso && e.pointerId === this.lasso.id) {
      const l = this.lasso
      l.path.push(toPage(this.viewport, ...this.local(e.clientX, e.clientY)))
      if (Math.hypot(e.clientX - l.x, e.clientY - l.y) > CLICK_SLOP) l.moved = true
      if (l.moved) this.redraw()
      return
    }
    if (this.mode === 'erase' && this.erase && e.pointerId === this.erase.id) {
      const co = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : []
      return this.erasePush(co.length > 0 ? co : [e])
    }
    if (this.tool === 'eraser' && this.ring && !this.drawing && e.pointerType !== 'touch') return this.redraw() // the ring follows the pointer
    const d = this.drawing
    if (!d || e.pointerId !== d.id) return
    if (d.shape) d.lock = e.shiftKey
    const coalesced = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : []
    // Not clipped here: points outside the page are kept.
    for (const ev of coalesced.length > 0 ? coalesced : [e]) {
      const p = this.point(ev, d.t0, undefined, { x: d.ox, y: d.oy })
      if (p) {
        d.points.push(p)
        this.holdPoint(d, p)
      }
    }
    this.redraw()
  }

  private onUp(e: PointerEvent): void {
    if (e.pointerType === 'touch') this.tapEnd(e)
    // Judged first: a release that follows the link does nothing else.
    const lt = this.linkTap
    if (lt?.pointer === e.pointerId) {
      this.linkTap = null
      if (!this.leaving && this.mode !== 'gesture' && isTapeTap(e.timeStamp - lt.t, Math.hypot(e.clientX - lt.x, e.clientY - lt.y))) return this.followLink(e, lt.pageId, lt.link)
    }
    const pk = this.pick
    if (pk?.pointer === e.pointerId) {
      pk.x = e.clientX
      pk.y = e.clientY
      if (this.leaving || this.mode === 'gesture') {
        this.pick = null
        this.redraw()
      } else void this.pickEnd(pk)
    }
    const ft = this.fillTap
    if (ft?.pointer === e.pointerId) {
      this.fillTap = null
      if (!this.leaving && this.mode !== 'gesture' && Math.hypot(e.clientX - ft.x, e.clientY - ft.y) <= CLICK_SLOP) {
        if (this.tool === 'sticky') this.createSticky(ft)
        else void this.fill(ft)
      }
    }
    const tt = this.tapeTap
    if (tt?.pointer === e.pointerId) {
      this.tapeTap = null
      if (!this.leaving && this.mode !== 'gesture' && isTapeTap(e.timeStamp - tt.t, Math.hypot(e.clientX - tt.x, e.clientY - tt.y))) {
        // The tape consumes the tap: no stroke, no pan, no text box.
        this.discardStroke()
        this.lastTap = null
        this.release(e.pointerId)
        this.toggleTape(tt.id)
        return
      }
    }
    if (this.stickyPress?.pointer === e.pointerId) this.stickyUp(e)
    if (this.laser.pointer === e.pointerId) {
      const at = this.laserAt(e) // the release point counts too
      if (at) this.laser.move(at)
      this.laser.up()
    }
    if (this.mode === 'xform' && this.xform?.id === e.pointerId) {
      const x = this.xform
      const [dx, dy] = toPage(this.viewport, ...this.local(e.clientX, e.clientY))
      if (Number.isFinite(dx) && Number.isFinite(dy)) x.cur = [dx - x.slot.x, dy - x.slot.y]
      x.shift = e.shiftKey
      this.mode = 'none'
      const d = x.down
      if (this.leaving) this.xform = null
      else if ((d.shift || d.alt) && Math.hypot(e.clientX - d.x, e.clientY - d.y) <= CLICK_SLOP) {
        // Shift/Alt-click on a handle point: the lasso's toggle, not a resize.
        this.xform = null
        this.lasso = { id: x.id, shift: d.shift, alt: d.alt, x: d.x, y: d.y, moved: false, path: [d.doc] }
        this.lassoUp()
      } else this.finishXform()
    }
    if (this.mode === 'lasso' && this.lasso?.id === e.pointerId) {
      const l = this.lasso
      if (this.leaving) this.lasso = null
      else {
        // The release point counts too (a quick flick may arrive without a move).
        const end = toPage(this.viewport, ...this.local(e.clientX, e.clientY))
        if (Number.isFinite(end[0]) && Number.isFinite(end[1])) l.path.push(end)
        if (Math.hypot(e.clientX - l.x, e.clientY - l.y) > CLICK_SLOP) l.moved = true
        this.lassoUp()
      }
      this.mode = 'none'
    }
    if (this.mode === 'erase' && this.erase?.id === e.pointerId) {
      this.erasePush([e]) // the release point counts too
      this.finishErase()
      this.mode = 'none'
    }
    const d = this.drawing
    if (!this.leaving && d && e.pointerId === d.id) {
      // A pen reports pressure 0 on release: the last point's pressure stays.
      const last = d.points[d.points.length - 1]!
      const p = this.point(e, d.t0, last[2], { x: d.ox, y: d.oy })
      if (p && (p[0] !== last[0] || p[1] !== last[1])) d.points.push(p)
      this.finishStroke()
    }
    this.release(e.pointerId)
  }

  private onCancel(e: PointerEvent): void {
    this.tap = null
    this.tapPrev = null
    if (this.multi) this.multi.cancelled = true
    if (this.pick?.pointer === e.pointerId) {
      this.pick = null
      this.redraw()
      this.onPickEnd(null) // a cancelled press still uses the eyedropper up: the earlier tool comes back
    }
    if (this.laser.pointer === e.pointerId) this.laser.cancel()
    if (this.stickyPress?.pointer === e.pointerId) {
      this.stickyPress = null
      this.redraw()
    }
    if (this.fillTap?.pointer === e.pointerId) this.fillTap = null
    if (this.tapeTap?.pointer === e.pointerId) this.tapeTap = null
    if (this.linkTap?.pointer === e.pointerId) this.linkTap = null
    if (this.mode === 'xform' && this.xform?.id === e.pointerId) {
      this.xform = null
      this.mode = 'none'
      this.redraw()
    }
    if (this.mode === 'lasso' && this.lasso?.id === e.pointerId) {
      this.lasso = null
      this.mode = 'none'
      this.redraw()
    }
    if (this.mode === 'erase' && this.erase?.id === e.pointerId) {
      // A cancelled gesture is dropped: no operation, no onErased.
      this.erase = null
      this.mode = 'none'
      this.redraw()
    }
    if (!this.leaving && this.drawing && e.pointerId === this.drawing.id) this.finishStroke()
    this.release(e.pointerId)
  }

  /** A contact ended. Fingers left over stay ignored until every contact is up. */
  private release(id: number): void {
    this.touches.delete(id)
    if (this.mode === 'pan' && this.pan?.id === id) {
      this.pan = null
      this.canvas?.classList.remove('is-panning')
      this.mode = 'none'
    } else if ((this.mode === 'pen' && this.penId === id) || (this.mode === 'laser' && this.laserId === id) || (this.mode === 'sticky' && this.penId === id)) {
      this.mode = 'none'
    } else if (this.mode === 'gesture' && this.multi?.start.has(id)) {
      this.endMulti()
      this.mode = 'ignored'
    } else if (this.mode === 'gesture' && (id === this.gesture?.a || id === this.gesture?.b)) {
      this.gesture = null
      this.mode = 'ignored'
    } else if ((this.mode === 'stroke' || this.mode === 'idle') && id === this.firstId) {
      this.mode = 'ignored'
    }
    if (this.mode === 'ignored' && this.touches.size === 0) this.mode = 'none'
    if (this.dragged && this.touches.size === 0 && this.mode !== 'pan' && this.mode !== 'gesture') this.turnSettle()
  }

  /** Ends the stroke in progress with the points so far. */
  private finishStroke(): void {
    const d = this.drawing
    this.drawing = null
    if (d?.hold) clearTimeout(d.hold.timer)
    if (this.readOnly || !d) return this.releaseStrokeWaiters(null)
    // A sticky that went away takes the stroke with it: nothing goes on the page.
    const stroke = d.sticky && !this.sticky(d.pageId, d.sticky) ? null : this.strokeOf(d, false)
    if (!stroke) {
      this.redraw()
      return this.releaseStrokeWaiters(null)
    }
    const err = this.history.doOp(this.onTarget(d.pageId, d.sticky, { op: 'addStroke', pageId: d.pageId, stroke }), this.ctx())
    this.redraw()
    if (err) this.message('strokeNotAdded')
    else {
      this.lastDot = d.points.length <= 1 ? this.history.undoDepth : null
      this.queue.commit(this.history.note)
      this.onChange()
    }
    // After the op is in the history: whoever waited merges the note with this stroke in it.
    this.releaseStrokeWaiters(err ? null : d.pageId)
  }

  // ---- Layers (spec/layers.md). The active layer is client state per page, not in the file; default: the top layer.
  private activeLayers = new Map<string, string>()

  /** The active layer of `page` (a stored choice that still exists, else the top layer). */
  private activeOf(page: Page): string {
    const ls = pageLayers(page)
    const a = this.activeLayers.get(page.id)
    return a && ls.some((l) => l.id === a) ? a : ls[ls.length - 1]!.id
  }

  /** `layerId` for a new element: only a page that already has layers gets one written (a plain page stays as it was). */
  private layerField(page: Page | undefined): { layerId?: string } {
    return page && Array.isArray(page.layers) ? { layerId: this.activeOf(page) } : {}
  }

  private newLayerId(pageId: string): string | undefined {
    return this.layerField(this.history.note.pages.find((p) => p.id === pageId)).layerId
  }

  /** What the layer panel shows for the page in view: layers bottom first, the active one, the page's elements. */
  layerState(): { pageId: string; layers: Layer[]; active: string; page: Page } | null {
    const page = this.current?.page
    return page ? { pageId: page.id, layers: pageLayers(page), active: this.activeOf(page), page } : null
  }

  setActiveLayer(id: string): void {
    const page = this.current?.page
    if (page && pageLayers(page).some((l) => l.id === id)) {
      this.activeLayers.set(page.id, id)
      this.onChange()
    }
  }

  /** One layer operation on the page in view (one undo step); the error code or null. */
  layerEdit(op: Op): string | null {
    const page = this.current?.page
    if (!page || this.readOnly || this.leaving || this.busy()) return 'notApplied'
    this.commitEdit()
    // The merge leaves the lower layer, which becomes the active one (spec/layers.md "After a merge").
    const stack = pageLayers(page)
    const lower = op.op === 'mergeDown' ? stack[stack.findIndex((l) => l.id === op.id) - 1]?.id : undefined
    const ids = op.op === 'duplicateLayer' ? Array.from({ length: page.elements.length + 1 }, newId) : undefined
    const err = this.applyEdit({ ...op, pageId: page.id }, ids ? { ids } : {})
    if (!err && (op.op === 'addLayer' || op.op === 'duplicateLayer')) this.activeLayers.set(page.id, (op.op === 'addLayer' ? op.id : op.newId) as string)
    if (!err && op.op === 'mergeDown') lower ? this.activeLayers.set(page.id, lower) : this.activeLayers.delete(page.id)
    if (!err) this.onChange()
    return err
  }

  /** Whether merging `id` down changes the picture (the owner asks first). Nothing is applied. */
  mergeWarns(id: string): boolean {
    const page = this.current?.page
    if (!page) return false
    const r = applyOp(this.history.note, { op: 'mergeDown', pageId: page.id, id }, this.ctx())
    return 'note' in r && r.warning === 'visualChange'
  }

  /** [레이어로 이동]: the selection goes to the top of `layerId` (one op). */
  moveSelectionToLayer(layerId: string): boolean {
    const e = this.editable()
    return !!e && !this.applyEdit({ op: 'moveElements', pageId: e.sel.slot.page.id, ids: e.sel.els.map((x) => x.id), layerId })
  }

  private ctx(pages = false) {
    const base = { rev: newId(), now: new Date().toISOString(), editedBy: this.editedBy(), lastSeenRemoteSeq: 0 }
    if (!pages) return base
    // Page operations (spec ops.md): enough ids for any of them (undoing a delete of k pages inserts k pages, more than the note holds now); undo and redo of a page operation use them too.
    const ids = () => Array.from({ length: Math.max(this.history.note.pages.length + 1, 512) }, newId)
    return { ...base, revs: ids(), pageIds: ids(), orderRev: newId() }
  }

  /**
   * Applies one page operation (Stories 6.5-6.9): one undo step, joins the save queue. Returns the error code or null.
   * A page with an unresolved conflict is never named by one.
   */
  pageEdit(op: Op): string | null {
    if (this.readOnly || this.leaving || this.busy()) return 'notApplied'
    this.commitEdit()
    this.clearNudge()
    this.lastDot = null
    if (touched(op).some((id) => this.history.isLocked(id))) {
      this.onBlocked()
      return 'pageReadOnly'
    }
    const note = this.history.note
    const elementIds = op.op === 'duplicatePage' ? note.pages.filter((p) => (op.pageIds as string[]).includes(p.id)).flatMap((p) => p.elements.map(() => newId())) : undefined
    const key = this.docKey()
    const view = this.viewAnchor()
    const depth = this.history.undoDepth
    const err = this.history.doOp(op, { ...this.ctx(true), ...(elementIds ? { elementIds } : {}) })
    if (err) {
      this.message('historyNotApplied')
      return err
    }
    if (this.history.undoDepth === depth) return 'noChange' // nothing changed: no save, no announcement
    try {
      this.docChanged(key)
      this.keepView(view)
    } catch {
      // the next layout repaints
    }
    this.queue.commit(this.history.note)
    this.onChange()
    return null
  }

  /** The page in view and its index, to come back to after pages moved, came or went. */
  private viewAnchor(): { id?: string; index: number } {
    const id = this.inView()
    return { id, index: Math.max(0, this.history.note.pages.findIndex((p) => p.id === id)) }
  }

  /** Stay on the same page id; when it is gone, the page now at its index (the next one, or the last). */
  private keepView(a: { id?: string; index: number }): void {
    const pages = this.history.note.pages
    const found = pages.findIndex((p) => p.id === a.id)
    const to = found >= 0 ? found : Math.min(a.index, pages.length - 1)
    if (to >= 0 && this.inView() !== pages[to]!.id) this.goToPage(to)
  }

  get canUndo() {
    return !this.readOnly && !this.pageLocked && this.history.undoDepth > 0 && !this.history.topLocked('undo')
  }
  get canRedo() {
    return !this.readOnly && !this.pageLocked && this.history.redoDepth > 0 && !this.history.topLocked('redo')
  }

  /** Undoes the last edit; false when nothing happened. */
  undo(): boolean {
    return this.replay('undo')
  }
  redo(): boolean {
    return this.replay('redo')
  }

  private replay(kind: 'undo' | 'redo'): boolean {
    this.commitEdit() // the box in edit is part of the history first
    this.selTurn = 0 // the frame of a turned group is forgotten
    this.lastDot = null
    const depth = kind === 'undo' ? this.history.undoDepth : this.history.redoDepth
    this.clearNudge()
    if ((this.pageLocked || this.history.topLocked(kind)) && !this.readOnly && !this.leaving) {
      this.onBlocked() // the record of a conflicted page is gone; nothing else is undone under it
      return false
    }
    if (this.readOnly || this.leaving || this.drawing || this.touches.size > 0 || this.mode !== 'none' || depth === 0) return false
    const key = this.docKey()
    const view = this.viewAnchor()
    const err = this.history[kind](this.ctx(true))
    if (err) {
      this.message('historyNotApplied')
      return false
    }
    // The history has advanced: the save must happen even if drawing throws.
    try {
      this.docChanged(key)
      this.keepView(view)
    } catch {
      // the next layout repaints
    }
    this.queue.commit(this.history.note)
    this.onChange()
    return true
  }

  /** Waits until the save queue is on disk (the upload reads the note after this); false = a snapshot is still unsaved. */
  flushSaves(): Promise<boolean> {
    return this.queue.flush()
  }

  /**
   * A sync result for this note joins the queue (AD-16): merged against the
   * note as it is now, undo records of replaced pages dropped, then saved.
   * `unsupportedVersion` and errors leave the note as it is.
   */
  applyMerge(a: {
    base: Note | null
    localAtStart: Note
    remote: Note
    ctx: MergeCtx
    expect?: readonly string[]
    held?: string | null
  }): RequeueResult | { result: 'stale' } {
    // Not applied while closing, read-only or mid-stroke: the caller decides again later.
    if (this.readOnly || this.leaving || this.drawing !== null) return { result: 'stale' }
    if (a.expect) {
      // The sidecars were recorded for a preview. Apply only that: another sidecar (the page changed) or a
      // stroke that began meanwhile means the preview is old.
      const pre = mergeRequeue({ base: a.base, localAtStart: a.localAtStart, localAtCommit: this.history.note, remote: a.remote, ctx: a.ctx })
      const keys = new Set(a.expect)
      if (pre.result === 'merged' && (this.drawing !== null || pre.sidecars.some((s) => !keys.has(sidecarKey(s))))) return { result: 'stale' }
    }
    const before = this.history.note
    const key = this.docKey()
    const r = commitMerge(this.history, a)
    if (r.result === 'merged') {
      if (r.conflicts.length > 0) {
        this.history.lockPages(r.conflicts.map((c) => c.pageId))
        const held = a.held ? before.pages.find((p) => p.id === a.held) : undefined
        if (held && r.conflicts.some((c) => c.pageId === held.id)) this.held = structuredClone(held)
      }
      try {
        this.docChanged(key)
      } catch {
        // the next layout repaints
      }
      this.queue.commit(this.history.note)
      this.onChange() // undo/redo buttons re-read their aria-disabled state
    }
    return r
  }

  /**
   * [Story 3.22] Settles one conflict through the same serial path as a merge (AD-16): `resolveConflict` runs on the
   * note as it is now, the history adopts the result and drops the undo records of the pages it touched, the page is
   * redrawn and the note joins the save queue. No await in between. `identicalVersions` keeps the other device's
   * version. Nothing changes on an error.
   */
  applyResolved(conflict: Conflict, sidecar: Sidecar, choice: string): ResolveApplied | { error: string; result?: undefined } {
    if (this.readOnly || this.leaving || this.drawing !== null) return { error: 'notApplied' }
    const ctx = { now: new Date().toISOString(), orderRev: newId(), rev: newId(), editedBy: this.editedBy(), lastSeenRemoteSeq: 0 }
    let used = choice
    let out = resolveConflict(this.history.note, conflict, sidecar, used, ctx)
    if (out.result !== 'resolved' && out.error === 'identicalVersions') {
      used = 'theirs' // the same version on both sides: keep one
      out = resolveConflict(this.history.note, conflict, sidecar, used, ctx)
    }
    if (out.result !== 'resolved') return { error: out.error }
    const key = this.docKey()
    this.history.applyMerged(out.note, out.undoDrop)
    if (this.held && out.undoDrop.includes(this.held.id)) this.held = null
    try {
      this.docChanged(key)
    } catch {
      // the next layout repaints
    }
    this.queue.commit(this.history.note)
    this.onChange()
    return { ...out, used }
  }

  /**
   * [Story 3.25] A restore joins the queue as one edit (AD-16): `run` sees the note as it is now, synchronously; the
   * history adopts its result and drops the undo records of the pages it touched, the note is redrawn and saved. No
   * await in between. False, nothing changed, when read-only, leaving, a stroke or gesture is going on, or `run` says no.
   */
  applyRestored(run: (live: Note) => { note: Note; undoDrop: string[] } | null): boolean {
    if (this.readOnly || this.leaving || this.busy()) return false
    const out = run(this.history.note)
    if (!out) return false
    const key = this.docKey()
    this.history.applyMerged(out.note, out.undoDrop)
    if (this.held && out.undoDrop.includes(this.held.id)) this.held = null
    try {
      this.docChanged(key)
    } catch {
      // the next layout repaints
    }
    this.queue.commit(this.history.note)
    this.onChange()
    return true
  }

  /** The conflicts are settled or changed: the locks follow the pages that still have one. */
  setLocked(pageIds: Iterable<string>): void {
    this.history.setLocked(pageIds)
    this.onChange()
  }

  /**
   * Leaving: ignore input, end the stroke, drain the queue, retry a failed
   * save once, close the store. Idempotent; tracked so the library waits for it.
   */
  finalize(): Promise<void> {
    // finishAndClose runs its first, synchronous part (the stroke ends) before
    // `finalizing` is set; no input event can interleave there.
    this.clearNudge()
    return (this.finalizing ??= trackSave(this.finishAndClose()))
  }

  private async finishAndClose(): Promise<void> {
    try {
      this.laser.clear()
      this.stickyPress = null
      this.commitEdit()
      this.finishStroke()
      this.finishErase()
      // A read-only writer has nothing of its own to save.
      if (!this.readOnly && !(await this.queue.flush())) {
        markUnsaved() // the library tells the user
        this.message('saveFailed')
      }
    } catch {
      markUnsaved()
    } finally {
      this.store.close()
    }
  }
}
