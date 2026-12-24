// Storage for the reference host. One IndexedDB read-write transaction per change makes it atomic across tabs.
// Data stays in this browser profile. A product replaces this with its own store and access rules.

const settled = request => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result)
  request.onerror = request.onblocked = () => reject(new Error('storage unavailable'))
})

export async function browserStorage(name) {
  const request = indexedDB.open(name, 1)
  request.onupgradeneeded = () => request.result.createObjectStore('reviews')
  const database = await settled(request)
  const channel = new BroadcastChannel(name)
  return {
    update: (key, change) => new Promise((resolve, reject) => {
      const transaction = database.transaction('reviews', 'readwrite')
      const reviews = transaction.objectStore('reviews')
      let wrote = false
      reviews.get(key).onsuccess = ({target}) => {
        const next = change(target.result ?? null)
        if (next === undefined) return
        wrote = true
        if (next === null) reviews.delete(key)
        else reviews.put(next, key)
      }
      transaction.oncomplete = () => {
        if (wrote) channel.postMessage(key)
        resolve()
      }
      transaction.onerror = transaction.onabort = () => reject(new Error('storage unavailable'))
    }),
    /** Tell this tab when another tab wrote. The message carries the key only, never the record. */
    onOtherTab(listener) { channel.onmessage = event => listener(event.data) },
  }
}

/** The same contract in memory: for tests, and when the browser refuses storage. */
export function memoryStorage(stored = new Map()) {
  return {
    async update(key, change) {
      const next = change(stored.get(key) ?? null)
      if (next === null) stored.delete(key)
      else if (next !== undefined) stored.set(key, next)
    },
    onOtherTab() {},
  }
}
