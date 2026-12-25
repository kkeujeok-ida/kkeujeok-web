import { penIcon } from '../../model/penGlyph'
import { ToolGlyph, ToolIconShapes } from './ToolIconShapes'
import { useEffect, useRef, useState, type CSSProperties, type FocusEvent, type KeyboardEvent, type PointerEvent, type ReactNode, type Ref, useSyncExternalStore } from 'react'
import { colorNameKey, paletteFamily, type Pen } from '../../model/pen'
import { fmt, useI18n } from '../../i18n'
import { DockPopover } from './DockPopover'
import { ToolsPopover } from './ToolsPopover'
import { AddPenPopover, SplitControls } from './SplitControls'
import { PENS_MAX, type SplitColors, type SplitOp, type SplitPen } from '../../model/penSplit'
import { receivedBrushes, slotBrush, useLibraryRecords } from './received'
import type { EraserMode } from '../../storage/eraserSettings'
import { sharedVisibleTools } from '../../storage/toolbarVisibleTools'
import { sharedToolbarOptions } from '../../storage/toolbarOptions'
import { toolSlots } from '../../model/toolVisibility'
import { getToolsOff, subscribeToolsOff } from '../../storage/toolsOff'
import type { Dock } from '../../storage/toolbarPosition'
import type { ToolbarDock } from './useToolbarDock'

/** Without an owner the toolbar stays on top and the handle's menu does nothing. */
const STATIC_DOCK = { pos: { dock: 'top', x: 0.5, y: 0, vertical: false }, vertical: false, style: undefined, dragging: false, floating: false, outlines: [], handleProps: {}, menuSide: 'below', clickWasDrag: () => false, dockTo: () => {} } as unknown as ToolbarDock
const DOCK_ORDER: Dock[] = ['top', 'left', 'right', 'bottom']

/** A press that moves farther than this many px starts dragging the slot. */
const DRAG_PX = 6

const TOOL_IDS = ['eraser', 'lasso', 'text', 'shape', 'fill', 'pick', 'laser', 'sticky', 'image'] as const
type ToolId = (typeof TOOL_IDS)[number]

/**
 * The floating toolbar: grip (inert, hidden from the a11y tree) | pen slots |
 * divider | tools (undo/redo live in the editor corner). Slots are one radiogroup; activating the selected one
 * opens the pen popover (onEdit). The slot buttons carry data-slot for the owner.
 */
