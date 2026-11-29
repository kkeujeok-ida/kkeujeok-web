// Epic 68: the comments of a product detail (spec/market.md Comments). What may be written follows the server's `role`.
import { useEffect, useRef, useState, useSyncExternalStore, type RefObject, type SyntheticEvent } from 'react'
import { createPortal } from 'react-dom'
import { useI18n, type Key } from '../i18n'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { MarketError, type Comment, type CommentRole, type MarketApi } from './api'
import type { MarketIdentity } from './identity'
import { NicknameDialog } from './NicknameDialog'
import { ReportDialog } from './ReportDialog'
import { SignInButton } from './SignInButton'
import { marketText } from './validation'

const MAX_COMMENT = 500
const ERRORS: Record<string, Key> = {
  badComment: 'market.error.badComment',
  rateLimited: 'market.error.commentRateLimited',
  notReceived: 'market.error.notReceived',
  notOwner: 'market.error.notOwner',
  commentGone: 'market.error.commentGone',
  offline: 'market.offline',
  signedOut: 'market.signInAgain',
}
const codeOf = (e: unknown) => (e instanceof MarketError ? e.code : 'failed')

interface Props {
  api: MarketApi
  identity: MarketIdentity
  productId: string
  blocked: boolean
  /** Null: the first comment asks for a nickname. Absent: the uploader, who has one. */
  nickname?: string | null
  onNickname?: (nickname: string) => void
  notify: (text: string) => void
  /** Raised after a receive: the role is asked again. */
  refresh?: number
  /** The product is no longer visible. */
  onGone: () => void
  /** The terms or the Google account changed. */
  onLeave: (code: string) => void
  /** Set while a dialog of this section is open: the popup's back calls it instead of closing. */
  back: RefObject<(() => void) | null>
}

type Dialog = { at: 'delete' | 'report'; id: string } | { at: 'nickname'; parentId: string } | null

