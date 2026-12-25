import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CatalogIndex, addCard, addEdition, archiveCard, emptyCatalog, serialize, setSources, validateCatalog } from '../../public/js/core/catalog.js';
import { applyImport, catalogToCSV, csvTemplate, decodeText, detectDelimiter, parseCSV, previewImport, toCSV } from '../../public/js/core/csv.js';

const load = () => JSON.parse(fs.readFileSync(new URL('../../beispiele/Startkatalog.json', import.meta.url), 'utf8'));
const bytes = (s) => new TextEncoder().encode(s).buffer;
const importAll = (c, text, opts) => { const p = previewImport(c, text, opts); assert.equal(p.fatal, null); return applyImport(c, p, { acceptLines: new Set(p.rows.map((r) => r.line)) }).catalog; };

test('Trennzeichen, Anführungszeichen, Zeilenumbrüche und Zeilennummern', () => {
  assert.equal(detectDelimiter('a;b;c\n1,2;3;4'), ';');
  assert.equal(detectDelimiter('"a;x",b,c\n'), ',');
  const { rows } = parseCSV('a;b\r\n"x;""y""";2\r\n\r\n"zwei\nZeilen";3\r\n4;5');
  assert.deepEqual(rows.map((r) => r.cells), [['a', 'b'], ['x;"y"', '2'], ['zwei\nZeilen', '3'], ['4', '5']]);
  assert.deepEqual(rows.map((r) => r.line), [1, 2, 4, 6]);
});

test('Zeichensätze', () => {
  assert.equal(decodeText(bytes('\ufeffMötley')).text, 'Mötley');
  assert.deepEqual(decodeText(new Uint8Array([0x4d, 0xf6, 0x74]).buffer), { text: 'Möt', encoding: 'Windows-1252' });
  assert.equal(decodeText(new Uint8Array([0xff, 0xfe, 0x4d, 0, 0xf6, 0]).buffer).text, 'Mö');
});

test('die Tabelle aus der Aufgabenstellung wird mit Kommas im Titel gelesen', () => {
  const text = `Kartencode;Interpret;Titel;Jahr;YouTube_ID;Startsekunden
MIX1-M01-0001;Avicii;Levels (Radio Edit);2011;xAgv1mAyxr8;0
MIX1-M01-0002;Sportfreunde Stiller;’54, ’74, ’90, 2006;2006;gOUpBDSeWlA;0`;
  const c = emptyCatalog(), p = previewImport(c, text, { legacyFromSource: true });
  assert.deepEqual(p.newEditions, ['M01']);
  assert.deepEqual(p.rows.map((r) => r.kind), ['neu', 'neu']);
  const idx = new CatalogIndex(applyImport(c, p).catalog), k = idx.card('MIX1-M01-0002');
  assert.equal(idx.song(k).title, '’54, ’74, ’90, 2006');
  assert.deepEqual(k.legacyVideoIds, ['gOUpBDSeWlA']);
  // Gegen den Startkatalog ist dieselbe Tabelle unverändert, es gibt nichts zu überschreiben.
  assert.deepEqual(previewImport(load(), text, { legacyFromSource: true }).rows.map((r) => r.kind), ['gleich', 'gleich']);
});

test('kein stilles Überschreiben', () => {
  const c = load(), text = 'Kartencode;Interpret;Titel;Jahr\nMIX1-M01-0003;Linkin Park;Numb;2004';
  const p = previewImport(c, text);
  assert.equal(p.rows[0].kind, 'konflikt');
  assert.deepEqual(p.rows[0].differences, [{ field: 'Jahr', old: '2003', new: '2004' }]);
  const same = applyImport(c, p).catalog;
  assert.equal(serialize(same), serialize(c));
  const idx = new CatalogIndex(applyImport(c, p, { acceptLines: new Set([2]) }).catalog), k = idx.card('MIX1-M01-0003');
  assert.equal(idx.song(k).year, 2004);
  assert.equal(idx.sources(k)[0].videoId, '5qZQEq_C3vc', 'ohne Quellenspalte bleiben Quellen erhalten');
  assert.deepEqual(k.legacyVideoIds, ['5qZQEq_C3vc']);
});

test('Quellentausch per CSV behält die Altkennung', () => {
  const p = previewImport(load(), 'Kartencode;Interpret;Titel;Jahr;YouTube_ID\nMIX1-M01-0003;Linkin Park;Numb;2003;AAAAAAAAAAA');
  const idx = new CatalogIndex(applyImport(load(), p, { acceptLines: new Set([2]) }).catalog);
  assert.equal(idx.cardsForLegacy('5qZQEq_C3vc')[0].code, 'MIX1-M01-0003');
  assert.equal(idx.sources(idx.card('MIX1-M01-0003'))[0].videoId, 'AAAAAAAAAAA');
});

