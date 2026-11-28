// @vitest-environment jsdom
// Story 64.8: the market screen against a fake server and fake Google sign-in (the I/O matrix).
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { I18nContext, createI18n } from '../src/i18n'
import { createMarketApi } from '../src/market/api'
import { createMarketIdentity, type MarketIdentity } from '../src/market/identity'
import { MarketScreen, WAKING_MS } from '../src/market/MarketScreen'
import { App } from '../src/ui/App'
import { signedIn } from './helpers'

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
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const i18n = createI18n({ navigatorLanguage: 'ko-KR', storage: { getItem: () => null, setItem: () => {} }, applyLang: () => {} })
const render = (el: ReturnType<typeof createElement>) => act(async () => root.render(createElement(I18nContext.Provider, { value: i18n }, el)))

function fakeIdentity(first: string | null = 't1', next: string | null = null) {
  let token = first
  const listeners = new Set<() => void>()
  const identity = {
    getToken: () => token,
    subscribe: (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn)),
    renderButton: vi.fn(async () => {}),
    refresh: vi.fn(async () => (token = next)),
    forget: vi.fn(() => void (token = null)),
  } satisfies MarketIdentity
  const signIn = (t: string) => act(async () => ((token = t), listeners.forEach((fn) => fn())))
  return { identity, signIn }
}

type Reply = [status: number, body: unknown]
const ok = (body: unknown): Reply => [200, body]
const error = (status: number, code: string): Reply => [status, { error: { code } }]
const accepted = ok({ version: 'v1', accepted: true })
const me = ok({ nickname: 'chalk' })

/** Each request takes the next reply. */
function server(...replies: Reply[]) {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => {
    const [status, body] = replies.shift()!
    return new Response(JSON.stringify(body), { status })
  })
  // The browse lists of the ready screen (65.5) take no reply and are not counted.
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) =>
    url.endsWith('/v1/market') ? new Response('{"popular":[],"latest":[],"brushes":[],"papers":[]}') : fetch(url, init),
  )
  return fetch
}
async function mount(identity: MarketIdentity, onBack = () => {}) {
  const api = createMarketApi({ baseUrl: 'http://api.test/', identity })
  await render(createElement(MarketScreen, { api, identity, onBack }))
}
const button = (text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === text)
const press = (text: string) => act(async () => button(text)!.click())
const text = () => host.textContent!

test('without a token: Google button and no request; a token starts the loading', async () => {
  const { identity, signIn } = fakeIdentity(null)
  const fetch = server(accepted, me)
  await mount(identity)
  expect(identity.renderButton).toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
  await signIn('t1')
  expect(text()).toContain('chalk')
  expect(fetch.mock.calls[0]![0]).toBe('http://api.test/v1/terms')
  expect(fetch.mock.calls[0]![1].headers).toEqual({ Authorization: 'Bearer t1' })
})

test('a sign-in script failure offers a retry', async () => {
  const { identity } = fakeIdentity(null)
  identity.renderButton.mockRejectedValueOnce(new Error('load'))
  await mount(identity)
  expect(text()).toContain('로그인 버튼을 불러오지 못했어요.')
  await press('다시 시도')
  expect(identity.renderButton).toHaveBeenCalledTimes(2)
  expect(text()).not.toContain('불러오지 못했어요')
})

test('terms gate: only the notice until agreed; 409 asks for the terms again', async () => {
  const fetch = server(ok({ version: 'v1', accepted: false }), error(409, 'termsVersionMismatch'), ok({ version: 'v2', accepted: false }), ok({ version: 'v2', accepted: true }), accepted, me)
  await mount(fakeIdentity().identity)
  expect(host.querySelector('.market-profile')).toBeNull()
  expect([...host.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['/terms', '/privacy'])
  await press('동의')
  expect(host.querySelector('.market-profile')).toBeNull()
  await press('동의')
  expect(fetch.mock.calls[3]![1].body).toBe('{"version":"v2"}')
  expect(host.querySelector('.market-profile')).not.toBeNull()
})

test('a slow server says it is waking up, and a timeout offers a retry', async () => {
  vi.useFakeTimers()
  const timeout = new AbortController()
  vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal)
  vi.stubGlobal('fetch', (_u: string, init: RequestInit) => new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason))))
  await mount(fakeIdentity().identity)
  await act(async () => void vi.advanceTimersByTime(WAKING_MS))
  expect(text()).toContain('서버를 깨우는 중이에요')
  expect(AbortSignal.timeout).toHaveBeenCalledWith(90_000)
  await act(async () => timeout.abort(new DOMException('', 'TimeoutError')))
  expect(text()).toContain('처리하지 못했어요')
  expect(button('다시 시도')).toBeDefined()
})

