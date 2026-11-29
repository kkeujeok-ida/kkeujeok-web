// Story 64.10: the upload popup (spec/market.md `POST /v1/products`). Everything entered stays through a
// failure, and one popup keeps one `productId`, so a retry cannot make a second product.
// Story 64.12: with `edit`, the same popup changes title, description and photos (`PATCH`).
import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import { fmt, useI18n, type Key } from '../i18n'
import { newId } from '../model/ids'
import { sharedBrushPresets } from '../storage/brushPresets'
import { userAssets } from '../storage/userAssets'
import { sharedAssetStore } from '../sync/imageWiring'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { IconPreview } from '../ui/library/ToolIconShapes'
import { DiaryPages } from './DiaryPages'
import { deleteDraft, readDraft, writeDraft } from './draft'
import { MarketError, type MarketApi, type Product, type ProductPatch } from './api'
import type { MarketIdentity } from './identity'
import { shrinkPhoto } from './photos'
import { SignInButton } from './SignInButton'
import { useIconState } from '../ui/library/userIcons'
import { iconsItem, pickedItem, presetItem, userItem, type Item, type ItemError, type Kind } from './sources'
import { marketText, type DiaryMarks } from './validation'

/** The history entry of the open popup. */
export const UPLOAD_HISTORY = { marketUpload: true }

export interface Edit {
  product: Product
  /** The history entry to restore when back is refused. */
  history: object
  /** `unapplied`: an earlier send of a new file had been published, so the later changes are not in it. */
  onSaved: (product: Product, unapplied?: boolean) => void
  /** Replaces the product's file (a new version) instead of editing title, description and photos. */
  file?: boolean
  /** The product is no longer there. */
  onGone: () => void
  /** `badRequest`: the product may have changed since the list was read (a stale `photoId`). */
  onRejected: () => void
}

const KINDS: Kind[] = ['brush', 'paper', 'cover', 'diary', 'iconpack']
const NO_MARKS: DiaryMarks = { cover: null, papers: [] }
const DIARY_CODES = ['notPdf', 'encrypted', 'corrupt', 'tooManyPages', 'pageOutOfRange', 'pageDuplicate', 'pageOrder']
const MAX_PHOTOS = 5
const MAX_DESCRIPTION = 1000

// The brush file codes have their words already.
const BRUSH_CODES = ['notGzip', 'notJson', 'wrongFormat', 'unsupportedVersion', 'badTool', 'badName', 'badBrush', 'badAssets', 'tooManyAssets', 'assetMissing', 'hashMismatch', 'assetRejected']
const OWN_CODES = ['tooLarge', 'badIcon', 'unsupported', 'tooSmall', 'tooManyPixels', 'notOnDevice', 'badPhoto', 'badPhotoCount', 'badTitle', 'badDescription', 'rightsRequired', 'blocked', 'serviceFull', 'userQuotaExceeded', 'termsRequired', 'nicknameRequired', 'accountChanged', 'productIdTaken']
/** After these the product may have been created: the answer did not say. */
const UNKNOWN_OUTCOME = ['offline', 'unreachable', 'failed']
/** The screen behind the popup is out of date after these. */
const STALE = ['termsRequired', 'nicknameRequired', 'accountChanged', 'blocked']

const ICONPACK_CODES = ['tooLarge', 'notJson', 'wrongFormat', 'unsupportedVersion', 'badIconCount', 'badName', 'badIcon']

export function uploadErrorKey(code: string, kind?: string): Key {
  // Icon packs share code names with brushes, with other words.
  if (code === 'badIconCount' || (kind === 'iconpack' && ICONPACK_CODES.includes(code))) return `market.error.iconpack.${code}` as Key
  if (BRUSH_CODES.includes(code)) return `editor.brush.file.err.${code}` as Key
  if (OWN_CODES.includes(code) || DIARY_CODES.includes(code)) return `market.error.${code}` as Key
  if (code === 'rateLimited') return 'market.error.uploadRateLimited'
  if (code === 'offline') return 'market.offline'
  if (code === 'signedOut') return 'market.signInAgain'
  return 'market.failed'
}

/** `source` is a blob or an asset hash; a photo already on the server has a signed `url` instead. */
function Thumb({ source, url: remote, alt }: { source?: Blob | string | undefined; url?: string | undefined; alt: string }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    if (source === undefined) return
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
  const src = remote ?? url
  return src ? <img className="market-thumb" src={src} alt={alt} /> : <span className="market-thumb" role="img" aria-label={alt} />
}

interface Props {
  api: MarketApi
  identity: MarketIdentity
  edit?: Edit
  /** `unapplied`: an earlier send had been published, so the later changes are not in it. */
  onDone?: (unapplied: boolean) => void
  /** `stale`: the screen behind must load again. */
  onClose: (stale?: boolean) => void
}

