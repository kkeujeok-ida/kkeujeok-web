import { type BrushFiles, PenAdvancedPanel, PenOpacity, PenPresets, PenStampSettings, SliderRow } from './PenAdvanced'
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, useSyncExternalStore } from 'react'
import { useI18n } from '../../i18n'
import { PEN_WIDTH, colorNameKey, paletteFamily, snapWidth, type Pen, type PenTool } from '../../model/pen'
import { stabilizePoints } from '../../model/brushAdvanced'
import { advancedParams, brushBlendName } from '../../model/brushAdvanced'
import { isStampTool } from '../../render/pencilTexture'
import { ToolIconShapes } from './ToolIconShapes'
import { ReceivedBrushIcon, receivedBrushes, slotBrush, useLibraryRecords } from './received'
import { sharedPenPalette } from '../../storage/penPalette'
import { enabledPens } from '../../model/toolVisibility'
import { getToolsOff, subscribeToolsOff } from '../../storage/toolsOff'
import { highlighterOutline, windAlike } from '../../render/highlighterOutline'
import { strokeOutlineFor } from '../../render/strokeOutline'
import { brushAssets } from '../../render/brushAssets'
import { stampPlan } from '../../render/advancedStamps'
import { PencilTextures } from '../../render/pencilTexture'
import { paintStrokeAlone } from '../../render/pagePainter'
import { ColorWheelPicker } from './ColorWheelPicker'
import { PopoverShell } from './PopoverShell'

const W = 240
const H = 72
const AMP = 8
const MARGIN = 32 // room for the round caps
const SCALE = 3 // the preview is drawn this much thicker than the page
const PALETTE_COLUMNS = 8 // 37 px cells (spec/brush.md "Sizes"): more fit in a row than the 6 of the model

// A wave whose pressure rises and falls: flat when "use pressure" is off. The highlighter is the chisel rectangles in one path.
const previewPts = () => {
  const n = 40
  return Array.from({ length: n + 1 }, (_, i) => [
    MARGIN + ((W - 2 * MARGIN) * i) / n,
    H / 2 + AMP * Math.sin((2 * Math.PI * i) / n),
    0.1 + 0.8 * Math.sin((Math.PI * i) / n),
    i * 10,
  ])
}

/** The preview of a stroke drawn with stamps or a grain (spec brush-advanced.md): the real painter, so it shows what the stroke will look like. */
function BrushPreview({ pen }: { pen: Pen }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const textures = useMemo(() => new PencilTextures(), [])
  const [tick, setTick] = useState(0)
  useEffect(() => {
    textures.onReady = () => setTick((n) => n + 1)
    const off = brushAssets.subscribe(() => setTick((n) => n + 1))
    return () => {
      textures.onReady = null
      off()
    }
  }, [textures])
  useEffect(() => {
    const c = ref.current
    const g = c?.getContext('2d')
    if (!c || !g) return
    const k = window.devicePixelRatio || 1
    c.width = W * k
    c.height = H * k
    g.setTransform(k, 0, 0, k, 0, 0)
    if (brushBlendName(pen.brush) !== 'normal') {
      // a blend mode needs something under the stroke to show
      g.fillStyle = getComputedStyle(c).getPropertyValue('--color-border-control') || '#9aa5b1'
      g.fillRect(0, 0, W, H / 2)
    }
    const w = Math.min(pen.width * SCALE, (H / 2 - 2 - AMP) / 0.875, (MARGIN - 2) / 0.875)
    try {
      paintStrokeAlone(g, { id: 'preview', type: 'stroke', tool: pen.tool, color: pen.color, width: w, usePressure: pen.usePressure, ...(pen.brush && { brush: pen.brush }), points: stabilizePoints(pen.brush?.stabilizer, previewPts(), false) } as never, textures)
    } catch {
      // a preview that fails stays empty
    }
  }, [pen, textures, tick])
  return <canvas ref={ref} className="pen-preview" role="img" aria-hidden="true" style={{ aspectRatio: `${W} / ${H}` }} />
}

function previewPath(pen: Pen): string {
  const pts = previewPts()
  if (pen.tool === 'highlighter') {
    // The nib reaches 0.36 of the width from the line in every direction.
    const w = Math.min(pen.width * SCALE, (H / 2 - 2 - AMP) / 0.36, (MARGIN - 2) / 0.36)
    return windAlike(highlighterOutline(w, pts))
      .map((r) => r.map((p, i) => `${i ? 'L' : 'M'}${p[0]} ${p[1]}`).join('') + 'Z')
      .join('')
  }
  // A radius is at most 1.75x half the width: keep the stroke inside the box.
  const w = Math.min(pen.width * SCALE, (H / 2 - 2 - AMP) / 0.875, (MARGIN - 2) / 0.875)
  const poly = strokeOutlineFor(pen.tool, w, pen.usePressure, pts)
  return poly.map((p, i) => `${i ? 'L' : 'M'}${p[0]} ${p[1]}`).join('') + 'Z'
}

