import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import { useI18n } from '../../i18n'
import { getLeftHanded, subscribeLeftHanded } from '../../storage/leftHanded'

// The round "+" at the bottom right. It expands a menu holding [new folder] (with folders), [import PDF] and [new note], in the Android order (Story 18.3).
// Focus: first item when opened, back on "+" when closed by Esc, x or outside press.
export function LibraryFab({ onNewNote, onNewCanvas, onNewFolder, onImportPdf }: { onNewNote: (opener: HTMLElement | null) => void; onNewCanvas?: (opener: HTMLElement | null) => void; onNewFolder?: (opener: HTMLElement | null) => void; onImportPdf?: (opener: HTMLElement | null) => void }) {
  const { t } = useI18n()
  const lefty = useSyncExternalStore(subscribeLeftHanded, getLeftHanded, getLeftHanded)
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)

  const collapse = () => {
    setOpen(false)
    button.current?.focus()
  }

  useEffect(() => {
    if (!open) return
    menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        setOpen(false)
        button.current?.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])

  const onMenuKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const items = [...menu.current!.querySelectorAll<HTMLElement>('[role="menuitem"]')]
    const i = items.indexOf(document.activeElement as HTMLElement)
    const next = e.key === 'ArrowDown' ? (i + 1) % items.length : (i <= 0 ? items.length : i) - 1
    items[next]?.focus()
  }

  return (
    <>
      {open && <div className="fab-veil" onClick={collapse} />}
      <div className="fab" data-left-handed={lefty || undefined}>
        {open && (
          <div ref={menu} className="fab-menu" role="menu" onKeyDown={onMenuKeyDown}>
            {onNewFolder && (
              <button
                type="button"
                role="menuitem"
                className="fab-item"
                onClick={() => {
                  setOpen(false)
                  onNewFolder(button.current)
                }}
              >
                <span>{t('folder.add')}</span>
                <span className="fab-item-icon" aria-hidden="true">
                  <svg className="icon" viewBox="0 0 16 16">
                    <path d="M2 4.5h4l1.5 1.5H14v6.5H2z" stroke="currentColor" strokeWidth="1.5" fill="none" />
                  </svg>
                </span>
              </button>
            )}
            {onImportPdf && (
              <button
                type="button"
                role="menuitem"
                className="fab-item"
                onClick={() => {
                  setOpen(false)
                  onImportPdf(button.current)
                }}
              >
                <span>{t('library.importPdf')}</span>
                <span className="fab-item-icon" aria-hidden="true">
                  <svg className="icon" viewBox="0 0 16 16">
                    <path d="M3 2h7l3 3v9H3z M8 6v5 M6 9l2 2 2-2" stroke="currentColor" strokeWidth="1.5" fill="none" />
                  </svg>
                </span>
              </button>
            )}
            {onNewCanvas && (
              <button
                type="button"
                role="menuitem"
                className="fab-item"
                onClick={() => {
                  setOpen(false)
                  onNewCanvas(button.current)
                }}
              >
                <span>{t('library.newCanvas')}</span>
                <span className="fab-item-icon" aria-hidden="true">
                  <svg className="icon" viewBox="0 0 16 16">
                    <path d="M2 14l1-4 8-8 3 3-8 8z M9 4l3 3" stroke="currentColor" strokeWidth="1.5" fill="none" />
                  </svg>
                </span>
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              className="fab-item"
              onClick={() => {
                setOpen(false)
                onNewNote(button.current)
              }}
            >
              <span>{t('library.newNote')}</span>
              <span className="fab-item-icon" aria-hidden="true">
                <svg className="icon" viewBox="0 0 16 16">
                  <path d="M3 2h7l3 3v9H3z M5 8h6 M5 11h6" stroke="currentColor" strokeWidth="1.5" fill="none" />
                </svg>
              </span>
            </button>
          </div>
        )}
        <button
          ref={button}
          type="button"
          className="fab-button"
          data-tour="new-note"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={t(open ? 'library.closeMenu' : 'library.addNote')}
          onClick={() => (open ? collapse() : setOpen(true))}
        >
          <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M8 2v12M2 8h12" stroke="currentColor" strokeWidth="2" fill="none" />
          </svg>
        </button>
      </div>
    </>
  )
}
