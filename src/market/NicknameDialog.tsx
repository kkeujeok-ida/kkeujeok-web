import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import { useI18n, type Key } from '../i18n'
import { MarketError, type MarketApi } from './api'
import type { MarketIdentity } from './identity'
import { SignInButton } from './SignInButton'
import { marketText } from './validation'

const ERRORS: Record<string, Key> = {
  badNickname: 'market.error.badNickname',
  nicknameTaken: 'market.error.nicknameTaken',
  rateLimited: 'market.error.rateLimited',
  offline: 'market.offline',
  signedOut: 'market.signInAgain',
}

interface Props {
  api: MarketApi
  identity: MarketIdentity
  initial: string
  onSaved: (nickname: string) => void
  /** The terms or the Google account changed since this screen loaded. */
  onStale: () => void
  onClose: () => void
}

// Modal, focus trapped, Esc closes. The input stays through every error, a new sign-in included.
export function NicknameDialog({ api, identity, initial, onSaved, onStale, onClose }: Props) {
  const { t } = useI18n()
  const [value, setValue] = useState(initial)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const heading = t(initial ? 'market.changeNickname' : 'market.setNickname')
  const box = useRef<HTMLFormElement>(null)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => input.current?.select(), [])
  // A save that answers after Cancel must not touch the screen, or a dialog opened since.
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => void (alive.current = false)
  }, [])
  const token = useSyncExternalStore(identity.subscribe, identity.getToken)
  const needsSignIn = error === 'signedOut' && !token

  const submit = async () => {
    if (busy) return
    const check = marketText({ fn: 'nickname', value })
    if (!check.ok) return setError(check.error)
    setBusy(true)
    setError(null)
    try {
      const { nickname } = await api.setNickname(check.value)
      if (alive.current) onSaved(nickname)
    } catch (e) {
      const code = e instanceof MarketError ? e.code : 'failed'
      if (!alive.current) return
      if (code === 'termsRequired' || code === 'accountChanged') return onStale()
      setError(code)
      setBusy(false)
    }
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    } else if (e.key === 'Tab') {
      const items = [...box.current!.querySelectorAll<HTMLElement>('input, button, iframe, [role="button"]')]
      const i = items.indexOf(document.activeElement as HTMLElement)
      const next = e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : (i + 1) % items.length
      e.preventDefault()
      items[next]?.focus()
    }
  }

  return (
    <div className="dialog-scrim" onKeyDown={onKeyDown}>
      <form ref={box} className="dialog" role="dialog" aria-modal="true" aria-label={heading} onSubmit={(e) => (e.preventDefault(), void submit())}>
        <h2 className="dialog-title">{heading}</h2>
        <label className="field">
          <span>{t('market.nickname')}</span>
          <input ref={input} className="field-input" value={value} autoComplete="off" onChange={(e) => (setValue(e.target.value), setError(null))} />
        </label>
        <div aria-live="polite" className="dialog-error">
          {error && (error !== 'signedOut' || needsSignIn) && t(ERRORS[error] ?? 'market.failed')}
        </div>
        {needsSignIn && <SignInButton identity={identity} />}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose}>
            {t('library.cancel')}
          </button>
          <button type="submit" className="btn btn-primary" aria-disabled={busy} aria-busy={busy}>
            {t('folder.save')}
          </button>
        </div>
      </form>
    </div>
  )
}
