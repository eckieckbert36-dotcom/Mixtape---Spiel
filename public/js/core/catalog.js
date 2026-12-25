// Katalogmodell. Getrennt gespeichert werden:
//   cards    dauerhafte Kartenkennung, zeigt auf einen Songdatensatz
//   songs    Interpret, Titel, Jahr, Beleg
//   sources  Wiedergabequellen je Song, geordnet, mit Startzeit und Prüfstatus
// Kennungen werden nie neu vergeben. Löschen heißt archivieren.

import { EDITION_ID, VIDEO_ID, TEST_EDITION, makeCode, parseCode } from './codes.js';

export const FORMAT = 'mixtape-katalog';
export const SCHEMA = 1;
export const MAX_SOURCES = 3;
export const SOURCE_STATUS = {
  ungeprueft: 'ungeprüft',
  abspielbar: 'zuletzt abspielbar',
  gemeldet: 'Problem gemeldet',
  defekt: 'bestätigt defekt',
};
export const YEAR_STATUS = { offen: 'kein Beleg', pruefen: 'zu prüfen', belegt: 'belegt' };

export const clone = (o) => JSON.parse(JSON.stringify(o));
const uid = (prefix) => `${prefix}-${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`;

export function emptyCatalog() {
  return { format: FORMAT, schema: SCHEMA, version: 0, publishedAt: null, note: '', editions: [], cards: [], songs: [], sources: [] };
}

// ------------------------------------------------------------------ Prüfung

/** Prüft Aufbau und Bezüge. Ein Katalog mit Fehlern wird nie übernommen. */
export function validateCatalog(c) {
  const errors = [];
  const add = (m) => { if (errors.length < 50) errors.push(m); };
  if (!c || typeof c !== 'object' || c.format !== FORMAT) return { ok: false, errors: ['Das ist kein Mixtape-Katalog.'] };
  if (!Number.isInteger(c.schema) || c.schema < 1) return { ok: false, errors: ['Die Formatversion fehlt.'] };
  if (c.schema > SCHEMA) return { ok: false, tooNew: true, errors: ['Der Katalog braucht eine neuere App-Version.'] };
  if (!Number.isInteger(c.version) || c.version < 0) add('Die Katalogversion ist ungültig.');
  for (const key of ['editions', 'cards', 'songs', 'sources']) if (!Array.isArray(c[key])) return { ok: false, errors: [`Der Bereich „${key}“ fehlt.`] };

  const unique = (list, key, label) => {
    const seen = new Set();
    for (const x of list) {
      if (!x || typeof x[key] !== 'string' || !x[key]) { add(`${label}: Kennung fehlt.`); continue; }
      if (seen.has(x[key])) add(`${label} ${x[key]} ist doppelt vorhanden.`);
      seen.add(x[key]);
    }
    return seen;
  };
  const editions = unique(c.editions, 'id', 'Edition');
  const songs = unique(c.songs, 'id', 'Song');
  unique(c.cards, 'code', 'Karte');
  unique(c.sources, 'id', 'Quelle');

  for (const e of c.editions) {
    if (!EDITION_ID.test(e.id ?? '') || e.id === TEST_EDITION) add(`Editionskürzel ${e.id} ist ungültig.`);
    if (!e.name || typeof e.name !== 'string') add(`Edition ${e.id}: Name fehlt.`);
  }
  for (const k of c.cards) {
    const p = parseCode(k.code);
    if (!p || p.code !== k.code) { add(`Kartencode ${k.code} ist ungültig.`); continue; }
    if (p.edition !== k.edition || !editions.has(k.edition)) add(`Karte ${k.code}: Edition passt nicht.`);
    if (!songs.has(k.songId)) add(`Karte ${k.code}: Songdatensatz fehlt.`);
    if (!['aktiv', 'archiviert'].includes(k.status)) add(`Karte ${k.code}: Status ist ungültig.`);
    if (!Array.isArray(k.legacyVideoIds) || k.legacyVideoIds.some((v) => !VIDEO_ID.test(v))) add(`Karte ${k.code}: Altkennung ist ungültig.`);
  }
  for (const s of c.songs) {
    if (typeof s.artist !== 'string' || typeof s.title !== 'string') add(`Song ${s.id}: Interpret oder Titel fehlt.`);
    if (s.year !== null && (!Number.isInteger(s.year) || s.year < 1000 || s.year > 2200)) add(`Song ${s.id}: Jahr ist ungültig.`);
    if (!(s.yearStatus in YEAR_STATUS)) add(`Song ${s.id}: Jahresstatus ist ungültig.`);
  }
  const perSong = new Map();
  for (const q of c.sources) {
    if (!songs.has(q.songId)) add(`Quelle ${q.id}: Songdatensatz fehlt.`);
    if (q.type !== 'youtube' || !VIDEO_ID.test(q.videoId ?? '')) add(`Quelle ${q.id}: Video-ID ist ungültig.`);
    if (!Number.isFinite(q.start) || q.start < 0) add(`Quelle ${q.id}: Startzeit ist ungültig.`);
    if (!(q.status in SOURCE_STATUS)) add(`Quelle ${q.id}: Status ist ungültig.`);
    perSong.set(q.songId, (perSong.get(q.songId) ?? 0) + 1);
  }
  for (const [id, n] of perSong) if (n > MAX_SOURCES) add(`Song ${id}: mehr als ${MAX_SOURCES} Quellen.`);
  return { ok: errors.length === 0, errors };
}

