import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent } from 'react'
import { fmt, useI18n } from '../../i18n'
import { sizeText } from '../../model/puck'
import { getLeftHanded, subscribeLeftHanded } from '../../storage/leftHanded'
import { clampPuck, getPuck, puckCenter, setPuck, subscribePuck } from '../../storage/puckPosition'
import { GRAIN_DOTS, penGlyphD, penIcon } from '../../model/penGlyph'
import { colorNameKey, type Pen } from '../../model/pen'
import { SHAPES_GLYPH_PATHS } from './ShapePopover'
import { PuckMenu, type PuckApi, type PuckMenuHandle } from './PuckMenu'
import { ICON } from './puckIcons'
import type { Tool } from './writer'

const HOLD_MS = 600 // press and hold in place, then drag (spec/toolbar-draw.md Move the puck)
const HOLD_SLOP = 8
const PEEK_MS = 250 // the menu opens after this (or after 8 px of travel); a tap shorter than this leaves it open
const KEY_STEP = 32
const TOOL_KEY = { eraser: 'editor.eraser', lasso: 'editor.lasso', text: 'editor.text', shape: 'editor.shape', fill: 'editor.fill', pick: 'editor.eyedropper' } as const

/** Dark or light ink for a `#rrggbb` face (a faint face shows the page behind it: theme ink). */
const inkOn = (hex: string, alpha: number) => {
  const n = parseInt(hex.slice(1), 16)
  const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255
  return alpha < 0.5 || !Number.isFinite(lum) ? 'var(--color-ink-primary)' : lum > 0.6 ? '#22242A' : '#FFFFFF'
}

/**
 * The drawing puck (Stories 38.3, 38.5): current tool icon, colour at its opacity, size text. Press and drag opens the radial
 * menu (`PuckMenu`), a short tap leaves it open, Enter / Space / ArrowDown opens it for the keyboard; press and hold in place,
 * then drag, moves the puck (also Shift+arrows).
 */
