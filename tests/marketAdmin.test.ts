// @vitest-environment jsdom
// Stories 66.5 and 66.6: the web admin against a fake server (the I/O matrix).
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Auth } from '../src/drive/auth'
import { I18nContext, createI18n } from '../src/i18n'
import { Admin } from '../src/market/Admin'
import { createMarketApi } from '../src/market/api'
import type { MarketIdentity } from '../src/market/identity'
import { App } from '../src/ui/App'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLElement
let root: Root
beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
})

type Reply = [status: number, body?: unknown]
const refused = (status: number, code: string): Reply => [status, { error: { code } }]
const page = (items: object[], nextCursor: string | null = null): Reply => [200, { items, nextCursor }]
const overview: Reply = [200, { products: 12, users: 9, openReports: 2, storedBytes: 1_610_612_736, quotaBytes: 8_589_934_592 }]
const product = (id: string, over: object = {}) => ({ productId: id, kind: 'brush', title: `T${id}`, uploader: 'chalk', status: 'public', photoUrl: null, downloads: 3, likes: 2, reports: 1, restoreDaysLeft: null, ...over })
const report = (id: string, state = 'open') => ({ reportId: id, productId: `p${id}`, title: `R${id}`, kind: 'paper', productStatus: 'public', reason: 'spam', description: '', reporter: null, state, createdAt: '2026-11-29T00:00:00Z' })

/** Replies per `METHOD path`, in order; the last one repeats. Returns the requests. */
function server(routes: Record<string, (Reply | Promise<Reply>)[]>) {
  const all: Record<string, (Reply | Promise<Reply>)[]> = { 'GET /v1/admin/overview': [overview], ...routes }
  const sent: string[] = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const key = `${init.method} ${url.slice('http://api.test'.length)}`
    sent.push(key)
    const queue = all[key]
    if (!queue) throw new Error(`unexpected ${key}`)
    const [status, body] = await (queue.length > 1 ? queue.shift()! : queue[0]!)
    return new Response(status === 204 ? null : JSON.stringify(body), { status })
  })
  return sent
}

const identity: MarketIdentity = { getToken: () => 'h.e30.s', subscribe: () => () => {}, account: () => 'a', signIn: async () => {}, refresh: async () => null, forget: () => {} }
const i18n = createI18n({ navigatorLanguage: 'ko-KR', storage: { getItem: () => null, setItem: () => {} }, applyLang: () => {} })
const wait = () => act(() => new Promise((r) => setTimeout(r, 30)))
const click = async (el: Element) => (await act(async () => (el as HTMLElement).click()), await wait())
const button = (text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === text)!
const named = (label: string) => host.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!
const rows = () => [...host.querySelectorAll('tbody tr')]
const rowButtons = (i: number) => [...rows()[i]!.querySelectorAll('button')].map((b) => b.textContent)
const render = async (node: ReturnType<typeof createElement>) => {
  await act(async () => root.render(createElement(I18nContext.Provider, { value: i18n }, node)))
  await wait()
}
const mount = () => render(createElement(Admin, { api: createMarketApi({ baseUrl: 'http://api.test', identity }), identity }))

test('/admin shows the sign-in, no shell, and starts no Drive sign-in', async () => {
  history.replaceState(null, '', '/admin')
  const restore = vi.fn()
  const state = { token: null, account: null, notice: null, busy: false, expired: false, restoring: true }
  await render(createElement(App, { auth: { getState: () => state, subscribe: () => () => {}, restore } as unknown as Auth }))
  expect(host.querySelector('.market-signin')).not.toBeNull()
  expect(host.querySelector('nav')).toBeNull()
  expect(restore).not.toHaveBeenCalled()
})

test('not an admin: only the message', async () => {
  server({ 'GET /v1/admin/overview': [refused(403, 'notAdmin')] })
  await mount()
  expect(host.textContent).toBe('권한이 없어요')
  expect(host.querySelector('nav, button')).toBeNull()
})

test('a later notAdmin removes the menu and the data', async () => {
  server({ 'GET /v1/admin/users': [refused(403, 'notAdmin')] })
  await mount()
  await click(button('사용자'))
  expect(host.textContent).toBe('권한이 없어요')
})

test('overview: a load error with retry, then the four numbers', async () => {
  server({ 'GET /v1/admin/overview': [refused(500, 'failed'), overview] })
  await mount()
  await click(button('다시 시도'))
  expect([...host.querySelectorAll('dd')].map((d) => d.textContent)).toEqual(['12', '9', '2', '1.5GB / 8GB'])
})

test('products: buttons by state; delete asks first, then reloads', async () => {
  const items = [product('a'), product('b', { status: 'hidden' }), product('c', { status: 'deleted', restoreDaysLeft: 7 }), product('d', { status: 'deleted' })]
  const sent = server({ 'GET /v1/admin/products': [page(items), page([])], 'DELETE /v1/admin/products/a': [[204]] })
  await mount()
  await click(button('상품'))
  expect([0, 1, 2, 3].map(rowButtons)).toEqual([['숨김', '삭제'], ['숨김 해제', '삭제'], ['복구 (7일 남음)'], []])
  await click(named('Ta, 삭제'))
  await click(button('취소'))
  expect(sent.some((s) => s.startsWith('DELETE'))).toBe(false)
  expect(document.activeElement).toBe(named('Ta, 삭제'))
  await click(named('Ta, 삭제'))
  await click(host.querySelector('.btn-destructive')!)
  expect(sent.slice(-2)).toEqual(['DELETE /v1/admin/products/a', 'GET /v1/admin/products'])
  expect(rows()).toHaveLength(0)
  expect(document.activeElement?.id).toBe('admin-section')
})

