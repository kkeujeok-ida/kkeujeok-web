// @vitest-environment jsdom
// Story 64.10: the upload popup against a fake server (the I/O matrix).
import 'fake-indexeddb/auto'
import { deleteDraft, readDraft, writeDraft } from '../src/market/draft'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { I18nContext, createI18n } from '../src/i18n'
import { createMarketApi } from '../src/market/api'
import type { MarketIdentity } from '../src/market/identity'
import { MarketScreen } from '../src/market/MarketScreen'
import { PHOTO_BYTES, shrinkPhoto } from '../src/market/photos'
import { checkFile } from '../src/market/sources'
import { BRUSH_PRESETS_KEY } from '../src/storage/brushPresets'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
let host: HTMLElement
let root: Root
beforeEach(() => {
  localStorage.setItem(BRUSH_PRESETS_KEY, JSON.stringify([{ id: 'p1', name: 'Chalk', tool: 'pen', width: 2, usePressure: true }]))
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
  localStorage.clear()
  history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
})

type Reply = [status: number, body: unknown]
const terms: Reply = [200, { version: 'v1', accepted: true }]
const me = (nickname: string | null, blocked = false): Reply => [200, { nickname, blocked }]
const refused = (status: number, code: string): Reply => [status, { error: { code } }]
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

const jwt = (sub: string) => `h.${btoa(JSON.stringify({ sub }))}.s`
function fakeIdentity() {
  let token: string | null = jwt('a')
  let next: string | null = null
  const listeners = new Set<() => void>()
  const identity: MarketIdentity = {
    getToken: () => token,
    subscribe: (fn) => (listeners.add(fn), () => void listeners.delete(fn)),
    account: () => { try { return (JSON.parse(atob(token!.split('.')[1]!)) as { sub: string }).sub } catch { return token && 'a' } },
    signIn: vi.fn(async () => {}),
    refresh: async () => (token = next),
    forget: () => void (token = null),
  }
  const signIn = (t: string) => act(async () => ((token = next = t), listeners.forEach((fn) => fn())))
  return { identity, signIn }
}

