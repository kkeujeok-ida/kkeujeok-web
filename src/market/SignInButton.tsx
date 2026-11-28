import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../i18n'
import type { MarketIdentity } from './identity'

/** Google's own button; when its script cannot load, a notice and [다시 시도]. */
export function SignInButton({ identity }: { identity: MarketIdentity }) {
  const { t, locale } = useI18n()
  const box = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    setFailed(false)
    identity.renderButton(box.current!, locale).catch(() => live && setFailed(true))
    return () => {
      live = false
    }
  }, [identity, locale, attempt])
  return (
    <>
      <div ref={box} />
      {failed && (
        <>
          <p role="alert">{t('market.signInFailed')}</p>
          <button type="button" className="btn" onClick={() => setAttempt((n) => n + 1)}>
            {t('market.retry')}
          </button>
        </>
      )}
    </>
  )
}
