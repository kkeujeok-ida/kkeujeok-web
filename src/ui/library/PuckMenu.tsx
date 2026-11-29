import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MutableRefObject, useSyncExternalStore } from 'react'
import { fmt, useI18n } from '../../i18n'
import type { Key } from '../../i18n'
import { penIcon } from '../../model/penGlyph'
import { ToolIconShapes } from './ToolIconShapes'
import { receivedBrushes, slotBrush, useLibraryRecords } from './received'
import type { Pen } from '../../model/pen'
import { ITEM_SIZE, PUCK_ITEMS, itemPos, puckArc, puckHit, puckValue, sizeText, stepValue, type PuckItemId } from '../../model/puck'
import { getPuckDwell } from '../../storage/puckDwell'
import { getToolsOff, subscribeToolsOff } from '../../storage/toolsOff'
import { ICON, REDO_D, UNDO_D } from './puckIcons'

export type PuckKind = 'size' | 'opacity'
/** size: pt; opacity: percent 0..100. */
export type PuckValueInfo = { value: number; lo: number; hi: number; step: number }
export type PuckApi = {
  /** The item of the current tool (`checked`), or null (text). */
  current: PuckItemId | null
  enabled: (id: PuckItemId) => boolean
  /** Runs an item; true when a popover took over (the focus is not given back to the puck). */
  apply: (id: PuckItemId) => boolean
  get: (kind: PuckKind) => PuckValueInfo | null
  set: (kind: PuckKind, value: number) => void
}
export type PuckMenuHandle = { release: (x: number, y: number) => void; cancel: () => void }
type Edit = { kind: PuckKind; v0: number; y0: number; v: number }

const DWELL_SLOP = 10 // hand tremor radius of the dwell (spec Edit state 1)
const isValueItem = (id: string): id is PuckKind => id === 'size' || id === 'opacity'
// The items that can be turned off, by their tool id (spec/tool-visibility.md); `brush` and the rest always stay.
const TOOL_OF: Partial<Record<PuckItemId, string>> = { eraser: 'eraser', fill: 'fill', eyedropper: 'pick', shape: 'shape', lasso: 'lasso' }
const UNDO_REDO: Partial<Record<PuckItemId, string>> = { undo: UNDO_D, redo: REDO_D }

/**
 * The radial menu of the drawing puck (Story 38.5, spec/toolbar-draw.md). `via` 'drag': the puck owns the pointer and feeds
 * `pointer`; the puck calls `handle.release` on lift. 'tap' / 'key': items are buttons; a value item opens a stepper (tap)
 * or becomes a spinbutton (key).
 */
