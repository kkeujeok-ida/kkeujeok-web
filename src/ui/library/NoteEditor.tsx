import { useEffect, useId, useLayoutEffect, useReducer, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyEvent } from 'react'
import { newId } from '../../model/ids'
import { SNACKBAR_MS } from '../snackbar'
import { fmt, useI18n, type Key } from '../../i18n'
import { PEN_TOOLS, PEN_WIDTH, defaultPen, snapWidth, switchKind, type Pen, type PenTool, paletteFamily } from '../../model/pen'
import { patchBrush } from '../../model/brush'
import { ERASER_RANGE, TEXT_RANGE, getToolSizes, setToolSizes } from '../../storage/gestures'
import { stepValue, type PuckItemId } from '../../model/puck'
import type { PuckApi, PuckKind } from './PuckMenu'
import { brushResolve } from '../../model/brush'
import { addSlot, indexAfterMove, indexAfterRemove, moveSlot, pickByTool, removeSlot } from '../../model/penSlotList'
import { isPdfBackground, pdfLinkTarget } from '../../model/pdfRules'
import { elementClipboard } from '../../model/elementClipboard'
import { isBlankText } from '../../model/textLayout'
import { sessionHistory } from '../../ops/sessionHistories'
import { auth } from '../../drive/auth'
import { hintSeen, markHint } from '../../storage/hints'
import { placeBubble } from './bubblePlace'
import { ShortcutSheet } from '../ShortcutSheet'
import { readLastView, writeLastView } from '../../storage/lastView'
import { getLeftHanded, subscribeLeftHanded } from '../../storage/leftHanded'
import { openNoteStore, type NoteStore } from '../../storage/noteStore'
import { acquireNoteLock } from '../../storage/noteLock'
import { sharedPenSlots, type PenSlotsStore } from '../../storage/penSlots'
import { sharedShapePen } from '../../storage/shapePen'
import { getToolsOff, subscribeToolsOff } from '../../storage/toolsOff'
import { ToolAreaChoice, ToolVisibilityEditor } from '../ToolVisibilityEditor'
import { toolSlots } from '../../model/toolVisibility'
import { sharedFillColor } from '../../storage/fillColor'
import { toolStep } from '../../model/toolRules'
import { sharedRecentColors, type RecentColorsStore } from '../../storage/recentColors'
import { savesSettled } from '../../storage/saveQueue'
import { registerOpenNote } from '../../sync/openNotes'
import type { NoteReceiver } from '../../sync/noteReceiver'
import type { UploadCoordinator } from '../../sync/uploadCoordinator'
import { Banner } from '../sync/Banner'
import { unresolvedOf } from '../../sync/conflicts'
import type { Conflict } from '../../sync/merge'
import { useNoteConflicts, useNoteIssue, useNoteReceiving, useSyncUi } from '../sync/syncUi'
import { readLocalSidecars, type RestoreFailure } from '../../sync/versionHistory'
import type { VersionEntry } from '../../sync/versionList'
import { SyncIndicator } from '../sync/SyncIndicator'
import { ConflictDialog, type ConflictItem, type ResolveOutcome, pageNo, resultKey } from './ConflictDialog'
import { PenPopover } from './PenPopover'
import { EraserPopover } from './EraserPopover'
import { LaserPopover } from './LaserPopover'
import { StickyPopover } from './StickyPopover'
import { sharedLaserSettings } from '../../storage/laserSettings'
import { ShapePopover } from './ShapePopover'
import { FillPopover } from './FillPopover'
import { sharedEraserSettings, type EraserSettingsStore } from '../../storage/eraserSettings'
import { PenToolbar } from './PenToolbar'
import { sharedSplitPens } from '../../storage/splitPens'
import { sharedToolbarOptions } from '../../storage/toolbarOptions'
import { PENS_MAX, newSplitPen, splitApply, splitPatch, type SplitOp, type SplitPen, type SplitState } from '../../model/penSplit'
import { DrawingPuck } from './DrawingPuck'
import { sharedToolbarPosition, type ToolbarPositionStore } from '../../storage/toolbarPosition'
import { effectiveView, sharedViewMode, type PageViewMode, type ViewModeStore } from '../../storage/viewMode'
import { ViewComboIcon, ViewOptionsPopover } from './ViewOptions'
import { sharedPenDetected, type PenDetectedStore } from '../../storage/penDetected'
import { revealShift } from './toolbarDock'
import { useToolbarDock } from './useToolbarDock'
import { DEFAULT_PANEL_SIDE, OVERLAY_BELOW_PX, PageOverview, type PanelSide } from './PageOverview'
import type { DiaryPaperItem } from './received'
import { LinkDialog } from './LinkDialog'
import { SelectionMenu } from './SelectionMenu'
import { LayerPanel } from './LayerPanel'
import { ConfirmDialog } from '../ConfirmDialog'
import { MAX_LAYERS } from '../../model/layers'
import type { LinkTo } from '../../model/link'
import { TextEditOverlay } from './TextEditOverlay'
import { VersionHistory } from './VersionHistory'
import { ExportDialog } from './ExportDialog'
import { onResolveRequest, takeResolveRequest } from './resolveRequest'
import { detectEditedBy } from './useLibrary'
import { ZOOM_MAX } from '../../render/pagePainter'
import { canvasMode } from '../../model/canvasRules'
import { CanvasPngDialog } from './CanvasPngDialog'
import type { ImageHost } from '../../render/imageHost'
import { SHAPE_KINDS, type ShapeKind } from '../../model/shape'
import { ARROW_STEP, Writer, ZOOM_STEP, type EditInfo, type ErasedInfo, type GestureValue, type Tool, type SelectionBox, type TapeNode, type StickyNode, type ViewInfo, type WriterMessage } from './writer'

/** The noteId of a `#/notes/{noteId}` hash, else null. */
export function parseNoteRoute(hash: string): string | null {
  const m = /^#\/notes\/([^/]+)$/.exec(hash)
  if (!m) return null
  try {
    return decodeURIComponent(m[1]!)
  } catch {
    return null
  }
}

export const noteHref = (noteId: string) => `#/notes/${encodeURIComponent(noteId)}`
export const goToLibrary = () => globalThis.location.replace('#/')

// The hash we came from. When it was the library, "back" pops that entry instead
// of stacking a second library entry on the history.
let prevHash: string | null = null
globalThis.addEventListener?.('hashchange', (e) => {
  try {
    prevHash = new URL((e as HashChangeEvent).oldURL).hash
  } catch {
    prevHash = null
  }
})
/** B G I [ ] without modifiers, by the physical key first (other layouts report other characters). */
function puckKey(e: KeyboardEvent): string {
  if (e.ctrlKey || e.metaKey || e.altKey) return ''
  const byCode = ({ KeyB: 'b', KeyG: 'g', KeyI: 'i', BracketLeft: '[', BracketRight: ']' } as Record<string, string>)[e.code]
  const k = e.key.toLowerCase()
  return byCode ?? (['b', 'g', 'i', '[', ']'].includes(k) ? k : '')
}

function backToLibrary() {
  if (prevHash !== null && parseNoteRoute(prevHash) === null) globalThis.history.back()
  else goToLibrary()
}

/** The scale badge stays this long after the last zoom. */
const ZOOM_BADGE_MS = 1500
/** An assertive announcement stays in its live region this long. */
const ALERT_MS = 5000
/** A blocked write is announced at most this often. */
const BLOCKED_ALERT_GAP_MS = 1000
const LEAVE_WAIT_MS = 5000
/** Opening waits for a receive; past this the wait text says so. */
export const RECEIVE_WAIT_TEXT_MS = 1000
const MESSAGE_KEY: Record<WriterMessage, Key> = {
  saveFailed: 'editor.saveFailed',
  strokeNotAdded: 'editor.strokeNotAdded',
  fillFailed: 'editor.fillFailed',
  fillSimplified: 'editor.fillSimplified',
  eyedropperTransparent: 'editor.eyedropperTransparent',
  historyNotApplied: 'editor.historyNotApplied',
  imageTooLarge: 'editor.imageTooLarge',
  imageConverted: 'editor.imageConverted',
  imageConvertFailed: 'editor.imageConvertFailed',
  imageUnsupported: 'editor.imageUnsupported',
  imageUnreadable: 'editor.imageUnreadable',
  imageStoreFailed: 'editor.imageStoreFailed',
  exportPngTooLarge: 'editor.exportPngTooLarge',
  exportPngFailed: 'editor.exportPngFailed',
  linkNotInNote: 'link.notInNote',
  linkOpenFailed: 'link.openFailed',
}

// Per note: the release of the lock a left editor still holds.
const releasing = new Map<string, Promise<void>>()
// Editors mounted in this tab: a remount (StrictMode, fast leave and reopen) is not a close.
const mountedNotes = new Set<string>()

/** A closed-note upload (or another tab) holds the note lock: wait this long for the merged result, then open read-only. */
const LOCK_WAIT_MS = 3000

/** `readOnly`: another tab holds the note. `newer`: its Drive file is of a newer format (Story 3.18). */
type Loaded = { title: string; writer: Writer; readOnly: boolean; newer: boolean }

/**
 * The writing screen: the page on a canvas, the pen toolbar and the top-left
 * editor-corner. A missing or unreadable note goes back to the library.
 */
