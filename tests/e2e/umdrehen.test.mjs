// Umdreh-Pause und Kartencheck im echten Chromium. YouTube ist nachgebaut.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { browserMitKamera, handy, root, site } from './hilfe.mjs';

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'beispiele/Startkatalog.json'), 'utf8'));
const IDS = catalog.cards.map((k) => k.legacyVideoIds[0]);
const SECRETS = catalog.songs.flatMap((s) => [s.title, s.artist]);
const flip = { mode: 'youtube', youtubeOk: true, cameraOk: true, flip: 2, limit: 3 };
let s, cam;
before(async () => { s = await site(); cam = await browserMitKamera(); });
after(async () => { await cam.browser.close(); s.close(); });

const byNumber = async (p, n) => { if (!await p.isVisible('#nummer-feld')) await p.click(await p.isVisible('#zur-nummer') ? '#zur-nummer' : '#scan-nummer'); await p.fill('#nummer-feld', n); await p.press('#nummer-feld', 'Enter'); };
const secret = async (p) => { const t = await p.evaluate(() => document.documentElement.outerHTML + document.title); for (const x of SECRETS) assert.ok(!t.includes(x), 'verrät die Lösung'); };
const vibrations = (p) => p.evaluate(() => window.__vib ?? []);
const withVibration = (p) => p.evaluate(() => { window.__vib = []; Object.defineProperty(navigator, 'vibrate', { value: (x) => { if (x) window.__vib.push(x); return true; }, configurable: true }); });

