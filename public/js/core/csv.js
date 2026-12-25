// CSV lesen und schreiben. Unterstützt UTF-8 (mit und ohne BOM), UTF-16,
// Windows-1252 aus älteren Excel-Exporten sowie Semikolon, Komma und Tabulator.

import { VIDEO_ID, parseCode, parseVideoInput, makeCode, EDITION_ID } from './codes.js';
import { CatalogIndex, MAX_SOURCES, YEAR_STATUS, SOURCE_STATUS, addCard, addEdition, clone, nextNumber, normalize, setSources } from './catalog.js';

export function decodeText(buffer) {
  const b = new Uint8Array(buffer);
  if (b[0] === 0xff && b[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(b).replace(/^\ufeff/, ''), encoding: 'UTF-16' };
  if (b[0] === 0xfe && b[1] === 0xff) return { text: new TextDecoder('utf-16be').decode(b).replace(/^\ufeff/, ''), encoding: 'UTF-16' };
  try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(b).replace(/^\ufeff/, ''), encoding: 'UTF-8' }; }
  catch { return { text: new TextDecoder('windows-1252').decode(b), encoding: 'Windows-1252' }; }
}

export function detectDelimiter(text) {
  let quoted = false;
  const n = { ';': 0, ',': 0, '\t': 0 };
  for (const ch of text) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === '\n' || ch === '\r')) { if (n[';'] + n[','] + n['\t']) break; }
    else if (!quoted && ch in n) n[ch]++;
  }
  return Object.entries(n).sort((a, b) => b[1] - a[1])[0][1] ? Object.entries(n).sort((a, b) => b[1] - a[1])[0][0] : ';';
}

/** Liefert Zeilen mit ihrer Zeilennummer in der Datei. */
export function parseCSV(text, delimiter = detectDelimiter(text)) {
  const rows = [];
  let cell = '', cells = [], quoted = false, line = 1, start = 1, wasQuoted = false;
  const endCell = () => { cells.push(wasQuoted ? cell : cell.trim()); cell = ''; wasQuoted = false; };
  const endRow = () => { endCell(); if (cells.some((c) => c !== '')) rows.push({ line: start, cells }); cells = []; };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
      else { cell += ch; if (ch === '\n') line++; }
    } else if (ch === '"' && cell.trim() === '') { quoted = true; wasQuoted = true; cell = ''; }
    else if (ch === delimiter) endCell();
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      line++; endRow(); start = line;
    } else if (!(wasQuoted && ch === ' ')) cell += ch;
  }
  if (cell !== '' || cells.length) endRow();
  return { rows, delimiter, unclosed: quoted };
}

