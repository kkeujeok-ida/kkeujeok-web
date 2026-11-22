import { penIcon } from '../model/penGlyph'
import { hasToolIcon, toolIcon, toolIconIds } from '../model/toolIcons'
import { ToolIconShapes } from './library/ToolIconShapes'

export const PENTIPS_PATH = '/test/pentips'
export const isPenTipsPath = (pathname: string) => pathname.replace(/\/+$/, '') === PENTIPS_PATH

const COLORS = ['#e53935', '#1e88e5', '#43a047']

/**
 * Dev page: every nib icon file in `design_tokens/tool-icons/` (a 20 x 36 file with a width
 * range), three times, in three colors. Reads the folder with the same glob as the app, so a new
 * or edited file shows up on its own (Vite hot reload).
 */
export function PenTipsTest() {
  const ids = toolIconIds().filter((id) => hasToolIcon(id) && toolIcon(id).widthMin !== null)
  return (
    <div style={{ padding: 24, color: 'var(--kk-color-ink-primary, #111)', background: 'var(--kk-color-surface, #fff)', minHeight: '100vh' }}>
      <h1 style={{ fontSize: 18, margin: '0 0 16px' }}>Pen tips ({ids.length})</h1>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 16 }}>
        {ids.map((id) => (
          <section key={id} style={{ border: '1px solid #8884', borderRadius: 8, padding: 12 }}>
            <div style={{ fontSize: 13, marginBottom: 8 }}>
              <b>{id}</b> <span style={{ opacity: 0.6 }}>{toolIcon(id).name ?? ''}</span>
            </div>
            <div style={{ display: 'flex', gap: 16 }}>
              {COLORS.map((color) => {
                const ic = penIcon(id, color, 2)
                return (
                  <svg key={color} viewBox="0 0 20 36" width={60} height={108} role="img" aria-label={`${id} ${color}`}>
                    <ToolIconShapes id={id} body={color} bandStep={ic.bandStep} grain={ic.grain} />
                  </svg>
                )
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  )
}
