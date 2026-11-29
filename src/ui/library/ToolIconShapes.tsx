import type { ToolIcon } from '../../model/toolIcon'
import { toolIcon } from '../../model/toolIcons'
import { ICON } from './puckIcons'
import { useAssignedIcon } from './userIcons'

/** The glyph of a tool id (spec/tool-visibility.md), the same drawing as its toolbar button: 24 x 24, a pen kind 24 x 36. */
export function ToolGlyph({ id }: { id: string }) {
  if (id === 'lasso' || id === 'text' || id === 'fill' || id === 'pick') return <path d={ICON[id]} fill="currentColor" />
  if (id === 'laser')
    return (
      <>
        <circle cx="12" cy="12" r="3.5" fill="currentColor" />
        <path d="M12 2v5M12 17v5M2 12h5M17 12h5M5 5l3 3M16 16l3 3M19 5l-3 3M8 16l-3 3" stroke="currentColor" strokeWidth="1.8" fill="none" />
      </>
    )
  if (id === 'sticky') return <path d="M4 4h16v10l-6 6H4V4zM14 20v-6h6" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" fill="none" />
  if (id === 'image') return <path d="M19 5v14H5V5h14m0-2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-4.86 8.86l-3 3.87L9 13.14 6 17h12l-3.86-5.14z" fill="currentColor" />
  return <ToolIconShapes id={id === 'shape' ? 'shapes' : id} />
}

/** One icon by itself, in its own frame. */
export function IconPreview({ icon }: { icon: ToolIcon }) {
  return (
    <svg viewBox={icon.viewBox.join(' ')} width="24" height={icon.viewBox[3]} aria-hidden="true">
      <ToolIconShapes id="pen" icon={icon} grain />
    </svg>
  )
}

/**
 * The shapes of a tool icon file (spec/tool-icon-svg.md "Drawing"), to place inside the caller's
 * `<svg viewBox>`. Built from the parsed numbers only; the file text is never inserted.
 * `body`: the slot color of the region it covers (fill only; without it nothing is drawn); `bandStep`: the width band (none
 * without it); `grain`: the texture dots; `face`: the toolbar face color for `face` shapes.
 */
export function ToolIconShapes({ id, body, grain, face, icon: own }: { id: string; body?: string; grain?: boolean; face?: string; icon?: ToolIcon }) {
  const assigned = useAssignedIcon(id)
  // `own` (a brush's icon) wins over the assignment (spec/usericon.md "Assignments").
  const icon = own ?? assigned ?? toolIcon(id)
  return (
    <g fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round">
      {icon.shapes.map((s, i) => {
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
