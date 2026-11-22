import { toolIcon } from '../../model/toolIcons'

/**
 * The shapes of a tool icon file (spec/tool-icon-svg.md "Drawing"), to place inside the caller's
 * `<svg viewBox>`. Built from the parsed numbers only; the file text is never inserted.
 * `body`: the slot color of the region it covers (fill only; without it nothing is drawn); `bandStep`: the width band (none
 * without it); `grain`: the texture dots; `face`: the toolbar face color for `face` shapes.
 */
export function ToolIconShapes({ id, body, bandStep, grain, face }: { id: string; body?: string; bandStep?: number; grain?: boolean; face?: string }) {
  const icon = toolIcon(id)
  return (
    <g fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round">
      {icon.shapes.map((s, i) => {
        if (s.role === 'band') {
          if (bandStep === undefined || s.type !== 'rect') return null
          return <rect key={i} x={s.x} y={s.y} width={s.width} height={bandStep * 1.5} fill="currentColor" stroke="none" />
        }
        if (s.role === 'grain') {
          return grain && s.type === 'circle' ? <circle key={i} cx={s.cx} cy={s.cy} r={s.r} fill="currentColor" stroke="none" /> : null
        }
        const fill = s.role === 'body' ? (body ?? 'none') : s.role === 'face' ? (face ?? 'none') : s.role === 'ink' ? 'currentColor' : 'none'
        const stroke = s.role === 'ink' || s.role === 'body' ? 'none' : 'currentColor'
        if (s.type === 'path') return <path key={i} d={s.d} fill={fill} stroke={stroke} />
        if (s.type === 'rect') return <rect key={i} x={s.x} y={s.y} width={s.width} height={s.height} fill={fill} stroke={stroke} />
        return <circle key={i} cx={s.cx} cy={s.cy} r={s.r} fill={fill} stroke={stroke} />
      })}
    </g>
  )
}
