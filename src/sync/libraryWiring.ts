// Wires the received items to the real Drive and IndexedDB for this page session: receiving and removing, and at app
// start, in the foreground and on reconnect the upload of what waits and the read of Drive.
import { useEffect, useMemo } from 'react'
import type { Auth } from '../drive/auth'
import { createAuthedDrive } from '../drive/authedDrive'
import { kkeujeokIdQuery } from '../drive/driveClient'
import { type RootFolderStore, uploadsAllowed } from '../drive/rootFolderStore'
import { createIconSync } from '../library/iconSync'
import { createLibrarySync } from '../library/librarySync'
import type { ReceiveDeps } from '../market/receive'
import { brushAssets } from '../render/brushAssets'
import { sharedLibrary } from '../storage/libraryStore'
import { openNoteDb } from '../storage/noteDb'
import { createSyncDeviceStore } from '../storage/syncDevice'
import { sharedUserIcons } from '../storage/userIconStore'
import { defaultImageHost, sharedAssetStore } from './imageWiring'
import { defaultFolderService } from './uploadWiring'

/** Undefined when not `enabled` (a test root): nothing is received or sent. */
export function useLibrarySync(auth: Auth, root: RootFolderStore, enabled: boolean): ReceiveDeps | undefined {
  const wired = useMemo(() => {
    if (!enabled) return undefined
    const device = createSyncDeviceStore(openNoteDb())
    const drive = createAuthedDrive(auth)
    const sync = createLibrarySync({
      store: sharedLibrary(),
      drive,
      device,
      assets: sharedAssetStore(),
      folderId: (kid) => defaultFolderService(auth, root).systemFolderId(kid),
      allowed: () => uploadsAllowed(root) && !auth.getState().expired,
      online: () => globalThis.navigator?.onLine !== false,
      account: () => auth.getState().account?.sub,
      onAssetConfirmed: (hash) => defaultImageHost(auth, root).markConfirmed(hash),
      wantAssets: (hashes) => defaultImageHost(auth, root).want(hashes),
    })
    const icons = createIconSync({
      store: sharedUserIcons(),
      drive,
      device,
      folderId: (kid) => defaultFolderService(auth, root).systemFolderId(kid),
      allowed: () => uploadsAllowed(root) && !auth.getState().expired,
      online: () => globalThis.navigator?.onLine !== false,
      account: () => auth.getState().account?.sub,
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
      remove: sync.remove,
      images: defaultImageHost(auth, root),
      asset: async (hash) => {
        const here = await sharedAssetStore().get(hash)
        if (here) return here.bytes
        if (!uploadsAllowed(root)) return null
        const f = (await drive.list(kkeujeokIdQuery(`asset:${hash}`), { fields: 'files(id)' })).files[0]
        const bytes = f && (await drive.downloadFile(f.id))
        return bytes && (await sharedAssetStore().putVerified(hash, 'pdf', bytes)) ? bytes : null
      },
    }
    return { sync, icons, receive }
  }, [auth, root, enabled])

  useEffect(() => {
    if (!wired) return
    const pull = () => {
      void wired.sync.pull()
      void wired.icons.pull()
    }
    const onVisibility = () => {
      if (document.visibilityState === 'visible') pull()
    }
    let ready = uploadsAllowed(root)
    pull()
    window.addEventListener('online', pull)
    document.addEventListener('visibilitychange', onVisibility)
    // The root becoming ready reads; its later changes only send what waits.
    const unsub = root.subscribe(() => {
      const now = uploadsAllowed(root)
      if (now && !ready) pull()
      else if (now) {
        void wired.sync.flush()
        void wired.icons.flush()
      }
      ready = now
    })
    // An icon added, removed or assigned goes to Drive at once.
    const offIcons = sharedUserIcons().subscribe(() => void wired.icons.flush())
    return () => {
      offIcons()
      unsub()
      window.removeEventListener('online', pull)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [wired, root])

  return wired?.receive
}