export function Comments({ api, identity, productId, blocked: wasBlocked, nickname, onNickname, notify, refresh = 0, onGone, onLeave, back }: Props) {
  const { t, locale } = useI18n()
  const [list, setList] = useState<{ items: Comment[]; nextCursor: string | null; role: CommentRole } | null>(null)
  const [loadFailed, setLoadFailed] = useState('')
  const [loading, setLoading] = useState(true)
  /** Typed text per parent id; '' is the new top-level comment. */
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [replying, setReplying] = useState('')
  /** The last failed write; `at` is its form's parent id. */
  const [error, setError] = useState<{ code: string; at: string } | null>(null)
  const [sending, setSending] = useState(false)
  const [blocked, setBlocked] = useState(wasBlocked)
  const [dialog, setDialog] = useState<Dialog>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const reportSending = useRef(false)
  const from = useRef<HTMLElement | null>(null)
  const section = useRef<HTMLElement>(null)
  const alive = useRef(true)
  const seq = useRef(0) // only the newest list answer counts
  const shown = useRef(0)
  shown.current = list?.items.length ?? 0
  const token = useSyncExternalStore(identity.subscribe, identity.getToken)

  /** True when the popup takes care of this code. A signed-out user stays: the typed text must not go. */
  const leaves = (code: string) => {
    if (code !== 'termsRequired' && code !== 'accountChanged') return false
    onLeave(code)
    return true
  }

  /** Without `cursor`, reads again at least as many as are shown. */
  async function load(cursor?: string) {
    const mine = ++seq.current
    const wanted = shown.current
    setLoading(true)
    setLoadFailed('')
    try {
      let page = await api.comments(productId, cursor)
      const items = [...page.items]
      while (!cursor && page.nextCursor && items.length < wanted) {
        page = await api.comments(productId, page.nextCursor)
        items.push(...page.items)
      }
      if (!alive.current || mine !== seq.current) return
      setList((old) => ({ items: [...new Map([...(cursor ? (old?.items ?? []) : []), ...items].map((c) => [c.commentId, c])).values()], nextCursor: page.nextCursor, role: page.role }))
    } catch (e) {
      if (!alive.current || mine !== seq.current) return
      const code = codeOf(e)
      if (code === 'notFound') return onGone()
      if (leaves(code)) return
      setLoadFailed(code)
    }
    setLoading(false)
  }
  useEffect(() => {
    alive.current = true
    void load()
    return () => void (alive.current = false)
  }, [refresh])

  const close = () => {
    setDialog(null)
    setDeleteError('')
    // The pressed button may be gone with its comment.
    if (from.current?.isConnected) from.current.focus()
    else section.current?.focus()
  }
  useEffect(() => {
    back.current = dialog && (() => void (!deleting && !reportSending.current && close()))
    return () => void (back.current = null)
  })
  const open = (next: Dialog, button: HTMLElement) => {
    from.current = button
    setDialog(next)
  }

  async function send(parentId: string, named = nickname !== null) {
    if (sending) return
    const check = marketText({ fn: 'comment', value: drafts[parentId] ?? '' })
    if (!check.ok) return setError({ code: check.error, at: parentId })
    if (!named) return open({ at: 'nickname', parentId }, document.activeElement as HTMLElement)
    setSending(true)
    setError(null)
    try {
      await api.addComment(productId, check.value, parentId || undefined)
      if (!alive.current) return
      setDrafts((d) => ({ ...d, [parentId]: '' }))
      setReplying('')
      await load()
    } catch (e) {
      if (!alive.current) return
      const code = codeOf(e)
      if (leaves(code)) return
      if (code === 'blocked') setBlocked(true)
      else if (code === 'nicknameRequired') setDialog({ at: 'nickname', parentId })
      else if (code === 'notFound') {
        // The parent or the product: the list tells which.
        setError({ code: 'commentGone', at: '' })
        await load()
      } else setError({ code, at: parentId })
    }
    if (alive.current) setSending(false)
  }

  async function destroy(id: string) {
    setDeleting(true)
    setDeleteError('')
    try {
      await api.deleteComment(id)
    } catch (e) {
      if (!alive.current) return
      const code = codeOf(e)
      if (leaves(code)) return
      if (code !== 'notFound') {
        setDeleting(false)
        return setDeleteError(code)
      }
    }
    if (!alive.current) return
    setDeleting(false)
    setDialog(null)
    section.current?.focus()
    await load()
  }

  const form = (parentId: string, label: Key) => (
    <form onSubmit={(e) => (e.preventDefault(), !blocked && void send(parentId))}>
      <label className="field">
        <span>{t(label)}</span>
        <textarea
          className="field-input"
          autoFocus={!!parentId}
          disabled={blocked}
          aria-describedby={blocked ? 'market-comment-blocked' : undefined}
          value={drafts[parentId] ?? ''}
          // Counted in code points, as the server does (maxLength counts UTF-16 units).
          onChange={(e) => (setDrafts({ ...drafts, [parentId]: [...e.target.value].slice(0, MAX_COMMENT).join('') }), setError(null))}
        />
      </label>
      {blocked && <p id="market-comment-blocked">{t('market.comment.blocked')}</p>}
      <div aria-live="polite" className="dialog-error">
        {error?.at === parentId && error.code !== 'commentGone' && t(ERRORS[error.code] ?? 'market.failed')}
      </div>
      {error?.at === parentId && error.code === 'signedOut' && !token && <SignInButton identity={identity} />}
      <button type="submit" className="btn btn-outlined market-comment-send" aria-disabled={blocked || sending} aria-busy={sending}>
        {t('market.comment.send')}
      </button>
    </form>
  )

  const comment = (c: Comment) =>
    c.body === null ? (
      <p className="market-card-meta">{t('market.comment.deleted')}</p>
    ) : (
      <>
        <p className="market-card-meta">{[c.author, ...(c.byUploader ? [t('market.comment.uploader')] : []), new Date(c.createdAt).toLocaleDateString(locale)].join(' · ')}</p>
        <p className="market-comment-body">{c.body}</p>
        <button type="button" className="btn" aria-haspopup="dialog" aria-label={`${c.author}, ${t(c.mine ? 'market.comment.delete' : 'market.report')}`} onClick={(e) => open({ at: c.mine ? 'delete' : 'report', id: c.commentId }, e.currentTarget)}>
          {t(c.mine ? 'market.comment.delete' : 'market.report')}
        </button>
      </>
    )

  // Beside the popup in the DOM, and its events stop here: Esc, Tab and outside clicks are the dialog's alone.
  const stop = (e: SyntheticEvent) => e.stopPropagation()

  return (
    <section ref={section} tabIndex={-1} className="market-comments" aria-label={t('market.comments')}>
      <h3>{t('market.comments')}</h3>
      {list?.role === 'receiver' && form('', 'market.comment.input')}
      {error?.code === 'commentGone' && <p role="alert">{t('market.error.commentGone')}</p>}
      {loading && !list && <p role="status">{t('market.loading')}</p>}
      {list && list.items.length === 0 && !list.nextCursor && <p>{t('market.comment.empty')}</p>}
      {list && (
        <ul>
          {list.items.map((c) => (
            <li key={c.commentId}>
              {comment(c)}
              {list.role === 'uploader' && c.body !== null && (
                <button type="button" className="btn market-comment-reply" aria-expanded={replying === c.commentId} aria-label={`${c.author}, ${t('market.comment.reply')}`} onClick={() => setReplying(replying === c.commentId ? '' : c.commentId)}>
                  {t('market.comment.reply')}
                </button>
              )}
              {!!c.replies?.length && (
                <ul>
                  {c.replies.map((r) => (
                    <li key={r.commentId}>{comment(r)}</li>
                  ))}
                </ul>
              )}
              {list.role === 'uploader' && c.body !== null && replying === c.commentId && form(c.commentId, 'market.comment.replyInput')}
            </li>
          ))}
        </ul>
      )}
      {loadFailed && (
        <p role="alert">
          {t(loadFailed === 'offline' ? 'market.offline' : loadFailed === 'signedOut' ? 'market.signInAgain' : 'market.comment.loadFailed')}{' '}
          <button type="button" className="btn" onClick={() => void load()}>
            {t('market.retry')}
          </button>
        </p>
      )}
      {loadFailed === 'signedOut' && !token && <SignInButton identity={identity} />}
      {list?.nextCursor && (
        <button type="button" className="btn btn-outlined market-comment-more" aria-disabled={loading} onClick={() => !loading && void load(list.nextCursor!)}>
          {t('market.mine.more')}
        </button>
      )}
      {dialog &&
        createPortal(
          <div onKeyDown={stop} onMouseDown={stop} onClick={stop}>
            {dialog.at === 'delete' && (
              <ConfirmDialog
                body={t('market.comment.deleteBody')}
                confirmLabel={t('market.comment.delete')}
                cancelLabel={t('library.cancel')}
                destructive
                busy={deleting}
                error={
                  deleteError && (
                    <>
                      {t(deleteError === 'rateLimited' ? 'market.error.rateLimited' : (ERRORS[deleteError] ?? 'market.failed'))}
                      {deleteError === 'signedOut' && !token && <SignInButton identity={identity} />}
                    </>
                  )
                }
                onConfirm={() => void destroy(dialog.id)}
                onCancel={close}
              />
            )}
            {dialog.at === 'report' && (
              <ReportDialog
                send={(r) => api.reportComment(dialog.id, r)}
                identity={identity}
                notify={notify}
                sending={reportSending}
                onClose={close}
                onRefused={(code) => {
                  if (code !== 'notFound') return leaves(code)
                  close()
                  setError({ code: 'commentGone', at: '' })
                  void load()
                  return true
                }}
              />
            )}
            {dialog.at === 'nickname' && (
              <NicknameDialog
                api={api}
                identity={identity}
                initial=""
                onSaved={(saved) => {
                  setDialog(null)
                  onNickname?.(saved)
                  void send(dialog.parentId, true)
                }}
                onStale={() => (setDialog(null), onLeave('accountChanged'))}
                onClose={close}
              />
            )}
          </div>,
          document.body,
        )}
    </section>
  )
}
