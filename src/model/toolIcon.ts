// Tool icon SVG files (spec/tool-icon-svg.md): the checks (`toolicon.validate`) and the
// reading (`toolicon.parse`). A file is data: only the numbers and strings this module returns
// are ever drawn, the file text is never put into the page.

export type ToolIconRole = 'outline' | 'body' | 'face' | 'ink' | 'band' | 'grain'
export type ToolIconShape =
  | { role: ToolIconRole; type: 'path'; d: string }
  | { role: ToolIconRole; type: 'rect'; x: number; y: number; width: number; height: number }
  | { role: ToolIconRole; type: 'circle'; cx: number; cy: number; r: number }
export interface ToolIcon {
  viewBox: [number, number, number, number]
  name: string | null
  widthMin: number | null
  widthMax: number | null
  shapes: ToolIconShape[]
}
export type ToolIconCheck = { ok: true } | { ok: false; code: string }

const SVG_NS = 'http://www.w3.org/2000/svg'
const MAX_BYTES = 20480
const MAX_ELEMENTS = 100
const MAX_DEPTH = 6
const MAX_PATH_NUMBERS = 2000
const VIEW_BOXES = ['0 0 20 36', '0 0 28 36', '0 0 24 24']
const ROLES = ['body', 'face', 'ink', 'band', 'grain']
const ATTRS: Record<string, string[]> = {
  svg: ['xmlns', 'viewBox', 'data-kk-name', 'data-kk-width-min', 'data-kk-width-max'],
  g: ['id'],
  path: ['id', 'd'],
  rect: ['id', 'x', 'y', 'width', 'height'],
  circle: ['id', 'cx', 'cy', 'r'],
  title: [],
  desc: [],
}
const ARITY: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, Z: 0 }
const NUMBER = /^-?(\d+(\.\d*)?|\.\d+)$/
const NUMBER_AT = /-?(\d+(\.\d*)?|\.\d+)/y

class Fail extends Error {
  constructor(public code: string) {
    super(code)
  }
}

const num = (v: string): number => {
  if (!NUMBER.test(v)) throw new Fail('badNumber')
  const n = Number(v)
  if (Math.abs(n) > 1000) throw new Fail('badNumber')
  return n
}

/** Counts the numbers of a path; throws `badPath` (structure) or `badNumber` (range). */
function checkPath(d: string): number {
  let i = 0
  let count = 0
  let cmd = ''
  let args = 0
  let started = false
  const range: number[] = []
  const closeCmd = () => {
    if (!cmd) return
    const a = ARITY[cmd.toUpperCase()]!
    if (a === 0 ? args !== 0 : args === 0 || args % a !== 0) throw new Fail('badPath')
  }
  while (i < d.length) {
    const ch = d[i]!
    if (ch === ' ' || ch === ',' || ch === '\t' || ch === '\n' || ch === '\r') {
      i++
      continue
    }
    if (/[A-Za-z]/.test(ch)) {
      const up = ch.toUpperCase()
      if (!(up in ARITY)) throw new Fail('badPath')
      if (!started && up !== 'M') throw new Fail('badPath')
      closeCmd()
      started = true
      cmd = ch
      args = 0
      i++
      continue
    }
    NUMBER_AT.lastIndex = i
    const m = NUMBER_AT.exec(d)
    if (!m || !cmd) throw new Fail('badPath')
    range.push(Number(m[0]))
    args++
    count++
    i += m[0].length
  }
  if (!started) throw new Fail('badPath')
  closeCmd()
  if (range.some((n) => Math.abs(n) > 1000)) throw new Fail('badNumber')
  return count
}

const isControl = (s: string) => [...s].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f)

function parseXml(svg: string): Document {
  let doc: Document
  try {
    doc = new DOMParser().parseFromString(svg, 'image/svg+xml')
  } catch {
    throw new Fail('notXml')
  }
  if (doc.getElementsByTagName('parsererror').length > 0) throw new Fail('notXml')
  return doc
}

function widthPair(root: Element): [number, number] | null {
  const a = root.getAttribute('data-kk-width-min')
  const b = root.getAttribute('data-kk-width-max')
  if (a === null && b === null) return null
  if (a === null || b === null || !NUMBER.test(a) || !NUMBER.test(b)) throw new Fail('badMeta')
  const lo = Number(a)
  const hi = Number(b)
  if (!(lo > 0 && lo < hi && hi <= 200)) throw new Fail('badMeta')
  return [lo, hi]
}

