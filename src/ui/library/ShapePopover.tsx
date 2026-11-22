import { useEffect, useRef, type KeyboardEvent } from 'react'
import { ToolIconShapes } from './ToolIconShapes'
import { useI18n } from '../../i18n'
import type { Pen } from '../../model/pen'
import { SHAPE_KINDS, type ShapeKind } from '../../model/shape'
import { PenPopover } from './PenPopover'

/** One icon per kind (spec/shape.md "Shape tool bar"): line art in the tool color, like tool-icons.md. */
export function ShapeKindIcon({ kind }: { kind: ShapeKind }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      <ToolIconShapes id={`shape-${kind}`} />
    </svg>
  )
}

/**
 * The shape kinds: three icon buttons in one row (a radiogroup, a choice applies at once) in the pen's speech bubble.
 * Arrows move the focus, Enter/Space choose, Esc closes (the shell). The owner puts focus back on the tool button in onClose.
 */
export function ShapePopover({ kind, pen, recent, anchor, tool, onChange, onPenChange, onRecent, onClose }: {
  kind: ShapeKind
  /** The shape tool's own pen: color, width, opacity (spec/shape.md "Shape tool bar"). */
  pen: Pen
  recent: readonly string[]
  onPenChange: (patch: Partial<Pen>) => void
  onRecent: (hex: string) => void
  anchor: HTMLElement | null
  tool: string
  onChange: (k: ShapeKind) => void
  onClose: () => void
}) {
  const { t } = useI18n()
  const btns = useRef<(HTMLButtonElement | null)[]>([])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => btns.current[SHAPE_KINDS.indexOf(kind)]?.focus(), [])
  const onKey = (e: KeyboardEvent, i: number) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault()
      btns.current[i + (e.key === 'ArrowLeft' ? -1 : 1)]?.focus()
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onChange(SHAPE_KINDS[i]!)
    }
  }
  const row = (
    <div className="pen-tool-switch" role="radiogroup" aria-label={t('editor.shape')}>
      {SHAPE_KINDS.map((k, i) => (
        <button
          key={k}
          ref={(el) => void (btns.current[i] = el)}
          type="button"
          role="radio"
          aria-checked={kind === k}
          aria-label={t(`editor.shape.${k}`)}
          title={t(`editor.shape.${k}`)}
          data-shape-kind={k}
          tabIndex={kind === k ? 0 : -1}
          onClick={() => onChange(k)}
          onKeyDown={(e) => onKey(e, i)}
        >
          <ShapeKindIcon kind={k} />
        </button>
      ))}
    </div>
  )
  return <PenPopover shapeRow={row} pen={pen} anchor={anchor} tool={tool} recent={recent} canDelete={false} onChange={onPenChange} onRecent={onRecent} onDelete={() => {}} onClose={onClose} />
}
