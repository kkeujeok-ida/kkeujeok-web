// Stories 66.5 and 66.6: the web admin at `/admin` (PC only): overview, products, reports, users
// (spec/market.md Admin). The server checks the rights; signed photo URLs live in component state only.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { loadGisScript } from '../drive/auth'
import { fmt, useI18n, type Key } from '../i18n'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { MarketError, marketApi, type AdminOverview, type AdminProduct, type AdminReport, type MarketApi, type Page } from './api'
import { marketIdentity, type MarketIdentity } from './identity'
import { WAKING_MS } from './MarketScreen'
import { SignInButton } from './SignInButton'

// "/admin" and "/admin/" only.
export const isAdminPath = (pathname: string) => pathname.replace(/\/+$/, '') === '/admin'

const SECTIONS = ['overview', 'products', 'reports', 'comments', 'users'] as const
const STATUSES = ['public', 'hidden', 'deleted'] as const
const QUERY_MAX = 100 // code points (spec/market.md `q`)

const codeOf = (e: unknown) => (e instanceof MarketError ? e.code : 'failed')
/** The whole page must handle these: sign-in, no permission or another account. */
const leaves = (code: string) => code === 'signedOut' || code === 'notAdmin' || code === 'accountChanged'
const errorKey = (code: string): Key =>
  code === 'offline' ? 'market.offline' : code === 'badState' ? 'admin.badState' : code === 'notFound' ? 'admin.notFound' : 'market.failed'
const size = (bytes: number) => {
  const [unit, name] = bytes >= 2 ** 30 ? [2 ** 30, 'GB'] : [2 ** 20, 'MB']
  return `${Math.round((bytes / unit) * 10) / 10}${name}`
}

type Phase = { at: 'signIn' | 'loading' | 'denied' | 'ready' } | { at: 'error'; code: string }

export function Admin({ api = marketApi, identity = marketIdentity }: { api?: MarketApi; identity?: MarketIdentity }) {
  const { t } = useI18n()
  const [phase, setPhase] = useState<Phase>(() => ({ at: identity.getToken() ? 'loading' : 'signIn' }))
  const [section, setSection] = useState<(typeof SECTIONS)[number]>('overview')
  /** The overview that let the page open; null once the menu is used, so a later visit reads again. */
  const [first, setFirst] = useState<AdminOverview | null>(null)
  const [waking, setWaking] = useState(false)
  const title = t('admin.title')
  useEffect(() => {
    document.title = `Kkeujeok ${title}`
  }, [title])

  const seq = useRef(0) // only the newest answer counts
  const load = useCallback(async () => {
    const mine = ++seq.current
    setPhase({ at: 'loading' })
    try {
      const overview = await api.adminOverview()
      if (mine !== seq.current) return
      setFirst(overview)
      setPhase({ at: 'ready' })
    } catch (e) {
      if (mine !== seq.current) return
      const code = codeOf(e)
      setPhase(code === 'signedOut' ? { at: 'signIn' } : code === 'notAdmin' ? { at: 'denied' } : { at: 'error', code })
    }
  }, [api])
  useEffect(() => {
    if (identity.getToken()) void load()
    return () => void seq.current++
  }, [identity, load])
  const signingIn = phase.at === 'signIn'
  useEffect(() => {
    if (!signingIn) return
    // Nothing else loads the script on /admin: without it the first popup opens after the click and may be blocked.
    loadGisScript().catch(() => {})
    return identity.subscribe(() => identity.getToken() && void load())
  }, [signingIn, identity, load])
  useEffect(() => {
    setWaking(false)
    if (phase.at !== 'loading') return
    const timer = setTimeout(() => setWaking(true), WAKING_MS)
    return () => clearTimeout(timer)
  }, [phase.at])

  const leave = (code: string) => {
    if (code === 'accountChanged') return void load()
    setPhase({ at: code === 'notAdmin' ? 'denied' : 'signIn' })
  }

  if (phase.at !== 'ready') {
    return (
      <main className="market-state">
        {phase.at === 'denied' ? (
          <p role="alert">{t('admin.denied')}</p>
        ) : (
          <>
            <h1>{title}</h1>
            {phase.at === 'signIn' && <SignInButton identity={identity} />}
            {phase.at === 'loading' && (
              <div role="status">
                <p>{t(waking ? 'market.waking' : 'market.loading')}</p>
                <progress aria-label={t('market.loading')} />
              </div>
            )}
            {phase.at === 'error' && <Failure code={phase.code} retry={() => void load()} />}
          </>
        )}
      </main>
    )
  }

  const props = { api, leave }
  return (
    <div className="admin">
      <nav className="admin-nav" aria-label={t('admin.menu')}>
        <h1>{title}</h1>
        {SECTIONS.map((s) => (
          <button key={s} type="button" className="btn" aria-current={s === section ? 'page' : undefined} onClick={() => (setFirst(null), setSection(s))}>
            {t(`admin.${s}`)}
          </button>
        ))}
      </nav>
      <main className="admin-main" aria-labelledby="admin-section">
        <h2 id="admin-section" className="dialog-title" tabIndex={-1}>
          {t(`admin.${section}`)}
        </h2>
        {section === 'overview' && <Overview {...props} first={first} />}
        {section === 'products' && <Products {...props} />}
        {section === 'reports' && <Reports {...props} />}
        {section === 'comments' && <Comments {...props} />}
        {section === 'users' && <Users {...props} />}
      </main>
    </div>
  )
}

