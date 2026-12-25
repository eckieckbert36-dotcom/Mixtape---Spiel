// Verwaltung im echten Chromium auf PC-Größe, inklusive Weg von der Änderung bis zum zweiten Gerät.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { browserMitKamera, handy, site } from './hilfe.mjs';

const PC = { viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false, acceptDownloads: true };
let cam, s;
before(async () => {
  s = await site(); cam = await browserMitKamera();
});
after(async () => { await cam.browser.close(); s.close(); });
const admin = (o = {}) => handy(cam.browser, s.url, { settings: { youtubeOk: true, mode: 'youtube', cameraOk: true }, context: PC, path: 'verwaltung.html', ...o });
const tab = (p, t) => p.click(`[data-reiter="${t}"]`);
const saved = async (p, click) => { const [d] = await Promise.all([p.waitForEvent('download'), click()]); return { name: d.suggestedFilename(), data: fs.readFileSync(await d.path()) }; };
const note = (p, re) => p.waitForFunction((x) => new RegExp(x).test(document.getElementById('meldung').textContent), re.source);
const csv = (text, name = 'liste.csv') => ({ name, mimeType: 'text/csv', buffer: Buffer.isBuffer(text) ? text : Buffer.from(text, 'utf8') });

test('Quelle tauschen, veröffentlichen, zweites Gerät spielt mit der alten Karte die neue Quelle', async () => {
  const phone = await handy(cam.browser, s.url);
  assert.equal(await phone.textContent('#katalog-stand'), 'Katalog Version 1, aktuell');
  const p = await admin();
  assert.match(await p.textContent('#stand'), /Entspricht der veröffentlichten Version 1/);
  await p.fill('#suche', 'augenbling'); assert.equal(await p.locator('#karten tr').count(), 1);
  await p.click('#karten .song');
  await p.click('#ed-quelle-neu');
  await p.fill('#ed-quellen .quelle:nth-child(2) input', 'https://youtu.be/NEUEQUELLE1?t=9'); await p.press('#ed-quellen .quelle:nth-child(2) input', 'Tab');
  await p.click('#ed-quellen .quelle:nth-child(2) [aria-label="Nach oben"]');
  await p.click('#ed-quellen .quelle:nth-child(2) >> text=Entfernen');
  await p.click('#ed-speichern'); await note(p, /M01-0007 im Entwurf gespeichert/);
  assert.match(await p.textContent('#stand'), /Entwurf mit 1 Änderung/);

  await phone.reload(); await phone.waitForSelector('html[data-bereit]');
  assert.equal(await phone.textContent('#katalog-stand'), 'Katalog Version 1, aktuell', 'Entwurf bleibt auf dem Gerät');

  await tab(p, 'online'); await p.fill('#online-notiz', 'Neue Quelle für 7');
  const f = await saved(p, () => p.click('#datei'));
  assert.equal(f.name, 'katalog.json');
  const next = JSON.parse(f.data); assert.equal(next.version, 2);
  assert.deepEqual(next.cards.find((k) => k.code === 'MIX1-M01-0007').legacyVideoIds, ['5YIIqRFYX5w']);
  await p.click('#online-pruefen'); await note(p, /Online ist noch Version 1/);
  s.write(f.data); // entspricht dem Hochladen beim Webspeicher
  await p.click('#online-pruefen'); await note(p, /Version 2 ist online/);
  assert.match(await p.textContent('#stand'), /Entspricht der veröffentlichten Version 2/);

  await phone.reload(); await phone.waitForSelector('html[data-bereit]');
  assert.equal(await phone.textContent('#katalog-stand'), 'Katalog Version 2, aktuell');
  cam.karte('alt-07'); await phone.click('#scannen'); await phone.phase('laeuft');
  assert.equal(await phone.evaluate(() => __yt.players[0].id), 'NEUEQUELLE1');
  assert.ok(await phone.evaluate(() => __yt.players[0].t) >= 9);

  // Frühere Fassung wiederherstellen und erneut veröffentlichen
  await p.click('#verlauf li:last-child >> text=Wiederherstellen'); await note(p, /Version 1 als Entwurf geladen/);
  const back = await saved(p, () => p.click('#datei')); assert.equal(JSON.parse(back.data).version, 3);
  s.write(back.data); await p.click('#online-pruefen'); await note(p, /Version 3 ist online/);
  await phone.reload(); await phone.waitForSelector('html[data-bereit]');
  assert.equal(await phone.textContent('#katalog-stand'), 'Katalog Version 3, aktuell');
  cam.karte('alt-07'); await phone.click('#scannen'); await phone.phase('laeuft');
  assert.equal(await phone.evaluate(() => __yt.players[0].id), '5YIIqRFYX5w');
  assert.deepEqual(p.errors, []);
  await p.context().close(); await phone.context().close();
});

