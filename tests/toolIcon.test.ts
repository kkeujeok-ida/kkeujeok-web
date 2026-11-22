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
  test('pen: a body region and the old pen outline', () => {
    const pen = parseToolIcon(readFileSync(dir + 'pen.svg', 'utf8'))!
    expect(pen.shapes[0]!.role).toBe('body')
    expect(pen.shapes[1]).toEqual({ role: 'outline', type: 'path', d: 'M3 0V22.3L10 36L17 22.3V0M3 22.3H17' })
    expect([pen.widthMin, pen.widthMax]).toEqual([0.5, 10])
  })
})
