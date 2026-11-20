// Spec rule `brush.advanced.stamps` (spec/brush-advanced.md): which engine and parameter row a stroke uses, and its stamps.
import { advancedParams, type AdvancedParams } from '../model/brushAdvanced'
import { CUSTOM_ROW, STAMP_KINDS, type StampAdv, type StampKind, type PencilStampV2, pencilStampsV2 } from './pencilTexture'

export type StampPlan = {
  engine: 'polygon' | 'stamps'
  /** The row for `pencilStampsV2` (absent: polygon). */
  row?: StampKind
  adv?: StampAdv
  tip: null | { source: 'disc' | 'soft' | 'grain' } | { source: 'asset'; asset: string; flip: 'none' | 'h' | 'v' | 'hv' }
  texture: 'none' | 'pencil' | 'asset'
  params: AdvancedParams
}

const NO_ADVANCED = ['highlighter', 'tape', 'marker']
const KIND6 = ['airbrush', 'paintbrush', 'watercolor', 'crayon', 'charcoal', 'spray']

/** Engine and row of a stroke; `ready` says whether the tip and the texture image are on this device and decoded. */
export function stampPlan(tool: unknown, brush: unknown, ready: { tip?: boolean; texture?: boolean } = {}): StampPlan {
  const p = advancedParams(tool, brush)
  if (typeof tool === 'string' && NO_ADVANCED.includes(tool)) return { engine: 'polygon', tip: null, texture: 'none', params: p }
  const t = typeof tool === 'string' ? tool : ''
  const stampKind = KIND6.includes(t)
  const dflt = t === 'pencil' ? 'pencil' : 'none'
  const texture = p.texture.kind === 'asset' && !(ready.texture ?? true) ? dflt : p.texture.kind
  const useTip = p.tip !== null && (ready.tip ?? true)
  const tipOf = useTip ? ({ source: 'asset', asset: p.tip!.asset, flip: p.tip!.flip } as const) : null
  let row: StampKind, tip: StampPlan['tip']
  if (stampKind) {
    row = STAMP_KINDS[t]!
    tip = tipOf ?? { source: row.tip as 'disc' | 'soft' | 'grain' }
    if (useTip) row = { ...row, v: 1 }
  } else if (useTip) {
    row = CUSTOM_ROW
    tip = tipOf
  } else if (texture === 'pencil') {
    row = STAMP_KINDS.pencil!
    tip = { source: 'grain' }
  } else return { engine: 'polygon', tip: null, texture, params: p }
  const adv: StampAdv = {
    sizeJ: p.sizeJitter, aJ: p.opacityJitter, scatter: p.scatter, angleJ: p.angleJitter, spacing: p.spacing,
    rotation: p.rotation + (useTip ? p.tip!.rotation : 0), tipScale: useTip ? p.tip!.scale : 1,
  }
  return { engine: 'stamps', row, adv, tip, texture, params: p }
}

type In = { tool: string; id: string; width: number; usePressure: boolean; points: number[][]; density?: number; opacityFactor?: number; live?: boolean; brush?: unknown; tipReady?: boolean; textureReady?: boolean }

/** The fixture shape of `brush.advanced.stamps`. */
export function advancedStamps(i: In): { engine: string; tip: StampPlan['tip']; texture: string; stamps: PencilStampV2[] } {
  const plan = stampPlan(i.tool, i.brush, { tip: i.tipReady, texture: i.textureReady })
  const stamps = plan.engine === 'stamps' ? pencilStampsV2({ ...i, row: plan.row, adv: plan.adv }) : []
  return { engine: plan.engine, tip: plan.tip, texture: plan.texture, stamps }
}