export function PenToolbar({ onShapeEdit, onFillEdit, onLaserEdit, pens, selected, onSelect, onEdit, onAdd, onMove, tool, onToolChange, eraserMode, onEraserEdit, onImage, dock = STATIC_DOCK, onDocked, readOnly = false, split, ref }: {
  pens: readonly Pen[]
  selected: number
  onSelect: (i: number) => void
  onEdit: (i: number) => void
  /** [+]: the owner copies the selected slot to the end. */
  onAdd: () => void
  /** A slot dragged or moved with Alt+arrows from one place to another. */
  onMove: (from: number, to: number) => void
  /** The lasso and the text tool are toggles: pressed = that tool, else the pen. The lasso works read-only too (selecting changes nothing); the text tool does not. */
  tool: 'pen' | 'eraser' | 'lasso' | 'text' | 'shape' | 'fill' | 'pick' | 'laser' | 'sticky'
  onToolChange: (t: 'pen' | 'eraser' | 'lasso' | 'text' | 'shape' | 'fill' | 'pick' | 'laser' | 'sticky') => void
  /** Clicking the selected shape tool calls onShapeEdit (its kind popover), like the eraser. */
  onShapeEdit: () => void
  /** Clicking the selected paint bucket calls onFillEdit (tolerance and gap popover). */
  onFillEdit: () => void
  /** Clicking the selected laser calls onLaserEdit (mode and color popover). The laser works read-only too. */
  onLaserEdit: () => void
  /** The eraser works per stroke or partly: shown in its name and icon. Clicking the selected eraser calls onEraserEdit (its popover). */
  eraserMode: EraserMode
  onEraserEdit: () => void
  /** [이미지]: opens the file picker (Story 4.13). Without it (no image host) the button is off. */
  onImage?: () => void
  /** Where the toolbar sits and how the handle drags it (the owner holds it for the snap outlines). */
  dock?: ToolbarDock
  /** The position menu docked the toolbar at a side. */
  onDocked?: (d: Dock) => void
  /** Another tab is editing: slots and history are shown but off. */
  readOnly?: boolean
  /** The split toolbar (spec/toolbar-split.md): its color cells and where its ops go. [+] then adds a pen of a picked kind, not a copy. */
  split?: { colors: SplitColors; onOp: (op: SplitOp) => void }
  ref?: Ref<HTMLDivElement>
}) {
  const { t } = useI18n()
  // Roving tab index: one toolbar item is a tab stop, the arrows move between items.
  const [stop, setStop] = useState('')
  const off = useSyncExternalStore(subscribeToolsOff, getToolsOff, getToolsOff)
  const has = (id: string) => !off.includes(id)
  const received = receivedBrushes(useLibraryRecords())
  // Indexes of the whole list: hidden slots keep their place (spec/tool-visibility.md).
  const visible = toolSlots(pens.map((p) => p.tool), off, selected).visible
  const toolIds = TOOL_IDS.filter(has)
  // Tool area "open on tap": one button instead of the tools (spec/toolbar-split.md).
  const popup = sharedToolbarOptions().read().toolArea[split ? 'split' : 'slots'] === 'popup' && toolIds.length > 0
  const splitPen = split ? (pens[selected] as SplitPen | undefined) : undefined
  const cellKeys = splitPen && split ? [...split.colors[paletteFamily(splitPen.tool)].map((_, i) => `color-${i}`), 'addColor', 'width-0', 'width-1', 'width-2', 'opacity'] : []
  const keys = ['handle', ...visible.map((i) => `slot-${i}`), 'add', ...cellKeys, ...(popup ? ['tools'] : toolIds)]
  const [adding, setAdding] = useState<HTMLElement | null>(null)
  const full = !!split && pens.length >= PENS_MAX
  const tabKey = keys.includes(stop) ? stop : `slot-${selected}`
  const rv = (key: string) => ({ 'data-roving': key, tabIndex: key === tabKey ? 0 : -1 })
  const slotsEl = useRef<HTMLDivElement>(null)
  const vertical = dock.vertical
  const [menu, setMenu] = useState(false)
  const [toolsOpen, setToolsOpen] = useState(false)
  const toolsButton = useRef<HTMLButtonElement>(null)
  const closeTools = () => {
    setToolsOpen(false)
    toolsButton.current?.focus()
  }
  const handle = useRef<HTMLButtonElement>(null)
  const current = DOCK_ORDER.includes(dock.pos.dock as Dock) ? (dock.pos.dock as Dock) : null
  const closeMenu = () => {
    setMenu(false)
    handle.current?.focus()
  }
  // Starting a drag closes the menu.
  useEffect(() => {
    if (dock.dragging) setMenu(false)
  }, [dock.dragging])
  const refocus = useRef<number | null>(null)
  const drag = useRef<{ id: number; from: number; x: number; y: number; on: boolean } | null>(null)
  const justDragged = useRef(false)
  const [dx, setDx] = useState<{ from: number; dx: number } | null>(null)
  const slotEl = (i: number) => slotsEl.current?.querySelector<HTMLElement>(`[data-slot="${i}"]`)
  useEffect(() => {
    if (refocus.current !== null) slotEl(refocus.current)?.focus()
    refocus.current = null
  })
  // The selected slot (a new one, a key) is kept in view of the scrolling slot area.
  useEffect(() => {
    slotEl(selected)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [selected, pens.length])
  // The wheel scrolls the slot area sideways, only when it overflows.
  useEffect(() => {
    const el = slotsEl.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (vertical) {
        // Vertical: the wheel scrolls the slot area as it is, only when it overflows.
        if (el.scrollHeight <= el.clientHeight) return
        e.preventDefault()
        el.scrollTop += e.deltaY
        return
      }
      if (e.deltaX !== 0 || e.deltaY === 0 || el.scrollWidth <= el.clientWidth) return
      e.preventDefault()
      el.scrollLeft += e.deltaY
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [vertical])
  const onToolbarKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const item = (e.target as HTMLElement).closest<HTMLElement>('[data-roving]')
    if (!item || e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.shiftKey) return
    const [back, fwd] = vertical ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight']
    const dir = e.key === back ? -1 : e.key === fwd ? 1 : 0
    const slot = item.dataset.slot
    if (e.altKey) {
      if (!dir || slot === undefined) return
      e.preventDefault()
      const from = Number(slot)
      const to = visible[visible.indexOf(from) + dir]
      if (readOnly || to === undefined) return
      refocus.current = to
      onMove(from, to)
      return
    }
    if (!dir && e.key !== 'Home' && e.key !== 'End') return
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-roving]')]
    const at = items.indexOf(item)
    const to = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : Math.max(0, Math.min(items.length - 1, at + dir))
    e.preventDefault()
    items[to]?.focus()
  }
  const endDrag = (e: PointerEvent<HTMLButtonElement>, drop: boolean) => {
    const d = drag.current
    drag.current = null
    setDx(null)
    if (!d?.on) return
    justDragged.current = true
    setTimeout(() => (justDragged.current = false), 0)
    const bar = e.currentTarget.closest('.pen-toolbar')?.getBoundingClientRect()
    if (!drop || !bar || e.clientX < bar.left || e.clientX > bar.right || e.clientY < bar.top || e.clientY > bar.bottom) return
    // The slot place nearest to where it was dropped.
    let to = d.from
    let best = Infinity
    pens.forEach((_, i) => {
      const r = slotEl(i)?.getBoundingClientRect()
      // The dragged slot is measured where it sits without its translateX.
      const shift = i === d.from ? (vertical ? e.clientY - d.y : e.clientX - d.x) : 0
      const gap = r ? Math.abs((vertical ? e.clientY : e.clientX) - (vertical ? (r.top + r.bottom) / 2 : (r.left + r.right) / 2) + shift) : Infinity
      if (gap < best) [best, to] = [gap, i]
    })
    if (to !== d.from) {
      refocus.current = to
      onMove(d.from, to)
    }
  }
  // blockedRO: off while another tab edits (the lasso and the laser still work). `run` is the press; pressing the selected tool opens its settings or goes back to the pen.
  const tools: Record<ToolId, { label: string; tip: string; icon: ReactNode; blockedRO?: boolean; off?: boolean; pressed?: boolean; run: () => void }> = {
    eraser: {
      label: fmt(t('editor.eraserLabel'), { mode: t(eraserMode === 'partial' ? 'editor.eraserPartial' : 'editor.eraserStroke') }),
      tip: t('editor.eraserTip'),
      icon: <ToolIconShapes id={eraserMode === 'partial' ? 'eraser-partial' : 'eraser'} />,
      blockedRO: true,
      pressed: tool === 'eraser',
      run: () => (tool === 'eraser' ? onEraserEdit() : onToolChange('eraser')),
    },
    lasso: { label: t('editor.lasso'), tip: t('editor.lassoTip'), icon: <ToolGlyph id="lasso" />, pressed: tool === 'lasso', run: () => onToolChange(tool === 'lasso' ? 'pen' : 'lasso') },
    text: { label: t('editor.text'), tip: t('editor.textTip'), icon: <ToolGlyph id="text" />, blockedRO: true, pressed: tool === 'text', run: () => onToolChange(tool === 'text' ? 'pen' : 'text') },
    shape: { label: t('editor.shape'), tip: t('editor.shapeTip'), icon: <ToolIconShapes id="shapes" face="var(--shapes-face)" />, blockedRO: true, pressed: tool === 'shape', run: () => (tool === 'shape' ? onShapeEdit() : onToolChange('shape')) },
    fill: { label: t('editor.fill'), tip: t('editor.fillTip'), icon: <ToolGlyph id="fill" />, blockedRO: true, pressed: tool === 'fill', run: () => (tool === 'fill' ? onFillEdit() : onToolChange('fill')) },
    pick: { label: t('editor.eyedropper'), tip: t('editor.eyedropperTip'), icon: <ToolGlyph id="pick" />, blockedRO: true, pressed: tool === 'pick', run: () => onToolChange(tool === 'pick' ? 'pen' : 'pick') },
    laser: { label: t('editor.laser'), tip: t('editor.laserTip'), icon: <ToolGlyph id="laser" />, pressed: tool === 'laser', run: () => (tool === 'laser' ? onLaserEdit() : onToolChange('laser')) },
    sticky: { label: t('editor.sticky'), tip: t('editor.sticky'), icon: <ToolGlyph id="sticky" />, blockedRO: true, pressed: tool === 'sticky', run: () => onToolChange('sticky') },
    image: { label: t('editor.image'), tip: t('editor.imageTip'), icon: <ToolGlyph id="image" />, blockedRO: true, off: !onImage, run: () => onImage?.() },
  }
  const activeTool = toolIds.find((id) => tools[id].pressed)
  const toolButton = (id: ToolId, roving?: ReturnType<typeof rv>) => {
    const d = tools[id]
    const blocked = readOnly && d.blockedRO
    return (
      <button
        key={id}
        type="button"
        aria-pressed={d.pressed}
        aria-label={d.label}
        title={blocked ? t('editor.readOnlyTip') : d.tip}
        aria-disabled={blocked || d.off || undefined}
        className="toolbar-action"
        data-tool={id}
        {...roving}
        onClick={() => {
          if (blocked) return
          // In the bubble: close it first, so the tool's own popover takes the focus after.
          if (!roving) closeTools()
          d.run()
        }}
      >
        <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
          {d.icon}
        </svg>
      </button>
    )
  }
  return (
    <>
      <div
        ref={ref}
        role="toolbar"
        data-tour="tools"
        aria-label={t('editor.toolbar')}
        aria-orientation={vertical ? 'vertical' : 'horizontal'}
        className={'pen-toolbar' + (vertical ? ' is-vertical' : '') + (vertical && (dock.pos.dock === 'right' || (dock.pos.dock === 'float' && dock.pos.x > 0.5)) ? ' from-right' : '') + (dock.floating ? ' is-floating' : '') + (dock.dragging ? ' is-dragging' : '') + (split ? ' is-split' : '')}
        style={dock.style}
        onKeyDown={onToolbarKey}
        onFocus={(e: FocusEvent<HTMLDivElement>) => {
          const k = (e.target as HTMLElement).closest<HTMLElement>('[data-roving]')?.dataset.roving
          if (k) setStop(k)
        }}
      >
        <button
          ref={handle}
          type="button"
          className="toolbar-grip"
          aria-label={t('editor.toolbarMove')}
          title={t('editor.toolbarMove')}
          aria-haspopup="dialog"
          aria-expanded={menu}
          {...rv('handle')}
          {...dock.handleProps}
          onClick={() => {
            if (dock.clickWasDrag()) return // the click that ends a drag
            setMenu((o) => !o)
          }}
        >
          <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
            {/* Horizontal ⋯ when the bar is vertical (a 90 degree turn), see spec/toolbar-orientation.md */}
            {[3.5, 8, 12.5].map((p) => (
              <circle key={p} cx={vertical ? p : 8} cy={vertical ? 8 : p} r="1.25" fill="currentColor" />
            ))}
          </svg>
        </button>
        <div ref={slotsEl} role="radiogroup" className="pen-slots" style={{ '--visible-tools': sharedVisibleTools().read() } as CSSProperties}>
          {pens.map((pen, i) => {
            const n = visible.indexOf(i) + 1
            if (!n) return null
            const mine = slotBrush(received, pen)
            const label = (mine ? `${mine.name}, ` : '') + fmt(t(pen.tool === 'highlighter' ? 'editor.highlighterSlot' : pen.tool === 'pen' ? 'editor.penSlot' : 'editor.kindSlot'), { kind: t(`editor.tool.${pen.tool}`), color: t(colorNameKey(pen.color)), width: pen.width.toFixed(1), n }) + (pen.lineMode ? `, ${t('editor.lineDrawOn')}` : '')
            // No slot shows as selected while the shape tool is (it is its own pen).
            const on = i === selected && tool !== 'shape' && tool !== 'fill' && tool !== 'pick' && tool !== 'laser' && tool !== 'sticky'
            return (
              <button
                key={i}
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={label}
                aria-disabled={readOnly || undefined}
                title={readOnly ? t('editor.readOnlyTip') : label}
                data-slot={i}
                className={(on ? 'pen-slot pen-slot-selected' : 'pen-slot') + (dx?.from === i ? ' pen-slot-dragging' : '')}
                style={dx?.from === i ? { transform: vertical ? `translateY(${dx.dx}px)` : `translateX(${dx.dx}px)` } : undefined}
                {...rv(`slot-${i}`)}
                onFocus={(e) => e.currentTarget.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })}
                onPointerDown={(e) => {
                  if (!readOnly && e.button === 0) drag.current = { id: e.pointerId, from: i, x: e.clientX, y: e.clientY, on: false }
                }}
                onPointerMove={(e) => {
                  const d = drag.current
                  if (!d || d.id !== e.pointerId) return
                  if (!d.on) {
                    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) <= DRAG_PX) return
                    d.on = true
                    e.currentTarget.setPointerCapture?.(e.pointerId)
                  }
                  setDx({ from: d.from, dx: vertical ? e.clientY - d.y : e.clientX - d.x })
                }}
                onPointerUp={(e) => endDrag(e, true)}
                onPointerCancel={(e) => endDrag(e, false)}
                onClick={() => {
                  if (justDragged.current) return // the click that ends a drag
                  if (readOnly) return
                  if (on) onEdit(i)
                  else onSelect(i)
                }}
              >
                {(() => {
                  const ic = penIcon(pen.tool, pen.color, pen.width, pen.brush?.texture as string | undefined)
                  return (
                    <svg className={pen.lineMode ? 'pen-nib pen-nib-ruler' : 'pen-nib'} viewBox={pen.lineMode ? '0 0 32 36' : '0 0 24 36'} aria-hidden="true">
                      <ToolIconShapes id={ic.silhouette} body={ic.bodyColor} grain={ic.grain} {...(mine?.icon && { icon: mine.icon })} />
                      {/* Line drawing: the ruler is part of the nib's own drawing (glued to its right edge, same line width, no top line), so it turns with it. */}
                      {pen.lineMode && <ToolIconShapes id="ruler" />}
                    </svg>
                  )
                })()}
                {!split && <span className="pen-width" aria-hidden="true">{pen.width.toFixed(1)}</span>}
                {on && (
                  <svg className="pen-caret" viewBox="0 0 8 4" aria-hidden="true">
                    <path d="M0 0H8L4 4Z" fill="currentColor" />
                  </svg>
                )}
                {on && <span className="pen-underline" aria-hidden="true" />}
              </button>
            )
          })}
        </div>
        <button
          type="button"
          aria-label={t(split ? 'editor.addPen' : 'editor.addSlot')}
          title={readOnly ? t('editor.readOnlyTip') : t(split ? 'editor.addPen' : 'editor.addSlotTip')}
          aria-haspopup={split ? 'dialog' : undefined}
          aria-disabled={readOnly || full || undefined}
          className="pen-add"
          {...rv('add')}
          onClick={(e) => !readOnly && !full && (split ? setAdding(e.currentTarget) : onAdd())}
        >
          <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z" fill="currentColor" />
          </svg>
        </button>
        {split && splitPen && (
          <SplitControls pen={splitPen} colors={split.colors} penTool={tool === 'pen'} readOnly={readOnly} rv={rv} onOp={split.onOp} onPick={() => tool !== 'pen' && onToolChange('pen')} />
        )}
        <span className="toolbar-divider" aria-hidden="true" />
        {!popup && toolIds.map((id) => toolButton(id, rv(id)))}
        {popup && (
          <button
            ref={toolsButton}
            data-tour="tool-button"
            type="button"
            aria-label={t('editor.tools')}
            // The selected tool: the tooltip and the screen reader's description.
            title={activeTool ? tools[activeTool].label : t('editor.tools')}
            aria-haspopup="dialog"
            aria-expanded={toolsOpen}
            className={activeTool ? 'toolbar-action toolbar-tools is-active' : 'toolbar-action toolbar-tools'}
            // The tool's popover (eraser, shape, ...) finds this button by the tool's name.
            data-tool={activeTool}
            {...rv('tools')}
            onClick={() => setToolsOpen(true)}
          >
            <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
              {activeTool ? tools[activeTool].icon : <path d="M3 18h18v-2H3v2zm0-5h18v-2H3v2zm0-7v2h18V6H3z" fill="currentColor" />}
            </svg>
          </button>
        )}
      </div>
      {menu && (
        <DockPopover
          current={current}
          anchor={handle.current}
          onClose={closeMenu}
          onPick={(d) => {
            dock.dockTo(d)
            onDocked?.(d)
            closeMenu()
          }}
        />
      )}
      {split && adding && !readOnly && (
        <AddPenPopover
          anchor={adding}
          onClose={() => (setAdding(null), adding.focus())}
          onAdd={(k) => {
            setAdding(null)
            refocus.current = pens.length // the new pen's slot
            split.onOp({ type: 'addPen', tool: k })
            onToolChange('pen')
          }}
        />
      )}
      {/* A sibling of the bar: a floating bar's transform would move the fixed bubble. */}
      {popup && toolsOpen && (
        <ToolsPopover anchor={toolsButton.current} vertical={vertical} onClose={closeTools}>
          {toolIds.map((id) => toolButton(id))}
        </ToolsPopover>
      )}
    </>
  )
}
