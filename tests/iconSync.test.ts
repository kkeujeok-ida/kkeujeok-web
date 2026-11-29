// @vitest-environment jsdom
// Stories 67.6/67.7: icons and assignments go to Drive and come back; a removal is not resurrected.
import 'fake-indexeddb/auto'
import { afterEach, expect, test } from 'vitest'
import { createIconSync } from '../src/library/iconSync'
import { iconHash } from '../src/model/userIcon'
import { deleteNoteDatabase, openNoteDb } from '../src/storage/noteDb'
import { createSyncDeviceStore } from '../src/storage/syncDevice'
import { sharedUserIcons } from '../src/storage/userIconStore'
import { createFakeDrive } from './fakeDrive'

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 36"><path d="M3 0V22Z"/></svg>'

const ndb = openNoteDb()
const device = createSyncDeviceStore(ndb)
const store = sharedUserIcons()
afterEach(() => deleteNoteDatabase())

test('offline add and assignment upload later, another browser reads them, a removal trashes the file', async () => {
  await device.adoptAccount('s1', 'a@b.c')
  const drive = createFakeDrive()
  const folder = await drive.create({ name: '.icons', parents: ['root'], appProperties: { kkeujeokId: 'icons' } })
  const net = { online: false }
  const sync = createIconSync({ store, drive, device, folderId: async () => folder.id, allowed: () => true, online: () => net.online, account: () => 's1' })
  const sha256 = await iconHash(SVG)
  const alive = (kid: string) => drive.byKkeujeokId(kid).filter((i) => !i.trashed)
  const tools = { pen: { icon: sha256, changedAt: '2026-11-29T00:00:00.000Z' } }

  await store.add([{ sha256, svg: SVG }], 's1')
  await store.assign(() => tools, 's1')
  await sync.flush()
  expect(alive(`icon:${sha256}`)).toHaveLength(0)
  net.online = true
  await sync.flush()
  expect(alive(`icon:${sha256}`)).toHaveLength(1)
  expect(alive('iconassign')).toHaveLength(1)
  expect(await store.read()).toMatchObject({ pending: [], dirty: false })

  await deleteNoteDatabase()
  await device.adoptAccount('s1', 'a@b.c')
  expect(await sync.pull()).toBe(true)
  expect(await store.read()).toMatchObject({ icons: [{ sha256, svg: SVG }], tools })

  await store.remove(sha256, 's1')
  await sync.pull()
  expect(alive(`icon:${sha256}`)).toHaveLength(0)
  expect((await store.read()).icons).toEqual([])
})
