import { penIcon } from '../../model/penGlyph'
import { ToolGlyph, ToolIconShapes } from './ToolIconShapes'
import { useEffect, useRef, useState, type CSSProperties, type FocusEvent, type KeyboardEvent, type PointerEvent, type Ref, useSyncExternalStore } from 'react'
import { colorNameKey, type Pen } from '../../model/pen'
import { fmt, useI18n } from '../../i18n'
import { DockPopover } from './DockPopover'
import { receivedBrushes, slotBrush, useLibraryRecords } from './received'
import type { EraserMode } from '../../storage/eraserSettings'
import { sharedVisibleTools } from '../../storage/toolbarVisibleTools'
import { toolSlots } from '../../model/toolVisibility'
import { getToolsOff, subscribeToolsOff } from '../../storage/toolsOff'
import type { Dock } from '../../storage/toolbarPosition'
import type { ToolbarDock } from './useToolbarDock'

/** Without an owner the toolbar stays on top and the handle's menu does nothing. */
const STATIC_DOCK = { pos: { dock: 'top', x: 0.5, y: 0, vertical: false }, vertical: false, style: undefined, dragging: false, floating: false, outlines: [], handleProps: {}, menuSide: 'below', clickWasDrag: () => false, dockTo: () => {} } as unknown as ToolbarDock
const DOCK_ORDER: Dock[] = ['top', 'left', 'right', 'bottom']

/** A press that moves farther than this many px starts dragging the slot. */
const DRAG_PX = 6

/**
 * The floating toolbar: grip (inert, hidden from the a11y tree) | pen slots |
 * divider | tools (undo/redo live in the editor corner). Slots are one radiogroup; activating the selected one
 * opens the pen popover (onEdit). The slot buttons carry data-slot for the owner.
 */
