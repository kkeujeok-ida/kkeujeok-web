// @vitest-environment jsdom
// The built-in tool icon files (spec/tool-icon-svg.md) all pass the checks and read as expected.
import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { parseToolIcon, validateToolIcon } from '../src/model/toolIcon'

const dir = process.cwd() + '/design_tokens/tool-icons/'
const files = readdirSync(dir).filter((f) => f.endsWith('.svg'))

describe('built-in tool icons', () => {
  test.each(files)('%s is valid', (f) => {
    expect(validateToolIcon(readFileSync(dir + f, 'utf8'))).toEqual({ ok: true })
  })
  test('pen: a body region, an outline and a band, no grain', () => {
    const pen = parseToolIcon(readFileSync(dir + 'pen.svg', 'utf8'))!
    expect(pen.shapes[0]!.role).toBe('body')
    expect(pen.shapes.map((s) => s.role).slice(0, 3)).toEqual(['body', 'outline', 'band'])
    expect(pen.shapes.some((s) => s.role === 'grain')).toBe(false)
    expect([pen.widthMin, pen.widthMax]).toEqual([0.5, 10])
  })
})
