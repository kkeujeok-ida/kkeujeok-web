// Layers (spec/layers.md; mirrors test/tools/layers.js). Pure: nothing here mutates its input.
import { regroupLinks } from './link'
import { round2 } from './number'

export const MAX_LAYERS = 32
export const NAME_MAX = 40
export const BLENDS = ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten'] as const
export const BASE_ID = 'base'

type Obj = Record<string, any>
export type Layer = Obj & { id: string; name: string; visible: boolean; opacity: number; blend: string }
type PageLike = Obj & { elements: unknown[]; seq: number }
type LayerCtx = { rev: string; now: string; editedBy: string; lastSeenRemoteSeq: number; ids?: string[] }
export type LayerResult = { page: any; inverse: { op: 'restoreLayers'; layers: Layer[]; elements: unknown[] }; warning?: 'visualChange'; /** `mergeDown` only: the layer the merge left, which the client makes the active one. */ activeLayerId?: string } | { error: string }

type Lp = { layers?: unknown; [k: string]: unknown }
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v)
const clone = <T,>(v: T): T => structuredClone(v)
const baseLayer = (): Layer => ({ id: BASE_ID, name: '', visible: true, opacity: 1, blend: 'normal' })

function readLayer(l: Obj): Layer {
  const o = clone(l) as Obj
  if (typeof o.name !== 'string') o.name = ''
  if (typeof o.visible !== 'boolean') o.visible = true
  o.opacity = typeof o.opacity === 'number' && Number.isFinite(o.opacity) ? round2(Math.min(1, Math.max(0, o.opacity))) : 1
  if (typeof o.blend !== 'string' || o.blend === '') o.blend = 'normal'
  return o as Layer
}

/** The layer list a page really has (read-only; the page is not touched). */
export function pageLayers(page: Lp): Layer[] {
  let ls = Array.isArray(page.layers) ? page.layers.filter((l): l is Obj => isObj(l) && typeof l.id === 'string' && l.id !== '') : []
  const seen = new Set<string>()
  ls = ls.filter((l) => !seen.has(l.id) && seen.add(l.id)).slice(0, MAX_LAYERS)
  return ls.length ? ls.map(readLayer) : [baseLayer()]
}

/** `layers.normalize`: layers as read, every element on an existing layer. */
export function normalizePage<P extends Obj>(page: P): P {
  const p = clone(page) as Obj
  const layers = pageLayers(page)
  p.layers = layers
  const ids = new Set(layers.map((l) => l.id))
  p.elements = ((p.elements ?? []) as Obj[]).map((e) => (isSticky(e) || typeof e.layerId === 'string' && ids.has(e.layerId) ? e : { ...e, layerId: layers[0]!.id }))
  return p as P
}

// A sticky note is on no layer: above them all, untouched by layer ops.
const isSticky = (e: unknown) => (e as { type?: unknown } | null)?.type === 'sticky'
const on = (e: Obj, layerId: unknown) => !isSticky(e) && e.layerId === layerId

/** The layer id an element is drawn on, without writing it. */
export const layerIdOf = (layers: readonly Layer[], e: unknown): string => {
  const id = (e as { layerId?: unknown } | null)?.layerId
  return typeof id === 'string' && layers.some((l) => l.id === id) ? id : layers[0]!.id
}

/** True when the page has no look-changing layer: drawn exactly as a page without layers (all elements, in order). */
export const isPlainLayers = (page: Lp): boolean => {
  const ls = pageLayers(page)
  return ls.length === 1 && ls[0]!.visible && ls[0]!.opacity === 1 && !(ls[0]!.blend !== 'normal' && BLENDS.includes(ls[0]!.blend as never))
}

/** `layers.composite`: groups bottom to top; hidden and opacity-0 layers are left out. */
export function composite(page: Lp & { elements: unknown[] }): { groups: { layerId: string; opacity: number; blend: string; elements: string[] }[] } {
  const ls = pageLayers(page)
  const groups = []
  for (const l of ls) {
    if (!l.visible || l.opacity === 0) continue
    groups.push({
      layerId: l.id,
      opacity: l.opacity,
      blend: (BLENDS as readonly string[]).includes(l.blend) ? l.blend : 'normal',
      elements: (page.elements as Obj[]).filter((e) => !isSticky(e) && layerIdOf(ls, e) === l.id).map((e) => e.id as string),
    })
  }
  return { groups }
}

/** The page as the paint bucket sees layer `id` alone: its elements only, the layer drawn plain (visible, opaque, normal). */
export function onlyLayer<P extends Lp & { elements: unknown[] }>(page: P, id: string): P {
  const ls = pageLayers(page)
  return { ...page, layers: ls.filter((l) => l.id === id).map((l) => ({ ...l, visible: true, opacity: 1, blend: 'normal' })), elements: page.elements.filter((e) => layerIdOf(ls, e) === id) }
}

/** A predicate for elements on a hidden layer (never hit by the eraser, lasso, tap); null when no layer is hidden (the common case). */
export function hiddenTest(page: Lp): ((e: unknown) => boolean) | null {
  if (!Array.isArray(page.layers)) return null
  const ls = pageLayers(page)
  const hidden = new Set(ls.filter((l) => !l.visible).map((l) => l.id))
  return hidden.size === 0 ? null : (e) => !isSticky(e) && hidden.has(layerIdOf(ls, e))
}

/** The page's elements that are not on a hidden layer: what pointer tools can hit. */
export function shownElements(page: Lp & { elements: unknown[] }): unknown[] {
  const hid = hiddenTest(page)
  return hid ? page.elements.filter((e) => !hid(e)) : page.elements
}

