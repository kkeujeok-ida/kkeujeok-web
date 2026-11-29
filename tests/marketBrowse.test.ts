// @vitest-environment jsdom
// Story 65.5: browsing against a fake server.
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { I18nContext, createI18n } from '../src/i18n'
import { createMarketApi } from '../src/market/api'
import type { MarketIdentity } from '../src/market/identity'
import { MarketScreen } from '../src/market/MarketScreen'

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
const ok = (body: unknown): Reply => [200, body]
const refused = (status: number, code: string): Reply => [status, { error: { code } }]
const card = (id: string) => ({ productId: id, kind: 'brush', title: `T${id}`, uploader: 'chalk', version: 1, photoUrl: `https://r2/${id}`, likes: 2, downloads: 3 })
const detail = (id: string) => ok({ ...card(id), description: 'soft', liked: false, photos: [1, 2].map((n) => ({ photoId: `${n}`, url: `https://r2/${id}-${n}` })) })
const rows = ok({ popular: [card('a')], latest: [card('a'), card('b')], brushes: [card('b')], papers: [] })
const page = (items: object[], nextCursor: string | null = null) => ok({ items, nextCursor })

const $ = <T extends Element = HTMLElement>(q: string) => host.querySelector<T>(q)!
const wait = () => act(() => new Promise((r) => setTimeout(r, 30)))
const click = async (el: Element) => (await act(async () => (el as HTMLElement).click()), await wait())
const cards = () => [...host.querySelectorAll<HTMLElement>('.market-card')]
const labelled = (label: string) => $(`[aria-label="${label}"]`)

/** Replies per `METHOD path`, in order; the last one repeats. */
async function mount(routes: Record<string, Reply[]>, blocked = false) {
  const all: Record<string, Reply[]> = {
    'GET /v1/terms': [ok({ version: 'v1', accepted: true })],
    'GET /v1/me': [ok({ nickname: 'me', blocked })],
    'GET /v1/market': [rows],
    'GET /v1/products/a/comments': [ok({ items: [], nextCursor: null, role: 'none' })],
    ...routes,
  }
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const key = `${init.method} ${url.slice('http://api.test'.length)}`
    const queue = all[key]
    if (!queue) throw new Error(`unexpected ${key}`)
    const [status, body] = queue.length > 1 ? queue.shift()! : queue[0]!
    return new Response(JSON.stringify(body), { status })
  })
  vi.stubGlobal('fetch', fetch)
  const identity: MarketIdentity = { getToken: () => 'h.e30.s', subscribe: () => () => {}, account: () => 'a', signIn: async () => {}, refresh: async () => null, forget: () => {} }
  const api = createMarketApi({ baseUrl: 'http://api.test', identity })
  const i18n = createI18n({ navigatorLanguage: 'ko-KR', storage: { getItem: () => null, setItem: () => {} }, applyLang: () => {} })
  await act(async () => root.render(createElement(I18nContext.Provider, { value: i18n }, createElement(MarketScreen, { api, identity, onBack: () => {} }))))
  await wait()
  return fetch
}

test('main: six rows; tab, [더 보기] with pages, search and the no-result notice', async () => {
  const fetch = await mount({
    'GET /v1/products?sort=popular': [page([card('a')], 'n')],
    'GET /v1/products?sort=popular&cursor=n': [page([card('a'), card('b')])],
    'GET /v1/products?kind=paper&sort=new': [page([])],
    'GET /v1/products?kind=paper&q=zz&sort=new': [page([])],
  })
  expect([...host.querySelectorAll('h2')].map((h) => h.textContent)).toEqual(['최신 인기', '최신 업로드', '최신 브러시', '최신 속지', '최신 다이어리', '최신 아이콘팩'])
  expect(cards()[0]!.getAttribute('aria-label')).toBe('Ta, 브러시, chalk')
  expect(cards()[0]!.querySelector('img')!.hasAttribute('crossorigin')).toBe(false)
  expect(labelled('최신 인기, 다음')).not.toBeNull()
  await click(labelled('최신 인기, 더 보기'))
  await click($('.market-more'))
  expect(cards()).toHaveLength(2)
  await click(host.querySelectorAll('.market-tabs button')[2]!)
  expect(host.textContent).toContain('아직 상품이 없어요.')
  await click(labelled('검색'))
  expect(document.activeElement).toBe($('.market-search input'))
  await act(async () => {
    $<HTMLInputElement>('.market-search input').value = 'zz'
    $<HTMLFormElement>('.market-search').requestSubmit()
  })
  await wait()
  expect(host.textContent).toContain('검색 결과가 없어요.')
  expect(fetch.mock.calls.at(-1)![0]).toContain('kind=paper&q=zz')
})

