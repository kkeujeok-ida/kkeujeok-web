// Story 66.4: report a product (spec/market.md POST /v1/products/{productId}/reports).
import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { useI18n, type Key } from '../i18n'
import { MarketError, type ReportReason } from './api'
import type { MarketIdentity } from './identity'
import { SignInButton } from './SignInButton'

const REASONS: ReportReason[] = ['copyright', 'inappropriate', 'spam', 'other']
const MAX_DESCRIPTION = 1000
const ERRORS: Record<string, Key> = {
  rateLimited: 'market.error.rateLimited',
  badDescription: 'market.error.badDescription',
  offline: 'market.offline',
  signedOut: 'market.signInAgain',
}

interface Props {
  send: (report: { reason: ReportReason; description: string }) => Promise<void>
  /** Given: an expired login offers sign-in here and the input stays. */
  identity?: MarketIdentity
  notify: (text: string) => void
  /** True: the error is the popup's to handle (gone, signed out, terms, account). */
  onRefused: (code: string) => boolean
  onClose: () => void
  /** True while the request runs: the popup's back must not close the dialog then. */
  sending: RefObject<boolean>
}

// Modal, focus trapped; Cancel and Esc close it, except while sending. The input stays through every error.
export function ReportDialog({ send, identity, notify, onRefused, onClose, sending }: Props) {
  const { t } = useI18n()
  const [reason, setReason] = useState<ReportReason | null>(null)
  const [description, setDescription] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLFormElement>(null)
  // The popup can go while sending (another request's 404); a sent report is still announced.
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    box.current?.querySelector('input')?.focus()
    return () => void (alive.current = false)
  }, [])

  const submit = async () => {
    if (busy || !reason) return
    setBusy(true)
    sending.current = true
    setError('')
    try {
      await send({ reason, description })
      sending.current = false
      notify(t('market.report.received'))
      if (alive.current) onClose()
    } catch (e) {
      sending.current = false
      const code = e instanceof MarketError ? e.code : 'failed'
      if (!alive.current || onRefused(code)) return
      setError(code)
      setBusy(false)
    }
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      if (!busy) onClose()
    } else if (e.key === 'Tab') {
      // The radio group is one stop: the checked one, or the first.
      const radio = box.current!.querySelector('input:checked') ?? box.current!.querySelector('input')
      const items = [...box.current!.querySelectorAll<HTMLElement>('input, textarea, button')].filter((el) => el.tagName !== 'INPUT' || el === radio)
      const i = items.indexOf(document.activeElement as HTMLElement)
      const next = e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : (i + 1) % items.length
      e.preventDefault()
      items[next]?.focus()
    }
  }

  return (
    <div
      className="dialog-scrim"
      onKeyDown={onKeyDown}
      // A press on anything else would move the focus to the body, out of reach of Esc and Tab.
      onMouseDown={(e) => !(e.target as Element).closest('input, textarea, button') && e.preventDefault()}
    >
      <form ref={box} className="dialog" role="dialog" aria-modal="true" aria-labelledby="market-report-title" onSubmit={(e) => (e.preventDefault(), void submit())}>
        <h2 id="market-report-title" className="dialog-title">
          {t('market.report.title')}
        </h2>
        <div role="radiogroup" aria-labelledby="market-report-title" className="market-choices">
          {REASONS.map((r) => (
            <label key={r} className="market-choice">
              <input type="radio" name="market-report-reason" value={r} checked={reason === r} onChange={() => (setReason(r), setError(''))} />
              {t(`market.report.reason.${r}`)}
            </label>
          ))}
        </div>
        <label className="field">
          <span>{t('market.report.description')}</span>
          <textarea
            className="field-input"
            value={description}
            // Counted in code points, as the server does (maxLength counts UTF-16 units).
            onChange={(e) => (setDescription([...e.target.value].slice(0, MAX_DESCRIPTION).join('')), setError(''))}
          />
        </label>
        <div aria-live="polite" className="dialog-error">
          {error && t(ERRORS[error] ?? 'market.failed')}
        </div>
        {error === 'signedOut' && identity && <SignInButton identity={identity} />}
        <div className="dialog-actions">
          <button type="button" className="btn" aria-disabled={busy} onClick={() => !busy && onClose()}>
            {t('library.cancel')}
          </button>
          <button type="submit" className="btn btn-primary" aria-disabled={!reason || busy} aria-busy={busy}>
            {t('market.report.send')}
          </button>
        </div>
      </form>
    </div>
  )
}
