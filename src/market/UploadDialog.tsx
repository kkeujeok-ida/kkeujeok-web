// Story 64.10: the upload popup (spec/market.md `POST /v1/products`). Everything entered stays through a
// failure, and one popup keeps one `productId`, so a retry cannot make a second product.
import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import { fmt, useI18n, type Key } from '../i18n'
import { newId } from '../model/ids'
import { sharedBrushPresets } from '../storage/brushPresets'
import { userAssets } from '../storage/userAssets'
import { sharedAssetStore } from '../sync/imageWiring'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { MarketError, type MarketApi } from './api'
import type { MarketIdentity } from './identity'
import { shrinkPhoto } from './photos'
import { SignInButton } from './SignInButton'
import { pickedItem, presetItem, userItem, type Item, type ItemError, type Kind } from './sources'
import { marketText } from './validation'

/** The history entry of the open popup. */
export const UPLOAD_HISTORY = { marketUpload: true }

const KINDS: Kind[] = ['brush', 'paper', 'cover']
const MAX_PHOTOS = 5
const MAX_DESCRIPTION = 1000

// The brush file codes have their words already.
const BRUSH_CODES = ['notGzip', 'notJson', 'wrongFormat', 'unsupportedVersion', 'badTool', 'badName', 'badBrush', 'badAssets', 'tooManyAssets', 'assetMissing', 'hashMismatch', 'assetRejected']
const OWN_CODES = ['tooLarge', 'badIcon', 'unsupported', 'tooSmall', 'tooManyPixels', 'notOnDevice', 'badPhoto', 'badPhotoCount', 'badTitle', 'badDescription', 'rightsRequired', 'blocked', 'serviceFull', 'userQuotaExceeded', 'termsRequired', 'nicknameRequired', 'accountChanged', 'productIdTaken']
/** The screen behind the popup is out of date after these. */
const STALE = ['termsRequired', 'nicknameRequired', 'accountChanged', 'blocked']

export function uploadErrorKey(code: string): Key {
  if (BRUSH_CODES.includes(code)) return `editor.brush.file.err.${code}` as Key
  if (OWN_CODES.includes(code)) return `market.error.${code}` as Key
  if (code === 'rateLimited') return 'market.error.uploadRateLimited'
  if (code === 'offline') return 'market.offline'
  if (code === 'signedOut') return 'market.signInAgain'
  return 'market.failed'
}

function Thumb({ source, alt }: { source: Blob | string; alt: string }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    let made = ''
    let gone = false
    void (async () => {
      const blob = typeof source === 'string' ? await sharedAssetStore().get(source).then((r) => r && new Blob([r.bytes as BlobPart])) : source
      if (blob && !gone) setUrl((made = URL.createObjectURL(blob)))
    })().catch(() => {})
    return () => {
      gone = true
      if (made) URL.revokeObjectURL(made)
    }
  }, [source])
  return url ? <img className="market-thumb" src={url} alt={alt} /> : <span className="market-thumb" role="img" aria-label={alt} />
}

interface Props {
  api: MarketApi
  identity: MarketIdentity
  /** `unapplied`: an earlier send had been published, so the later changes are not in it. */
  onDone: (unapplied: boolean) => void
  /** `stale`: the screen behind must load again. */
  onClose: (stale?: boolean) => void
}

