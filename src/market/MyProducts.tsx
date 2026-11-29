// Story 64.12: my products (spec/market.md `GET /v1/me/products`, `PATCH`, `DELETE`). Signed photo URLs
// live in this component's state only; they expire after 10 minutes, so a failed image offers a new list.
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { fmt, useI18n } from '../i18n'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { MarketError, type MarketApi, type Product } from './api'
import { Comments } from './Comments'
import { Counts } from './Counts'
import type { MarketIdentity } from './identity'
import { uploadErrorKey, UploadDialog } from './UploadDialog'

/** The history entries of this view and of its open popup. */
export const MINE_HISTORY = { marketMine: true }
export const POPUP_HISTORY = { marketMine: true, marketPopup: true }

const codeOf = (e: unknown) => (e instanceof MarketError ? e.code : 'failed')
const megabytes = (bytes: number) => String(Math.round((bytes / 1_048_576) * 10) / 10)

interface Props {
  api: MarketApi
  identity: MarketIdentity
  /** Takes the focus when the card that had it is gone. */
  heading: RefObject<HTMLElement | null>
  notify: (text: string) => void
  onSignedOut: () => void
  /** The terms or the Google account changed since the screen loaded. */
  onStale: () => void
}

export function MyProducts({ api, identity, heading, notify, onSignedOut, onStale }: Props) {
  const { t } = useI18n()
  const [list, setList] = useState<{ items: Product[]; nextCursor: string | null } | null>(null)
  const [me, setMe] = useState<{ blocked: boolean; usedBytes: number; quotaBytes: number } | null>(null)
  const [busy, setBusy] = useState(true)
  /** `more`: the failure was a next page, so the shown ones stay as they are. */
  const [failed, setFailed] = useState<{ code: string; more: boolean } | null>(null)
  const [broken, setBroken] = useState(false)
  const [open, setOpen] = useState<{ id: string; editing: false | 'info' | 'file' } | null>(null)
  const count = useRef(0)
  count.current = list?.items.length ?? 0
  const cards = useRef(new Map<string, HTMLButtonElement>())
  const alive = useRef(true)
  const seq = useRef(0) // only the newest list answer counts

  const fail = useCallback(
    (code: string) => {
      if (code !== 'signedOut' && code !== 'termsRequired' && code !== 'accountChanged') return false
      // The view is replaced next, and an open popup with it: its history entry goes too.
      if (window.history.state?.marketPopup) window.history.back()
      if (code === 'signedOut') onSignedOut()
      else onStale()
      return true
    },
    [onSignedOut, onStale],
  )
  // The callbacks are new on every render of the parent: the first load must not run again for that.
  const failRef = useRef(fail)
  failRef.current = fail

  /** Without `cursor`, loads again at least as many as are shown (new signed URLs, same place). */
  const load = useCallback(
    async (cursor?: string) => {
      const mine = ++seq.current
      const wanted = count.current
      setBusy(true)
      setFailed(null)
      try {
        // The usage line is extra: its failure does not hide the products.
        if (!cursor) void api.me().then((m) => alive.current && setMe(m), () => {})
        let page = await api.myProducts(cursor)
        const items = [...page.items]
        while (!cursor && page.nextCursor && items.length < wanted) {
          page = await api.myProducts(page.nextCursor)
          items.push(...page.items)
        }
        if (!alive.current || mine !== seq.current) return
        setList((old) => {
          const all = cursor ? [...(old?.items ?? []), ...items] : items
          return { items: [...new Map(all.map((p) => [p.productId, p])).values()], nextCursor: page.nextCursor }
        })
        if (!cursor) setBroken(false)
      } catch (e) {
        if (!alive.current || mine !== seq.current) return
        const code = codeOf(e)
        if (!failRef.current(code)) setFailed({ code, more: !!cursor })
      }
      setBusy(false)
    },
    [api],
  )
  useEffect(() => {
    alive.current = true
    void load()
    return () => void (alive.current = false)
  }, [load])

  const show = (id: string) => {
    window.history.pushState(POPUP_HISTORY, '')
    setOpen({ id, editing: false })
  }
  const close = () => {
    if (window.history.state?.marketPopup) window.history.back()
    const card = open && cards.current.get(open.id)
    setOpen(null)
    ;(card ?? heading.current)?.focus()
  }
  /** The product left the list: close, say so, and give the focus to the heading. */
  const drop = (id: string, notice: string) => {
    if (window.history.state?.marketPopup) window.history.back()
    setOpen(null)
    setList((l) => l && { ...l, items: l.items.filter((p) => p.productId !== id) })
    count.current = Math.max(0, count.current - 1)
    heading.current?.focus()
    notify(notice)
    void load()
  }
  const gone = (id: string) => drop(id, t('market.error.notFound'))

  const product = list?.items.find((p) => p.productId === open?.id)
  const counts = (p: Product) => [fmt(t('market.mine.downloads'), { n: p.downloads }), fmt(t('market.mine.likes'), { n: p.likes }), ...(p.status === 'hidden' ? [t('market.mine.hidden')] : [])]
  const alt = (p: Product, n: number) => fmt(t('market.upload.photoAlt'), { title: p.title, n: n + 1, m: p.photos.length })
  const retryPhotos = broken && (
    <p role="alert">
      {t('market.mine.photoFailed')}{' '}
      <button type="button" className="btn market-reload" aria-disabled={busy} onClick={() => !busy && void load()}>
        {t('market.retry')}
      </button>
    </p>
  )

  return (
    <section className="market-mine" aria-label={t('market.mine')} aria-busy={busy}>
      {me && <p className="market-usage">{fmt(t('market.mine.usage'), { used: megabytes(me.usedBytes), quota: megabytes(me.quotaBytes) })}</p>}
      {!open && retryPhotos}
      {failed && !failed.more && (
        <div className="market-state">
          <p role="alert">{t(failed.code === 'offline' ? 'market.offline' : 'market.failed')}</p>
          <button type="button" className="btn" onClick={() => void load()}>
            {t('market.retry')}
          </button>
        </div>
      )}
      {!list && busy && (
        <>
          <p role="status" className="sr-only">
            {t('market.loading')}
          </p>
          <ul className="market-grid" aria-hidden="true">
            {[0, 1, 2, 3, 4].map((i) => (
              <li key={i} className="market-card-image" />
            ))}
          </ul>
        </>
      )}
      {list && list.items.length === 0 && !list.nextCursor && <p className="market-state">{t('market.mine.empty')}</p>}
      {list && list.items.length > 0 && (
        <ul className="market-grid">
          {list.items.map((p) => (
            <li key={p.productId}>
              <button
                ref={(el) => void (el ? cards.current.set(p.productId, el) : cards.current.delete(p.productId))}
                type="button"
                className="market-card"
                aria-label={[p.title, t(`market.upload.kind.${p.kind}`), ...counts(p)].join(', ')}
                onClick={() => show(p.productId)}
              >
                {p.photos[0] ? <img key={p.photos[0].url} className="market-card-image" src={p.photos[0].url} alt={alt(p, 0)} onError={() => setBroken(true)} /> : <span className="market-card-image" />}
                <span className="market-card-title">{p.title}</span>
                <span className="market-card-meta">
                  <Counts downloads={p.downloads} likes={p.likes} />
                  {p.status === 'hidden' && ` ${t('market.mine.hidden')}`}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {failed?.more && <p role="alert">{t(failed.code === 'offline' ? 'market.offline' : 'market.failed')}</p>}
      {list?.nextCursor && (
        <button type="button" className="btn btn-outlined market-more" aria-disabled={busy} onClick={() => !busy && void load(list.nextCursor!)}>
          {t(failed?.more ? 'market.retry' : 'market.mine.more')}
        </button>
      )}

      {product && !open!.editing && (
        <Detail
          key={product.productId}
          product={product}
          api={api}
          blocked={me?.blocked ?? false}
          alt={(n) => alt(product, n)}
          retryPhotos={retryPhotos}
          onBroken={() => setBroken(true)}
          identity={identity}
          notify={notify}
          comments={!!me && !me.blocked && product.status === 'public'}
          onEdit={(editing) => setOpen({ id: product.productId, editing })}
          onClose={close}
          onDeleted={() => drop(product.productId, t('market.mine.deleted'))}
          onGone={() => gone(product.productId)}
          onFail={fail}
        />
      )}
      {product && open!.editing && (
        <UploadDialog
          api={api}
          identity={identity}
          edit={{
            product,
            history: POPUP_HISTORY,
            file: open!.editing === 'file',
            onSaved: (saved, unapplied) => {
              seq.current++ // a list asked for before the save would bring the old one back
              setBusy(false)
              setList((l) => l && { ...l, items: l.items.map((p) => (p.productId === saved.productId ? saved : p)) })
              close()
              notify(t(open!.editing !== 'file' ? 'market.mine.saved' : unapplied ? 'market.upload.unapplied' : 'market.mine.replaced'))
              void api.me().then((m) => alive.current && setMe(m), () => {})
            },
            onGone: () => gone(product.productId),
            onRejected: () => void load(),
          }}
          onClose={(stale) => {
            close()
            if (stale) onStale()
          }}
        />
      )}
    </section>
  )
}

/** The large photo and, with two or more, the thumbnail row. */
export function Gallery({ photos, alt, onBroken }: { photos: Product['photos']; alt: (n: number) => string; onBroken: () => void }) {
  const { t } = useI18n()
  const [shown, setShown] = useState(0)
  const photo = photos[shown] ?? photos[0]
  return (
    <div className="market-gallery">
      {photo && <img key={photo.url} className="market-card-image" src={photo.url} alt={alt(photos.indexOf(photo))} onError={onBroken} />}
      {photos.length > 1 && (
        <div className="market-choices">
          {photos.map((p, i) => (
            <button key={p.photoId} type="button" className="btn" aria-label={fmt(t('market.mine.showPhoto'), { n: i + 1 })} aria-pressed={p === photo} onClick={() => setShown(i)}>
              <img key={p.url} className="market-thumb" src={p.url} alt="" onError={onBroken} />
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

interface DetailProps {
  product: Product
  api: MarketApi
  blocked: boolean
  alt: (n: number) => string
  retryPhotos: ReactNode
  onBroken: () => void
  identity: MarketIdentity
  notify: (text: string) => void
  /** The product is visible, so it has a comment section. */
  comments: boolean
  onEdit: (what: 'info' | 'file') => void
  onClose: () => void
  onDeleted: () => void
  onGone: () => void
  /** True when the screen takes care of this code (sign-in, terms). */
  onFail: (code: string) => boolean
}

// Modal, focus trapped; ×, outside click, Esc and back close it.
function Detail({ product, api, identity, notify, comments, blocked, alt, retryPhotos, onBroken, onEdit, onClose, onDeleted, onGone, onFail }: DetailProps) {
  const { t } = useI18n()
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const x = useRef<HTMLButtonElement>(null)
  const remove = useRef<HTMLButtonElement>(null)
  const alive = useRef(true)
  /** Closes the dialog the comments have open. */
  const sub = useRef<(() => void) | null>(null)
  useEffect(() => {
    alive.current = true
    x.current?.focus()
    return () => void (alive.current = false)
  }, [])
  useEffect(() => {
    // A delete on the way keeps the popup, so that its answer is not lost.
    const onPop = () => {
      if (!busy && !sub.current) return onClose()
      window.history.pushState(POPUP_HISTORY, '')
      sub.current?.()
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  })

  async function destroy() {
    setBusy(true)
    setError('')
    try {
      await api.remove(product.productId)
      if (alive.current) onDeleted()
    } catch (e) {
      if (!alive.current) return
      const code = codeOf(e)
      if (code === 'notFound' || code === 'notOwner') return onGone()
      if (onFail(code)) return
      setError(t(code === 'rateLimited' ? 'market.error.rateLimited' : uploadErrorKey(code)))
      setBusy(false)
    }
  }
  const keep = () => {
    setAsking(false)
    setError('')
    remove.current?.focus()
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      onClose()
    } else if (e.key === 'Tab') {
      const items = [...box.current!.querySelectorAll<HTMLElement>('button, textarea:not(:disabled)')]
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
        <div ref={box} className="market-popup" role="dialog" aria-modal="true" aria-labelledby="market-detail-title">
          <div className="market-popup-head">
            <h2 id="market-detail-title" className="dialog-title">
              {product.title}
            </h2>
            <button ref={x} type="button" className="btn btn-icon" aria-label={t('market.upload.close')} onClick={onClose}>
              <span aria-hidden="true">×</span>
            </button>
          </div>
          {retryPhotos}
          <div className="market-detail">
            <Gallery photos={product.photos} alt={alt} onBroken={onBroken} />
            <div className="market-info">
              <p>{t(`market.upload.kind.${product.kind}`)}</p>
              <p>
          <Counts downloads={product.downloads} likes={product.likes} />
          {product.status === 'hidden' && ` ${t('market.mine.hidden')}`}
        </p>
              {product.description && <p>{product.description}</p>}
              {blocked && <p id="market-edit-blocked">{t('market.mine.blocked')}</p>}
              <div className="market-choices">
                <button type="button" className="btn btn-outlined market-edit" aria-disabled={blocked} aria-describedby={blocked ? 'market-edit-blocked' : undefined} onClick={() => !blocked && onEdit('info')}>
                  {t('market.mine.edit')}
                </button>
                <button type="button" className="btn btn-outlined market-replace" aria-disabled={blocked} aria-describedby={blocked ? 'market-edit-blocked' : undefined} onClick={() => !blocked && onEdit('file')}>
                  {t('market.mine.replace')}
                </button>
                <button ref={remove} type="button" className="btn btn-outlined market-delete" onClick={() => setAsking(true)}>
                  {t('market.mine.delete')}
                </button>
              </div>
              {comments && <Comments api={api} identity={identity} productId={product.productId} blocked={blocked} notify={notify} onGone={onGone} onLeave={(code) => void onFail(code)} back={sub} />}
            </div>
          </div>
        </div>
      </div>
      {asking && <ConfirmDialog body={t('market.mine.deleteBody')} confirmLabel={t('market.mine.delete')} cancelLabel={t('library.cancel')} destructive busy={busy} error={error} onConfirm={() => void destroy()} onCancel={keep} />}
    </>
  )
}
