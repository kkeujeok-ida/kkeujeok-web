import { useId, useRef, useState, useSyncExternalStore } from 'react'
import { useI18n } from '../../i18n'
import { type BrushPatch, brushLegacyTilt, brushResolve, curvesOffOf, patchBrush } from '../../model/brush'
import { editPoints, opacityPressureCurve, validCurve } from '../../model/curve'
import { type BrushPreset, sharedBrushPresets } from '../../storage/brushPresets'
import { getToolsOff, subscribeToolsOff } from '../../storage/toolsOff'
import { CurveEditor } from '../CurveEditor'
import { isStampTool } from '../../render/pencilTexture'
import { BLEND_NAMES, advancedParams, brushBlendName } from '../../model/brushAdvanced'
import { PEN_DEFAULTS, PEN_TOOLS, type Pen, type PenTool } from '../../model/pen'
import { stampPlan } from '../../render/advancedStamps'

import { downloadBlob } from '../download'
import type { ImageHost } from '../../render/imageHost'

/** The brush file calls of the image host (spec brush-advanced.md `brush.advanced.package`). */
export type BrushFiles = Pick<ImageHost, 'exportBrush' | 'importBrush'>

type Props = { pen: Pen; onChange: (patch: Partial<Pen>) => void; /** Stores a picked tip or texture image (spec brush-advanced.md `brush.advanced.asset`); without it no image can be added. */ onImport?: (file: Blob) => Promise<{ hash: string } | { error: string }> }

/** A one-line slider row: `label | value | slider | < >` (spec/brush.md "Basic settings rows"). DOM and Tab order: slider, down, up. */
export function SliderRow({ label, text, min, max, step, value, onChange, downLabel, upLabel }: {
  label: string
  text: string
  min: number
  max: number
  step: number
  value: number
  onChange: (v: number) => void
  downLabel: string
  upLabel: string
}) {
  const id = useId()
  const move = (d: number) => onChange(Math.min(max, Math.max(min, value + d)))
  return (
    <div className="pen-slider-row">
      <span id={id} className="pen-slider-label">{label}</span>
      <output className="pen-slider-value" aria-hidden="true">{text}</output>
      <input
        type="range"
        tabIndex={0}
        className="pen-width-slider"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-labelledby={id}
        aria-valuetext={text}
        onChange={(e) => onChange(Number(e.target.value))}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault()
            move(e.key === 'ArrowLeft' ? -step : step)
          }
        }}
      />
      <button type="button" tabIndex={0} aria-disabled={value <= min} aria-label={downLabel} className="pen-step pen-step-down" onClick={() => move(-step)}>
        ‹
      </button>
      <button type="button" tabIndex={0} aria-disabled={value >= max} aria-label={upLabel} className="pen-step" onClick={() => move(step)}>
        ›
      </button>
    </div>
  )
}

/**
 * Applies a brush patch on the latest `brush`, not the one of the last render: a touch on a switched-off graph turns it on and edits it in the
 * same gesture (two writes before React renders again).
 */
function useBrushSetter({ pen, onChange }: Props) {
  const latest = useRef(pen.brush)
  latest.current = pen.brush
  const set = (patch: BrushPatch) => {
    latest.current = patchBrush(pen.tool, latest.current, patch)
    onChange({ brush: latest.current })
  }
  return { set, latest }
}

/** Basic-settings 불투명도 row (spec/brush.md): `brush.opacity` 0.05..1 in steps of 0.05; not for the fixed highlighter (0.4) and tape. */
export function PenOpacity({ pen, onChange }: Props) {
  const { t } = useI18n()
  const { set } = useBrushSetter({ pen, onChange })
  if (pen.tool === 'highlighter' || pen.tool === 'tape') return null
  const v = brushResolve(pen.tool, pen.brush).opacity
  return (
    <SliderRow
      label={t('editor.brush.opacity')}
      text={`${Math.round(v * 100)}%`}
      min={0.05}
      max={1}
      step={0.05}
      value={v}
      onChange={(x) => set({ opacity: Math.round(x * 100) / 100 })}
      downLabel={t('editor.brush.opacityDown')}
      upLabel={t('editor.brush.opacityUp')}
    />
  )
}

