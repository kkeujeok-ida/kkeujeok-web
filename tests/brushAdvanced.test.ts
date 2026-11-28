import { describe, expect, test } from 'vitest'
import { brushReferenced, stabilizePoints } from '../src/model/brushAdvanced'
import { hasTape } from '../src/export/exportRules'
import { stampPlan } from '../src/render/advancedStamps'
import { pencilStampsV2 } from '../src/render/pencilTexture'

const pts = [[0, 0, 0.5, 0], [30, 0, 0.5, 30], [60, 10, 0.5, 60]]
const HASH = 'a'.repeat(64)

describe('brush advanced (Stories 36.3, 36.5, 36.7)', () => {
  test('an asset that is not ready draws the kind\'s own look, the brush is untouched', () => {
    const brush = { tip: { asset: HASH }, texture: `asset:${HASH}` }
    expect(stampPlan('pen', brush, { tip: false, texture: false }).engine).toBe('polygon')
    expect(stampPlan('pencil', brush, { tip: false, texture: false }).texture).toBe('pencil')
    expect(stampPlan('crayon', brush, { tip: false }).tip).toEqual({ source: 'grain' })
    expect(stampPlan('pen', brush).tip).toEqual({ source: 'asset', asset: HASH, flip: 'none' })
    expect(brush.tip.asset).toBe(HASH)
  })

  test('new parameters at their defaults leave the stamps of a kind unchanged', () => {
    const o = { id: 'a', width: 8, usePressure: true, points: pts }
    const plan = stampPlan('crayon', {})
    expect(pencilStampsV2({ ...o, tool: 'crayon', row: plan.row, adv: plan.adv })).toEqual(pencilStampsV2({ ...o, tool: 'crayon' }))
  })

  test('stabilizer: live smooths the last point, a stored stroke ends on the raw one; 0 is unchanged', () => {
    const live = stabilizePoints(50, pts, true), done = stabilizePoints(50, pts, false)
    expect(live[2]).not.toEqual(pts[2])
    expect(done[2]).toEqual(pts[2])
    expect(done.slice(0, 2)).toEqual(live.slice(0, 2))
    expect(stabilizePoints(0, pts, false)).toEqual(pts)
  })

  test('a page with a custom tip or texture is exported as one raster', () => {
    const stroke = (brush?: unknown) => ({ elements: [{ type: 'stroke', tool: 'pen', brush }] })
    expect(hasTape(stroke({ tip: { asset: HASH } }))).toBe(true)
    expect(hasTape(stroke({ texture: `asset:${HASH}` }))).toBe(true)
    expect(hasTape(stroke({ spacing: 0.5 }))).toBe(false)
  })
})

test('brush assets of strokes inside a sticky note are referenced', () => {
  const stroke = { type: 'stroke', brush: { tip: { asset: HASH } } }
  expect(brushReferenced({ pages: [{ elements: [{ type: 'sticky', elements: [stroke] }] }] })).toEqual([HASH])
})
