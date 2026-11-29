// Story 65.9: the received items of this browser and their removal (spec/market.md "Library record"). Local records
// only: no server call. Port of kkeujeok-client/lib/market/received_items.dart.
import { useEffect, useReducer, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { useI18n } from '../i18n'
import type { LibraryRecord } from '../model/marketRecord'
import { browserPdfjs } from '../model/pdfParse'
import { openNoteStore } from '../storage/noteStore'
import { turnTool } from '../storage/toolsOff'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { ReceivedBrushIcon, receivedBrushes, useLibraryRecords } from '../ui/library/received'
import { noteHref } from '../ui/library/NoteEditor'
import { detectEditedBy } from '../ui/library/useLibrary'
import { noteFromDiary, renderCover } from './diaryNote'
import { parseToolIcon } from '../model/toolIcon'
import { iconText } from '../model/userIcon'
import { IconPreview } from '../ui/library/ToolIconShapes'
import { POPUP_HISTORY } from './MyProducts'
import { MarketError, type MarketApi } from './api'
import { latestVersions, receiveErrorKey, updateOnce, type ReceiveDeps } from './receive'

/** The cover page (else the first) of a received diary, read from this browser. */
function DiaryPicture({ record, asset, alt }: { record: LibraryRecord; asset: ReceiveDeps['asset']; alt: string }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    let live = true
    void (async () => {
      const bytes = await asset?.(record.assets[0]!)
      if (!bytes) return
      const jpeg = await renderCover(bytes, record.cover ?? 0, browserPdfjs)
      if (live && jpeg) setUrl(URL.createObjectURL(new Blob([jpeg as BlobPart], { type: 'image/jpeg' })))
    })().catch(() => {})
    return () => void (live = false)
  }, [record.productId, record.version, asset])
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url])
  return url ? <img className="market-card-image" src={url} alt={alt} /> : <span className="market-card-image" />
}

/** The paper or cover image; a brush's icon (none for a tool this client does not know); a diary's page. */
function Picture({ record, images, asset, alt }: { record: LibraryRecord; images: ReceiveDeps['images']; asset: ReceiveDeps['asset']; alt: string }) {
  if (record.kind === 'diary') return <DiaryPicture record={record} asset={asset} alt={alt} />
  if (record.kind === 'brush') {
    const brush = receivedBrushes([record])[0]
    return <span className="market-card-image market-card-icon">{brush && <ReceivedBrushIcon brush={brush} />}</span>
  }
  if (record.kind === 'iconpack') {
    // The first icon that may be drawn stands for the pack.
    const icon = (record.icons ?? []).map((e) => parseToolIcon(iconText(e.svg))).find((x) => x !== null)
    return <span className="market-card-image market-card-icon">{icon && <IconPreview icon={icon} />}</span>
  }
  const url = images?.userUrl(record.assets[0]!)
  return url ? <img className="market-card-image" src={url} alt={alt} /> : <span className="market-card-image" />
}

interface Props {
  receive: ReceiveDeps
  /** Absent until the market is ready: no version check, the list works without it. */
  api?: MarketApi | undefined
  /** Takes the focus when the card that had it is gone. */
  heading: RefObject<HTMLElement | null>
  notify: (text: string) => void
}