export function DrawingPuck({ tool, pen, size, opacity, isDrawing, api, anchorRef }: {
  tool: Tool
  pen: Pen
  /** pt, shown under the icon; absent when the tool has none. */
  size?: number
  /** 0..1 of the current pen (1 for tools without one). */
  opacity: number
  /** A stroke is in progress: a press on the puck is ignored. */
  isDrawing?: () => boolean
  api: PuckApi
  /** The puck's box, the anchor of the popovers the menu hands over to. */
  anchorRef?: (el: HTMLElement | null) => void
}) {
  const { t } = useI18n()
  const leftHanded = useSyncExternalStore(subscribeLeftHanded, getLeftHanded, getLeftHanded)
  const stored = useSyncExternalStore(subscribePuck, getPuck, getPuck)
  const [win, setWin] = useState({ w: window.innerWidth, h: window.innerHeight })
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null) // the centre while moving
  const gesture = useRef<{ id: number; sx: number; sy: number; ox: number; oy: number; moving: boolean; moved: boolean; timer: number; peek: number; opened: boolean } | null>(null)
  const [menu, setMenu] = useState<'drag' | 'tap' | 'key' | null>(null)
  const [ptr, setPtr] = useState<{ x: number; y: number } | null>(null)
  const [say, setSay] = useState('')
  const handle = useRef<PuckMenuHandle | null>(null)
  const self = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const on = () => setWin({ w: window.innerWidth, h: window.innerHeight })
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [])
  useEffect(() => () => (window.clearTimeout(gesture.current?.timer), window.clearTimeout(gesture.current?.peek)), [])

  const c = drag ?? puckCenter(stored, win.w, win.h, leftHanded)
  const save = (p: { x: number; y: number }) => setPuck(p, win.w, win.h)

  const open = (via: 'drag' | 'tap' | 'key', at: { x: number; y: number } | null = null) => {
    setPtr(at)
    setMenu(via)
  }
  const down = (e: PointerEvent<HTMLButtonElement>) => {
    if (gesture.current || menu || isDrawing?.() || (e.pointerType === 'mouse' && e.button !== 0)) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const g = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: e.clientX - c.x, oy: e.clientY - c.y, moving: false, moved: false, timer: 0, peek: 0, opened: false }
    g.peek = window.setTimeout(() => ((g.opened = true), open('drag', { x: g.sx, y: g.sy })), PEEK_MS)
    g.timer = window.setTimeout(() => {
      // held in place: the menu that peeked open closes and the puck lifts
      window.clearTimeout(g.peek)
      g.moving = true
      g.opened = false
      setMenu(null)
      setPtr(null)
      setDrag(c)
    }, HOLD_MS)
    gesture.current = g
  }
  const move = (e: PointerEvent<HTMLButtonElement>) => {
    const g = gesture.current
    if (!g || g.id !== e.pointerId) return
    if (!g.moving) {
      if (Math.hypot(e.clientX - g.sx, e.clientY - g.sy) > HOLD_SLOP) {
        window.clearTimeout(g.timer) // travel before 600 ms: drag to select, not a move
        window.clearTimeout(g.peek)
        g.opened = true
      }
      if (g.opened) open('drag', { x: e.clientX, y: e.clientY })
      return
    }
    g.moved = true
    setDrag(clampPuck({ x: e.clientX - g.ox, y: e.clientY - g.oy }, win.w, win.h))
  }
  const up = (e: PointerEvent<HTMLButtonElement>) => {
    const g = gesture.current
    if (!g || g.id !== e.pointerId) return
    window.clearTimeout(g.timer)
    window.clearTimeout(g.peek)
    gesture.current = null
    if (g.moving) {
      if (g.moved && drag) save(drag) // letting go without moving stores nothing
      setDrag(null)
    } else if (g.opened) {
      if (e.type === 'pointerup') handle.current?.release(e.clientX, e.clientY)
      else handle.current?.cancel()
    } else if (e.type === 'pointerup' && Math.hypot(e.clientX - g.sx, e.clientY - g.sy) <= HOLD_SLOP) open('tap')
  }
  const key = (e: KeyboardEvent<HTMLButtonElement>) => {
    const d = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, number[]>)[e.key]
    if (e.shiftKey && d) {
      e.preventDefault()
      save(clampPuck({ x: c.x + d[0]! * KEY_STEP, y: c.y + d[1]! * KEY_STEP }, win.w, win.h))
    } else if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') {
      e.preventDefault()
      open('key')
    }
  }
  const close = (focus: boolean) => {
    gesture.current = null
    setMenu(null)
    setPtr(null)
    if (focus && menu !== 'drag') self.current?.focus({ preventScroll: true })
  }

  const toolName = tool === 'pen' ? t(`editor.tool.${pen.tool}`) : t(TOOL_KEY[tool])
  const showColor = tool === 'pen' || tool === 'shape' || tool === 'text'
  const color = showColor ? pen.color : '#FFFFFF'
  const pct = Math.round(opacity * 100)
  const label = [
    fmt(t('puck.label'), { tool: toolName }),
    showColor ? fmt(t('puck.color'), { color: t(colorNameKey(pen.color)) }) : '',
    size !== undefined ? fmt(t('puck.size'), { size: sizeText(size) }) : '',
    showColor ? fmt(t('puck.opacity'), { opacity: String(pct) }) : '',
  ].filter(Boolean).join(', ')
  const ic = penIcon(pen.tool, pen.color, pen.width, pen.brush?.texture as string | undefined)

  return (
    <>
    <div ref={anchorRef} role="toolbar" aria-hidden="true" className="puck-anchor" style={{ left: c.x - 28, top: c.y - 28 }} />
    <button
      ref={self}
      type="button"
      aria-haspopup="menu"
      aria-expanded={menu !== null}
      className={`drawing-puck${drag ? ' is-moving' : ''}${menu ? ' is-open' : ''}`}
      style={{ left: c.x - 28, top: c.y - 28, color: inkOn(color, opacity) }}
      aria-label={label}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onKeyDown={key}
    >
      <span className={opacity < 0.6 ? 'puck-face puck-checker' : 'puck-face'} aria-hidden="true">
        <span className="puck-fill" style={{ background: color, opacity }} />
      </span>
      <svg className="puck-icon" viewBox={tool === 'pen' ? '0 0 20 36' : '0 0 24 24'} aria-hidden="true">
        {tool === 'pen' ? (
          <>
            <path d={penGlyphD(ic.silhouette)} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" />
            {ic.grain && GRAIN_DOTS.map(([x, y]) => <circle key={`${x},${y}`} cx={x} cy={y} r="1" fill="currentColor" />)}
          </>
        ) : tool === 'shape' ? (
          <g fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round">
            {SHAPES_GLYPH_PATHS.map((d) => <path key={d} d={d} />)}
          </g>
        ) : tool === 'eraser' ? (
          <path d={ICON.eraser} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" />
        ) : (
          <path d={ICON[tool]} fill="currentColor" />
        )}
      </svg>
      {size !== undefined && <span className="puck-size" aria-hidden="true">{sizeText(size)}</span>}
    </button>
    <div className="sr-only" role="status" aria-live="polite">{say}</div>
    {menu && <PuckMenu via={menu} c={c} win={win} leftHanded={leftHanded} pen={pen} pointer={ptr} api={api} handle={handle} onClose={close} onAnnounce={setSay} />}
    </>
  )
}
