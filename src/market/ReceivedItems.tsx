// Story 65.9: the received items of this browser and their removal (spec/market.md "Library record"). Local records
// only: no server call. Port of kkeujeok-client/lib/market/received_items.dart.
import { useEffect, useReducer, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { useI18n } from '../i18n'
import type { LibraryRecord } from '../model/marketRecord'
import { turnTool } from '../storage/toolsOff'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { ReceivedBrushIcon, receivedBrushes, useLibraryRecords } from '../ui/library/received'
import { POPUP_HISTORY } from './MyProducts'
import type { ReceiveDeps } from './receive'

/** The paper or cover image; a brush's icon (none for a tool this client does not know). */
function Picture({ record, images, alt }: { record: LibraryRecord; images: ReceiveDeps['images']; alt: string }) {
  if (record.kind === 'brush') {
    const brush = receivedBrushes([record])[0]
    return <span className="market-card-image market-card-icon">{brush && <ReceivedBrushIcon brush={brush} />}</span>
  }
  const url = images?.userUrl(record.assets[0]!)
  return url ? <img className="market-card-image" src={url} alt={alt} /> : <span className="market-card-image" />
}

interface Props {
  receive: ReceiveDeps
  /** Takes the focus when the card that had it is gone. */
  heading: RefObject<HTMLElement | null>
  notify: (text: string) => void
}

export function ReceivedItems({ receive, heading, notify }: Props) {
  const { t } = useI18n()
  const records = useLibraryRecords()
  const { images } = receive
  // A picture that was being fetched is here now.
  const [, repaint] = useReducer((n: number) => n + 1, 0)
  useEffect(() => images?.subscribe(repaint), [images])
  const [open, setOpen] = useState<string | null>(null)
  const cards = useRef(new Map<string, HTMLButtonElement>())
  const record = records.find((r) => r.productId === open)

  const close = () => {
    if (window.history.state?.marketPopup) window.history.back()
    const card = open && cards.current.get(open)
    setOpen(null)
    ;(card || heading.current)?.focus()
  }
  // A read dropped the open record (removed on another device or tab).
  useEffect(() => {
    if (open && !record) close()
  })

  async function remove({ productId, kind }: LibraryRecord) {
    // The card goes with the record: the focus must not go with it.
    if (window.history.state?.marketPopup) window.history.back()
    setOpen(null)
    heading.current?.focus()
    try {
      await receive.remove(productId)
      // A brush received again starts enabled.
      if (kind === 'brush') turnTool(productId, false)
    } catch {
      notify(t('market.failed'))
    }
  }

  return (
    <section className="market-mine" aria-label={t('market.receivedItems')}>
      {records.length === 0 && <p className="market-state">{t('market.receivedEmpty')}</p>}
      {records.length > 0 && (
        <ul className="market-grid">
          {records.map((r) => (
            <li key={r.productId}>
              <button
                ref={(el) => void (el ? cards.current.set(r.productId, el) : cards.current.delete(r.productId))}
                type="button"
                className="market-card"
                aria-label={`${r.name}, ${t(`market.upload.kind.${r.kind}`)}`}
                onClick={() => {
                  window.history.pushState(POPUP_HISTORY, '')
                  setOpen(r.productId)
                }}
              >
                <Picture record={r} images={images} alt="" />
                <span className="market-card-title">{r.name}</span>
                <span className="market-card-meta">{t(`market.upload.kind.${r.kind}`)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {record && <Popup key={record.productId} record={record} images={images} onClose={close} onRemove={() => void remove(record)} />}
    </section>
  )
}

// Modal, focus trapped; ×, outside click, Esc and back close it.
function Popup({ record, images, onClose, onRemove }: { record: LibraryRecord; images: ReceiveDeps['images']; onClose: () => void; onRemove: () => void }) {
  const { t } = useI18n()
  const [asking, setAsking] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const x = useRef<HTMLButtonElement>(null)
  const remove = useRef<HTMLButtonElement>(null)
  useEffect(() => x.current?.focus(), [])
  useEffect(() => {
    window.addEventListener('popstate', onClose)
    return () => window.removeEventListener('popstate', onClose)
  })
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    } else if (e.key === 'Tab') {
      const items = [...box.current!.querySelectorAll<HTMLElement>('button')]
      const [from, to] = e.shiftKey ? [items[0], items.at(-1)] : [items.at(-1), items[0]]
      if (document.activeElement !== from) return
      e.preventDefault()
      to?.focus()
    }
  }
  return (
    <>
      <div
        className="dialog-scrim market-popup-scrim"
        onKeyDown={onKeyDown}
        onMouseDown={(e) => {
          if (e.target !== e.currentTarget) return
          e.preventDefault()
          onClose()
        }}
      >
        <div ref={box} className="market-popup" role="dialog" aria-modal="true" aria-labelledby="market-received-title">
          <div className="market-popup-head">
            <h2 id="market-received-title" className="dialog-title">
              {record.name}
            </h2>
            <button ref={x} type="button" className="btn btn-icon" aria-label={t('market.upload.close')} onClick={onClose}>
              <span aria-hidden="true">×</span>
            </button>
          </div>
          <div className="market-detail">
            <div className="market-gallery">
              <Picture record={record} images={images} alt={record.name} />
            </div>
            <div className="market-info">
              <p>{t(`market.upload.kind.${record.kind}`)}</p>
              <div className="market-choices">
                <button ref={remove} type="button" className="btn btn-outlined" onClick={() => setAsking(true)}>
                  {t('market.remove')}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
      {asking && (
        <ConfirmDialog
          body={t('market.removeBody')}
          confirmLabel={t('market.remove')}
          cancelLabel={t('library.cancel')}
          destructive
          onConfirm={onRemove}
          onCancel={() => {
            setAsking(false)
            remove.current?.focus()
          }}
        />
      )}
    </>
  )
}