// ------------------------------------------------------------------ Nachschlagen

export class CatalogIndex {
  constructor(catalog) {
    this.catalog = catalog;
    this.byCode = new Map(catalog.cards.map((k) => [k.code, k]));
    this.songs = new Map(catalog.songs.map((s) => [s.id, s]));
    this.editions = new Map(catalog.editions.map((e) => [e.id, e]));
    this.bySong = new Map();
    for (const q of catalog.sources) {
      if (!this.bySong.has(q.songId)) this.bySong.set(q.songId, []);
      this.bySong.get(q.songId).push(q);
    }
    for (const l of this.bySong.values()) l.sort((a, b) => a.order - b.order);
    this.legacy = new Map();
    for (const k of catalog.cards) for (const v of k.legacyVideoIds) {
      if (!this.legacy.has(v)) this.legacy.set(v, []);
      this.legacy.get(v).push(k);
    }
  }
  card(code) { return this.byCode.get(code) ?? null; }
  song(card) { return this.songs.get(card.songId) ?? null; }
  sources(card) { return this.bySong.get(card.songId) ?? []; }

  /** Quellen für die Wiedergabe: bestätigt defekte rücken ans Ende. */
  playable(card) {
    const all = this.sources(card);
    return [...all.filter((q) => q.status !== 'defekt'), ...all.filter((q) => q.status === 'defekt')];
  }
  /** Karten zu einer alten Video-ID. Mehrere Treffer werden nie still entschieden. */
  cardsForLegacy(videoId) { return (this.legacy.get(videoId) ?? []).filter((k) => k.status === 'aktiv'); }

  activeCards(edition) {
    return this.catalog.cards.filter((k) => k.status === 'aktiv' && (!edition || k.edition === edition))
      .sort((a, b) => a.code.localeCompare(b.code));
  }
}

// ------------------------------------------------------------------ Änderungen (arbeiten auf einer Kopie)

export function addEdition(c, { id, name }) {
  const key = String(id ?? '').trim().toUpperCase();
  if (!EDITION_ID.test(key) || key === TEST_EDITION) throw new Error('Das Kürzel braucht 2 bis 6 Zeichen, beginnt mit einem Buchstaben und enthält nur A bis Z und 0 bis 9.');
  if (c.editions.some((e) => e.id === key)) throw new Error(`Das Kürzel ${key} gibt es schon.`);
  if (!String(name ?? '').trim()) throw new Error('Bitte gib der Edition einen Namen.');
  const e = { id: key, name: String(name).trim(), lastNumber: 0 };
  c.editions.push(e);
  return e;
}

/** Nächste freie Nummer. Berücksichtigt auch archivierte und früher vergebene Nummern. */
export function nextNumber(c, editionId) {
  const e = c.editions.find((x) => x.id === editionId);
  const used = c.cards.filter((k) => k.edition === editionId).map((k) => parseCode(k.code).number);
  return Math.max(0, e?.lastNumber ?? 0, ...used) + 1;
}

export function addCard(c, { edition, number, song, legacyVideoIds = [], sources = [] }) {
  const e = c.editions.find((x) => x.id === edition);
  if (!e) throw new Error(`Edition ${edition} gibt es nicht.`);
  const n = number ?? nextNumber(c, edition);
  const code = makeCode(edition, n);
  if (c.cards.some((k) => k.code === code)) throw new Error(`Der Code ${code} ist schon vergeben und wird nie neu benutzt.`);
  const s = {
    id: uid('s'), artist: '', title: '', year: null, genre: '', yearStatus: 'offen', yearSource: '', note: '', ...song,
  };
  c.songs.push(s);
  const card = { code, edition, songId: s.id, status: 'aktiv', archivedAt: null, legacyVideoIds: [...new Set(legacyVideoIds)] };
  c.cards.push(card);
  e.lastNumber = Math.max(e.lastNumber ?? 0, n);
  setSources(c, s.id, sources);
  return card;
}

