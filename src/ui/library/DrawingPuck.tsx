import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent } from 'react'
import { fmt, useI18n } from '../../i18n'
import { getLeftHanded, subscribeLeftHanded } from '../../storage/leftHanded'
import { clampPuck, getPuck, puckCenter, setPuck, subscribePuck } from '../../storage/puckPosition'
import { GRAIN_DOTS, penGlyphD, penIcon } from '../../model/penGlyph'
import { colorNameKey, type Pen } from '../../model/pen'
import { SHAPES_GLYPH_PATHS } from './ShapePopover'
import type { Tool } from './writer'

const HOLD_MS = 600 // press and hold in place, then drag (spec/toolbar-draw.md Move the puck)
const HOLD_SLOP = 8
const KEY_STEP = 32
const ICON: Record<Exclude<Tool, 'pen' | 'shape'>, string> = {
  eraser: 'M15 3.5L20.5 9L10 19.5L4.5 14ZM8.7 9.8L14.2 15.3',
  lasso: 'M17 5h-2V3h2v2zm-2 16h2v-2.59L19.59 21 21 19.59 18.41 17H21v-2h-6v6zm4-12h2V7h-2v2zm0 4h2v-2h-2v2zm-8 8h2v-2h-2v2zM7 5h2V3H7v2zM3 17h2v-2H3v2zm2 4v-2H3c0 1.1.9 2 2 2zM19 3v2h2c0-1.1-.9-2-2-2zm-8 2h2V3h-2v2zM3 9h2V7H3v2zm4 12h2v-2H7v2zm-4-8h2v-2H3v2zm0-8h2V3c-1.1 0-2 .9-2 2z',
  text: 'M2.5 4v3h5v12h3V7h5V4h-13zm19 5h-9v3h3v7h3v-7h3V9z',
  fill: 'M16.56 8.94L7.62 0 6.21 1.41l2.38 2.38-5.15 5.15c-.59.59-.59 1.54 0 2.12l5.5 5.5c.29.29.68.44 1.06.44s.77-.15 1.06-.44l5.5-5.5c.59-.58.59-1.53 0-2.12zM5.21 10L10 5.21 14.79 10H5.21zM19 11.5s-2 2.17-2 3.5c0 1.1.9 2 2 2s2-.9 2-2c0-1.33-2-3.5-2-3.5z',
  pick: 'M20.71 5.63l-2.34-2.34a.996.996 0 0 0-1.41 0l-3.12 3.12-1.93-1.91-1.41 1.41 1.42 1.42L3 16.25V21h4.75l8.92-8.92 1.42 1.42 1.41-1.41-1.92-1.92 3.12-3.12c.4-.4.4-1.03.01-1.42zM6.92 19L5 17.08l8.06-8.06 1.92 1.92L6.92 19z',
}
const TOOL_KEY = { eraser: 'editor.eraser', lasso: 'editor.lasso', text: 'editor.text', shape: 'editor.shape', fill: 'editor.fill', pick: 'editor.eyedropper' } as const

/** Dark or light ink for a `#rrggbb` face (a faint face shows the page behind it: theme ink). */
const inkOn = (hex: string, alpha: number) => {
  const n = parseInt(hex.slice(1), 16)
  const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255
  return alpha < 0.5 || !Number.isFinite(lum) ? 'var(--color-ink-primary)' : lum > 0.6 ? '#22242A' : '#FFFFFF'
}

/**
 * The drawing puck (Story 38.3): current tool icon, colour at its opacity, size text. It moves by press-hold-drag and
 * Shift+arrows; Story 38.5 builds the menu on `onOpenMenu` (a tap without a move, or Enter / Space / ArrowDown).
 */