interface SectionProps {
  api: MarketApi
  leave: (code: string) => void
}

function Failure({ code, retry }: { code: string; retry: () => void }) {
  const { t } = useI18n()
  return (
    <p role="alert">
      {t(errorKey(code))}{' '}
      <button type="button" className="btn btn-outlined" onClick={retry}>
        {t('market.retry')}
      </button>
    </p>
  )
}

function Overview({ api, leave, first }: SectionProps & { first: AdminOverview | null }) {
  const { t } = useI18n()
  const [data, setData] = useState(first)
  const [failed, setFailed] = useState('')
  const alive = useRef(true)
  const load = async () => {
    setFailed('')
    try {
      const next = await api.adminOverview()
      if (alive.current) setData(next)
    } catch (e) {
      if (!alive.current) return
      if (leaves(codeOf(e))) leave(codeOf(e))
      else setFailed(codeOf(e))
    }
  }
  useEffect(() => {
    alive.current = true
    if (!first) void load()
    return () => void (alive.current = false)
  }, [])

  if (failed) return <Failure code={failed} retry={() => void load()} />
  if (!data) return <p role="status">{t('market.loading')}</p>
  const numbers: [Key, string | number][] = [
    ['admin.products', data.products],
    ['admin.users', data.users],
    ['admin.openReports', data.openReports],
    ['admin.storage', `${size(data.storedBytes)} / ${size(data.quotaBytes)}`],
  ]
  return (
    <dl className="admin-numbers">
      {numbers.map(([key, value]) => (
        <div key={key}>
          <dt>{t(key)}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

interface Action {
  label: string
  run: () => Promise<void>
  /** Asks first with this text and the destructive button: delete only. */
  confirm?: string
}

interface TableProps<T> {
  leave: (code: string) => void
  read: (cursor?: string) => Promise<Page<T>>
  idOf: (item: T) => string
  /** Names the row's buttons for a screen reader. */
  nameOf: (item: T) => string
  head: Key[]
  cells: (item: T) => ReactNode[]
  actions: (item: T) => Action[]
}

/** A paged table with row actions. A new query needs a new key, so that old answers find no component. */
function Table<T>({ leave, read, idOf, nameOf, head, cells, actions }: TableProps<T>) {
  const { t } = useI18n()
  const [list, setList] = useState<Page<T> | null>(null)
  const [busy, setBusy] = useState(true)
  /** `more`: a next page failed. */
  const [failed, setFailed] = useState<{ code: string; more: boolean } | null>(null)
  const [actionError, setActionError] = useState('')
  const [running, setRunning] = useState<ReadonlySet<string>>(new Set())
  const [asking, setAsking] = useState<{ id: string; action: Action; from: HTMLElement } | null>(null)
  const count = useRef(0)
  count.current = list?.items.length ?? 0
  const alive = useRef(true)
  const seq = useRef(0) // only the newest list answer counts
  const acted = useRef(false)

  /** Without `cursor`, reads again at least as many as are shown. */
  async function load(cursor?: string) {
    const mine = ++seq.current
    const wanted = count.current
    setBusy(true)
    setFailed(null)
    try {
      let page = await read(cursor)
      const items = [...page.items]
      while (!cursor && page.nextCursor && items.length < wanted) {
        page = await read(page.nextCursor)
        items.push(...page.items)
      }
      if (!alive.current || mine !== seq.current) return
      // Items may move between pages: a repeated id is dropped.
      setList((old) => ({ items: [...new Map([...(cursor ? (old?.items ?? []) : []), ...items].map((i) => [idOf(i), i])).values()], nextCursor: page.nextCursor }))
    } catch (e) {
      if (!alive.current || mine !== seq.current) return
      if (leaves(codeOf(e))) return leave(codeOf(e))
      setFailed({ code: codeOf(e), more: !!cursor })
    }
    setBusy(false)
  }
  // The newest `load`: an action that ends after others must count the rows shown now.
  const reload = useRef(load)
  reload.current = load
  useEffect(() => {
    alive.current = true
    void load()
    return () => void (alive.current = false)
  }, [])
  // The pressed button may be gone after an action: the section heading takes the focus.
  useEffect(() => {
    if (!acted.current) return
    acted.current = false
    if (document.activeElement === document.body) document.getElementById('admin-section')?.focus()
  }, [running])

  async function run(id: string, action: Action) {
    setRunning((r) => new Set(r).add(id))
    setActionError('')
    try {
      await action.run()
      if (alive.current) await reload.current()
    } catch (e) {
      if (!alive.current) return
      const code = codeOf(e)
      if (leaves(code)) return leave(code)
      setActionError(code)
      if (code === 'badState' || code === 'notFound') await reload.current()
    }
    if (!alive.current) return
    acted.current = true
    setRunning((r) => new Set([...r].filter((x) => x !== id)))
  }

  const closeAsking = () => {
    asking?.from.focus()
    setAsking(null)
  }

  return (
    <div aria-busy={busy}>
      {actionError && <p role="alert">{t(errorKey(actionError))}</p>}
      {failed && !failed.more && <Failure code={failed.code} retry={() => void load()} />}
      {!list && busy && <p role="status">{t('market.loading')}</p>}
      {list && list.items.length === 0 && !list.nextCursor && <p>{t('admin.empty')}</p>}
      {list && list.items.length > 0 && (
        <table className="admin-table" aria-labelledby="admin-section">
          <thead>
            <tr>
              {[...head, 'admin.actions' as const].map((key) => (
                <th key={key} scope="col">
                  {t(key)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {list.items.map((item) => {
              const id = idOf(item)
              const off = running.has(id)
              return (
                <tr key={id}>
                  {cells(item).map((cell, i) => (
                    <td key={i}>{cell}</td>
                  ))}
                  <td>
                    <div className="admin-actions">
                      {actions(item).map((action) => (
                        <button
                          key={action.label}
                          type="button"
                          className="btn btn-outlined"
                          aria-label={`${nameOf(item)}, ${action.label}`}
                          aria-disabled={off}
                          onClick={(e) => {
                            if (off) return
                            if (action.confirm) setAsking({ id, action, from: e.currentTarget })
                            else void run(id, action)
                          }}
                        >
                          {action.label}
                        </button>
                      ))}
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
      {failed?.more && <p role="alert">{t(errorKey(failed.code))}</p>}
      {list?.nextCursor && (
        <button type="button" className="btn btn-outlined" aria-disabled={busy} onClick={() => !busy && void load(list.nextCursor!)}>
          {t(failed?.more ? 'market.retry' : 'market.mine.more')}
        </button>
      )}
      {asking && (
        <ConfirmDialog
          body={asking.action.confirm!}
          confirmLabel={asking.action.label}
          cancelLabel={t('library.cancel')}
          destructive
          onConfirm={() => {
            closeAsking()
            void run(asking.id, asking.action)
          }}
          onCancel={closeAsking}
        />
      )}
    </div>
  )
}

/** [숨김] and [삭제] of a product, shared by the products and the reports. */
function useProductActions(api: MarketApi) {
  const { t } = useI18n()
  return {
    hide: (id: string): Action => ({ label: t('admin.hide'), run: () => api.adminProduct(id, 'hide') }),
    remove: (id: string, title: string): Action => ({ label: t('admin.delete'), run: () => api.adminProduct(id, 'delete'), confirm: fmt(t('admin.deleteBody'), { title }) }),
  }
}

function Products({ api, leave }: SectionProps) {
  const { t } = useI18n()
  const { hide, remove } = useProductActions(api)
  const [q, setQ] = useState('')
  const [status, setStatus] = useState<AdminProduct['status'] | ''>('')

  const actions = (p: AdminProduct): Action[] => {
    if (p.status === 'public') return [hide(p.productId), remove(p.productId, p.title)]
    if (p.status === 'hidden') return [{ label: t('admin.unhide'), run: () => api.adminProduct(p.productId, 'unhide') }, remove(p.productId, p.title)]
    if (p.restoreDaysLeft === null) return []
    return [{ label: fmt(t('admin.restoreDays'), { n: p.restoreDaysLeft }), run: () => api.adminProduct(p.productId, 'restore') }]
  }

  return (
    <>
      <form
        role="search"
        className="admin-filters"
        onSubmit={(e) => {
          e.preventDefault()
          const text = new FormData(e.currentTarget).get('q') as string
          setQ(text.trim() ? [...text].slice(0, QUERY_MAX).join('') : '')
        }}
      >
        <input className="field-input" type="search" name="q" aria-label={t('admin.search')} placeholder={t('admin.search')} />
        <select className="field-input" aria-label={t('admin.status')} value={status} onChange={(e) => setStatus(e.target.value as AdminProduct['status'] | '')}>
          <option value="">{t('admin.status.all')}</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`admin.status.${s}`)}
            </option>
          ))}
        </select>
        <button type="submit" className="btn btn-outlined">
          {t('market.search')}
        </button>
      </form>
      <Table
        key={JSON.stringify([q, status])}
        leave={leave}
        read={(cursor) => api.adminProducts({ ...(q && { q }), ...(status && { status }), ...(cursor && { cursor }) })}
        idOf={(p) => p.productId}
        nameOf={(p) => p.title}
        head={['admin.image', 'admin.name', 'market.upload.kind', 'admin.uploader', 'admin.status', 'admin.downloads', 'admin.likes', 'admin.reports']}
        cells={(p) => [
          p.photoUrl && <img key={p.photoUrl} className="market-thumb" src={p.photoUrl} alt={p.title} />,
          p.title,
          t(`market.upload.kind.${p.kind}`),
          p.uploader,
          t(`admin.status.${p.status}`),
          p.downloads,
          p.likes,
          p.reports,
        ]}
        actions={actions}
      />
    </>
  )
}

/** [댓글 삭제], shared by the comments and the comment reports. */
function useDeleteComment(api: MarketApi) {
  const { t } = useI18n()
  return (id: string, author: string | null): Action => ({ label: t('admin.deleteComment'), run: () => api.adminDeleteComment(id), confirm: fmt(t('admin.deleteCommentBody'), { author: author ?? '' }) })
}

function Reports({ api, leave }: SectionProps) {
  const { t, locale } = useI18n()
  const { hide, remove } = useProductActions(api)
  const deleteComment = useDeleteComment(api)
  const actions = (r: AdminReport): Action[] => {
    if (r.state !== 'open') return []
    const dismiss = { label: t('admin.dismiss'), run: () => api.dismissReport(r.reportId) }
    const shown = r.productStatus !== 'deleted'
    // A comment report is about the comment: the one product action says that it is one.
    if (r.commentId) return [deleteComment(r.commentId, r.commentAuthor ?? null), ...(shown ? [{ ...hide(r.productId), label: t('admin.hideProduct') }] : []), dismiss]
    return [...(shown ? [hide(r.productId), remove(r.productId, r.title)] : []), dismiss]
  }
  return (
    <Table
      leave={leave}
      read={(cursor) => api.adminReports(cursor)}
      idOf={(r) => r.reportId}
      nameOf={(r) => (r.commentId ? `${r.title}, ${t('admin.comment')} ${r.commentAuthor ?? ''}` : r.title)}
      head={['admin.target', 'admin.name', 'market.upload.kind', 'admin.productStatus', 'admin.reason', 'admin.description', 'admin.reporter', 'admin.date', 'admin.state']}
      cells={(r) => [
        r.commentId ? (
          <>
            <strong>{t('admin.comment')}</strong>
            <div className="market-comment-body">{r.commentBody || t('admin.commentRemoved')}</div>
            <div>{r.commentAuthor}</div>
          </>
        ) : (
          t('admin.product')
        ),
        r.title,
        t(`market.upload.kind.${r.kind}`),
        t(`admin.status.${r.productStatus}`),
        t(`market.report.reason.${r.reason}`),
        r.description,
        r.reporter,
        new Date(r.createdAt).toLocaleDateString(locale),
        t(`admin.state.${r.state}`),
      ]}
      actions={actions}
    />
  )
}

function Comments({ api, leave }: SectionProps) {
  const { t, locale } = useI18n()
  const deleteComment = useDeleteComment(api)
  return (
    <Table
      leave={leave}
      read={(cursor) => api.adminComments(cursor)}
      idOf={(c) => c.commentId}
      nameOf={(c) => `${c.author}, ${[...c.body].slice(0, 20).join('')}`}
      head={['admin.comment', 'admin.author', 'admin.name', 'market.upload.kind', 'admin.productStatus', 'admin.written']}
      cells={(c) => [
        <div className="market-comment-body">{c.body}</div>,
        c.author,
        c.title,
        t(`market.upload.kind.${c.kind}`),
        t(`admin.status.${c.productStatus}`),
        new Date(c.createdAt).toLocaleDateString(locale),
      ]}
      actions={(c) => [deleteComment(c.commentId, c.author)]}
    />
  )
}

function Users({ api, leave }: SectionProps) {
  const { t } = useI18n()
  return (
    <Table
      leave={leave}
      read={(cursor) => api.adminUsers(cursor)}
      idOf={(u) => u.userId}
      nameOf={(u) => u.nickname ?? u.email ?? u.userId}
      head={['admin.nickname', 'admin.email', 'admin.productCount', 'admin.storage']}
      cells={(u) => [u.nickname, u.email, u.products, size(u.storedBytes)]}
      actions={(u) => [{ label: t(u.blocked ? 'admin.unblock' : 'admin.block'), run: () => api.blockUser(u.userId, !u.blocked) }]}
    />
  )
}
