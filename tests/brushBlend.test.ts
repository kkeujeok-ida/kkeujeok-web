import { describe, expect, test } from 'vitest'
import { hasTape } from '../src/export/exportRules'
import { brushBlend, brushPackageBuild, brushPackageCheck } from '../src/model/brushAdvanced'

const stroke = (tool: string, brush?: unknown) => ({ type: 'stroke', tool, ...(brush !== undefined && { brush }) })

describe('blend and brush file', () => {
  test('a blend other than normal makes a raster export page; highlighter and unknown values do not', () => {
    expect(hasTape({ elements: [stroke('pen', { blend: 'multiply' })] })).toBe(true)
    expect(hasTape({ elements: [stroke('pen', { blend: 'erase' })] })).toBe(false)
    expect(hasTape({ elements: [stroke('highlighter', { blend: 'screen' })] })).toBe(false)
  })
  test('dark ground mirrors the mode', () => {
    expect(brushBlend('pen', { blend: 'darken' }, true).canvas).toBe('lighten')
    expect(brushBlend('pen', { blend: 'overlay' }, true).canvas).toBe('overlay')
  })
  test('build then check round-trips', () => {
    const h = 'a'.repeat(64)
    const brush = { tip: { asset: h }, blend: 'screen' }
    const built = brushPackageBuild({ name: 'x', tool: 'pen', brush, assets: { [h]: 'AA==' } })
    const json = 'json' in built ? built.json : null
    const facts = { [h]: { sha256: h, head: '89504e470d0a1a0a0000000d', size: 10, width: 8, height: 8 } }
    expect(brushPackageCheck({ container: 'ok', gzipSize: 100, json, facts })).toEqual({ ok: true, tool: 'pen', name: 'x', brush, assets: [h] })
  })
})