test('detail: info and photos; like toggles and a failure puts it back; Esc returns the focus', async () => {
  await mount({
    'GET /v1/products/a': [detail('a')],
    'PUT /v1/products/a/like': [ok({ liked: true, likes: 3 })],
    'DELETE /v1/products/a/like': [[502, null]],
  })
  await click(cards()[0]!)
  expect($('.market-gallery img').getAttribute('alt')).toBe('Ta 사진 1/2')
  expect($('.market-info').textContent).toContain('soft')
  expect($('.market-info').textContent).toContain('파일 재배포 금지')
  expect($('.market-popup .btn-primary').getAttribute('aria-disabled')).toBe('true')
  await click($('.market-like'))
  expect($('.market-like').getAttribute('aria-pressed')).toBe('true')
  expect($('.market-counts').textContent).toBe('33')
  await click($('.market-like'))
  expect($('.market-like').getAttribute('aria-pressed')).toBe('true')
  expect($('.market-counts').textContent).toBe('33')
  expect($('.market-info [role="alert"]')).not.toBeNull()
  await act(async () => void $('.market-popup').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  expect(host.querySelector('.market-popup')).toBeNull()
  expect(document.activeElement).toBe(cards()[0])
})

test('a blocked user cannot like; an outside click closes', async () => {
  const fetch = await mount({ 'GET /v1/products/a': [detail('a')] }, true)
  await click(cards()[0]!)
  expect($('.market-like').getAttribute('aria-disabled')).toBe('true')
  expect(host.textContent).toContain('차단되어 좋아요를 누를 수 없어요.')
  await click($('.market-like'))
  expect(fetch.mock.calls.some((c) => c[1].method === 'PUT')).toBe(false)
  await act(async () => void $('.market-popup-scrim').dispatchEvent(new MouseEvent('mousedown', { bubbles: true })))
  expect(host.querySelector('.market-popup')).toBeNull()
})

test('a vanished product: the notice, then the list again', async () => {
  const fetch = await mount({ 'GET /v1/products/a': [refused(404, 'notFound')] })
  await click(cards()[0]!)
  expect(host.querySelector('.market-popup')).toBeNull()
  expect($('.snackbar').textContent).toBe('더 이상 볼 수 없는 상품이에요')
  expect(document.activeElement).toBe($('#market-title'))
  expect(fetch.mock.calls.filter((c) => c[0].endsWith('/v1/market'))).toHaveLength(2)
})

test('a retry in the popup keeps the focus inside; Shift+Tab from the box wraps', async () => {
  await mount({ 'GET /v1/products/a': [[502, null], detail('a')] })
  await click(cards()[0]!)
  await click([...host.querySelectorAll('.market-info button')].find((b) => b.textContent === '다시 시도')!)
  expect(document.activeElement).toBe(labelled('닫기'))
  $('.market-popup').focus()
  await act(async () => void $('.market-popup').dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true })))
  expect(document.activeElement).toBe($('.market-info .market-choices > button:last-child'))
})

const comment = (commentId: string, over: object = {}) => ({ commentId, author: 'kim', body: `B${commentId}`, createdAt: '2026-11-29T00:00:00Z', mine: false, byUploader: false, replies: [], ...over })
const comments = (role: string, items: object[]) => ok({ items, nextCursor: null, role })
const type = async (el: HTMLTextAreaElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })

test('comments: no input without a role; a deleted parent; own delete and others report', async () => {
  const items = [comment('1', { author: null, body: null, replies: [comment('2', { mine: true })] }), comment('3')]
  await mount({ 'GET /v1/products/a': [detail('a')], 'GET /v1/products/a/comments': [comments('none', items)] })
  await click(cards()[0]!)
  expect(host.querySelector('textarea')).toBeNull()
  expect(host.querySelector('.market-comment-reply')).toBeNull()
  expect($('.market-comments').textContent).toContain('삭제된 댓글이에요')
  expect(labelled('kim, 삭제')).not.toBeNull()
  await click(labelled('kim, 신고'))
  expect(document.querySelector('[role="radiogroup"]')).not.toBeNull()
  // Esc closes the dialog only.
  await act(async () => void document.querySelector('[role="radiogroup"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  expect(document.querySelector('[role="radiogroup"]')).toBeNull()
  expect(host.querySelector('.market-popup')).not.toBeNull()
})

test('comments: a receiver posts, and a failure keeps the text', async () => {
  const fetch = await mount({
    'GET /v1/products/a': [detail('a')],
    'GET /v1/products/a/comments': [comments('receiver', [])],
    'POST /v1/products/a/comments': [refused(429, 'rateLimited'), [201, comment('9')]],
  })
  await click(cards()[0]!)
  await type($<HTMLTextAreaElement>('textarea'), ' hi ')
  await click($('.market-comment-send'))
  expect($('.market-comments').textContent).toContain('댓글을 너무 자주 남겼어요.')
  expect($<HTMLTextAreaElement>('textarea').value).toBe(' hi ')
  await click($('.market-comment-send'))
  expect($<HTMLTextAreaElement>('textarea').value).toBe('')
  expect(fetch.mock.calls.filter(([, i]) => i.method === 'POST').at(-1)![1].body).toBe('{"body":"hi"}')
})

test('comments: the uploader has a reply box under a comment only', async () => {
  const fetch = await mount({
    'GET /v1/products/a': [detail('a')],
    'GET /v1/products/a/comments': [comments('uploader', [comment('1')])],
    'POST /v1/products/a/comments': [[201, comment('9')]],
  })
  await click(cards()[0]!)
  expect(host.querySelector('textarea')).toBeNull()
  await click($('.market-comment-reply'))
  await type($<HTMLTextAreaElement>('textarea'), 'thanks')
  await click($('.market-comment-send'))
  expect(fetch.mock.calls.find(([, i]) => i.method === 'POST')![1].body).toBe('{"body":"thanks","parentId":"1"}')
})
