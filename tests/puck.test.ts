import { describe, expect, it } from 'vitest'
import { clampPuck, defaultPuck, PUCK_KEY, puckCenter, readPuck, setPuck } from '../src/storage/puckPosition'

const mem = () => {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m }
}

describe('puck position (spec/toolbar-draw.md Position)', () => {
  it('clamps the centre 32 from every edge, the middle in a tiny viewport', () => {
    expect(clampPuck({ x: -5, y: 2000 }, 800, 1200)).toEqual({ x: 32, y: 1168 })
    expect(clampPuck({ x: 10, y: 10 }, 50, 800)).toEqual({ x: 25, y: 32 })
  })
  it('defaults to the lower right, lower left when left-handed', () => {
    expect(defaultPuck(800, 1200, false)).toEqual({ x: 752, y: 1040 })
    expect(defaultPuck(800, 1200, true)).toEqual({ x: 48, y: 1040 })
    expect(puckCenter(null, 800, 100, false)).toEqual({ x: 752, y: 32 }) // clamped like any position
  })
  it('stores fractions at 4 decimals, re-clamps after a resize and keeps the fractions', () => {
    const s = mem()
    setPuck({ x: 100, y: 300 }, 300, 900, s)
    expect(JSON.parse(s.m.get(PUCK_KEY)!)).toEqual({ fx: 0.3333, fy: 0.3333 })
    const pos = readPuck(s)
    expect(puckCenter(pos, 90, 90, false)).toEqual({ x: 32, y: 32 }) // small window: clamped
    expect(puckCenter(pos, 600, 900, false).x).toBeCloseTo(199.98) // grows again: back to the stored place
  })
  it('reset deletes it; broken storage reads as none', () => {
    const s = mem()
    setPuck({ x: 100, y: 100 }, 400, 400, s)
    setPuck(null, 0, 0, s)
    expect(readPuck(s)).toBeNull()
    s.setItem(PUCK_KEY, '{"fx":2,"fy":0.5}')
    expect(readPuck(s)).toBeNull()
  })
})
