// Wires the received items to the real Drive and IndexedDB for this page session: receiving, and the upload of what
// waits at app start, in the foreground and on reconnect.
import { useEffect, useMemo } from 'react'
import type { Auth } from '../drive/auth'
import { createAuthedDrive } from '../drive/authedDrive'
import { type RootFolderStore, uploadsAllowed } from '../drive/rootFolderStore'
import { createLibrarySync } from '../library/librarySync'
import type { ReceiveDeps } from '../market/receive'
import { brushAssets } from '../render/brushAssets'
import { sharedLibrary } from '../storage/libraryStore'
import { openNoteDb } from '../storage/noteDb'
import { createSyncDeviceStore } from '../storage/syncDevice'
import { defaultImageHost, sharedAssetStore } from './imageWiring'
import { defaultFolderService } from './uploadWiring'

/** Undefined when not `enabled` (a test root): nothing is received or sent. */
export function useLibrarySync(auth: Auth, root: RootFolderStore, enabled: boolean): ReceiveDeps | undefined {
  const wired = useMemo(() => {
    if (!enabled) return undefined
    const device = createSyncDeviceStore(openNoteDb())
    const sync = createLibrarySync({
      store: sharedLibrary(),
      drive: createAuthedDrive(auth),
      device,
      assets: sharedAssetStore(),
      folderId: (kid) => defaultFolderService(auth, root).systemFolderId(kid),
      allowed: () => uploadsAllowed(root) && !auth.getState().expired,
      online: () => globalThis.navigator?.onLine !== false,
      account: () => auth.getState().account?.sub,
      onAssetConfirmed: (hash) => defaultImageHost(auth, root).markConfirmed(hash),
    })
    const receive: ReceiveDeps = {
      assets: sharedAssetStore(),
      library: sharedLibrary(),
      device,
      account: () => auth.getState().account,
      received: () => {
        brushAssets.refresh()
        void sync.flush()
      },
    }
    return { sync, receive }
  }, [auth, root, enabled])

  useEffect(() => {
    if (!wired) return
    const flush = () => void wired.sync.flush()
    const onVisibility = () => {
      if (document.visibilityState === 'visible') flush()
    }
    flush()
    window.addEventListener('online', flush)
    document.addEventListener('visibilitychange', onVisibility)
    const unsub = root.subscribe(() => uploadsAllowed(root) && flush())
    return () => {
      unsub()
      window.removeEventListener('online', flush)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [wired, root])

  return wired?.receive
}
