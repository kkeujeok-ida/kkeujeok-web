// Story 64.8: the market screen (`#/market`): sign-in, terms gate, top bar and profile menu; 64.10: [+] upload;
// 64.12: my products; 65.5: browsing and search; 65.9: received items.
// The server is called only while this screen is open.
import { useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useI18n } from '../i18n'
import { SNACKBAR_MS } from '../ui/snackbar'
import { MarketBrowse } from './Browse'
import { MarketError, marketApi, type MarketApi } from './api'
import { marketIdentity, type MarketIdentity } from './identity'
import { MINE_HISTORY, MyProducts } from './MyProducts'
import { NicknameDialog } from './NicknameDialog'
import { ReceivedItems } from './ReceivedItems'
import type { ReceiveDeps } from './receive'
import { SignInButton } from './SignInButton'
import { UPLOAD_HISTORY, UploadDialog } from './UploadDialog'

export const MARKET_HREF = '#/market'

/** Until this long, a wait is plain loading; after it, the server is taken to be waking up. */
export const WAKING_MS = 3000

type Phase =
  | { at: 'signIn' }
  | { at: 'loading' }
  | { at: 'error'; code: string }
  | { at: 'terms'; version: string; busy?: boolean; failed?: string }
  | { at: 'ready'; nickname: string | null; blocked: boolean }

const codeOf = (e: unknown) => (e instanceof MarketError ? e.code : 'failed')

