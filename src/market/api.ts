// The market API client (spec/market.md). Only src/market/ calls the server.
import { marketIdentity, type MarketIdentity } from './identity'
import type { DiaryMarks } from './validation'

/** `code` is the server's error code, or `offline`, `unreachable`, `signedOut`, `accountChanged`, `failed`. */
export type ProductKind = 'brush' | 'paper' | 'cover' | 'diary' | 'iconpack'

export class MarketError extends Error {
  readonly code: string
  /** The upload part a validation code is about. */
  readonly field: string | undefined
  /** The icon (from 0) and its reason of a refused icon pack. */
  readonly index: number | undefined
  readonly reason: string | undefined
  constructor(code: string, field?: string, index?: number, reason?: string) {
    super(code)
    this.code = code
    this.field = field
    this.index = index
    this.reason = reason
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
  /** `existing`: the product already had this `uploadId` (200) and nothing changed. */
  newVersion(productId: string, version: NewVersion): Promise<{ product: Product; existing: boolean }>
  /** The latest version of each visible product of `ids` (1..100). */
  versions(ids: string[]): Promise<{ productId: string; version: number }[]>
  comments(productId: string, cursor?: string): Promise<Page<Comment> & { role: CommentRole }>
  /** A reply with `parentId`. */
  addComment(productId: string, body: string, parentId?: string): Promise<void>
  deleteComment(commentId: string): Promise<void>
  reportComment(commentId: string, report: { reason: ReportReason; description: string }): Promise<void>
  /** The four rows of the main screen. */
  market(): Promise<MarketMain>
  /** A page of visible products; a cursor belongs to its `kind`, `q` and `sort`. */
  products(query: { kind?: Card['kind']; q?: string; sort: Sort; cursor?: string }): Promise<{ items: Card[]; nextCursor: string | null }>
  detail(productId: string): Promise<Detail>
  /** The stored file of a product; asking records the download. */
  file(productId: string): Promise<{ url: string; sha256: string; version: number; pages?: unknown }>
  /** The bytes behind a signed URL; `invalidFile` past `max` bytes. */
  download(url: string, max: number): Promise<Uint8Array>
  /** The state after the request. */
  like(productId: string, on: boolean): Promise<{ liked: boolean; likes: number }>
  report(productId: string, report: { reason: ReportReason; description: string }): Promise<void>
  /** The admin paths (spec/market.md Admin). `adminOverview` starts every admin load. */
  adminOverview(): Promise<AdminOverview>
  adminProducts(query: { q?: string; status?: AdminProduct['status']; cursor?: string }): Promise<Page<AdminProduct>>
  adminProduct(productId: string, change: 'hide' | 'unhide' | 'restore' | 'delete'): Promise<void>
  adminReports(cursor?: string): Promise<Page<AdminReport>>
  dismissReport(reportId: string): Promise<void>
  adminComments(cursor?: string): Promise<Page<AdminComment>>
  adminDeleteComment(commentId: string): Promise<void>
  adminUsers(cursor?: string): Promise<Page<AdminUser>>
  blockUser(userId: string, on: boolean): Promise<void>
}

export interface Page<T> {
  items: T[]
  nextCursor: string | null
}

export interface AdminOverview {
  products: number
  users: number
  openReports: number
  storedBytes: number
  quotaBytes: number
}

export interface AdminProduct {
  productId: string
  kind: Card['kind']
  title: string
  uploader: string
  status: 'public' | 'hidden' | 'deleted'
  photoUrl: string | null
  downloads: number
  likes: number
  reports: number
  restoreDaysLeft: number | null
}

export interface AdminReport {
  reportId: string
  productId: string
  title: string
  kind: Card['kind']
  productStatus: AdminProduct['status']
  reason: ReportReason
  description: string
  reporter: string | null
  state: 'open' | 'resolved' | 'dismissed'
  createdAt: string
  /** The last three are null for a product report; `commentBody` is "" once removed. */
  commentId?: string | null
  commentBody?: string | null
  commentAuthor?: string | null
}

export interface AdminComment {
  commentId: string
  parentId: string | null
  productId: string
  title: string
  kind: Card['kind']
  productStatus: AdminProduct['status']
  author: string
  body: string
  createdAt: string
}

export type CommentRole = 'uploader' | 'receiver' | 'none'

/** `body` and `author` are null for a deleted comment that still has replies. */
export interface Comment {
  commentId: string
  author: string | null
  body: string | null
  createdAt: string
  mine: boolean
  byUploader: boolean
  /** Top-level comments only. */
  replies?: Comment[]
}

export interface NewVersion {
  /** Client-made UUIDv7: the idempotency key of retries. */
  uploadId: string
  rightsConfirmed: boolean
  /** `diary` only. */
  pages?: DiaryMarks
  file: Blob
  fileName: string
}

export interface AdminUser {
  userId: string
  nickname: string | null
  email: string | null
  products: number
  storedBytes: number
  blocked: boolean
}

export type ReportReason = 'copyright' | 'inappropriate' | 'spam' | 'other'

export type Sort = 'new' | 'popular'

/** A product in a list (spec/market.md Browse). `photoUrl` is signed: never stored or logged. */
export interface Card {
  productId: string
  kind: ProductKind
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
  diaries: Card[]
  iconpacks: Card[]
}

/** The owner's view of a product (spec/market.md). Photo URLs are signed: never stored or logged. */
export interface Product {
  productId: string
  kind: ProductKind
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
  kind: ProductKind
  title: string
  description: string
  rightsConfirmed: boolean
  /** `diary` only. */
  pages?: DiaryMarks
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
    // The admin paths have no terms gate: their loads start with the overview.
    if (path === '/v1/terms' || path === '/v1/admin/overview') account = identity.account()
    else if (identity.account() !== account) throw new MarketError('accountChanged')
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
    const json = (await res.json().catch(() => null)) as (Record<string, unknown> & { error?: { code?: unknown; field?: unknown; index?: unknown; reason?: unknown } }) | null
    if (res.ok && json) return { ...json, httpStatus: res.status }
    const code = json?.error?.code
    const field = json?.error?.field
    const index = json?.error?.index
    const reason = json?.error?.reason
    throw new MarketError(!res.ok && typeof code === 'string' ? code : 'failed', typeof field === 'string' ? field : undefined, typeof index === 'number' ? index : undefined, typeof reason === 'string' ? reason : undefined)
  }

