// spec/custom.md: paper under a custom image, inverted content on a dark ground.
import { describe, expect, test } from 'vitest'
import type { Page, Stroke } from '../src/model/note'
import { customGround } from '../src/render/customPaper'
import type { ImageSource } from '../src/render/imagePainter'
import { StrokePathCache, paintPage } from '../src/render/pagePainter'

;(globalThis as { Path2D?: unknown }).Path2D = class {
  moveTo() {}
  lineTo() {}
  quadraticCurveTo() {}
  closePath() {}
}

// A canvas that holds only the pixels: enough to read and invert a picture.
;(globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = class {
  px: Uint8ClampedArray = new Uint8ClampedArray(0)
  getContext() {
    return {
      drawImage: (img: { px: number[] }) => void (this.px = new Uint8ClampedArray(img.px)),
      getImageData: () => ({ data: this.px.slice() }),
      putImageData: (d: { data: Uint8ClampedArray }) => void (this.px = d.data),
    }
  }
}

const picture = (alpha: number) => ({ width: 2, height: 1, px: [0, 0, 0, 255, 0, 0, 0, alpha] })
const clear = picture(0), opaque = picture(255)

const stroke: Stroke = { id: 's', type: 'stroke', tool: 'pen', color: '#000000', width: 4, usePressure: false, points: [[10, 10, 0.5, 0], [60, 10, 0.5, 1]] }

function draw(img: object | null, paper: string, allDark: boolean) {
  const fills: unknown[] = []
  const drawn: unknown[] = []
  const state: Record<string, unknown> = {}
  const ctx = new Proxy({}, {
    get: (_t, k) => (...a: unknown[]) => {
      if (k === 'fillRect' || k === 'fill') fills.push(state.fillStyle)
      if (k === 'drawImage') drawn.push(a[0])
      return k === 'getTransform' ? { a: 1 } : undefined
    },
    set: (_t, k, v) => ((state[k as string] = v), true),
  }) as unknown as CanvasRenderingContext2D
  const images: ImageSource = { bitmap: () => img as never, state: () => (img ? 'ready' : 'downloading'), pending: () => false, labels: { downloading: '', failed: '', broken: '' } }
  const page = { id: 'p', width: 100, height: 100, background: { type: 'custom', asset: 'a'.repeat(64) }, paper, rev: 'r', seq: 0, editedAt: '', editedBy: '', elements: [stroke] } as unknown as Page
  paintPage(ctx, page, { scale: 1, offsetX: 0, offsetY: 0 }, new StrokePathCache(), null, null, images, null, allDark)
  const content = drawn[0] === undefined ? 'none' : drawn[0] === img ? 'stored' : 'inverted'
  return { paper: fills[0], content, ink: fills[fills.length - 1] }
}

describe('custom paper', () => {
  test('transparency comes from the pixels; the inversion keeps alpha', () => {
    expect(customGround(opaque as never)).toBeNull()
    const inv = customGround(picture(100) as never)!.inverted() as unknown as { px: Uint8ClampedArray }
    expect([...inv.px]).toEqual([255, 255, 255, 255, 255, 255, 255, 100])
  })

  test('transparent: paper under the image, inverted content and ink on a dark ground', () => {
    expect(draw(clear, 'white', false)).toEqual({ paper: '#ffffff', content: 'stored', ink: '#000000' })
    expect(draw(clear, 'white', true)).toEqual({ paper: '#1b1c1f', content: 'inverted', ink: '#ffffff' })
    expect(draw(clear, 'cream', true)).toEqual({ paper: '#fbf5df', content: 'stored', ink: '#000000' })
    for (const allDark of [false, true]) expect(draw(clear, 'black', allDark)).toEqual({ paper: '#16171a', content: 'inverted', ink: '#000000' })
  })

  test('opaque or missing: as before', () => {
    for (const allDark of [false, true]) expect(draw(opaque, 'black', allDark)).toEqual({ paper: '#ffffff', content: 'stored', ink: '#000000' })
    expect(draw(null, 'black', true)).toEqual({ paper: '#ffffff', content: 'none', ink: '#000000' })
  })
})
