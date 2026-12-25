import { useEffect, useMemo, type ComponentProps, useRef, useState, useSyncExternalStore } from 'react'
import { useI18n } from '../i18n'
import { PrivacyPolicy, isPrivacyPath } from './PrivacyPolicy'
import { PenTipsTest, isPenTipsPath } from './PenTipsTest'
import { Settings } from './Settings'
import { AccountGate, type GateDeps } from './AccountGate'
import { SignIn } from './SignIn'
import { Library } from './library/Library'
import { FOLDER_ICON, FolderTree } from './library/FolderTree'
import { ALL_NOTES_HREF, folderHref, parseFolderRoute, useFolders } from './library/useFolders'
import type { FolderService } from '../library/folderService'
import { SNACKBAR_MS } from './snackbar'
import { TRASH_HREF, Trash } from './Trash'
import { MARKET_HREF, MarketScreen } from '../market/MarketScreen'
import { marketIdentity } from '../market/identity'
import { Admin, isAdminPath } from '../market/Admin'
import { useLibrarySync } from '../sync/libraryWiring'
import { type TrashService, createTrashService } from '../library/trashService'
import { createAuthedDrive } from '../drive/authedDrive'
import { createSyncDeviceStore } from '../storage/syncDevice'
import { openNoteDb } from '../storage/noteDb'
import { NoteEditor, parseNoteRoute } from './library/NoteEditor'
import { auth as defaultAuth, type Auth } from '../drive/auth'
import { defaultRootFolder, type RootFolderStore } from '../drive/rootFolderStore'
import type { UploadCoordinator } from '../sync/uploadCoordinator'
import type { NoteReceiver } from '../sync/noteReceiver'
import { defaultReceiver, useReceiveTriggers } from '../sync/receiveWiring'
import { defaultImageHost } from '../sync/imageWiring'
import { defaultFolderService, defaultOtherTime, defaultUploadCoordinator, defaultVersions, useUploadTriggers } from '../sync/uploadWiring'
import { requestResolve } from './library/resolveRequest'
import { ReviveSnackbar } from './sync/ReviveSnackbar'
import { ExportNotice } from './exportNotice'
import { SyncUiProvider } from './sync/syncUi'

export const SIDEBAR_EXPANDED_MIN_WIDTH = 840
export const isSidebarExpanded = (width: number) => width >= SIDEBAR_EXPANDED_MIN_WIDTH

function useSidebarExpanded(): boolean {
  return useSyncExternalStore(
    (fn) => {
      window.addEventListener('resize', fn)
      return () => window.removeEventListener('resize', fn)
    },
    () => isSidebarExpanded(window.innerWidth),
    () => true,
  )
}

function useHash(): string {
  return useSyncExternalStore(
    (fn) => {
      window.addEventListener('hashchange', fn)
      return () => window.removeEventListener('hashchange', fn)
    },
    () => window.location.hash,
    () => '',
  )
}

// No router library: the path alone picks the static policy page or the shell.
export type SyncUiProps = Pick<ComponentProps<typeof SyncUiProvider>, 'status' | 'net' | 'exportLog' | 'versions'>

export function App({ auth = defaultAuth, root, uploads, receiver, gate, unsentIds, syncUi, folders, trash }: { auth?: Auth; root?: RootFolderStore; uploads?: UploadCoordinator; receiver?: NoteReceiver; gate?: GateDeps; unsentIds?: () => Promise<string[] | null>; syncUi?: SyncUiProps; folders?: FolderService; trash?: TrashService }) {
  const { token, notice, busy, expired, restoring } = useSyncExternalStore(auth.subscribe, auth.getState, auth.getState)
  // Story 11.8: a reload signs in again silently; test stand-ins of Auth may not have `restore`.
  // Not on /admin: it needs no Drive token, only the market's identity.
  useEffect(() => void (isAdminPath(globalThis.location?.pathname ?? '/') || auth.restore?.()), [auth])
  // Signed out (not merely expired): the market's ID token goes too.
  useEffect(() => {
    if (!token && !expired) marketIdentity.forget()
  }, [token, expired])
  if (isPrivacyPath(globalThis.location?.pathname ?? '/')) return <PrivacyPolicy />
  if (isPenTipsPath(globalThis.location?.pathname ?? '/')) return <PenTipsTest />
  if (isAdminPath(globalThis.location?.pathname ?? '/')) return <Admin />
  if (restoring) return null
  // While the sign-in runs (busy) the account is not known yet: no shell, so nothing syncs before the gate decides.
  // No token but expired: the silent sign-in failed; the shell opens (local notes) with the [다시 로그인] banner.
  return (token || expired) && !busy ? (
    <AccountGate auth={auth} {...(gate && { deps: gate })}>
      <Shell auth={auth} root={root} uploads={uploads} receiver={receiver} folders={folders} trash={trash} {...(unsentIds && { unsentIds })} {...(syncUi && { syncUi })} />
    </AccountGate>
  ) : (
    <SignIn auth={auth} notice={notice} />
  )
}

