// The fixed folder palette (spec `library.setFolderColor`): a folder keeps only the index, synced through Drive.
export const FOLDER_COLORS = ['#E5484D', '#F76B15', '#F5B800', '#30A46C', '#12A594', '#0090FF', '#8E4EC6', '#E93D82'] as const

// Before Epic 76 colors stayed on this browser as these hex values; the first refresh sends them to Drive.
const OLD_COLORS = ['#E57373', '#FFB74D', '#FFD54F', '#81C784', '#4DB6AC', '#64B5F6', '#9575CD', '#A1887F']
const KEY = 'kkeujeok.folderColors'

function load(): Record<string, unknown> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return v && typeof v === 'object' ? v : {}
  } catch {
    return {}
  }
}

export const localFolderColors = {
  /** Folder id to palette index. */
  read(): Record<string, number> {
    return Object.fromEntries(
      Object.entries(load())
        .map(([id, c]) => [id, OLD_COLORS.indexOf(c as string)] as const)
        .filter(([, i]) => i >= 0),
    )
  },
  drop(ids: string[]): void {
    const all = load()
    if (!ids.some((id) => id in all)) return
    for (const id of ids) delete all[id]
    try {
      localStorage.setItem(KEY, JSON.stringify(all))
    } catch {
      // private mode or full: tried again at the next refresh
    }
  },
}
