// Erzeugt Druckdateien ohne Browser, z. B. für Beispiele und Tests.
// Aufruf: node tools/druck.mjs <Zielordner> [Katalogdatei]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CatalogIndex } from '../public/js/core/catalog.js';
import { buildCardsPdf, buildTestPdf, buildCoverPdf, printableCards } from '../public/js/core/print.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const font = (n) => { const b = fs.readFileSync(path.join(root, 'public/fonts', `FiraSans-${n}.ttf`)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); };
export const nodeFonts = () => ({ regular: font('Regular'), semibold: font('SemiBold'), extrabold: font('ExtraBold') });

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = path.resolve(process.argv[2] ?? path.join(root, 'beispiele'));
  fs.mkdirSync(out, { recursive: true });
  const c = JSON.parse(fs.readFileSync(process.argv[3] ?? path.join(root, 'public/katalog/katalog.json'), 'utf8'));
  const idx = new CatalogIndex(c);
  for (const e of c.editions) {
    const cards = printableCards(idx, idx.activeCards(e.id).map((k) => k.code));
    if (!cards.length) continue;
    const r = await buildCardsPdf(cards, nodeFonts(), { title: `Mixtape ${e.name}` });
    fs.writeFileSync(path.join(out, `Mixtape-Karten-${e.id}.pdf`), r.bytes);
    r.warnings.forEach((w) => console.warn(w));
    console.log(`${e.id}: ${cards.length} Karten auf ${r.sheets} Bogen`);
  }
  fs.writeFileSync(path.join(out, 'Mixtape-Testbogen.pdf'), (await buildTestPdf(nodeFonts())).bytes);
}