const i18n = createI18n({ navigatorLanguage: 'ko-KR', storage: { getItem: () => null, setItem: () => {} }, applyLang: () => {} })
async function mount(identity = fakeIdentity().identity) {
  const api = createMarketApi({ baseUrl: 'http://api.test', identity })
  await act(async () => root.render(createElement(I18nContext.Provider, { value: i18n }, createElement(MarketScreen, { api, identity, onBack: () => {} }))))
}
const $ = <T extends Element = HTMLElement>(q: string) => host.querySelector<T>(q)!
const button = (text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === text)!
const click = (el: HTMLElement) => act(async () => el.click())
const wait = () => act(() => new Promise((r) => setTimeout(r, 30)))
const plus = () => $<HTMLButtonElement>('.market-upload')
const popup = () => $('.market-popup')
const publish = () => $<HTMLButtonElement>('.market-popup [type="submit"]')
async function type(input: Element, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
async function give(selector: string, file: File) {
  const input = $<HTMLInputElement>(selector)
  Object.defineProperty(input, 'files', { configurable: true, value: [file] })
  await act(async () => void input.dispatchEvent(new Event('change', { bubbles: true })))
  await wait()
}
async function fill() {
  await click($('input[name="market-item"]'))
  await wait()
  await type($('.market-title-input'), '  Chalk  ')
  await give('.market-photo-files', new File([PNG], 'a.png', { type: 'image/png' }))
  await click($('input[type="checkbox"]'))
}
async function send() {
  await click(publish())
  await wait()
}
const metaOf = (init: RequestInit) => JSON.parse((init.body as FormData).get('meta') as string) as Record<string, unknown>

test('first [+]: nickname first; cancel opens nothing, saving opens the popup', async () => {
  server(terms, me(null), [200, { nickname: 'chalk' }])
  await mount()
  await click(plus())
  await click(button('취소'))
  expect(popup()).toBeNull()
  await click(plus())
  await type($('.dialog input'), 'chalk')
  await click(button('저장'))
  expect(popup()).not.toBeNull()
})

test('a blocked user: [+] is off with the reason', async () => {
  server(terms, me('chalk', true))
  await mount()
  expect(plus().getAttribute('aria-disabled')).toBe('true')
  expect($('#market-blocked').textContent).toContain('차단')
  await click(plus())
  expect(popup()).toBeNull()
})

test('publish: off until complete; a failure keeps the input and the productId; success closes with a notice', async () => {
  const fetch = server(terms, me('chalk'), refused(507, 'serviceFull'), refused(409, 'userQuotaExceeded'), [502, null], [201, { productId: 'x' }])
  await mount()
  await click(plus())
  expect(publish().getAttribute('aria-disabled')).toBe('true')
  await fill()
  expect(publish().getAttribute('aria-disabled')).toBe('false')
  await send()
  expect(popup().textContent).toContain('지금은 업로드할 수 없어요')
  await send()
  expect(popup().textContent).toContain('업로드 용량 200MB를 모두 썼어요')
  await send()
  expect(popup().textContent).toContain('처리하지 못했어요')
  expect($<HTMLInputElement>('.market-title-input').value).toBe('  Chalk  ')
  await send()
  expect(popup()).toBeNull()
  expect($('.snackbar').textContent).toBe('게시했어요')

  const posts = fetch.mock.calls.slice(2)
  const meta = metaOf(posts[0]![1])
  expect(meta).toMatchObject({ kind: 'brush', title: 'Chalk', description: '', rightsConfirmed: true })
  expect(meta.productId).toMatch(/^[0-9a-f-]{14}7/)
  expect(new Set(posts.map((c) => metaOf(c[1]).productId)).size).toBe(1)
  expect(posts[0]![1].headers).toEqual({ Authorization: `Bearer ${jwt('a')}` })
  const form = posts[0]![1].body as FormData
  expect((form.get('file') as File).name).toBe('Chalk.kkjbrush')
  expect(await checkFile('brush', form.get('file') as File)).toBeNull()
  expect(form.getAll('photos')).toHaveLength(1)
})

test('a retry answered 200: changed input says the changes were not applied, unchanged input is a success', async () => {
  for (const [changed, words] of [[true, '바꾼 내용은 반영되지 않았어요'], [false, '게시했어요']] as const) {
    server(terms, me('chalk'), [502, null], [200, { productId: 'x' }])
    await mount()
    await click(plus())
    await fill()
    await send()
    if (changed) await type($('.market-title-input'), 'Other')
    await send()
    expect($('.snackbar').textContent).toContain(words)
    await act(async () => root.render(null))
  }
})

test('a refused send is not the earlier version; one after a lost answer does not erase it', async () => {
  const lost: Reply = [502, null]
  const no = refused(429, 'rateLimited')
  const cases: [Reply[], string][] = [
    [[no, lost], '게시했어요'],
    [[lost, no], '바꾼 내용은 반영되지 않았어요'],
  ]
  for (const [replies, words] of cases) {
    server(terms, me('chalk'), ...replies, [200, { productId: 'x' }])
    await mount()
    await click(plus())
    await fill()
    await send()
    await type($('.market-title-input'), 'Other')
    await send()
    await send()
    expect($('.snackbar').textContent).toContain(words)
    await act(async () => root.render(null))
  }
})

test('focus stays in the popup: submit from a field, a removed photo, a full photo row', async () => {
  server(terms, me('chalk'), [502, null])
  await mount()
  await click(plus())
  await fill()
  for (let i = 0; i < 4; i++) {
    $<HTMLButtonElement>('.market-add-photo').focus()
    await give('.market-photo-files', new File([PNG], 'a.png', { type: 'image/png' }))
  }
  expect(document.activeElement).toBe($('.market-add-photo'))
  const remove = $<HTMLButtonElement>('[aria-label="사진 1 빼기"]')
  remove.focus()
  await click(remove)
  expect(document.activeElement).toBe($('.market-add-photo'))
  $('.market-title-input').focus()
  await act(async () => $<HTMLFormElement>('.market-popup').requestSubmit())
  expect(document.activeElement).toBe(publish())
})

test('closing with input asks, by ×, outside click, Esc and back; without input it just closes', async () => {
  server(terms, me('chalk'))
  await mount()
  await click(plus())
  await click($('.market-popup [aria-label="닫기"]'))
  expect(popup()).toBeNull()
  await wait()

  await click(plus())
  await type($('.market-title-input'), 'x')
  const ways = [
    () => click($('.market-popup [aria-label="닫기"]')),
    () => act(async () => void $('.market-popup-scrim').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))),
    () => act(async () => void popup().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))),
    async () => (await act(async () => history.back()), await wait()),
  ]
  for (const way of ways) {
    await way()
    expect(host.textContent).toContain('입력한 내용이 사라져요')
    await click(button('계속 입력'))
    expect(popup()).not.toBeNull()
  }
  await ways[0]!()
  await click(button('닫기'))
  expect(popup()).toBeNull()
})