test('in flight the row is off; badState and notFound show an error and reload', async () => {
  let answer!: (r: Reply) => void
  const sent = server({
    'GET /v1/admin/products': [page([product('a')])],
    'POST /v1/admin/products/a/hide': [new Promise<Reply>((r) => (answer = r)), refused(404, 'notFound')],
  })
  const reads = () => sent.filter((s) => s === 'GET /v1/admin/products').length
  await mount()
  await click(button('상품'))
  await click(named('Ta, 숨김'))
  expect(named('Ta, 숨김').getAttribute('aria-disabled')).toBe('true')
  expect(named('Ta, 삭제').getAttribute('aria-disabled')).toBe('true')
  await click(named('Ta, 숨김'))
  await click(named('Ta, 삭제'))
  expect(host.querySelector('[role="dialog"]')).toBeNull()
  expect(sent.filter((s) => s.startsWith('POST'))).toHaveLength(1)
  await act(async () => answer(refused(409, 'badState')))
  await wait()
  expect(host.querySelector('[role="alert"]')!.textContent).toBe('지금 상태에서는 할 수 없어요.')
  expect(reads()).toBe(2)
  expect(named('Ta, 숨김').getAttribute('aria-disabled')).toBe('false')
  await click(named('Ta, 숨김'))
  expect(host.querySelector('[role="alert"]')!.textContent).toBe('찾을 수 없어요.')
  expect(reads()).toBe(3)
})

test('more pages drop duplicates; a stale search answer is ignored', async () => {
  let late!: (r: Reply) => void
  server({
    'GET /v1/admin/products': [page([product('a')], 'n')],
    'GET /v1/admin/products?cursor=n': [page([product('a'), product('b')])],
    'GET /v1/admin/products?q=old': [new Promise<Reply>((r) => (late = r))],
    'GET /v1/admin/products?q=old&status=hidden': [page([product('z')])],
  })
  await mount()
  await click(button('상품'))
  await click(button('더 보기'))
  expect(rows()).toHaveLength(2)
  host.querySelector('input')!.value = 'old'
  await click(button('검색'))
  await act(async () => {
    const select = host.querySelector('select')!
    select.value = 'hidden'
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await wait()
  await act(async () => late(page([product('old')])))
  await wait()
  expect(rows()).toHaveLength(1)
  expect(rows()[0]!.textContent).toContain('Tz')
})

test('reports: open ones offer hide, delete and dismiss', async () => {
  const sent = server({ 'GET /v1/admin/reports': [page([report('1'), report('2', 'resolved')])], 'POST /v1/admin/reports/1/dismiss': [[204]], 'POST /v1/admin/products/p1/hide': [[204]] })
  await mount()
  await click(button('신고'))
  expect([0, 1].map(rowButtons)).toEqual([['숨김', '삭제', '무시'], []])
  await click(named('R1, 무시'))
  await click(named('R1, 숨김'))
  expect(sent.filter((s) => s.startsWith('POST'))).toEqual(['POST /v1/admin/reports/1/dismiss', 'POST /v1/admin/products/p1/hide'])
  await click(named('R1, 삭제'))
  expect(host.querySelector('[role="dialog"]')).not.toBeNull()
})

test('users: block and unblock', async () => {
  const user = (blocked: boolean) => ({ userId: '42', nickname: 'chalk', email: 'c@example.com', products: 3, storedBytes: 1_572_864, blocked })
  const sent = server({ 'GET /v1/admin/users': [page([user(false)]), page([user(true)]), page([user(false)])], 'PUT /v1/admin/users/42/block': [[204]], 'DELETE /v1/admin/users/42/block': [[204]] })
  await mount()
  await click(button('사용자'))
  expect(rows()[0]!.textContent).toContain('c@example.com31.5MB')
  await click(named('chalk, 차단'))
  await click(named('chalk, 해제'))
  expect(sent.filter((s) => !s.startsWith('GET'))).toEqual(['PUT /v1/admin/users/42/block', 'DELETE /v1/admin/users/42/block'])
  expect(rowButtons(0)).toEqual(['차단'])
})

test('comments: a comment report offers to delete the comment, not the product; the comments menu lists and deletes', async () => {
  const sent = server({
    'GET /v1/admin/reports': [page([{ ...report('1'), commentId: 'c1', commentBody: 'rude', commentAuthor: 'kim' }])],
    'GET /v1/admin/comments': [page([{ commentId: 'c2', parentId: null, productId: 'p', title: 'Chalk', kind: 'brush', productStatus: 'public', author: 'lee', body: 'nice', createdAt: '2026-11-29T00:00:00Z' }])],
    'DELETE /v1/admin/comments/c2': [[204]],
  })
  await mount()
  await click(button('신고'))
  expect(rows()[0]!.textContent).toContain('rude')
  expect(rows()[0]!.textContent).toContain('kim')
  expect(rowButtons(0)).toEqual(['댓글 삭제', '상품 숨김', '무시'])
  await click(button('댓글'))
  expect(rows()[0]!.textContent).toContain('niceleeChalk')
  await click(button('댓글 삭제'))
  expect(sent).not.toContain('DELETE /v1/admin/comments/c2')
  await click([...host.querySelectorAll('[role="dialog"] button')].at(-1)!)
  expect(sent).toContain('DELETE /v1/admin/comments/c2')
})
