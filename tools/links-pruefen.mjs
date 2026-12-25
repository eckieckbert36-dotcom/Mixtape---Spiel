// Prüft alle Quellen eines Katalogs über YouTubes oEmbed-Auskunft. Es wird nichts
// abgespielt und kein Schlüssel gebraucht. Erkennt gelöschte, private und für das
// Einbetten gesperrte Videos sowie Titel, die nicht zum Datensatz passen.
// Ob ein Video in deinem Land im Player läuft, zeigt nur der Kartencheck am Gerät.
//   node tools/links-pruefen.mjs [katalog.json] [ergebnis.json]
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { normalize } from '../public/js/core/catalog.js';
import { shortCode } from '../public/js/core/codes.js';

const file = process.argv[2] ?? fileURLToPath(new URL('../public/katalog/katalog.json', import.meta.url));
const c = JSON.parse(fs.readFileSync(file, 'utf8'));
const songs = new Map(c.songs.map((s) => [s.id, s])), cards = new Map(c.cards.map((k) => [k.songId, k.code]));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const words = (s) => normalize(s).split(' ').filter((w) => w.length > 2);

async function ask(id, tries = 3) {
  const url = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
      if (r.ok) { const d = await r.json(); return { state: 'da', title: d.title, channel: d.author_name }; }
      if ([401, 403].includes(r.status)) return { state: 'gesperrt' };
      if ([400, 404].includes(r.status)) return { state: 'weg' };
    } catch { /* noch einmal */ }
    await wait(1500 * (i + 1));
  }
  return { state: 'unklar' };
}
const out = [];
for (const q of c.sources) {
  const s = songs.get(q.songId), r = await ask(q.videoId);
  const text = normalize(`${r.title ?? ''} ${r.channel ?? ''}`), title = words(s.title.replace(/\(.*?\)/g, '')), artist = words(s.artist);
  const fits = r.state !== 'da' ? null : title.every((w) => text.includes(w)) && (artist.length === 0 || artist.some((w) => text.replaceAll(' ', '').includes(w)));
  out.push({ card: shortCode(cards.get(q.songId) ?? '?'), order: q.order, videoId: q.videoId, ...r, fits });
  await wait(120);
}
if (process.argv[3]) fs.writeFileSync(process.argv[3], `[\n${out.map((x) => JSON.stringify(x)).join(',\n')}\n]\n`);
const count = (fn) => out.filter(fn).length;
const lines = [`${out.length} Quellen: ${count((x) => x.state === 'da' && x.fits)} in Ordnung, ${count((x) => x.fits === false)} mit anderem Titel, ${count((x) => x.state === 'gesperrt')} gesperrt, ${count((x) => x.state === 'weg')} nicht vorhanden, ${count((x) => x.state === 'unklar')} unklar.`];
for (const [label, fn] of [['Gesperrt', (x) => x.state === 'gesperrt'], ['Nicht vorhanden', (x) => x.state === 'weg'], ['Titel prüfen', (x) => x.fits === false], ['Unklar', (x) => x.state === 'unklar']]) {
  const l = out.filter(fn).map((x) => `${x.card} Quelle ${x.order}`);
  if (l.length) lines.push(`${label}: ${l.join(', ')}`);
}
const cardsLeft = new Map();
for (const x of out) cardsLeft.set(x.card, (cardsLeft.get(x.card) ?? false) || ['da', 'unklar'].includes(x.state));
const dead = [...cardsLeft].filter(([, ok]) => !ok).map(([card]) => card);
if (dead.length) { lines.push(`Ohne spielbare Quelle: ${dead.join(', ')}`); process.exitCode = 1; }
console.log(lines.join('\n'));
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Linkprüfung\n\n${lines.join('\n\n')}\n`);