function Shell({ auth, root: rootProp, uploads: uploadsProp, receiver: receiverProp, folders: foldersProp, trash: trashProp, unsentIds, syncUi }: { auth: Auth; root?: RootFolderStore; uploads?: UploadCoordinator; receiver?: NoteReceiver; folders?: FolderService; trash?: TrashService; unsentIds?: () => Promise<string[] | null>; syncUi?: SyncUiProps }) {
  const root = useMemo(() => rootProp ?? defaultRootFolder(auth), [rootProp, auth])
  // Uploads run on the real Drive only with the default root; a given root (tests) needs a given coordinator.
  const uploads = useMemo(
    () => uploadsProp ?? (rootProp ? undefined : defaultUploadCoordinator(auth, root)),
    [uploadsProp, rootProp, auth, root],
  )
  useUploadTriggers(uploads, root)
  // When the other device's version of a conflicted page was uploaded (Story 3.22); real Drive only with the default root.
  const otherTime = useMemo(() => (rootProp ? undefined : defaultOtherTime(auth)), [rootProp, auth])
  // The version history (Story 3.25): real Drive only with the default root.
  const versions = useMemo(() => (rootProp || !uploads ? undefined : defaultVersions(auth, uploads)), [rootProp, auth, uploads])
  // Same rule for receiving remote changes (Story 3.14).
  const receiver = useMemo(
    () => receiverProp ?? (rootProp ? undefined : defaultReceiver(auth, root)),
    [receiverProp, rootProp, auth, root],
  )
  useReceiveTriggers(receiver, root)
  // The images of the notes (Story 4.13): real Drive only with the default root, like uploads.
  const images = useMemo(() => (rootProp ? undefined : defaultImageHost(auth, root)), [rootProp, auth, root])
  // Received market items (Story 65.8): receiving and their upload, real Drive only with the default root.
  const receive = useLibrarySync(auth, root, !rootProp)
  // The folders (Story 7.6): real Drive only with the default root, like uploads.
  const folderService = useMemo(() => foldersProp ?? (rootProp ? undefined : defaultFolderService(auth, root)), [foldersProp, rootProp, auth, root])
  // The app trash (Story 14.3): Drive only, real Drive only with the default root.
  const trashService = useMemo(
    () => trashProp ?? (folderService && !rootProp ? createTrashService({ drive: createAuthedDrive(auth), device: createSyncDeviceStore(openNoteDb()), folders: folderService }) : undefined),
    [trashProp, folderService, rootProp, auth],
  )
  const { view, loaded, revived } = useFolders(folderService, root, receiver)
  const [reviveShown, setReviveShown] = useState(false)
  useEffect(() => {
    if (revived === 0) return
    setReviveShown(true)
    const id = setTimeout(() => setReviveShown(false), SNACKBAR_MS)
    return () => clearTimeout(id)
  }, [revived])
  const { t } = useI18n()
  const expanded = useSidebarExpanded()
  const hash = useHash()
  const noteId = parseNoteRoute(hash)
  const trashOpen = hash === TRASH_HREF && !!trashService
  const marketOpen = hash === MARKET_HREF
  // Entered from the sidebar: ← is a browser back. Opened by address: there is nothing to go back to.
  const marketPushed = useRef(false)
  const marketButton = useRef<HTMLButtonElement>(null)
  const wasMarket = useRef(false)
  useEffect(() => {
    if (wasMarket.current && !marketOpen) {
      marketButton.current?.focus()
      marketPushed.current = false
    }
    wasMarket.current = marketOpen
  }, [marketOpen])
  const closeMarket = () => (marketPushed.current ? window.history.back() : window.location.replace(folderHref(null)))
  const routeFolder = parseFolderRoute(hash)
  // Story 18.5: the address without a folder shows the top level; `#/all` is "모든 노트". null = all notes (also without folders).
  const folderId = !folderService || hash === ALL_NOTES_HREF ? null : routeFolder !== null && view.has(routeFolder) ? routeFolder : 'root'
  // The folder in the address is gone (or never was): back to all notes, address included.
  useEffect(() => {
    if (routeFolder !== null && loaded && !view.has(routeFolder)) window.location.replace(folderHref(null))
  }, [routeFolder, loaded, view])
  const [drawer, setDrawer] = useState(false)
  const drawerButton = useRef<HTMLButtonElement>(null)
  const drawerBox = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (drawer) drawerBox.current?.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]')?.focus()
  }, [drawer])
  const selectFolder = (id: string) => {
    window.location.hash = id === 'all' ? ALL_NOTES_HREF : folderHref(id === 'root' ? null : id)
    setSettingsOpen(false)
    setDrawer(false)
  }
  const [settingsOpen, setSettingsOpen] = useState(false)
  const settingsButton = useRef<HTMLButtonElement>(null)
  const wasOpen = useRef(false)
  // Closing Settings unmounts the button that had focus; hand focus back to the
  // entry that opened it, so a keyboard user keeps their place.
  useEffect(() => {
    if (wasOpen.current && !settingsOpen) settingsButton.current?.focus()
    wasOpen.current = settingsOpen
  }, [settingsOpen])
  // Collapsed: labels stay in the accessibility tree, only the icon shows.
  const hidden = expanded ? undefined : 'sr-only'
  // Inside the tree when the sidebar is wide, else right under the folder button.
  const marketInTree = expanded && !!folderService
  const openMarket = () => {
    // From the click: the token popup is allowed only now.
    if (!marketIdentity.getToken()) void marketIdentity.signIn().catch(() => {})
    marketPushed.current = true
    window.location.hash = MARKET_HREF
    setSettingsOpen(false)
  }
  const market = (
    <button ref={marketButton} type="button" data-tour="market-entry" className={marketInTree ? 'btn side-item tree-market' : 'btn side-item'} onClick={openMarket}>
      {marketInTree && <span className="tree-toggle" aria-hidden="true" />}
      <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M3 6h10v7.5H3zM2 6l1.5-3.5h9L14 6M6.5 13.5v-4h3v4" stroke="currentColor" strokeWidth="1.5" fill="none" />
      </svg>
      <span className={hidden}>{t('sidebar.market')}</span>
    </button>
  )
  const tree = folderService && <FolderTree view={view} service={folderService} current={trashOpen ? '' : (folderId ?? 'all')} onSelect={selectFolder} {...(marketInTree && { between: market })} />

  return (
    <SyncUiProvider auth={auth} uploads={uploads} receiver={receiver} resolve={requestResolve} {...(otherTime && { otherTime })} {...(versions && { versions })} {...syncUi}>
    {marketOpen ? (
      <MarketScreen onBack={closeMarket} receive={receive} />
    ) : (
    <div className="shell">
      {/* The writing screen covers the window; the sidebar is not reachable behind it. */}
      <nav
        className={expanded ? 'sidebar' : 'sidebar collapsed'}
        aria-label={t('sidebar.label')}
        inert={noteId !== null && !settingsOpen}
      >
        <div className={hidden ? `brand ${hidden}` : 'brand'}>{t('app.name')}</div>
        <div className="library-slot">
          {expanded ? (
            tree
          ) : (
            folderService && (
              <>
                <button ref={drawerButton} type="button" className="btn side-item" aria-expanded={drawer} aria-haspopup="tree" onClick={() => setDrawer(!drawer)}>
                  <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
                    <path d={FOLDER_ICON} stroke="currentColor" strokeWidth="1.5" fill="none" />
                  </svg>
                  <span className="sr-only">{t('folder.open')}</span>
                </button>
                {drawer && (
                  <div
                    ref={drawerBox}
                    className="folder-drawer"
                    onKeyDown={(e) => {
                      if (e.key !== 'Escape') return
                      e.preventDefault()
                      setDrawer(false)
                      drawerButton.current?.focus()
                    }}
                  >
                    {tree}
                  </div>
                )}
              </>
            )
          )}
          {!marketInTree && market}
        </div>
        {trashService && (
          <button type="button" className="btn side-item" aria-current={trashOpen && !settingsOpen ? 'page' : undefined} onClick={() => ((window.location.hash = TRASH_HREF), setSettingsOpen(false))}>
            <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M3 4h10M6 4V2.5h4V4M4.5 4l.5 9.5h6l.5-9.5" stroke="currentColor" strokeWidth="1.5" fill="none" />
            </svg>
            <span className={hidden}>{t('sidebar.trash')}</span>
          </button>
        )}
        <button
          ref={settingsButton}
          type="button"
          className="btn side-item"
          aria-current={settingsOpen ? 'page' : undefined}
          onClick={() => setSettingsOpen(true)}
        >
          <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58a.49.49 0 0 0 .12-.61l-1.92-3.32a.49.49 0 0 0-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54a.48.48 0 0 0-.48-.41h-3.84a.48.48 0 0 0-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96a.48.48 0 0 0-.59.22L2.74 8.87a.48.48 0 0 0 .12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58a.49.49 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32a.48.48 0 0 0-.12-.61l-2.01-1.58zM12 15.6a3.6 3.6 0 1 1 0-7.2 3.6 3.6 0 0 1 0 7.2z" fill="currentColor" />
          </svg>
          <span className={hidden}>{t('sidebar.settings')}</span>
        </button>
      </nav>
      <main className="content">
        {settingsOpen ? (
          <Settings auth={auth} onClose={() => setSettingsOpen(false)} {...(unsentIds && { unsentIds })} />
        ) : trashOpen ? (
          <Trash service={trashService} onChanged={() => void folderService?.refresh().catch(() => {})} />
        ) : noteId ? (
          <NoteEditor key={noteId} noteId={noteId} uploads={uploads} receiver={receiver} images={images} />
        ) : (
          <Library root={root} signOut={auth.signOut} receiver={receiver} uploads={uploads} trash={trashService} folders={folderService} folderView={view} folderId={folderId} {...(images && { images })} />
        )}
      </main>
    </div>
    )}
    <ExportNotice />
    <ReviveSnackbar />
    {reviveShown && (
      <div role="status" className="snackbar revive-snackbar">
        {t('sync.revived')}
      </div>
    )}
    </SyncUiProvider>
  )
}