export function DrawingPuck({ tool, pen, size, opacity, isDrawing, onOpenMenu }: {
  tool: Tool
  pen: Pen
  /** pt, shown under the icon; absent when the tool has none. */
  size?: number
  /** 0..1 of the current pen (1 for tools without one). */
  opacity: number
  /** A stroke is in progress: a press on the puck is ignored. */
  isDrawing?: () => boolean
  onOpenMenu?: (via: 'tap' | 'key') => void
}) {
  const { t } = useI18n()
  const leftHanded = useSyncExternalStore(subscribeLeftHanded, getLeftHanded, getLeftHanded)
  const stored = useSyncExternalStore(subscribePuck, getPuck, getPuck)
  const [win, setWin] = useState({ w: window.innerWidth, h: window.innerHeight })
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null) // the centre while moving
  const gesture = useRef<{ id: number; sx: number; sy: number; ox: number; oy: number; moving: boolean; moved: boolean; timer: number } | null>(null)
  useEffect(() => {
    const on = () => setWin({ w: window.innerWidth, h: window.innerHeight })
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [])
  useEffect(() => () => window.clearTimeout(gesture.current?.timer), [])

  const c = drag ?? puckCenter(stored, win.w, win.h, leftHanded)
  const save = (p: { x: number; y: number }) => setPuck(p, win.w, win.h)

  const down = (e: PointerEvent<HTMLButtonElement>) => {
    if (gesture.current || isDrawing?.() || (e.pointerType === 'mouse' && e.button !== 0)) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const g = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: e.clientX - c.x, oy: e.clientY - c.y, moving: false, moved: false, timer: 0 }
    g.timer = window.setTimeout(() => ((g.moving = true), setDrag(c)), HOLD_MS)
    gesture.current = g
  }
  const move = (e: PointerEvent<HTMLButtonElement>) => {
    const g = gesture.current
    if (!g || g.id !== e.pointerId) return
    if (!g.moving) {
      if (Math.hypot(e.clientX - g.sx, e.clientY - g.sy) > HOLD_SLOP) window.clearTimeout(g.timer) // travel before 600 ms: not a move
      return
    }
    g.moved = true
    setDrag(clampPuck({ x: e.clientX - g.ox, y: e.clientY - g.oy }, win.w, win.h))
  }
  const up = (e: PointerEvent<HTMLButtonElement>) => {
    const g = gesture.current
    if (!g || g.id !== e.pointerId) return
    window.clearTimeout(g.timer)
    gesture.current = null
    if (g.moving) {
      if (g.moved && drag) save(drag) // letting go without moving stores nothing
      setDrag(null)
    } else if (e.type === 'pointerup' && Math.hypot(e.clientX - g.sx, e.clientY - g.sy) <= HOLD_SLOP) onOpenMenu?.('tap')
  }
  const key = (e: KeyboardEvent<HTMLButtonElement>) => {
    const d = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, number[]>)[e.key]
    if (e.shiftKey && d) {
      e.preventDefault()
      save(clampPuck({ x: c.x + d[0]! * KEY_STEP, y: c.y + d[1]! * KEY_STEP }, win.w, win.h))
    } else if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') {
      e.preventDefault()
      onOpenMenu?.('key')
    }
  }

  const toolName = tool === 'pen' ? t(`editor.tool.${pen.tool}`) : t(TOOL_KEY[tool])
  const showColor = tool === 'pen' || tool === 'shape' || tool === 'text'
  const color = showColor ? pen.color : '#FFFFFF'
  const pct = Math.round(opacity * 100)
  const label = [
    fmt(t('puck.label'), { tool: toolName }),
    showColor ? fmt(t('puck.color'), { color: t(colorNameKey(pen.color)) }) : '',
    size !== undefined ? fmt(t('puck.size'), { size: size.toFixed(1) }) : '',
    showColor ? fmt(t('puck.opacity'), { opacity: String(pct) }) : '',
  ].filter(Boolean).join(', ')
  const ic = penIcon(pen.tool, pen.color, pen.width, pen.brush?.texture as string | undefined)

  return (
    <button
      type="button"
      className={drag ? 'drawing-puck is-moving' : 'drawing-puck'}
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
      {size !== undefined && <span className="puck-size" aria-hidden="true">{size.toFixed(1)}</span>}
    </button>
  )
}
