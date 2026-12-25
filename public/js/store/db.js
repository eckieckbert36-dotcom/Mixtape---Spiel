// Kleine Hülle um IndexedDB. Alle Daten bleiben auf dem Gerät.

const NAME = 'mixtape', VERSION = 1;
let opening = null;

function open() {
  opening ??= new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) return reject(new Error('Kein lokaler Speicher'));
    const req = indexedDB.open(NAME, VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      d.createObjectStore('kv', { keyPath: 'key' });
      d.createObjectStore('audio', { keyPath: 'code' });
      d.createObjectStore('reports', { keyPath: 'id' });
    };
    req.onsuccess = () => { req.result.onversionchange = () => { req.result.close(); opening = null; }; resolve(req.result); };
    req.onerror = () => { opening = null; reject(req.error); };
  });
  return opening;
}
async function run(store, mode, fn) {
  const d = await open();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('Speichern abgebrochen'));
  });
}
export const db = {
  get: (s, k) => run(s, 'readonly', (o) => o.get(k)),
  all: (s) => run(s, 'readonly', (o) => o.getAll()),
  put: (s, v) => run(s, 'readwrite', (o) => o.put(v)),
  delete: (s, k) => run(s, 'readwrite', (o) => o.delete(k)),
  clear: (s) => run(s, 'readwrite', (o) => o.clear()),
};
export const kv = {
  get: async (key, fallback = null) => (await db.get('kv', key).catch(() => null))?.value ?? fallback,
  set: (key, value) => db.put('kv', { key, value }),
  del: (key) => db.delete('kv', key),
};

const KEY = 'mixtape.einstellungen';
const DEFAULTS = { mode: null, limit: 30, youtubeOk: false, cameraOk: false, edition: null, cameraId: null, testTone: false, useDraft: false, flip: 4 };
let cache = null;
export const settings = {
  get all() {
    if (!cache) { try { cache = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { cache = { ...DEFAULTS }; } }
    return cache;
  },
  set(patch) {
    cache = { ...this.all, ...patch };
    try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch { /* gilt dann nur bis zum Schließen */ }
    return cache;
  },
};

/** Lokale Beobachtungen zu Quellen. Der zentrale Katalog wird dadurch nie verändert. */
export const reports = {
  async add({ code, source, status, reason, errorCode }) {
    if (source.type !== 'youtube' || !source.id) return;
    const id = `${code}|${source.videoId}`;
    await db.put('reports', { id, code, videoId: source.videoId, status, reason, errorCode: errorCode ?? null, at: new Date().toISOString() }).catch(() => {});
  },
  all: () => db.all('reports').catch(() => []),
  put: (r) => db.put('reports', r),
  remove: (id) => db.delete('reports', id),
  clear: () => db.clear('reports'),
};
