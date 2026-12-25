// Story 65.5: browsing (spec/market.md Browse): kind tabs, the four rows, the list grid with sort and search,
// the detail popup with like. Signed photo URLs live in component state only.
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { fmt, useI18n } from '../i18n'
import type { LibraryRecord } from '../model/marketRecord'
import { Tutorial } from '../ui/Tutorial'
import { Comments } from './Comments'
import { Counts } from './Counts'
import type { MarketIdentity } from './identity'
import { MarketError, type Card, type Detail, type MarketApi, type MarketMain, type Sort } from './api'
import { Gallery } from './MyProducts'
import { latestVersions, receiveErrorKey, receiveOnce, receiving, updateOnce, type ReceiveDeps } from './receive'
import { ReportDialog } from './ReportDialog'

const QUERY_MAX = 100 // code points (spec/market.md `q`)
const TABS = [null, 'brush', 'paper', 'cover', 'diary', 'iconpack'] as const
type Kind = (typeof TABS)[number]
/** The history entry of the open popup. */
const DETAIL_HISTORY = { marketDetail: true }

const codeOf = (e: unknown) => (e instanceof MarketError ? e.code : 'failed')
/** The market screen must handle these: sign-in, terms or another account. */
const leaves = (code: string) => code === 'signedOut' || code === 'termsRequired' || code === 'accountChanged'

interface Props {
  api: MarketApi
  identity: MarketIdentity
  nickname: string | null
  onNickname: (nickname: string) => void
  blocked: boolean
  /** The submitted search text; null or blank does not filter. */
  query: string | null
  /** Takes the focus when the card that had it is gone. */
  heading: RefObject<HTMLElement | null>
  notify: (text: string) => void
  onLeave: (code: string) => void
  /** Absent: [Get] is off. */
  receive?: ReceiveDeps | undefined
}

export function MarketBrowse({ query, ...props }: Props) {
  const { t } = useI18n()
  // `list`: the grid of all kinds, from [Show more].
  const [view, setView] = useState<{ kind: Kind; sort: Sort; list: boolean }>({ kind: null, sort: 'new', list: false })
  const tabs = useRef<HTMLDivElement>(null)
  const q = query?.trim() ? [...query].slice(0, QUERY_MAX).join('') : null
  const grid = view.list || view.kind !== null || q !== null
  return (
    <section className="market-browse">
      <div ref={tabs} className="market-tabs" role="group" aria-label={t('market.upload.kind')}>
        {TABS.map((kind) => (
          <button key={kind ?? 'all'} type="button" className="btn" aria-pressed={kind === view.kind} onClick={() => setView({ kind, sort: 'new', list: false })}>
            {t(kind ? `market.upload.kind.${kind}` : 'market.tab.all')}
          </button>
        ))}
      </div>
      <div className="market-main">
      {grid && (
        <select className="field-input market-sort" aria-label={t('market.sort')} value={view.sort} onChange={(e) => setView({ ...view, sort: e.target.value as Sort })}>
          <option value="new">{t('market.sort.new')}</option>
          <option value="popular">{t('market.sort.popular')}</option>
        </select>
      )}
      {/* A new key per query: answers to the old one find no component. */}
      <Results
        key={JSON.stringify([grid, view.kind, q, view.sort])}
        {...props}
        grid={grid}
        kind={view.kind}
        q={q}
        sort={view.sort}
        onMore={(kind, sort) => {
          setView({ kind, sort, list: true })
          // The pressed button goes away with the rows: the chosen tab takes the focus.
          tabs.current?.querySelectorAll('button')[TABS.indexOf(kind)]?.focus()
        }}
      />
      </div>
    </section>
  )
}

type ResultsProps = Omit<Props, 'query'> & { grid: boolean; kind: Kind; q: string | null; sort: Sort; onMore: (kind: Kind, sort: Sort) => void }

