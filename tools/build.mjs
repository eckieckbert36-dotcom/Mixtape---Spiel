// Baut dist/ aus public/. Es wird nichts umgewandelt, nur kopiert. Der Service Worker
// bekommt die Dateiliste und eine Prüfsumme, damit Geräte neue Versionen erkennen.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { validateCatalog } from '../public/js/core/catalog.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const src = path.join(root, 'public'), out = path.join(root, process.argv[2] ?? 'dist');

const check = validateCatalog(JSON.parse(fs.readFileSync(path.join(src, 'katalog/katalog.json'), 'utf8')));
if (!check.ok) { console.error(`Katalog ist ungültig, Abbruch:\n${check.errors.join('\n')}`); process.exit(1); }

fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(src, out, { recursive: true });
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const all = walk(out).map((f) => path.relative(out, f).split(path.sep).join('/')).sort();
const app = all.filter((f) => !f.startsWith('katalog/') && f !== 'sw.js' && !f.startsWith('_') && !f.endsWith('.txt') && !f.startsWith('.'));
const hash = createHash('sha256');
for (const f of [...app, 'sw.js']) hash.update(f).update(fs.readFileSync(path.join(out, f)));
const build = hash.digest('hex').slice(0, 10);
const patch = (f, fn) => fs.writeFileSync(path.join(out, f), fn(fs.readFileSync(path.join(out, f), 'utf8')));
patch('js/version.js', (s) => s.replace("'dev'", `'${build}'`));
patch('sw.js', (s) => s.replace('__BUILD__', build).replace("['__FILES__']", JSON.stringify(['./', ...app])));
console.log(`dist/ gebaut: ${all.length} Dateien, Stand ${build}`);