test('Umdrehen: erst Pause ohne Player, dann sichtbarer Player, nach dem Limit wieder weg', async () => {
  const p = await handy(cam.browser, s.url, { settings: flip });
  await withVibration(p);
  // Mitschreiben: Solange etwas spielt, muss der Player in voller Größe zu sehen sein.
  await p.evaluate(() => { window.__verdeckt = 0; setInterval(() => { const x = window.__yt?.players[0]; if (!x?.playing) return; const b = x.f.getBoundingClientRect(); if (b.width < 200 || b.height < 200 || b.top < 0 || b.bottom > innerHeight || document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2) !== x.f) window.__verdeckt++; }, 30); });
  await byNumber(p, '3');
  await p.phase('umdrehen');
  assert.equal(await p.isVisible('#player'), false);
  assert.match(await p.textContent('#status-text'), /Handy umdrehen/);
  assert.match(await p.textContent('#spiel-zeit'), /startet in [12] Sekunde/);
  assert.equal(await p.evaluate(() => window.__yt?.players.length ?? 0), 0, 'noch kein Player geladen');
  assert.equal(await p.isVisible('#loesen'), false);
  await secret(p);
  await p.phase('laeuft');
  assert.equal(await p.isVisible('#player iframe'), true);
  await p.phase('fertig');
  assert.equal(await p.isVisible('#player'), false, 'nach dem Limit verschwindet der Player');
  assert.deepEqual(await vibrations(p), [[120, 90, 120]]);
  assert.equal(await p.evaluate(() => __yt.players.some((x) => x.playing)), false);
  // Weiter und Von vorn geben wieder Zeit zum Umdrehen
  await p.click('#pause'); await p.phase('umdrehen'); await p.phase('laeuft');
  assert.equal(await p.isVisible('#player iframe'), true);
  await p.phase('fertig');
  await p.click('#vonvorn'); await p.phase('umdrehen');
  await p.click('#musik-start'); await p.phase('laeuft', 1500);
  assert.equal(await p.evaluate(() => window.__verdeckt), 0, 'Player war beim Spielen immer sichtbar');
  assert.equal(await p.evaluate(() => __yt.maxPlaying), 1);
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('Umdrehen: nächste Karte während der Pause startet die alte nicht mehr, im Hintergrund startet nichts', async () => {
  const p = await handy(cam.browser, s.url, { settings: flip });
  await byNumber(p, '1'); await p.phase('umdrehen');
  cam.karte('neu-02');
  await p.click('#naechste');
  await p.waitForFunction(() => /M01-0002/.test(document.getElementById('spiel-karte').textContent), null, { timeout: 9000 });
  await p.phase('laeuft');
  assert.deepEqual(await p.evaluate(() => __yt.log.filter((x) => x[0] === 'start').map((x) => x[1])), [IDS[1]]);
  await p.click('#naechste'); cam.karte('neu-04'); await p.phase('umdrehen');
  await p.evaluate(() => { Object.defineProperty(document, 'hidden', { get: () => true, configurable: true }); });
  await p.waitForTimeout(3500);
  assert.equal(await p.evaluate(() => document.querySelector('[data-ansicht="spiel"]').dataset.phase), 'umdrehen');
  await p.evaluate(() => { Object.defineProperty(document, 'hidden', { get: () => false, configurable: true }); });
  await p.phase('laeuft');
  cam.karte('leer');
  await p.context().close();
});

test('Umdrehen: blockierter Start lässt den Player sichtbar, Ausfall blendet ihn aus und ist fühlbar', async () => {
  const p = await handy(cam.browser, s.url, { settings: flip, yt: { [IDS[0]]: 'blockiert', [IDS[1]]: 'err150' } });
  await withVibration(p);
  await byNumber(p, '1'); await p.phase('blockiert');
  assert.equal(await p.isVisible('#player iframe'), true);
  assert.equal(await p.textContent('#musik-start-text'), 'Musik starten');
  await p.click('#musik-start'); await p.phase('laeuft');
  await p.click('#naechste'); await byNumber(p, '2'); await p.phase('fehler');
  assert.equal(await p.isVisible('#player'), false);
  assert.deepEqual(await vibrations(p), [500, 500]);
  await secret(p);
  await p.context().close();
});

test('Umdrehen lässt sich abschalten und bleibt gemerkt, bei eigenen Dateien gibt es die Einstellung nicht', async () => {
  const p = await handy(cam.browser, s.url, { settings: { mode: 'youtube', youtubeOk: true, cameraOk: true, flip: 4 } });
  await p.click('#zu-einstellungen');
  assert.equal(await p.isChecked('#umdrehen'), true);
  await p.click('#umdrehen');
  await p.reload(); await p.waitForSelector('html[data-bereit]');
  await byNumber(p, '1'); await p.phase('laeuft', 2500);
  const q = await handy(cam.browser, s.url, { settings: { mode: 'lokal' } });
  await q.click('#zu-einstellungen');
  assert.equal(await q.isVisible('#umdrehen'), false); assert.equal(await q.isVisible('#zum-check'), false);
  await p.context().close(); await q.context().close();
});

test('Kartencheck: stumm, sichtbar, nacheinander, nur Kartennummern, Ersatzquelle zählt', async () => {
  const c = structuredClone(catalog);
  const [a, b] = [c.sources.find((q) => q.songId === 's-m01-0002'), c.sources.find((q) => q.songId === 's-m01-0005')];
  c.sources.push({ ...a, id: 'q-ersatz', videoId: 'ersatz00001', order: 2 });
  c.version = 5; s.write(c);
  const p = await handy(cam.browser, s.url, { settings: flip, yt: { [a.videoId]: 'err150', [b.videoId]: 'err101', tempo: 6 } });
  await withVibration(p);
  await p.click('#zu-einstellungen'); await p.click('#zum-check');
  await p.waitForFunction(() => /12 Karten/.test(document.getElementById('check-dauer').textContent));
  assert.equal(await p.evaluate(() => window.__yt?.log.length ?? 0), 0, 'ohne Zustimmung läuft nichts');
  await p.click('#check-los');
  await p.waitForFunction(() => /Handy umdrehen/.test(document.getElementById('check-titel').textContent));
  await p.waitForSelector('#check-player iframe');
  await secret(p);
  await p.waitForFunction(() => /11 von 12 Karten laufen/.test(document.getElementById('check-ergebnis').textContent), null, { timeout: 60000 });
  const text = await p.textContent('#check-ergebnis');
  assert.match(text, /Nicht spielbar: M01-0005/); assert.ok(!/M01-0002|false|undefined/.test(text));
  await secret(p);
  const starts = await p.evaluate(() => __yt.log.filter((x) => x[0] === 'start'));
  assert.equal(starts.length, 13); assert.ok(starts.every((x) => x[3] === true), 'immer stumm'); assert.ok(starts.every((x) => x[4] >= 200), 'Player immer sichtbar');
  assert.equal(await p.evaluate(() => __yt.maxPlaying), 1);
  assert.equal(await p.isVisible('#check-player'), false);
  assert.deepEqual((await vibrations(p)).at(-1), [700, 300, 700, 300, 700]);
  // Im Spiel: nicht mehr stumm und die auf diesem Gerät laufende Quelle zuerst
  await p.click('[data-ansicht="check"] [data-gehe]'); await p.click('[data-ansicht="einstellungen"] [data-gehe]');
  await byNumber(p, '2'); await p.phase('laeuft');
  const last = await p.evaluate(() => __yt.log.filter((x) => x[0] === 'start').at(-1));
  assert.equal(last[1], 'ersatz00001'); assert.equal(last[3], false, 'im Spiel nicht stumm');
  assert.deepEqual(p.errors, []);
  await p.context().close();
  s.write(catalog);
});

test('Kartencheck: Abbruch, Offline und erneuter Start machen bei offenen Karten weiter', async () => {
  const p = await handy(cam.browser, s.url, { settings: flip, yt: { tempo: 6 } });
  await p.click('#zu-einstellungen'); await p.click('#zum-check'); await p.click('#check-los');
  await p.waitForFunction(() => /^3 laufen/.test(document.getElementById('check-zahlen').textContent), null, { timeout: 30000 });
  await p.click('#check-ende');
  await p.waitForFunction(() => /Check beendet/.test(document.getElementById('check-ergebnis').textContent));
  assert.equal(await p.evaluate(() => __yt.players.some((x) => x.playing)), false);
  assert.match(await p.textContent('#check-dauer'), /^[89] Karten/);
  await p.click('#check-los');
  await p.waitForFunction(() => /laufen/.test(document.getElementById('check-zahlen').textContent) && !document.getElementById('check-player').hidden, null, { timeout: 9000 });
  await p.context().setOffline(true);
  await p.waitForFunction(() => /Internetverbindung ist abgebrochen/.test(document.getElementById('check-ergebnis').textContent), null, { timeout: 20000 });
  assert.ok(!/Nicht spielbar/.test(await p.textContent('#check-ergebnis')), 'Offline macht keine Karte defekt');
  await p.context().setOffline(false);
  // Verlassen der Ansicht stoppt den Check
  await p.click('#check-los'); await p.waitForSelector('#check-player iframe', { state: 'visible', timeout: 9000 });
  await p.click('[data-ansicht="check"] [data-gehe]');
  await p.waitForTimeout(600);
  assert.equal(await p.evaluate(() => __yt.players.some((x) => x.playing)), false);
  await p.context().close();
});
