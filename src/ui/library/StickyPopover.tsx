import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { useI18n } from '../../i18n'
import { STICKY_COLORS } from '../../model/sticky'
import { PopoverShell } from './PopoverShell'

/** A sticky's ⋯ bubble: its color (applied at once, the bubble stays) and delete (no confirm; undo brings it back). */
export function StickyPopover({ color, anchor, onColor, onDelete, onClose }: {
  color: string
  anchor: HTMLElement | null // the note's ⋯ button
  /** False when the color was not applied. */
  onColor: (color: string) => boolean
  onDelete: () => void
  onClose: () => void
}) {
  const { t } = useI18n()
  const titleId = useId()
  const [now, setNow] = useState(color)
  const first = useRef<HTMLButtonElement>(null)
  useEffect(() => first.current?.focus(), [])
  // One tab stop for the colors; the arrows move inside it.
  const onKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const dir = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
    if (!dir) return
    e.preventDefault()
    const el = dir < 0 ? e.currentTarget.previousElementSibling : e.currentTarget.nextElementSibling
    ;(el as HTMLElement | null)?.focus()
  }
  const checked = STICKY_COLORS.some(([, c]) => c === now) ? now : STICKY_COLORS[0][1]
  return (
    <PopoverShell anchor={anchor} tool="[data-sticky]" onClose={onClose} labelledBy={titleId} className="pen-popover eraser-popover">
      <h2 id={titleId} className="pen-popover-title">
        {t('editor.stickyOptions')}
      </h2>
      <div className="pen-palette" role="radiogroup" aria-label={t('editor.stickyColorGroup')} style={{ gridTemplateColumns: `repeat(${STICKY_COLORS.length}, var(--pen-cell-width))` }}>
        {STICKY_COLORS.map(([name, c]) => (
          <button key={c} ref={c === checked ? first : undefined} type="button" role="radio" className="pen-color-cell" aria-checked={now === c} aria-label={t(`editor.color.${name}`)} title={t(`editor.color.${name}`)} tabIndex={c === checked ? 0 : -1} onKeyDown={onKey} onClick={() => c !== now && onColor(c) && setNow(c)}>
            <span aria-hidden="true" className="pen-swatch" style={{ background: c }} />
          </button>
        ))}
      </div>
      <button type="button" className="btn" tabIndex={0} onClick={onDelete}>
        {t('editor.stickyDelete')}
      </button>
    </PopoverShell>
  )
}