function stamp(p: PageLike, ctx: LayerCtx) {
  p.rev = ctx.rev
  p.seq = Math.max(p.seq, ctx.lastSeenRemoteSeq) + 1
  p.editedAt = ctx.now
  p.editedBy = ctx.editedBy
}

/** `layers.ops` on one page. The page is normalized first, then the stamp is set; a failure changes nothing. */
export function applyLayerOp(page: PageLike, op: Obj, ctx: LayerCtx): LayerResult {
  const p = normalizePage(page) as Obj
  const before = normalizePage(page)
  const find = (id: unknown) => p.layers.findIndex((l: Layer) => l.id === id)
  const fail = (error: string): LayerResult => ({ error })
  const done = (extra: { warning?: 'visualChange'; activeLayerId?: string } = {}): LayerResult => {
    stamp(p as PageLike, ctx)
    return { page: p, inverse: { op: 'restoreLayers', layers: before.layers as Layer[], elements: before.elements }, ...extra }
  }
  const okId = (v: unknown) => typeof v === 'string' && v !== ''
  const okName = (v: unknown) => v === undefined || (typeof v === 'string' && [...v].length <= NAME_MAX)
  const i = op.id === undefined ? -1 : find(op.id)
  const layers: Layer[] = p.layers
  const els: Obj[] = p.elements
  switch (op.op) {
    case 'addLayer': {
      if (layers.length >= MAX_LAYERS) return fail('limit')
      if (!okId(op.id) || !okName(op.name)) return fail('badValue')
      if (find(op.id) >= 0) return fail('duplicateId')
      const at = op.above === undefined ? layers.length : find(op.above) + 1
      if (op.above !== undefined && at === 0) return fail('notFound')
      layers.splice(at, 0, { id: op.id, name: op.name ?? '', visible: true, opacity: 1, blend: 'normal' })
      return done()
    }
    case 'deleteLayer': {
      if (i < 0) return fail('notFound')
      if (layers.length === 1) return fail('lastLayer')
      layers.splice(i, 1)
      p.elements = els.filter((e) => !on(e, op.id))
      return done()
    }
    case 'renameLayer': {
      if (i < 0) return fail('notFound')
      if (typeof op.name !== 'string' || [...op.name].length > NAME_MAX) return fail('badValue')
      layers[i]!.name = op.name
      return done()
    }
    case 'moveLayer': {
      if (i < 0) return fail('notFound')
      if (!Number.isInteger(op.index) || op.index < 0 || op.index >= layers.length) return fail('badValue')
      const [l] = layers.splice(i, 1)
      layers.splice(op.index, 0, l!)
      return done()
    }
    case 'setLayerVisible': {
      if (i < 0) return fail('notFound')
      if (typeof op.visible !== 'boolean') return fail('badValue')
      layers[i]!.visible = op.visible
      return done()
    }
    case 'setLayerOpacity': {
      if (i < 0) return fail('notFound')
      if (typeof op.opacity !== 'number' || !(op.opacity >= 0 && op.opacity <= 1)) return fail('badValue')
      layers[i]!.opacity = round2(op.opacity)
      return done()
    }
    case 'setLayerBlend': {
      if (i < 0) return fail('notFound')
      if (!(BLENDS as readonly unknown[]).includes(op.blend)) return fail('badValue')
      layers[i]!.blend = op.blend
      return done()
    }
    case 'duplicateLayer': {
      if (i < 0) return fail('notFound')
      if (layers.length >= MAX_LAYERS) return fail('limit')
      if (!okId(op.newId) || !okName(op.name)) return fail('badValue')
      if (find(op.newId) >= 0) return fail('duplicateId')
      const src = layers[i]!
      const mine = els.filter((e) => on(e, src.id))
      if (!Array.isArray(ctx.ids) || ctx.ids.length < mine.length) return fail('badValue')
      const copies = mine.map((e, k) => ({ ...clone(e), id: ctx.ids![k]!, layerId: op.newId }))
      regroupLinks(copies)
      layers.splice(i + 1, 0, { ...clone(src), id: op.newId, name: op.name ?? src.name })
      els.push(...copies)
      return done()
    }
    case 'mergeDown': {
      if (i < 0) return fail('notFound')
      if (i === 0) return fail('bottom')
      const up = layers[i]!, low = layers[i - 1]!
      const visual = up.visible !== low.visible || up.opacity !== low.opacity || up.blend !== low.blend
      const slots: number[] = []
      els.forEach((e, k) => {
        if (on(e, up.id) || on(e, low.id)) slots.push(k)
      })
      const moved = [...els.filter((e) => on(e, low.id)), ...els.filter((e) => on(e, up.id)).map((e) => ({ ...e, layerId: low.id }))]
      slots.forEach((k, n) => {
        els[k] = moved[n]!
      })
      layers.splice(i, 1)
      return done({ ...(visual ? { warning: 'visualChange' as const } : {}), activeLayerId: low.id })
    }
    case 'moveElements': {
      if (find(op.layerId) < 0) return fail('notFound')
      if (!Array.isArray(op.ids)) return fail('badValue')
      const want = new Set(op.ids)
      const hit = els.filter((e) => !isSticky(e) && want.has(e.id))
      if (hit.length === 0) return fail('notFound')
      p.elements = [...els.filter((e) => isSticky(e) || !want.has(e.id)), ...hit.map((e) => ({ ...e, layerId: op.layerId }))]
      return done()
    }
    case 'restoreLayers': {
      p.layers = clone(op.layers)
      p.elements = clone(op.elements)
      return done()
    }
    default:
      return fail('unknownOp')
  }
}

export const LAYER_OPS = ['addLayer', 'deleteLayer', 'renameLayer', 'moveLayer', 'setLayerVisible', 'setLayerOpacity', 'setLayerBlend', 'duplicateLayer', 'mergeDown', 'moveElements', 'restoreLayers']