test('Fehler, Warnungen und automatische Nummern', () => {
  const text = `Kartencode,Interpret,Titel,Jahr,YouTube_ID,Startsekunden,Quatsch
,Neu,"Komma, im Titel",1999,https://youtu.be/BBBBBBBBBBB?t=15,,x
MIX1-M01-0020,Fest,Vorgegeben,2000,,,
,Rihanna,Umbrella,2007,,,
kaputt,A,B,2000,,,
MIX1-M01-0021,,Ohne Interpret,2000,,,
MIX1-M01-0022,A,B,zweitausend,,,
MIX1-M01-0020,Doppelt,Doppelt,2001,,,
MIX1-M01-0023,A,B,2000,https://evil.example/watch?v=BBBBBBBBBBB,,
MIX1-M01-0024,A,B,2000,CCCCCCCCCCC,abc,`;
  const p = previewImport(load(), text, { edition: 'M01' });
  assert.deepEqual(p.unknownColumns, ['Quatsch']);
  assert.deepEqual(p.rows.map((r) => [r.line, r.kind]), [[2, 'neu'], [3, 'neu'], [4, 'neu'], [5, 'fehler'], [6, 'fehler'], [7, 'fehler'], [8, 'fehler'], [9, 'fehler'], [10, 'fehler']]);
  assert.equal(p.rows[0].code, 'MIX1-M01-0025', 'automatische Nummer weicht allen in der Datei genannten Codes aus');
  assert.deepEqual(p.rows[0].values.sources, [{ videoId: 'BBBBBBBBBBB', start: 15 }]);
  assert.match(p.rows[2].warnings.join(), /Dublette zu MIX1-M01-0008/);
  assert.match(previewImport(load(), 'Interpret;Titel\nA;B').rows[0].errors[0], /Zieledition/);
  assert.match(previewImport(load(), 'Foo;Bar\n1;2').fatal, /Kopfzeile/);
  assert.match(previewImport(load(), 'Interpret;Titel\n"A;B').fatal, /Anführungszeichen/);
});

test('Export und Import erhalten Altkennungen, Sonderzeichen, mehrere Quellen und Archivstatus', () => {
  const c = load();
  const k = addCard(c, {
    edition: 'M01', legacyVideoIds: ['-abcDEF_123', 'ZZZZZZZZZZZ'],
    song: { title: '=1+1; "Zitat", Ünïcødé ß 日本 ’54', artist: "'n Sync & Mötley Crüe", year: 1999, genre: 'Pop, Rock', yearStatus: 'belegt', yearSource: 'https://example.org/?a=1;b=2', note: 'Zeile 1\nZeile 2' },
    sources: [{ videoId: '-abcDEF_123', start: 12.5, status: 'defekt' }, { videoId: 'YYYYYYYYYYY', start: 0, status: 'abspielbar' }, { videoId: 'XXXXXXXXXXX', start: 7, status: 'gemeldet' }],
  });
  archiveCard(c, 'MIX1-M01-0005');
  const csv = catalogToCSV(c);
  const target = emptyCatalog();
  addEdition(target, { id: 'M01', name: 'Mixtape 01' });
  const back = importAll(target, csv);
  assert.ok(validateCatalog(back).ok);
  assert.equal(catalogToCSV(back), csv, 'zweiter Export ist zeichengleich');
  const idx = new CatalogIndex(back), b = idx.card(k.code), s = idx.song(b);
  assert.equal(s.title, '=1+1; "Zitat", Ünïcødé ß 日本 ’54');
  assert.equal(s.note, 'Zeile 1\nZeile 2');
  assert.deepEqual(b.legacyVideoIds, ['-abcDEF_123', 'ZZZZZZZZZZZ']);
  assert.deepEqual(idx.sources(b).map((q) => [q.videoId, q.start, q.status]), [['-abcDEF_123', 12.5, 'defekt'], ['YYYYYYYYYYY', 0, 'abspielbar'], ['XXXXXXXXXXX', 7, 'gemeldet']]);
  assert.equal(idx.card('MIX1-M01-0005').status, 'archiviert');
});

test('Formeln werden für Excel entschärft', () => {
  assert.match(toCSV([['=HYPERLINK("x")', '-abcDEF_123']]), /'=HYPERLINK/);
  assert.match(toCSV([['-abcDEF_123']]), /'-abcDEF_123/);
});

test('JSON-Backup ist vollständig und wiederherstellbar', () => {
  const c = load();
  setSources(c, c.songs[0].id, [{ videoId: 'YYYYYYYYYYY', start: 4, status: 'gemeldet', statusReason: 'Fehler 150', statusAt: '2026-12-25T10:00:00Z' }, { videoId: 'xAgv1mAyxr8' }]);
  const back = JSON.parse(serialize(c));
  assert.ok(validateCatalog(back).ok);
  assert.equal(serialize(back), serialize(c));
  assert.ok(csvTemplate().startsWith('\ufeffKartencode;Interpret;Titel;Jahr;YouTube_ID;Startsekunden'));
});
