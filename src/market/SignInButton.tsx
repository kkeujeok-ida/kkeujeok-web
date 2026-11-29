import { useState } from 'react'
import { useI18n } from '../i18n'
import type { MarketIdentity } from './identity'

/** Shown only when the click on [마켓] could not get a token (opened by address, blocked popup, expired). */
export function SignInButton({ identity }: { identity: MarketIdentity }) {
  const { t } = useI18n()
  const [failed, setFailed] = useState(false)
  return (
    <>
      <button
        type="button"
        className="btn btn-primary market-signin"
        onClick={() => {
          setFailed(false)
          identity.signIn().catch(() => setFailed(true))
        }}
      >
        {t('signin.google')}
      </button>
      {failed && <p role="alert">{t('market.signInFailed')}</p>}
    </>
  )
}
