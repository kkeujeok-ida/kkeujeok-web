// The upload popup's temporary save: one draft per account, on this device only (IndexedDB), never sent.
import type { Item, Kind } from './sources'
import type { DiaryMarks } from './validation'

export interface UploadDraft {
  /** Kept so that publishing the draft cannot make a second product after an unanswered send. */
  productId: string
  kind: Kind
  choice: string
  item: Item | null
  /** The page marks of a `diary`; absent in older drafts. */
  marks?: DiaryMarks
  title: string
  description: string
  photos: { id: string; blob: Blob }[]
}

const STORE = 'drafts'

async function run<T>(mode: IDBTransactionMode, make: (store: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('kkeujeok-market', 1)
    open.onupgradeneeded = () => void open.result.createObjectStore(STORE)
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
  })
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode)
      const request = make(tx.objectStore(STORE))
      tx.oncomplete = () => resolve(request.result as T)
      tx.onerror = tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

export const readDraft = (account: string) => run<UploadDraft | undefined>('readonly', (s) => s.get(account))
export const writeDraft = (account: string, draft: UploadDraft) => run<unknown>('readwrite', (s) => s.put(draft, account))
export const deleteDraft = (account: string) => run<unknown>('readwrite', (s) => s.delete(account))
