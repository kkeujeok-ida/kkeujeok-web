import { describe, expect, it } from 'vitest'
import { pushSize } from '../src/storage/canvasSizes'

describe('pushSize', () => {
  it('puts the newest first, dedupes and caps', () => {
    let l = pushSize([], [1, 1], 3)
    l = pushSize(l, [2, 2], 3)
    l = pushSize(l, [3, 3], 3)
    l = pushSize(l, [2, 2], 3)
    expect(l).toEqual([[2, 2], [3, 3], [1, 1]])
    expect(pushSize(l, [4, 4], 3)).toEqual([[4, 4], [2, 2], [3, 3]])
  })
})