export function PenToolbar({ onShapeEdit, onFillEdit, onLaserEdit, pens, selected, onSelect, onEdit, onAdd, onMove, tool, onToolChange, eraserMode, onEraserEdit, onImage, dock = STATIC_DOCK, onDocked, readOnly = false, ref }: {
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
  const keys = ['handle', ...visible.map((i) => `slot-${i}`), 'add', ...['eraser', 'lasso', 'text', 'shape', 'fill', 'pick', 'laser', 'sticky', 'image'].filter(has)]
  const tabKey = keys.includes(stop) ? stop : `slot-${selected}`
  const rv = (key: string) => ({ 'data-roving': key, tabIndex: key === tabKey ? 0 : -1 })
  const slotsEl = useRef<HTMLDivElement>(null)
  const vertical = dock.vertical
  const [menu, setMenu] = useState(false)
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
  return (
    <div
      ref={ref}
      role="toolbar"
      aria-label={t('editor.toolbar')}
      aria-orientation={vertical ? 'vertical' : 'horizontal'}
      className={'pen-toolbar' + (vertical ? ' is-vertical' : '') + (vertical && (dock.pos.dock === 'right' || (dock.pos.dock === 'float' && dock.pos.x > 0.5)) ? ' from-right' : '') + (dock.floating ? ' is-floating' : '') + (dock.dragging ? ' is-dragging' : '')}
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
              <span className="pen-width" aria-hidden="true">{pen.width.toFixed(1)}</span>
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
        aria-label={t('editor.addSlot')}
        title={readOnly ? t('editor.readOnlyTip') : t('editor.addSlotTip')}
        aria-disabled={readOnly || undefined}
        className="pen-add"
        {...rv('add')}
        onClick={() => !readOnly && onAdd()}
      >
        <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z" fill="currentColor" />
        </svg>
      </button>
      <span className="toolbar-divider" aria-hidden="true" />
      {has('eraser') && (
        <button
          type="button"
          aria-pressed={tool === 'eraser'}
          aria-label={fmt(t('editor.eraserLabel'), { mode: t(eraserMode === 'partial' ? 'editor.eraserPartial' : 'editor.eraserStroke') })}
          title={readOnly ? t('editor.readOnlyTip') : t('editor.eraserTip')}
          aria-disabled={readOnly || undefined}
          className="toolbar-action"
          data-tool="eraser"
          {...rv('eraser')}
          onClick={() => !readOnly && (tool === 'eraser' ? onEraserEdit() : onToolChange('eraser'))}
        >
          <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
            <ToolIconShapes id={eraserMode === 'partial' ? 'eraser-partial' : 'eraser'} />
          </svg>
        </button>
      )}
      {has('lasso') && (
        <button
          type="button"
          aria-pressed={tool === 'lasso'}
          aria-label={t('editor.lasso')}
          title={t('editor.lassoTip')}
          className="toolbar-action"
          data-tool="lasso"
          {...rv('lasso')}
          onClick={() => onToolChange(tool === 'lasso' ? 'pen' : 'lasso')}
        >
          <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
            <ToolGlyph id="lasso" />
          </svg>
        </button>
      )}
      {has('text') && (
        <button
          type="button"
          aria-pressed={tool === 'text'}
          aria-label={t('editor.text')}
          title={readOnly ? t('editor.readOnlyTip') : t('editor.textTip')}
          aria-disabled={readOnly || undefined}
          className="toolbar-action"
          data-tool="text"
          {...rv('text')}
          onClick={() => !readOnly && onToolChange(tool === 'text' ? 'pen' : 'text')}
        >
          <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
            <ToolGlyph id="text" />
          </svg>
        </button>
      )}
      {has('shape') && (
        <button
          type="button"
          aria-pressed={tool === 'shape'}
          aria-label={t('editor.shape')}
          title={readOnly ? t('editor.readOnlyTip') : t('editor.shapeTip')}
          aria-disabled={readOnly || undefined}
          className="toolbar-action"
          data-tool="shape"
          {...rv('shape')}
          onClick={() => !readOnly && (tool === 'shape' ? onShapeEdit() : onToolChange('shape'))}
        >
          <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
            <ToolIconShapes id="shapes" face="var(--shapes-face)" />
          </svg>
        </button>
      )}
      {has('fill') && (
        <button
          type="button"
          aria-pressed={tool === 'fill'}
          aria-label={t('editor.fill')}
          title={readOnly ? t('editor.readOnlyTip') : t('editor.fillTip')}
          aria-disabled={readOnly || undefined}
          className="toolbar-action"
          data-tool="fill"
          {...rv('fill')}
          onClick={() => !readOnly && (tool === 'fill' ? onFillEdit() : onToolChange('fill'))}
        >
          <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
            <ToolGlyph id="fill" />
          </svg>
        </button>
      )}
      {has('pick') && (
        <button
          type="button"
          aria-pressed={tool === 'pick'}
          aria-label={t('editor.eyedropper')}
          title={readOnly ? t('editor.readOnlyTip') : t('editor.eyedropperTip')}
          aria-disabled={readOnly || undefined}
          className="toolbar-action"
          data-tool="pick"
          {...rv('pick')}
          onClick={() => !readOnly && onToolChange(tool === 'pick' ? 'pen' : 'pick')}
        >
          <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
            <ToolGlyph id="pick" />
          </svg>
        </button>
      )}
      {has('laser') && (
        <button
          type="button"
          aria-pressed={tool === 'laser'}
          aria-label={t('editor.laser')}
          title={t('editor.laserTip')}
          className="toolbar-action"
          data-tool="laser"
          {...rv('laser')}
          onClick={() => (tool === 'laser' ? onLaserEdit() : onToolChange('laser'))}
        >
          <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
            <ToolGlyph id="laser" />
          </svg>
        </button>
      )}
      {has('sticky') && (
        <button
          type="button"
          aria-pressed={tool === 'sticky'}
          aria-label={t('editor.sticky')}
          title={readOnly ? t('editor.readOnlyTip') : t('editor.sticky')}
          aria-disabled={readOnly || undefined}
          className="toolbar-action"
          data-tool="sticky"
          {...rv('sticky')}
          onClick={() => !readOnly && onToolChange('sticky')}
        >
          <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
            <ToolGlyph id="sticky" />
          </svg>
        </button>
      )}
      {has('image') && (
        <button
          type="button"
          aria-label={t('editor.image')}
          title={readOnly ? t('editor.readOnlyTip') : t('editor.imageTip')}
          aria-disabled={readOnly || !onImage || undefined}
          className="toolbar-action"
          data-tool="image"
          {...rv('image')}
          onClick={() => !readOnly && onImage?.()}
        >
          <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
            <ToolGlyph id="image" />
          </svg>
        </button>
      )}
    </div>
  )
}
