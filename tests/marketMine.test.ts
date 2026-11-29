// @vitest-environment jsdom
// Story 64.12: my products against a fake server (the I/O matrix).
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { I18nContext, createI18n } from '../src/i18n'
import { createMarketApi } from '../src/market/api'
import type { MarketIdentity } from '../src/market/identity'
import { MarketScreen } from '../src/market/MarketScreen'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
let host: HTMLElement
let root: Root
beforeEach(() => {
  vi.stubGlobal('createImageBitmap', async () => ({ width: 100, height: 100, close() {} }))
  URL.createObjectURL = () => 'blob:x'
  URL.revokeObjectURL = () => {}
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
const terms: Reply = [200, { version: 'v1', accepted: true }]
const me = (usedBytes = 0, blocked = false): Reply => [200, { nickname: 'chalk', blocked, usedBytes, quotaBytes: 209_715_200 }]
const refused = (status: number, code: string): Reply => [status, { error: { code } }]
const product = (id: string, over: object = {}) => ({
  productId: id,
  kind: 'brush',
  title: `T${id}`,
  description: '',
  status: 'public',
  downloads: 3,
  likes: 2,
  photos: [
    { photoId: `${id}-1`, url: `https://r2/${id}-1` },
    { photoId: `${id}-2`, url: `https://r2/${id}-2` },
  ],
  ...over,
})
const page = (items: object[], nextCursor: string | null = null): Reply => [200, { items, nextCursor }]

/** Replies per `METHOD path`, in order; the last one repeats. */
function server(routes: Record<string, Reply[]>) {
  const all: Record<string, Reply[]> = { 'GET /v1/terms': [terms], 'GET /v1/market': [[200, { popular: [], latest: [], brushes: [], papers: [] }]], ...routes }
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const key = `${init.method} ${url.slice('http://api.test'.length)}`
    const queue = all[key]
    if (!queue) throw new Error(`unexpected ${key}`)
    const [status, body] = queue.length > 1 ? queue.shift()! : queue[0]!
    return new Response(status === 204 ? null : JSON.stringify(body), { status })
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}

const identity: MarketIdentity = { getToken: () => 'h.e30.s', subscribe: () => () => {}, account: () => 'a', signIn: async () => {}, refresh: async () => null, forget: () => {} }
const i18n = createI18n({ navigatorLanguage: 'ko-KR', storage: { getItem: () => null, setItem: () => {} }, applyLang: () => {} })
const $ = <T extends Element = HTMLElement>(q: string) => host.querySelector<T>(q)!
const button = (text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === text)!
const wait = () => act(() => new Promise((r) => setTimeout(r, 30)))
const click = async (el: Element) => (await act(async () => (el as HTMLElement).click()), await wait())
const cards = () => [...host.querySelectorAll<HTMLElement>('.market-card')]
async function mount(who = identity) {
  const api = createMarketApi({ baseUrl: 'http://api.test', identity: who })
  await act(async () => root.render(createElement(I18nContext.Provider, { value: i18n }, createElement(MarketScreen, { api, identity: who, onBack: () => {} }))))
  await click($('.market-profile button'))
  await click(button('내 에셋'))
}
async function type(input: Element, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

test('empty list: one line and the used storage; back returns to the market', async () => {
  server({ 'GET /v1/me': [me(1_572_864)], 'GET /v1/me/products': [page([])] })
  await mount()
  expect(host.textContent).toContain('아직 올린 상품이 없어요.')
  expect($('.market-usage').textContent).toBe('1.5MB / 200MB 사용 중')
  await click($('[aria-label="마켓으로 돌아가기"]'))
  expect(host.querySelector('.market-mine')).toBeNull()
  expect(host.querySelector('.market-upload')).not.toBeNull()
})

test('two pages: a failed next page can be retried, no duplicates; a failed image reloads both', async () => {
  server({
    'GET /v1/me': [me()],
    'GET /v1/me/products': [page([product('a', { status: 'hidden' }), product('b')], 'c 1')],
    'GET /v1/me/products?cursor=c%201': [[502, null], page([product('b'), product('c')])],
  })
  await mount()
  expect(cards()[0]!.getAttribute('aria-label')).toBe('Ta, 브러시, 다운로드 3, 좋아요 2, 숨김')
  expect(cards()[0]!.querySelector('img')!.alt).toBe('Ta 사진 1/2')
  await click($('.market-more'))
  expect(cards()).toHaveLength(2)
  await click($('.market-more'))
  expect(cards()).toHaveLength(3)
  await act(async () => void cards()[0]!.querySelector('img')!.dispatchEvent(new Event('error')))
  await click($('.market-reload'))
  expect(cards()).toHaveLength(3)
  expect(host.querySelector('.market-reload')).toBeNull()
})

test('edit: only what changed is sent, a kept photo by id and a new one as null; a failure keeps the input', async () => {
  const fetch = server({
    'GET /v1/me': [me()],
    'GET /v1/me/products': [page([product('a')])],
    'PATCH /v1/products/a': [refused(507, 'serviceFull'), refused(429, 'rateLimited'), [200, product('a', { title: 'New' })]],
  })
  await mount()
  await click(cards()[0]!)
  await click($('.market-edit'))
  const submit = () => $<HTMLButtonElement>('.market-popup [type="submit"]')
  expect(host.querySelector('input[type="radio"], input[type="checkbox"]')).toBeNull()
  expect(submit().getAttribute('aria-disabled')).toBe('true')
  await type($('.market-title-input'), 'New')
  await click($('[aria-label="사진 2 빼기"]'))
  const files = $<HTMLInputElement>('.market-photo-files')
  Object.defineProperty(files, 'files', { configurable: true, value: [new File([PNG], 'n.png', { type: 'image/png' })] })
  await act(async () => void files.dispatchEvent(new Event('change', { bubbles: true })))
  await wait()

  // Back with changes asks first, and the popup stays.
  await act(async () => history.back())
  await wait()
  expect(host.textContent).toContain('입력한 내용이 사라져요')
  await click(button('계속 입력'))

  await click(submit())
  expect(host.textContent).toContain('지금은 업로드할 수 없어요')
  await click(submit())
  expect(host.textContent).toContain('너무 자주 바꿨어요')
  expect($<HTMLInputElement>('.market-title-input').value).toBe('New')
  await click(submit())
  expect(host.querySelector('.market-popup')).toBeNull()
  expect(cards()[0]!.textContent).toContain('New')
  expect(document.activeElement).toBe(cards()[0])
  expect($('.snackbar').textContent).toBe('저장했어요')

  const sent = fetch.mock.calls.find((c) => c[1].method === 'PATCH')![1].body as FormData
  expect(JSON.parse(sent.get('meta') as string)).toEqual({ title: 'New', photos: ['a-1', null] })
  expect(sent.getAll('photos')).toHaveLength(1)
})

test('delete: a blocked user may; a failure keeps the product; confirming removes it and updates the usage', async () => {
  server({
    'GET /v1/me': [me(2_097_152, true), me(1_048_576, true)],
    'GET /v1/me/products': [page([product('a')]), page([])],
    'DELETE /v1/products/a': [[502, null], [204]],
  })
  await mount()
  await click(cards()[0]!)
  expect($('.market-edit').getAttribute('aria-disabled')).toBe('true')
  await click($('.market-delete'))
  expect($('.dialog').textContent).toContain('이미 받은 파일은 남아요')
  await click($('.dialog .btn-destructive'))
  expect($('.dialog').textContent).toContain('처리하지 못했어요')
  expect(cards()).toHaveLength(1)
  await click($('.dialog .btn-destructive'))
  expect(cards()).toHaveLength(0)
  expect(host.querySelector('.market-popup')).toBeNull()
  expect($('.market-usage').textContent).toBe('1MB / 200MB 사용 중')
  expect($('.snackbar').textContent).toBe('삭제했어요')
})

test('a product that is gone: the notice, then the list again', async () => {
  const fetch = server({
    'GET /v1/me': [me()],
    'GET /v1/me/products': [page([product('a')]), page([])],
    'DELETE /v1/products/a': [refused(404, 'notFound')],
  })
  await mount()
  await click(cards()[0]!)
  await click($('.market-delete'))
  await click($('.dialog .btn-destructive'))
  expect($('.snackbar').textContent).toBe('더 이상 볼 수 없는 상품이에요')
  expect(cards()).toHaveLength(0)
  expect(fetch.mock.calls.filter((c) => c[0].endsWith('/v1/me/products'))).toHaveLength(2)
})

test('a next page answered for another account after a refresh loads the market again', async () => {
  const jwt = (sub: string) => `h.${btoa(JSON.stringify({ sub }))}.s`
  let token = jwt('a')
  // The second `terms` is not accepted, so that the reload shows on screen.
  const fetch = server({
    'GET /v1/terms': [terms, [200, { version: 'v2', accepted: false }]],
    'GET /v1/me': [me()],
    'GET /v1/me/products': [page([product('a')], 'n')],
    'GET /v1/me/products?cursor=n': [refused(401, 'unauthorized'), page([product('b')])],
  })
  await mount({ ...identity, getToken: () => token, account: () => (token === jwt('b') ? 'b' : 'a'), refresh: async () => (token = jwt('b')) })
  await click($('.market-more'))
  expect(host.querySelector('.market-terms')).not.toBeNull()
  expect(cards()).toHaveLength(0)
  // The request is not repeated with the other account's token.
  expect(fetch.mock.calls.filter((c) => c[0].includes('cursor='))).toHaveLength(1)
})

test('an edit refused with badRequest keeps the input and reads the list again', async () => {
  const fetch = server({ 'GET /v1/me': [me()], 'GET /v1/me/products': [page([product('a')])], 'PATCH /v1/products/a': [refused(400, 'badRequest')] })
  await mount()
  await click(cards()[0]!)
  await click($('.market-edit'))
  await type($('.market-title-input'), 'New')
  await click($('.market-popup [type="submit"]'))
  expect($<HTMLInputElement>('.market-title-input').value).toBe('New')
  expect(fetch.mock.calls.filter((c) => c[0].endsWith('/v1/me/products'))).toHaveLength(2)
})

test('replace file: the picked file and one uploadId go out again after a failure', async () => {
  const fetch = server({
    'GET /v1/me': [me()],
    'GET /v1/me/products': [page([product('a', { kind: 'paper', status: 'hidden' })])],
    'POST /v1/products/a/versions': [refused(507, 'serviceFull'), [201, product('a', { kind: 'paper', status: 'hidden' })]],
  })
  await mount()
  await click(cards()[0]!)
  await click($('.market-replace'))
  expect($('.market-title-input')).toBeNull()
  const file = $<HTMLInputElement>('.market-file')
  Object.defineProperty(file, 'files', { configurable: true, value: [new File([PNG], 'n.png', { type: 'image/png' })] })
  await act(async () => void file.dispatchEvent(new Event('change', { bubbles: true })))
  await wait()
  await click($('.market-popup input[type="checkbox"]'))
  const submit = () => $<HTMLButtonElement>('.market-popup [type="submit"]')
  await click(submit())
  await click(submit())
  const metas = fetch.mock.calls.filter(([, i]) => i.method === 'POST').map(([, i]) => JSON.parse((i.body as FormData).get('meta') as string))
  expect(metas).toHaveLength(2)
  expect(metas[1]).toEqual(metas[0])
  expect(metas[0]).toEqual({ uploadId: expect.any(String), rightsConfirmed: true })
  expect(host.textContent).toContain('새 버전을 올렸어요')
})
