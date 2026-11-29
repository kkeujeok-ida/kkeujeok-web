// Settings: add and remove icon files and choose the icon of each tool (spec/usericon.md).
import { useRef, useState } from 'react'
import type { Auth } from '../drive/auth'
import { fmt, useI18n, type Key } from '../i18n'
import { PEN_TOOLS } from '../model/pen'
import type { ToolIcon } from '../model/toolIcon'
import { toolIcon } from '../model/toolIcons'
import { fitsViewBox, iconText, userIconAdd, userIconSet, type CatalogIcon } from '../model/userIcon'
import { openNoteDb } from '../storage/noteDb'
import { createSyncDeviceStore } from '../storage/syncDevice'
import { sharedUserIcons, type UserIcon } from '../storage/userIconStore'
import { ConfirmDialog } from './ConfirmDialog'
import { IconPreview } from './library/ToolIconShapes'
import { useIconState } from './library/userIcons'

const TOOL_IDS = [...PEN_TOOLS, 'eraser', 'eraser-partial', 'shapes', 'shape-triangle', 'shape-rect', 'shape-circle', 'ruler']
const toolKey = (id: string) => ((PEN_TOOLS as readonly string[]).includes(id) ? `editor.tool.${id}` : `icons.tool.${id}`) as Key

export function UserIconsEditor({ auth }: { auth: Auth }) {
  const { t } = useI18n()
  const { catalog, tools } = useIconState()
  const [errors, setErrors] = useState<string[]>([])
  const [removing, setRemoving] = useState<CatalogIcon | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  const mine = catalog.filter((c) => c.productId === null)
  const label = (c: CatalogIcon, at: number) => c.name || fmt(t('icons.unnamed'), { n: at + 1 })

  /** The `sub` the browser's data belongs to, tagging a fresh browser with the signed-in account. */
  async function account(): Promise<string> {
    const a = auth.getState().account
    if (!a || !(await createSyncDeviceStore(openNoteDb()).adoptAccount(a.sub, a.email))) throw new Error('no account')
    return a.sub
  }
  const failed = () => setErrors([t('icons.saveFailed')])

  async function add(files: File[]) {
    const bad: string[] = []
    const icons: UserIcon[] = []
    for (const f of files) {
      let svg: string
      try {
        svg = iconText(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await f.arrayBuffer()))
      } catch {
        bad.push(`${f.name}: ${t('icons.error.notXml')}`)
        continue
      }
      const r = await userIconAdd({ svg, existing: [] })
      if (r.ok) icons.push({ sha256: r.sha256, svg })
      else bad.push(`${f.name}: ${t(`icons.error.${r.code}` as Key)}`)
    }
    setErrors(bad)
    if (icons.length) await sharedUserIcons().add(icons, await account())
  }

  async function assign(tool: string, hash: string | null) {
    const icon: ToolIcon | null = catalog.find((c) => c.sha256 === hash)?.icon ?? null
    const sub = await account()
    await sharedUserIcons().assign((now) => {
      const r = userIconSet({ tools: now, tool, icon: hash, toolViewBox: toolIcon(tool).viewBox, iconViewBox: icon?.viewBox ?? null, now: new Date().toISOString() })
      return r.ok ? r.tools : null
    }, sub)
  }

  return (
    <div className="settings-group user-icons">
      <input
        ref={file}
        type="file"
        accept=".svg,image/svg+xml"
        multiple
        hidden
        onChange={(e) => {
          void add([...(e.target.files ?? [])]).catch(failed)
          e.target.value = ''
        }}
      />
      <button ref={addButton} type="button" className="btn btn-outlined" onClick={() => file.current?.click()}>
        {t('icons.add')}
      </button>
      {errors.length > 0 && (
        <div role="alert" className="dialog-error">
          {errors.map((e, i) => (
            <p key={i}>{e}</p>
          ))}
        </div>
      )}
      <ul className="market-choices">
        {mine.map((c, i) => (
          <li key={c.sha256} className="market-choice">
            <IconPreview icon={c.icon} />
            <span>{label(c, i)}</span>
            <button type="button" className="btn btn-icon" aria-label={fmt(t('icons.remove'), { name: label(c, i) })} onClick={() => setRemoving(c)}>
              <span aria-hidden="true">×</span>
            </button>
          </li>
        ))}
      </ul>
      {TOOL_IDS.map((id) => {
        const choices = catalog.filter((c) => fitsViewBox(c.icon, toolIcon(id).viewBox))
        const chosen = choices.find((c) => c.sha256 === tools[id]?.icon)?.sha256 ?? null
        return (
          <fieldset key={id}>
            <legend>{t(toolKey(id))}</legend>
            <div className="market-choices">
              <label className="market-choice">
                <input type="radio" name={`icon-${id}`} checked={chosen === null} onChange={() => void assign(id, null).catch(failed)} />
                <IconPreview icon={toolIcon(id)} />
                <span>{t('icons.builtIn')}</span>
              </label>
              {choices.map((c, i) => (
                <label key={c.sha256} className="market-choice" title={label(c, i)}>
                  <input type="radio" name={`icon-${id}`} aria-label={label(c, i)} checked={chosen === c.sha256} onChange={() => void assign(id, c.sha256).catch(failed)} />
                  <IconPreview icon={c.icon} />
                </label>
              ))}
            </div>
          </fieldset>
        )
      })}
      {removing && (
        <ConfirmDialog
          body={t('icons.removeBody')}
          confirmLabel={t('market.remove')}
          cancelLabel={t('library.cancel')}
          destructive
          onConfirm={() => {
            const hash = removing.sha256
            setRemoving(null)
            addButton.current?.focus()
            void account()
              .then((sub) => sharedUserIcons().remove(hash, sub))
              .catch(failed)
          }}
          onCancel={() => setRemoving(null)}
        />
      )}
    </div>
  )
}
