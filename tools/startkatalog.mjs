// Erzeugt den Startkatalog „Mixtape 01“ aus den zwölf vorhandenen Karten.
// Nur für die Ersteinrichtung. Überschreibt einen vorhandenen Katalog nicht ohne --neu.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { emptyCatalog, addEdition, addCard, serialize, validateCatalog } from '../public/js/core/catalog.js';

const target = fileURLToPath(new URL('../public/katalog/katalog.json', import.meta.url));
if (fs.existsSync(target) && !process.argv.includes('--neu')) {
  console.error('katalog.json existiert bereits. Mit --neu überschreiben.');
  process.exit(1);
}
const rows = `MIX1-M01-0001;Avicii;Levels (Radio Edit);2011;xAgv1mAyxr8;0
MIX1-M01-0002;Sportfreunde Stiller;’54, ’74, ’90, 2006;2006;gOUpBDSeWlA;0
MIX1-M01-0003;Linkin Park;Numb;2003;5qZQEq_C3vc;0
MIX1-M01-0004;Milky Chance;Stolen Dance;2013;JnYr3wlVF08;0
MIX1-M01-0005;Peter Fox;Schwarz zu blau;2008;CwYZOdrM52M;0
MIX1-M01-0006;Taio Cruz;Dynamite;2010;Jp1WLIB9bMU;0
MIX1-M01-0007;Seeed;Augenbling;2012;5YIIqRFYX5w;0
MIX1-M01-0008;Rihanna feat. Jay-Z;Umbrella;2007;x_GqgW94eSg;0
MIX1-M01-0009;Marteria;Kids (2 Finger an den Kopf);2013;F3bF-iNHxxE;0
MIX1-M01-0010;Gorillaz feat. De La Soul;Feel Good Inc.;2005;NxxjLD2pmlk;0
MIX1-M01-0011;Eminem;Without Me;2002;tqxRidAWER8;0
MIX1-M01-0012;Twenty One Pilots;Stressed Out;2015;K1FlAphL2p8;0`.split('\n').map((l) => l.split(';'));

const evidence = {
  4: { yearStatus: 'pruefen', yearSource: 'https://en.wikipedia.org/wiki/Stolen_Dance', note: 'Single am 5. April 2013. Eine frühere Fassung stand bereits im September 2012 auf YouTube.' },
  9: { yearStatus: 'belegt', yearSource: 'https://www.qobuz.com/au-en/interpreter/marteria/384577', note: 'Single laut Qobuz am 3. Dezember 2013, Album erst 2014.' },
};
const c = emptyCatalog();
addEdition(c, { id: 'M01', name: 'Mixtape 01' });
rows.forEach(([code, artist, title, year, videoId, start], i) => {
  const n = i + 1;
  const card = addCard(c, {
    edition: 'M01', number: n, legacyVideoIds: [videoId],
    song: { id: `s-m01-${String(n).padStart(4, '0')}`, artist, title, year: Number(year), ...evidence[n] },
    sources: [{
      id: `q-m01-${String(n).padStart(4, '0')}-1`, videoId, start: Number(start), status: 'ungeprueft',
      note: 'Titel und Kanal am 25.12.2026 über YouTube oEmbed abgeglichen. Wiedergabe noch nicht geprüft.',
    }],
  });
  if (card.code !== code) throw new Error(`Code ${card.code} passt nicht zu ${code}`);
});
c.version = 1;
c.publishedAt = '2026-12-25T00:00:00.000Z';
c.note = 'Startkatalog mit zwölf Karten';
const v = validateCatalog(c);
if (!v.ok) throw new Error(v.errors.join('\n'));
fs.writeFileSync(target, serialize(c));
console.log(`Startkatalog geschrieben: ${c.cards.length} Karten`);
