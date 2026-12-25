// A small drawing of each toolbar style for the settings choice (R12). Fixed samples, not the user's pens.
import { PEN_PALETTE } from '../model/pen'
import { ToolGlyph, ToolIconShapes } from './library/ToolIconShapes'

const INK = 'currentColor'

function Pen({ tool, color }: { tool: string; color: string }) {
  return (
    <svg className="style-preview-pen" viewBox="0 0 24 36">
      <ToolIconShapes id={tool} body={color} />
    </svg>
  )
}

const Dot = ({ size, color }: { size: number; color: string }) => <span className="style-preview-dot" style={{ width: size, height: size, background: color }} />

export function ToolbarStylePreview({ style }: { style: 'slots' | 'split' }) {
  const colors = PEN_PALETTE.pen.colors
  return (
    <span className="style-preview" aria-hidden="true">
      {style === 'slots' ? (
        <>
          <Pen tool="pen" color={colors[0]!} />
          <Pen tool="pen" color={colors[2]!} />
          <Pen tool="pen" color={colors[3]!} />
          <Pen tool="highlighter" color={PEN_PALETTE.highlighter.colors[0]!} />
          <span className="style-preview-bar" />
          <svg className="icon" viewBox="0 0 24 24">
            <ToolIconShapes id="eraser" />
          </svg>
          <svg className="icon" viewBox="0 0 24 24">
            <ToolGlyph id="lasso" />
          </svg>
        </>
      ) : (
        <>
          <Pen tool="pen" color={INK} />
          <Pen tool="fountain" color={INK} />
          <Pen tool="highlighter" color={INK} />
          <span className="style-preview-bar" />
          {colors.slice(0, 3).map((c) => (
            <Dot key={c} size={16} color={c} />
          ))}
          <span className="style-preview-bar" />
          {[4, 8, 12].map((s) => (
            <Dot key={s} size={s} color={INK} />
          ))}
          <span>100%</span>
          <span>☰</span>
        </>
      )}
    </span>
  )
}
