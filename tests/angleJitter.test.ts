// Epic 53: an explicit angleJitter turns each stamp both ways, from a seed of its own (the fixture brush.jitter has the exact values).
import { expect, test } from 'vitest'
import { advancedStamps } from '../src/render/advancedStamps'

const pts = [[10, 10, 0.5, 0], [60, 14, 0.5, 40], [110, 12, 0.5, 80]]
const angles = (brush: unknown, id = 'a') => advancedStamps({ tool: 'paintbrush', id, width: 6, usePressure: false, points: pts, brush } as never).stamps.map((s) => s.angle)

test('same stroke id gives the same angles; another id gives others; they spread both ways around the rotation', () => {
  const a = angles({ angleJitter: 0.25, rotation: 90 })
  expect(angles({ angleJitter: 0.25, rotation: 90 })).toEqual(a)
  expect(angles({ angleJitter: 0.25, rotation: 90 }, 'b')).not.toEqual(a)
  const off = a.map((x) => ((x - 90 + 540) % 360) - 180) // -180..180 around the rotation
  expect(Math.max(...off)).toBeLessThanOrEqual(45.01)
  expect(Math.min(...off)).toBeGreaterThanOrEqual(-45.01)
  expect(Math.max(...off)).toBeGreaterThan(5)
  expect(Math.min(...off)).toBeLessThan(-5)
})

test('angleJitter 0 gives every stamp the rotation', () => {
  expect(new Set(angles({ angleJitter: 0, rotation: 30 }))).toEqual(new Set([30]))
})
