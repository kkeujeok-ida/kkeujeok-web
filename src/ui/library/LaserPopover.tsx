import { useEffect, useId, useRef, type KeyboardEvent } from 'react'
import { useI18n } from '../../i18n'
import { LASER_COLORS, type LaserColor, type LaserMode, type LaserSettings } from '../../storage/laserSettings'
import { PopoverShell } from './PopoverShell'

const MODES: LaserMode[] = ['tracker', 'pointer']
const COLORS = Object.keys(LASER_COLORS) as LaserColor[]

/** The laser settings: mode and glow color (two radiogroups, changes apply at once). The owner puts focus back on the laser button in onClose. */
export function LaserPopover({ mode, color, anchor, onChange, onClose }: LaserSettings & {
  anchor: HTMLElement | null
  onChange: (patch: Partial<LaserSettings>) => void
  onClose: () => void
}) {
  const { t } = useI18n()
  const titleId = useId()
  const first = useRef<HTMLButtonElement>(null)
  // First focus: the chosen mode.
  useEffect(() => first.current?.focus(), [])
  // One tab stop per group; the arrows move inside it, Enter / Space is the button's own click.
  const onKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const dir = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
    if (!dir) return
    e.preventDefault()
    const el = dir < 0 ? e.currentTarget.previousElementSibling : e.currentTarget.nextElementSibling
    ;(el as HTMLElement | null)?.focus()
  }
  return (
    <PopoverShell anchor={anchor} tool='[data-tool="laser"]' onClose={onClose} labelledBy={titleId} className="pen-popover eraser-popover">
      <h2 id={titleId} className="pen-popover-title">
        {t('editor.laser')}
      </h2>
      <div className="pen-tool-switch" role="radiogroup" aria-label={t('editor.laserModeGroup')}>
        {MODES.map((m) => (
          <button key={m} ref={m === mode ? first : undefined} type="button" role="radio" aria-checked={mode === m} tabIndex={mode === m ? 0 : -1} onKeyDown={onKey} onClick={() => onChange({ mode: m })}>
            {t(m === 'tracker' ? 'editor.laserTracker' : 'editor.laserPointer')}
          </button>
        ))}
      </div>
      <div className="pen-palette" role="radiogroup" aria-label={t('editor.laserColorGroup')} style={{ gridTemplateColumns: `repeat(${COLORS.length}, var(--pen-cell-width))` }}>
        {COLORS.map((c) => (
          <button key={c} type="button" role="radio" className="pen-color-cell" aria-checked={color === c} aria-label={t(`editor.color.${c}`)} title={t(`editor.color.${c}`)} tabIndex={color === c ? 0 : -1} onKeyDown={onKey} onClick={() => onChange({ color: c })}>
            <span aria-hidden="true" className="pen-swatch" style={{ background: LASER_COLORS[c] }} />
          </button>
        ))}
      </div>
    </PopoverShell>
  )
}
