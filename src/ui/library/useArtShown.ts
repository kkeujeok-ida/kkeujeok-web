import { useSyncExternalStore } from 'react'
import { getToolsOff, subscribeToolsOff } from '../../storage/toolsOff'

/** Whether a picker offers this page background or cover: it is on, or it is the current choice. */
export function useArtShown(kind: 'paper' | 'cover') {
  const off = useSyncExternalStore(subscribeToolsOff, getToolsOff, getToolsOff)
  return (id: string, chosen = false) => chosen || !off.includes(`${kind}:${id}`)
}