// Start shapes of a curve that was never stored: pressure curves rise, tilt curves are the constant 1 (spec/brush.md "Curve switches").
const PRESS = [[0, 0], [1, 1]]
const FLAT = [[0, 1], [1, 1]]

const CURVES = [
  { name: 'pressure', field: 'pressureCurve', i18n: 'settings.pressureCurve', tilt: false },
  { name: 'sizeTilt', field: 'sizeTiltCurve', i18n: 'brush.tiltCurve', tilt: true },
  { name: 'opacityPressure', field: 'opacityPressureCurve', i18n: 'brush.opacityCurve', tilt: false },
  { name: 'opacityTilt', field: 'opacityTiltCurve', i18n: 'brush.opacityTiltCurve', tilt: true },
  { name: 'densityPressure', field: 'densityPressureCurve', i18n: 'brush.densityCurve', tilt: false },
] as const

/**
 * Advanced brush settings (spec/brush.md "Advanced settings layout"): one block per curve (switch, title, graph), always open, in one column
 * below the basic settings. The result is stored on the pen as a sparse `brush`; strokes already drawn keep theirs.
 * A switch only adds its name to `brush.curvesOff`; the points stay. Touching a switched-off graph turns it on.
 */
export function PenAdvancedPanel({ pen, onChange }: Props) {
  const { t } = useI18n()
  const { set, latest } = useBrushSetter({ pen, onChange })
  const off = curvesOffOf(pen.brush)
  const b = brushResolve(pen.tool, pen.brush)
  // The stored curves; the old tiltTarget/tiltCurve read as the two tilt curves whatever the switch says.
  const legacy = brushLegacyTilt({ ...(pen.brush ?? {}), curvesOff: [] })
  const brush = pen.brush as Record<string, unknown> | undefined
  const stored: Record<string, unknown> = {
    pressure: validCurve(brush?.pressureCurve),
    sizeTilt: legacy.sizeTiltCurve,
    opacityPressure: opacityPressureCurve(pen.brush),
    opacityTilt: legacy.opacityTiltCurve,
    densityPressure: validCurve(brush?.densityPressureCurve),
  }
  const highlighter = pen.tool === 'highlighter'
  // highlighter: the width curve only; tape: none; the density curve only for a textured tool
  const shown = pen.tool === 'tape' ? [] : CURVES.filter((c) => c.name === 'pressure' || (!highlighter && (c.name !== 'densityPressure' || b.texture === 'pencil' || isStampTool(pen.tool))))
  return (
    <div className="pen-adv-col" role="group" aria-label={t('editor.brush.advanced')}>
      {shown.map((c) => {
        const curve = stored[c.name]
        const on = curve != null && !off.includes(c.name)
        const start = c.tilt ? FLAT : PRESS
        const title = t(`editor.brush.curve.${c.name}`)
        const turnOn = () => {
          const cur = curvesOffOf(latest.current)
          if (curve != null && !cur.includes(c.name)) return
          const rest = cur.filter((s) => s !== c.name)
          set({ curvesOff: rest.length ? rest : null, ...(curve == null ? { [c.field]: start } : {}) })
        }
        return (
          <div key={c.name} className="pen-adv-block">
            <button type="button" role="switch" tabIndex={0} aria-checked={on} className="pen-popover-switch" onClick={() => (on ? set({ curvesOff: [...off, c.name] }) : turnOn())}>
              <span>{title}</span>
              <span className="switch-track" aria-hidden="true">
                <span className="switch-thumb" />
              </span>
            </button>
            <div className={on ? 'pen-adv-graph' : 'pen-adv-graph is-off'}>
              <CurveEditor value={editPoints(curve) ?? start} pad={false} size={160} i18n={c.i18n} label={title} onTouch={turnOn} onChange={(v) => set({ [c.field]: v })} />
            </div>
          </div>
        )
      })}
    </div>
  )
}

const FLIPS = ['none', 'h', 'v', 'hv'] as const
const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d

/**
 * Tip and texture images, stamp spacing, scatter, jitter and rotation, and the stabilizer (spec/brush-advanced.md). A default value is cleared
 * from `brush` (null), so a stroke keeps a key only when it differs.
 */
