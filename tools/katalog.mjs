// Katalog auf der Kommandozeile einspielen, prüfen und zurücksetzen.
//   node tools/katalog.mjs pruefen [datei]
//   node tools/katalog.mjs einspielen <datei>     alte Fassung wandert nach katalog-archiv/
//   node tools/katalog.mjs zurueck <version>      frühere Fassung als neue Version einspielen
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { diffCatalogs, serialize, validateCatalog } from '../public/js/core/catalog.js';

const root = process.env.MIXTAPE_ROOT ?? fileURLToPath(new URL('..', import.meta.url));
const live = path.join(root, 'public/katalog/katalog.json'), archive = path.join(root, 'katalog-archiv');
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\ufeff/, ''));
const check = (c, name) => {
  const v = validateCatalog(c);
  if (!v.ok) { console.error(`${name} ist ungültig:\n${v.errors.join('\n')}`); process.exit(1); }
};
function install(next) {
  const old = fs.existsSync(live) ? read(live) : null;
  if (old) {
    const d = diffCatalogs(old, next);
    if (d.removed.length) console.warn(`Achtung, diese Karten fehlen in der neuen Fassung: ${d.removed.join(', ')}`);
    fs.mkdirSync(archive, { recursive: true });
    fs.writeFileSync(path.join(archive, `katalog-v${String(old.version).padStart(4, '0')}.json`), serialize(old));
    if (next.version <= old.version) next = { ...next, version: old.version + 1, publishedAt: new Date().toISOString() };
    console.log(`${d.added.length} neu, ${d.changed.length} geändert, ${d.removed.length} entfernt`);
  }
  fs.writeFileSync(live, serialize(next));
  console.log(`Version ${next.version} liegt in public/katalog/katalog.json. Jetzt bauen und hochladen.`);
}
const [cmd, arg] = process.argv.slice(2);
if (cmd === 'einspielen' && arg) { const c = read(arg); check(c, arg); install(c); }
else if (cmd === 'zurueck' && arg) {
  const f = path.join(archive, `katalog-v${String(Number(arg)).padStart(4, '0')}.json`);
  if (!fs.existsSync(f)) { console.error(`Version ${arg} liegt nicht im Archiv.`); process.exit(1); }
  const c = read(f); check(c, f); install({ ...c, note: `Wiederhergestellt aus Version ${c.version}` });
} else if (cmd === 'pruefen' || !cmd) { const f = arg ?? live, c = read(f); check(c, f); console.log(`In Ordnung: Version ${c.version}, ${c.cards.length} Karten, ${c.sources.length} Quellen`); }
else { console.error('Aufruf: pruefen [datei] | einspielen <datei> | zurueck <version>'); process.exit(1); }
