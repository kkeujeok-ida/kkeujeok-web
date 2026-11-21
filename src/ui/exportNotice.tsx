// Story 55.3: an export is saved by the browser first; sharing is the notice's own button, shown only where
// the browser can share files (spec/export.md "Save to the device, then share").
import { useEffect, useSyncExternalStore } from 'react'
import { fmt, useI18n } from '../i18n'
import { downloadBlob } from './download'

const SHOWN_MS = 8000 // longer than a plain snackbar: it holds a button

type Notice = { name: string; file: File; failed: boolean } | null
let notice: Notice = null
const listeners = new Set<() => void>()
const set = (n: Notice) => {
  notice = n
  listeners.forEach((f) => f())
}

/** Whether this browser can hand `file` to the system share sheet. */
export const canShareFile = (file: File): boolean => {
  try {
    return typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })
  } catch {
    return false
  }
}

/** Saves `data` through the browser's download, then announces it (with [공유] where the browser can share it). */
export function saveExport(name: string, data: BlobPart, type: string): void {
  const file = new File([data], name, { type })
  try {
    downloadBlob(name, data, type)
    set({ name, file, failed: false })
  } catch {
    set({ name, file, failed: true })
  }
}

export function ExportNotice() {
  const { t } = useI18n()
  const n = useSyncExternalStore(
    (f) => (listeners.add(f), () => void listeners.delete(f)),
    () => notice,
    () => null,
  )
  useEffect(() => {
    if (!n) return
    const id = setTimeout(() => set(null), SHOWN_MS)
    return () => clearTimeout(id)
  }, [n])
  if (!n) return null
  return (
    <div className="snackbar export-notice" role="status">
      {n.failed ? t('export.saveFailed') : fmt(t('export.saved'), { name: n.name })}
      {!n.failed && canShareFile(n.file) && (
        <button
          type="button"
          className="btn"
          onClick={() => {
            // A cancelled or failed share changes nothing: the file is already saved.
            void navigator.share({ files: [n.file], title: n.name }).catch(() => {})
          }}
        >
          {t('export.share')}
        </button>
      )}
    </div>
  )
}
