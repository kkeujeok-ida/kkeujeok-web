// The split toolbar's color cells, width cells and opacity, and its popups (spec/toolbar-split.md UI).
import { useEffect, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { fmt, useI18n } from '../../i18n'
import { brushResolve } from '../../model/brush'
import { PEN_WIDTH, colorNameKey, paletteFamily, type PenTool } from '../../model/pen'
import { COLORS_MAX, type SplitColors, type SplitOp, type SplitPen } from '../../model/penSplit'
import { enabledPens } from '../../model/toolVisibility'
import { sharedPenPalette } from '../../storage/penPalette'
import { getToolsOff, subscribeToolsOff } from '../../storage/toolsOff'
import { ColorWheelPicker } from './ColorWheelPicker'
import { SliderRow } from './PenAdvanced'
import { PopoverShell } from './PopoverShell'
import { ToolIconShapes } from './ToolIconShapes'

type Edit = { kind: 'color' | 'addColor' | 'width' | 'opacity'; index: number; anchor: HTMLElement }

function Bubble({ anchor, onClose, className, title, hideTitle, relayout, children }: {
  anchor: HTMLElement
  onClose: () => void
  className?: string
  title: string
  hideTitle?: boolean
  relayout?: string
  children: ReactNode
}) {
  const id = useId()
  const body = useRef<HTMLDivElement>(null)
  useEffect(() => body.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus(), [])
  return (
    <PopoverShell anchor={anchor} tool="[data-none]" onClose={onClose} labelledBy={id} className={`pen-popover split-popover ${className ?? ''}`} relayout={relayout}>
      <h2 id={id} className={hideTitle ? 'sr-only' : 'pen-popover-title'}>{title}</h2>
      <div ref={body} className="split-popover-body">{children}</div>
    </PopoverShell>
  )
}

/** The buttons after the pen list; `rv` makes each a toolbar roving item. `onOp` changes the state, `onPick` goes back to the pen tool. */
export function SplitControls({ pen, colors, penTool, readOnly, rv, onOp, onPick }: {
  pen: SplitPen
  colors: SplitColors
  /** The pen tool is on; otherwise a press only picks and goes back to the pen. */
  penTool: boolean
  readOnly: boolean
  rv: (key: string) => { 'data-roving': string; tabIndex: number }
  onOp: (op: SplitOp) => void
  onPick: () => void
}) {
  const { t } = useI18n()
  const [edit, setEdit] = useState<Edit | null>(null)
  const family = paletteFamily(pen.tool)
  const cells = colors[family]
  const fixed = family === 'highlighter' // no opacity for highlighter and tape
  const opacity = Math.round(brushResolve(pen.tool, pen.brush).opacity * 100)
  const bar = useRef<HTMLSpanElement>(null)
  const close = () => {
    const a = edit?.anchor
    setEdit(null)
    // After the rerender: a deleted color cell (or [+] at 8) is gone, so the selected one takes the focus.
    requestAnimationFrame(() => {
      const q = (s: string) => bar.current?.parentElement?.querySelector<HTMLElement>(s)
      ;(a?.isConnected ? a : (q('.split-color[aria-pressed="true"]') ?? q('.split-color')))?.focus()
    })
  }
  /** The selected cell opens its editor; another one is picked. */
  const press = (on: boolean, anchor: HTMLElement, next: Edit['kind'], index: number, op?: SplitOp) => {
    if (readOnly) return
    onPick()
    if (op && !(on && penTool)) onOp(op)
    else setEdit({ kind: next, index, anchor })
  }
  const off = { 'aria-disabled': readOnly || undefined }
  return (
    <>
      <span ref={bar} className="toolbar-divider" aria-hidden="true" />
      {cells.map((hex, i) => {
        const on = hex === pen.color.toLowerCase()
        const label = fmt(t('editor.colorCell'), { n: i + 1, color: t(colorNameKey(hex)) })
        return (
          <button key={i} type="button" className="split-cell split-color" aria-pressed={on} aria-label={label} title={label} {...off} {...rv(`color-${i}`)}
            onClick={(e) => press(on, e.currentTarget, 'color', i, { type: 'selectColor', index: i })}>
            <span className="split-swatch" style={{ background: hex }} />
          </button>
        )
      })}
      {cells.length < COLORS_MAX && (
        <button type="button" className="split-cell split-add-color" aria-label={t('editor.addColor')} title={t('editor.addColor')} aria-haspopup="dialog" {...off} {...rv('addColor')}
          onClick={(e) => press(false, e.currentTarget, 'addColor', cells.length)}>
          <span className="split-swatch" aria-hidden="true">+</span>
        </button>
      )}
      <span className="toolbar-divider" aria-hidden="true" />
      {pen.widths.map((w, i) => {
        const on = i === pen.widthIndex
        const label = fmt(t('editor.widthCell'), { n: i + 1, v: w.toFixed(1) })
        return (
          <button key={i} type="button" className="split-cell split-width" aria-pressed={on} aria-label={label} title={label} {...off} {...rv(`width-${i}`)}
            onClick={(e) => press(on, e.currentTarget, 'width', i, { type: 'selectWidth', index: i })}>
            <span className="split-line" style={{ height: [2, 4, 8][i] }} />
          </button>
        )
      })}
      <span className="toolbar-divider" aria-hidden="true" />
      <button type="button" className="split-cell split-opacity" aria-label={fmt(t('editor.opacityButton'), { v: opacity })} title={t('editor.brush.opacity')} aria-haspopup="dialog" aria-disabled={readOnly || fixed || undefined} {...rv('opacity')}
        onClick={(e) => !fixed && press(false, e.currentTarget, 'opacity', 0)}>
        {opacity}%
      </button>
      {edit && !readOnly && createPortal(
        // Outside the bar: a floating bar's transform would move the fixed bubble. Keys stay here, or the toolbar's arrows would take the focus.
        <div className="split-popover-host" onKeyDown={(e) => e.stopPropagation()}>
          {(edit.kind === 'color' || edit.kind === 'addColor') && (
            <ColorEditor edit={edit} tool={pen.tool} color={pen.color} canDelete={cells.length > 1} onOp={onOp} onClose={close} />
          )}
          {edit.kind === 'width' && (
            <Bubble anchor={edit.anchor} onClose={close} title={fmt(t('editor.widthTitle'), { n: edit.index + 1 })}>
              <SliderRow
                label={fmt(t('editor.widthRange'), { min: PEN_WIDTH[pen.tool].min, max: PEN_WIDTH[pen.tool].max })}
                text={pen.width.toFixed(1)}
                {...PEN_WIDTH[pen.tool]}
                step={0.1}
                value={pen.width}
                onChange={(value) => onOp({ type: 'editWidth', value })}
                downLabel={t('editor.widthDown')}
                upLabel={t('editor.widthUp')}
              />
            </Bubble>
          )}
          {edit.kind === 'opacity' && !fixed && (
            <Bubble anchor={edit.anchor} onClose={close} title={t('editor.brush.opacity')} hideTitle>
              <input type="range" tabIndex={0} className="pen-width-slider split-opacity-slider" min={5} max={100} step={1} value={opacity} aria-label={t('editor.brush.opacity')} aria-valuetext={`${opacity}%`}
                onChange={(e) => onOp({ type: 'setOpacity', value: Number(e.target.value) / 100 })} />
            </Bubble>
          )}
        </div>,
        document.body,
      )}
    </>
  )
}

/** Palette swatches and the wheel for one color cell (or a new one); the selected cell also offers delete. */
function ColorEditor({ edit, tool, color, canDelete, onOp, onClose }: { edit: Edit; tool: PenTool; color: string; canDelete: boolean; onOp: (op: SplitOp) => void; onClose: () => void }) {
  const { t } = useI18n()
  const [picking, setPicking] = useState(false)
  // The wheel's color is applied on Done only: a live edit could land on another cell's color.
  const picked = useRef<string | null>(null)
  const adding = edit.kind === 'addColor'
  const apply = (hex: string) => {
    onOp(adding ? { type: 'addColor', color: hex } : { type: 'editColor', index: edit.index, color: hex })
    onClose()
  }
  return (
    <Bubble anchor={edit.anchor} onClose={onClose} relayout={String(picking)} title={adding ? t('editor.addColor') : fmt(t('editor.colorTitle'), { n: edit.index + 1 })}>
      {picking ? (
        <ColorWheelPicker color={color} onChange={(hex) => (picked.current = hex)} onDone={() => (picked.current ? apply(picked.current) : onClose())} onCancel={onClose} />
      ) : (
        <>
          <div className="split-palette">
            {sharedPenPalette().read(paletteFamily(tool)).map((hex) => (
              <button key={hex} type="button" tabIndex={0} className="pen-color-cell" aria-label={t(colorNameKey(hex))} title={t(colorNameKey(hex))} onClick={() => apply(hex)}>
                <span className="pen-swatch" style={{ background: hex }} />
              </button>
            ))}
            <button type="button" tabIndex={0} className="pen-color-cell pen-custom-cell" aria-label={t('editor.colorCustom')} title={t('editor.colorCustom')} onClick={() => setPicking(true)}>
              <span className="pen-swatch" />
            </button>
          </div>
          {!adding && (
            <button type="button" tabIndex={0} className="pen-popover-delete" aria-disabled={!canDelete} onClick={() => canDelete && (onOp({ type: 'deleteColor', index: edit.index }), onClose())}>
              {t('editor.deleteColor')}
            </button>
          )}
        </>
      )}
    </Bubble>
  )
}

/** [+] of the split toolbar: the kind icons, the picked kind's name and [추가]. */
export function AddPenPopover({ anchor, onAdd, onClose }: { anchor: HTMLElement; onAdd: (tool: PenTool) => void; onClose: () => void }) {
  const { t } = useI18n()
  const off = useSyncExternalStore(subscribeToolsOff, getToolsOff, getToolsOff)
  const kinds = enabledPens(off)
  const [kind, setKind] = useState<PenTool>(kinds[0]!)
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' ? -6 : e.key === 'ArrowDown' ? 6 : 0
    const to = kinds[kinds.indexOf(kind) + step]
    if (!step) return
    e.preventDefault()
    if (!to) return
    setKind(to)
    e.currentTarget.querySelector<HTMLElement>(`[data-kind="${to}"]`)?.focus()
  }
  return (
    <Bubble anchor={anchor} onClose={onClose} title={t('editor.addPen')} hideTitle>
      <div className="split-kinds" role="radiogroup" aria-label={t('editor.toolKind')} onKeyDown={onKey}>
        {kinds.map((k) => (
          <button key={k} type="button" role="radio" data-kind={k} aria-checked={k === kind} aria-label={t(`editor.tool.${k}`)} title={t(`editor.tool.${k}`)} tabIndex={k === kind ? 0 : -1} onClick={() => setKind(k)}>
            <svg viewBox="0 0 24 36" width="14" height="22" aria-hidden="true">
              <ToolIconShapes id={k} />
            </svg>
          </button>
        ))}
      </div>
      <div className="pen-name-row">
        <strong aria-live="polite">{t(`editor.tool.${kind}`)}</strong>
        <button type="button" tabIndex={0} className="btn split-add" onClick={() => onAdd(kind)}>
          {t('editor.add')}
        </button>
      </div>
    </Bubble>
  )
}
