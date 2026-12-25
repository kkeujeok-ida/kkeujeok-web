import { Fragment, useId, useSyncExternalStore } from 'react'
import { useI18n, type Key } from '../i18n'
import { PEN_TOOLS } from '../model/pen'
import { canDisable } from '../model/toolVisibility'
import { sharedToolbarOptions, type ToolbarOptions } from '../storage/toolbarOptions'
import { getToolsOff, subscribeToolsOff, turnTool } from '../storage/toolsOff'
import { ToolGlyph } from './library/ToolIconShapes'
import { ReceivedBrushIcon, receivedBrushes, useLibraryRecords } from './library/received'

const OTHERS = ['eraser', 'lasso', 'text', 'image', 'shape', 'fill', 'pick', 'laser', 'sticky']
const isPen = (id: string) => (PEN_TOOLS as readonly string[]).includes(id)
const nameKey = (id: string) => (isPen(id) ? `editor.tool.${id}` : id === 'pick' ? 'editor.eyedropper' : `editor.${id}`) as Key

/** The current toolbar style's tool area: in settings and in the editor's tool panel. */
export function ToolAreaChoice({ onChange }: { onChange: (next: ToolbarOptions) => void }) {
  const { t } = useI18n()
  const options = sharedToolbarOptions().read()
  return (
    <fieldset className="settings-group settings-choices">
      <legend>{t('settings.toolArea')}</legend>
      {(['inline', 'popup'] as const).map((v) => (
        <label key={v} className="option">
          <input
            type="radio"
            name="toolArea"
            value={v}
            checked={options.toolArea[options.style] === v}
            onChange={() => onChange(sharedToolbarOptions().write({ ...options, toolArea: { ...options.toolArea, [options.style]: v } }))}
          />
          <span>{t(v === 'inline' ? 'settings.toolAreaInline' : 'settings.toolAreaPopup')}</span>
        </label>
      ))}
    </fieldset>
  )
}

/** Settings: turn each pen kind and tool on or off (spec/tool-visibility.md). */
export function ToolVisibilityEditor() {
  const { t } = useI18n()
  const off = useSyncExternalStore(subscribeToolsOff, getToolsOff, getToolsOff)
  const reason = useId()
  const received = receivedBrushes(useLibraryRecords())
  return (
    <div className="settings-group tool-visibility" role="group" aria-labelledby="tool-visibility-label">
      <span id="tool-visibility-label">{t('settings.toolVisibility')}</span>
      {[...PEN_TOOLS, ...OTHERS].map((id) => {
        const on = !off.includes(id)
        const last = on && isPen(id) && !canDisable(off, id) // the only pen kind on
        return (
          <Fragment key={id}>
            {id === OTHERS[0] &&
              received.map((b) => (
                <label key={b.id} className="option">
                  <input type="checkbox" role="switch" className="switch-input" data-tool-switch={b.id} checked={!off.includes(b.id)} aria-label={b.name} onChange={(e) => turnTool(b.id, !e.target.checked)} />
                  <ReceivedBrushIcon brush={b} className="icon" />
                  <span>{b.name}</span>
                  <span className="switch-track" aria-hidden="true">
                    <span className="switch-thumb" />
                  </span>
                </label>
              ))}
            {id === OTHERS[0] && <hr />}
            <label className="option">
              {/* aria-disabled, not disabled: the keyboard still reaches the switch and hears why. */}
              <input
                type="checkbox"
                role="switch"
                className="switch-input"
                data-tool-switch={id}
                checked={on}
                aria-label={t(nameKey(id))}
                aria-disabled={last || undefined}
                aria-describedby={last ? `${reason}-${id}` : undefined}
                onChange={(e) => turnTool(id, !e.target.checked)}
              />
              <svg className="icon" viewBox={isPen(id) ? '0 0 24 36' : '0 0 24 24'} aria-hidden="true">
                <ToolGlyph id={id} />
              </svg>
              <span>{t(nameKey(id))}</span>
              <span className="switch-track" aria-hidden="true">
                <span className="switch-thumb" />
              </span>
            </label>
            {last && (
              <p id={`${reason}-${id}`} className="settings-note">
                {t('settings.toolVisibility.lastPen')}
              </p>
            )}
          </Fragment>
        )
      })}
    </div>
  )
}
