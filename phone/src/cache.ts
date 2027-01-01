// The phone app's copy of the library: its list, labels, starred chapters and covers, so it opens at
// once and can be browsed while the computer is away. Only a copy: the computer has the real one, and
// nothing is changed here. Each library has its own, forgotten when the library is left.

export interface Cache {
  get<T>(key: string): Promise<T | null>
  set(key: string, value: unknown): Promise<void>
  clear(): Promise<void>
}

const STORE = 'copy'

/** The copies of every library, kept in IndexedDB. Any failure (a full phone, say) only means there is no copy. */
export function indexedDbCaches(name: string): (library: string) => Cache {
  let opening: Promise<IDBDatabase> | null = null
  const open = () => opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 2)
    request.onupgradeneeded = () => {
      // Version 1 had the one library a phone could open, which is soon copied again.
      if (request.result.objectStoreNames.contains(STORE)) request.result.deleteObjectStore(STORE)
      request.result.createObjectStore(STORE)
    }
    request.onsuccess = () => {
      const database = request.result
      // iOS closes databases of apps left in the background: open it again when next needed.
      database.onclose = () => { opening = null }
      resolve(database)
    }
    request.onerror = () => { opening = null; reject(request.error ?? new Error('No database')) }
  })
  const run = async <T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest): Promise<T | null> => {
    try {
      const database = await open()
      return await new Promise<T | null>((resolve, reject) => {
        const transaction = database.transaction(STORE, mode)
        const request = action(transaction.objectStore(STORE))
        transaction.oncomplete = () => resolve((request.result as T | undefined) ?? null)
        transaction.onabort = transaction.onerror = () => reject(transaction.error ?? new Error('Not saved'))
      })
    } catch { opening = null; return null }
  }
  return library => ({
    get: key => run('readonly', store => store.get([library, key])),
    set: async (key, value) => { await run('readwrite', store => store.put(value, [library, key])) },
    // An array sorts after every text.
    clear: async () => { await run('readwrite', store => store.delete(IDBKeyRange.bound([library], [library, []]))) },
  })
}
