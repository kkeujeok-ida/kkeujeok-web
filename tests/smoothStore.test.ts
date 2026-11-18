// Story 39.1: the level is the number of passes; an old level v is ceil(v / 2).
import { describe, expect, test } from 'vitest'
import { readSmooth } from '../src/storage/smooth'

const store = (o: Record<string, string>) => ({ getItem: (k: string) => o[k] ?? null, setItem: () => {} })

describe('smooth level storage', () => {
  test('old scale moves to the new one: 10 becomes 5, 1 stays 1', () => {
    expect(readSmooth(store({ 'kkeujeok.smooth': '10' }))).toBe(5)
    expect(readSmooth(store({ 'kkeujeok.smooth': '9' }))).toBe(5)
    expect(readSmooth(store({ 'kkeujeok.smooth': '1' }))).toBe(1)
    expect(readSmooth(store({ 'kkeujeok.smooth': 'strong' }))).toBe(4)
  })
  test('a saved new level wins and may reach 10', () => {
    expect(readSmooth(store({ 'kkeujeok.smooth2': '10', 'kkeujeok.smooth': '3' }))).toBe(10)
    expect(readSmooth(store({}))).toBe(0)
  })
})