export function ReceivedItems({ receive, api, heading, notify }: Props) {
  const { t } = useI18n()
  const records = useLibraryRecords()
  const { images, asset } = receive
  // A picture that was being fetched is here now.
  const [, repaint] = useReducer((n: number) => n + 1, 0)
  useEffect(() => images?.subscribe(repaint), [images])
  const [open, setOpen] = useState<string | null>(null)
  const cards = useRef(new Map<string, HTMLButtonElement>())
  const creating = useRef(false)
  const record = records.find((r) => r.productId === open)
  const [latest, setLatest] = useState<Record<string, number>>({})
  const ids = records.map((r) => r.productId).join()
  useEffect(() => {
    if (!api || !ids) return
    let live = true
    void latestVersions(api, ids.split(',')).then((v) => live && setLatest(v))
    return () => void (live = false)
  }, [api, ids])
  const newer = (r: LibraryRecord) => !!api && latest[r.productId]! > r.version

  /** Resolves with the error code, or ''. */
  async function update(r: LibraryRecord) {
    try {
      await updateOnce(api!, r, receive)
      notify(t('market.updated'))
      return ''
    } catch (e) {
      const code = e instanceof MarketError ? e.code : 'failed'
      if (code === 'notFound') setLatest(({ [r.productId]: _gone, ...rest }) => rest)
      notify(t(receiveErrorKey(code)))
      return code
    }
  }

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

  async function newNote(r: LibraryRecord) {
    if (creating.current || !receive.asset) return
    creating.current = true
    try {
      const made = await noteFromDiary(r, {
        asset: receive.asset,
        assets: receive.assets,
        write: (note) => openNoteStore(undefined, { getAccount: receive.account }).writeNote(note),
        editedBy: detectEditedBy(),
        ...(receive.pdfjs && { load: receive.pdfjs }),
      })
      if ('error' in made) return notify(t('market.diary.noFile'))
      // Closed or left while the note was made: it is saved, the person stays where they are.
      if (!window.history.state?.marketPopup) return
      // The popup's history entry becomes the note's.
      window.location.replace(noteHref(made.noteId))
    } catch {
      notify(t('market.failed'))
    } finally {
      creating.current = false
    }
  }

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
                aria-label={[r.name, t(`market.upload.kind.${r.kind}`), ...(newer(r) ? [t('market.newVersion')] : [])].join(', ')}
                onClick={() => {
                  window.history.pushState(POPUP_HISTORY, '')
                  setOpen(r.productId)
                }}
              >
                <Picture record={r} images={images} asset={asset} alt="" />
                <span className="market-card-title">{r.name}</span>
                <span className="market-card-meta">{t(`market.upload.kind.${r.kind}`)}</span>
                {newer(r) && <span className="market-new">{t('market.newVersion')}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {record && <Popup key={record.productId} record={record} images={images} asset={asset} onNewNote={() => newNote(record)} onUpdate={newer(record) ? () => update(record) : undefined} onClose={close} onRemove={() => void remove(record)} />}
    </section>
  )
}

// Modal, focus trapped; ×, outside click, Esc and back close it.
function Popup({ record, images, asset, onNewNote, onUpdate, onClose, onRemove }: { record: LibraryRecord; images: ReceiveDeps['images']; asset: ReceiveDeps['asset']; onNewNote: () => Promise<void>; onUpdate: (() => Promise<string>) | undefined; onClose: () => void; onRemove: () => void }) {
  const { t } = useI18n()
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [updating, setUpdating] = useState(false)
  const [failed, setFailed] = useState('')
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
              <Picture record={record} images={images} asset={asset} alt={record.name} />
            </div>
            <div className="market-info">
              <p>{t(`market.upload.kind.${record.kind}`)}</p>
              {onUpdate && <p className="market-new">{t('market.newVersion')}</p>}
              {failed && (
                <p role="alert" className="dialog-error">
                  {t(receiveErrorKey(failed))}
                </p>
              )}
              <div className="market-choices">
                {onUpdate && (
                  <button
                    type="button"
                    className="btn btn-primary market-update"
                    aria-disabled={updating}
                    aria-busy={updating}
                    onClick={() => {
                      if (updating) return
                      setUpdating(true)
                      setFailed('')
                      void onUpdate().then((code) => {
                        if (!code) x.current?.focus() // the pressed button goes away
                        setFailed(code)
                        setUpdating(false)
                      })
                    }}
                  >
                    {t(updating ? 'market.updating' : 'market.update')}
                  </button>
                )}
                {record.kind === 'diary' && (
                  <button type="button" className="btn btn-primary" aria-disabled={busy} aria-busy={busy} onClick={() => !busy && (setBusy(true), void onNewNote().finally(() => setBusy(false)))}>
                    {t(busy ? 'market.diary.creating' : 'market.diary.newNote')}
                  </button>
                )}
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
