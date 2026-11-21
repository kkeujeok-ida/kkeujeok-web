// spec/fill.md: `tools.fillEyedropper`, the tool step of the paint bucket and the eyedropper.
export type ToolState = { tool: string; pickFrom: string | null }
export type ToolEvent =
  | { type: 'select'; tool: string }
  | { type: 'pickEnd'; color: string | null }
  | { type: 'down'; kind: 'touch' | 'stylus' | 'invertedStylus' | 'mouse'; button: boolean }
export type ToolStep = ToolState & { colorTarget: 'fill' | 'pen' | null; drawAs: 'eraser' | 'fill' | null }

export function toolStep(state: ToolState, ev: ToolEvent): ToolStep {
  let { tool, pickFrom } = state
  let colorTarget: ToolStep['colorTarget'] = null
  let drawAs: ToolStep['drawAs'] = null
  if (ev.type === 'select') {
    pickFrom = ev.tool === 'pick' ? (tool === 'pick' ? pickFrom : tool) : null
    tool = ev.tool
  } else if (ev.type === 'pickEnd') {
    const back = pickFrom ?? 'pen'
    if (ev.color) colorTarget = back === 'fill' ? 'fill' : 'pen'
    tool = back
    pickFrom = null
  } else {
    const erasing = ev.kind === 'invertedStylus' || (ev.kind === 'stylus' && ev.button)
    if (tool === 'fill') drawAs = erasing ? 'eraser' : 'fill'
    else if (tool === 'eraser') drawAs = 'eraser'
  }
  return { tool, pickFrom, colorTarget, drawAs }
}