test('offline: no request when the browser says so, the same notice when fetch fails', async () => {
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  const fetch = vi.fn(async () => {
    throw new TypeError('network')
  })
  vi.stubGlobal('fetch', fetch)
  await mount(fakeIdentity().identity)
  expect(text()).toContain('인터넷에 연결되면 마켓을 열 수 있어요')
  expect(fetch).not.toHaveBeenCalled()
  online.mockReturnValue(true)
  await press('다시 시도')
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(text()).toContain('인터넷에 연결되면 마켓을 열 수 있어요')
})

test('a 5xx without a JSON body shows an error, not a crash', async () => {
  vi.stubGlobal('fetch', async () => new Response('<html>', { status: 502 }))
  await mount(fakeIdentity().identity)
  expect(text()).toContain('처리하지 못했어요')
})

test('401 retries once with a new token', async () => {
  const fetch = server(error(401, 'unauthorized'), accepted, me)
  await mount(fakeIdentity('old', 'new').identity)
  expect(fetch.mock.calls[1]![1].headers).toEqual({ Authorization: 'Bearer new' })
  expect(text()).toContain('chalk')
})

test('401 twice: the sign-in button, no third request', async () => {
  const { identity } = fakeIdentity('old', 'new')
  const fetch = server(error(401, 'unauthorized'), error(401, 'unauthorized'))
  await mount(identity)
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(identity.renderButton).toHaveBeenCalled()
})

