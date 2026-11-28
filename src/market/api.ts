// The market API client (spec/market.md). Only src/market/ calls the server.
import { marketIdentity, type MarketIdentity } from './identity'

/** `code` is the server's error code, or `offline`, `unreachable`, `signedOut`, `accountChanged`, `failed`. */
export class MarketError extends Error {
  readonly code: string
  /** The upload part a validation code is about. */
  readonly field: string | undefined
  constructor(code: string, field?: string) {
    super(code)
    this.code = code
    this.field = field
  }
}

export interface MarketApi {
  terms(): Promise<{ version: string; accepted: boolean }>
  consent(version: string): Promise<void>
  me(): Promise<{ nickname: string | null; blocked: boolean }>
  setNickname(nickname: string): Promise<{ nickname: string }>
  /** `existing`: the server already had this `productId` (200) and changed nothing. */
  upload(product: NewProduct): Promise<{ existing: boolean }>
}

export interface NewProduct {
  /** Client-made UUIDv7: the idempotency key of retries. */
  productId: string
  kind: 'brush' | 'paper' | 'cover'
  title: string
  description: string
  rightsConfirmed: boolean
  file: Blob
  fileName: string
  photos: Blob[]
}

/** Up to 7.5 MB over a slow line, then re-encoded by a small server. */
const UPLOAD_TIMEOUT_MS = 300_000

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

  async function send(method: string, path: string, token: string, body?: object, wait = timeoutMs): Promise<Response> {
    const form = body instanceof FormData // the browser writes its Content-Type
    if (method === 'GET') account = accountOf(token)
    else if (accountOf(token) !== account) throw new MarketError('accountChanged')
    if (globalThis.navigator?.onLine === false) throw new MarketError('offline')
    try {
      return await fetch(base + path, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(body && !form && { 'Content-Type': 'application/json' }) },
        ...(body && { body: form ? body : JSON.stringify(body) }),
        signal: AbortSignal.timeout(wait),
      })
    } catch (e) {
      throw new MarketError((e as { name?: string }).name === 'TimeoutError' ? 'unreachable' : 'offline')
    }
  }

  async function call(method: string, path: string, body?: object, wait?: number): Promise<Record<string, unknown>> {
    if (!base) throw new MarketError('failed')
    const token = identity.getToken()
    if (!token) throw new MarketError('signedOut')
    let res = await send(method, path, token, body, wait)
    if (res.status === 401) {
      const next = await identity.refresh()
      if (next) res = await send(method, path, next, body, wait)
      if (res.status === 401) {
        if (next) identity.forget() // the new token is refused too: back to the button
        throw new MarketError('signedOut')
      }
    }
    const json = (await res.json().catch(() => null)) as (Record<string, unknown> & { error?: { code?: unknown; field?: unknown } }) | null
    if (res.ok && json) return { ...json, httpStatus: res.status }
    const code = json?.error?.code
    const field = json?.error?.field
    throw new MarketError(!res.ok && typeof code === 'string' ? code : 'failed', typeof field === 'string' ? field : undefined)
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
      const { nickname, blocked } = await call('GET', '/v1/me')
      check(nickname === null || typeof nickname === 'string')
      return { nickname: nickname as string | null, blocked: blocked === true }
    },
    async setNickname(value) {
      const { nickname } = await call('PUT', '/v1/me/nickname', { nickname: value })
      check(typeof nickname === 'string')
      return { nickname: nickname as string }
    },
    async upload({ file, fileName, photos, ...meta }) {
      const form = new FormData()
      form.append('meta', JSON.stringify(meta))
      form.append('file', file, fileName)
      photos.forEach((p, i) => form.append('photos', p, `photo${i + 1}.${p.type === 'image/png' ? 'png' : 'jpg'}`))
      const { productId, httpStatus } = await call('POST', '/v1/products', form, UPLOAD_TIMEOUT_MS)
      check(typeof productId === 'string')
      return { existing: httpStatus === 200 }
    },
  }
}

export const marketApi = createMarketApi({ baseUrl: import.meta.env.VITE_MARKET_API_URL, identity: marketIdentity })
