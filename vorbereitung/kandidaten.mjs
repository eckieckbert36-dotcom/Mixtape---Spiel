// Baut aus lieder.mjs einen vorläufigen Katalog mit allen Kandidaten für die Linkprüfung.
import fs from 'node:fs';
import { emptyCatalog, addEdition, addCard, serialize, validateCatalog, setSources } from '../public/js/core/catalog.js';
import { BUNDLES, M01 } from './lieder.mjs';
const c = JSON.parse(fs.readFileSync(new URL('../beispiele/Startkatalog.json', import.meta.url)));
for (const [n, ids] of Object.entries(M01)) { const k = c.cards.find((x) => x.code === `MIX1-M01-${n.padStart(4, '0')}`); setSources(c, k.songId, [...c.sources.filter((q) => q.songId === k.songId), ...ids.map((videoId) => ({ videoId }))]); }
const seen = new Set();
for (const [id, name, list] of BUNDLES) { addEdition(c, { id, name }); for (const [year, artist, title, ids] of list) { for (const v of ids) { if (seen.has(v)) throw new Error('doppelt ' + v); seen.add(v); } addCard(c, { edition: id, song: { year, artist, title }, sources: ids.map((videoId) => ({ videoId })) }); } }
const v = validateCatalog(c); if (!v.ok) throw new Error(v.errors.join('\n'));
fs.writeFileSync(new URL('kandidaten.json', import.meta.url), serialize(c));
console.log(BUNDLES.map(([i,,l]) => `${i}:${l.length}`).join(' '), 'Quellen', c.sources.length);