test('Entwurf im Spiel ausprobieren ist klar gekennzeichnet', async () => {
  const p = await admin();
  await p.click('#karten tr:first-child .song'); await p.fill('#ed-year', '1977'); await p.click('#ed-speichern'); await note(p, /gespeichert/);
  await tab(p, 'online'); await p.click('#vorschau-spiel');
  await p.goto(s.url); await p.waitForSelector('html[data-bereit]');
  assert.ok(await p.isVisible('#entwurf-hinweis')); assert.match(await p.textContent('#katalog-stand'), /^Entwurf/);
  await p.click('#zur-nummer'); await p.fill('#nummer-feld', '1'); await p.press('#nummer-feld', 'Enter'); await p.phase('laeuft');
  await p.click('#loesen'); await p.click('#loesen'); assert.match(await p.textContent('#loesung'), /1977/);
  await p.reload(); await p.waitForSelector('html[data-bereit]'); await p.click('#zu-einstellungen'); await p.click('#entwurf-aus');
  await p.waitForFunction(() => /Version \d+, aktuell/.test(document.getElementById('kat-text').textContent));
  await p.context().close();
});

test('Prüfungen im Editor, neue Edition, Archivieren ohne Neuvergabe, Rückgängig', async () => {
  const p = await admin();
  await p.click('#neue-edition'); await p.fill('#frage-id', 'x'); await p.fill('#frage-name', 'Zweite'); await p.click('#frage-ja');
  assert.match(await p.textContent('#frage-fehler'), /2 bis 6 Zeichen/);
  await p.fill('#frage-id', 'm02'); await p.click('#frage-ja'); await note(p, /Edition M02 angelegt/);
  for (const t of ['Erster', 'Zweiter']) {
    await p.click('#neue-karte'); await p.click('#ed-speichern'); assert.match(await p.textContent('#ed-fehler'), /Titel und Interpret/);
    await p.fill('#ed-title', t); await p.fill('#ed-artist', 'Jemand'); await p.fill('#ed-year', '19x'); await p.click('#ed-speichern'); assert.match(await p.textContent('#ed-fehler'), /vier Ziffern/);
    await p.fill('#ed-year', '1988');
    await p.click('#ed-quelle-neu'); await p.fill('#ed-quellen input', 'https://evil.example/watch?v=AAAAAAAAAAA'); await p.click('#ed-speichern'); assert.match(await p.textContent('#ed-fehler'), /Quelle 1 ist kein gültiger/);
    await p.click('#ed-quellen >> text=Entfernen'); await p.click('#ed-speichern'); await note(p, t === 'Erster' ? /M02-0001 im Entwurf gespeichert/ : /M02-0002 im Entwurf gespeichert/);
  }
  assert.deepEqual(await p.$$eval('#karten .code', (l) => l.map((x) => x.textContent)), ['M02-0001', 'M02-0002']);
  await p.click('#karten tr:nth-child(2) .song'); await p.click('#ed-archiv'); await note(p, /nie neu vergeben/);
  await p.click('#neue-karte'); await p.fill('#ed-title', 'Dritter'); await p.fill('#ed-artist', 'Jemand'); await p.click('#ed-speichern'); await note(p, /M02-0003/);
  await p.click('#zurueck'); await note(p, /zurückgenommen/);
  assert.deepEqual(await p.$$eval('#karten .code', (l) => l.map((x) => x.textContent)), ['M02-0001']);
  await p.selectOption('#filter', 'archiv'); assert.deepEqual(await p.$$eval('#karten .code', (l) => l.map((x) => x.textContent)), ['M02-0002']);
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('CSV: Vorschau mit Zeilennummern und Konflikten, nichts wird still überschrieben', async () => {
  const p = await admin(); await tab(p, 'daten');
  const text = '\ufeffKartencode;Interpret;Titel;Jahr;YouTube_ID\r\nMIX1-M01-0003;Linkin Park;Numb;2004;5qZQEq_C3vc\r\nMIX1-M01-0002;Sportfreunde Stiller;’54, ’74, ’90, 2006;2006;gOUpBDSeWlA\r\n;Mötley Crüe;"Kickstart; My Heart";1989;https://youtu.be/AAAAAAAAAAA\r\n;;Fehlt;1990;\r\n';
  await p.setInputFiles('#csv', csv(text)); await p.waitForSelector('#vorschau tbody');
  assert.deepEqual(await p.$$eval('#vorschau tbody tr', (l) => l.map((r) => [r.cells[0].textContent, r.cells[1].textContent])), [['2', 'Konflikt'], ['3', 'Unverändert'], ['4', 'Neu'], ['5', 'Fehler']]);
  assert.match(await p.textContent('#vorschau tbody'), /Jahr: „2003“ wird zu „2004“/);
  assert.equal(await p.textContent('#vorschau .haupt'), '1 Karte übernehmen');
  assert.match(await p.textContent('#stand'), /Entspricht der veröffentlichten/, 'Vorschau ändert nichts');
  await p.click('#vorschau .haupt'); await note(p, /1 neu, 0 aktualisiert/);
  await tab(p, 'karten'); await p.fill('#suche', 'Numb'); assert.match(await p.textContent('#karten'), /2003/);
  await p.fill('#suche', 'motley'); assert.match(await p.textContent('#karten'), /M01-0013.*Kickstart; My Heart/);
  await tab(p, 'daten'); await p.setInputFiles('#csv', csv(text)); await p.waitForSelector('#vorschau tbody'); await p.check('#vorschau tbody input'); assert.match(await p.textContent('#vorschau .haupt'), /2 Karten/);
  await p.click('#vorschau .haupt'); await note(p, /1 aktualisiert/);
  await p.setInputFiles('#csv', csv(Buffer.from('Interpret;Titel;Jahr\nMötley;Größe;1990', 'latin1'))); await p.waitForFunction(() => /nicht in UTF-8/.test(document.getElementById('vorschau').textContent)); assert.match(await p.textContent('#vorschau tbody'), /Größe/);
  await p.setInputFiles('#csv', csv('a;b\n1;2')); await p.waitForFunction(() => /Kopfzeile/.test(document.getElementById('vorschau').textContent));
  await p.context().close();
});

test('Backup speichern, Schaden anrichten, wiederherstellen', async () => {
  const p = await admin(); await tab(p, 'daten');
  const a = await saved(p, () => p.click('#json')), c = await saved(p, () => p.click('#csv-export'));
  assert.match(a.name, /^Mixtape-Backup-\d{4}-\d{2}-\d{2}\.json$/); assert.match(c.data.toString('utf8'), /’54, ’74, ’90, 2006/);
  await tab(p, 'karten'); await p.click('#karten tr:first-child .song'); await p.fill('#ed-title', 'Falsch'); await p.click('#ed-speichern'); await note(p, /gespeichert/);
  await tab(p, 'daten'); await p.setInputFiles('#restore', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"format":"anders"}') });
  await p.waitForFunction(() => /nicht verwendbar/.test(document.getElementById('restore-vorschau').textContent));
  await p.setInputFiles('#restore', { name: a.name, mimeType: 'application/json', buffer: a.data }); await p.waitForFunction(() => /1 geändert/.test(document.getElementById('restore-vorschau').textContent));
  await p.click('#restore-vorschau .haupt'); await note(p, /wiederhergestellt/);
  assert.equal((await saved(p, () => p.click('#json'))).data.toString(), a.data.toString());
  await p.context().close();
});

test('Drucken: Edition, einzelne Ersatzkarte, Testbogen, Deckblatt, Hinweis auf veraltete Rückseite', async () => {
  const p = await admin(); await tab(p, 'druck');
  assert.match(await p.textContent('[data-bereich="druck"]'), /in SongSeeker, der Hitster-App/i);
  await p.selectOption('#druck-was', 'M01'); assert.match(await p.textContent('#druck-info'), /12 Karten auf 1 Bogen, 2 Seiten/);
  const a = await saved(p, () => p.click('#druck-karten')); assert.equal(a.name, 'Mixtape-Karten-M01.pdf'); assert.equal(a.data.subarray(0, 5).toString(), '%PDF-');
  await note(p, /12 von 12 QR-Codes zurückgelesen/);
  assert.match((await saved(p, () => p.click('#druck-test'))).name, /Testbogen/);
  await p.click('#druck-deckblatt'); await note(p, /https:\/\//);
  await p.fill('#app-url', 'https://beispiel.example/mixtape/'); assert.match((await saved(p, () => p.click('#druck-deckblatt'))).name, /Deckblatt/);
  await tab(p, 'karten'); await p.click('#karten tr:nth-child(9) .song'); await p.fill('#ed-year', '2014'); await p.click('#ed-speichern'); await note(p, /gespeichert/);
  assert.match(await p.textContent('#karten tr:nth-child(9)'), /Rückseite weicht vom letzten Druck ab/);
  await p.click('#karten tr:nth-child(9) .song'); assert.match(await p.textContent('#ed-info'), /braucht eine Ersatzkarte/);
  const e = await saved(p, () => p.click('#ed-ersatz')); assert.equal(e.name, 'Mixtape-Ersatzkarte-M01-0009.pdf');
  await p.waitForFunction(() => !/weicht/.test(document.getElementById('karten').textContent));
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('Fehler sammeln: Bericht vom Handy laden, übernehmen, Quelle vorhören', async () => {
  const phone = await handy(cam.browser, s.url, { yt: { xAgv1mAyxr8: 'err150' }, context: { acceptDownloads: true } });
  await phone.click('#zur-nummer'); await phone.fill('#nummer-feld', '1'); await phone.press('#nummer-feld', 'Enter'); await phone.phase('fehler');
  cam.karte('leer'); await phone.click('#naechste'); await phone.click('#scan-abbrechen'); await phone.click('#zu-einstellungen');
  await phone.waitForSelector('#melde-teilen:visible'); await phone.evaluate(() => { navigator.canShare = undefined; });
  const report = await saved(phone, () => phone.click('#melde-teilen')); assert.ok(!/Avicii|Levels/.test(report.data.toString()));
  await phone.context().close();
  const p = await admin(); await tab(p, 'pruefen');
  await p.setInputFiles('#bericht', { name: report.name, mimeType: 'application/json', buffer: report.data }); await note(p, /1 Meldung geladen/);
  await p.waitForFunction(() => /regional gesperrt/.test(document.getElementById('meldungen').textContent));
  await p.click('#alle-uebernehmen'); await note(p, /1 Meldung in den Entwurf/);
  await p.waitForFunction(() => /M01-0001, Quelle 1: Problem gemeldet/.test(document.getElementById('quellen').textContent));
  await p.click('#quellen li:first-child button'); await p.click('#ed-quellen >> text=Vorhören');
  await p.waitForFunction(() => /^Läuft/.test(document.getElementById('ed-hoeren-stand').textContent));
  await p.click('#ed-ok'); assert.equal(await p.inputValue('#ed-quellen select'), 'abspielbar'); await p.click('#ed-speichern'); await note(p, /gespeichert/);
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('Verwaltung passt auf Handybreite', async () => {
  const p = await admin({ context: { ...PC, viewport: { width: 360, height: 740 } } });
  for (const t of ['karten', 'pruefen', 'daten', 'druck', 'online']) { await tab(p, t); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), t); }
  await p.context().close();
});
