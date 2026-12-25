import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  CatalogIndex, addCard, addEdition, archiveCard, clone, contentHash, diffCatalogs, emptyCatalog, findDuplicates, nextNumber, restoreCard, serialize, setSources, validateCatalog,
} from '../../public/js/core/catalog.js';
import { classifyScan } from '../../public/js/core/codes.js';

const load = () => JSON.parse(fs.readFileSync(new URL('../../beispiele/Startkatalog.json', import.meta.url), 'utf8'));
const EXPECT = `0001;Avicii;Levels (Radio Edit);2011;xAgv1mAyxr8
0002;Sportfreunde Stiller;’54, ’74, ’90, 2006;2006;gOUpBDSeWlA
0003;Linkin Park;Numb;2003;5qZQEq_C3vc
0004;Milky Chance;Stolen Dance;2013;JnYr3wlVF08
0005;Peter Fox;Schwarz zu blau;2008;CwYZOdrM52M
0006;Taio Cruz;Dynamite;2010;Jp1WLIB9bMU
0007;Seeed;Augenbling;2012;5YIIqRFYX5w
0008;Rihanna feat. Jay-Z;Umbrella;2007;x_GqgW94eSg
0009;Marteria;Kids (2 Finger an den Kopf);2013;F3bF-iNHxxE
0010;Gorillaz feat. De La Soul;Feel Good Inc.;2005;NxxjLD2pmlk
0011;Eminem;Without Me;2002;tqxRidAWER8
0012;Twenty One Pilots;Stressed Out;2015;K1FlAphL2p8`.split('\n').map((l) => l.split(';'));

const resolve = (idx, text) => {
  const s = classifyScan(text);
  if (s.kind === 'karte') return idx.card(s.code);
  const l = idx.cardsForLegacy(s.videoId);
  return l.length === 1 ? l[0] : null;
};

test('Startkatalog enthält genau die zwölf Datensätze', () => {
  const c = load(), idx = new CatalogIndex(c);
  assert.deepEqual(validateCatalog(c), { ok: true, errors: [] });
  assert.equal(c.cards.length, 12);
  for (const [n, artist, title, year, id] of EXPECT) {
    const k = idx.card(`MIX1-M01-${n}`), s = idx.song(k);
    assert.deepEqual([s.artist, s.title, s.year], [artist, title, Number(year)]);
    assert.deepEqual(k.legacyVideoIds, [id]);
    assert.equal(idx.playable(k)[0].videoId, id);
    assert.equal(idx.playable(k)[0].status, 'ungeprueft', 'nichts vorab als getestet markiert');
  }
});

test('alter Link und neuer Code führen paarweise zum selben Song, auch nach Quellentausch', () => {
  const c = load();
  for (const swap of [false, true]) {
    if (swap) c.songs.forEach((s, i) => setSources(c, s.id, [{ videoId: `Ersatz${String(i).padStart(5, '0')}`, start: 3 }]));
    const idx = new CatalogIndex(c);
    for (const [n, , title, , id] of EXPECT) {
      const a = resolve(idx, `https://www.youtube.com/watch?v=${id}`), b = resolve(idx, `MIX1-M01-${n}`);
      assert.ok(a && a === b);
      assert.equal(idx.song(a).title, title);
      if (swap) assert.match(idx.playable(a)[0].videoId, /^Ersatz/);
    }
  }
});

test('mehrdeutige Altkennung wird nicht still entschieden', () => {
  const c = load();
  addCard(c, { edition: 'M01', song: { title: 'A', artist: 'B' }, legacyVideoIds: ['xAgv1mAyxr8'] });
  assert.equal(new CatalogIndex(c).cardsForLegacy('xAgv1mAyxr8').length, 2);
});

