// "Sign in with Google" for the market (Story 64.8): an ID token for the web client id, kept in
// this module's memory only. Apart from the Drive token model (drive/auth.ts), which only lends
// the GIS script loader. Nothing here runs until the market screen asks.
import { loadGisScript } from '../drive/auth'

// Only the slice of google.accounts.id that is used.
interface GoogleId {
  initialize(cfg: { client_id: string; auto_select: boolean; callback: (r: { credential?: string }) => void }): void
  renderButton(parent: HTMLElement, options: Record<string, string>): void
  prompt(moment?: (n: { isSkippedMoment(): boolean; isDismissedMoment(): boolean; getDismissedReason(): string }) => void): void
  cancel(): void
  disableAutoSelect(): void
}
const gisId = () => (globalThis as { google?: { accounts?: { id?: GoogleId } } }).google?.accounts?.id

export interface MarketIdentity {
  getToken(): string | null
  subscribe(fn: () => void): () => void
  /** Draws Google's button into `parent`; rejects when the script cannot be loaded. */
  renderButton(parent: HTMLElement, locale: string): Promise<void>
  /** A new token without a click; null when Google gives none. The old token is dropped. */
  refresh(): Promise<string | null>
  /** Sign-out: drops the token and stops Google from picking the account by itself. */
  forget(): void
}

export function createMarketIdentity({ clientId, loadScript, refreshTimeoutMs = 10_000 }: { clientId: string | undefined; loadScript: () => Promise<void>; refreshTimeoutMs?: number }): MarketIdentity {
  let token: string | null = null
  let initialized: GoogleId | null = null
  // Raised by `forget`: an answer to something started before the sign-out is not kept.
  let generation = 0
  let settle: ((token: string | null) => void) | null = null
  let flight: Promise<string | null> | null = null
  const listeners = new Set<() => void>()
  const set = (next: string | null) => {
    token = next
    listeners.forEach((fn) => fn())
  }

  async function ready(): Promise<GoogleId> {
    const id = clientId?.trim()
    if (!id) throw new Error('market sign-in is not configured')
    await loadScript()
    const gis = gisId()
    if (!gis) throw new Error('gis unavailable')
    if (initialized !== gis) {
      const started = generation
      gis.initialize({
        client_id: id,
        auto_select: true,
        callback: (r) => {
          if (!r.credential || started !== generation) return // asked for before a sign-out
          set(r.credential)
          settle?.(r.credential)
        },
      })
      initialized = gis
    }
    return gis
  }

  return {
    getToken: () => token,
    subscribe(fn) {
      listeners.add(fn)
      return () => void listeners.delete(fn)
    },
    async renderButton(parent, locale) {
      const gis = await ready()
      gis.renderButton(parent, { theme: 'outline', size: 'large', text: 'signin_with', locale })
    },
    refresh() {
      token = null // refused by the server: not offered again
      flight ??= (async () => {
        const started = generation
        try {
          const gis = await ready()
          if (started !== generation) return null
          return await new Promise<string | null>((resolve) => {
            const done = (t: string | null) => {
              clearTimeout(timer)
              settle = null
              resolve(started === generation ? t : null)
            }
            const timer = setTimeout(() => {
              gis.cancel() // a prompt left up would sign in long after we gave up
              done(null)
            }, refreshTimeoutMs)
            settle = done
            gis.prompt((n) => {
              // A returned credential also "dismisses": that one is the callback's to answer.
              if (n.isSkippedMoment() || (n.isDismissedMoment() && n.getDismissedReason() !== 'credential_returned')) done(null)
            })
          })
        } catch {
          return null
        }
      })().finally(() => {
        flight = null
      })
      return flight
    },
    forget() {
      generation++
      settle?.(null)
      initialized?.cancel()
      initialized?.disableAutoSelect()
      initialized = null // the next use brings a callback of the new generation
      set(null)
    },
  }
}

export const marketIdentity = createMarketIdentity({ clientId: import.meta.env.VITE_GOOGLE_CLIENT_ID, loadScript: loadGisScript })
