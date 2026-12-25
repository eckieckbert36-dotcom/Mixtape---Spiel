// Holt den veröffentlichten Katalog und hält den zuletzt gültigen für Verbindungsabbrüche vor.
// Ein ungültiger oder unerreichbarer Katalog ersetzt nie den vorhandenen.

import { kv } from './db.js';
import { contentHash, validateCatalog } from '../core/catalog.js';

export const CATALOG_URL = 'katalog/katalog.json';
const HISTORY = 10;

export async function fetchPublished({ timeout = 7000 } = {}) {
  const res = await fetch(`${CATALOG_URL}?t=${Date.now()}`, { cache: 'no-store', signal: AbortSignal.timeout?.(timeout) })
    .catch(() => { throw Object.assign(new Error('Der Server ist nicht erreichbar.'), { kind: 'netz' }); });
  if (!res.ok) throw Object.assign(new Error(`Der Server antwortet mit Status ${res.status}.`), { kind: 'netz' });
  let catalog;
  try { catalog = await res.json(); } catch { throw Object.assign(new Error('Die Katalogdatei auf dem Server ist beschädigt.'), { kind: 'ungueltig' }); }
  const v = validateCatalog(catalog);
  if (!v.ok) throw Object.assign(new Error(v.errors[0]), { kind: v.tooNew ? 'zuNeu' : 'ungueltig' });
  return { catalog, hash: await contentHash(catalog), checkedAt: new Date().toISOString() };
}

export async function readStored() {
  const r = await kv.get('katalog');
  return r && validateCatalog(r.catalog).ok ? r : null;
}

export async function store(rec) {
  await kv.set('katalog', rec).catch(() => {});
  const list = (await kv.get('verlauf', [])).filter((x) => !(x.hash === rec.hash && x.catalog.version === rec.catalog.version));
  await kv.set('verlauf', [rec, ...list].slice(0, HISTORY)).catch(() => {});
}
export const history = () => kv.get('verlauf', []);
export const same = (a, b) => !!a && !!b && a.hash === b.hash && a.catalog.version === b.catalog.version;
export const readDraft = () => kv.get('entwurf');