/** Ersetzt die Quellenliste eines Songs. Altkennungen der Karten bleiben unberührt. */
export function setSources(c, songId, list) {
  if (list.length > MAX_SOURCES) throw new Error(`Je Song sind höchstens ${MAX_SOURCES} Quellen möglich.`);
  const seen = new Set();
  const next = list.map((q, i) => {
    if (!VIDEO_ID.test(q.videoId ?? '')) throw new Error(`Quelle ${i + 1}: Die Video-ID ist ungültig.`);
    if (seen.has(q.videoId)) throw new Error(`Quelle ${i + 1}: Dieses Video ist schon eingetragen.`);
    seen.add(q.videoId);
    return {
      id: q.id ?? uid('q'), songId, type: 'youtube', videoId: q.videoId, start: Math.max(0, Number(q.start) || 0), order: i + 1,
      status: q.status ?? 'ungeprueft', statusAt: q.statusAt ?? null, statusReason: q.statusReason ?? '', note: q.note ?? '',
    };
  });
  c.sources = c.sources.filter((q) => q.songId !== songId).concat(next);
  return next;
}

export function archiveCard(c, code, now = new Date().toISOString()) {
  const k = c.cards.find((x) => x.code === code);
  if (k) { k.status = 'archiviert'; k.archivedAt = now; }
}
export function restoreCard(c, code) {
  const k = c.cards.find((x) => x.code === code);
  if (k) { k.status = 'aktiv'; k.archivedAt = null; }
}

// ------------------------------------------------------------------ Dubletten und Unterschiede

export const normalize = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/\b(feat|ft|featuring)\b.*$/, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function findDuplicates(c) {
  const idx = new CatalogIndex(c), out = [];
  const group = (label, keyOf) => {
    const map = new Map();
    for (const k of idx.activeCards()) for (const key of [keyOf(k)].flat()) {
      if (!key) continue;
      if (!map.has(key)) map.set(key, new Set());
      map.get(key).add(k.code);
    }
    for (const set of map.values()) if (set.size > 1) out.push({ reason: label, codes: [...set] });
  };
  group('Gleicher Interpret und Titel', (k) => { const s = idx.song(k); const t = normalize(s.title); return t && `${normalize(s.artist)}|${t}`; });
  group('Gleiches Video als Quelle', (k) => idx.sources(k).map((q) => q.videoId));
  group('Gleiche Altkennung', (k) => k.legacyVideoIds);
  return out;
}

/** Offene Punkte einer Karte für die Verwaltung. */
export function cardIssues(idx, k) {
  const s = idx.song(k), q = idx.sources(k), out = [];
  if (!s.artist || !s.title) out.push('Interpret oder Titel fehlt');
  if (s.year === null) out.push('Jahr fehlt');
  else if (s.yearStatus === 'pruefen') out.push('Jahr prüfen');
  if (!q.length) out.push('keine Quelle');
  else if (q.every((x) => x.status === 'defekt')) out.push('alle Quellen defekt');
  else if (q.some((x) => x.status === 'gemeldet')) out.push('Problem gemeldet');
  return out;
}

export function diffCatalogs(a, b) {
  const view = (c) => {
    const i = new CatalogIndex(c);
    return new Map(c.cards.map((k) => [k.code, JSON.stringify([k.status, k.legacyVideoIds, i.song(k), i.sources(k)])]));
  };
  const A = view(a), B = view(b);
  const added = [...B.keys()].filter((k) => !A.has(k));
  const removed = [...A.keys()].filter((k) => !B.has(k));
  const changed = [...B.keys()].filter((k) => A.has(k) && A.get(k) !== B.get(k));
  const editions = JSON.stringify(a.editions) !== JSON.stringify(b.editions);
  return { added, removed, changed, editions, total: added.length + removed.length + changed.length + (editions ? 1 : 0) };
}

// ------------------------------------------------------------------ Serialisierung

/** Stabile Reihenfolge, damit gleiche Inhalte gleiche Dateien ergeben. */
export function serialize(c) {
  const by = (key) => (x, y) => String(x[key]).localeCompare(String(y[key]));
  return `${JSON.stringify({
    ...c,
    cards: [...c.cards].sort(by('code')),
    songs: [...c.songs].sort(by('id')),
    sources: [...c.sources].sort((x, y) => by('songId')(x, y) || x.order - y.order),
  }, null, 1)}\n`;
}

export async function contentHash(c) {
  const { version, publishedAt, note, ...rest } = c;
  const bytes = new TextEncoder().encode(serialize({ version: 0, publishedAt: null, note: '', ...rest }));
  const h = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(h)].slice(0, 6).map((b) => b.toString(16).padStart(2, '0')).join('');
}