export function PenStampSettings({ pen, onChange, onImport }: Props) {
  const { t } = useI18n()
  const { set } = useBrushSetter({ pen, onChange })
  const file = useRef<HTMLInputElement>(null)
  const target = useRef<'tip' | 'texture'>('tip')
  const [error, setError] = useState('')
  const p = advancedParams(pen.tool, pen.brush)
  const band = pen.tool === 'highlighter' || pen.tool === 'tape' || pen.tool === 'marker'
  const stamps = stampPlan(pen.tool, pen.brush)
  const row = stamps.row
  const grainTool = !band && !isStampTool(pen.tool) || pen.tool === 'pencil'
  const raw = (pen.brush ?? {}) as Record<string, unknown>
  const tipRaw = (raw.tip && typeof raw.tip === 'object' ? raw.tip : {}) as Record<string, unknown>
  const setTip = (patch: Record<string, unknown>) => {
    const next: Record<string, unknown> = { ...tipRaw, ...patch }
    for (const k of Object.keys(patch)) if (patch[k] === null) delete next[k]
    set({ tip: next.asset ? next : null })
  }
  const pick = (what: 'tip' | 'texture') => {
    target.current = what
    file.current?.click()
  }
  const picked = async (f: File | undefined) => {
    if (!f || !onImport) return
    const r = await onImport(f)
    if ('error' in r) return setError(t(`editor.brush.import.${r.error}` as Parameters<typeof t>[0]))
    setError('')
    if (target.current === 'tip') setTip({ asset: r.hash })
    else set({ texture: `asset:${r.hash}` })
  }
  const down = t('editor.brush.adv.down'), up = t('editor.brush.adv.up')
  const num = (label: string, key: keyof BrushPatch | 'tipScale' | 'tipRotation', value: number, min: number, max: number, step: number, dflt: number, text: (v: number) => string) => (
    <SliderRow
      key={key}
      label={label}
      text={text(value)}
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(x) => {
        const v = round(x, 3) === dflt ? null : round(x, 3)
        if (key === 'tipScale') setTip({ scale: v })
        else if (key === 'tipRotation') setTip({ rotation: v })
        else set({ [key]: v })
      }}
      downLabel={`${label}: ${down}`}
      upLabel={`${label}: ${up}`}
    />
  )
  const pct = (v: number) => `${Math.round(v * 100)}%`
  const times = (v: number) => `${v.toFixed(2)}x`
  const deg = (v: number) => `${Math.round(v)}°`
  return (
    <div className="pen-adv-block pen-adv-stamps" role="group" aria-label={t('editor.brush.adv.title')}>
      {!band && onImport && (
        <>
          <input ref={file} type="file" accept="image/png,image/webp" hidden tabIndex={-1} onChange={(e) => { void picked(e.target.files?.[0]); e.target.value = '' }} />
          <div className="pen-adv-import">
            <button type="button" tabIndex={0} className="btn" onClick={() => pick('tip')}>{t('editor.brush.adv.importTip')}</button>
            {p.tip && <button type="button" tabIndex={0} className="btn" onClick={() => set({ tip: null })}>{t('editor.brush.adv.removeTip')}</button>}
            {grainTool && <button type="button" tabIndex={0} className="btn" onClick={() => pick('texture')}>{t('editor.brush.adv.importTexture')}</button>}
            {p.texture.kind === 'asset' && <button type="button" tabIndex={0} className="btn" onClick={() => set({ texture: null, textureScale: null, textureStrength: null })}>{t('editor.brush.adv.removeTexture')}</button>}
          </div>
          {error && <div role="alert" className="pen-adv-error">{error}</div>}
        </>
      )}
      {p.tip && (
        <>
          {num(t('editor.brush.adv.tipScale'), 'tipScale', p.tip.scale, 0.25, 4, 0.05, 1, times)}
          {num(t('editor.brush.adv.tipRotation'), 'tipRotation', p.tip.rotation, 0, 360, 1, 0, deg)}
          <div className="pen-adv-flip" role="radiogroup" aria-label={t('editor.brush.adv.flip')}>
            {FLIPS.map((f) => (
              <button key={f} type="button" role="radio" tabIndex={0} aria-checked={p.tip!.flip === f} className="pen-chip" onClick={() => setTip({ flip: f === 'none' ? null : f })}>
                {t(`editor.brush.adv.flip.${f}`)}
              </button>
            ))}
          </div>
        </>
      )}
      {p.texture.kind === 'asset' && (
        <>
          {num(t('editor.brush.adv.textureScale'), 'textureScale', p.texture.scale, 0.25, 4, 0.05, 1, times)}
          {num(t('editor.brush.adv.textureStrength'), 'textureStrength', p.texture.strength, 0, 1, 0.05, 1, pct)}
        </>
      )}
      {stamps.engine === 'stamps' && row && (
        <>
          {num(t('editor.brush.adv.spacing'), 'spacing', p.spacing ?? 0.25, 0.01, 2, 0.01, -1, pct)}
          {num(t('editor.brush.adv.scatter'), 'scatter', p.scatter ?? row.scatter, 0, 4, 0.05, -1, pct)}
          {num(t('editor.brush.adv.sizeJitter'), 'sizeJitter', p.sizeJitter ?? row.sizeJ, 0, 1, 0.05, -1, pct)}
          {num(t('editor.brush.adv.opacityJitter'), 'opacityJitter', p.opacityJitter ?? row.aJ, 0, 1, 0.05, -1, pct)}
          {num(t('editor.brush.adv.angleJitter'), 'angleJitter', p.angleJitter ?? (row.randomAngle ? 1 : 0), 0, 1, 0.05, -1, pct)}
          {num(t('editor.brush.adv.rotation'), 'rotation', p.rotation, 0, 360, 1, 0, deg)}
        </>
      )}
      {num(t('editor.brush.adv.stabilizer'), 'stabilizer', p.stabilizer, 0, 100, 1, 0, (v) => `${Math.round(v)}`)}
      {pen.tool !== 'highlighter' && pen.tool !== 'tape' && (
        // Story 52.2: only the current blend shows; the list opens on a press.
        <label className="pen-adv-blend">
          <span>{t('editor.brush.adv.blend')}</span>
          <select tabIndex={0} className="layer-blend" value={brushBlendName(pen.brush)} onChange={(e) => set({ blend: e.target.value === 'normal' ? null : e.target.value })}>
            {BLEND_NAMES.map((n) => (
              <option key={n} value={n}>
                {t(`editor.brush.adv.blend.${n}`)}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  )
}

/** One preset label: a press applies it; a long press, a right click or the "..." button opens rename and delete. */
function PresetChip({ p, onUse, onList, onExport }: { p: BrushPreset; onUse: () => void; onList: (l: BrushPreset[]) => void; onExport?: (p: BrushPreset) => void }) {
  const { t } = useI18n()
  const [menu, setMenu] = useState(false)
  const [name, setName] = useState(p.name)
  const timer = useRef<number>(0)
  const rename = () => {
    onList(sharedBrushPresets().rename(p.id, name))
    setMenu(false)
  }
  return (
    <div className="pen-preset">
      <button
        type="button"
        tabIndex={0}
        className="pen-chip pen-chip-preset"
        aria-label={`${t('editor.brush.presetUse')} ${p.name}`}
        onClick={onUse}
        onContextMenu={(e) => {
          e.preventDefault()
          setMenu(true)
        }}
        onPointerDown={() => (timer.current = window.setTimeout(() => setMenu(true), 500))}
        onPointerUp={() => clearTimeout(timer.current)}
        onPointerLeave={() => clearTimeout(timer.current)}
      >
        {p.name}
      </button>
      <button type="button" tabIndex={0} className="pen-chip pen-chip-more" aria-expanded={menu} aria-label={`${t('editor.brush.presetMenu')} ${p.name}`} onClick={() => setMenu(!menu)}>
        …
      </button>
      {menu && (
        <div className="pen-preset-menu">
          <input
            type="text"
            tabIndex={0}
            aria-label={t('editor.brush.presetName')}
            maxLength={30}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && rename()}
          />
          <button type="button" tabIndex={0} className="btn" disabled={!name.trim()} onClick={rename}>
            {t('editor.brush.presetRename')}
          </button>
          {onExport && (
            <button type="button" tabIndex={0} className="btn" onClick={() => onExport(p)}>
              {t('editor.brush.fileExport')}
            </button>
          )}
          <button type="button" tabIndex={0} className="btn" onClick={() => onList(sharedBrushPresets().remove(p.id))}>
            {t('editor.brush.presetDelete')}
          </button>
        </div>
      )}
    </div>
  )
}

/** The preset labels outside the popover, to its right: one per preset plus one "save" label. */
export function PenPresets({ pen, onChange, files }: Props & { files?: BrushFiles }) {
  const { t } = useI18n()
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  const [shareFile, setShareFile] = useState<File | null>(null)
  const fail = (r: { error: string; reason?: string }) =>
    setError(t(`editor.brush.file.err.${r.error}` as Parameters<typeof t>[0]) + (r.reason ? ` (${t(`editor.brush.import.${r.reason}` as Parameters<typeof t>[0])})` : ''))
  const exportOne = async (p: Pick<BrushPreset, 'name' | 'tool' | 'brush'>) => {
    const r = await files!.exportBrush({ name: p.name, tool: p.tool, brush: p.brush })
    if ('error' in r) return fail(r)
    setError('')
    downloadBlob(r.fileName, r.bytes as BlobPart, 'application/octet-stream')
    // After the save to the device, a share option when the browser can share files.
    const f = new File([r.bytes as BlobPart], r.fileName, { type: 'application/octet-stream' })
    setShareFile(typeof navigator.canShare === 'function' && navigator.canShare({ files: [f] }) ? f : null)
  }
  const importOne = async (f: File | undefined) => {
    if (!f) return
    const r = await files!.importBrush(f)
    if ('error' in r) return fail(r)
    // an imported brush is a new preset; a tool this client does not know is read as a pen
    const tool: PenTool = PEN_TOOLS.includes(r.tool as PenTool) ? (r.tool as PenTool) : 'pen'
    const next = sharedBrushPresets().save(r.name || f.name.replace(/\.kkjbrush$/i, ''), { ...pen, tool, ...PEN_DEFAULTS[tool], brush: r.brush })
    if (!next) return fail({ error: 'presetsFull' })
    setError('')
    setPresets(next)
  }
  const [presets, setPresets] = useState(() => sharedBrushPresets().read())
  const off = useSyncExternalStore(subscribeToolsOff, getToolsOff, getToolsOff)
  const [naming, setNaming] = useState(false)
  const [name, setName] = useState('')
  const save = () => {
    const next = sharedBrushPresets().save(name, pen)
    if (next) {
      setPresets(next)
      setName('')
      setNaming(false)
    }
  }
  return (
    <div className="pen-presets" role="group" aria-label={t('editor.brush.presets')}>
      {naming && (
        <input
          type="text"
          tabIndex={0}
          className="pen-preset-name"
          aria-label={t('editor.brush.presetName')}
          placeholder={t('editor.brush.presetName')}
          maxLength={30}
          // eslint-disable-next-line jsx-a11y/no-autofocus -- the label just opened it
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && save()}
        />
      )}
      <button type="button" tabIndex={0} className="pen-chip pen-chip-save" disabled={naming && !name.trim()} onClick={() => (naming ? save() : setNaming(true))}>
        <span aria-hidden="true">+ </span>
        {t('editor.brush.presetSave')}
      </button>
      {files && (
        <div className="pen-presets-row">
          <input ref={input} type="file" accept=".kkjbrush" hidden tabIndex={-1} onChange={(e) => { void importOne(e.target.files?.[0]); e.target.value = '' }} />
          <button type="button" tabIndex={0} className="pen-chip" onClick={() => void exportOne({ name: t(`editor.tool.${pen.tool}`), tool: pen.tool, brush: pen.brush })}>
            {t('editor.brush.fileExport')}
          </button>
          <button type="button" tabIndex={0} className="pen-chip" onClick={() => input.current?.click()}>
            {t('editor.brush.fileImport')}
          </button>
        </div>
      )}
      {shareFile && (
        <button type="button" tabIndex={0} className="pen-chip" onClick={() => void navigator.share({ files: [shareFile] }).catch(() => {})}>
          {t('export.share')}
        </button>
      )}
      {error && <div role="alert" className="pen-adv-error">{error}</div>}
      {/* A preset of a kind that is off would hide the slot. */}
      {presets.filter((p) => !off.includes(p.tool)).map((p) => (
        <PresetChip
          key={p.id}
          p={p}
          onList={setPresets}
          {...(files && { onExport: (x: BrushPreset) => void exportOne(x) })}
          onUse={() => onChange({ market: undefined, tool: p.tool, width: p.width, usePressure: p.usePressure, brush: p.brush ? structuredClone(p.brush) : undefined })}
        />
      ))}
    </div>
  )
}
