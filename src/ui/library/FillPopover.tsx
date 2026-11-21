import { useId } from 'react'
import { useI18n } from '../../i18n'
import { FILL_GAP_MAX } from '../../model/fillRegion'
import { PEN_PALETTE } from '../../model/pen'
import { SliderRow } from './PenAdvanced'
import { PopoverShell } from './PopoverShell'

/** The paint bucket options (spec/fill.md): tolerance 0..255 and gap closing 0..FILL_GAP_MAX px; a change applies at once. */
export function FillPopover({ layers = true, color, recent, onColor, tolerance, gap, source, anchor, tool, onChange, onSource, onClose }: {
  /** False in a note: layers are a canvas feature, so there is no region-source choice. */
  layers?: boolean
  /** The bucket's own color `#rrggbb` (spec/fill.md), the recent colors and the pick. */
  color: string
  recent: readonly string[]
  /** `final` false while a custom color is still being dragged: it applies but is not a recent color yet. */
  onColor: (hex: string, final?: boolean) => void
  tolerance: number
  gap: number
  /** Where the region is found (spec/layers.md, Story 37.10). */
  source: 'active' | 'all'
  anchor: HTMLElement | null
  tool: string
  onChange: (tolerance: number, gap: number) => void
  onSource: (source: 'active' | 'all') => void
  onClose: () => void
}) {
  const { t } = useI18n()
  const titleId = useId()
  return (
    <PopoverShell anchor={anchor} tool={tool} onClose={onClose} labelledBy={titleId} className="pen-popover fill-popover">
      <h2 id={titleId} className="pen-popover-title">
        {t('editor.fillOptions')}
      </h2>
      <div className="pen-caption">{t('editor.fillColor')}</div>
      <div className="pen-recent" role="radiogroup" aria-label={t('editor.fillColor')}>
        {[...new Set([...recent, ...PEN_PALETTE.pen.colors])].map((hex) => (
          <button key={hex} type="button" role="radio" aria-checked={hex === color} aria-label={hex.toUpperCase()} title={hex.toUpperCase()} className="pen-color-cell" onClick={() => onColor(hex)}>
            <span className="pen-swatch" style={{ background: hex, ...(hex === color && { outline: '3px solid var(--color-accent)' }) }} />
          </button>
        ))}
        <label className="pen-color-cell pen-custom-cell">
          <input type="color" value={color} aria-label={t('editor.colorCustom')} onChange={(e) => onColor(e.target.value, false)} onBlur={(e) => onColor(e.target.value)} />
        </label>
      </div>
      {layers && <div className="pen-tool-switch" role="radiogroup" aria-label={t('editor.fillSource')}>
        {(['active', 'all'] as const).map((k) => (
          <button key={k} type="button" role="radio" aria-checked={source === k} tabIndex={0} onClick={() => k !== source && onSource(k)}>
            {t(k === 'active' ? 'editor.fillSourceActive' : 'editor.fillSourceAll')}
          </button>
        ))}
      </div>}
      <SliderRow label={t('editor.fillTolerance')} text={String(tolerance)} min={0} max={255} step={1} value={tolerance} onChange={(v) => onChange(v, gap)} downLabel={t('editor.fillToleranceDown')} upLabel={t('editor.fillToleranceUp')} />
      <SliderRow label={t('editor.fillGap')} text={String(gap)} min={0} max={FILL_GAP_MAX} step={1} value={gap} onChange={(v) => onChange(tolerance, v)} downLabel={t('editor.fillGapDown')} upLabel={t('editor.fillGapUp')} />
    </PopoverShell>
  )
}
