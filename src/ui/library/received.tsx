// What the tool lists and pickers offer from the received items (spec/market.md market.choices).
import { useEffect, useState } from 'react'
import { marketChoices, type LibraryRecord } from '../../model/marketRecord'
import { PEN_DEFAULTS, PEN_TOOLS, type PenTool } from '../../model/pen'
import { parseToolIcon, type ToolIcon } from '../../model/toolIcon'
import { sharedLibrary } from '../../storage/libraryStore'
import { ToolIconShapes } from './ToolIconShapes'

const NONE: LibraryRecord[] = []

/** The records of this browser, kept current. */
export function useLibraryRecords(): LibraryRecord[] {
  const [records, setRecords] = useState(NONE)
  useEffect(() => {
    let live = true
    const store = sharedLibrary()
    // An empty answer keeps the same array: no repaint for a browser that received nothing.
    const read = () => void store.read().then((l) => live && setRecords(l.records.length ? l.records : NONE))
    read()
    const unsub = store.subscribe(read)
    return () => ((live = false), unsub())
  }, [])
  return records
}

function chosen(records: readonly LibraryRecord[], kind: 'brush' | 'paper' | 'cover', local: readonly string[] = []): LibraryRecord[] {
  const byId = new Map(records.map((r) => [r.productId, r]))
  return marketChoices({ kind, local, records }).items.flatMap((i) => (i.productId === null ? [] : [byId.get(i.productId)!]))
}

export type ReceivedBrush = {
  id: string
  name: string
  /** Null unless `toolicon.validate` passes. */
  icon: ToolIcon | null
  /** What choosing it puts into a pen slot, like a preset. */
  preset: { tool: PenTool; width: number; usePressure: boolean; brush: Record<string, unknown> | undefined }
}

/** The brushes of a tool this client knows, with the default width of the tool. */
export const receivedBrushes = (records: readonly LibraryRecord[]): ReceivedBrush[] =>
  chosen(records, 'brush').flatMap((r) => {
    const tool = r.tool as PenTool
    if (!PEN_TOOLS.includes(tool)) return []
    const brush = r.brush && Object.keys(r.brush).length ? r.brush : undefined
    return [{ id: r.productId, name: r.name, icon: r.icon === undefined ? null : parseToolIcon(r.icon), preset: { tool, ...PEN_DEFAULTS[tool], brush } }]
  })

/** The received papers or covers a picker adds after the device's `local`. */
export const receivedImages = (records: readonly LibraryRecord[], kind: 'paper' | 'cover', local: readonly { hash: string }[]) =>
  chosen(records, kind, local.map((a) => a.hash)).map((r) => ({ hash: r.assets[0]!, name: r.name }))

/** The paper pages of the received diaries (spec/market.md "Paper pages in add page"): by `productId`, then page. */
export const diaryPapers = (records: readonly LibraryRecord[]) =>
  records
    .filter((r) => r.kind === 'diary')
    .sort((a, b) => (a.productId < b.productId ? -1 : 1))
    .flatMap((r) => (r.papers ?? []).map((paper) => ({ productId: r.productId, asset: r.assets[0]!, name: r.name, paper })))

export type DiaryPaperItem = ReturnType<typeof diaryPapers>[number]

/** The received brush a pen slot holds; null for a built-in kind or a removed record. */
export const slotBrush = (received: readonly ReceivedBrush[], pen: { tool: PenTool; market?: string }): ReceivedBrush | null =>
  received.find((b) => b.id === pen.market && b.preset.tool === pen.tool) ?? null

/** The brush's own icon, else its tool's. */
export function ReceivedBrushIcon({ brush, className }: { brush: ReceivedBrush; className?: string }) {
  return (
    <svg className={className} viewBox={brush.icon?.viewBox.join(' ') ?? '0 0 24 36'} width="16" height="24" aria-hidden="true">
      <ToolIconShapes id={brush.preset.tool} {...(brush.icon && { icon: brush.icon })} />
    </svg>
  )
}
