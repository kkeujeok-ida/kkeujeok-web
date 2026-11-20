import { useId } from 'react'
import { useI18n } from '../../i18n'
import { FILL_GAP_MAX } from '../../model/fillRegion'
import { SliderRow } from './PenAdvanced'
import { PopoverShell } from './PopoverShell'

/** The paint bucket options (spec/fill.md): tolerance 0..255 and gap closing 0..FILL_GAP_MAX px; a change applies at once. */
export function FillPopover({ tolerance, gap, anchor, tool, onChange, onClose }: {
  tolerance: number
  gap: number
  anchor: HTMLElement | null
  tool: string
  onChange: (tolerance: number, gap: number) => void
  onClose: () => void
}) {
  const { t } = useI18n()
  const titleId = useId()
  return (
    <PopoverShell anchor={anchor} tool={tool} onClose={onClose} labelledBy={titleId} className="pen-popover fill-popover">
      <h2 id={titleId} className="pen-popover-title">
        {t('editor.fillOptions')}
      </h2>
      <SliderRow label={t('editor.fillTolerance')} text={String(tolerance)} min={0} max={255} step={1} value={tolerance} onChange={(v) => onChange(v, gap)} downLabel={t('editor.fillToleranceDown')} upLabel={t('editor.fillToleranceUp')} />
      <SliderRow label={t('editor.fillGap')} text={String(gap)} min={0} max={FILL_GAP_MAX} step={1} value={gap} onChange={(v) => onChange(tolerance, v)} downLabel={t('editor.fillGapDown')} upLabel={t('editor.fillGapUp')} />
    </PopoverShell>
  )
}
