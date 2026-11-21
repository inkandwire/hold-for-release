// Local persistence. Embargoes, drafts and the outbound log live in this browser's IndexedDB and are never synced.
// Falls back to memory where IndexedDB is missing (the unit tests, private windows that block it).
const DB = 'hold-for-release';
const STORES = { embargoes: 'id', drafts: 'id', log: 'id' };

function memory() {
  const m = { embargoes: new Map(), drafts: new Map(), log: new Map() };
  return {
    kind: 'memory',
    all: async (s) => [...m[s].values()],
    get: async (s, k) => m[s].get(k),
    put: async (s, v) => { m[s].set(v[STORES[s]], structuredClone(v)); },
    del: async (s, k) => { m[s].delete(k); },
    clear: async (s) => { m[s].clear(); },
  };
}

export async function openStore() {
  if (typeof indexedDB === 'undefined') return memory();
  let db;
  try {
    db = await new Promise((res, rej) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => { for (const [s, key] of Object.entries(STORES)) r.result.createObjectStore(s, { keyPath: key }); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  } catch { return memory(); }
  const tx = (s, mode, fn) => new Promise((res, rej) => {
    const t = db.transaction(s, mode);
    const req = fn(t.objectStore(s));
    t.oncomplete = () => res(req?.result);
    t.onerror = () => rej(t.error);
  });
  return {
    kind: 'indexeddb',
    all: (s) => tx(s, 'readonly', (o) => o.getAll()),
    get: (s, k) => tx(s, 'readonly', (o) => o.get(k)),
    put: (s, v) => tx(s, 'readwrite', (o) => o.put(v)),
    del: (s, k) => tx(s, 'readwrite', (o) => o.delete(k)),
    clear: (s) => tx(s, 'readwrite', (o) => o.clear()),
  };
}