async function type(value: string) {
  const input = host.querySelector('input')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
async function openRename(value: string) {
  await act(async () => host.querySelector<HTMLButtonElement>('.market-profile > button')!.click())
  await press('닉네임 바꾸기')
  await type(value)
}

test('nickname: checked first, server errors stay in the dialog with the input', async () => {
  const fetch = server(accepted, me, error(409, 'nicknameTaken'), error(429, 'rateLimited'), ok({ nickname: 'pencil' }))
  await mount(fakeIdentity().identity)
  await openRename('a b')
  await press('저장')
  expect(text()).toContain('2~20자')
  expect(fetch).toHaveBeenCalledTimes(2)
  await type('pencil')
  await press('저장')
  expect(text()).toContain('이미 쓰는 닉네임이에요.')
  await press('저장')
  expect(text()).toContain('너무 자주 바꿨어요.')
  expect(host.querySelector('input')!.value).toBe('pencil')
  await press('저장')
  expect(host.querySelector('[role="dialog"]')).toBeNull()
  expect(text()).toContain('pencil')
})

const jwt = (sub: string, n = 1) => `h.${btoa(JSON.stringify({ sub, n }))}.s`

test('nickname: an expired login keeps the input and shows the button', async () => {
  const { identity, signIn } = fakeIdentity(jwt('a'))
  server(accepted, me, error(401, 'unauthorized'), ok({ nickname: 'pencil' }))
  await mount(identity)
  await openRename('pencil')
  await press('저장')
  expect(text()).toContain('다시 로그인해 주세요.')
  expect(identity.renderButton).toHaveBeenCalled()
  expect(host.querySelector('input')!.value).toBe('pencil')
  await signIn(jwt('a', 2))
  await press('저장')
  expect(host.querySelector('[role="dialog"]')).toBeNull()
})

test('another account: the write is not sent and the screen loads again', async () => {
  const fetch = server(accepted, me, error(401, 'unauthorized'), accepted, ok({ nickname: 'other' }))
  await mount(fakeIdentity(jwt('a'), jwt('b')).identity)
  await openRename('pencil')
  await press('저장')
  expect(fetch.mock.calls.map((c) => c[1].method)).toEqual(['GET', 'GET', 'PUT', 'GET', 'GET'])
  expect(host.querySelector('[role="dialog"]')).toBeNull()
  expect(text()).toContain('other')
})

/** A fetch whose answers are given by hand. */
function held() {
  const answers: ((r: Reply) => Promise<void>)[] = []
  const fetch = vi.fn(() => new Promise<Response>((res) => answers.push(([status, body]) => act(async () => res(new Response(JSON.stringify(body), { status }))))))
  vi.stubGlobal('fetch', fetch)
  return { fetch, answers }
}

test('a save that answers after Cancel leaves the reopened dialog alone', async () => {
  const { answers } = held()
  await mount(fakeIdentity().identity)
  await answers[0]!(accepted)
  await answers[1]!(me)
  await openRename('pencil')
  await press('저장')
  await press('취소')
  await openRename('brush')
  await answers[2]!(ok({ nickname: 'pencil' }))
  expect(host.querySelector('input')!.value).toBe('brush')
})

test('a consent that answers after the screen is closed starts no request', async () => {
  const { fetch, answers } = held()
  await mount(fakeIdentity().identity)
  await answers[0]!(ok({ version: 'v1', accepted: false }))
  await press('동의')
  await render(createElement('div'))
  await answers[1]!(accepted)
  expect(fetch).toHaveBeenCalledTimes(2)
})

test('identity: a timeout takes the prompt down; a returned credential is not a refusal; nothing survives sign-out', async () => {
  vi.useFakeTimers()
  let callback!: (r: { credential: string }) => void
  type Moment = { isSkippedMoment(): boolean; isDismissedMoment(): boolean; getDismissedReason(): string }
  let moment!: (n: Moment) => void
  const id = { initialize: (c: { callback: typeof callback }) => void (callback = c.callback), renderButton: () => {}, prompt: (m: typeof moment) => void (moment = m), cancel: vi.fn(), disableAutoSelect: () => {} }
  vi.stubGlobal('google', { accounts: { id } })
  const identity = createMarketIdentity({ clientId: 'web-client', loadScript: async () => {}, refreshTimeoutMs: 100 })

  const timedOut = identity.refresh()
  await vi.advanceTimersByTimeAsync(100)
  expect(await timedOut).toBeNull()
  expect(id.cancel).toHaveBeenCalled()

  const returned = identity.refresh()
  await vi.advanceTimersByTimeAsync(0)
  moment({ isSkippedMoment: () => false, isDismissedMoment: () => true, getDismissedReason: () => 'credential_returned' })
  callback({ credential: 'late' })
  expect(await returned).toBe('late')

  const old = callback
  identity.forget()
  old({ credential: 'after sign-out' })
  expect(identity.getToken()).toBeNull()
  await identity.renderButton(host, 'ko')
  callback({ credential: 'new sign-in' })
  expect(identity.getToken()).toBe('new sign-in')
})

test('sidebar: [마켓] opens the full screen; ← and the browser back return to the library', async () => {
  const fetch = server()
  await render(createElement(App, { auth: signedIn }))
  expect(fetch).not.toHaveBeenCalled()
  const moved = () => act(() => new Promise((r) => setTimeout(r, 20)))
  for (const leave of [() => host.querySelector<HTMLButtonElement>('.market-bar button')!.click(), () => history.back()]) {
    await press('마켓')
    await moved()
    expect(host.querySelector('.market')).not.toBeNull()
    expect(host.querySelector('.sidebar')).toBeNull()
    await act(async () => leave())
    await moved()
    expect(host.querySelector('.sidebar')).not.toBeNull()
    expect(document.activeElement).toBe(button('마켓'))
  }
})

test('identity: the token comes from the callback, stays out of storage, and sign-out drops it', async () => {
  let callback!: (r: { credential: string }) => void
  const id = { initialize: vi.fn((c: { callback: typeof callback }) => void (callback = c.callback)), renderButton: vi.fn(), prompt: vi.fn(() => callback({ credential: 'second' })), cancel: vi.fn(), disableAutoSelect: vi.fn() }
  vi.stubGlobal('google', { accounts: { id } })
  const identity = createMarketIdentity({ clientId: 'web-client', loadScript: async () => {} })
  expect(id.initialize).not.toHaveBeenCalled()
  await identity.renderButton(host, 'ko')
  expect(id.initialize.mock.calls[0]![0]).toMatchObject({ client_id: 'web-client' })
  localStorage.clear()
  callback({ credential: 'first' })
  expect(identity.getToken()).toBe('first')
  expect(await identity.refresh()).toBe('second')
  expect(localStorage.length + sessionStorage.length).toBe(0)
  identity.forget()
  expect(identity.getToken()).toBeNull()
  expect(id.disableAutoSelect).toHaveBeenCalled()
})