export function MarketScreen({ onBack, api = marketApi, identity = marketIdentity, receive }: { onBack: () => void; api?: MarketApi; identity?: MarketIdentity; receive?: ReceiveDeps | undefined }) {
  const { t, locale } = useI18n()
  const [phase, setPhase] = useState<Phase>(() => ({ at: identity.getToken() ? 'loading' : 'signIn' }))
  const [waking, setWaking] = useState(false)
  const [menu, setMenu] = useState(false)
  // Where the nickname dialog was opened from; `upload` goes on to the upload popup.
  const [renaming, setRenaming] = useState<false | 'menu' | 'upload'>(false)
  const [uploading, setUploading] = useState(false)
  // My products has a history entry of its own: the browser's back returns to the market.
  // The view in place of the main screen; both share the history entry.
  const [view, setView] = useState<'mine' | 'received' | null>(null)
  const mine = view === 'mine'
  useEffect(() => {
    if (!view) return
    const onPop = () => {
      if (window.history.state?.marketMine) return
      setView(null)
      title.current?.focus()
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [view])
  const [notice, setNotice] = useState('')
  // The submitted search text; null: the search input is closed.
  const [query, setQuery] = useState<string | null>(null)
  // An upload reads the browse lists again.
  const [published, setPublished] = useState(0)
  const search = useRef<HTMLButtonElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  // Focus only on opening: coming back from my products must not take it.
  const openSearch = () => {
    flushSync(() => setQuery(''))
    searchInput.current?.focus()
  }
  const closeSearch = () => {
    setQuery(null)
    search.current?.focus()
  }
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), SNACKBAR_MS)
    return () => clearTimeout(timer)
  }, [notice])
  const plus = useRef<HTMLButtonElement>(null)
  const profile = useRef<HTMLButtonElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  // The screen replaced the library: move focus to its heading so the change is announced.
  useEffect(() => title.current?.focus(), [])

  // An answer that arrives after the screen is closed must not start another request.
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => void (alive.current = false)
  }, [])
  // Loads can overlap; only the newest answer is shown.
  const loadSeq = useRef(0)
  const load = useCallback(async () => {
    if (!alive.current) return
    const mine = ++loadSeq.current
    setPhase({ at: 'loading' })
    let next: Phase
    try {
      const terms = await api.terms()
      next = terms.accepted ? { at: 'ready', ...(await api.me()) } : { at: 'terms', version: terms.version }
    } catch (e) {
      next = codeOf(e) === 'signedOut' ? { at: 'signIn' } : { at: 'error', code: codeOf(e) }
    }
    if (mine === loadSeq.current) setPhase(next)
  }, [api])
  useEffect(() => {
    if (identity.getToken()) void load()
    return () => void loadSeq.current++
  }, [identity, load])
  const signingIn = phase.at === 'signIn'
  useEffect(() => {
    if (!signingIn) return
    return identity.subscribe(() => identity.getToken() && void load())
  }, [signingIn, identity, load])
  useEffect(() => {
    setWaking(false)
    if (phase.at !== 'loading') return
    const timer = setTimeout(() => setWaking(true), WAKING_MS)
    return () => clearTimeout(timer)
  }, [phase.at])

  async function agree(version: string) {
    setPhase({ at: 'terms', version, busy: true })
    try {
      await api.consent(version)
    } catch (e) {
      const code = codeOf(e)
      if (code === 'termsVersionMismatch' || code === 'accountChanged') return void load()
      return setPhase(code === 'signedOut' ? { at: 'signIn' } : { at: 'terms', version, failed: code })
    }
    void load()
  }

  const closeRename = () => {
    setRenaming(false)
    ;(renaming === 'upload' ? plus : profile).current?.focus()
  }
  // The popup has a history entry of its own, so that the browser's back closes it and not the market.
  const openUpload = () => {
    window.history.pushState(UPLOAD_HISTORY, '')
    setUploading(true)
  }
  const closeUpload = (stale?: boolean) => {
    if (window.history.state?.marketUpload) window.history.back()
    setUploading(false)
    plus.current?.focus()
    if (stale) void load()
  }
  const openView = (next: 'mine' | 'received') => {
    setMenu(false)
    title.current?.focus()
    if (!view) window.history.pushState(MINE_HISTORY, '')
    setView(next)
  }
  // The Korean pages are at the root, the English ones under /en/.
  const prefix = locale === 'ko' ? '' : '/en'
  const page = (path: 'terms' | 'privacy', label: string, className?: string) => (
    <a className={className} href={`${prefix}/${path}`} target="_blank" rel="noopener noreferrer">
      {label}
    </a>
  )

  return (
    <main className="market" aria-labelledby="market-title">
      <header className="market-bar">
        <button type="button" className="btn btn-icon" aria-label={t(view ? 'market.mine.back' : 'market.back')} onClick={() => (view ? window.history.back() : phase.at === 'ready' && query !== null ? closeSearch() : onBack())}>
          <span aria-hidden="true">←</span>
        </button>
        <h1 id="market-title" ref={title} tabIndex={-1} className={query !== null && !view ? 'sr-only' : 'library-heading'}>
          {t(mine ? 'market.mine' : view ? 'market.receivedItems' : 'market.title')}
        </h1>
        {phase.at === 'ready' && !view && query !== null && (
          <form role="search" className="market-search" onSubmit={(e) => (e.preventDefault(), setQuery(new FormData(e.currentTarget).get('q') as string))}>
            <input
              className="field-input"
              type="search"
              name="q"
              ref={searchInput}
              defaultValue={query}
              aria-label={t('market.searchHint')}
              placeholder={t('market.searchHint')}
              onKeyDown={(e) => e.key === 'Escape' && !e.nativeEvent.isComposing && (e.preventDefault(), closeSearch())}
            />
          </form>
        )}
        {phase.at === 'ready' && !view && (
          <button ref={search} type="button" className="btn btn-icon market-search-toggle" aria-label={t(query === null ? 'market.search' : 'market.searchClose')} onClick={() => (query === null ? openSearch() : closeSearch())}>
            <span aria-hidden="true">{query === null ? '⌕' : '×'}</span>
          </button>
        )}
        {phase.at === 'ready' && !view && (
          <button
            ref={plus}
            type="button"
            className="btn btn-icon market-upload"
            data-tour="market-upload"
            aria-label={t('market.upload')}
            aria-disabled={phase.blocked}
            aria-describedby={phase.blocked ? 'market-blocked' : undefined}
            onClick={() => !phase.blocked && (phase.nickname ? openUpload() : setRenaming('upload'))}
          >
            <span aria-hidden="true">+</span>
          </button>
        )}
        {/* Also without the server: the received items are on this device. */}
        {phase.at !== 'terms' && (phase.at === 'ready' || receive) && (
          <div
            className="market-profile"
            onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setMenu(false)}
            onKeyDown={(e) => {
              if (e.key !== 'Escape' || !menu) return
              e.preventDefault()
              setMenu(false)
              profile.current?.focus()
            }}
          >
            <button ref={profile} type="button" className="btn" aria-expanded={menu} onClick={() => setMenu(!menu)}>
              <span className="market-avatar" aria-hidden="true" />
              <span className="sr-only">{t('market.profile')}</span>
              {phase.at === 'ready' && phase.nickname && <span>{phase.nickname}</span>}
            </button>
            {menu && (
              <div className="market-menu">
                {receive && (
                  <button type="button" className="btn" onClick={() => openView('received')}>
                    {t('market.receivedItems')}
                  </button>
                )}
                {phase.at === 'ready' && (
                  <>
                    <button type="button" className="btn" onClick={() => openView('mine')}>
                      {t('market.mine')}
                    </button>
                    <button type="button" className="btn" onClick={() => (setMenu(false), setRenaming('menu'))}>
                      {t('market.changeNickname')}
                    </button>
                  </>
                )}
                {page('terms', t('market.terms'), 'btn')}
              </div>
            )}
          </div>
        )}
      </header>
      {phase.at === 'ready' && phase.blocked && (
        <p id="market-blocked" className="market-blocked">
          {t('market.error.blocked')}
        </p>
      )}

      {/* Hidden, not removed, behind my products: back finds the same tab and pages. */}
      {phase.at === 'ready' && (
        <div hidden={view !== null}>
          <MarketBrowse
            key={published}
            api={api}
            identity={identity}
            nickname={phase.nickname}
            onNickname={(nickname) => setPhase({ ...phase, nickname })}
            blocked={phase.blocked}
            query={query}
            heading={title}
            notify={setNotice}
            receive={receive}
            // A 401 goes straight to sign-in, so it cannot loop.
            onLeave={(code) => (code === 'signedOut' ? setPhase({ at: 'signIn' }) : void load())}
          />
        </div>
      )}

      {mine && phase.at === 'ready' && (
        <MyProducts api={api} identity={identity} heading={title} notify={setNotice} onSignedOut={() => setPhase({ at: 'signIn' })} onStale={() => void load()} />
      )}

      {view === 'received' && receive && <ReceivedItems receive={receive} api={phase.at === 'ready' ? api : undefined} heading={title} notify={setNotice} />}

      {view !== 'received' && phase.at === 'signIn' && (
        <div className="market-state">
          <p>{t('market.signInPrompt')}</p>
          <SignInButton identity={identity} />
        </div>
      )}
      {view !== 'received' && phase.at === 'loading' && (
        <div className="market-state" role="status">
          <p>{t(waking ? 'market.waking' : 'market.loading')}</p>
          <progress aria-label={t('market.loading')} />
        </div>
      )}
      {view !== 'received' && phase.at === 'error' && (
        <div className="market-state">
          <p role="alert">{t(phase.code === 'offline' ? 'market.offline' : 'market.failed')}</p>
          <button type="button" className="btn" onClick={() => void load()}>
            {t('market.retry')}
          </button>
        </div>
      )}
      {view !== 'received' && phase.at === 'terms' && (
        <section className="market-state market-terms" aria-labelledby="market-terms-title">
          <h2 id="market-terms-title" className="dialog-title">
            {t('market.consent.title')}
          </h2>
          <ul>
            <li>{t('market.consent.license')}</li>
            <li>{t('market.consent.rights')}</li>
            <li>{t('market.consent.stored')}</li>
            <li>{t('market.consent.deletion')}</li>
          </ul>
          <p className="market-links">
            {page('terms', t('market.consent.termsLink'))}
            {page('privacy', t('market.consent.privacyLink'))}
          </p>
          <div role="alert" className="dialog-error">
            {phase.failed && t(phase.failed === 'offline' ? 'market.offline' : 'market.failed')}
          </div>
          <button type="button" className="btn btn-primary" aria-disabled={phase.busy} aria-busy={phase.busy} onClick={() => !phase.busy && void agree(phase.version)}>
            {t('market.consent.agree')}
          </button>
        </section>
      )}
      {renaming && phase.at === 'ready' && (
        <NicknameDialog
          api={api}
          identity={identity}
          initial={phase.nickname ?? ''}
          onSaved={(nickname) => {
            setPhase({ ...phase, nickname })
            if (renaming !== 'upload') return closeRename()
            setRenaming(false)
            openUpload()
          }}
          onStale={() => (setRenaming(false), void load())}
          onClose={closeRename}
        />
      )}
      {uploading && phase.at === 'ready' && (
        <UploadDialog api={api} identity={identity} onDone={(unapplied) => (closeUpload(), setPublished((n) => n + 1), setNotice(t(unapplied ? 'market.upload.unapplied' : 'market.upload.done')))} onClose={closeUpload} />
      )}
      <div role="status" className="snackbar market-notice">
        {notice}
      </div>
    </main>
  )
}
