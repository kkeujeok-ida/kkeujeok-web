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
  me(): Promise<{ nickname: string | null; blocked: boolean; usedBytes: number; quotaBytes: number }>
  setNickname(nickname: string): Promise<{ nickname: string }>
  /** `existing`: the server already had this `productId` (200) and changed nothing. */
  upload(product: NewProduct): Promise<{ existing: boolean }>
  /** Own products, newest first; `cursor` is the previous page's `nextCursor`. */
  myProducts(cursor?: string): Promise<{ items: Product[]; nextCursor: string | null }>
  update(productId: string, patch: ProductPatch): Promise<Product>
  remove(productId: string): Promise<void>
  /** The four rows of the main screen. */
  market(): Promise<MarketMain>
  /** A page of visible products; a cursor belongs to its `kind`, `q` and `sort`. */
  products(query: { kind?: Card['kind']; q?: string; sort: Sort; cursor?: string }): Promise<{ items: Card[]; nextCursor: string | null }>
  detail(productId: string): Promise<Detail>
  /** The stored file of a product; asking records the download. */
  file(productId: string): Promise<{ url: string; sha256: string; version: number }>
  /** The bytes behind a signed URL; `invalidFile` past `max` bytes. */
  download(url: string, max: number): Promise<Uint8Array>
  /** The state after the request. */
  like(productId: string, on: boolean): Promise<{ liked: boolean; likes: number }>
}

export type Sort = 'new' | 'popular'

/** A product in a list (spec/market.md Browse). `photoUrl` is signed: never stored or logged. */
export interface Card {
  productId: string
  kind: 'brush' | 'paper' | 'cover'
  title: string
  uploader: string
  photoUrl: string
  likes: number
  downloads: number
}

export interface Detail extends Card {
  description: string
  photos: { photoId: string; url: string }[]
  liked: boolean
}

export interface MarketMain {
  popular: Card[]
  latest: Card[]
  brushes: Card[]
  papers: Card[]
}

/** The owner's view of a product (spec/market.md). Photo URLs are signed: never stored or logged. */
export interface Product {
  productId: string
  kind: 'brush' | 'paper' | 'cover'
  title: string
  description: string
  status: 'public' | 'hidden'
  downloads: number
  likes: number
  photos: { photoId: string; url: string }[]
}

/** Only what changed. `photos` is the whole new list: a kept `photoId`, or a new photo. */
export interface ProductPatch {
  title?: string
  description?: string
  photos?: (string | Blob)[]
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

const photoName = (p: Blob, i: number) => `photo${i + 1}.${p.type === 'image/png' ? 'png' : 'jpg'}`
const isProduct = (p: unknown) => {
  const { productId, title, photos } = (p ?? {}) as Partial<Product>
  return typeof productId === 'string' && typeof title === 'string' && Array.isArray(photos)
}

const isCard = (c: unknown) => {
  const { productId, title, uploader, photoUrl } = (c ?? {}) as Partial<Card>
  return [productId, title, uploader, photoUrl].every((v) => typeof v === 'string')
}
const areCards = (l: unknown) => Array.isArray(l) && l.every(isCard)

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

  // Whose data the screen shows: set by `terms`, which starts every load. Nothing else is sent for anyone else.
  let account: string | null = null

  async function send(method: string, path: string, token: string, body?: object, wait = timeoutMs): Promise<Response> {
    const form = body instanceof FormData // the browser writes its Content-Type
    if (path === '/v1/terms') account = accountOf(token)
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
    if (res.status === 204) return {}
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
      const { nickname, blocked, usedBytes, quotaBytes } = await call('GET', '/v1/me')
      check(nickname === null || typeof nickname === 'string')
      return { nickname: nickname as string | null, blocked: blocked === true, usedBytes: Number(usedBytes) || 0, quotaBytes: Number(quotaBytes) || 209_715_200 }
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
      photos.forEach((p, i) => form.append('photos', p, photoName(p, i)))
      const { productId, httpStatus } = await call('POST', '/v1/products', form, UPLOAD_TIMEOUT_MS)
      check(typeof productId === 'string')
      return { existing: httpStatus === 200 }
    },
    async myProducts(cursor) {
      const { items, nextCursor } = await call('GET', `/v1/me/products${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`)
      check(Array.isArray(items) && items.every(isProduct) && (nextCursor === null || typeof nextCursor === 'string'))
      return { items: items as Product[], nextCursor: nextCursor as string | null }
    },
    async update(productId, { photos, ...meta }) {
      const form = new FormData()
      form.append('meta', JSON.stringify({ ...meta, ...(photos && { photos: photos.map((p) => (typeof p === 'string' ? p : null)) }) }))
      photos?.filter((p) => typeof p !== 'string').forEach((p, i) => form.append('photos', p, photoName(p, i)))
      const product = await call('PATCH', `/v1/products/${encodeURIComponent(productId)}`, form, UPLOAD_TIMEOUT_MS)
      check(isProduct(product))
      return product as unknown as Product
    },
    async remove(productId) {
      await call('DELETE', `/v1/products/${encodeURIComponent(productId)}`)
    },
    async market() {
      const { popular, latest, brushes, papers } = await call('GET', '/v1/market')
      check([popular, latest, brushes, papers].every(areCards))
      return { popular, latest, brushes, papers } as MarketMain
    },
    async products(query) {
      const { items, nextCursor } = await call('GET', `/v1/products?${new URLSearchParams(query)}`)
      check(areCards(items) && (nextCursor === null || typeof nextCursor === 'string'))
      return { items: items as Card[], nextCursor: nextCursor as string | null }
    },
    async detail(productId) {
      const d = await call('GET', `/v1/products/${encodeURIComponent(productId)}`)
      check(isCard(d) && typeof d.description === 'string' && Array.isArray(d.photos) && typeof d.liked === 'boolean')
      return d as unknown as Detail
    },
    async file(productId) {
      const { url, sha256, version } = await call('GET', `/v1/products/${encodeURIComponent(productId)}/file`)
      check(typeof url === 'string' && typeof sha256 === 'string' && typeof version === 'number')
      return { url: url as string, sha256: sha256 as string, version: version as number }
    },
    // R2, not the API: no ID token and no credentials.
    async download(url, max) {
      if (globalThis.navigator?.onLine === false) throw new MarketError('offline')
      const chunks: Uint8Array[] = []
      let size = 0
      try {
        const res = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(timeoutMs) })
        if (!res.ok || !res.body) throw new MarketError('failed')
        const reader = res.body.getReader()
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          if ((size += value.length) > max) {
            reader.cancel().catch(() => {})
            throw new MarketError('invalidFile')
          }
          chunks.push(value)
        }
      } catch (e) {
        if (e instanceof MarketError) throw e
        throw new MarketError((e as { name?: string }).name === 'TimeoutError' ? 'unreachable' : 'offline')
      }
      const out = new Uint8Array(size)
      chunks.reduce((at, c) => (out.set(c, at), at + c.length), 0)
      return out
    },
    async like(productId, on) {
      const { liked, likes } = await call(on ? 'PUT' : 'DELETE', `/v1/products/${encodeURIComponent(productId)}/like`)
      check(typeof liked === 'boolean' && typeof likes === 'number')
      return { liked: liked as boolean, likes: likes as number }
    },
  }
}

export const marketApi = createMarketApi({ baseUrl: import.meta.env.VITE_MARKET_API_URL, identity: marketIdentity })