test('Kennungen werden nie neu vergeben', () => {
  const c = emptyCatalog();
  addEdition(c, { id: 'm02', name: 'Zwei' });
  const mk = () => addCard(c, { edition: 'M02', song: { title: 'T', artist: 'I' } }).code;
  assert.deepEqual([mk(), mk(), mk()], ['MIX1-M02-0001', 'MIX1-M02-0002', 'MIX1-M02-0003']);
  archiveCard(c, 'MIX1-M02-0003');
  assert.equal(nextNumber(c, 'M02'), 4);
  // Selbst wenn eine Karte ganz aus der Datei verschwindet, bleibt die höchste Nummer gemerkt.
  c.cards = c.cards.filter((k) => k.code !== 'MIX1-M02-0003');
  assert.equal(mk(), 'MIX1-M02-0004');
  assert.throws(() => addCard(c, { edition: 'M02', number: 1, song: {} }), /schon vergeben/);
  assert.throws(() => addEdition(c, { id: 'M02', name: 'x' }), /gibt es schon/);
  assert.throws(() => addEdition(c, { id: 'TEST', name: 'x' }));
  restoreCard(c, 'MIX1-M02-0001');
  assert.ok(validateCatalog(c).ok);
});

test('höchstens drei Quellen, defekte rücken nach hinten', () => {
  const c = load(), id = c.songs[0].id, v = (n) => `aaaaaaaaaa${n}`;
  assert.throws(() => setSources(c, id, [1, 2, 3, 4].map((n) => ({ videoId: v(n) }))), /höchstens 3/);
  assert.throws(() => setSources(c, id, [{ videoId: v(1) }, { videoId: v(1) }]), /schon eingetragen/);
  setSources(c, id, [{ videoId: v(1), status: 'defekt' }, { videoId: v(2), start: 12 }]);
  const idx = new CatalogIndex(c), k = c.cards.find((x) => x.songId === id);
  assert.deepEqual(idx.playable(k).map((q) => q.videoId), [v(2), v(1)]);
  assert.deepEqual(idx.sources(k).map((q) => q.videoId), [v(1), v(2)]);
});

test('ungültige Kataloge werden abgelehnt', () => {
  const bad = (fn) => { const c = load(); fn(c); return validateCatalog(c).ok; };
  assert.equal(validateCatalog(null).ok, false);
  assert.equal(validateCatalog({ format: 'x' }).ok, false);
  assert.equal(validateCatalog({ ...load(), schema: 99 }).tooNew, true);
  assert.equal(bad((c) => { c.cards[1].code = c.cards[0].code; }), false);
  assert.equal(bad((c) => { c.cards[0].songId = 'weg'; }), false);
  assert.equal(bad((c) => { c.sources[0].videoId = 'https://evil'; }), false);
  assert.equal(bad((c) => { c.songs[0].year = '2011'; }), false);
  assert.equal(bad((c) => { delete c.sources; }), false);
});

test('Dubletten, Unterschiede, stabile Serialisierung', async () => {
  const c = load(), d = clone(c);
  assert.deepEqual(findDuplicates(c), []);
  addCard(d, { edition: 'M01', song: { title: 'umbrella', artist: 'RIHANNA' } });
  assert.deepEqual(findDuplicates(d)[0].codes, ['MIX1-M01-0008', 'MIX1-M01-0013']);
  d.songs.find((s) => s.title === 'Numb').year = 2004;
  const x = diffCatalogs(c, d);
  assert.deepEqual([x.added, x.changed, x.removed], [['MIX1-M01-0013'], ['MIX1-M01-0003'], []]);
  const shuffled = { ...c, cards: [...c.cards].reverse(), sources: [...c.sources].reverse() };
  assert.equal(serialize(shuffled), serialize(c));
  assert.equal(await contentHash({ ...c, version: 9 }), await contentHash(c));
  assert.notEqual(await contentHash(d), await contentHash(c));
});

test('mehrere Hundert Karten bleiben schnell', () => {
  const c = emptyCatalog();
  addEdition(c, { id: 'BIG', name: 'Groß' });
  for (let i = 0; i < 800; i++) addCard(c, { edition: 'BIG', song: { title: `T${i}`, artist: `I${i}`, year: 1990 }, sources: [{ videoId: `v${String(i).padStart(10, '0')}` }] });
  const t = performance.now();
  assert.ok(validateCatalog(c).ok);
  const idx = new CatalogIndex(c);
  for (const k of c.cards) idx.playable(k);
  findDuplicates(c);
  assert.ok(performance.now() - t < 500);
});
