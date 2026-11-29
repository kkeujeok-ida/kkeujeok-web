// The market's identity (Story 64.8, AD-24): an access token for the account signed in to the app, asked with
// `openid email` only, so the server never gets one that reaches Drive. Kept in this module's memory only,
// apart from the Drive token (drive/auth.ts), which lends the account and the script loader.
import { auth, fetchUserinfo, loadGisScript, type Account } from '../drive/auth'

const SCOPE = 'openid email'

// Only the slice of google.accounts.oauth2 that is used.
interface TokenClients {
  initTokenClient(cfg: {
    client_id: string
    scope: string
    include_granted_scopes: boolean
    prompt: string
    login_hint?: string
    callback: (r: { access_token?: string }) => void
    error_callback: () => void
  }): { requestAccessToken(): void }
}
const oauth2 = () => (globalThis as { google?: { accounts?: { oauth2?: TokenClients } } }).google?.accounts?.oauth2

export interface MarketIdentity {
  getToken(): string | null
  /** The `sub` the token belongs to. */
  account(): string | null
  subscribe(fn: () => void): () => void
  /** Asks Google for a token; call from a click (a popup closes by itself). Rejects when Google gives none. */
  signIn(): Promise<void>
  /** The server refused the token: it is dropped. A new one needs a click, so the answer is null here. */
  refresh(): Promise<string | null>
  /** Sign-out: drops the token. */
  forget(): void
}

export function createMarketIdentity({ clientId, loadScript, appAccount, lookUp = fetchUserinfo }: { clientId: string | undefined; loadScript: () => Promise<void>; appAccount: () => Account | null; lookUp?: (token: string) => Promise<Account | null> }): MarketIdentity {
  let token: string | null = null
  let sub: string | null = null
  // Raised by `forget`: an answer to something started before the sign-out is not kept.
  let generation = 0
  let flight: Promise<void> | null = null
  const listeners = new Set<() => void>()
  const set = (next: string | null, who: string | null) => {
    token = next
    sub = who
    listeners.forEach((fn) => fn())
  }

  async function ask(): Promise<void> {
    const id = clientId?.trim()
    if (!id) throw new Error('market sign-in is not configured')
    const started = generation
    // No await when the script is there: the popup must open inside the click.
    if (!oauth2()) await loadScript()
    const gis = oauth2()
    if (!gis) throw new Error('gis unavailable')
    const app = appAccount()
    const next = await new Promise<string>((resolve, reject) => {
      gis
        .initTokenClient({
          client_id: id,
          scope: SCOPE,
          include_granted_scopes: false, // without this the token would carry the Drive grant too
          prompt: '',
          ...(app?.email && { login_hint: app.email }),
          callback: (r) => (r.access_token ? resolve(r.access_token) : reject(new Error('no token'))),
          error_callback: () => reject(new Error('popup failed')),
        })
        .requestAccessToken()
    })
    const who = await lookUp(next)
    // Another account's token would act on the market as that person.
    if (!who || (app && who.sub !== app.sub)) throw new Error('another account')
    if (started === generation) set(next, who.sub)
  }

  return {
    getToken: () => token,
    account: () => sub,
    subscribe(fn) {
      listeners.add(fn)
      return () => void listeners.delete(fn)
    },
    signIn() {
      flight ??= ask().finally(() => {
        flight = null
      })
      return flight
    },
    async refresh() {
      set(null, null)
      return null
    },
    forget() {
      generation++
      set(null, null)
    },
  }
}

export const marketIdentity = createMarketIdentity({ clientId: import.meta.env.VITE_GOOGLE_CLIENT_ID, loadScript: loadGisScript, appAccount: () => auth.getState().account })
