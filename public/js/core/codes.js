// Kartencodes und strenge Auswertung gescannter Texte.
// Grundsatz: Ein gescannter Text wird nur gelesen, nie als Adresse geöffnet.

const CODE = /^MIX1-([A-Z][A-Z0-9]{1,5})-([0-9]{4})$/;
export const EDITION_ID = /^[A-Z][A-Z0-9]{1,5}$/;
export const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
export const TEST_EDITION = 'TEST';
export const TEST_CODE = 'MIX1-TEST-0001';

export function makeCode(edition, number) {
  if (!EDITION_ID.test(edition)) throw new Error(`Ungültiges Editionskürzel: ${edition}`);
  if (!Number.isInteger(number) || number < 1 || number > 9999) throw new Error(`Ungültige Kartennummer: ${number}`);
  return `MIX1-${edition}-${String(number).padStart(4, '0')}`;
}

export function parseCode(text) {
  const m = CODE.exec(String(text ?? '').trim().toUpperCase());
  return m && Number(m[2]) > 0 ? { code: m[0], edition: m[1], number: Number(m[2]) } : null;
}

/** Kurzform für Anzeige und Druck: M01-0007 */
export const shortCode = (code) => String(code).replace(/^MIX1-/, '');

/** Handeingabe: „7“, „07“, „M01-0007“, „M01 7“ oder voller Code. */
export function parseManual(input, currentEdition) {
  const t = String(input ?? '').trim().toUpperCase().replace(/[–—_]/g, '-').replace(/\s+/g, '-');
  if (!t) return null;
  const full = parseCode(t);
  if (full) return full;
  let m = /^([A-Z][A-Z0-9]{1,5})-0*([1-9][0-9]{0,3})$/.exec(t);
  if (m) return parseCode(makeCode(m[1], Number(m[2])));
  m = /^0*([1-9][0-9]{0,3})$/.exec(t);
  if (m && currentEdition) return parseCode(makeCode(currentEdition, Number(m[1])));
  return null;
}

const YT_HOSTS = new Set(['www.youtube.com', 'youtube.com', 'music.youtube.com', 'youtu.be']);

function parseStart(value) {
  if (value === null || value === '') return 0;
  if (/^\d{1,5}s?$/.test(value)) return parseInt(value, 10);
  const m = /^(?:(\d{1,2})h)?(?:(\d{1,3})m)?(?:(\d{1,5})s)?$/.exec(value);
  return m && m[0] ? Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0) : null;
}

/**
 * Prüft einen YouTube-Link: nur HTTPS, exakter Hostname, bekannter Pfad,
 * genau eine gültige Video-ID. Alles andere ergibt null.
 */
export function parseYouTubeUrl(text) {
  let url;
  const raw = String(text ?? '').trim();
  if (/[\s\\]/.test(raw)) return null;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  if (!YT_HOSTS.has(url.hostname)) return null;
  let id = null;
  if (url.hostname === 'youtu.be') {
    const m = /^\/([^/]+)\/?$/.exec(url.pathname);
    id = m && m[1];
  } else if (url.pathname === '/watch' || url.pathname === '/watch/') {
    const all = url.searchParams.getAll('v');
    id = all.length === 1 ? all[0] : null;
  }
  if (!id || !VIDEO_ID.test(id)) return null;
  const start = parseStart(url.searchParams.get('t') ?? url.searchParams.get('start'));
  return { videoId: id, start: start === null ? 0 : start };
}

/** Eingabe in der Verwaltung: Link oder reine Video-ID. */
export function parseVideoInput(text) {
  const t = String(text ?? '').trim();
  if (VIDEO_ID.test(t)) return { videoId: t, start: 0 };
  return parseYouTubeUrl(t);
}

/** Ordnet einen gescannten Text ein. */
export function classifyScan(text) {
  const t = String(text ?? '').trim();
  const card = parseCode(t);
  if (card) return card.edition === TEST_EDITION ? { kind: 'test', ...card } : { kind: 'karte', ...card };
  const yt = parseYouTubeUrl(t);
  if (yt) return { kind: 'youtube', ...yt };
  if (/^(https?:\/\/)?([a-z0-9-]+\.)*hitstergame\.com\//i.test(t)) return { kind: 'hitster' };
  if (/^[a-z][a-z0-9+.-]*:/i.test(t) || /^www\./i.test(t)) return { kind: 'fremdeAdresse' };
  return { kind: 'unbekannt' };
}
