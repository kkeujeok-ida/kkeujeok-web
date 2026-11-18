// Story 33.7: the canvas PNG export dialog (1x only; the ground is included by default); the file goes out as a download.
import { useEffect, useState } from 'react'
import { useI18n } from '../../i18n'
import type { Note } from '../../model/note'
import type { WriterMessage } from './writer'

export function CanvasPngDialog({ note, onMessage, onClose }: { note: Note; onMessage: (k: WriterMessage) => void; onClose: () => void }) {
  const { t } = useI18n()
  const [withBg, setWithBg] = useState(true)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onClose()
    document.addEventListener('keydown', k)
    return () => document.removeEventListener('keydown', k)
  }, [busy, onClose])
  const start = async () => {
    if (busy) return
    setBusy(true)
    try {
      const { exportCanvasPng, CanvasExportTooLarge } = await import('../../export/canvasPng')
      try {
        await exportCanvasPng(note, withBg)
      } catch (e) {
        onMessage(e instanceof CanvasExportTooLarge ? 'exportPngTooLarge' : 'exportPngFailed')
      }
    } catch {
      onMessage('exportPngFailed')
    }
    onClose()
  }
  return (
    <div className="dialog-scrim" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={t('export.png.title')}>
        <h2 className="dialog-title">{t('export.png.title')}</h2>
        <fieldset className="settings-group">
          <label className="option">
            <input type="checkbox" role="switch" autoFocus checked={withBg} onChange={(e) => setWithBg(e.target.checked)} />
            {t('export.png.background')}
          </label>
        </fieldset>
        <div className="dialog-actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            {t('dialog.cancel')}
          </button>
          <button type="button" className="btn btn-primary" aria-disabled={busy} onClick={() => void start()}>
            {t('export.start')}
          </button>
        </div>
      </div>
    </div>
  )
}
