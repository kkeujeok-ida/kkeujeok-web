// The market API client (spec/market.md). Only src/market/ calls the server.
import { marketIdentity, type MarketIdentity } from './identity'

/** `code` is the server's error code, or `offline`, `unreachable`, `signedOut`, `accountChanged`, `failed`. */
export class MarketError extends Error {
  readonly code: string
  constructor(code: string) {
    super(code)
    this.code = code
  }
}

export interface MarketApi {
  terms(): Promise<{ version: string; accepted: boolean }>
  consent(version: string): Promise<void>
  me(): Promise<{ nickname: string | null }>
  setNickname(nickname: string): Promise<{ nickname: string }>
}

/** The Google account of an ID token; a token that cannot be read counts as its own account. */
function accountOf(token: string): string {
  try {
    const { sub } = JSON.parse(atob(token.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/'))) as { sub?: unknown }
    return typeof sub === 'string' ? sub : token
  } catch {
    return token
  }
}

interface Env {
  baseUrl: string | undefined
  identity: MarketIdentity
  /** A sleeping server takes about a minute to answer. */
  timeoutMs?: number
}

export function createMarketApi({ baseUrl, identity, timeoutMs = 90_000 }: Env): MarketApi {
  const base = baseUrl?.trim().replace(/\/+$/, '')

  // Whose data the screen shows: set by reads. A write for anyone else is not sent.
  let account: string | null = null

  async function send(method: string, path: string, token: string, body?: object): Promise<Response> {
    if (method === 'GET') account = accountOf(token)
    else if (accountOf(token) !== account) throw new MarketError('accountChanged')
    if (globalThis.navigator?.onLine === false) throw new MarketError('offline')
    try {
      return await fetch(base + path, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(body && { 'Content-Type': 'application/json' }) },
        ...(body && { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (e) {
      throw new MarketError((e as { name?: string }).name === 'TimeoutError' ? 'unreachable' : 'offline')
    }
  }

  async function call(method: string, path: string, body?: object): Promise<Record<string, unknown>> {
    if (!base) throw new MarketError('failed')
    const token = identity.getToken()
    if (!token) throw new MarketError('signedOut')
    let res = await send(method, path, token, body)
    if (res.status === 401) {
      const next = await identity.refresh()
      if (next) res = await send(method, path, next, body)
      if (res.status === 401) {
        if (next) identity.forget() // the new token is refused too: back to the button
        throw new MarketError('signedOut')
      }
    }
    const json = (await res.json().catch(() => null)) as (Record<string, unknown> & { error?: { code?: unknown } }) | null
    if (res.ok && json) return json
    const code = json?.error?.code
    throw new MarketError(!res.ok && typeof code === 'string' ? code : 'failed')
  }

  const check = (ok: boolean) => {
    if (!ok) throw new MarketError('failed')
  }

  return {
    async terms() {
      const { version, accepted } = await call('GET', '/v1/terms')
      check(typeof version === 'string' && typeof accepted === 'boolean')
      return { version: version as string, accepted: accepted as boolean }
    },
    async consent(version) {
      await call('POST', '/v1/terms/consent', { version })
    },
    async me() {
      const { nickname } = await call('GET', '/v1/me')
      check(nickname === null || typeof nickname === 'string')
      return { nickname: nickname as string | null }
    },
    async setNickname(value) {
      const { nickname } = await call('PUT', '/v1/me/nickname', { nickname: value })
      check(typeof nickname === 'string')
      return { nickname: nickname as string }
    },
  }
}

export const marketApi = createMarketApi({ baseUrl: import.meta.env.VITE_MARKET_API_URL, identity: marketIdentity })