/**
 * The pen edit popover: tool switch and name, palette, recent colors, width, "use pressure" (pens), preview, delete.
 * Modal: the scrim takes the pointer, Tab cycles the stops inside, Esc and a press outside close it.
 * The owner puts focus back on the slot in onClose. Every change is passed on at once.
 */
export function PenPopover({ pen, anchor, tool, recent, canDelete, onChange, onRecent, onDelete, onClose, shapeRow, onImport, files, split = false }: {
  /** Stores a picked tip or texture image; absent: the image buttons are left out. */
  onImport?: (file: Blob) => Promise<{ hash: string } | { error: string }>
  /** Brush file export and import (the presets). */
  files?: BrushFiles
  /** The shape tool's popover (spec/shape.md): this row replaces the kind row, and the kind switch, texture, pressure, line drawing, advanced, presets and delete are left out. */
  shapeRow?: ReactNode
  /** The split toolbar's pen settings: color, width and opacity are on the toolbar. */
  split?: boolean
  pen: Pen
  anchor: HTMLElement | null
  tool: string
  /** Recent colors, newest first (at most 6). */
  recent: readonly string[]
  /** False with one slot left: [도구 삭제] is off. */
  canDelete: boolean
  /** `{tool}` switches the tool (the owner resets the slot to that tool's defaults); anything else patches the slot. */
  onChange: (patch: Partial<Pen>) => void
  /** A color was applied: record it as recent. */
  onRecent: (hex: string) => void
  onDelete: () => void
  onClose: () => void
}) {
  const { t } = useI18n()
  const off = useSyncExternalStore(subscribeToolsOff, getToolsOff, getToolsOff)
  const kinds = enabledPens(off)
  // A brush of a kind that is off would hide the slot, like a preset.
  const all = receivedBrushes(useLibraryRecords())
  const mine = shapeRow ? null : slotBrush(all, pen)
  const received = all.filter((b) => !off.includes(b.id) && kinds.includes(b.preset.tool))
  const toolBtns = useRef<Partial<Record<PenTool, HTMLButtonElement | null>>>({})
  const cells = useRef<(HTMLButtonElement | null)[]>([])
  const recents = useRef<(HTMLButtonElement | null)[]>([])
  const titleId = useId()
  const [advOpen, setAdvOpen] = useState(false)
  const [libOpen, setLibOpen] = useState(false) // the preset column alone (Story 53.5)
  const labelId = useId()
  const live = useRef({ onChange, onRecent })
  live.current = { onChange, onRecent }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => toolBtns.current[pen.tool]?.focus(), [])

  const colors = sharedPenPalette().read(paletteFamily(pen.tool))
  const columns = PALETTE_COLUMNS
  const customIdx = colors.length
  const color = pen.color.toLowerCase()
  const checkedIdx = colors.includes(color) ? colors.indexOf(color) : customIdx
  // Keyboard focus moves without applying; null = follow the checked cell.
  const [palFocus, setPalFocus] = useState<number | null>(null)
  const [recFocus, setRecFocus] = useState(0)
  const palStop = palFocus !== null && palFocus <= customIdx ? palFocus : checkedIdx
  const recStop = Math.min(recFocus, recent.length - 1)

  // The wheel picker replaces the bubble's content. Done keeps the color and records it as recent; Esc, an outside press or any other close restores the color from when it opened.
  const [picking, setPicking] = useState(false)
  const picked = useRef<string | null>(null)
  const orig = useRef(pen.color)
  const finishPick = () => {
    if (picked.current) live.current.onRecent(picked.current)
    picked.current = null
  }
  const cancelPick = () => {
    if (picked.current) live.current.onChange({ color: orig.current })
    picked.current = null
  }
  useEffect(() => cancelPick, []) // eslint-disable-line react-hooks/exhaustive-deps -- cancelPick reads refs only

  const apply = (hex: string) => {
    onChange({ color: hex })
    onRecent(hex)
    setPalFocus(null)
  }
  const openPicker = () => {
    orig.current = pen.color
    setPicking(true)
  }
  // Arrow keys move focus only (no wrap): Enter, Space or a click applies.
  const gridKeys = (e: KeyboardEvent, i: number, count: number, cols: number, refs: (HTMLElement | null)[], setStop: (n: number) => void, activate: () => void) => {
    const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' ? -cols : e.key === 'ArrowDown' ? cols : 0
    if (step) {
      e.preventDefault()
      const to = i + step
      if (to >= 0 && to < count) {
        setStop(to)
        refs[to]?.focus()
      }
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      activate()
    }
  }

  const setWidth = (v: number) => {
    const w = snapWidth(v, pen.tool)
    if (w !== pen.width) onChange({ width: w })
  }
  const range = PEN_WIDTH[pen.tool]

  const cellProps = (i: number, stop: number, hex: string | null, checked: boolean, refs: (HTMLButtonElement | null)[]) => {
    const name = t(hex ? colorNameKey(hex) : 'editor.colorCustom')
    return {
      ref: (el: HTMLButtonElement | null) => void (refs[i] = el),
      type: 'button' as const,
      role: 'radio' as const,
      'aria-checked': checked,
      'aria-label': name,
      title: name,
      tabIndex: i === stop ? 0 : -1,
    }
  }

  return (
    <PopoverShell anchor={anchor} tool={tool} onClose={onClose} labelledBy={titleId} className="pen-popover" aside={picking || shapeRow || !(advOpen || libOpen) ? undefined : (
      <>
        {/* Story 52.1: the advanced settings open beside the bubble, like Android, never below it. */}
        {advOpen && (
          <div className="pen-advanced-card">
            <PenAdvancedPanel pen={pen} onChange={onChange} />
            <PenStampSettings pen={pen} onChange={onChange} onImport={onImport} />
          </div>
        )}
        {(advOpen || libOpen) && <PenPresets pen={pen} onChange={onChange} {...(files && { files })} />}
      </>
    )} relayout={`${pen.tool}${received.length}:${recent.length}${picking}${advOpen}${libOpen}${pen.brush ? JSON.stringify(pen.brush).length : 0}`}>
        {picking ? (
          <ColorWheelPicker
            color={color}
            onChange={(hex) => {
              picked.current = hex
              onChange({ color: hex })
            }}
            onDone={() => {
              finishPick()
              setPicking(false)
              requestAnimationFrame(() => cells.current[customIdx]?.focus())
            }}
            onCancel={() => {
              cancelPick()
              setPicking(false)
              requestAnimationFrame(() => cells.current[customIdx]?.focus())
            }}
          />
        ) : (
          <>
        {shapeRow ?? [kinds.slice(0, 6), kinds.slice(6)].filter((row) => row.length).map((row, r) => (
          <div key={r} className="pen-tool-switch" role="radiogroup" aria-label={t('editor.toolKind')}>
            {row.map((k, i) => {
              const pick = () => onChange({ tool: k }) // the same kind again resets the width (pen.switchKind)
              return (
                <button
                  key={k}
                  ref={(el) => void (toolBtns.current[k] = el)}
                  type="button"
                  role="radio"
                  aria-checked={!mine && pen.tool === k}
                  aria-label={t(`editor.tool.${k}`)}
                  title={t(`editor.tool.${k}`)}
                  tabIndex={!mine && pen.tool === k ? 0 : -1}
                  onClick={pick}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                      e.preventDefault()
                      const to = row[i + (e.key === 'ArrowLeft' ? -1 : 1)]
                      if (to) toolBtns.current[to]?.focus()
                    } else if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      pick()
                    }
                  }}
                >
                  <svg viewBox="0 0 24 36" width="14" height="22" aria-hidden="true">
                    <ToolIconShapes id={k} />
                  </svg>
                </button>
              )
            })}
          </div>
        ))}
        {!shapeRow && received.length > 0 && (
          <div className="pen-tool-switch pen-received" role="radiogroup" aria-label={t('editor.receivedBrushes')}>
            {/* The slot gets a copy of the settings; `market` only says which one is picked. */}
            {received.map((b, i) => (
              <button
                key={b.id}
                type="button"
                role="radio"
                aria-checked={mine?.id === b.id}
                aria-label={b.name}
                title={b.name}
                tabIndex={(mine ? mine.id === b.id : i === 0) ? 0 : -1}
                onClick={() => onChange({ ...b.preset, brush: b.preset.brush && structuredClone(b.preset.brush), market: b.id })}
                onKeyDown={(e) => {
                  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
                  e.preventDefault()
                  const to = e.currentTarget[e.key === 'ArrowLeft' ? 'previousElementSibling' : 'nextElementSibling']
                  ;(to as HTMLElement | null)?.focus()
                }}
              >
                <ReceivedBrushIcon brush={b} />
              </button>
            ))}
          </div>
        )}
        <div className="pen-name-row">
          <h2 id={titleId} className={shapeRow ? 'sr-only' : 'pen-popover-title'}>
            {shapeRow ? t('editor.shape') : (mine?.name ?? t(`editor.tool.${pen.tool}`))}
          </h2>
          {!shapeRow && (
            <button type="button" tabIndex={0} className="pen-advanced-toggle" aria-expanded={advOpen} onClick={() => (setAdvOpen(!advOpen), !advOpen && setLibOpen(false))}>
              {t('editor.brush.advanced')}
            </button>
          )}
        </div>
        {!shapeRow && (
          <button type="button" tabIndex={0} className="pen-advanced-toggle pen-library-toggle" aria-expanded={libOpen} onClick={() => (setLibOpen(!libOpen), !libOpen && setAdvOpen(false))}>
            {t('editor.brush.library')}
          </button>
        )}
        {!split && <>
        <SliderRow
          label={t('editor.strokeWidth')}
          text={pen.width.toFixed(1)}
          min={range.min}
          max={range.max}
          step={0.1}
          value={pen.width}
          onChange={setWidth}
          downLabel={t('editor.widthDown')}
          upLabel={t('editor.widthUp')}
        />
        <PenOpacity pen={pen} onChange={onChange} />
        <div className="pen-palette" role="radiogroup" aria-label={t('editor.palette')} style={{ gridTemplateColumns: `repeat(${columns}, var(--pen-cell-width))` }}>
          {colors.map((hex, i) => (
            <button
              key={hex}
              {...cellProps(i, palStop, hex, i === checkedIdx, cells.current)}
              className="pen-color-cell"
              onClick={() => apply(hex)}
              onKeyDown={(e) => gridKeys(e, i, customIdx + 1, columns, cells.current, setPalFocus, () => apply(hex))}
            >
              <span className="pen-swatch" style={{ background: hex }} />
            </button>
          ))}
          <button
            {...cellProps(customIdx, palStop, null, checkedIdx === customIdx, cells.current)}
            className="pen-color-cell pen-custom-cell"
            onClick={openPicker}
            onKeyDown={(e) => gridKeys(e, customIdx, customIdx + 1, columns, cells.current, setPalFocus, openPicker)}
          >
            <span className="pen-swatch" />
          </button>
        </div>
        <div className="pen-caption">{t('editor.recent')}</div>
        <div className="pen-recent" role="radiogroup" aria-label={t('editor.recent')}>
          {recent.map((hex, i) => (
            <button
              key={hex}
              {...cellProps(i, recStop, hex, hex === color, recents.current)}
              className="pen-color-cell"
              onClick={() => apply(hex)}
              onKeyDown={(e) => gridKeys(e, i, recent.length, recent.length, recents.current, setRecFocus, () => apply(hex))}
            >
              <span className="pen-swatch" style={{ background: hex }} />
            </button>
          ))}
        </div>
        </>}
        {!shapeRow && pen.tool !== 'highlighter' && pen.tool !== 'tape' && (
          <button
            type="button"
            role="switch"
            tabIndex={0}
            aria-checked={pen.usePressure}
            aria-labelledby={labelId}
            className="pen-popover-switch"
            onClick={() => onChange({ usePressure: !pen.usePressure })}
          >
            <span id={labelId}>{t('editor.usePressure')}</span>
            <span className="switch-track" aria-hidden="true">
              <span className="switch-thumb" />
            </span>
          </button>
        )}
        {!shapeRow && <button type="button" role="switch" tabIndex={0} aria-checked={!!pen.lineMode} aria-labelledby={`${labelId}-line`} className="pen-popover-switch" onClick={() => onChange({ lineMode: !pen.lineMode })}>
          <span id={`${labelId}-line`}>{t('editor.lineDraw')}</span>
          <span className="switch-track" aria-hidden="true">
            <span className="switch-thumb" />
          </span>
        </button>}
        {pen.tool !== 'highlighter' && pen.tool !== 'tape' && (isStampTool(pen.tool) || (pen.tool !== 'marker' && (stampPlan(pen.tool, pen.brush).engine === 'stamps' || advancedParams(pen.tool, pen.brush).texture.kind === 'asset' )) || brushBlendName(pen.brush) !== 'normal') ? (
          <BrushPreview pen={pen} />
        ) : (
          <svg className="pen-preview" viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
            <path d={previewPath(pen)} fill={pen.color} fillOpacity={pen.tool === 'highlighter' ? 0.4 : undefined} />
          </svg>
        )}
        {!shapeRow && <button
          type="button"
          tabIndex={0}
          aria-disabled={!canDelete}
          className="pen-popover-delete"
          onClick={() => canDelete && onDelete()}
        >
          {t(split ? 'editor.deletePen' : 'editor.deleteSlot')}
        </button>}
          </>
        )}
    </PopoverShell>
  )
}