function read(svg: string): ToolIcon {
  if (new TextEncoder().encode(svg).length > MAX_BYTES) throw new Fail('tooBig')
  if (/<!doctype|<!entity/i.test(svg)) throw new Fail('forbiddenDoctype')
  const root = parseXml(svg).documentElement
  if (!root || root.localName !== 'svg' || root.namespaceURI !== SVG_NS) throw new Fail('notSvgRoot')

  const ids = new Set<string>()
  const shapes: ToolIconShape[] = []
  let elements = 0
  let numbers = 0
  let drawn = 0
  let titleLong = false

  const walk = (el: Element, depth: number, inherited: ToolIconRole): void => {
    const name = el.localName
    const isRoot = depth === 1
    if (el.namespaceURI !== SVG_NS || !(name in ATTRS) || (name === 'svg' && !isRoot)) throw new Fail('forbiddenElement')
    const allowed = ATTRS[name]!
    for (const a of Array.from(el.attributes)) {
      if (!allowed.includes(a.name)) throw new Fail('forbiddenAttribute')
    }
    for (const a of Array.from(el.attributes)) {
      if (/url\(|javascript:|data:/i.test(a.value)) throw new Fail('forbiddenValue')
    }
    const at = (n: string) => el.getAttribute(n)
    let role = inherited
    let own: ToolIconRole | null = null
    if (name === 'rect') {
      for (const n of ['width', 'height']) if (at(n) === null) throw new Fail('badNumber')
    }
    if (name === 'circle' && at('r') === null) throw new Fail('badNumber')
    for (const n of ['x', 'y', 'width', 'height', 'cx', 'cy', 'r']) {
      const v = at(n)
      if (v === null) continue
      const x = num(v)
      if ((n === 'width' || n === 'height' || n === 'r') && !(x > 0)) throw new Fail('badNumber')
    }
    let pathCount = 0
    if (name === 'path') {
      const d = at('d')
      if (d === null) throw new Fail('badPath')
      pathCount = checkPath(d)
    }
    const id = at('id')
    if (id !== null) {
      if (!/^[A-Za-z0-9_-]{1,32}$/.test(id) || ids.has(id)) throw new Fail('badId')
      ids.add(id)
      if (ROLES.includes(id)) own = id as ToolIconRole
    }
    if (own === 'band' && name !== 'rect') throw new Fail('badRole')
    if (own === 'grain' && name !== 'g' && name !== 'circle') throw new Fail('badRole')
    if (depth > MAX_DEPTH) throw new Fail('tooDeep')
    elements++
    numbers += pathCount
    if (elements > MAX_ELEMENTS || numbers > MAX_PATH_NUMBERS) throw new Fail('tooMany')
    if (own) role = own

    if (name === 'path') shapes.push({ role, type: 'path', d: at('d')!.trim() })
    else if (name === 'rect') shapes.push({ role, type: 'rect', x: Number(at('x') ?? 0), y: Number(at('y') ?? 0), width: Number(at('width')), height: Number(at('height')) })
    else if (name === 'circle') shapes.push({ role, type: 'circle', cx: Number(at('cx') ?? 0), cy: Number(at('cy') ?? 0), r: Number(at('r')) })
    if (name === 'path' || name === 'rect' || name === 'circle') drawn++

    const isText = name === 'title' || name === 'desc'
    for (const node of Array.from(el.childNodes)) {
      if (node.nodeType === 1) {
        if (name !== 'svg' && name !== 'g') throw new Fail('forbiddenElement')
        walk(node as Element, depth + 1, role)
      } else if (node.nodeType === 3 || node.nodeType === 4) {
        const t = node.textContent ?? ''
        if (isText) {
          if (t.length > 200) titleLong = true
        } else if (t.trim() !== '') throw new Fail('forbiddenElement')
      }
    }
  }
  walk(root, 1, 'outline')

  const vb = (root.getAttribute('viewBox') ?? '').trim()
  if (!VIEW_BOXES.includes(vb)) throw new Fail('badViewBox')
  const name = root.getAttribute('data-kk-name')
  if (name !== null && (name.length > 40 || isControl(name))) throw new Fail('badMeta')
  const pair = widthPair(root)
  if (vb === '0 0 20 36' && !pair) throw new Fail('badMeta')
  if (titleLong) throw new Fail('badMeta')
  if (drawn === 0) throw new Fail('empty')
  return { viewBox: vb.split(' ').map(Number) as ToolIcon['viewBox'], name, widthMin: pair ? pair[0] : null, widthMax: pair ? pair[1] : null, shapes }
}

/** `toolicon.validate` */
export function validateToolIcon(svg: string): ToolIconCheck {
  try {
    read(svg)
    return { ok: true }
  } catch (e) {
    if (e instanceof Fail) return { ok: false, code: e.code }
    throw e
  }
}

/** `toolicon.parse`: the icon, or `null` when the file fails the checks. */
export function parseToolIcon(svg: string): ToolIcon | null {
  try {
    return read(svg)
  } catch (e) {
    if (e instanceof Fail) return null
    throw e
  }
}