export function UploadDialog({ api, identity, edit, onDone, onClose }: Props) {
  const { t } = useI18n()
  const replacing = !!edit?.file
  const [kind, setKind] = useState<Kind>(() => (edit?.file ? edit.product.kind : 'brush'))
  const [presets] = useState(() => sharedBrushPresets().read())
  /** The chosen preset id, image hash or `file`; `item` is its checked bytes. */
  const [choice, setChoice] = useState('')
  const [item, setItem] = useState<Item | null>(null)
  const [itemError, setItemError] = useState<ItemError | null>(null)
  const [marks, setMarks] = useState(NO_MARKS)
  /** What an edit started from. */
  const [before] = useState(() => edit?.product)
  const [title, setTitle] = useState(before?.title ?? '')
  const [description, setDescription] = useState(before?.description ?? '')
  /** A photo without a `blob` is one the server has: `id` is its `photoId`. */
  const [photos, setPhotos] = useState<{ id: string; blob?: Blob }[]>(() => before?.photos.map((p) => ({ id: p.photoId })) ?? [])
  const [photoError, setPhotoError] = useState('')
  const [shrinking, setShrinking] = useState(0)
  const [rights, setRights] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ code: string; field?: string | undefined; index?: number | undefined; reason?: string | undefined } | null>(null)
  const [asking, setAsking] = useState(false)
  const productId = useRef(newId())
  /** What the first send under this id that may have created the product carried. */
  const firstSent = useRef<unknown[] | null>(null)
  const unknownOutcome = useRef(false)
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
    box.current?.querySelector<HTMLElement>('input:checked, .market-title-input, input[name="market-item"], .market-pick-file')?.focus()
    return () => void (alive.current = false)
  }, [])
  const token = useSyncExternalStore(identity.subscribe, identity.getToken)
  const account = useRef(identity.account() ?? '')
  /** What the stored draft holds, to tell whether anything changed since. */
  const [saved, setSaved] = useState<unknown[] | null>(null)
  const [draftNote, setDraftNote] = useState<'' | 'draftSaved' | 'draftRestored' | 'draftFailed'>('')
  const touched = useRef(false)
  const needsSignIn = error?.code === 'signedOut' && !token

  const photosChanged = !!before && (photos.length !== before.photos.length || photos.some((p, i) => p.id !== before.photos[i]!.photoId))
  const entered = choice !== '' || title !== '' || description !== '' || photos.length > 0
  const snapshot = [kind, choice, item, title, description, photos, marks]
  const kept = !!saved && !rights && shrinking === 0 && saved.every((v, i) => v === snapshot[i])
  const dirty = replacing
    ? choice !== '' || rights
    : before
    ? title !== before.title || description !== before.description || photosChanged || shrinking > 0
    : !kept && (entered || shrinking > 0 || rights)

  useEffect(() => {
    if (before) return
    let live = true
    void readDraft(account.current).then(
      (d) => {
        // Not over something already entered.
        if (!d || !live || touched.current) return
        productId.current = d.productId
        setKind(d.kind)
        setChoice(d.choice)
        setItem(d.item)
        const restored = d.marks ?? NO_MARKS
        setMarks(restored)
        setTitle(d.title)
        setDescription(d.description)
        setPhotos(d.photos)
        setSaved([d.kind, d.choice, d.item, d.title, d.description, d.photos, restored])
        setDraftNote('draftRestored')
      },
      () => {},
    )
    return () => void (live = false)
  }, [before])

  async function saveDraft() {
    touched.current = true
    const now = snapshot
    try {
      await writeDraft(account.current, { productId: productId.current, kind, choice, item, marks, title, description, photos: photos.flatMap((p) => (p.blob ? [{ id: p.id, blob: p.blob }] : [])) })
      if (!alive.current) return
      setSaved(now)
      setDraftNote('draftSaved')
    } catch {
      if (alive.current) setDraftNote('draftFailed')
    }
  }
  function clearDraft() {
    void deleteDraft(account.current).catch(() => {})
    pick.current++
    productId.current = newId()
    firstSent.current = null
    setChoice('')
    setItem(null)
    setItemError(null)
    setMarks(NO_MARKS)
    setTitle('')
    setDescription('')
    setPhotos([])
    setPhotoError('')
    setRights(false)
    setError(null)
    setSaved(null)
    setDraftNote('')
    box.current?.querySelector<HTMLInputElement>('input:checked, .market-title-input')?.focus()
  }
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
      if (dirty) window.history.pushState(edit?.history ?? UPLOAD_HISTORY, '')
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
    setMarks(NO_MARKS)
    setError(null)
  }
  async function choose(next: string, make: () => Promise<Item | ItemError>) {
    const mine = ++pick.current
    setChoice(next)
    setItem(null)
    setItemError(null)
    setMarks(NO_MARKS) // the marks belong to the pages of one file
    setError(null)
    const r = await make().catch(() => ({ error: 'failed' }))
    if (mine !== pick.current || !alive.current) return
    if ('error' in r) setItemError(r)
    else setItem(r)
  }
  async function addPhotos(files: File[]) {
    touched.current = true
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

  const ready = replacing ? item !== null && rights : title.trim() !== '' && photos.length > 0 && shrinking === 0 && (before ? dirty : item !== null && rights)
  async function publish() {
    if (!ready || busy) return
    // A new file sends no title: any stored one passes.
    const name = marketText({ fn: 'title', value: replacing ? before!.title : title })
    if (!name.ok) return setError({ code: name.error })
    const text = marketText({ fn: 'description', value: description })
    if (!text.ok) return setError({ code: text.error })
    const patch: ProductPatch = {
      ...(name.value !== before?.title && { title: name.value }),
      ...(text.value !== before?.description && { description: text.value }),
      ...(photosChanged && { photos: photos.map((p) => p.blob ?? p.id) }),
    }
    if (!replacing && before && Object.keys(patch).length === 0) return close() // only spaces around the title
    const sending = [kind, item?.file, marks, name.value, text.value, ...photos.map((p) => p.blob)]
    const first = (firstSent.current ??= sending)
    const changed = first.length !== sending.length || first.some((v, i) => v !== sending[i])
    submitButton.current?.focus() // the fields are disabled next: focus inside them would fall out of the popup
    setBusy(true)
    setError(null)
    try {
      if (edit?.file) {
        const { product, existing } = await api.newVersion(edit.product.productId, { uploadId: productId.current, rightsConfirmed: rights, file: item!.file, fileName: item!.fileName, ...(kind === 'diary' && { pages: marks }) })
        if (alive.current) edit.onSaved(product, existing && changed)
        return
      }
      if (edit) {
        const saved = await api.update(edit.product.productId, patch)
        if (alive.current) edit.onSaved(saved)
        return
      }
      const { existing } = await api.upload({ productId: productId.current, kind, title: name.value, description: text.value, rightsConfirmed: rights, file: item!.file, fileName: item!.fileName, ...(kind === 'diary' && { pages: marks }), photos: photos.map((p) => p.blob!) })
      void deleteDraft(account.current).catch(() => {})
      if (alive.current) onDone?.(existing && changed)
    } catch (e) {
      if (!alive.current) return
      const code = e instanceof MarketError ? e.code : 'failed'
      if (edit && (code === 'notFound' || code === 'notOwner')) return edit.onGone()
      if (code === 'badRequest') edit?.onRejected()
      if (code === 'productIdTaken') {
        productId.current = newId() // that id can never succeed
        unknownOutcome.current = false
      }
      // A refusal proves this send created nothing; an earlier unanswered one still may have.
      unknownOutcome.current ||= UNKNOWN_OUTCOME.includes(code)
      if (!unknownOutcome.current) firstSent.current = null
      if (STALE.includes(code)) stale.current = true
      setError({ code, ...(e instanceof MarketError && { field: e.field, index: e.index, reason: e.reason }) })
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

  const words = (r: ItemError) =>
    fmt(t(uploadErrorKey(r.error, kind)), { n: (r.index ?? 0) + 1 }) +
    (r.error === 'assetRejected' && r.reason ? ` (${t(`editor.brush.import.${r.reason}` as Key)})` : kind === 'iconpack' && r.reason ? ` (${t(`icons.error.${r.reason}` as Key)})` : '')
  const myIcons = useIconState().catalog.filter((c) => c.productId === null)
  /** An icon pack's `choice` is the chosen hashes. */
  const picked = choice === 'file' ? [] : choice.split(',')
  function toggleIcon(hash: string, on: boolean) {
    const next = myIcons.filter((c) => (c.sha256 === hash ? on : picked.includes(c.sha256)))
    if (next.length) void choose(next.map((c) => c.sha256).join(','), () => iconsItem(next, (n) => fmt(t('icons.unnamed'), { n })))
    else changeKind('iconpack')
  }
  const appItems =
    kind === 'diary' || kind === 'iconpack'
      ? []
      : kind === 'brush'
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
        <form ref={box} className="market-popup" role="dialog" aria-modal="true" aria-labelledby="market-upload-title" onSubmit={(e) => (e.preventDefault(), void publish())} onChange={() => void (touched.current = true)}>
          <div className="market-popup-head">
            <h2 id="market-upload-title" className="dialog-title">
              {t(replacing ? 'market.mine.replace' : edit ? 'market.mine.edit' : 'market.upload')}
            </h2>
            <button type="button" className="btn btn-icon" aria-label={t('market.upload.close')} onClick={requestClose}>
              <span aria-hidden="true">×</span>
            </button>
          </div>
          <fieldset className="market-fields" disabled={busy}>
            {!edit && (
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
            )}
            {(!edit || replacing) && (
              <>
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
                    {kind === 'iconpack' &&
                      myIcons.map((c, i) => (
                        <label key={c.sha256} className="market-choice">
                          <input type="checkbox" checked={picked.includes(c.sha256)} onChange={(e) => toggleIcon(c.sha256, e.target.checked)} />
                          <IconPreview icon={c.icon} />
                          {c.name || fmt(t('icons.unnamed'), { n: i + 1 })}
                        </label>
                      ))}
                    {appItems.length === 0 && kind !== 'diary' && (kind !== 'iconpack' || myIcons.length === 0) && <span>{t('market.upload.noItems')}</span>}
                    <input
                      ref={fileInput}
                      type="file"
                      className="market-file"
                      accept={kind === 'brush' ? '.kkjbrush' : kind === 'diary' ? '.pdf,application/pdf' : kind === 'iconpack' ? '.kkjicons,application/json' : 'image/png,image/jpeg'}
                      hidden
                      onChange={(e) => {
                        const f = e.target.files?.[0]
                        if (f) void choose('file', () => pickedItem(kind, f))
                        e.target.value = ''
                      }}
                    />
                    <button type="button" className="btn btn-outlined market-pick-file" onClick={() => fileInput.current?.click()}>
                      {t('market.upload.pickFile')}
                    </button>
                  </div>
                  {choice === 'file' && item && <p>{fmt(t('market.upload.picked'), { name: item.fileName })}</p>}
                  <div aria-live="polite" className="dialog-error">
                    {itemError && words(itemError)}
                  </div>
                  {kind === 'diary' && choice !== '' && !item && !itemError && <p role="status">{t('market.upload.preparing')}</p>}
                </fieldset>
                {kind === 'diary' && item?.pageCount && <DiaryPages file={item.file} pageCount={item.pageCount} marks={marks} onChange={(next) => (setMarks(next), setError(null))} />}
              </>
            )}
            {!replacing && (
              <>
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
                    <Thumb source={p.blob} url={edit?.product.photos.find((x) => x.photoId === p.id)?.url} alt={fmt(t('market.upload.photoAlt'), { title, n: i + 1, m: photos.length })} />
                    <button type="button" className="btn btn-icon" aria-label={fmt(t('market.upload.removePhoto'), { n: i + 1 })} onClick={() => (addPhotoButton.current?.focus(), setPhotos(photos.filter((x) => x !== p)), setPhotoError(''))}>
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
                  className="btn btn-outlined market-add-photo"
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
              </>
            )}
            {(!edit || replacing) && (
              <label className="market-choice">
                <input type="checkbox" checked={rights} onChange={(e) => (setRights(e.target.checked), setError(null))} />
                {t('market.upload.rights')}
              </label>
            )}
          </fieldset>
          <div role="alert" className="dialog-error">
            {error &&
              (error.code !== 'signedOut' || needsSignIn) &&
              (error.field === 'photos' ? fmt(t('market.upload.photoError'), { message: t(uploadErrorKey(error.code)) }) : (edit && !replacing && error.code === 'rateLimited' ? t('market.error.rateLimited') : words({ error: error.code, index: error.index, reason: error.reason })))}
          </div>
          {needsSignIn && <SignInButton identity={identity} />}
          <div role="status">
            {busy && (
              <>
                {t(edit && !replacing ? 'market.mine.saving' : 'market.upload.publishing')} <progress aria-label={t(edit && !replacing ? 'market.mine.saving' : 'market.upload.publishing')} />
              </>
            )}
          </div>
          {!edit && (
            <div className="market-draft">
              <span role="status">{draftNote && t(`market.upload.${draftNote}`)}</span>
              {saved && (
                <button type="button" className="btn" disabled={busy} onClick={clearDraft}>
                  {t('market.upload.draftClear')}
                </button>
              )}
              <button type="button" className="btn btn-outlined market-save-draft" aria-disabled={!entered || shrinking > 0 || busy} onClick={() => entered && shrinking === 0 && !busy && void saveDraft()}>
                {t('market.upload.saveDraft')}
              </button>
            </div>
          )}
          <button ref={submitButton} type="submit" className="btn btn-primary" aria-disabled={!ready || busy} aria-busy={busy}>
            {t(replacing ? 'market.mine.replace' : edit ? 'folder.save' : 'market.upload.publish')}
          </button>
        </form>
      </div>
      {asking && (
        <ConfirmDialog
          body={t(busy ? (edit && !replacing ? 'market.mine.discardBusy' : 'market.upload.discardBusy') : 'market.upload.discard')}
          confirmLabel={t('market.upload.close')}
          cancelLabel={t('market.upload.keep')}
          onConfirm={close}
          onCancel={keep}
        />
      )}
    </>
  )
}
