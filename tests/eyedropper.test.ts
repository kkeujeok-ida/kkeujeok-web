import { expect, test } from 'vitest'
import { fillPick } from '../src/model/fillRegion'

test('fillPick: alpha 0 keeps the colour', () => expect(fillPick(10, 20, 30, 0)).toBeNull())
test('fillPick: raw lower-case RGB, no blending', () => {
  expect(fillPick(255, 0, 171, 1)).toBe('#ff00ab')
  expect(fillPick(0, 0, 0, 255)).toBe('#000000')
})
