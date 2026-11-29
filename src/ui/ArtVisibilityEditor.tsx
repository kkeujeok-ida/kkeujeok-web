import { useSyncExternalStore } from 'react'
import { fmt, useI18n, type Locale } from '../i18n'
import { BACKGROUNDS } from '../model/note'
import { getToolsOff, subscribeToolsOff, turnTool } from '../storage/toolsOff'
import { userAssets } from '../storage/userAssets'
import { COVERS } from './library/CoverArt'
import { receivedImages, useLibraryRecords } from './library/received'

/** Settings: turn each page background or cover on or off (spec/tool-visibility.md). */
export function ArtVisibilityEditor({ kind }: { kind: 'paper' | 'cover' }) {
  const { t, locale } = useI18n()
  const off = useSyncExternalStore(subscribeToolsOff, getToolsOff, getToolsOff)
  const mine = useSyncExternalStore(userAssets.subscribe, () => userAssets.list(kind), () => userAssets.list(kind))
  const received = receivedImages(useLibraryRecords(), kind, mine)
  const items = [
    ...(kind === 'paper'
      ? BACKGROUNDS.filter((b) => b !== 'plain').map((b) => ({ id: b as string, name: t(`library.background.${b}`) }))
      : COVERS.map((c) => ({ id: c.id, name: c.name[locale as Locale] }))),
    ...mine.map((a, i) => ({ id: a.hash, name: fmt(t('custom.imageName'), { n: i + 1 }) })),
    ...received.map((a) => ({ id: a.hash, name: a.name })),
  ]
  return (
    <div className="settings-group tool-visibility" role="group" aria-label={t(`settings.${kind}Visibility`)}>
      {items.map(({ id, name }) => (
        <label key={id} className="option">
          <input type="checkbox" role="switch" className="switch-input" data-art-switch={`${kind}:${id}`} checked={!off.includes(`${kind}:${id}`)} aria-label={name} onChange={(e) => turnTool(`${kind}:${id}`, !e.target.checked)} />
          <span>{name}</span>
          <span className="switch-track" aria-hidden="true">
            <span className="switch-thumb" />
          </span>
        </label>
      ))}
    </div>
  )
}