export function PuckMenu({ via, c, win, leftHanded, pen, pointer, api, handle, onClose, onAnnounce }: {
  via: 'drag' | 'tap' | 'key'
  c: { x: number; y: number }
  win: { w: number; h: number }
  leftHanded: boolean
  pen: Pen
  pointer: { x: number; y: number } | null
  api: PuckApi
  handle: MutableRefObject<PuckMenuHandle | null>
  onClose: (focusPuck: boolean) => void
  onAnnounce: (text: string) => void
}) {
  const { t } = useI18n()
  const off = useSyncExternalStore(subscribeToolsOff, getToolsOff, getToolsOff)
  const ids = useMemo(() => PUCK_ITEMS.filter((id) => !off.includes(TOOL_OF[id] ?? '')), [off])
  const layout = useMemo(() => puckArc({ width: win.w, height: win.h, cx: c.x, cy: c.y, count: ids.length, leftHanded }), [win.w, win.h, c.x, c.y, ids.length, leftHanded])
  const placed = useMemo(() => {
    // noRoom (a viewport under 360): one full ring, clipped
    const rings = layout.rings ?? [{ radius: 136, angles: ids.map((_, i) => (i * 360) / ids.length) }]
    let k = 0
    const out = ids.map((id) => {
      let ring = 0, j = k
      while (ring < rings.length - 1 && j >= rings[ring]!.angles.length) j -= rings[ring++]!.angles.length
      k++
      const { radius, angles } = rings[ring]!
      return { id, ring: ring + 1, angle: angles[j]!, ...itemPos(c, radius, angles[j]!) }
    })
    return out
  }, [layout, ids, c.x, c.y])
  const name = (id: PuckItemId) => t(`puck.item.${id}` as Key)
  const hitAt = (x: number, y: number): PuckItemId | null =>
    puckHit({ items: placed.filter((p) => api.enabled(p.id)).map((p) => ({ id: p.id, ring: p.ring, angle: p.angle })), dx: x - c.x, dy: y - c.y }).id as PuckItemId | null
  const hl = pointer ? hitAt(pointer.x, pointer.y) : null

  const [edit, setEdit] = useState<Edit | null>(null)
  const editRef = useRef<Edit | null>(null)
  editRef.current = edit
  const [focusId, setFocusId] = useState<PuckItemId>(api.current && ids.includes(api.current) ? api.current : 'size')
  const items = useRef(new Map<PuckItemId, HTMLButtonElement>())
  const ptr = useRef(pointer)
  ptr.current = pointer
  const apiRef = useRef(api)
  apiRef.current = api
  const lastSay = useRef(0)

  const valueText = (kind: PuckKind, v: number) => (kind === 'size' ? sizeText(v) : `${Math.max(5, Math.round(v))}%`)
  const say = (text: string, force = false) => {
    if (!force && Date.now() - lastSay.current < 400) return // not on every pointer move
    lastSay.current = Date.now()
    onAnnounce(text)
  }
  useEffect(() => {
    onAnnounce(t('puck.opened'))
    return () => onAnnounce(t('puck.closed'))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- once per open
  useEffect(() => {
    if (via === 'key') items.current.get(focusId)?.focus()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- initial focus only

  const enter = (kind: PuckKind, y0: number) => {
    const info = apiRef.current.get(kind)
    if (!info) return
    setEdit({ kind, v0: info.value, y0, v: info.value })
    try {
      navigator.vibrate?.(10)
    } catch {
      // no haptics here
    }
    say(fmt(t('puck.editing'), { name: name(kind), value: valueText(kind, info.value) }), true)
  }
  const setValue = (kind: PuckKind, v: number) => {
    apiRef.current.set(kind, v)
    setEdit((e) => (e ? { ...e, v } : e))
    say(`${name(kind)} ${valueText(kind, v)}`)
  }
  const restore = () => {
    const e = editRef.current
    if (e) apiRef.current.set(e.kind, e.v0)
  }
  const cancel = () => {
    restore()
    onClose(true)
  }
  const press = (id: PuckItemId) => {
    if (!api.enabled(id)) return
    if (isValueItem(id)) return enter(id, 0)
    onClose(!api.apply(id))
  }

  // Dragging: the dwell timer on a value item, then the edit state follows the pointer.
  const dwell = useRef<{ id: PuckKind; ax: number; ay: number; timer: number } | null>(null)
  useEffect(() => {
    if (via !== 'drag' || edit) return
    const d = dwell.current
    const start = (id: PuckKind, p: { x: number; y: number }) => {
      dwell.current = { id, ax: p.x, ay: p.y, timer: window.setTimeout(() => (dwell.current = null, enter(id, ptr.current?.y ?? p.y)), getPuckDwell() * 1000) }
    }
    if (!hl || !isValueItem(hl) || !pointer) {
      if (d) window.clearTimeout(d.timer)
      dwell.current = null
    } else if (!d || d.id !== hl) {
      if (d) window.clearTimeout(d.timer)
      start(hl, pointer)
    } else if (Math.hypot(pointer.x - d.ax, pointer.y - d.ay) > DWELL_SLOP) {
      window.clearTimeout(d.timer)
      start(hl, pointer)
    }
  }, [pointer, hl, edit, via]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => window.clearTimeout(dwell.current?.timer), [])
  useEffect(() => {
    if (via !== 'drag' || !edit || !pointer) return
    const info = api.get(edit.kind)
    if (!info) return
    const { value } = puckValue({ kind: edit.kind, start: edit.v0, dy: pointer.y - edit.y0, lo: info.lo, hi: info.hi, step: info.step })
    if (value !== edit.v) setValue(edit.kind, value)
  }, [pointer]) // eslint-disable-line react-hooks/exhaustive-deps

  handle.current = {
    cancel,
    release: (x, y) => {
      window.clearTimeout(dwell.current?.timer)
      dwell.current = null
      if (editRef.current) return onClose(false) // confirm: the value stays
      const id = hitAt(x, y)
      if (id && !isValueItem(id)) onClose(!api.apply(id))
      else onClose(false)
    },
  }

  // Esc (capture, before the popover shell sees it); a resize or the page going away cancels an edit.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        if (via === 'key' && editRef.current) {
          restore()
          setEdit(null) // back to the menu; a second Esc closes
        } else cancel()
      } else if (e.key === 'Tab') onClose(false)
    }
    const hide = () => document.hidden && cancel()
    window.addEventListener('keydown', onKey, true)
    document.addEventListener('visibilitychange', hide)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      document.removeEventListener('visibilitychange', hide)
    }
  }, [via]) // eslint-disable-line react-hooks/exhaustive-deps
  const first = useRef(true)
  useEffect(() => {
    if (first.current) return void (first.current = false)
    if (editRef.current) cancel() // spec Position: a menu in an edit state is cancelled on a resize
  }, [win.w, win.h]) // eslint-disable-line react-hooks/exhaustive-deps

  const stepBy = (kind: PuckKind, dir: 1 | -1, n = 1) => {
    const info = api.get(kind)
    const e = editRef.current
    if (!info || !e) return
    let v = e.v
    for (let i = 0; i < n; i++) v = stepValue(kind, v, dir, info.lo, info.hi, info.step)
    setValue(kind, v)
  }
  const onItemKey = (e: KeyboardEvent<HTMLButtonElement>, id: PuckItemId) => {
    const k = e.key
    if (edit && edit.kind === id && via === 'key') {
      const info = api.get(id as PuckKind)
      const dir = k === 'ArrowUp' || k === 'ArrowRight' ? 1 : k === 'ArrowDown' || k === 'ArrowLeft' ? -1 : 0
      if (dir) stepBy(id as PuckKind, dir as 1 | -1)
      else if (k === 'PageUp' || k === 'PageDown') stepBy(id as PuckKind, k === 'PageUp' ? 1 : -1, 4)
      else if ((k === 'Home' || k === 'End') && info) setValue(id as PuckKind, k === 'Home' ? info.lo : info.hi)
      else if (k === 'Enter') onClose(true)
      else return
      e.preventDefault()
      return
    }
    const at = ids.indexOf(id)
    const to = k === 'ArrowRight' || k === 'ArrowDown' ? at + 1 : k === 'ArrowLeft' || k === 'ArrowUp' ? at - 1 : k === 'Home' ? 0 : k === 'End' ? ids.length - 1 : null
    if (to !== null) {
      e.preventDefault()
      const next = ids[(to + ids.length) % ids.length]!
      setFocusId(next)
      items.current.get(next)?.focus()
    } else if (k === 'Enter' || k === ' ') {
      e.preventDefault()
      press(id)
    }
  }

  const own = slotBrush(receivedBrushes(useLibraryRecords()), pen)?.icon
  const label = hl ?? (via === 'key' ? focusId : null)
  const shown = edit ? valueText(edit.kind, edit.v) : ''
  const stepper = edit && via === 'tap'
  const glyph = (id: PuckItemId) => {
    const g = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.75, strokeLinejoin: 'round', strokeLinecap: 'round' } as const
    if (id === 'brush') {
      const ic = penIcon(pen.tool, pen.color, pen.width, pen.brush?.texture as string | undefined)
      return <svg viewBox="0 0 24 36" aria-hidden="true"><ToolIconShapes id={ic.silhouette} grain={ic.grain} {...(own && { icon: own })} /></svg>
    }
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        {id === 'eraser' ? <ToolIconShapes id="eraser" />
          : id === 'fill' || id === 'lasso' ? <path d={ICON[id]} fill="currentColor" />
          : id === 'eyedropper' ? <path d={ICON.pick} fill="currentColor" />
          : id === 'shape' ? <ToolIconShapes id="shapes" />
          : id === 'color' ? <circle cx="12" cy="12" r="8" fill={pen.color} stroke="currentColor" strokeWidth="1.5" />
          : id === 'size' ? <g {...g}><circle cx="8" cy="12" r="3" /><circle cx="16" cy="12" r="6" /></g>
          : id === 'opacity' ? <g {...g}><circle cx="12" cy="12" r="8" /><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" /></g>
          : <path d={UNDO_REDO[id]!} fill="currentColor" />}
      </svg>
    )
  }
  const sx = Math.min(Math.max(c.x - 90, 8), win.w - 188)
  const sy = c.y > win.h / 2 ? c.y - 130 : c.y + 50

  return (
    <div className="puck-menu" data-via={via}>
      <div
        className="puck-scrim"
        onPointerDown={(e) => {
          e.stopPropagation()
          e.preventDefault()
          if (via !== 'drag') cancel() // an outside tap only closes; a second pointer while dragging is ignored
        }}
      />
      <div className="puck-open-ring" style={{ left: c.x - 32, top: c.y - 32 }} aria-hidden="true">
        {edit && <span className="puck-edit-value">{shown}</span>}
      </div>
      {label && !edit && <div className="puck-hl-name" style={{ left: c.x, top: Math.max(8, c.y - 58) }} aria-hidden="true">{name(label)}</div>}
      <div role="menu" aria-label={t('puck.menu')} aria-orientation="horizontal" className="puck-ring" hidden={!!stepper}>
        {placed.map((p) => {
          const on = api.enabled(p.id)
          const editing = edit?.kind === p.id
          const radio = PUCK_ITEMS.indexOf(p.id) < 6
          const info = editing ? api.get(edit!.kind) : null
          const cur = api.current === p.id
          const desc = isValueItem(p.id) && api.get(p.id) ? `${name(p.id)}, ${valueText(p.id, api.get(p.id)!.value)}` : name(p.id)
          return (
            <button
              key={p.id}
              ref={(el) => void (el ? items.current.set(p.id, el) : items.current.delete(p.id))}
              type="button"
              role={editing && via === 'key' ? 'spinbutton' : radio ? 'menuitemradio' : 'menuitem'}
              {...(radio && !editing && { 'aria-checked': cur })}
              {...(editing && via === 'key' && info && { 'aria-valuemin': info.lo, 'aria-valuemax': info.hi, 'aria-valuenow': edit!.v, 'aria-valuetext': valueText(edit!.kind, edit!.v) })}
              {...((p.id === 'color' || p.id === 'shape') && { 'aria-haspopup': 'dialog' })}
              {...(!on && { 'aria-disabled': true })}
              aria-label={cur ? fmt(t('puck.selected'), { name: name(p.id) }) : !on ? fmt(t('puck.unavailable'), { name: name(p.id) }) : desc}
              tabIndex={focusId === p.id ? 0 : -1}
              data-id={p.id}
              className={`puck-item${on ? '' : ' is-disabled'}${hl === p.id ? ' is-hl' : ''}${editing ? ' is-edit' : ''}${cur ? ' is-current' : ''}`}
              style={{ left: p.x - ITEM_SIZE / 2, top: p.y - ITEM_SIZE / 2 }}
              onFocus={() => setFocusId(p.id)}
              onKeyDown={(e) => onItemKey(e, p.id)}
              onClick={(e) => e.detail !== 0 && via !== 'drag' && press(p.id)}
            >
              {glyph(p.id)}
            </button>
          )
        })}
      </div>
      {stepper && (
        <div className="puck-stepper" role="group" aria-label={name(edit.kind)} style={{ left: sx, top: sy }}>
          <button type="button" className="puck-step" aria-label={t('puck.less')} onClick={() => stepBy(edit.kind, -1)}>−</button>
          <output aria-live="polite">{shown}</output>
          <button type="button" className="puck-step" aria-label={t('puck.more')} onClick={() => stepBy(edit.kind, 1)}>+</button>
          <button type="button" className="puck-done" onClick={() => onClose(true)}>{t('puck.done')}</button>
        </div>
      )}
    </div>
  )
}
