// @vitest-environment jsdom
// Story 66.4: reporting a product against a fake server.
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { I18nContext, createI18n } from '../src/i18n'
import ko from '../src/i18n/ko.json'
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

type Reply = [status: number, body?: unknown] | 'network'
const refused = (status: number, code: string): Reply => [status, { error: { code } }]
const card = { productId: 'a', kind: 'brush', title: 'Ta', uploader: 'chalk', photoUrl: 'https://r2/a', likes: 2, downloads: 3 }

const $ = <T extends Element = HTMLElement>(q: string) => host.querySelector<T>(q)!
const wait = () => act(() => new Promise((r) => setTimeout(r, 30)))
const click = async (el: Element) => (await act(async () => (el as HTMLElement).click()), await wait())
const button = (text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === text)!
const dialog = () => host.querySelector('form[role="dialog"]')
const type = (value: string) =>
  act(async () => {
    const area = $<HTMLTextAreaElement>('textarea')
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, value)
    area.dispatchEvent(new Event('input', { bubbles: true }))
  })

const esc = () => act(async () => void $('form').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
const back = async () => (await act(async () => history.back()), await wait())

/** Opens the detail and its report dialog; `replies` answer the report requests in order. */
async function open(replies: (Reply | Promise<Reply>)[], blocked = false, detailStatus = [200]) {
  const sent: unknown[] = []
  const get: Record<string, unknown> = {
    '/v1/terms': { version: 'v1', accepted: true },
    '/v1/me': { nickname: 'me', blocked },
    '/v1/market': { popular: [card], latest: [], brushes: [], papers: [] },
    '/v1/products/a': { ...card, description: '', liked: false, photos: [] },
  }
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const path = url.slice('http://api.test'.length)
    if (init.method === 'GET') return new Response(JSON.stringify(get[path]), { status: path === '/v1/products/a' ? detailStatus[0]! : 200 })
    expect(`${init.method} ${path}`).toBe('POST /v1/products/a/reports')
    sent.push(JSON.parse(init.body as string))
    const reply = await replies.shift()!
    if (reply === 'network') throw new TypeError('network')
    return new Response(reply[0] === 204 ? null : JSON.stringify(reply[1]), { status: reply[0] })
  })
  const identity: MarketIdentity = { getToken: () => 'h.e30.s', subscribe: () => () => {}, account: () => 'a', signIn: async () => {}, refresh: async () => null, forget: () => {} }
  const api = createMarketApi({ baseUrl: 'http://api.test', identity })
  const i18n = createI18n({ navigatorLanguage: 'ko-KR', storage: { getItem: () => null, setItem: () => {} }, applyLang: () => {} })
  await act(async () => root.render(createElement(I18nContext.Provider, { value: i18n }, createElement(MarketScreen, { api, identity, onBack: () => {} }))))
  await wait()
  await click($('.market-card'))
  await click(button('신고'))
  return sent
}

test('send: off without a reason; one request, the dialog closes, success shown, the detail stays', async () => {
  const sent = await open([[204]])
  expect(button('보내기').getAttribute('aria-disabled')).toBe('true')
  await click(button('보내기'))
  expect(sent).toEqual([])
  await click($('input[value="spam"]'))
  await click(button('보내기'))
  expect(sent).toEqual([{ reason: 'spam', description: '' }])
  expect(dialog()).toBeNull()
  expect($('.snackbar').textContent).toBe(ko['market.report.received'])
  expect($('.market-popup')).not.toBeNull()
  expect(document.activeElement).toBe(button('신고'))
})

test('in flight: send is off and sends once', async () => {
  let answer!: (r: Reply) => void
  const sent = await open([new Promise<Reply>((r) => (answer = r))])
  await click($('input[value="other"]'))
  await type('copied')
  await click(button('보내기'))
  expect(button('보내기').getAttribute('aria-disabled')).toBe('true')
  await click(button('보내기'))
  expect(sent).toEqual([{ reason: 'other', description: 'copied' }])
  await click(button('취소'))
  await esc()
  await back()
  expect(dialog()).not.toBeNull()
  expect($('.market-popup')).not.toBeNull()
  await act(async () => answer([204]))
  await wait()
  expect(dialog()).toBeNull()
})

test('failures keep the dialog and its input, and a retry sends again', async () => {
  const sent = await open([refused(429, 'rateLimited'), refused(422, 'badDescription'), 'network', [204]])
  await click($('input[value="copyright"]'))
  await type('mine')
  for (const key of ['market.error.rateLimited', 'market.error.badDescription', 'market.offline'] as const) {
    await click(button('보내기'))
    expect($('form .dialog-error').textContent).toBe(ko[key])
    expect($<HTMLInputElement>('input[value="copyright"]').checked).toBe(true)
    expect($<HTMLTextAreaElement>('textarea').value).toBe('mine')
  }
  await click(button('보내기'))
  expect(sent).toHaveLength(4)
  expect(dialog()).toBeNull()
})

test('a vanished product: the popup closes with the notice', async () => {
  await open([refused(404, 'notFound')])
  await click($('input[value="spam"]'))
  await click(button('보내기'))
  expect(host.querySelector('[role="dialog"]')).toBeNull()
  expect($('.snackbar').textContent).toBe(ko['market.error.notFound'])
  expect(history.state?.marketDetail).toBeUndefined()
})

test('back closes only the report dialog; a press outside the fields keeps the focus', async () => {
  await open([])
  const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
  $('form h2').dispatchEvent(press)
  expect(press.defaultPrevented).toBe(true)
  await back()
  expect(dialog()).toBeNull()
  expect($('.market-popup')).not.toBeNull()
  await back()
  expect(host.querySelector('.market-popup')).toBeNull()
})

test('report is off until the detail has loaded', async () => {
  await open([], false, [502])
  expect(button('신고').getAttribute('aria-disabled')).toBe('true')
  expect(dialog()).toBeNull()
})

test('a blocked user can report; Esc closes only the report dialog', async () => {
  await open([], true)
  expect(dialog()).not.toBeNull()
  await esc()
  expect(dialog()).toBeNull()
  expect($('.market-popup')).not.toBeNull()
  expect(document.activeElement).toBe(button('신고'))
})