  const check = (ok: boolean) => {
    if (!ok) throw new MarketError('failed')
  }

  async function page<T>(path: string, query: Record<string, string | undefined>, id: keyof T): Promise<Page<T>> {
    const search = new URLSearchParams(Object.entries(query).filter((e): e is [string, string] => !!e[1])).toString()
    const { items, nextCursor } = await call('GET', search ? `${path}?${search}` : path)
    check(Array.isArray(items) && items.every((i: T) => typeof i?.[id] === 'string') && (nextCursor === null || typeof nextCursor === 'string'))
    return { items: items as T[], nextCursor: nextCursor as string | null }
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
    async newVersion(productId, { file, fileName, ...meta }) {
      const form = new FormData()
      form.append('meta', JSON.stringify(meta))
      form.append('file', file, fileName)
      const product = await call('POST', `/v1/products/${encodeURIComponent(productId)}/versions`, form, UPLOAD_TIMEOUT_MS)
      check(isProduct(product))
      return { product: product as unknown as Product, existing: product.httpStatus === 200 }
    },
    async versions(ids) {
      const { items } = await call('GET', `/v1/versions?ids=${ids.map(encodeURIComponent).join(',')}`)
      check(Array.isArray(items) && items.every((i) => typeof i?.productId === 'string' && typeof i.version === 'number'))
      return items as { productId: string; version: number }[]
    },
    async comments(productId, cursor) {
      const { items, nextCursor, role } = await call('GET', `/v1/products/${encodeURIComponent(productId)}/comments${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`)
      const is = (c: Comment) => typeof c?.commentId === 'string'
      check(Array.isArray(items) && items.every((c: Comment) => is(c) && Array.isArray(c.replies) && c.replies.every(is)) && (nextCursor === null || typeof nextCursor === 'string') && ['uploader', 'receiver', 'none'].includes(role as string))
      return { items: items as Comment[], nextCursor: nextCursor as string | null, role: role as CommentRole }
    },
    async addComment(productId, body, parentId) {
      await call('POST', `/v1/products/${encodeURIComponent(productId)}/comments`, { body, ...(parentId && { parentId }) })
    },
    async deleteComment(commentId) {
      await call('DELETE', `/v1/comments/${encodeURIComponent(commentId)}`)
    },
    async reportComment(commentId, report) {
      await call('POST', `/v1/comments/${encodeURIComponent(commentId)}/reports`, report)
    },
    async market() {
      // A server from before the diary or icon packs has no `diaries` or `iconpacks`.
      const { popular, latest, brushes, papers, diaries = [], iconpacks = [] } = await call('GET', '/v1/market')
      check([popular, latest, brushes, papers, diaries, iconpacks].every(areCards))
      return { popular, latest, brushes, papers, diaries, iconpacks } as MarketMain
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
      const { url, sha256, version, pages } = await call('GET', `/v1/products/${encodeURIComponent(productId)}/file`)
      check(typeof url === 'string' && typeof sha256 === 'string' && typeof version === 'number')
      return { url: url as string, sha256: sha256 as string, version: version as number, pages }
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
    async report(productId, report) {
      await call('POST', `/v1/products/${encodeURIComponent(productId)}/reports`, report)
    },
    async adminOverview() {
      const o = await call('GET', '/v1/admin/overview')
      check(['products', 'users', 'openReports', 'storedBytes', 'quotaBytes'].every((k) => typeof o[k] === 'number'))
      return o as unknown as AdminOverview
    },
    adminProducts: (query) => page<AdminProduct>('/v1/admin/products', query, 'productId'),
    async adminProduct(productId, change) {
      const path = `/v1/admin/products/${encodeURIComponent(productId)}`
      await (change === 'delete' ? call('DELETE', path) : call('POST', `${path}/${change}`))
    },
    adminReports: (cursor) => page<AdminReport>('/v1/admin/reports', { cursor }, 'reportId'),
    async dismissReport(reportId) {
      await call('POST', `/v1/admin/reports/${encodeURIComponent(reportId)}/dismiss`)
    },
    adminComments: (cursor) => page<AdminComment>('/v1/admin/comments', { cursor }, 'commentId'),
    async adminDeleteComment(commentId) {
      await call('DELETE', `/v1/admin/comments/${encodeURIComponent(commentId)}`)
    },
    adminUsers: (cursor) => page<AdminUser>('/v1/admin/users', { cursor }, 'userId'),
    async blockUser(userId, on) {
      await call(on ? 'PUT' : 'DELETE', `/v1/admin/users/${encodeURIComponent(userId)}/block`)
    },
  }
}

export const marketApi = createMarketApi({ baseUrl: import.meta.env.VITE_MARKET_API_URL, identity: marketIdentity })