export function NoteEditor({
  noteId,
  openStore = () => openNoteStore(undefined, { getAccount: () => auth.getState().account }),
  penStore = sharedPenSlots(),
  recentStore = sharedRecentColors(),
  eraserStore = sharedEraserSettings(),
  toolbarStore = sharedToolbarPosition(),
  viewModeStore = sharedViewMode(),
  penDetectedStore = sharedPenDetected(),
  uploads,
  receiver,
  images,
  lockWaitMs = LOCK_WAIT_MS,
  panelSide: panelSideProp,
}: {
  noteId: string
  openStore?: () => NoteStore
  penStore?: PenSlotsStore
  recentStore?: RecentColorsStore
  /** The eraser way and "return to the pen" (device setting). */
  eraserStore?: EraserSettingsStore
  /** Where the toolbar sits (device setting). */
  toolbarStore?: ToolbarPositionStore
  /** How the pages are laid out (device setting). */
  viewModeStore?: ViewModeStore
  /** Whether a pen was ever seen on this device (device setting). */
  penDetectedStore?: PenDetectedStore
  /** Told when the note is closed, after its last save and its lock are released (Story 3.12); records a resolved conflict (Story 3.22). */
  uploads?: Pick<UploadCoordinator, 'noteClosed'> & Partial<Pick<UploadCoordinator, 'conflictResolved' | 'syncNow'>>
  /** Receives remote changes before the editor opens and checks the remote head after (Story 3.14). */
  receiver?: Pick<NoteReceiver, 'beforeOpen' | 'noteOpened'> & Partial<Pick<NoteReceiver, 'noteClosed'>>
  /** The image bytes, their sync state and pictures (Story 4.13); without it images are grey boxes and none can be added. */
  images?: ImageHost
  /** How long a held note lock is waited for before the note opens read-only (decision: 3 s). */
  lockWaitMs?: number
  /** Overrides the side the page overview panel opens on (default: the left-handed setting). */
  panelSide?: PanelSide
}) {
  const { t } = useI18n()
  const lefty = useSyncExternalStore(subscribeLeftHanded, getLeftHanded)
  const panelSide = panelSideProp ?? (lefty ? 'left' : DEFAULT_PANEL_SIDE)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [message, setMessage] = useState<{ key: WriterMessage; n: number } | null>(null)
  // PDF links: the address waiting for a yes, and the way back after a jump.
  const [linkAsk, setLinkAsk] = useState<{ uri: string; at: number } | null>(null)
  /** The open link dialog of the selection, with the link it had. */
  const [linkEdit, setLinkEdit] = useState<{ link: LinkTo | undefined } | null>(null)
  const [linkBack, setLinkBack] = useState<{ pageId: string } | null>(null)
  const [pens, setPens] = useState<Pen[]>(() => penStore.read())
  // Where the pen list lives: the slots, or the split toolbar's pens (chosen when the note opens; a canvas has no toolbar and keeps the slots).
  const listStore = useRef(penStore)
  const [recent, setRecent] = useState<string[]>(() => recentStore.read())
  const [popover, setPopover] = useState<number | null>(null)
  // One-line hint beside the toolbar (Story 10.6): shown until the pen popover has been opened once on this device.
  const [penHint, setPenHint] = useState(() => !hintSeen('penEdit'))
  const hintEl = useRef<HTMLParagraphElement>(null)
  const [hintAt, setHintAt] = useState<{ left: number; top: number }>()
  const popoverOpen = useRef(false)
  const [eraserPop, setEraserPop] = useState(false)
  const [shapePop, setShapePop] = useState(false)
  const [laserPop, setLaserPop] = useState(false)
  const [laser, setLaser] = useState(() => sharedLaserSettings().read())
  const [fillPop, setFillPop] = useState(false)
  const [fillColor, setFillColor] = useState(() => sharedFillColor().read())
  // The tool the eyedropper came from (spec/fill.md `tools.fillEyedropper`).
  const pickFromRef = useRef<Tool | null>(null)
  const [layerOpen, setLayerOpen] = useState(false)
  const [mergeAsk, setMergeAsk] = useState<string | null>(null)
  const layerBtn = useRef<HTMLButtonElement>(null)
  const [fillOpts, setFillOpts] = useState<{ tolerance: number; gap: number; source: 'active' | 'all' }>({ tolerance: 16, gap: 0, source: 'all' })
  const [stickyPop, setStickyPop] = useState<{ pageId: string; id: string } | null>(null)
  popoverOpen.current = popover !== null || eraserPop || shapePop || fillPop || laserPop || stickyPop !== null
  const [selected, setSelected] = useState(0)
  const [tool, setTool] = useState<Tool>('pen')
  const [shapeKind, setShapeKind] = useState<ShapeKind>('rect')
  const [shapePen, setShapePen] = useState<Pen>(() => sharedShapePen().read())
  const shapeRef = useRef({ tool, shapeKind })
  shapeRef.current = { tool, shapeKind }
  const [eraser, setEraser] = useState(() => eraserStore.read())
  // Read by the writer's callbacks, which outlive a render.
  const eraserRef = useRef(eraser)
  eraserRef.current = eraser
  const erasedRef = useRef<(i: ErasedInfo) => void>(() => {})
  // The size / opacity gesture's value text, just under the toolbar (spec/gestures.md Feedback).
  const [gestureText, setGestureText] = useState<{ text: string; top: number } | null>(null)
  const gestureTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const gestureRef = useRef<(v: GestureValue | null, final?: boolean) => void>(() => {})
  erasedRef.current = (i) => {
    // Back to the pen: a pen touched a stroke with the eraser tool (not a button erase, not the mouse).
    if (i.pointerType === 'pen' && i.touched && !i.temporary && eraserRef.current.returnToPen) setTool('pen')
  }
  const [edit, setEdit] = useState<EditInfo | null>(null)
  const [box, setBox] = useState<SelectionBox | null>(null)
  const [tapes, setTapes] = useState<TapeNode[]>([])
  const [stickies, setStickies] = useState<StickyNode[]>([])
  const [stickyAnchor, setStickyAnchor] = useState<HTMLElement | null>(null)
  const [ratio, setRatio] = useState(true)
  const selectedRef = useRef(0)
  selectedRef.current = selected
  const pensRef = useRef(pens)
  const puckStep = useRef<(dir: 1 | -1) => void>(() => {}) // `[` / `]`: the size step of the puck, set below
  const [puckAnchor, setPuckAnchor] = useState<HTMLElement | null>(null) // the popovers' anchor on a canvas (no toolbar there)
  const [, bumpPuck] = useReducer((n: number) => n + 1, 0)
  pensRef.current = pens
  // The slot last used per tool (P / H pick it); carried through moves and deletes with the slot.
  const lastUsed = useRef<Record<PenTool, number | null>>(Object.fromEntries(PEN_TOOLS.map((k) => [k, null])) as Record<PenTool, number | null>)
  useEffect(() => {
    const p = pens[selected]
    if (p) lastUsed.current[p.tool] = selected
  }, [pens, selected])
  // The state before the last delete, for [되돌리기]; any other slot change drops it.
  const [deleted, setDeleted] = useState<{ pens: Pen[]; selected: number; last: Record<PenTool, number | null> } | null>(null)
  // Bumped when the history changes so the undo/redo buttons re-read their state.
  const [, setRevision] = useState(0)
  const [view, setView] = useState<ViewInfo | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [viewMode, setViewMode] = useState<PageViewMode>(() => viewModeStore.read())
  const [viewOpen, setViewOpen] = useState(false)
  const [toolsPanel, setToolsPanel] = useState(false)
  // The toolbar reads the options while rendering: a change here draws the editor again.
  const [, toolAreaChanged] = useReducer((n: number) => n + 1, 0)
  const toolsPop = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!toolsPanel) return
    toolsPop.current?.querySelector('input')?.focus()
    const outside = (e: PointerEvent) => !toolsPop.current?.contains(e.target as Node) && setToolsPanel(false)
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  }, [toolsPanel])
  const viewBtn = useRef<HTMLButtonElement>(null)
  const viewPop = useRef<HTMLDivElement>(null)
  const [panelOpen, setPanelOpen] = useState(false)
  // [+ 페이지 추가] at the ends of the note: adds a page there (set once the page list is known).
  const addEdgeRef = useRef<(edge: 'start' | 'end') => void>(() => {})
  const [toast, setToast] = useState('')
  const [toastKey, setToastKey] = useState(0)
  const [narrow, setNarrow] = useState(() => globalThis.innerWidth < OVERLAY_BELOW_PX)
  const panel = useRef<HTMLElement>(null)
  const pageBtn = useRef<HTMLButtonElement>(null)
  const panelId = useId()
  // The note is being received before it opens, for over a second.
  const [slow, setSlow] = useState(false)
  // Writes refused on a conflict page (Story 3.20): the banner is emphasized, "읽기 전용 페이지예요" is announced.
  const [blocked, setBlocked] = useState(0)
  const [alert, setAlert] = useState({ text: '', n: 0 })
  const say = (text: string) => setAlert((a) => ({ text, n: a.n + 1 }))
  const imagesRef = useRef(images)
  imagesRef.current = images
  const picker = useRef<HTMLInputElement>(null)
  const sayRef = useRef(say)
  sayRef.current = say
  const tRef = useRef(t)
  tRef.current = t
  const lastBlockedAlert = useRef(-Infinity)
  // The conflict resolve dialog (Story 3.22): the items it shows, who had focus before, the polite result words.
  const ui = useSyncUi()
  const [dialog, setDialog] = useState<ConflictItem[] | null>(null)
  const dialogOpener = useRef<HTMLElement | null>(null)
  const dialogOpening = useRef(false)
  const [resultText, setResultText] = useState('')
  // Resolutions that are in the note but whose `sync.json` write failed, by page id and rev: a retry only writes
  // `sync.json` again, so the note is never resolved twice (keep-both would add a page).
  const unrecorded = useRef(new Map<string, { conflict: Conflict; used: string }>())
  // Pages this editor just settled: an older status snapshot that still lists them must not lock them again.
  const settledPages = useRef(new Set<string>())
  // Unresolved entries the dialog could not show (no sidecar / no page).
  const skipped = useRef(0)
  const wantResolve = useRef(false)
  // The version history dialog (Story 3.25).
  const [historyOpen, setHistoryOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState<false | 'export' | 'print' | 'png'>(false)
  const receiving = useNoteReceiving(noteId)
  const receivingRef = useRef(receiving)
  receivingRef.current = receiving

  const section = useRef<HTMLElement>(null)
  const back = useRef<HTMLButtonElement>(null)
  const toolbar = useRef<HTMLDivElement>(null)
  const dock = useToolbarDock(toolbarStore, toolbar, !!loaded)
  const pageArea = useRef<HTMLDivElement>(null)
  const dockRef = useRef(dock)
  dockRef.current = dock
  const canvas = useRef<HTMLCanvasElement>(null)
  const more = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const leaving = useRef(false)
  const mounted = useRef(true)
  const descId = useId()

  // Takes the note's lock, loads the note and owns its store until the editor is
  // left. Without the lock the note opens read-only and is reloaded when the
  // other tab lets go.
  useEffect(() => {
    mounted.current = true
    mountedNotes.add(noteId)
    // A request made for this open is taken now (and any other is dropped): it never outlives it.
    wantResolve.current ||= takeResolveRequest(noteId)
    let live = true
    let writer: Writer | null = null
    let unregister: () => void = () => {}

    // A save of this note that is still running must land before it is read.
    const load = async (readOnly: boolean): Promise<Loaded | null> => {
      const store = openStore()
      try {
        await savesSettled(3000)
        const r = live ? await store.loadNote(noteId) : null
        // A newer-format remote file was found earlier: the note opens read-only from the first frame.
        const sync = live ? await store.readSync(noteId).catch(() => null) : null
        const err = sync?.info.lastError ?? null
        const newer = err?.class === 'unreadable' && err.reason === 'unsupportedVersion'
        if (live) {
          const note = r?.result === 'ok' ? r.note : undefined
          const title: unknown = note?.meta?.title
          if (!note || typeof title !== 'string' || !Array.isArray(note.pages) || note.pages.length === 0) {
            goToLibrary()
          } else {
            if (sharedToolbarOptions().read().style === 'split' && canvasMode(note as never) !== 'canvas') {
              const s = sharedSplitPens()
              listStore.current = s.slots
              setPens(s.slots.read())
              setSelected(s.read().selected)
            } else listStore.current = penStore
            const make = (n: typeof note, st: typeof store): Writer => {
              const w = new Writer(
                sessionHistory(n),
                st,
                // Read at each stroke, so a toggle applies from the next one.
                () => {
                  const l = listStore.current.read()
                  return l[selectedRef.current] ?? l[0]!
                },
                (key) => live && setMessage((p) => ({ key, n: (p?.n ?? 0) + 1 })),
                detectEditedBy,
                () => live && setRevision((n) => n + 1),
              )
              w.readOnly = readOnly || newer || canvasMode(note as never) === 'readOnly' // unknown kind or invalid canvas: view only
              w.images = imagesRef.current ?? null
              // Pages with an unresolved conflict are read-only from the first frame (Story 3.20).
              if (sync) w.history.setLocked(unresolvedOf(sync.info).map((c) => String(c.pageId)))
              // The eyedropper release: the color goes to the selected pen slot and into the recent colors.
              w.onPickEnd = (hex) => {
                if (!live) return
                const step = toolStep({ tool: 'pick', pickFrom: pickFromRef.current }, { type: 'pickEnd', color: hex })
                pickFromRef.current = null
                // The eyedropper is used once: the earlier tool comes back (the pen if it was turned off meanwhile).
                setTool(getToolsOff().includes(step.tool) ? 'pen' : (step.tool as Tool))
                if (!hex) return
                if (step.colorTarget === 'fill') {
                  sharedFillColor().write(hex)
                  setFillColor(hex)
                } else {
                  const l = listStore.current.read()
                  const i = selectedRef.current
                  if (!l[i]) return
                  commitSlots(l.map((p, j) => (j === i ? { ...p, color: hex } : p)))
                }
                setRecent(recentStore.push(hex))
              }
              w.onGestureValue = (v, final) => live && gestureRef.current(v, final)
              w.onBlocked = () => {
                if (!live) return
                setBlocked((n) => n + 1)
                const now = Date.now()
                if (now - lastBlockedAlert.current < BLOCKED_ALERT_GAP_MS) return
                lastBlockedAlert.current = now
                sayRef.current(tRef.current('editor.pageReadOnly'))
              }
              // The toolbar and the gap are measured when the view is laid out.
              w.insets = () => {
                // The token may be rem: measure it as a length instead of reading its text.
                const probe = document.createElement('div')
                probe.style.cssText = 'position:absolute;visibility:hidden;width:var(--spacing-3)'
                document.body.append(probe)
                const px = probe.getBoundingClientRect().width
                probe.remove()
                const g = px > 0 ? px : 12
                // The top-docked toolbar keeps its room (existing behaviour, tests); a left/right dock or a float in the upper half takes none; the lower half covers the bottom edge.
                const el = toolbar.current
                const r = el?.getBoundingClientRect()
                const low = !!r && (r.top + r.bottom) / 2 > window.innerHeight / 2
                return { gap: g, extraTop: 48, extraBottom: !el || (!dockRef.current.floating && dockRef.current.pos.dock === 'top') || low ? el ? el.offsetHeight + g : g : 0 }
              }
              w.onView = (v) => live && setView(v)
              w.onBox = (b) => live && setBox(b)
              w.onTapes = (n) => live && setTapes(n)
              w.onLink = (pageId, link) => {
                if (!live) return
                if ('uri' in link) return setLinkAsk({ uri: link.uri, at: performance.now() })
                const pages = w.history.note.pages
                const from = pages.findIndex((p) => p.id === pageId)
                const to = typeof link.page === 'number' ? pdfLinkTarget(pages, from, link.page) : pages.findIndex((p) => p.id === link.page)
                if (to === null || to < 0) return setMessage((p) => ({ key: 'linkNotInNote', n: (p?.n ?? 0) + 1 }))
                if (to === from) return
                w.goToPage(to)
                setLinkBack({ pageId })
              }
              w.onStickies = (n) => live && setStickies(n)
              w.onStickyMenu = (pageId, id) => live && setStickyPop({ pageId, id })
              w.onErased = (i) => live && erasedRef.current(i)
              w.eraserMode = eraserRef.current.mode
              w.onEdit = (i) => live && setEdit(i)
              // Nothing is announced for an empty selection.
              w.onSelection = (n, kind) => live && n > 0 && setResultText(kind ? tRef.current(kind === 'line' ? 'editor.lineSelected' : 'editor.shapeSelected') : fmt(tRef.current('editor.selected'), { n }))
              return w
            }
            let w = make(note, store)
            writer = w // owned from here: the cleanup finalizes it
            // A writable editor is the tab that may upload this note while it is open.
            const register = (x: Writer) =>
              registerOpenNote(noteId, {
                flush: () => x.flushSaves(),
                unsaved: () => x.unsaved(),
                strokeEnd: () => x.strokeEnd(),
                current: () => x.history.note,
                applyMerge: (a) => x.applyMerge(a),
              })
            unregister()
            unregister = readOnly ? () => {} : register(w)
            // A receive may have replaced the note before it was registered as open: read it again and,
            // when the disk has another note, start the editor from that one (nothing of ours is unsaved yet).
            if (!readOnly) {
              let fresh: typeof note | undefined
              try {
                const again = await store.loadNote(noteId)
                fresh = again?.result === 'ok' ? again.note : undefined
              } catch {
                // keep the first writer
              }
              if (live && fresh && !w.unsaved() && JSON.stringify(fresh) !== JSON.stringify(w.history.note)) {
                unregister()
                // The old writer holds nothing unsaved; finalizing it closes its store, so the new one gets its own.
                await w.finalize().catch(() => {})
                w = make(fresh, openStore())
                writer = w
                unregister = register(w)
              }
            }
            return { title, writer: w, readOnly, newer }
          }
        }
      } catch {
        if (live) goToLibrary()
      }
      // Without a writer nobody else will close the connection.
      store.close()
      return null
    }

    // A lock this tab's own earlier effect is still giving up (StrictMode, fast
    // leave and reopen) must be gone first, or the new load would open read-only.
    const lockP = (async () => {
      await releasing.get(noteId)
      if (receiver) {
        // A card or a note with a remote change is received first (UX-DR58); on failure the device copy opens.
        const timer = setTimeout(() => live && setSlow(true), RECEIVE_WAIT_TEXT_MS)
        try {
          await receiver.beforeOpen(noteId)
        } catch {
          // a card that could not be downloaded leaves no note: the load below goes back to the library
        } finally {
          clearTimeout(timer)
          if (live) setSlow(false)
        }
      }
      return acquireNoteLock(noteId)
    })()

    void (async () => {
      const l = await lockP
      if (!live) return // the cleanup releases it
      // The working copy is read only with the lock (it is then what an upload left merged); a lock that stays
      // taken opens the note read-only, and the editor takes over when it frees.
      if (l.state === 'waiting' && lockWaitMs > 0) {
        let timer: ReturnType<typeof setTimeout> | undefined
        try {
          await Promise.race([l.whenHeld, new Promise<void>((r) => (timer = setTimeout(r, lockWaitMs)))])
        } catch {
          // a rejected wait is treated as the wait being over
        } finally {
          clearTimeout(timer)
        }
        if (!live) return
      }
      const cur = await load(l.state === 'waiting')
      if (!cur) return void l.release()
      // A lock granted while the first load ran: do not show the stale read-only note.
      if (live && !(cur.readOnly && l.state === 'held')) setLoaded(cur)
      // The remote head is asked once the editor is up; a change comes in through it.
      if (live && !cur.readOnly) void receiver?.noteOpened(noteId).catch(() => {})
      if (!cur.readOnly) return
      await l.whenHeld
      if (!live) return
      // The other tab's final save has landed: read what it wrote, as the writer.
      await cur.writer.finalize().catch(() => {})
      const next = live ? await load(false) : null
      if (!live) return
      if (next) setLoaded(next)
      else {
        setLoaded(null) // no banner over a note that is gone
        void l.release()
      }
    })()

    return () => {
      live = false
      mounted.current = false
      mountedNotes.delete(noteId)
      // Leaving by the browser's back button ends here: finish and save in the
      // background; the library waits for it before it lists the notes. The
      // lock goes last, so the next tab reads the final save.
      const done: Promise<void> = (writer?.finalize().catch(() => {}) ?? Promise.resolve())
        .then(() => lockP)
        .then((l) => l.release())
        .catch(() => {})
        .then(async () => {
          // No longer the open note: the receiver below deletes a note only when none is open.
          unregister()
          // A note Drive deleted is removed now (nothing unsent) or restored (something unsent), once it is not open.
          if (!mountedNotes.has(noteId)) await receiver?.noteClosed?.(noteId).catch(() => {})
        })
        .then(() => {
          // The last save is on disk and the lock is free: the closing upload may read the note.
          if (!mountedNotes.has(noteId)) void uploads?.noteClosed(noteId)
        })
        .finally(() => {
          if (releasing.get(noteId) === done) releasing.delete(noteId)
        })
      releasing.set(noteId, done)
    }
    // openStore is read once per note.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId])

  // The library that had focus is gone; put focus on the way back.
  const ready = loaded !== null
  useEffect(() => {
    if (ready) back.current?.focus()
  }, [ready])

  useEffect(() => {
    if (!loaded || !canvas.current) return
    const w = loaded.writer
    const id = w.history.note.noteId
    w.resumeAt = readLastView(id)
    const detach = w.attach(canvas.current)
    // A closed or killed tab runs no cleanup: the place is also kept when the page is hidden.
    const keep = () => {
      const p = w.place()
      if (p) writeLastView(id, p)
    }
    window.addEventListener('pagehide', keep)
    document.addEventListener('visibilitychange', keep)
    return () => {
      window.removeEventListener('pagehide', keep)
      document.removeEventListener('visibilitychange', keep)
      keep()
      detach()
    }
  }, [loaded])

  // The words of the placeholders; a change of the pictures or of their sync state repaints and re-reads the image list.
  useEffect(() => {
    if (!loaded || !images) return
    images.labels = { downloading: t('image.downloading'), failed: t('image.failed'), broken: t('image.broken') }
    if (images.pdf) images.pdf.labels = { downloading: t('pdf.downloading'), failed: t('pdf.failed') }
    return images.subscribe(() => {
      loaded.writer.redraw()
      setRevision((n) => n + 1)
    })
  }, [loaded, images, t])

  // Image files go in by the toolbar picker, by drop and by paste: each one is one edit, selected afterwards (Story 4.13).
  const addImages = (files: Blob[], at?: { x: number; y: number } | 'center') => {
    const w = loaded?.writer
    if (!w || files.length === 0) return
    void (async () => {
      for (const f of files) {
        if (await w.insertImage(f, at)) {
          w.setTool('lasso')
          setTool('lasso')
        }
      }
    })()
  }
  const isImageFile = (f: File) => f.type.startsWith('image/') || /.(heic|heif)$/i.test(f.name)
  useEffect(() => {
    if (!loaded || !images) return
    const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types?.includes('Files')
    // A file dropped anywhere on the page must not make the browser open it.
    const onOver = (e: DragEvent) => hasFiles(e) && e.preventDefault()
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return
      if (popoverOpen.current || document.querySelector('[role="dialog"], [aria-modal="true"]')) return
      e.preventDefault()
      addImages([...(e.dataTransfer?.files ?? [])].filter(isImageFile), { x: e.clientX, y: e.clientY })
    }
    document.addEventListener('dragover', onOver)
    document.addEventListener('drop', onDrop)
    return () => {
      document.removeEventListener('dragover', onOver)
      document.removeEventListener('drop', onDrop)
    }
  })

  // The snackbar goes away by itself.
  useEffect(() => {
    if (!message) return
    const id = setTimeout(() => setMessage(null), SNACKBAR_MS)
    return () => clearTimeout(id)
  }, [message])

  useEffect(() => {
    if (!linkBack) return
    const id = setTimeout(() => setLinkBack(null), SNACKBAR_MS)
    return () => clearTimeout(id)
  }, [linkBack])
  const goBackFromLink = () => {
    const w = loaded?.writer
    const i = w && linkBack ? w.history.note.pages.findIndex((p) => p.id === linkBack.pageId) : -1
    if (w && i >= 0) w.goToPage(i)
    setLinkBack(null)
    canvas.current?.focus()
  }
  const closeLinkEdit = () => {
    setLinkEdit(null)
    canvas.current?.focus()
  }
  const closeLinkAsk = () => {
    setLinkAsk(null)
    canvas.current?.focus()
  }
  const openLink = () => {
    // The click a finger tap leaves behind must not confirm the dialog it opened.
    if (!linkAsk || performance.now() - linkAsk.at < 400) return
    let w: Window | null = null
    try {
      const url = new URL(linkAsk.uri)
      w = window.open('', '_blank')
      if (!w) throw new Error('blocked')
      w.opener = null
      w.location.replace(url.href)
    } catch {
      w?.close()
      setMessage((p) => ({ key: 'linkOpenFailed', n: (p?.n ?? 0) + 1 }))
    }
    closeLinkAsk()
  }

  // The Drive file turned out to be of a newer format while the note is open: read-only from now on.
  const issue = useNoteIssue(noteId)
  const newer = issue?.kind === 'newVersion' || loaded?.newer === true
  useEffect(() => {
    if (newer && loaded) loaded.writer.readOnly = true
  }, [newer, loaded])
  const mode = loaded ? canvasMode(loaded.writer.history.note) : 'note'
  const isCanvas = mode === 'canvas'
  const readOnly = (loaded?.readOnly ?? false) || newer || mode === 'readOnly'
  const readOnlyRef = useRef(readOnly)
  // A bubble whose memo or button is gone is closed, so it never blocks the shortcuts.
  useEffect(() => {
    if (stickyPop && !(!readOnly && stickies.some((s) => s.id === stickyPop.id && s.pageId === stickyPop.pageId))) setStickyPop(null)
  }, [stickyPop, stickies, readOnly])
  readOnlyRef.current = readOnly
  // Conflict pages (Story 3.20): the writer learns about pages the status store knows (never unlocks), and
  // a conflict that appears while the editor is open is announced at once.
  const conflicts = useNoteConflicts(noteId)
  const knownConflicts = useRef<Set<string> | null>(null)
  const conflictsRef = useRef(conflicts)
  conflictsRef.current = conflicts
  useEffect(() => {
    if (!conflicts) return
    for (const id of settledPages.current) if (!conflicts.some((c) => c.pageId === id)) settledPages.current.delete(id)
    loaded?.writer.history.lockPages(conflicts.map((c) => c.pageId).filter((id) => !settledPages.current.has(id)))
    const known = knownConflicts.current
    const fresh = known ? conflicts.find((c) => !known.has(c.pageId)) : undefined
    knownConflicts.current = new Set(conflicts.map((c) => c.pageId))
    if (fresh) {
      say(fmt(t(fresh.kind === 'remoteDeleted' ? 'editor.conflictDetectedDeleted' : 'editor.conflictDetected'), { n: fresh.originalIndex + 1 }))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conflicts, loaded])
  // An assertive announcement goes away by itself.
  useEffect(() => {
    if (!alert.text) return
    const id = setTimeout(() => setAlert((a) => ({ ...a, text: '' })), ALERT_MS)
    return () => clearTimeout(id)
  }, [alert])
  useEffect(() => {
    if (!toast) return
    const id = setTimeout(() => setToast(''), SNACKBAR_MS)
    return () => clearTimeout(id)
  }, [toast])
  useEffect(() => {
    if (!resultText) return
    const id = setTimeout(() => setResultText(''), ALERT_MS)
    return () => clearTimeout(id)
  }, [resultText])
  // Read-only began while the popover was open: close it.
  useEffect(() => {
    if (readOnly) {
      setPopover(null)
      setEraserPop(false)
    }
  }, [readOnly])
  // The writer follows the tool (a reloaded writer starts as the pen); the pen drops the selection.
  useEffect(() => {
    loaded?.writer.setTool(tool)
  }, [loaded, tool])
  useEffect(() => {
    if (loaded) [loaded.writer.fillTolerance, loaded.writer.fillGap, loaded.writer.fillSource] = [fillOpts.tolerance, fillOpts.gap, isCanvas ? fillOpts.source : 'all'] // layers are for a canvas only
  }, [loaded, fillOpts])
  useEffect(() => {
    if (loaded) loaded.writer.fillColor = fillColor
  }, [loaded, fillColor])
  useEffect(() => {
    if (loaded) loaded.writer.shapeKind = shapeKind
  }, [loaded, shapeKind])
  useEffect(() => {
    if (loaded) loaded.writer.shapePen = shapePen
  }, [loaded, shapePen])
  useEffect(() => {
    if (loaded) loaded.writer.eraserMode = eraser.mode
  }, [loaded, eraser.mode])
  useEffect(() => {
    if (loaded) loaded.writer.laserSettings = laser
  }, [loaded, laser])
  useEffect(() => {
    if (loaded) loaded.writer.ratioLock = ratio
  }, [loaded, ratio])
  // Tool visibility (spec/tool-visibility.md). Only a change of the off list leaves a mode: a paste may select with the lasso while it is off.
  const off = useSyncExternalStore(subscribeToolsOff, getToolsOff, getToolsOff)
  useEffect(() => {
    if (off.includes(shapeRef.current.tool)) setTool('pen')
    if (off.includes('eraser')) setEraserPop(false)
    if (off.includes('shape')) setShapePop(false)
    if (off.includes('fill')) setFillPop(false)
    if (off.includes('laser')) setLaserPop(false)
  }, [off])
  // A hidden slot is never selected; with none shown, the first enabled kind's default slot is added.
  useLayoutEffect(() => {
    const s = toolSlots(pens.map((p) => p.tool), off, selected)
    if (popover !== null && pens[popover] && !s.visible.includes(popover)) setPopover(null)
    if (s.add) {
      const isSplit = listStore.current !== penStore
      const added = isSplit ? newSplitPen(s.add, sharedSplitPens().read().colors[paletteFamily(s.add)][0]!) : switchKind(defaultPen, s.add)
      // The split list holds 12: with all of them hidden, the last one is replaced.
      const next = [...(isSplit ? pens.slice(0, PENS_MAX - 1) : pens), added]
      listStore.current.write(next) // not commitSlots: a pending delete undo stays
      setPens(next)
      setSelected(next.length - 1)
    } else if (s.selected !== selected) setSelected(s.selected!)
  }, [off, pens, selected, popover])
  // F6 / Shift+F6 cycle corner -> toolbar -> canvas; 1 picks the first slot.
  useEffect(() => {
    if (!ready) return
    // A key press while a mouse-focused button holds focus makes :focus-visible match it; mark pointer focus so CSS can hide that ring. Tab / F6 clear it.
    const onPointer = (e: PointerEvent) => {
      if (toolbar.current?.contains(e.target as Node)) toolbar.current.dataset.pointerFocus = ''
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab' || e.key === 'F6') delete toolbar.current?.dataset.pointerFocus
      if (e.ctrlKey || e.altKey || e.metaKey || popoverOpen.current) return
      const regions = [section.current?.querySelector<HTMLElement>('[data-banner]'), back.current?.parentElement, toolbar.current, canvas.current, panel.current].filter((r): r is HTMLElement => !!r)
      const active = document.activeElement
      if (e.key === 'F6') {
        const at = regions.findIndex((r) => r.contains(active))
        const step = e.shiftKey ? -1 : 1
        const next = at < 0 ? (step > 0 ? 0 : regions.length - 1) : (at + step + regions.length) % regions.length
        e.preventDefault()
        const to = regions[next]
        if (to === toolbar.current) toolbar.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus()
        else if (to === canvas.current) canvas.current?.focus()
        else if (to === panel.current) panel.current?.querySelector<HTMLElement>('[role="option"][tabindex="0"]')?.focus()
        else if (to?.hasAttribute('data-banner')) (to.querySelector<HTMLElement>('button, a') ?? to).focus()
        else back.current?.focus()
      } else if (/^Digit[1-9]$/.test(e.code) || /^[1-9]$/.test(e.key) || e.code === 'KeyP' || e.code === 'KeyH' || /^[ph]$/i.test(e.key)) {
        // 1-9 pick that slot; P / H the last used pen / highlighter slot.
        const target = e.target as Element | null
        const inside = [toolbar.current, canvas.current].some((r) => r && (r.contains(target) || r.contains(active)))
        if (!inside || readOnly || e.shiftKey || e.repeat || e.isComposing) return
        if (target?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])') || document.querySelector('[role="dialog"], [aria-modal="true"]')) return
        const digit = /^Digit([1-9])$/.exec(e.code)?.[1] ?? (/^[1-9]$/.test(e.key) ? e.key : '')
        const list = pensRef.current
        const kind = e.code === 'KeyH' || e.key.toLowerCase() === 'h' ? 'highlighter' : 'pen'
        // 1-9 count the shown slots.
        const i = digit
          ? (toolSlots(list.map((p) => p.tool), getToolsOff(), 0).visible[Number(digit) - 1] ?? -1)
          : getToolsOff().includes(kind) ? -1 : pickByTool(list, kind, lastUsed.current[kind])
        if (i < 0) return
        e.preventDefault()
        setSelected(i)
        setTool('pen')
      } else if ((e.code === 'KeyL' || e.key.toLowerCase() === 'l') && !getToolsOff().includes('lasso') && !e.shiftKey && !e.repeat && !e.isComposing) {
        const target = e.target as Element | null
        const inside = [toolbar.current, canvas.current].some((r) => r && (r.contains(target) || r.contains(active)))
        if (inside && !target?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) setTool('lasso')
      } else if ((e.code === 'KeyE' || e.key.toLowerCase() === 'e') && !getToolsOff().includes('eraser') && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat && !e.isComposing) {
        const target = e.target as Element | null
        const inside = [toolbar.current, canvas.current].some((r) => r && (r.contains(target) || r.contains(active)))
        if (inside && !readOnly && !target?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])') && !document.querySelector('[role="dialog"], [aria-modal="true"]')) setTool('eraser')
      } else if ((e.code === 'KeyS' || e.key.toLowerCase() === 's') && !getToolsOff().includes('shape') && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat && !e.isComposing) {
        // S: the shape tool; pressed again, the next kind.
        const target = e.target as Element | null
        const inside = [toolbar.current, canvas.current].some((r) => r && (r.contains(target) || r.contains(active)))
        if (inside && !readOnly && !target?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])') && !document.querySelector('[role="dialog"], [aria-modal="true"]')) {
          const cur = shapeRef.current
          if (cur.tool === 'shape') setShapeKind(SHAPE_KINDS[(SHAPE_KINDS.indexOf(cur.shapeKind) + 1) % SHAPE_KINDS.length]!)
          else setTool('shape')
        }
      } else if ((e.code === 'KeyT' || e.key.toLowerCase() === 't') && !getToolsOff().includes('text') && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat && !e.isComposing) {
        const target = e.target as Element | null
        const inside = [toolbar.current, canvas.current].some((r) => r && (r.contains(target) || r.contains(active)))
        if (inside && !readOnly && !target?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) setTool('text')
      } else if (!e.shiftKey && !e.repeat && !e.isComposing && puckKey(e)) {
        // B brush, G fill, I eyedropper, [ smaller, ] bigger: the same state as the puck (spec/toolbar-draw.md Web shortcuts).
        const target = e.target as Element | null
        const inside = [toolbar.current, canvas.current].some((r) => r && (r.contains(target) || r.contains(active))) || !!target?.closest?.('.drawing-puck, .puck-menu')
        if (!inside || readOnly || target?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])') || document.querySelector('[role="dialog"], [aria-modal="true"]')) return
        const k = puckKey(e)
        if ((k === 'g' && getToolsOff().includes('fill')) || (k === 'i' && getToolsOff().includes('pick'))) return
        e.preventDefault()
        if (k === 'b') setTool('pen')
        else if (k === 'g') setTool('fill')
        else if (k === 'i') {
          if (shapeRef.current.tool !== 'pick') pickFromRef.current = shapeRef.current.tool
          setTool('pick')
        } else puckStep.current(k === ']' ? 1 : -1)
      }
    }
    // Capture, so a handler lower down cannot hide the key.
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('pointerdown', onPointer, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('pointerdown', onPointer, true)
    }
  }, [ready, readOnly])

  // Slot list changes. Each one writes the device setting and drops a pending delete undo.
  const commitSlots = (next: Pen[]) => {
    listStore.current.write(next)
    setPens(listStore.current.read()) // the split store moves a changed width into its width cell
    setDeleted(null)
  }
  const split = listStore.current !== penStore
  useEffect(() => {
    if (split) sharedSplitPens().write({ ...sharedSplitPens().read(), selected })
  }, [split, selected])
  /** A change of the split toolbar's state, from the current pens and `at` as the selected one. */
  const commitSplit = (change: (s: SplitState) => SplitState, at = selected) => {
    if (readOnly) return
    const next = change({ ...sharedSplitPens().read(), pens: pens as SplitPen[], selected: at })
    sharedSplitPens().write(next)
    setPens(next.pens)
    setSelected(next.selected)
    setDeleted(null)
  }
  gestureRef.current = (v, final) => {
    clearTimeout(gestureTimer.current)
    if (!v) return setGestureText(null)
    const shown = v.target === 'opacity' ? String(Math.round(v.value * 100)) : v.target === 'text' ? String(v.value) : v.value.toFixed(1)
    const text = fmt(t(v.target === 'opacity' ? 'gesture.value.percent' : 'gesture.value.size'), { v: shown })
    const r = toolbar.current?.getBoundingClientRect()
    setGestureText({ text, top: r && r.width >= r.height ? Math.min(r.bottom + 8, window.innerHeight - 48) : 56 })
    if (!final) return
    setAnnounce(text) // polite, once, not on every update
    if (v.target === 'eraser') setToolSizes({ eraser: v.value })
    else if (v.target === 'text') setToolSizes({ text: v.value })
    else {
      const l = listStore.current.read()
      const i = selectedRef.current
      const cur = l[i]
      if (cur) {
        const { brush: _old, ...rest } = cur
        const brush = patchBrush(cur.tool, cur.brush, { opacity: Math.round(v.value * 100) / 100 })
        const next: Pen = v.target === 'penWidth' ? { ...cur, width: snapWidth(v.value, cur.tool) } : { ...rest, ...(brush && { brush }) }
        commitSlots(l.map((p, j) => (j === i ? next : p)))
      }
    }
    // It stays about 600 ms after the touch ends; with reduced motion it goes at once.
    const still = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (still) setGestureText(null)
    else gestureTimer.current = setTimeout(() => setGestureText(null), 600)
  }
  useEffect(() => () => clearTimeout(gestureTimer.current), [])
  const focusSlot = (i: number) => setTimeout(() => toolbar.current?.querySelector<HTMLElement>(`[data-slot="${i}"]`)?.focus(), 0)
  const addPenSlot = () => {
    if (readOnly) return
    const next = addSlot(pens, selected)
    commitSlots(next)
    setSelected(next.length - 1)
    setTool('pen')
    if (!loaded?.writer.busy()) setPopover(next.length - 1)
  }
  const movePenSlot = (from: number, to: number) => {
    if (readOnly || from === to || !pens[from] || to < 0 || to >= pens.length) return
    const moved = moveSlot(pens, from, to)
    commitSlots(moved)
    setSelected(indexAfterMove(selected, from, to))
    for (const k of PEN_TOOLS) {
      const l = lastUsed.current[k]
      if (l !== null) lastUsed.current[k] = indexAfterMove(l, from, to)
    }
    // Its place among the shown slots.
    setAnnounce(fmt(t('editor.slotMoved'), { n: toolSlots(moved.map((p) => p.tool), off, 0).visible.indexOf(to) + 1 }))
  }
  const deletePenSlot = (i: number) => {
    if (readOnly || pens.length <= 1 || !pens[i]) return
    const snapshot = { pens, selected, last: { ...lastUsed.current } }
    const next = removeSlot(pens, i)
    commitSlots(next)
    const kept = indexAfterRemove(selected, i)
    if (kept === null) setTool('pen')
    // No shown slot left: the effect above appends one at `next.length`.
    const to = toolSlots(next.map((p) => p.tool), off, kept ?? Math.min(i, next.length - 1)).selected ?? next.length
    setSelected(Math.min(to, next.length - 1))
    for (const k of PEN_TOOLS) {
      const l = lastUsed.current[k]
      if (l !== null) lastUsed.current[k] = indexAfterRemove(l, i)
    }
    setPopover(null)
    setDeleted(snapshot)
    focusSlot(to)
  }
  const undoDelete = () => {
    if (!deleted || readOnly) return
    commitSlots(deleted.pens)
    setSelected(deleted.selected)
    lastUsed.current = deleted.last
    focusSlot(deleted.selected)
  }
  useEffect(() => {
    if (!deleted) return
    const id = setTimeout(() => setDeleted(null), SNACKBAR_MS)
    return () => clearTimeout(id)
  }, [deleted])

  // The drawing puck's menu (Story 38.5): the same tools, sizes and popovers as the toolbar and the shortcuts.
  const slot = pens[selected] ?? defaultPen
  const puckPen = tool === 'shape' ? shapePen : slot
  const puckSize = (): { value: number; lo: number; hi: number; step: number } | null => {
    if (tool === 'eraser') return { value: getToolSizes().eraser, ...ERASER_RANGE }
    if (tool === 'text') return { value: getToolSizes().text, ...TEXT_RANGE }
    return tool === 'pen' || tool === 'shape' ? { value: puckPen.width, lo: PEN_WIDTH[puckPen.tool].min, hi: PEN_WIDTH[puckPen.tool].max, step: 0.1 } : null
  }
  const puckOpacity = () =>
    (tool === 'pen' || tool === 'shape') && puckPen.tool !== 'highlighter' && puckPen.tool !== 'tape'
      ? { value: Math.round(brushResolve(puckPen.tool, puckPen.brush).opacity * 100), lo: 0, hi: 100, step: 1 }
      : null
  const writePuck = (kind: PuckKind, v: number) => {
    const l = listStore.current.read()
    const cur = l[selectedRef.current]
    const patch = (p: Pen): Pen => {
      if (kind === 'size') return { ...p, width: snapWidth(v, p.tool) }
      const { brush: _old, ...rest } = p
      const brush = patchBrush(p.tool, p.brush, { opacity: Math.max(5, Math.round(v)) / 100 }) // brush.opacity is 0.05..1
      return { ...rest, ...(brush && { brush }) }
    }
    if (kind === 'size' && (tool === 'eraser' || tool === 'text')) setToolSizes({ [tool]: v })
    else if (tool === 'shape') {
      const next = patch(shapePen)
      sharedShapePen().write(next)
      setShapePen(next)
    } else if (cur) commitSlots(l.map((p, j) => (j === selectedRef.current ? patch(cur) : p)))
    bumpPuck()
  }
  puckStep.current = (dir) => {
    const i = puckSize()
    if (i) writePuck('size', stepValue('size', i.value, dir, i.lo, i.hi, i.step))
  }
  const puckApi: PuckApi = {
    current: ({ pen: 'brush', eraser: 'eraser', fill: 'fill', pick: 'eyedropper', shape: 'shape', lasso: 'lasso' } as Record<string, PuckItemId>)[tool] ?? null,
    enabled: (id) => (id === 'undo' ? !!loaded?.writer.canUndo : id === 'redo' ? !!loaded?.writer.canRedo : id === 'size' ? !!puckSize() : id === 'opacity' ? !!puckOpacity() : true),
    apply: (id) => {
      const w = loaded?.writer
      if (!w || readOnly) return false
      const popup = (open: () => void) => !w.busy() && (open(), true)
      switch (id) {
        case 'brush': return tool === 'pen' && popup(() => setPopover(selected)) ? true : (setTool('pen'), false)
        case 'eraser': case 'fill': case 'lasso': return setTool(id), false
        case 'eyedropper':
          if (tool !== 'pick') pickFromRef.current = tool
          return setTool('pick'), false
        case 'shape': return setTool('shape'), popup(() => setShapePop(true))
        case 'color': return popup(() => (tool === 'shape' ? setShapePop(true) : tool === 'fill' ? setFillPop(true) : setPopover(selected)))
        case 'undo': return w.undo(), false
        case 'redo': return w.redo(), false
        default: return false
      }
    },
    get: (kind) => (kind === 'size' ? puckSize() : puckOpacity()),
    set: writePuck,
  }

  // Ctrl/Cmd+Z undoes, Ctrl+Y and Ctrl/Cmd+Shift+Z redo, wherever focus is
  // except in a text field (which keeps its own undo).
  useEffect(() => {
    if (!loaded) return
    const { writer } = loaded
    const typing = (n: EventTarget | null) => {
      const el = n as HTMLElement | null
      return !!el?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])')
    }
    const onKey = (e: KeyboardEvent) => {
      // A held key or an IME composition must not undo again and again.
      if (e.repeat || e.isComposing || !(e.ctrlKey || e.metaKey) || e.altKey) return
      // The physical key first: other layouts (Hangul) report 'ㅋ' or 'Process'.
      const k = e.code === 'KeyZ' ? 'z' : e.code === 'KeyY' ? 'y' : e.key.toLowerCase()
      if (k !== 'z' && k !== 'y') return
      if (k === 'y' && (!e.ctrlKey || e.shiftKey)) return // no Cmd+Y
      if (typing(e.target) || typing(document.activeElement)) return
      if (document.querySelector('[role="dialog"], [aria-modal="true"]')) return
      if (writer.readOnly) return
      const redo = k === 'y' || e.shiftKey
      if (redo ? writer.redo() : writer.undo()) e.preventDefault()
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [loaded])

  // Follows the toolbar: re-measured after every render (a dock change, a drag or a resize all re-render).
  useLayoutEffect(() => {
    const bar = toolbar.current?.getBoundingClientRect()
    const h = hintEl.current
    if (!penHint || !bar || !h) return
    const p = placeBubble(bar, bar, { w: h.offsetWidth, h: h.offsetHeight }, { w: window.innerWidth, h: window.innerHeight })
    setHintAt((o) => (o && o.left === p.left && o.top === p.top ? o : { left: p.left, top: p.top }))
  })

  // '?' on the canvas or the toolbar opens the shortcut sheet (not while typing or under a dialog).
  const [sheet, setSheet] = useState(false)
  useEffect(() => {
    if (!loaded) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '?' || e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.isComposing || popoverOpen.current) return
      const target = e.target as Element | null
      if (target?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])') || document.querySelector('[role="dialog"], [aria-modal="true"]')) return
      if (![toolbar.current, canvas.current].some((r) => r?.contains(target) || r?.contains(document.activeElement))) return
      e.preventDefault()
      setSheet(true)
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [loaded])

  // Ctrl/Cmd+P opens our print flow instead of the browser's (which would print the app), even from a text field.
  useEffect(() => {
    if (!loaded) return
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.isComposing || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return
      if (e.code !== 'KeyP' && e.key.toLowerCase() !== 'p') return
      e.preventDefault()
      if (document.querySelector('[role="dialog"], [aria-modal="true"]') || canvasMode(loaded.writer.history.note) !== 'note') return
      setMenuOpen(false)
      setExportOpen('print')
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [loaded])

  // Ctrl/Cmd+A on the canvas selects the whole page with the lasso; Esc drops the selection.
  useEffect(() => {
    if (!loaded) return
    const { writer } = loaded
    const typingTarget = (n: EventTarget | null) => !!(n as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])')
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.altKey) return
      if (e.key === 'Escape') {
        if (writer.cancelHeldShape()) return void e.preventDefault()
        if (typingTarget(e.target)) return
        // Esc in the selection menu only returns to the canvas (the selection stays).
        if ((e.target as HTMLElement | null)?.closest?.('[data-selection-menu]')) return
        // A menu, popover or dialog closes first.
        if (popoverOpen.current || document.querySelector('[role="dialog"], [aria-modal="true"], [role="menu"]')) return
        if (writer.selectedCount > 0) {
          writer.clearSelection()
          e.preventDefault()
        }
        return
      }
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || !(e.code === 'KeyA' || e.key.toLowerCase() === 'a')) return
      if (document.activeElement !== canvas.current || typingTarget(e.target) || popoverOpen.current) return
      e.preventDefault()
      writer.setTool('lasso')
      setTool('lasso')
      writer.selectAll()
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [loaded])

  // Ctrl+C / X / V and Delete on the canvas act on the elements (Story 4.7); the tab's own clipboard, never the system's.
  // Focus in a field, a dialog or the selection menu keeps the browser's behavior.
  useEffect(() => {
    if (!loaded) return
    const { writer } = loaded
    const typing = (n: EventTarget | null) => !!(n as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])')
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.isComposing || e.altKey || e.shiftKey) return
      if (document.activeElement !== canvas.current || typing(e.target) || popoverOpen.current) return
      if (document.querySelector('[role="dialog"], [aria-modal="true"]')) return
      const mod = e.ctrlKey || e.metaKey
      // The typed letter first (Dvorak, Colemak); the physical key only for non-Latin layouts (Hangul).
      const k = /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() : e.code === 'KeyC' ? 'c' : e.code === 'KeyX' ? 'x' : e.code === 'KeyV' ? 'v' : ''
      let done = false
      if (mod) {
        if (k === 'c') done = writer.copySelection()
        else if (k === 'x') done = writer.cutSelection()
        // Elements copied here and nothing since the window lost focus: they win; else the paste event decides (text first).
        else if (k === 'v' && elementClipboard.fresh && (done = writer.pasteClipboard())) {
          writer.setTool('lasso')
          setTool('lasso')
        }
      } else if (e.key === 'Delete') done = writer.deleteSelection()
      if (done) e.preventDefault()
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [loaded])

  // The paste event on the canvas (Story 4.10): plain text from the system clipboard becomes a text box. It is read from the
  // event only, never with the async clipboard API. Elements copied in this tab win while the window kept its focus.
  useEffect(() => {
    if (!loaded) return
    const { writer } = loaded
    const onPaste = (e: ClipboardEvent) => {
      if (document.activeElement !== canvas.current || popoverOpen.current) return
      if ((e.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return
      if (document.querySelector('[role="dialog"], [aria-modal="true"]')) return
      // No elements copied here, an image file on the system clipboard: an image (Story 4.13). Else the text rules below.
      const pics = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'))
      if (!elementClipboard.fresh && pics.length > 0) {
        e.preventDefault()
        addImages(pics.slice(0, 1))
        return
      }
      const text = e.clipboardData?.getData('text/plain') ?? ''
      const done = !elementClipboard.fresh && !isBlankText(text) ? writer.pasteText(text) : elementClipboard.size > 0 ? writer.pasteClipboard() : writer.pasteText(text)
      if (done) {
        writer.setTool('lasso')
        setTool('lasso')
      }
      e.preventDefault()
    }
    document.addEventListener('paste', onPaste, true)
    return () => document.removeEventListener('paste', onPaste, true)
  }, [loaded])

  // A press outside the box in edit (and outside its bar) confirms it; the canvas handles its own presses.
  useEffect(() => {
    setEdit(null)
    if (!loaded) return
    const { writer } = loaded
    const onPress = (e: PointerEvent) => {
      if (!writer.editing) return
      const n = e.target as Element | null
      if (n?.closest?.('[data-text-edit]') || (n && canvas.current?.contains(n))) return
      writer.commitEdit()
    }
    document.addEventListener('pointerdown', onPress, true)
    return () => document.removeEventListener('pointerdown', onPress, true)
  }, [loaded])

  // Text tool + Enter (not while typing in a box): a new box in the middle of the view.
  useEffect(() => {
    if (!loaded || tool !== 'text') return
    const { writer } = loaded
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
      if (document.activeElement !== canvas.current || writer.editing || popoverOpen.current) return
      if (document.querySelector('[role="dialog"], [aria-modal="true"]')) return
      if (writer.createTextAtCenter()) e.preventDefault()
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [loaded, tool])

  // Canvas focus: Ctrl/Cmd+= + - 0 zoom and fit, arrows scroll. Space is the hand
  // while focus is on the canvas, and not in a text field.
  useEffect(() => {
    if (!loaded) return
    const { writer } = loaded
    const typing = (n: EventTarget | null) =>
      !!(n as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])')
    const isSpace = (e: KeyboardEvent) => e.code === 'Space' || e.key === ' '
    const onDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.altKey) return
      const active = document.activeElement
      const onCanvas = active === canvas.current
      if (isSpace(e)) {
        if (e.ctrlKey || e.metaKey || typing(e.target) || typing(active)) return
        if (!onCanvas) return // on a button Space presses it
        writer.setHand(true)
        if (onCanvas) e.preventDefault()
        return
      }
      if (!onCanvas) return
      // PgUp / PgDn / Home / End move between the pages of a note that has more than one.
      if (!e.ctrlKey && !e.metaKey && !e.shiftKey && writer.history.note.pages.length > 1) {
        const last = writer.history.note.pages.length - 1
        if (e.key === 'PageDown' || e.key === 'PageUp') {
          e.preventDefault()
          writer.pageStep(e.key === 'PageDown' ? 1 : -1)
          return
        }
        if (e.key === 'Home' || e.key === 'End') {
          e.preventDefault()
          writer.goToPage(e.key === 'Home' ? 0 : last)
          return
        }
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !typing(e.target)) {
        // Ctrl+Arrow moves the end handle of a selected line or shape (1 pt, Shift 10 pt).
        const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key as 'ArrowLeft'] as number[] | undefined
        const k = e.shiftKey ? 10 : 1
        if (step && writer.resizeStep(step[0]! * k, step[1]! * k)) {
          e.preventDefault()
          return
        }
      }
      if (e.ctrlKey || e.metaKey) {
        const zoomIn = e.key === '=' || e.key === '+' || e.code === 'Equal' || e.code === 'NumpadAdd'
        const zoomOut = e.key === '-' || e.key === '_' || e.code === 'Minus' || e.code === 'NumpadSubtract'
        const reset = e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0'
        if (!zoomIn && !zoomOut && !reset) return
        e.preventDefault()
        if (reset) writer.fit('width')
        else writer.zoomBy(zoomIn ? ZOOM_STEP : 1 / ZOOM_STEP)
        return
      }
      const arrow: Record<string, [number, number]> = {
        ArrowLeft: [-ARROW_STEP, 0],
        ArrowRight: [ARROW_STEP, 0],
        ArrowUp: [0, -ARROW_STEP],
        ArrowDown: [0, ARROW_STEP],
      }
      // With a selection the arrows move it (1 pt, Shift 10 pt); without one, or read-only, they scroll.
      const nudge: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
      const n = nudge[e.key]
      if (n && !e.isComposing && writer.nudge(n[0] * (e.shiftKey ? 10 : 1), n[1] * (e.shiftKey ? 10 : 1))) {
        e.preventDefault()
        return
      }
      const d = arrow[e.key]
      if (d && !e.shiftKey) {
        e.preventDefault()
        if (!writer.turnArrow(d[0], d[1])) writer.scroll(d[0], d[1])
      }
    }
    const onUp = (e: KeyboardEvent) => {
      // After a drag with Space held, its release must not press a toolbar button.
      if (isSpace(e) && writer.setHand(false)) e.preventDefault()
    }
    document.addEventListener('keydown', onDown, true)
    document.addEventListener('keyup', onUp, true)
    return () => {
      document.removeEventListener('keydown', onDown, true)
      document.removeEventListener('keyup', onUp, true)
    }
  }, [loaded])

  // The page layout and the pen record are device settings the writer follows.
  useEffect(() => {
    loaded?.writer.setViewMode(viewMode)
  }, [loaded, viewMode])
  useEffect(() => {
    if (!loaded) return
    const { writer } = loaded
    writer.penOnly = penDetectedStore.read()
    writer.onPenSeen = () => {
      penDetectedStore.mark()
      writer.penOnly = true
    }
  }, [loaded, penDetectedStore])

  // A toolbar that changes height changes the room under the page.
  useEffect(() => {
    if (!loaded || !toolbar.current || typeof ResizeObserver !== 'function') return
    const ro = new ResizeObserver(() => loaded.writer.layout())
    ro.observe(toolbar.current)
    return () => ro.disconnect()
  }, [loaded])

  // A dock change that keeps the toolbar's size does not resize it: lay the view out again.
  useEffect(() => {
    loaded?.writer.layout()
  }, [loaded, dock.pos])

  // A focused text box or button on the page that the toolbar covers is scrolled clear, once (UX-DR21).
  useEffect(() => {
    const area = pageArea.current
    if (!loaded || !area) return
    const onIn = (e: FocusEvent) => {
      const el = e.target as HTMLElement
      const bar = toolbar.current
      if (!bar || el.tagName === 'CANVAS' || loaded.writer.busy()) return
      const m = revealShift(el.getBoundingClientRect(), bar.getBoundingClientRect(), area.getBoundingClientRect())
      // The view moves the other way from the box: panning right slides the page left.
      if (m) loaded.writer.panBy(-m.x, -m.y)
    }
    area.addEventListener('focusin', onIn)
    return () => area.removeEventListener('focusin', onIn)
  }, [loaded])

  // The zoom menu closes on Esc or a press outside, and focus returns to the button.
  useEffect(() => {
    if (!menuOpen) return
    menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      setMenuOpen(false)
      more.current?.focus()
    }
    const onPress = (e: PointerEvent) => {
      const n = e.target as Node
      if (menu.current?.contains(n) || more.current?.contains(n)) return
      setMenuOpen(false)
      more.current?.focus()
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPress, true)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPress, true)
    }
  }, [menuOpen])

  const onMenuKeyDown = (e: ReactKeyEvent<HTMLElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
    e.preventDefault()
    const items = [...menu.current!.querySelectorAll<HTMLElement>('[role^="menuitem"]')]
    const i = items.indexOf(document.activeElement as HTMLElement)
    const next =
      e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : e.key === 'ArrowDown' ? (i + 1) % items.length : (i <= 0 ? items.length : i) - 1
    items[next]?.focus()
  }

  const leave = (then: () => void) => {
    if (!loaded || leaving.current) return
    leaving.current = true
    // Finish the stroke and the saves first; leave even when the last try fails.
    // finalize never rejects in practice; if it hangs, leave after 5 s anyway.
    const done = loaded.writer.finalize().catch(() => {})
    const giveUp = new Promise<void>((r) => setTimeout(r, LEAVE_WAIT_MS))
    void Promise.race([done, giveUp]).then(() => mounted.current && then())
  }
  const onBack = () => leave(backToLibrary)

  /**
   * The unresolved conflicts with both versions at hand. An entry whose sidecar record is gone, or whose page is gone
   * (other than a page the other device deleted), is skipped: there is nothing to compare.
   */
  const loadItems = async (l: Loaded): Promise<{ items: ConflictItem[]; unresolved: number }> => {
    const s = await l.writer.store.readSync(noteId) // never throws; an unreadable record has no conflicts
    const un = unresolvedOf(s.info)
    const items: ConflictItem[] = []
    if (un.length === 0) return { items, unresolved: 0 }
    const otherTime = await (ui?.otherTime?.(s.info.fileId ?? null) ?? Promise.resolve(null)).catch(() => null)
    for (const c of un) {
      try {
        const sc = await l.writer.store.sidecars.get(noteId, String(c.pageId), String(c.rev))
        if (!sc) continue
        const cur = l.writer.history.note.pages.find((p) => p.id === c.pageId) ?? null
        if (!cur && c.kind !== 'remoteDeleted') continue
        const entry = { ...c, originalIndex: typeof c.originalIndex === 'number' ? c.originalIndex : 0 } as unknown as Conflict
        items.push({ entry, sidecar: sc, current: cur, otherTime })
      } catch {
        // a damaged entry is skipped; the others can still be settled
      }
    }
    return { items, unresolved: un.length }
  }

  /** [해결하기] and a library card of a conflicted note. */
  const openDialog = async () => {
    if (!loaded || loaded.readOnly || loaded.writer.leaving || dialog || dialogOpening.current) return
    dialogOpening.current = true
    try {
      const { items, unresolved } = await loadItems(loaded)
      if (!mounted.current) return
      // The record says there is nothing to settle while the status store still shows a conflict: an unreadable record.
      if (unresolved === 0) return (conflictsRef.current?.length ?? 0) > 0 ? say(t('conflict.resolveFailed')) : undefined
      if (items.length === 0) return say(t('conflict.resolveFailed')) // no silent dead end
      dialogOpener.current = document.activeElement as HTMLElement | null
      skipped.current = unresolved - items.length
      setDialog(items)
    } finally {
      dialogOpening.current = false
    }
  }
  const openDialogRef = useRef(openDialog)
  openDialogRef.current = openDialog
  // A request asked for before the note was loaded (a card) is served once it is.
  const loadedRef = useRef(loaded)
  loadedRef.current = loaded
  useEffect(() => {
    if (!loaded || loaded.readOnly || !wantResolve.current) return
    wantResolve.current = false
    void openDialogRef.current()
  }, [loaded])
  useEffect(
    () =>
      onResolveRequest((id) => {
        if (id !== noteId || !takeResolveRequest(noteId)) return
        if (loadedRef.current) void openDialogRef.current()
        else wantResolve.current = true
      }),
    [noteId],
  )

  /**
   * One `resolveConflict` through the editor's queue, then `sync.json`. Answers the choice that was applied, or null
   * when nothing was settled. The pages are unlocked from the record as committed, never from a read that failed.
   */
  const resolveOne = async (item: ConflictItem, choice: string): Promise<string | null> => {
    // Nothing is applied when the result could not be recorded afterwards.
    if (!loaded || !uploads?.conflictResolved) return null
    const { writer } = loaded
    const key = `${item.entry.pageId}:${item.entry.rev}`
    let saved = unrecorded.current.get(key)
    if (!saved) {
      const out = writer.applyResolved(item.entry, item.sidecar, choice)
      if (out.result !== 'resolved') return null
      saved = { conflict: out.conflict, used: out.used }
      unrecorded.current.set(key, saved)
    }
    // The resolved note is on disk before `sync.json` says so.
    if (!(await writer.flushSaves())) return null
    const record = () => uploads.conflictResolved!(noteId, saved!.conflict as unknown as Record<string, unknown>, saved!.used)
    let info
    try {
      info = await record()
    } catch {
      try {
        info = await record() // once more, then the result stays in memory
      } catch {
        // A write that succeeded and then threw: the entry is resolved already, which is what we wanted.
        const now = await writer.store.readSync(noteId).catch(() => null)
        const done = now?.info.conflicts.some((c) => c.pageId === item.entry.pageId && c.rev === item.entry.rev && c.resolvedAt != null)
        if (!now || !done) return null
        info = now.info
      }
    }
    unrecorded.current.delete(key)
    settledPages.current.add(item.entry.pageId)
    writer.setLocked(unresolvedOf(info).map((c) => String(c.pageId)))
    return saved.used
  }

  /** Settles the chosen conflicts one after the other; the first failure stops the rest. */
  const resolveChoices = async (choices: [ConflictItem, string][]): Promise<ResolveOutcome> => {
    const settled = new Set<string>()
    let message: string | null = null
    for (const [item, choice] of choices) {
      const used = await resolveOne(item, choice)
      if (used === null) break
      settled.add(item.entry.pageId)
      if (choices.length === 1) message = fmt(t(resultKey(used)), { n: pageNo(item) })
    }
    if (settled.size === 0) return { settled, message }
    if (choices.length > 1) message = t(settled.size === 1 ? 'conflict.resolvedAllOne' : 'conflict.resolvedAll').replace('{n}', String(settled.size))
    if (mounted.current) setResultText(message ?? '')
    // The resolution goes up (the note stays open).
    syncSoon()
    return { settled, message }
  }

  const closeDialog = (all: boolean) => {
    setDialog(null)
    // Entries without both versions are still open: not finished, and the person is told.
    const left = skipped.current
    const done = all && left === 0
    if (all && left > 0) say(fmt(t('conflict.skipped'), { n: left }))
    // The last conflict is settled: back to the page. Otherwise to where the dialog came from.
    const back = dialogOpener.current
    queueMicrotask(() => {
      if (!mounted.current) return
      if (!done && back?.isConnected) back.focus()
      else canvas.current?.focus()
    })
  }

  const openHistory = () => {
    if (receiving || !ui?.versions) return
    setMenuOpen(false)
    setHistoryOpen(true)
  }
  /** The upload of a change that just happened (the note stays open); the version history reloads when it is done. */
  const lastSync = useRef<Promise<void> | null>(null)
  const syncSoon = () => {
    const p: Promise<void> = Promise.resolve()
      .then(() => uploads?.syncNow?.(noteId))
      .catch(() => {})
      .finally(() => {
        if (lastSync.current === p) lastSync.current = null // done: later opens have nothing to wait for
      })
    lastSync.current = p
  }

  const closeHistory = (restored: boolean) => {
    setHistoryOpen(false)
    if (restored) setResultText(t('version.restored'))
    // Focus goes back to the ⋯ button, which opened it.
    queueMicrotask(() => mounted.current && more.current?.focus())
  }

  /**
   * One restore (spec version-history): the procedure runs in the restorer; the note changes through the writer's queue.
   * The pages whose conflicts the restore settled are unlocked from the record as committed, never from a read.
   */
  const restoreVersion = async (entry: VersionEntry, fileId: string): Promise<RestoreFailure | null> => {
    const versions = ui?.versions
    if (!loaded || !versions || leaving.current || loaded.writer.leaving || readOnly || receiving) return 'notApplied'
    const { writer } = loaded
    if (writer.busy()) return 'busy'
    const r = await versions.restorer.restore({
      noteId,
      fileId,
      entry,
      live: () => writer.history.note,
      // Checked again at the moment of the apply: a tab or a receive may have started during the upload.
      apply: (run) => !readOnlyRef.current && !receivingRef.current && !leaving.current && writer.applyRestored(run),
      flush: () => writer.flushSaves(),
    })
    if (r.failure !== null) return r.failure === 'notApplied' && writer.busy() ? 'busy' : r.failure
    if (r.locked) {
      for (const c of conflictsRef.current ?? []) if (!r.locked.includes(c.pageId)) settledPages.current.add(c.pageId)
      if (mounted.current) writer.setLocked(r.locked)
    }
    // The restored note goes up like any edit.
    syncSoon()
    return null
  }

  const scale = view?.scale ?? 1
  const percent = Math.round(scale * 100)
  const atMin = scale <= (loaded?.writer.minZoom ?? 0.5) + 1e-9
  const atMax = scale >= ZOOM_MAX - 1e-9
  // Spoken when the level changes, and when the menu opens.
  const levelText = fmt(t('editor.zoomLevel'), { percent })
  const [announce, setAnnounce] = useState('')
  const lastPercent = useRef(percent)
  // The small scale badge at the top right shows after a zoom and goes away shortly after.
  const [badge, setBadge] = useState(false)
  useEffect(() => {
    const changed = lastPercent.current !== percent
    lastPercent.current = percent
    setAnnounce(menuOpen || changed ? levelText : '')
    if (!changed) return
    setBadge(true)
    const id = setTimeout(() => setBadge(false), ZOOM_BADGE_MS)
    return () => clearTimeout(id)
  }, [percent, menuOpen, levelText])
  useEffect(() => {
    const on = () => setNarrow(globalThis.innerWidth < OVERLAY_BELOW_PX)
    globalThis.addEventListener('resize', on)
    return () => globalThis.removeEventListener('resize', on)
  }, [])
  // An overlaid panel closes on a press outside it (the page button toggles by itself).
  useEffect(() => {
    if (!panelOpen || !narrow) return
    const on = (e: PointerEvent) => {
      const el = e.target as Node
      if (!panel.current?.contains(el) && !pageBtn.current?.contains(el)) setPanelOpen(false)
    }
    document.addEventListener('pointerdown', on)
    return () => document.removeEventListener('pointerdown', on)
  }, [panelOpen, narrow])
  const layerState = loaded?.writer.layerState() ?? null
  const layerName = (l: { name: string }, i: number) => (l.name === '' ? fmt(t('layers.defaultName'), { n: i + 1 }) : l.name)
  const closeLayers = () => {
    setLayerOpen(false)
    layerBtn.current?.focus()
  }
  // One layer operation on the page in view; the 32-layer limit is said aloud.
  const layerOp = (op: { op: string; [k: string]: unknown }) => {
    const w = loaded?.writer
    if (!w) return
    if ((op.op === 'addLayer' || op.op === 'duplicateLayer') && (layerState?.layers.length ?? 0) >= MAX_LAYERS) return say(t('layers.limit'))
    w.layerEdit(op)
  }
  const closePanel = () => {
    setPanelOpen(false)
    pageBtn.current?.focus()
  }
  const shown = effectiveView(viewMode, { w: globalThis.innerWidth, h: globalThis.innerHeight })
  useEffect(() => {
    if (!viewOpen) return
    viewPop.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus()
    const on = (e: PointerEvent) => {
      const n = e.target as Node
      if (!viewPop.current?.contains(n) && !viewBtn.current?.contains(n)) setViewOpen(false)
    }
    document.addEventListener('pointerdown', on, true)
    return () => document.removeEventListener('pointerdown', on, true)
  }, [viewOpen])
  const pickView = (p: Partial<PageViewMode>) => setViewMode(viewModeStore.write({ ...viewMode, ...p }))
  const choose = (fit: 'width' | 'page') => {
    loaded?.writer.fit(fit)
    setMenuOpen(false)
    more.current?.focus()
  }

  const pages = loaded?.writer.history.note.pages ?? []
  const total = pages.length
  // The page in view (a page key or scrolling moved it); 0 until the view is laid out.
  const at = Math.min(view?.page ?? 0, Math.max(0, total - 1))
  const labelOf = (i: number) => {
    const page = pages[i]
    return page
      ? fmt(t('editor.page'), {
          n: i + 1,
          total,
          orientation: t(page.width > page.height ? 'library.orientation.landscape' : 'library.orientation.portrait'),
        }) + (isPdfBackground(page.background) ? `, ${t('pdf.page')}` : '')
      : undefined
  }
  const pageLabel = labelOf(at)
  // Page operations of the panel and the end pull (Stories 6.5-6.9). The words go to the polite region.
  // The same words are also shown for a moment (the live region itself is not visible).
  const sayPage = (text: string) => {
    setResultText(text)
    setToast(text)
    setToastKey((k) => k + 1)
  }
  const pageSay = (key: 'page.added' | 'page.deleted' | 'page.duplicated', n: number) => sayPage(fmt(t(key), { n }))
  const addPageAt = (index: number) => {
    const w = loaded?.writer
    if (!w || w.pageEdit({ op: 'addPage', index })) return
    w.goToPage(index)
    pageSay('page.added', index + 1)
  }
  addEdgeRef.current = (edge) => addPageAt(edge === 'end' ? total : 0)
  // Keeps the page in view in view after the pages moved or came and went (`gone`: it was deleted, the next one is shown).
  const settleView = (w: Writer, keep: string | undefined, gone: boolean, nearest: number) => {
    const left = w.history.note.pages
    const to = gone ? Math.min(nearest, left.length - 1) : left.findIndex((p) => p.id === keep)
    if (to !== at && to >= 0) w.goToPage(to)
  }
  const duplicatePagesOf = (ids: string[]) => {
    const w = loaded?.writer
    const i = pages.findIndex((p) => p.id === ids[0])
    if (!w || i < 0 || w.pageEdit({ op: 'duplicatePage', pageIds: ids })) return
    settleView(w, pages[at]?.id, false, 0)
    if (ids.length > 1) sayPage(fmt(t('page.duplicatedMany'), { n: ids.length }))
    else pageSay('page.duplicated', i + 2)
  }
  const deletePagesOf = (ids: string[]) => {
    const w = loaded?.writer
    const i = pages.findIndex((p) => p.id === ids[0])
    const keep = pages[at]?.id
    if (!w || i < 0 || w.pageEdit({ op: 'deletePage', pageIds: ids })) return
    settleView(w, keep, keep !== undefined && ids.includes(keep), i)
    if (ids.length > 1) sayPage(fmt(t('page.deletedMany'), { n: ids.length }))
    else pageSay('page.deleted', i + 1)
  }
  const setBackgroundOf = (ids: string[], background: string) => {
    const w = loaded?.writer
    if (!w || w.pageEdit({ op: 'setPageBackground', items: ids.map((pageId) => ({ pageId, background })) })) return
    sayPage(fmt(t('page.backgroundSet'), { name: t(`library.background.${background}` as 'library.background.plain') }))
  }
  // A user paper chosen in the page background menu: a new page with it goes after `afterId` (the ops have no op that
  // swaps a page's background for an image: setPageBackground names patterns only).
  const addCustomPageAfter = (afterId: string, paper: string | DiaryPaperItem) => {
    const w = loaded?.writer
    const i = pages.findIndex((p) => p.id === afterId)
    const ref = pages[i]
    if (!w || !ref) return
    // A diary's paper page keeps its own size and is a PDF page.
    const ground =
      typeof paper === 'string'
        ? { width: ref.width, height: ref.height, background: { type: 'custom', asset: paper } }
        : { width: paper.paper.width, height: paper.paper.height, background: { type: 'pdf', asset: paper.asset, page: paper.paper.page, box: paper.paper.box, rotate: paper.paper.rotate, userUnit: paper.paper.userUnit } }
    const page = { id: newId(), ...ground, rev: '', seq: 0, editedAt: '', editedBy: '', elements: [] }
    if (w.pageEdit({ op: 'insertPages', items: [{ index: i + 1, page }] })) return
    w.goToPage(i + 1)
    sayPage(fmt(t('custom.paperPage'), { name: typeof paper === 'string' ? t('custom.mine') : paper.name }))
  }
  const setPaperOf = (ids: string[], paper: string) => {
    const w = loaded?.writer
    if (!w || w.pageEdit({ op: 'setPaper', items: ids.map((pageId) => ({ pageId, paper })) })) return
    sayPage(fmt(t('page.paperSet'), { name: t(`library.paper.${paper}` as 'library.paper.white') }))
  }
  const setOrientationOf = (pageId: string, orientation: 'portrait' | 'landscape') => {
    const w = loaded?.writer
    const i = pages.findIndex((p) => p.id === pageId)
    if (!w || i < 0 || w.pageEdit({ op: 'setPageOrientation', pageId, orientation })) return
    settleView(w, pages[at]?.id, false, 0)
    sayPage(fmt(t('page.orientationSet'), { n: i + 1, orientation: t(`library.orientation.${orientation}`) }))
  }
  // The badge: go to the page, select what stands outside it, and hand the keys to the canvas (arrows move the selection).
  const selectOutOfBoundsOf = (pageId: string) => {
    const w = loaded?.writer
    const i = pages.findIndex((p) => p.id === pageId)
    if (!w || i < 0) return
    w.goToPage(i)
    if (w.selectOutOfBounds(pageId) > 0) {
      // The lasso is what moves the selection.
      w.setTool('lasso')
      setTool('lasso')
      canvas.current?.focus()
    }
  }
  const movePagesTo = (ids: string[], index: number) => {
    const w = loaded?.writer
    const keep = pages[at]?.id
    const from = pages.findIndex((p) => p.id === ids[0])
    if (!w || from < 0 || w.pageEdit({ op: 'movePages', pageIds: ids, index })) return
    settleView(w, keep, false, 0)
    const to = w.history.note.pages.findIndex((p) => p.id === ids[0]) + 1
    sayPage(ids.length > 1 ? fmt(t('page.movedMany'), { n: ids.length }) : fmt(t('page.moved'), { n: from + 1, to }))
  }
  // The confirmed text boxes, readable by a screen reader.
  const textBoxes = pages.flatMap((p) => (p.elements as { id?: string; type?: string; text?: unknown }[]).filter((e) => e?.type === 'text' && typeof e.text === 'string').map((e) => ({ id: e.id as string, text: e.text as string })))

  // The images, readable by a screen reader with their state (placeholder, waiting to be saved).
  const imageEls = pages.flatMap((p) => (p.elements as { id?: string; type?: string; asset?: unknown }[]).filter((e) => e?.type === 'image' && typeof e.asset === 'string').map((e) => ({ id: e.id as string, asset: e.asset as string })))

  return (
    <section ref={section} className="editor" aria-label={loaded?.title} aria-busy={!loaded}>
      <Banner otherTab={loaded?.readOnly === true} noteId={noteId} pulse={blocked} onClose={() => (loaded ? onBack() : goToLibrary())} />
      {!loaded && (
        <p role="status" className="cover-date">
          {t(slow ? 'sync.receivingLatest' : 'library.loading')}
        </p>
      )}
      {loaded && (
        <>
          {dock.outlines.map((o) => (
            <div key={o.dock} aria-hidden="true" className={o.near ? 'toolbar-snap toolbar-snap-near' : 'toolbar-snap'} style={{ left: o.left, top: o.top, width: o.width, height: o.height }} />
          ))}
          <div className="editor-top" data-left-handed={lefty || undefined}>
            <div className="editor-corner">
              <button ref={back} type="button" className="btn editor-back" aria-label={t('library.backToLibrary')} onClick={onBack}>
                <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M10 3L5 8l5 5" stroke="currentColor" strokeWidth="1.75" fill="none" />
                </svg>
              </button>
              {loaded && (
                [
                  ['undo', loaded.writer.canUndo, () => loaded.writer.undo(), 'M12.5 8c-2.65 0-5.05.99-6.9 2.6L2 7v9h9l-3.62-3.62c1.39-1.16 3.16-1.88 5.12-1.88 3.54 0 6.55 2.31 7.6 5.5l2.37-.78C21.08 11.03 17.15 8 12.5 8z'],
                  ['redo', loaded.writer.canRedo, () => loaded.writer.redo(), 'M18.4 10.6C16.55 8.99 14.15 8 11.5 8c-4.65 0-8.58 3.03-9.96 7.22L3.9 16c1.05-3.19 4.05-5.5 7.6-5.5 1.95 0 3.73.72 5.12 1.88L13 16h9V7l-3.6 3.6z'],
                ] as const
              ).map(([name, enabled, run, d]) => (
                <button
                  key={name}
                  type="button"
                  // aria-disabled, not disabled: focus stays on the button.
                  aria-disabled={!enabled}
                  aria-label={t(`editor.${name}`)}
                  title={readOnly ? t('editor.readOnlyTip') : t(`editor.${name}Tip`)}
                  className={enabled ? 'btn editor-back' : 'btn editor-back toolbar-action-disabled'}
                  onClick={() => enabled && run()}
                >
                  <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
                    <path d={d} fill="currentColor" />
                  </svg>
                </button>
              ))}
              {isCanvas && view && view.rot !== 0 && (
                <button type="button" className="btn editor-back" aria-label={t('canvas.rotateReset')} onClick={() => loaded?.writer.resetRotation()}>
                  <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M13 8a5 5 0 1 1-1.8-3.8M13 2v3h-3" stroke="currentColor" strokeWidth="1.5" fill="none" />
                  </svg>
                </button>
              )}
            </div>
            {isCanvas ? (
              <DrawingPuck
                tool={tool}
                pen={puckPen}
                size={puckSize()?.value}
                opacity={tool === 'pen' || tool === 'shape' || tool === 'text' ? brushResolve(puckPen.tool, puckPen.brush).opacity : 1}
                isDrawing={() => loaded.writer.busy()}
                api={puckApi}
                anchorRef={setPuckAnchor}
              />
            ) : (
              <PenToolbar
                ref={toolbar}
                pens={pens}
                selected={selected}
                onSelect={(i) => {
                  if (readOnly) return
                  setSelected(i)
                  setTool('pen')
                }}
                onAdd={addPenSlot}
                {...(split && { split: { colors: sharedSplitPens().read().colors, onOp: (op: SplitOp) => commitSplit((s) => splitApply(s, op)) } })}
                onMove={movePenSlot}
                onEdit={(i) => {
                  if (readOnly || loaded.writer.busy()) return
                  setTool('pen')
                  setPens(listStore.current.read()) // another tab may have changed it
                  setRecent(recentStore.read())
                  markHint('penEdit')
                  setPenHint(false)
                  setPopover(i)
                }}
                tool={tool}
                onToolChange={(next) => {
                  if (next === 'pick' && tool !== 'pick') pickFromRef.current = tool
                  setTool(next)
                }}
                onShapeEdit={() => !readOnly && !loaded.writer.busy() && setShapePop(true)}
                onFillEdit={() => !readOnly && !loaded.writer.busy() && setFillPop(true)}
                onLaserEdit={() => {
                  if (loaded.writer.busy()) return
                  setLaser(sharedLaserSettings().read()) // another tab may have changed it
                  setLaserPop(true)
                }}
                eraserMode={eraser.mode}
                onEraserEdit={() => {
                  if (readOnly || loaded.writer.busy()) return
                  setEraser(eraserStore.read()) // another tab may have changed it
                  setEraserPop(true)
                }}
                dock={dock}
                onDocked={(d) => setAnnounce(fmt(t('editor.toolbarDocked'), { place: t({ top: 'editor.dockTop', left: 'editor.dockLeft', right: 'editor.dockRight', bottom: 'editor.dockBottom' }[d] as 'editor.dockTop') }))}
                {...(images && { onImage: () => picker.current?.click() })}
                readOnly={readOnly}
              />
            )}
            <div
              className="editor-more"
              onBlur={(e) => {
                // Tab left the menu: close it (a null target is a press on a non-focusable spot).
                const to = e.relatedTarget as Node | null
                if (menuOpen && to && !e.currentTarget.contains(to)) setMenuOpen(false)
              }}
            >
              <div className="editor-corner">
                <SyncIndicator noteId={noteId} />
                <button
                  ref={more}
                  type="button"
                  className="btn editor-back"
                  aria-label={t('editor.more')}
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  onClick={() => setMenuOpen((o) => !o)}
                >
                  <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
                    <circle cx="3" cy="8" r="1.4" fill="currentColor" />
                    <circle cx="8" cy="8" r="1.4" fill="currentColor" />
                    <circle cx="13" cy="8" r="1.4" fill="currentColor" />
                  </svg>
                </button>
                {!isCanvas && <button
                  ref={viewBtn}
                  type="button"
                  className="btn editor-back"
                  aria-label={t('editor.viewOptions')}
                  title={t('editor.viewOptions')}
                  aria-haspopup="dialog"
                  aria-expanded={viewOpen}
                  onClick={() => setViewOpen((o) => !o)}
                >
                  <ViewComboIcon mode={shown} />
                </button>}
                {isCanvas && <button
                  ref={layerBtn}
                  type="button"
                  className="btn editor-back"
                  aria-label={t('layers.button')}
                  title={t('layers.buttonTip')}
                  aria-expanded={layerOpen}
                  onClick={() => {
                    setPanelOpen(false)
                    setLayerOpen((o) => !o)
                  }}
                >
                  <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M11.99 18.54l-7.37-5.73L3 14.07l9 7 9-7-1.63-1.27-7.38 5.74zM12 16l7.36-5.73L21 9l-9-7-9 7 1.63 1.27L12 16z" fill="currentColor" />
                  </svg>
                </button>}
                {!isCanvas && <button
                  ref={pageBtn}
                  type="button"
                  className="btn editor-back"
                  aria-label={t('page.overview')}
                  title={t('page.overview')}
                  aria-expanded={panelOpen}
                  aria-controls={panelOpen ? panelId : undefined}
                  onClick={() => {
                    setLayerOpen(false)
                    setPanelOpen((o) => !o)
                  }}
                >
                  <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M2.5 2.5h4.5v4.5h-4.5zM9 2.5h4.5v4.5h-4.5zM2.5 9h4.5v4.5h-4.5zM9 9h4.5v4.5h-4.5z" stroke="currentColor" strokeWidth="1.5" fill="none" />
                  </svg>
                </button>}
              </div>
              {viewOpen && (
                <div ref={viewPop}>
                  <ViewOptionsPopover
                    mode={viewMode}
                    phone={Math.min(globalThis.innerWidth, globalThis.innerHeight) < 600}
                    onChange={pickView}
                    onClose={() => {
                      setViewOpen(false)
                      viewBtn.current?.focus()
                    }}
                  />
                </div>
              )}
              {toolsPanel && (
                <div
                  ref={toolsPop}
                  role="dialog"
                  aria-label={t('settings.toolVisibility')}
                  className="editor-menu tool-panel"
                  onKeyDown={(e) => {
                    e.stopPropagation() // the editor's tool keys stay out of the panel
                    if (e.key !== 'Escape') return
                    setToolsPanel(false)
                    more.current?.focus()
                  }}
                >
                  <ToolAreaChoice onChange={toolAreaChanged} />
                  <ToolVisibilityEditor />
                </div>
              )}
              {badge && !menuOpen && (
                <span className="editor-zoom-badge" data-testid="zoom-badge" aria-hidden="true">
                  {percent}%
                </span>
              )}
              {menuOpen && (
                <div ref={menu} role="menu" aria-label={t('editor.more')} className="editor-menu" onKeyDown={onMenuKeyDown}>
                  <div role="none" className="editor-menu-row">
                    <button
                      type="button"
                      role="menuitem"
                      aria-disabled={atMin}
                      aria-label={t('editor.zoomOut')}
                      title={t('editor.zoomOutTip')}
                      className={atMin ? 'toolbar-action toolbar-action-disabled' : 'toolbar-action'}
                      onClick={() => !atMin && loaded.writer.zoomBy(1 / ZOOM_STEP)}
                    >
                      <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
                        <path d="M3 8h10" stroke="currentColor" strokeWidth="1.75" fill="none" />
                      </svg>
                    </button>
                    <span className="editor-zoom-level" aria-hidden="true">
                      {percent}%
                    </span>
                    <button
                      type="button"
                      role="menuitem"
                      aria-disabled={atMax}
                      aria-label={t('editor.zoomIn')}
                      title={t('editor.zoomInTip')}
                      className={atMax ? 'toolbar-action toolbar-action-disabled' : 'toolbar-action'}
                      onClick={() => !atMax && loaded.writer.zoomBy(ZOOM_STEP)}
                    >
                      <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
                        <path d="M3 8h10M8 3v10" stroke="currentColor" strokeWidth="1.75" fill="none" />
                      </svg>
                    </button>
                  </div>
                  <button type="button" role="menuitem" className="editor-menu-item" title={viewMode.direction === 'vertical' ? t('editor.fitWidthTip') : `${t('editor.fitHeight')} (Ctrl+0)`} onClick={() => choose('width')}>
                    {t(viewMode.direction === 'vertical' ? 'editor.fitWidth' : 'editor.fitHeight')}
                  </button>
                  <button type="button" role="menuitem" className="editor-menu-item" onClick={() => choose('page')}>
                    {t('editor.fitPage')}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="editor-menu-item"
                    onClick={() => {
                      setMenuOpen(false)
                      setToolsPanel(true)
                    }}
                  >
                    {t('settings.toolVisibility')}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="editor-menu-item"
                    onClick={() => {
                      setMenuOpen(false)
                      setExportOpen(isCanvas ? 'png' : 'export')
                    }}
                  >
                    {t(isCanvas ? 'editor.exportPng' : 'editor.export')}
                  </button>
                  {!isCanvas && (
                    <button
                      type="button"
                      role="menuitem"
                      className="editor-menu-item"
                      aria-keyshortcuts="Control+P Meta+P"
                      onClick={() => {
                        setMenuOpen(false)
                        setExportOpen('print')
                      }}
                    >
                      {t('editor.print')}
                    </button>
                  )}
                  {ui?.versions && (
                    <button
                      type="button"
                      role="menuitem"
                      className="editor-menu-item"
                      aria-disabled={receiving}
                      {...(receiving ? { title: t('sync.receivingLatest') } : {})}
                      onClick={openHistory}
                    >
                      {t('version.title')}
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
          <div className="editor-body" data-side={panelSide}>
          <div ref={pageArea} className="editor-page-area" role="group" aria-label={`${t('editor.canvas')}: ${pageLabel ?? ''}`}>
            <input
              ref={picker}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"
              multiple
              hidden
              data-image-picker=""
              onChange={(e) => {
                const files = [...(e.target.files ?? [])].filter(isImageFile)
                e.target.value = '' // the same file can be picked again
                addImages(files, 'center')
                canvas.current?.focus()
              }}
            />
            <canvas
              ref={canvas}
              className="editor-canvas"
              role="img"
              tabIndex={0}
              aria-label={pageLabel}
              aria-describedby={descId}
            />
            {!isCanvas && !readOnly && !loaded.readOnly && view && (['start', 'end'] as const).map((edge) => {
              const thumb = viewMode.direction === 'vertical' ? view.y : view.x
              const there = !thumb || (edge === 'start' ? thumb.start <= 0.001 : thumb.start + thumb.size >= 0.999)
              return there ? (
                <button key={edge} type="button" className="btn add-page-edge" data-edge={edge} data-axis={viewMode.direction === 'vertical' ? 'y' : 'x'} onClick={() => addEdgeRef.current(edge)}>
                  <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" fill="none" />
                  </svg>
                  {t('page.add')}
                </button>
              ) : null
            })}
            {!isCanvas && viewMode.pagination === 'turn' && view && (
              [-1, 1] as const).map((d) => (
              <button key={d} type="button" className="btn turn-edge" data-dir={d} data-axis={viewMode.direction === 'vertical' ? 'y' : 'x'} aria-label={t(d < 0 ? 'editor.pagePrev' : 'editor.pageNext')} title={t(d < 0 ? 'editor.pagePrev' : 'editor.pageNext')} onClick={() => loaded.writer.turnBy(d)}>
                <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
                  <path d={viewMode.direction === 'vertical' ? (d < 0 ? 'M3 10l5-5 5 5' : 'M3 6l5 5 5-5') : d < 0 ? 'M10 3L5 8l5 5' : 'M6 3l5 5-5 5'} stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
                </svg>
              </button>
            ))}
            {tapes.map((tp) => (
              <button
                key={tp.id}
                type="button"
                className="tape-hit"
                aria-label={t(tp.open ? 'editor.tape.open' : 'editor.tape.closed')}
                style={{ left: (canvas.current?.offsetLeft ?? 0) + tp.left, top: (canvas.current?.offsetTop ?? 0) + tp.top, width: tp.width, height: tp.height }}
                onClick={() => loaded.writer.toggleTape(tp.id)}
              />
            ))}
            {!readOnly && stickies.map((s) => (
              <button
                key={`${s.pageId}:${s.id}`}
                // The button of the open bubble is what the bubble points at.
                ref={stickyPop?.id === s.id && stickyPop.pageId === s.pageId ? setStickyAnchor : undefined}
                type="button"
                className="tape-hit"
                data-sticky={s.id}
                aria-label={t('editor.stickyOptions')}
                aria-haspopup="dialog"
                style={{ left: (canvas.current?.offsetLeft ?? 0) + s.x - 16, top: (canvas.current?.offsetTop ?? 0) + s.y - 16, width: 32, height: 32 }}
                onClick={() => loaded.writer.openStickyMenu(s.pageId, s.id)}
              />
            ))}
            {box && !readOnly && !loaded.writer.pageLocked && (
              <SelectionMenu
                box={box}
                origin={{ x: canvas.current?.offsetLeft ?? 0, y: canvas.current?.offsetTop ?? 0 }}
                ratioLock={ratio}
                onRatioLock={() => setRatio((r) => !r)}
                onScale={(f) => loaded.writer.scaleSelection(f)}
                onRotate={() => loaded.writer.rotateSelection(90)}
                onColor={(c) => loaded.writer.setSelectionColor(c)}
                onWidth={(w) => loaded.writer.setSelectionWidth(w)}
                onCopy={() => (loaded.writer.copySelection(), canvas.current?.focus())}
                onCut={() => (loaded.writer.cutSelection(), canvas.current?.focus())}
                onDelete={() => (loaded.writer.deleteSelection(), canvas.current?.focus())}
                onLink={() => setLinkEdit({ link: box.link })}
                onLeave={() => canvas.current?.focus()}
                {...(isCanvas && layerState && layerState.layers.length > 1 && {
                  layers: [...layerState.layers].map((l, i) => ({ id: l.id, name: layerName(l, i) })).reverse(),
                  onMoveToLayer: (id: string) => {
                    const name = layerName(layerState.layers.find((l) => l.id === id)!, layerState.layers.findIndex((l) => l.id === id))
                    if (loaded.writer.moveSelectionToLayer(id)) say(fmt(t('layers.moved'), { name }))
                    canvas.current?.focus()
                  },
                })}
              />
            )}
            {edit && !readOnly && (
              <TextEditOverlay key={edit.id} info={edit} writer={loaded.writer} origin={{ x: canvas.current?.offsetLeft ?? 0, y: canvas.current?.offsetTop ?? 0 }} onDone={() => canvas.current?.focus()} />
            )}
            {imageEls.length > 0 && images && (
              <ul className="sr-only" aria-label={t('editor.images')}>
                {imageEls.map((im) => {
                  const state = images.state(im.asset)
                  const key = state === 'failed' ? 'editor.imageFailed' : state === 'downloading' ? 'editor.imageDownloading' : images.pending(im.asset) ? 'editor.imagePending' : 'editor.imageItem'
                  return (
                    <li key={im.id}>
                      {t(key)}
                      {state === 'failed' && (
                        <button type="button" onClick={() => images.retry(im.asset)}>
                          {t('editor.imageRetry')}
                        </button>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
            {textBoxes.length > 0 && (
              <ul className="sr-only" aria-label={t('editor.textBoxes')}>
                {textBoxes.map((b) => (
                  <li key={b.id}>{b.text}</li>
                ))}
              </ul>
            )}
            <span id={descId} className="sr-only">
              {loaded.writer.pageLocked ? `${t('editor.handwriting')}. ${t('editor.conflictDescription')}` : t('editor.handwriting')}
            </span>
            {total > 1 && (
              <ul className="sr-only" aria-label={t('editor.pages')}>
                {pages.map((p, i) => (
                  <li key={p.id} aria-current={i === at ? 'page' : undefined}>
                    {labelOf(i)}
                    {images?.pdf?.state(p) === 'failed' && (
                      <button type="button" onClick={() => images.retry((p.background as { asset: string }).asset)}>
                        {t('editor.imageRetry')}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {view?.y && (
              <span className="editor-scroll editor-scroll-y" aria-hidden="true">
                <span style={{ top: `${view.y.start * 100}%`, height: `${view.y.size * 100}%` }} />
              </span>
            )}
            {view?.x && (
              <span className="editor-scroll editor-scroll-x" aria-hidden="true">
                <span style={{ left: `${view.x.start * 100}%`, width: `${view.x.size * 100}%` }} />
              </span>
            )}
          </div>
          {layerOpen && layerState && isCanvas && (
            <LayerPanel
              layers={layerState.layers}
              active={layerState.active}
              page={layerState.page}
              readOnly={readOnly || loaded.writer.pageLocked}
              onActive={(id) => loaded.writer.setActiveLayer(id)}
              onAdd={() => layerOp({ op: 'addLayer', id: newId() })}
              onDuplicate={(id) => layerOp({ op: 'duplicateLayer', id, newId: newId() })}
              onDelete={(id) => layerOp({ op: 'deleteLayer', id })}
              onMergeDown={(id) => (loaded.writer.mergeWarns(id) ? setMergeAsk(id) : layerOp({ op: 'mergeDown', id }))}
              onMove={(id, index) => layerOp({ op: 'moveLayer', id, index })}
              onRename={(id, name) => layerOp({ op: 'renameLayer', id, name })}
              onVisible={(id, visible) => layerOp({ op: 'setLayerVisible', id, visible })}
              onOpacity={(id, opacity) => layerOp({ op: 'setLayerOpacity', id, opacity })}
              onBlend={(id, blend) => layerOp({ op: 'setLayerBlend', id, blend })}
              onClose={closeLayers}
            />
          )}
          {mergeAsk && (
            <ConfirmDialog
              body={t('layers.mergeWarn')}
              confirmLabel={t('layers.mergeConfirm')}
              cancelLabel={t('dialog.cancel')}
              onConfirm={() => {
                layerOp({ op: 'mergeDown', id: mergeAsk })
                setMergeAsk(null)
              }}
              onCancel={() => setMergeAsk(null)}
            />
          )}
          {linkEdit && (
            <LinkDialog
              link={linkEdit.link}
              pages={isCanvas ? [] : pages}
              current={at}
              images={images}
              onSet={(to) => {
                loaded.writer.setSelectionLink(to)
                closeLinkEdit()
              }}
              onClose={closeLinkEdit}
            />
          )}
          {linkAsk && (
            <ConfirmDialog body={<>{t('link.confirm')}<span className="link-address">{linkAsk.uri}</span></>} confirmLabel={t('link.open')} cancelLabel={t('dialog.cancel')} onConfirm={openLink} onCancel={closeLinkAsk} />
          )}
          {panelOpen && !isCanvas && (
            <PageOverview
              ref={panel}
              images={images}
              id={panelId}
              pages={pages}
              current={at}
              conflicted={new Set((conflicts ?? []).map((c) => c.pageId))}
              side={panelSide}
              overlay={narrow}
              readOnly={readOnly}
              onAdd={() => addPageAt(at + 1)}
              onDuplicate={duplicatePagesOf}
              onDelete={deletePagesOf}
              onMove={movePagesTo}
              onBackground={setBackgroundOf}
              onPaper={setPaperOf}
              onAddCustomPage={addCustomPageAfter}
              onOrientation={setOrientationOf}
              onSelectOutOfBounds={selectOutOfBoundsOf}
              onGo={(i) => loaded.writer.goToPage(i)}
              onClose={closePanel}
            />
          )}
          </div>
          <div role="status" className="snackbar">
            {message ? t(MESSAGE_KEY[message.key]) : ''}
          </div>
          {penHint && !readOnly && (
            <p ref={hintEl} className="one-line-hint one-line-hint-pen" style={hintAt ?? { visibility: 'hidden' }}>
              {t('hint.penEdit')}
            </p>
          )}
          {gestureText && (
            <div className="snackbar gesture-value" aria-hidden="true" style={{ top: gestureText.top, bottom: 'auto' }}>
              {gestureText.text}
            </div>
          )}
          {sheet && <ShortcutSheet onClose={() => setSheet(false)} />}
          {deleted && (
            <div
              role="status"
              className="snackbar snackbar-action"
            >
              <span>{t('editor.slotDeleted')}</span>
              <button type="button" className="snackbar-button" onClick={undoDelete}>
                {t('editor.undoDelete')}
              </button>
            </div>
          )}
          {linkBack && (
            <div role="status" className="snackbar snackbar-action">
              <span>{t('link.moved')}</span>
              <button type="button" className="snackbar-button" onClick={goBackFromLink}>
                {t('link.back')}
              </button>
            </div>
          )}
          {toast && (
            <div key={toastKey} className="snackbar snackbar-toast" aria-hidden="true">
              {toast}
            </div>
          )}
          <div role="status" aria-live="polite" className="sr-only">
            {announce}
          </div>
          <div role="status" aria-live="polite" className="sr-only" data-result="">
            {resultText}
          </div>
          <div role="alert" className="sr-only" key={alert.n}>
            {alert.text}
          </div>
          {exportOpen === 'png' && (
            <CanvasPngDialog
              note={loaded.writer.history.note}
              onMessage={(key) => setMessage((p) => ({ key, n: (p?.n ?? 0) + 1 }))}
              onClose={() => {
                setExportOpen(false)
                canvas.current?.focus()
              }}
            />
          )}
          {(exportOpen === 'export' || exportOpen === 'print') && (
            <ExportDialog
              mode={exportOpen}
              note={loaded.writer.history.note}
              current={at + 1}
              images={imagesRef.current}
              onClose={() => {
                setExportOpen(false)
                canvas.current?.focus()
              }}
            />
          )}
          {historyOpen && ui?.versions && (
            <VersionHistory
              noteId={noteId}
              source={ui.versions.source}
              probe={ui.versions.probe}
              readFileId={async () => (await loaded.writer.store.readSync(noteId)).info.fileId}
              readLocal={() => readLocalSidecars(loaded.writer.store, noteId)}
              pendingSync={() => lastSync.current}
              restoreBlocked={readOnly || receiving}
              blockedTitle={t(readOnly ? 'editor.readOnlyTip' : 'sync.receivingLatest')}
              onRestore={restoreVersion}
              onClose={closeHistory}
            />
          )}
          {dialog && <ConflictDialog items={dialog} skipped={skipped.current} onResolve={resolveChoices} onClose={closeDialog} />}
          {eraserPop && !readOnly && (
            <EraserPopover
              mode={eraser.mode}
              returnToPen={eraser.returnToPen}
              anchor={toolbar.current ?? puckAnchor}
              tool='[data-tool="eraser"]'
              onChange={(patch) => {
                if (patch.mode && patch.mode !== eraser.mode) setAnnounce(t(patch.mode === 'partial' ? 'editor.eraserSayPartial' : 'editor.eraserSayStroke'))
                setEraser(eraserStore.write(patch))
              }}
              onClose={() => {
                setEraserPop(false)
                ;(toolbar.current?.querySelector<HTMLElement>('[data-tool="eraser"]') ?? document.querySelector<HTMLElement>('.drawing-puck'))?.focus()
              }}
            />
          )}
          {stickyPop && stickyAnchor && loaded.writer.sticky(stickyPop.pageId, stickyPop.id) && (
            <StickyPopover
              color={loaded.writer.sticky(stickyPop.pageId, stickyPop.id)!.color}
              anchor={stickyAnchor}
              onColor={(color) => loaded.writer.stickyOp({ op: 'editSticky', pageId: stickyPop.pageId, stickyId: stickyPop.id, color })}
              onDelete={() => {
                loaded.writer.stickyOp({ op: 'removeStroke', pageId: stickyPop.pageId, strokeId: stickyPop.id })
                setStickyPop(null)
                setStickyAnchor(null)
                canvas.current?.focus()
              }}
              onClose={() => {
                setStickyPop(null)
                setStickyAnchor(null)
                canvas.current?.focus()
              }}
            />
          )}
          {laserPop && (
            <LaserPopover
              mode={laser.mode}
              color={laser.color}
              anchor={toolbar.current}
              onChange={(patch) => setLaser(sharedLaserSettings().write(patch))}
              onClose={() => {
                setLaserPop(false)
                toolbar.current?.querySelector<HTMLElement>('[data-tool="laser"]')?.focus()
              }}
            />
          )}
          {fillPop && !readOnly && (
            <FillPopover
              layers={isCanvas}
              color={fillColor}
              recent={recent}
              onColor={(hex, final = true) => {
                sharedFillColor().write(hex)
                setFillColor(hex.toLowerCase())
                if (final) setRecent(recentStore.push(hex.toLowerCase()))
              }}
              tolerance={fillOpts.tolerance}
              gap={fillOpts.gap}
              source={fillOpts.source}
              anchor={toolbar.current ?? puckAnchor}
              tool='[data-tool="fill"]'
              onChange={(tolerance, gap) => setFillOpts((o) => ({ ...o, tolerance, gap }))}
              onSource={(source) => setFillOpts((o) => ({ ...o, source }))}
              onClose={() => {
                setFillPop(false)
                ;(toolbar.current?.querySelector<HTMLElement>('[data-tool="fill"]') ?? document.querySelector<HTMLElement>('.drawing-puck'))?.focus()
              }}
            />
          )}
          {shapePop && !readOnly && (
            <ShapePopover
              kind={shapeKind}
              pen={shapePen}
              recent={recent}
              onRecent={(hex) => setRecent(recentStore.push(hex))}
              onPenChange={(patch) => {
                const next = { ...shapePen, ...patch, tool: 'pen' as const }
                sharedShapePen().write(next)
                setShapePen(next)
              }}
              anchor={toolbar.current ?? puckAnchor}
              tool='[data-tool="shape"]'
              onChange={(k) => {
                setShapeKind(k)
                setAnnounce(t(`editor.shape.${k}`))
              }}
              onClose={() => {
                setShapePop(false)
                ;(toolbar.current?.querySelector<HTMLElement>('[data-tool="shape"]') ?? document.querySelector<HTMLElement>('.drawing-puck'))?.focus()
              }}
            />
          )}
          {popover !== null && !readOnly && pens[popover] && (
            <PenPopover
              pen={pens[popover]}
              split={split}
              anchor={toolbar.current ?? puckAnchor}
              tool={`[data-slot="${popover}"]`}
              canDelete={pens.length > 1}
              onDelete={() => deletePenSlot(popover)}
              {...(images && { onImport: (f: Blob) => images.addBrushImage(f) })} {...(images && { files: { exportBrush: (o) => images.exportBrush(o), importBrush: (f) => images.importBrush(f) } })}
              recent={recent}
              onRecent={(hex) => setRecent(recentStore.push(hex))}
              onChange={(patch) => {
                const cur = pens[popover]!
                const { tool: to, ...rest } = patch // a preset sets the kind and then the rest
                const next = to !== undefined ? { ...switchKind(cur, to), ...rest } : { ...cur, ...patch }
                if (patch.tool !== undefined && !patch.market) setAnnounce(t(`editor.tool.${patch.tool}`))
                if (split) commitSplit((s) => splitPatch(s, patch), popover)
                else commitSlots(pens.map((p, i) => (i === popover ? next : p)))
              }}
              onClose={() => {
                setPopover(null)
                ;(toolbar.current?.querySelector<HTMLElement>(`[data-slot="${popover}"]`) ?? document.querySelector<HTMLElement>('.drawing-puck'))?.focus()
              }}
            />
          )}
        </>
      )}
    </section>
  )
}