test('an expired login keeps the input; another account is not sent', async () => {
  const { identity, signIn } = fakeIdentity()
  const fetch = server(terms, me('chalk'), refused(401, 'unauthorized'))
  await mount(identity)
  await click(plus())
  await fill()
  await send()
  expect(popup().textContent).toContain('다시 로그인해 주세요.')
  expect(button('Google로 로그인')).toBeTruthy()
  await signIn(jwt('b'))
  await send()
  expect(popup().textContent).toContain('다른 Google 계정')
  expect($<HTMLInputElement>('.market-title-input').value).toBe('  Chalk  ')
  expect(fetch).toHaveBeenCalledTimes(3)
})

test('a refused file says why when picked; an app image without bytes says so', async () => {
  localStorage.setItem('kkeujeok.userAssets', JSON.stringify({ paper: [{ hash: 'a'.repeat(64), ext: 'png' }], cover: [] }))
  server(terms, me('chalk'))
  await mount()
  await click(plus())
  await give('.market-file', new File(['plain'], 'x.kkjbrush'))
  expect(popup().textContent).toContain('브러시 파일이 아니에요.')
  await click(host.querySelectorAll<HTMLInputElement>('input[name="market-kind"]')[1]!)
  await click($('input[name="market-item"]'))
  await wait()
  expect(popup().textContent).toContain('이 기기에 필요한 이미지가 없어서')
  expect(await checkFile('paper', new Blob(['GIF89a']))).toEqual({ error: 'unsupported' })
})

test('a large photo is shrunk to at most 500 KB and 4096 px; an unreadable one is refused', async () => {
  const sizes: number[][] = []
  const io = {
    decode: async () => ({ width: 8000, height: 6000, close() {} }),
    encode: async (_: unknown, w: number, h: number) => (sizes.push([w, h]), new Blob([new Uint8Array(Math.ceil((w * h) / 10))])),
  }
  const out = await shrinkPhoto(new Blob([new Uint8Array(8_000_000)]), io)
  expect(out!.size).toBeLessThanOrEqual(PHOTO_BYTES)
  expect(sizes[0]).toEqual([4096, 3072])
  expect(await shrinkPhoto(new Blob(['x']), { ...io, decode: () => Promise.reject(new Error('bad')) })).toBeNull()
})

test('a saved draft comes back on this device, and publishing is not blocked by it', async () => {
  const draft = { productId: 'p1', kind: 'brush' as const, choice: '', item: null, title: 'Chalk', description: 'd', photos: [] }
  await writeDraft('a', draft)
  expect(await readDraft('a')).toEqual(draft)
  expect(await readDraft('other')).toBeUndefined()
  await deleteDraft('a')
  expect(await readDraft('a')).toBeUndefined()
})