// Zellen, die Excel als Formel deuten würde (auch Video-IDs mit führendem Minus),
// bekommen ein Hochkomma. Beim Import wird genau dieses wieder entfernt.
const guard = (s) => (/^'*[=+\-@\t]/.test(s) ? `'${s}` : s);
const unguard = (s) => (/^'+[=+\-@\t]/.test(s) ? s.slice(1) : s);
export function toCSV(rows, delimiter = ';') {
  const q = (v) => {
    const s = guard(String(v ?? ''));
    return /["\r\n;,\t]|^\s|\s$/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  return `\ufeff${rows.map((r) => r.map(q).join(delimiter)).join('\r\n')}\r\n`;
}

export const CSV_HEADER = [
  'Kartencode', 'Interpret', 'Titel', 'Jahr', 'YouTube_ID', 'Startsekunden', 'Genre', 'Jahr_Status', 'Jahr_Beleg', 'Altkennungen',
  'Quelle2_ID', 'Quelle2_Start', 'Quelle3_ID', 'Quelle3_Start', 'Quelle1_Status', 'Quelle2_Status', 'Quelle3_Status', 'Kartenstatus', 'Notiz',
];
const ALIASES = {
  kartencode: 'code', code: 'code', karte: 'code', kartennummer: 'code',
  interpret: 'artist', kuenstler: 'artist', artist: 'artist',
  titel: 'title', title: 'title', song: 'title',
  jahr: 'year', year: 'year', erscheinungsjahr: 'year',
  youtubeid: 'q1', youtube: 'q1', youtubelink: 'q1', link: 'q1', videoid: 'q1', quelle1id: 'q1', quelle1: 'q1', url: 'q1',
  startsekunden: 's1', start: 's1', startzeit: 's1', quelle1start: 's1',
  quelle2id: 'q2', quelle2: 'q2', quelle2start: 's2', quelle3id: 'q3', quelle3: 'q3', quelle3start: 's3',
  quelle1status: 'st1', quelle2status: 'st2', quelle3status: 'st3',
  genre: 'genre', jahrstatus: 'yearStatus', jahrbeleg: 'yearSource', altkennungen: 'legacy', altkennung: 'legacy',
  kartenstatus: 'cardStatus', notiz: 'note',
};
const headerKey = (h) => ALIASES[h.toLowerCase().replaceAll('ü', 'ue').replaceAll('ö', 'oe').replaceAll('ä', 'ae').replace(/[^a-z0-9]/g, '')];
const statusKey = (map, v) => Object.keys(map).find((k) => k === v.toLowerCase() || map[k].toLowerCase() === v.toLowerCase());

export function catalogToCSV(c, edition) {
  const idx = new CatalogIndex(c);
  const cards = c.cards.filter((k) => !edition || k.edition === edition).sort((a, b) => a.code.localeCompare(b.code));
  return toCSV([CSV_HEADER, ...cards.map((k) => {
    const s = idx.song(k), q = idx.sources(k);
    return [
      k.code, s.artist, s.title, s.year ?? '', q[0]?.videoId, q[0]?.start ?? '', s.genre, YEAR_STATUS[s.yearStatus], s.yearSource,
      k.legacyVideoIds.join(' | '), q[1]?.videoId, q[1]?.start ?? '', q[2]?.videoId, q[2]?.start ?? '',
      ...[0, 1, 2].map((i) => (q[i] ? SOURCE_STATUS[q[i].status] : '')), k.status, s.note,
    ];
  })]);
}

export const csvTemplate = () => toCSV([
  CSV_HEADER.slice(0, 10),
  ['', 'Beispielband', 'Titel mit Komma, und Umlauten: Äpfel', '1999', '', '0', 'Pop', '', '', ''],
]);

/**
 * Wertet eine CSV-Datei aus, ohne etwas zu verändern.
 * Jede Zeile bekommt eine Einstufung:
 *   neu        neue Karte (Nummer vorgegeben oder automatisch)
 *   gleich     identisch zum Bestand
 *   konflikt   Karte existiert mit anderen Angaben, braucht ausdrückliche Zustimmung
 *   fehler     nicht importierbar
 * legacyFromSource: Die erste Video-ID gilt zugleich als Altkennung. Sinnvoll,
 * wenn die Karten schon mit direktem YouTube-Link gedruckt sind.
 */
export function previewImport(catalog, text, { edition, legacyFromSource = false } = {}) {
  const { rows, delimiter, unclosed } = parseCSV(text);
  const result = { delimiter, rows: [], fatal: null, unknownColumns: [], newEditions: [] };
  if (!rows.length) return { ...result, fatal: 'Die Datei enthält keine Zeilen.' };
  if (unclosed) return { ...result, fatal: 'Ein Anführungszeichen wird geöffnet, aber nicht geschlossen. Bitte prüfe die Datei.' };
  const cols = rows[0].cells.map(headerKey);
  result.unknownColumns = rows[0].cells.filter((_, i) => !cols[i] && rows[0].cells[i]);
  if (!cols.includes('title') || !cols.includes('artist')) return { ...result, fatal: 'Die Kopfzeile muss mindestens „Interpret“ und „Titel“ enthalten.' };

  const idx = new CatalogIndex(catalog);
  const seenCodes = new Map(), seenSongs = new Map();
  for (const k of idx.activeCards()) { const s = idx.song(k); seenSongs.set(`${normalize(s.artist)}|${normalize(s.title)}`, k.code); }
  const counters = new Map();
  const newEditions = new Set();
  // Fest vorgegebene Codes zuerst sammeln, damit automatische Nummern nie kollidieren.
  const codeCol = cols.indexOf('code');
  const reserved = new Map();
  for (const r of rows.slice(1)) {
    const p = parseCode(unguard(r.cells[codeCol] ?? ''));
    if (p) reserved.set(p.edition, Math.max(reserved.get(p.edition) ?? 0, p.number));
  }

  for (const r of rows.slice(1)) {
    const v = {};
    cols.forEach((key, i) => { if (key) v[key] = unguard(r.cells[i] ?? ''); });
    const errors = [], warnings = [];
    const row = { line: r.line, kind: 'neu', errors, warnings, code: '', auto: false, values: null, differences: [] };
    result.rows.push(row);

    if (r.cells.length > cols.length) errors.push('Mehr Spalten als in der Kopfzeile. Titel mit Trennzeichen brauchen Anführungszeichen.');
    if (!v.artist) errors.push('Interpret fehlt.');
    if (!v.title) errors.push('Titel fehlt.');
    let year = null;
    if (!v.year) warnings.push('Jahr fehlt.');
    else if (/^\d{4}$/.test(v.year) && +v.year >= 1000 && +v.year <= 2200) year = Number(v.year);
    else errors.push(`Jahr „${v.year}“ ist ungültig.`);

    const sources = [];
    for (const n of [1, 2, 3]) {
      const raw = v[`q${n}`];
      if (!raw) continue;
      const p = parseVideoInput(raw);
      if (!p) { errors.push(`Quelle ${n}: „${raw}“ ist kein gültiger YouTube-Link.`); continue; }
      const st = v[`s${n}`];
      if (st && !/^\d+([.,]\d+)?$/.test(st)) errors.push(`Quelle ${n}: Startzeit „${st}“ ist keine Zahl.`);
      const status = v[`st${n}`] ? statusKey(SOURCE_STATUS, v[`st${n}`]) : undefined;
      if (v[`st${n}`] && !status) warnings.push(`Quelle ${n}: Status „${v[`st${n}`]}“ ist unbekannt und wird ignoriert.`);
      if (sources.some((q) => q.videoId === p.videoId)) { errors.push(`Quelle ${n} ist doppelt eingetragen.`); continue; }
      sources.push({ videoId: p.videoId, start: st ? parseFloat(st.replace(',', '.')) : p.start, ...(status ? { status } : {}) });
    }
    if (!sources.length) warnings.push('Keine Musikquelle.');
    const legacy = (v.legacy ?? '').split(/[|,\s]+/).filter(Boolean);
    if (legacyFromSource && sources[0] && !legacy.includes(sources[0].videoId)) legacy.push(sources[0].videoId);
    for (const l of legacy) if (!VIDEO_ID.test(l)) errors.push(`Altkennung „${l}“ ist ungültig.`);
    const yearStatus = v.yearStatus ? statusKey(YEAR_STATUS, v.yearStatus) : undefined;
    if (v.yearStatus && !yearStatus) warnings.push(`Jahresstatus „${v.yearStatus}“ ist unbekannt.`);

    row.values = {
      song: { artist: v.artist ?? '', title: v.title ?? '', year, ...pick(v, 'genre', 'yearSource', 'note'), ...(yearStatus ? { yearStatus } : {}) },
      sources: cols.includes('q1') ? sources : undefined,
      legacy: cols.includes('legacy') || legacyFromSource ? legacy : undefined,
      cardStatus: ['aktiv', 'archiviert'].includes(v.cardStatus) ? v.cardStatus : undefined,
    };

    if (v.code) {
      const p = parseCode(v.code);
      if (!p) { errors.push(`Kartencode „${v.code}“ ist ungültig. Beispiel: MIX1-M01-0001.`); row.code = v.code; }
      else {
        row.code = p.code;
        if (seenCodes.has(p.code)) errors.push(`Kartencode steht schon in Zeile ${seenCodes.get(p.code)}.`);
        seenCodes.set(p.code, r.line);
        if (!idx.editions.has(p.edition)) newEditions.add(p.edition);
        const card = idx.card(p.code);
        if (card) {
          row.differences = compare(idx, card, row.values);
          row.kind = row.differences.length ? 'konflikt' : 'gleich';
          if (card.status === 'archiviert' && row.values.cardStatus !== 'archiviert') warnings.push('Diese Karte ist archiviert und bleibt es.');
        }
      }
    } else if (!edition) errors.push('Ohne Kartencode bitte zuerst eine Zieledition wählen.');
    else if (!errors.length) {
      const n = counters.get(edition) ?? Math.max(nextNumber(catalog, edition), (reserved.get(edition) ?? 0) + 1);
      counters.set(edition, n + 1);
      row.code = makeCode(edition, n);
      row.auto = true;
    }
    if (row.kind === 'neu' && v.artist && v.title) {
      const key = `${normalize(v.artist)}|${normalize(v.title)}`;
      if (seenSongs.has(key)) warnings.push(`Mögliche Dublette zu ${seenSongs.get(key)}.`);
      else seenSongs.set(key, row.code || `Zeile ${r.line}`);
    }
    if (errors.length) row.kind = 'fehler';
  }
  result.newEditions = [...newEditions].filter((e) => EDITION_ID.test(e));
  return result;
}

function pick(v, ...keys) {
  const o = {};
  for (const k of keys) if (v[k] !== undefined) o[k] = v[k];
  return o;
}

function compare(idx, card, values) {
  const s = idx.song(card), out = [];
  const label = { artist: 'Interpret', title: 'Titel', year: 'Jahr', genre: 'Genre', yearSource: 'Jahresbeleg', note: 'Notiz', yearStatus: 'Jahresstatus' };
  for (const [k, v] of Object.entries(values.song)) if ((s[k] ?? '') !== (v ?? '')) out.push({ field: label[k], old: String(s[k] ?? '–'), new: String(v ?? '–') });
  if (values.sources) {
    const sig = (l) => l.map((q) => `${q.videoId} ab ${q.start} s`).join(', ') || '–';
    if (sig(idx.sources(card)) !== sig(values.sources)) out.push({ field: 'Quellen', old: sig(idx.sources(card)), new: sig(values.sources) });
  }
  if (values.legacy && values.legacy.some((l) => !card.legacyVideoIds.includes(l))) {
    out.push({ field: 'Altkennungen', old: card.legacyVideoIds.join(', ') || '–', new: [...new Set([...card.legacyVideoIds, ...values.legacy])].join(', ') });
  }
  return out;
}

/**
 * Übernimmt eine geprüfte Vorschau. Konflikte nur für Zeilen, die in
 * `acceptLines` stehen. Altkennungen werden ergänzt, nie entfernt.
 */
export function applyImport(catalog, preview, { acceptLines = new Set() } = {}) {
  const c = clone(catalog);
  const summary = { added: 0, updated: 0, skipped: 0 };
  for (const e of preview.newEditions) if (!c.editions.some((x) => x.id === e)) addEdition(c, { id: e, name: `Edition ${e}` });
  for (const row of preview.rows) {
    if (row.kind === 'fehler' || row.kind === 'gleich') { summary.skipped++; continue; }
    const { song, sources, legacy, cardStatus } = row.values;
    const p = parseCode(row.code);
    if (row.kind === 'neu') {
      const card = addCard(c, { edition: p.edition, number: p.number, song: cleanSong(song), sources: sources ?? [], legacyVideoIds: legacy ?? [] });
      if (cardStatus === 'archiviert') { card.status = 'archiviert'; card.archivedAt = new Date().toISOString(); }
      summary.added++;
    } else if (acceptLines.has(row.line)) {
      const card = c.cards.find((k) => k.code === row.code);
      Object.assign(c.songs.find((s) => s.id === card.songId), cleanSong(song));
      if (legacy) card.legacyVideoIds = [...new Set([...card.legacyVideoIds, ...legacy])];
      if (sources) {
        const old = c.sources.filter((q) => q.songId === card.songId);
        // Prüfstand einer unveränderten Quelle bleibt erhalten
        setSources(c, card.songId, sources.slice(0, MAX_SOURCES).map((q) => ({ ...old.find((o) => o.videoId === q.videoId), ...q })));
      }
      summary.updated++;
    } else summary.skipped++;
  }
  return { catalog: c, summary };
}
const cleanSong = (s) => Object.fromEntries(Object.entries(s).filter(([, v]) => v !== undefined));