export function UploadDialog({ api, identity, onDone, onClose }: Props) {
  const { t } = useI18n()
  const [kind, setKind] = useState<Kind>('brush')
  const [presets] = useState(() => sharedBrushPresets().read())
  /** The chosen preset id, image hash or `file`; `item` is its checked bytes. */
  const [choice, setChoice] = useState('')
  const [item, setItem] = useState<Item | null>(null)
  const [itemError, setItemError] = useState<ItemError | null>(null)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [photos, setPhotos] = useState<{ id: string; blob: Blob }[]>([])
  const [photoError, setPhotoError] = useState('')
  const [shrinking, setShrinking] = useState(0)
  const [rights, setRights] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ code: string; field?: string | undefined } | null>(null)
  const [asking, setAsking] = useState(false)
  const productId = useRef(newId())
  /** What the first send under this id carried. */
  const firstSent = useRef<unknown[] | null>(null)
  const submitButton = useRef<HTMLButtonElement>(null)
  const addPhotoButton = useRef<HTMLButtonElement>(null)
  const stale = useRef(false)
  const pick = useRef(0) // only the newest choice of item counts
  const box = useRef<HTMLFormElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const photoInput = useRef<HTMLInputElement>(null)
  const askedFrom = useRef<Element | null>(null)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    box.current?.querySelector<HTMLInputElement>('input:checked')?.focus()
    return () => void (alive.current = false)
  }, [])
  const token = useSyncExternalStore(identity.subscribe, identity.getToken)
  const needsSignIn = error?.code === 'signedOut' && !token

  const dirty = choice !== '' || title !== '' || description !== '' || photos.length > 0 || shrinking > 0 || rights
  const close = () => onClose(stale.current)
  const requestClose = () => {
    if (!dirty) return close()
    askedFrom.current = document.activeElement
    setAsking(true)
  }
  const keep = () => {
    setAsking(false)
    ;(askedFrom.current as HTMLElement | null)?.focus()
  }
  useEffect(() => {
    // The browser's back has already left the popup's entry: put it back while we ask.
    const onPop = () => {
      if (dirty) window.history.pushState(UPLOAD_HISTORY, '')
      if (!asking) requestClose()
    }
    // A reload or a closed tab asks too.
    const onUnload = (e: Event) => {
      if (dirty) e.preventDefault()
    }
    window.addEventListener('popstate', onPop)
    window.addEventListener('beforeunload', onUnload)
    return () => {
      window.removeEventListener('popstate', onPop)
      window.removeEventListener('beforeunload', onUnload)
    }
  })

  const changeKind = (next: Kind) => {
    pick.current++
    setKind(next)
    setChoice('')
    setItem(null)
    setItemError(null)
    setError(null)
  }
  async function choose(next: string, make: () => Promise<Item | ItemError>) {
    const mine = ++pick.current
    setChoice(next)
    setItem(null)
    setItemError(null)
    setError(null)
    const r = await make().catch(() => ({ error: 'failed' }))
    if (mine !== pick.current || !alive.current) return
    if ('error' in r) setItemError(r)
    else setItem(r)
  }
  async function addPhotos(files: File[]) {
    setPhotoError('')
    setError(null)
    const room = MAX_PHOTOS - photos.length - shrinking
    if (files.length > room) setPhotoError('badPhotoCount')
    const taken = files.slice(0, Math.max(0, room))
    setShrinking((n) => n + taken.length)
    for (const f of taken) {
      const blob = await shrinkPhoto(f).catch(() => null)
      if (!alive.current) return
      setShrinking((n) => n - 1)
      if (blob) setPhotos((list) => [...list, { id: newId(), blob }])
      else setPhotoError('badPhoto')
    }
  }

  const ready = item !== null && title.trim() !== '' && photos.length > 0 && shrinking === 0 && rights
  async function publish() {
    if (!ready || busy) return
    const name = marketText({ fn: 'title', value: title })
    if (!name.ok) return setError({ code: name.error })
    const text = marketText({ fn: 'description', value: description })
    if (!text.ok) return setError({ code: text.error })
    const sending = [kind, item.file, name.value, text.value, ...photos.map((p) => p.blob)]
    const first = (firstSent.current ??= sending)
    const changed = first.length !== sending.length || first.some((v, i) => v !== sending[i])
    submitButton.current?.focus() // the fields are disabled next: focus inside them would fall out of the popup
    setBusy(true)
    setError(null)
    try {
      const { existing } = await api.upload({ productId: productId.current, kind, title: name.value, description: text.value, rightsConfirmed: rights, ...item, photos: photos.map((p) => p.blob) })
      if (alive.current) onDone(existing && changed)
    } catch (e) {
      if (!alive.current) return
      const code = e instanceof MarketError ? e.code : 'failed'
      if (code === 'productIdTaken') {
        productId.current = newId() // that id can never succeed
        firstSent.current = null
      }
      if (STALE.includes(code)) stale.current = true
      setError({ code, field: e instanceof MarketError ? e.field : undefined })
      setBusy(false)
    }
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      requestClose()
    } else if (e.key === 'Tab') {
      // Inside, the browser's own order (a radio group is one stop); only the two ends wrap.
      const items = [...box.current!.querySelectorAll<HTMLElement>('input:not([type="file"]), textarea, button, iframe, [role="button"]')].filter((el) => !el.matches(':disabled'))
      const [from, to] = e.shiftKey ? [items[0], items.at(-1)] : [items.at(-1), items[0]]
      if (document.activeElement !== from) return
      e.preventDefault()
      to?.focus()
    }
  }

  const words = (r: ItemError) => t(uploadErrorKey(r.error)) + (r.error === 'assetRejected' && r.reason ? ` (${t(`editor.brush.import.${r.reason}` as Key)})` : '')
  const appItems =
    kind === 'brush'
      ? presets.map((p) => ({ id: p.id, label: p.name, hash: '', make: () => presetItem(p, sharedAssetStore()) }))
      : userAssets.list(kind).map((a, i) => ({ id: a.hash, label: fmt(t('custom.imageName'), { n: i + 1 }), hash: a.hash, make: () => userItem(kind, a, sharedAssetStore()) }))

  return (
    <>
      <div
        className="dialog-scrim market-popup-scrim"
        onKeyDown={onKeyDown}
        onMouseDown={(e) => {
          if (e.target !== e.currentTarget) return
          e.preventDefault() // the focus stays inside the popup
          requestClose()
        }}
      >
        <form ref={box} className="market-popup" role="dialog" aria-modal="true" aria-labelledby="market-upload-title" onSubmit={(e) => (e.preventDefault(), void publish())}>
          <div className="market-popup-head">
            <h2 id="market-upload-title" className="dialog-title">
              {t('market.upload')}
            </h2>
            <button type="button" className="btn" aria-label={t('market.upload.close')} onClick={requestClose}>
              <span aria-hidden="true">×</span>
            </button>
          </div>
          <fieldset className="market-fields" disabled={busy}>
            <fieldset>
              <legend>{t('market.upload.kind')}</legend>
              <div className="market-choices">
                {KINDS.map((k) => (
                  <label key={k} className="market-choice">
                    <input type="radio" name="market-kind" checked={kind === k} onChange={() => changeKind(k)} />
                    {t(`market.upload.kind.${k}`)}
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend>{t('market.upload.item')}</legend>
              <div className="market-choices">
                {appItems.map((a) => (
                  <label key={a.id} className="market-choice">
                    <input type="radio" name="market-item" checked={choice === a.id} onChange={() => void choose(a.id, a.make)} />
                    {a.hash && <Thumb source={a.hash} alt="" />}
                    {a.label}
                  </label>
                ))}
                {appItems.length === 0 && <span>{t('market.upload.noItems')}</span>}
                <input
                  ref={fileInput}
                  type="file"
                  className="market-file"
                  accept={kind === 'brush' ? '.kkjbrush' : 'image/png,image/jpeg'}
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (f) void choose('file', () => pickedItem(kind, f))
                    e.target.value = ''
                  }}
                />
                <button type="button" className="btn" onClick={() => fileInput.current?.click()}>
                  {t('market.upload.pickFile')}
                </button>
              </div>
              {choice === 'file' && item && <p>{fmt(t('market.upload.picked'), { name: item.fileName })}</p>}
              <div aria-live="polite" className="dialog-error">
                {itemError && words(itemError)}
              </div>
            </fieldset>
            <label className="field">
              <span>{t('market.upload.name')}</span>
              <input className="field-input market-title-input" value={title} required autoComplete="off" onChange={(e) => (setTitle(e.target.value), setError(null))} />
            </label>
            <label className="field">
              <span>{t('market.upload.description')}</span>
              <textarea
                className="field-input"
                value={description}
                onChange={(e) => {
                  // Counted in code points, as the server does (maxLength counts UTF-16 units).
                  setDescription([...e.target.value].slice(0, MAX_DESCRIPTION).join(''))
                  setError(null)
                }}
              />
            </label>
            <fieldset>
              <legend>{t('market.upload.photos')}</legend>
              <div className="market-choices">
                {photos.map((p, i) => (
                  <span key={p.id} className="market-choice">
                    <Thumb source={p.blob} alt={fmt(t('market.upload.photoAlt'), { title, n: i + 1, m: photos.length })} />
                    <button type="button" className="btn" aria-label={fmt(t('market.upload.removePhoto'), { n: i + 1 })} onClick={() => (addPhotoButton.current?.focus(), setPhotos(photos.filter((x) => x !== p)), setPhotoError(''))}>
                      <span aria-hidden="true">×</span>
                    </button>
                  </span>
                ))}
                <input
                  ref={photoInput}
                  type="file"
                  className="market-photo-files"
                  accept="image/png,image/jpeg"
                  multiple
                  hidden
                  onChange={(e) => {
                    void addPhotos([...(e.target.files ?? [])])
                    e.target.value = ''
                  }}
                />
                {/* Not removed when full: it may hold the focus. */}
                <button
                  ref={addPhotoButton}
                  type="button"
                  className="btn market-add-photo"
                  aria-disabled={photos.length >= MAX_PHOTOS}
                  onClick={() => photos.length < MAX_PHOTOS && photoInput.current?.click()}
                >
                  {t('market.upload.addPhoto')}
                </button>
              </div>
              <div aria-live="polite">
                {shrinking > 0 && t('market.upload.preparing')}
                {photoError && <div className="dialog-error">{t(uploadErrorKey(photoError))}</div>}
              </div>
            </fieldset>
            <label className="market-choice">
              <input type="checkbox" checked={rights} onChange={(e) => (setRights(e.target.checked), setError(null))} />
              {t('market.upload.rights')}
            </label>
          </fieldset>
          <div role="alert" className="dialog-error">
            {error &&
              (error.code !== 'signedOut' || needsSignIn) &&
              (error.field === 'photos' ? fmt(t('market.upload.photoError'), { message: t(uploadErrorKey(error.code)) }) : t(uploadErrorKey(error.code)))}
          </div>
          {needsSignIn && <SignInButton identity={identity} />}
          <div role="status">
            {busy && (
              <>
                {t('market.upload.publishing')} <progress aria-label={t('market.upload.publishing')} />
              </>
            )}
          </div>
          <button ref={submitButton} type="submit" className="btn btn-primary" aria-disabled={!ready || busy} aria-busy={busy}>
            {t('market.upload.publish')}
          </button>
        </form>
      </div>
      {asking && (
        <ConfirmDialog
          body={t(busy ? 'market.upload.discardBusy' : 'market.upload.discard')}
          confirmLabel={t('market.upload.close')}
          cancelLabel={t('market.upload.keep')}
          onConfirm={close}
          onCancel={keep}
        />
      )}
    </>
  )
}
