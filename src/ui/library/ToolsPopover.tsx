import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { useI18n } from '../../i18n'
import { PopoverShell } from './PopoverShell'

/** The tool bubble (tool area "open on tap"): the tools in a row, a column on a vertical bar. Arrows, Home and End move; the owner closes it. */
export function ToolsPopover({ anchor, vertical, onClose, children }: {
  anchor: HTMLElement | null // the [도구] button
  vertical: boolean
  onClose: () => void
  children: ReactNode
}) {
  const { t } = useI18n()
  const titleId = useId()
  const list = useRef<HTMLDivElement>(null)
  const items = () => [...(list.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
  const focus = (to: HTMLButtonElement) => {
    for (const b of items()) b.tabIndex = b === to ? 0 : -1
    to.focus()
  }
  useEffect(() => {
    const first = items().find((b) => b.getAttribute('aria-pressed') === 'true') ?? items()[0]
    if (first) focus(first)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on open
  }, [])
  const onKey = (e: KeyboardEvent) => {
    const all = items()
    const at = all.indexOf(e.target as HTMLButtonElement)
    const step = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : 0
    const to = e.key === 'Home' ? all[0] : e.key === 'End' ? all.at(-1) : step ? all[at + step] : undefined
    if (!step && e.key !== 'Home' && e.key !== 'End') return
    e.preventDefault()
    if (to) focus(to)
  }
  return (
    <PopoverShell anchor={anchor} tool=".toolbar-tools" onClose={onClose} labelledBy={titleId} className="pen-popover tools-popover">
      <h2 id={titleId} className="sr-only">
        {t('editor.tools')}
      </h2>
      <div ref={list} role="group" aria-labelledby={titleId} className={vertical ? 'tools-list is-vertical' : 'tools-list'} onKeyDown={onKey}>
        {children}
      </div>
    </PopoverShell>
  )
}