/** The four rows, or one query's grid. */
function Results({ api, identity, nickname, onNickname, blocked, heading, notify, onLeave, receive, grid, kind, q, sort, onMore }: ResultsProps) {
  const { t } = useI18n()
  const [main, setMain] = useState<MarketMain | null>(null)
  const [list, setList] = useState<{ items: Card[]; nextCursor: string | null } | null>(null)
  const [busy, setBusy] = useState(true)
  /** `more`: a next page failed, so the shown ones stay as they are. */
  const [failed, setFailed] = useState<{ code: string; more: boolean } | null>(null)
  const [broken, setBroken] = useState(false)
  const [open, setOpen] = useState<Card | null>(null)
  const from = useRef<HTMLElement | null>(null)
  const count = useRef(0)
  count.current = list?.items.length ?? 0
  const alive = useRef(true)
  const seq = useRef(0) // only the newest answer counts
  const leave = useRef(onLeave)
  leave.current = onLeave

  /** Without `cursor`, a grid reads again at least as many as are shown. */
  const load = useCallback(
    async (cursor?: string) => {
      const mine = ++seq.current
      const wanted = count.current
      setBusy(true)
      setFailed(null)
      try {
        if (grid) {
          const items: Card[] = []
          let next = cursor ?? null
          do {
            const page = await api.products({ ...(kind && { kind }), ...(q !== null && { q }), sort, ...(next && { cursor: next }) })
            items.push(...page.items)
            next = page.nextCursor
          } while (!cursor && next && items.length < wanted)
          if (!alive.current || mine !== seq.current) return
          // Items may move between pages: a repeated productId is dropped.
          setList((old) => ({ items: [...new Map([...(cursor ? (old?.items ?? []) : []), ...items].map((c) => [c.productId, c])).values()], nextCursor: next }))
        } else {
          const rows = await api.market()
          if (!alive.current || mine !== seq.current) return
          setMain(rows)
        }
        if (!cursor) setBroken(false)
      } catch (e) {
        if (!alive.current || mine !== seq.current) return
        const code = codeOf(e)
        if (leaves(code)) return leave.current(code)
        setFailed({ code, more: !!cursor })
      }
      setBusy(false)
    },
    [api, grid, kind, q, sort],
  )
  useEffect(() => {
    alive.current = true
    void load()
    return () => void (alive.current = false)
  }, [load])

  const close = () => {
    if (window.history.state?.marketDetail) window.history.back()
    setOpen(null)
    ;(from.current?.isConnected ? from.current : heading.current)?.focus()
  }
  const card = (c: Card) => (
    <li key={c.productId}>
      <button
        type="button"
        className="market-card"
        data-tour="market-card"
        aria-label={[c.title, t(`market.upload.kind.${c.kind}`), c.uploader].join(', ')}
        onClick={(e) => {
          from.current = e.currentTarget
          window.history.pushState(DETAIL_HISTORY, '')
          setOpen(c)
        }}
      >
        <img key={c.photoUrl} className="market-card-image" src={c.photoUrl} alt={c.title} onError={() => setBroken(true)} />
        <span className="market-card-title">{c.title}</span>
        <span className="market-card-title market-card-meta">{c.uploader}</span>
      </button>
    </li>
  )
  const failedText = failed && t(failed.code === 'offline' ? 'market.offline' : 'market.failed')

  return (
    <>
      {broken && !open && (
        <p role="alert">
          {t('market.mine.photoFailed')}{' '}
          <button type="button" className="btn market-reload" aria-disabled={busy} onClick={() => !busy && void load()}>
            {t('market.retry')}
          </button>
        </p>
      )}
      {failed && !failed.more && (
        <div className="market-state">
          <p role="alert">{failedText}</p>
          <button type="button" className="btn" onClick={() => void load()}>
            {t('market.retry')}
          </button>
        </div>
      )}
      {busy && !(grid ? list : main) && (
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
      {list && list.items.length === 0 && !list.nextCursor && <p className="market-state">{t(q === null ? 'market.browse.empty' : 'market.noResults')}</p>}
      {list && list.items.length > 0 && <ul className="market-grid" data-tour="market-list">{list.items.map(card)}</ul>}
      {main &&
        (
          [
            ['popular', main.popular, null, 'popular'],
            ['latest', main.latest, null, 'new'],
            ['brushes', main.brushes, 'brush', 'new'],
            ['papers', main.papers, 'paper', 'new'],
            ['diaries', main.diaries, 'diary', 'new'],
            ['iconpacks', main.iconpacks, 'iconpack', 'new'],
          ] as const
        ).map(([name, cards, rowKind, rowSort]) => (
          <Row key={name} title={t(`market.row.${name}`)} empty={cards.length === 0} onMore={() => onMore(rowKind, rowSort)}>
            {cards.map(card)}
          </Row>
        ))}
      {(main || list) && <Tutorial screen="market" />}
      {failed?.more && <p role="alert">{failedText}</p>}
      {list?.nextCursor && (
        <button type="button" className="btn btn-outlined market-more" aria-disabled={busy} onClick={() => !busy && void load(list.nextCursor!)}>
          {t(failed?.more ? 'market.retry' : 'market.mine.more')}
        </button>
      )}
      {open && (
        <DetailPopup
          card={open}
          api={api}
          identity={identity}
          nickname={nickname}
          onNickname={onNickname}
          blocked={blocked}
          receive={receive}
          notify={notify}
          onClose={close}
          onGone={() => {
            close()
            heading.current?.focus() // the card may not survive the reload
            notify(t('market.error.notFound'))
            void load()
          }}
          onLeave={(code) => {
            close()
            onLeave(code)
          }}
        />
      )}
    </>
  )
}

function Row({ title, empty, onMore, children }: { title: string; empty: boolean; onMore: () => void; children: ReactNode }) {
  const { t } = useI18n()
  const row = useRef<HTMLUListElement>(null)
  const arrow = (sign: -1 | 1, key: 'market.row.prev' | 'market.row.next') => (
    <button type="button" className="btn btn-icon" aria-label={`${title}, ${t(key)}`} onClick={() => row.current?.scrollBy?.({ left: sign * row.current.clientWidth })}>
      <span aria-hidden="true">{sign < 0 ? '‹' : '›'}</span>
    </button>
  )
  return (
    <section aria-label={title} data-tour="market-list">
      <div className="market-row-head">
        <h2 className="dialog-title">{title}</h2>
        {!empty && arrow(-1, 'market.row.prev')}
        {!empty && arrow(1, 'market.row.next')}
        <button type="button" className="btn" aria-label={`${title}, ${t('market.mine.more')}`} onClick={onMore}>
          {t('market.mine.more')}
        </button>
      </div>
      {empty ? (
        <p>{t('market.browse.empty')}</p>
      ) : (
        <ul ref={row} className="market-row">
          {children}
        </ul>
      )}
    </section>
  )
}

interface PopupProps {
  card: Card
  api: MarketApi
  identity: MarketIdentity
  nickname: string | null
  onNickname: (nickname: string) => void
  blocked: boolean
  receive: ReceiveDeps | undefined
  notify: (text: string) => void
  onClose: () => void
  /** The product is no longer visible. */
  onGone: () => void
  onLeave: (code: string) => void
}

// Modal, focus trapped; ×, outside click, Esc and back close it.
function DetailPopup({ card, api, identity, nickname, onNickname, blocked: wasBlocked, receive, notify, onClose, onGone, onLeave }: PopupProps) {
  const { t } = useI18n()
  const [got, setGot] = useState<'no' | 'busy' | 'yes'>('no')
  /** The received record a newer version exists for. */
  const [outdated, setOutdated] = useState<LibraryRecord | null>(null)
  const [updating, setUpdating] = useState(false)
  /** Raised by a receive: the comments ask for the role again. */
  const [receivedNow, setReceivedNow] = useState(0)
  /** Closes the dialog the comments have open. */
  const sub = useRef<(() => void) | null>(null)
  const [detail, setDetail] = useState<Detail | null>(null)
  const [like, setLike] = useState({ liked: false, likes: card.likes })
  const [blocked, setBlocked] = useState(wasBlocked)
  const [loading, setLoading] = useState(true)
  const [liking, setLiking] = useState(false)
  const [broken, setBroken] = useState(false)
  /** The last failed request's code. */
  const [error, setError] = useState('')
  const [reporting, setReporting] = useState(false)
  const reportButton = useRef<HTMLButtonElement>(null)
  const sending = useRef(false)
  /** An error is closing the popup: the back it causes is not the user's. */
  const closing = useRef(false)
  const box = useRef<HTMLDivElement>(null)
  const x = useRef<HTMLButtonElement>(null)
  const alive = useRef(true)

  /** True: the popup closes for this error. */
  const closes = (code: string) => {
    if (code !== 'notFound' && !leaves(code)) return false
    closing.current = true
    if (code === 'notFound') onGone()
    else onLeave(code)
    return true
  }
  async function load() {
    setLoading(true)
    setError('')
    try {
      const d = await api.detail(card.productId)
      if (!alive.current) return
      setDetail(d)
      setLike({ liked: d.liked, likes: d.likes })
      setBroken(false)
    } catch (e) {
      if (!alive.current || closes(codeOf(e))) return
      setError(codeOf(e))
    }
    setLoading(false)
  }
  /** Takes the result of a receive, whichever popup started it; the starting one says so, open or not. */
  function follow(done: Promise<unknown>, started: boolean) {
    setGot('busy')
    done.then(
      () => {
        if (alive.current) {
          setGot('yes')
          setReceivedNow((n) => n + 1)
        }
        if (started) notify(t(`market.received.${card.kind}`))
      },
      (e) => {
        const code = codeOf(e)
        if (!alive.current) {
          // Its error line would never be seen.
          if (started) notify(t(receiveErrorKey(code)))
          return
        }
        setGot('no')
        if (!closes(code)) setError(code)
      },
    )
  }
  function get() {
    if (!receive || got !== 'no') return
    setError('')
    const started = !receiving(card.productId)
    follow(receiveOnce(api, card, receive), started)
  }
  async function update() {
    if (!receive || !outdated || updating) return
    setUpdating(true)
    setError('')
    try {
      await updateOnce(api, outdated, receive)
      notify(t('market.updated'))
      if (!alive.current) return
      x.current?.focus() // the pressed button goes away
      setOutdated(null)
    } catch (e) {
      const code = codeOf(e)
      if (!alive.current) return notify(t(receiveErrorKey(code)))
      if (closes(code)) return
      setError(code)
      if (code === 'removed') {
        x.current?.focus()
        setOutdated(null)
        setGot('no')
      }
    }
    setUpdating(false)
  }
  /** Changes at once; a failure puts it back. */
  async function toggle() {
    const before = like
    setLiking(true)
    setError('')
    setLike({ liked: !before.liked, likes: Math.max(0, before.likes + (before.liked ? -1 : 1)) })
    try {
      const after = await api.like(card.productId, !before.liked)
      if (!alive.current) return
      setLike(after)
    } catch (e) {
      const code = codeOf(e)
      if (!alive.current || closes(code)) return
      setLike(before)
      if (code === 'blocked') setBlocked(true)
      else setError(code)
    }
    setLiking(false)
  }

  useEffect(() => {
    alive.current = true
    x.current?.focus()
    void load()
    const running = receiving(card.productId)
    if (running) follow(running, false)
    else
      void receive?.library.read().then(async (l) => {
        const have = l.records.find((r) => r.productId === card.productId)
        if (!alive.current || !have) return
        setGot('yes')
        const latest = (await latestVersions(api, [card.productId]))[card.productId]
        if (alive.current && latest! > have.version) setOutdated(have)
      })
    return () => void (alive.current = false)
  }, [])
  useEffect(() => {
    // With the report dialog open, back closes only that (nothing while it sends): the popup's entry goes back.
    const onPop = () => {
      if ((!reporting && !sub.current) || closing.current) return onClose()
      window.history.pushState(DETAIL_HISTORY, '')
      if (sub.current) sub.current()
      else if (!sending.current) closeReport()
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  })

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      onClose()
    } else if (e.key === 'Tab') {
      const items = [...box.current!.querySelectorAll<HTMLElement>('button, textarea:not(:disabled)')]
      const [from, to] = e.shiftKey ? [items[0], items.at(-1)] : [items.at(-1), items[0]]
      // The box itself has the focus after a click on text or a photo.
      if (document.activeElement !== from && !(e.shiftKey && document.activeElement === box.current)) return
      e.preventDefault()
      to?.focus()
    }
  }
  const closeReport = () => {
    setReporting(false)
    reportButton.current?.focus()
  }
  const shown = detail ?? card
  const canLike = !!detail && !loading && !liking && !blocked
  const canReport = !!detail && !loading
  const reload = () => {
    if (loading || liking) return
    x.current?.focus() // the pressed retry button goes away
    void load()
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
        <div ref={box} tabIndex={-1} className="market-popup" role="dialog" aria-modal="true" aria-labelledby="market-detail-title">
          <div className="market-popup-head">
            <h2 id="market-detail-title" className="dialog-title">
              {shown.title}
            </h2>
            <button ref={x} type="button" className="btn btn-icon" aria-label={t('market.upload.close')} onClick={onClose}>
              <span aria-hidden="true">×</span>
            </button>
          </div>
          {broken && (
            <p role="alert">
              {t('market.mine.photoFailed')}{' '}
              <button type="button" className="btn market-reload" aria-disabled={loading || liking} onClick={reload}>
                {t('market.retry')}
              </button>
            </p>
          )}
          <div className="market-detail">
            {detail ? (
              <Gallery photos={detail.photos} alt={(n) => fmt(t('market.upload.photoAlt'), { title: detail.title, n: n + 1, m: detail.photos.length })} onBroken={() => setBroken(true)} />
            ) : (
              <div className="market-gallery">
                <div className="market-card-image" />
                {loading && (
                  <p role="status" className="sr-only">
                    {t('market.loading')}
                  </p>
                )}
              </div>
            )}
            <div className="market-info">
              <p>{t(`market.upload.kind.${shown.kind}`)}</p>
              <p>{shown.uploader}</p>
              {detail && (
                <p className="market-counts">
                  <Counts downloads={detail.downloads} likes={like.likes} />
                </p>
              )}
              {detail?.description && <p>{detail.description}</p>}
              <p className="market-card-meta">{t('market.license')}</p>
              {outdated && <p className="market-new">{t('market.newVersion')}</p>}
              {blocked && <p id="market-like-blocked">{t('market.likeBlocked')}</p>}
              {error && (
                <p role="alert" className="dialog-error">
                  {t(receiveErrorKey(error))}
                </p>
              )}
              {error && !detail && (
                <button type="button" className="btn" onClick={reload}>
                  {t('market.retry')}
                </button>
              )}
              <div className="market-choices">
                <button type="button" className="btn btn-primary" aria-disabled={!receive || got !== 'no'} onClick={get}>
                  {t(got === 'no' ? 'market.receive' : got === 'busy' ? 'market.receiving' : 'market.received')}
                </button>
                {outdated && (
                  <button type="button" className="btn btn-primary market-update" aria-disabled={updating} aria-busy={updating} onClick={() => void update()}>
                    {t(updating ? 'market.updating' : 'market.update')}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-outlined market-like"
                  aria-pressed={like.liked}
                  aria-disabled={!canLike}
                  aria-describedby={blocked ? 'market-like-blocked' : undefined}
                  onClick={() => canLike && void toggle()}
                >
                  <span aria-hidden="true">{like.liked ? '♥' : '♡'}</span>
                  {t('market.like')}
                </button>
                <button ref={reportButton} type="button" className="btn" aria-haspopup="dialog" aria-disabled={!canReport} onClick={() => canReport && setReporting(true)}>
                  {t('market.report')}
                </button>
              </div>
              {detail && (
                <Comments api={api} identity={identity} productId={card.productId} blocked={blocked} nickname={nickname} onNickname={onNickname} notify={notify} refresh={receivedNow} onGone={() => void closes('notFound')} onLeave={(code) => void closes(code)} back={sub} />
              )}
            </div>
          </div>
        </div>
      </div>
      {/* Beside the popup, not inside: its Esc, Tab and outside click are not the popup's. */}
      {reporting && <ReportDialog send={(r) => api.report(card.productId, r)} notify={notify} onRefused={closes} onClose={closeReport} sending={sending} />}
    </>
  )
}
