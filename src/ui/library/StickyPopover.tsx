import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { useI18n } from '../../i18n'
import { colorNameKey } from '../../model/pen'
import { sharedPenPalette } from '../../storage/penPalette'
import { ColorWheelPicker } from './ColorWheelPicker'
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
  const colors = sharedPenPalette().read('sticky')
  const [picking, setPicking] = useState(false)
  const picked = useRef(color)
  const apply = (c: string) => {
    if (c !== now && onColor(c)) setNow(c)
  }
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
  const checked = colors.includes(now) ? now : null // null: a custom color
  return (
    <PopoverShell anchor={anchor} tool="[data-sticky]" onClose={onClose} labelledBy={titleId} className="pen-popover eraser-popover" relayout={String(picking)}>
      <h2 id={titleId} hidden>
        {t('editor.stickyOptions')}
      </h2>
      {picking ? (
        // Applied once on done: dragging the wheel must not fill the undo history.
        <ColorWheelPicker
          color={now}
          onChange={(hex) => void (picked.current = hex.toLowerCase())}
          onDone={() => (apply(picked.current), setPicking(false))}
          onCancel={() => setPicking(false)}
        />
      ) : (
        <>
          <div className="pen-palette" role="radiogroup" aria-label={t('editor.stickyColorGroup')} style={{ gridTemplateColumns: 'repeat(6, var(--pen-cell-width))' }}>
            {colors.map((c) => {
              const name = colorNameKey(c) === 'editor.colorCustom' ? c : t(colorNameKey(c))
              return (
                <button key={c} ref={c === checked ? first : undefined} type="button" role="radio" className="pen-color-cell" aria-checked={now === c} aria-label={name} title={name} tabIndex={c === (checked ?? colors[0]) ? 0 : -1} onKeyDown={onKey} onClick={() => apply(c)}>
                  <span aria-hidden="true" className="pen-swatch" style={{ background: c }} />
                </button>
              )
            })}
            <button ref={checked === null ? first : undefined} type="button" role="radio" className="pen-color-cell pen-custom-cell" aria-checked={checked === null} aria-label={t('editor.colorCustom')} title={t('editor.colorCustom')} tabIndex={checked === null ? 0 : -1} onKeyDown={onKey} onClick={() => ((picked.current = now), setPicking(true))}>
              <span aria-hidden="true" className="pen-swatch" />
            </button>
          </div>
          <button type="button" className="btn" tabIndex={0} onClick={onDelete}>
            {t('editor.stickyDelete')}
          </button>
        </>
      )}
    </PopoverShell>
  )
}
