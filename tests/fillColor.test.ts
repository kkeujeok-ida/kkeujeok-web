import { expect, test } from 'vitest'
import { FILL_COLOR_KEY, createFillColor } from '../src/storage/fillColor'

const mem = (init?: string) => {
  const m = new Map<string, string>(init ? [[FILL_COLOR_KEY, init]] : [])
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }
}

test('the paint bucket color: black by default, stored lower-case, a bad value is ignored (Story 51.3)', () => {
  expect(createFillColor(mem()).read()).toBe('#000000')
  expect(createFillColor(mem('#E03131')).read()).toBe('#e03131')
  expect(createFillColor(mem('red')).read()).toBe('#000000')
  const s = mem()
  createFillColor(s).write('#1971C2')
  expect(createFillColor(s).read()).toBe('#1971c2')
})
