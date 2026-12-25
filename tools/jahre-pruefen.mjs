// Vergleicht die Jahreszahlen eines Katalogs mit MusicBrainz und Wikidata.
// Beide Dienste sind frei und brauchen keinen Schlüssel. Die Ausgabe nennt nur Kartennummern,
// die Ergebnisdatei enthält die gefundenen Belege. Der Katalog wird nicht verändert.
//   node tools/jahre-pruefen.mjs [katalog.json] [ergebnis.json]
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { normalize } from '../public/js/core/catalog.js';
import { shortCode } from '../public/js/core/codes.js';

const file = process.argv[2] ?? fileURLToPath(new URL('../public/katalog/katalog.json', import.meta.url));
const c = JSON.parse(fs.readFileSync(file, 'utf8'));
const code = new Map(c.cards.map((k) => [k.songId, shortCode(k.code)]));
const AGENT = 'Mixtape-Jahrespruefung/1.0 (https://github.com/eckieckbert36-dotcom/Mixtape---Spiel)';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const next = new Map(), seen = {}, start = Date.now();
const LIMIT = 50 * 60 * 1000; // danach wird mit dem gearbeitet, was da ist
/** Hält den Mindestabstand je Dienst ein. MusicBrainz erlaubt eine Anfrage pro Sekunde. */
async function get(url, gap) {
  const host = new URL(url).host, stat = (seen[host] ??= {});
  for (let i = 0; i < 8 && Date.now() - start < LIMIT; i++) {
    const w = (next.get(host) ?? 0) - Date.now();
    if (w > 0) await wait(w);
    next.set(host, Date.now() + gap);
    let pause = Math.min(8000, 1500 * (i + 1)), what;
    try {
      const r = await fetch(url, { headers: { 'User-Agent': AGENT, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
      what = r.status;
      if (r.ok) { const d = await r.json(); if (!d.error) { stat.ok = (stat.ok ?? 0) + 1; return d; } what = d.error.code ?? 'fehler'; }
      pause = Math.min(30000, Math.max(pause, 1000 * Number(r.headers.get('retry-after') ?? 0)));
    } catch (e) { what = e.name; }
    stat[what] = (stat[what] ?? 0) + 1;
    next.set(host, Date.now() + pause);
  }
  return null;
}
const tight = (s) => normalize(s).replaceAll(' ', '');
/** Titel ohne Klammerzusatz, dazu die Fassung mit Zusatz. */
const titles = (t) => [...new Set([t, t.replace(/\(.*?\)/g, ' '), t.split(' – ')[0]].map(tight))].filter(Boolean);
const lead = (a) => a.split(/ feat\. | & (?=[A-Z])/)[0];
const year = (d) => (/^\d{4}/.test(d ?? '') ? Number(d.slice(0, 4)) : null);
const q = (s) => s.replace(/[’‘]/g, "'").replace(/["\\]/g, ' ').replace(/^…/, '');

async function musicbrainz(s) {
  const want = titles(s.title), who = tight(lead(s.artist)), hits = [];
  const same = (t, credit) => want.some((w) => titles(t).includes(w)) && (credit ?? []).some((x) => { const n = tight(x.name ?? x.artist?.name ?? ''), a = tight(x.artist?.name ?? ''); return [n, a].some((y) => y && (y.includes(who) || who.includes(y))); });
  const name = q(s.title.replace(/\(.*?\)/g, ' ').split(' – ')[0].trim()), artist = q(lead(s.artist));
  // Zuerst die Single. Nur wenn sie fehlt oder abweicht, kommen alle Aufnahmen dazu. Das spart Anfragen.
  const rg = await get(`https://musicbrainz.org/ws/2/release-group?fmt=json&limit=50&query=${encodeURIComponent(`releasegroup:"${name}" AND artist:"${artist}"`)}`, 1150);
  for (const r of rg?.['release-groups'] ?? []) if (same(r.title, r['artist-credit']) && year(r['first-release-date'])) hits.push({ y: year(r['first-release-date']), date: r['first-release-date'], single: r['primary-type'] === 'Single', url: `https://musicbrainz.org/release-group/${r.id}` });
  let rec = null;
  if (!hits.some((h) => h.single && h.y === s.year)) {
    rec = await get(`https://musicbrainz.org/ws/2/recording?fmt=json&limit=100&query=${encodeURIComponent(`recording:"${name}" AND artist:"${artist}"`)}`, 1150);
    for (const r of rec?.recordings ?? []) if (same(r.title, r['artist-credit']) && !/live|cover|karaoke/i.test(r.disambiguation ?? '') && year(r['first-release-date'])) hits.push({ y: year(r['first-release-date']), date: r['first-release-date'], url: `https://musicbrainz.org/recording/${r.id}` });
  }
  if (!rec && !rg) return { failed: true };
  hits.sort((a, b) => a.date.localeCompare(b.date));
  const single = hits.find((h) => h.single);
  return { first: hits[0] ?? null, single: single ?? null, years: [...new Set(hits.map((h) => h.y))].slice(0, 6), count: hits.length };
}
const labels = new Map();
async function wikidata(s) {
  const who = tight(lead(s.artist)), ids = new Set(), api = 'https://www.wikidata.org/w/api.php?format=json&';
  const names = [...new Set([s.title, s.title.replace(/\(.*?\)/g, ' ').trim(), s.title.split(' – ')[0]].map(q))];
  let answered = false;
  for (const n of names) for (const lang of ['en', 'de']) {
    const r = await get(`${api}action=wbsearchentities&type=item&limit=30&language=${lang}&search=${encodeURIComponent(n)}`, 250);
    if (r) answered = true;
    for (const x of r?.search ?? []) ids.add(x.id);
  }
  if (!answered) return { failed: true };
  const ents = {};
  const list = [...ids];
  for (let i = 0; i < list.length; i += 50) Object.assign(ents, (await get(`${api}action=wbgetentities&props=claims|labels&languages=en|de|mul&ids=${list.slice(i, i + 50).join('|')}`, 250))?.entities ?? {});
  const songs = Object.values(ents).filter((e) => e.claims?.P175 && e.claims?.P577);
  const need = [...new Set(songs.flatMap((e) => e.claims.P175.map((x) => x.mainsnak.datavalue?.value?.id)))].filter((x) => x && !labels.has(x));
  for (let i = 0; i < need.length; i += 50) for (const e of Object.values((await get(`${api}action=wbgetentities&props=labels|aliases&languages=en|de|mul&ids=${need.slice(i, i + 50).join('|')}`, 250))?.entities ?? {})) labels.set(e.id, [...Object.values(e.labels ?? {}), ...Object.values(e.aliases ?? {}).flat()].map((l) => tight(l.value)));
  const hits = [];
  for (const e of songs) {
    if (!e.claims.P175.some((x) => (labels.get(x.mainsnak.datavalue?.value?.id) ?? []).some((l) => l.length > 1 && (l === who || l.includes(who))))) continue;
    for (const p of e.claims.P577) { const t = p.mainsnak.datavalue?.value; if (t && t.precision >= 9) hits.push({ y: Number(t.time.slice(1, 5)), date: t.time.slice(1, 11), url: `https://www.wikidata.org/wiki/${e.id}` }); }
  }
  hits.sort((a, b) => a.date.localeCompare(b.date));
  return { first: hits[0] ?? null, years: [...new Set(hits.map((h) => h.y))], count: hits.length };
}
const out = [];
// KARTEN="S80-0001 PAR-0002" oder KARTEN=S80 prüft nur diese Karten.
const only = (process.env.KARTEN ?? '').toUpperCase().split(/[\s,]+/).filter(Boolean);
const active = new Set(c.cards.filter((k) => k.status === 'aktiv').map((k) => k.songId));
for (const s of c.songs.filter((x) => active.has(x.id) && (!only.length || only.some((k) => code.get(x.id) === k || code.get(x.id).startsWith(`${k}-`))))) {
  const [mb, wd] = await Promise.all([process.env.NUR === 'wikidata' ? {} : musicbrainz(s), wikidata(s)]);
  const a = mb.single?.y === s.year ? s.year : mb.first?.y ?? null, b = wd.first?.y ?? null;
  const verdict = a === s.year && b === s.year ? 'beide' : [a, b].some((y) => y !== null && y !== s.year) ? 'abweichung' : [a, b].includes(s.year) ? 'eine' : 'nichts';
  out.push({ card: code.get(s.id), songId: s.id, year: s.year, verdict, mb, wd });
}
if (process.argv[3]) fs.writeFileSync(process.argv[3], `[\n${JSON.stringify({ anfragen: seen, sekunden: Math.round((Date.now() - start) / 1000) })},\n${out.map((x) => JSON.stringify(x)).join(',\n')}\n]\n`);
const pick = (v) => out.filter((x) => x.verdict === v).map((x) => x.card);
const lines = [`${out.length} Jahreszahlen: ${pick('beide').length} von beiden Quellen bestätigt, ${pick('eine').length} von einer, ${pick('abweichung').length} mit Abweichung, ${pick('nichts').length} ohne Treffer.`];
for (const [t, v] of [['Nur eine Quelle', 'eine'], ['Abweichung, bitte prüfen', 'abweichung'], ['Ohne Treffer', 'nichts']]) if (pick(v).length) lines.push(`${t}: ${pick(v).join(', ')}`);
console.log(lines.join('\n'));
console.log(`Anfragen: ${JSON.stringify(seen)}, ${Math.round((Date.now() - start) / 1000)} s`);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Jahreszahlen\n\n${lines.join('\n\n')}\n`);
