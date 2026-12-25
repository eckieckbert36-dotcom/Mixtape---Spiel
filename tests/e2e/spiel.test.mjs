// Spielablauf im echten Chromium. Kamera: simuliert (Videodateien über getUserMedia).
// YouTube: nachgebaute Schnittstelle. Eigene Dateien: echte Wiedergabe im Browser.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { browserMitKamera, handy, root, site } from './hilfe.mjs';

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'beispiele/Startkatalog.json'), 'utf8'));
const IDS = catalog.cards.map((k) => k.legacyVideoIds[0]);
const SECRETS = catalog.songs.flatMap((s) => [s.title, s.artist]);
const nn = (i) => String(i).padStart(2, '0');
let s, cam;
before(async () => { s = await site(); cam = await browserMitKamera(); });
after(async () => { await cam.browser.close(); s.close(); });

const label = (p) => p.textContent('#spiel-karte');
const status = (p) => p.textContent('#status-text');
const lokal = { mode: 'lokal', cameraOk: true, limit: 30 };
async function byNumber(p, n) { await p.evaluate(() => history.length); if (!await p.isVisible('#nummer-feld')) await p.click(await p.isVisible('#zur-nummer') ? '#zur-nummer' : '#scan-nummer'); await p.fill('#nummer-feld', n); await p.press('#nummer-feld', 'Enter'); }
/** Alles, was in der Seite steht: Texte, Attribute, Fenstertitel, Medieninfos. */
const everything = (p) => p.evaluate(() => [document.documentElement.outerHTML, document.title, JSON.stringify([navigator.mediaSession.metadata?.title, navigator.mediaSession.metadata?.artist, navigator.mediaSession.metadata?.album])].join('\n'));
const assertSecret = async (p, extra = []) => { const t = await everything(p); for (const x of [...SECRETS, ...extra]) assert.ok(!t.includes(x), `verrät „${x}“`); };

test('erste Einrichtung: zwei Betriebsarten, YouTube lädt erst nach Zustimmung und Kartenstart', async () => {
  const p = await handy(cam.browser, s.url, { settings: null });
  const external = [];
  p.on('request', (r) => { if (!r.url().startsWith(s.url) && !/^(data|blob):/.test(r.url())) external.push(r.url()); });
  assert.ok(await p.isVisible('#wahl-youtube') && await p.isVisible('#wahl-lokal'));
  await p.click('#wahl-youtube');
  assert.match(await p.textContent('[data-ansicht="youtube-ok"]'), /Du siehst die Lösung/);
  await p.click('#youtube-ja');
  assert.ok(await p.isVisible('#scannen'));
  await p.click('#scannen');
  assert.match(await p.textContent('[data-ansicht="kamera-ok"]'), /nur auf diesem Gerät/);
  assert.equal(await p.evaluate(() => document.getElementById('kamera').srcObject), null, 'Kamera noch aus');
  await assertSecret(p);
  assert.deepEqual(external, []);
  await p.reload(); await p.waitForSelector('html[data-bereit]');
  assert.ok(await p.isVisible('#scannen'), 'Auswahl ist gemerkt');
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('alle 24 Karten per Kamera: alter Link und neuer Code starten denselben Song', async () => {
  const p = await handy(cam.browser, s.url);
  for (let i = 1; i <= 12; i++) for (const kind of ['alt', 'neu']) {
    cam.karte(`${kind}-${nn(i)}`);
    await p.click(await p.isVisible('#naechste') ? '#naechste' : '#scannen');
    await p.phase('laeuft');
    assert.equal(await label(p), `Karte M01-00${nn(i)}`, `${kind}-${nn(i)}`);
    assert.equal(await p.evaluate(() => __yt.players[0].id), IDS[i - 1]);
    await assertSecret(p);
  }
  assert.equal(await p.evaluate(() => __yt.players.length), 1);
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('30 Scans hintereinander mit Wiederholungen: ein Ton, Kamera immer frei', async (t) => {
  const p = await handy(cam.browser, s.url);
  await p.evaluate(() => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.tracks = [];
    navigator.mediaDevices.getUserMedia = async (c) => { const m = await real(c); tracks.push(...m.getTracks()); return m; };
  });
  const order = [1, 1, 2, 3, 3, 3, 4, 5, 6, 7, 8, 8, 9, 10, 11, 12, 1, 12, 2, 2, 7, 5, 5, 9, 4, 4, 6, 11, 10, 3];
  const times = [];
  for (const [i, n] of order.entries()) {
    const repeat = i > 0 && order[i - 1] === n;
    cam.karte(`${i % 2 ? 'alt' : 'neu'}-${nn(n)}`);
    const t0 = Date.now();
    await p.click(i ? '#naechste' : '#scannen');
    await p.phase('laeuft');
    times.push({ ms: Date.now() - t0, repeat });
    assert.equal(await label(p), `Karte M01-00${nn(n)}`);
    assert.equal(await p.evaluate(() => tracks.filter((x) => x.readyState === 'live').length), 0, 'Kamera ist nach dem Scan aus');
    await p.waitForTimeout(150);
  }
  const r = await p.evaluate(() => ({ max: __yt.maxPlaying, players: __yt.players.length, starts: __yt.log.filter((x) => x[0] === 'start').length, tracks: tracks.length }));
  assert.equal(r.max, 1); assert.equal(r.players, 1); assert.equal(r.tracks, 30);
  assert.equal(r.starts, 30, 'jede Karte startet genau einmal');
  const ms = times.map((x) => x.ms).sort((a, b) => a - b);
  t.diagnostic(`30 von 30 Starts. Tippen bis „Läuft“ (nachgebauter Player): Median ${ms[15]} ms, schnellster ${ms[0]} ms, langsamster ${ms[29]} ms. Manuelle Eingriffe: 0`);
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('dieselbe Karte startet nicht versehentlich sofort neu, aber nach kurzem Stillhalten', async () => {
  const p = await handy(cam.browser, s.url);
  cam.karte('neu-01');
  await p.click('#scannen'); await p.phase('laeuft');
  await p.click('#naechste');
  await p.waitForFunction(() => document.getElementById('scanmeldung').textContent.startsWith('Das ist noch die letzte Karte'));
  await p.phase('laeuft');
  assert.equal(await label(p), 'Karte M01-0001');
  await p.context().close();
});

test('fremde Adresse, unbekannte Karte, zwei Codes, unlesbarer Code: App bleibt bedienbar', async () => {
  const p = await handy(cam.browser, s.url);
  const opened = [];
  p.context().on('page', (x) => opened.push(x.url()));
  p.on('request', (r) => { if (/example\.com/.test(r.url())) opened.push(r.url()); });
  const expectMessage = async (video, re) => {
    cam.karte(video);
    await p.click('#scannen');
    await p.waitForFunction((x) => new RegExp(x).test(document.getElementById('scanmeldung').textContent), re.source, { timeout: 8000 });
    assert.ok(await p.isVisible('#scan-abbrechen') && await p.isVisible('#scan-nummer'));
    await p.click('#scan-abbrechen');
  };
  await expectMessage('fremd', /Die Adresse wird nicht geöffnet/);
  await expectMessage('unbekannte-karte', /M01-0099 steht nicht im Katalog/);
  for (let i = 0; i < 5; i++) await expectMessage('zwei-karten', /Mehrere Codes/);
  cam.karte('zwei-karten'); await p.click('#scannen'); await p.waitForTimeout(5000);
  assert.ok(await p.isVisible('#scan-abbrechen'), 'keine der beiden Karten startet zufällig'); await p.click('#scan-abbrechen');
  await expectMessage('unlesbar', /nicht lesbar/);
  cam.karte('unlesbar'); await p.click('#scannen'); await p.waitForTimeout(2000);
  assert.ok(await p.isVisible('#scan-nummer'));
  await p.click('#scan-nummer'); await byNumber(p, '5'); await p.phase('laeuft');
  assert.equal(await label(p), 'Karte M01-0005');
  cam.karte('eine-im-rahmen'); await p.click('#naechste'); await p.phase('laeuft');
  assert.equal(await label(p), 'Karte M01-0003', 'nur der Code im Rahmen zählt');
  cam.karte('unscharf'); await p.click('#naechste'); await p.phase('laeuft');
  assert.equal(await label(p), 'Karte M01-0006', 'unscharfes Bild');
  assert.deepEqual(opened, []); assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('verweigerte Kamera erklärt die Freigabe und bietet die Handeingabe an', async () => {
  const c = await browserMitKamera({ permission: false });
  const p = await handy(c.browser, s.url);
  await p.click('#scannen');
  await p.waitForSelector('#kf-titel:visible');
  assert.equal(await p.textContent('#kf-titel'), 'Kamera ist gesperrt');
  assert.match(await p.textContent('#kf-schritte'), /iPhone/);
  await p.click('[data-ansicht="kamera-fehler"] [data-gehe="nummer"]');
  await p.fill('#nummer-feld', '99'); await p.press('#nummer-feld', 'Enter');
  assert.match(await p.textContent('#nummer-fehler'), /steht nicht im Katalog/);
  await byNumber(p, 'M01-0012'); await p.phase('laeuft');
  await c.browser.close();
});

test('Abbrechen während des Kamerastarts lässt keinen Zugriff hängen', async () => {
  const p = await handy(cam.browser, s.url);
  await p.evaluate(() => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.tracks = [];
    navigator.mediaDevices.getUserMedia = async (c) => { await new Promise((r) => setTimeout(r, 600)); const m = await real(c); tracks.push(...m.getTracks()); return m; };
  });
  await p.click('#scannen'); await p.click('#scan-abbrechen'); await p.waitForTimeout(1500);
  assert.deepEqual(await p.evaluate(() => tracks.map((x) => x.readyState)), ['ended']);
  await p.context().close();
});

/** Zweite Umgebung mit Ersatzquelle für Karte 1. */
async function withBackup() {
  const x = await site();
  const c = structuredClone(catalog);
  c.version = 2;
  c.sources.push({ ...c.sources[0], id: 'ersatz', videoId: 'ERSATZ00001', order: 2, start: 12 });
  x.write(c);
  return { ...x, catalog: c };
}

test('defekter Erstlink: alte und neue Karte spielen die Ersatzquelle', async () => {
  const b = await withBackup();
  for (const code of [100, 101, 150]) for (const card of ['alt-01', 'neu-01']) {
    const p = await handy(cam.browser, b.url, { yt: { [IDS[0]]: `err${code}` } });
    cam.karte(card); await p.click('#scannen'); await p.phase('laeuft');
    assert.equal(await label(p), 'Karte M01-0001');
    assert.deepEqual(await p.evaluate(() => __yt.log.filter((x) => x[0] === 'start').map((x) => x[1])), [IDS[0], 'ERSATZ00001']);
    assert.ok(await p.evaluate(() => __yt.players[0].t) >= 12, 'eigener Startpunkt der Ersatzquelle');
    await p.context().close();
  }
  b.close();
});

test('Ausfall aller Quellen: neutrale Meldung, keine Schleife, nächste Karte geht', async () => {
  const b = await withBackup();
  const p = await handy(cam.browser, b.url, { yt: { '*': 'err150', [IDS[1]]: 'ok' } });
  await byNumber(p, '1'); await p.phase('fehler');
  assert.equal(await p.textContent('#spiel-hilfe'), 'Für Karte M01-0001 ist gerade keine Musik verfügbar.');
  await assertSecret(p);
  await p.waitForTimeout(1500);
  assert.equal(await p.evaluate(() => __yt.log.filter((x) => x[0] === 'start').length), 2);
  assert.ok(await p.isVisible('#nochmal') && await p.isVisible('#andere-quelle') && await p.isVisible('#naechste'));
  await p.click('#nochmal'); await p.waitForFunction(() => __yt.log.filter((x) => x[0] === 'start').length === 4);
  await p.phase('fehler');
  cam.karte('neu-02'); await p.click('#naechste'); await p.phase('laeuft');
  await p.click('#naechste'); await p.click('#scan-abbrechen'); await p.click('#zu-einstellungen');
  await p.waitForFunction(() => /M01-0001/.test(document.getElementById('melde-text').textContent));
  await p.context().close(); b.close();
});

test('Verbindungsabbruch, Sperre des Players und Fehler 153 sind eigene Fälle ohne Defektmeldung', async () => {
  const p = await handy(cam.browser, s.url);
  await p.context().setOffline(true);
  await byNumber(p, '3'); await p.phase('fehler');
  assert.equal(await status(p), 'Keine Internetverbindung');
  await p.context().setOffline(false);
  await p.click('#nochmal'); await p.phase('laeuft');
  await p.context().close();

  const q = await handy(cam.browser, s.url, { api: 'gesperrt' });
  await byNumber(q, '3'); await q.phase('fehler');
  assert.equal(await status(q), 'YouTube ist nicht erreichbar');
  await q.context().close();

  const r = await handy(cam.browser, s.url, { yt: { '*': 'err153' } });
  await byNumber(r, '3'); await r.phase('fehler');
  assert.match(await r.textContent('#spiel-hilfe'), /Fehler 153/);
  await r.click('#naechste'); await r.click('#scan-abbrechen'); await r.click('#zu-einstellungen');
  await r.waitForFunction(() => /keine gemeldeten/.test(document.getElementById('melde-text').textContent));
  await r.context().close();
});

test('blockiertes Autoplay: Musik starten erscheint sofort und wirkt', async () => {
  const p = await handy(cam.browser, s.url, { yt: { '*': 'blockiert' } });
  await byNumber(p, '4'); await p.phase('blockiert');
  assert.ok(await p.isVisible('#musik-start'));
  await p.click('#musik-start'); await p.phase('laeuft');
  assert.ok(!await p.isVisible('#musik-start'));
  await p.context().close();
});

test('langsame Verbindung: Hilfe nach acht Sekunden, kein automatischer Wechsel', async () => {
  const b = await withBackup();
  const p = await handy(cam.browser, b.url, { yt: { [IDS[0]]: 'langsam' } });
  const t0 = Date.now();
  await byNumber(p, '1');
  await p.waitForSelector('#hilfe-knoepfe:visible', { timeout: 12000 });
  const waited = Date.now() - t0;
  assert.ok(waited > 7000 && waited < 10500, `${waited} ms`);
  assert.equal(await p.evaluate(() => __yt.log.filter((x) => x[0] === 'start').length), 1);
  await p.click('#andere-quelle'); await p.phase('laeuft');
  assert.equal(await p.evaluate(() => __yt.players[0].id), 'ERSATZ00001');
  await p.context().close(); b.close();
});

test('verspäteter Fehler einer alten Karte stört die neue nicht', async () => {
  const p = await handy(cam.browser, s.url, { yt: { [IDS[0]]: 'spaeterFehler' } });
  await byNumber(p, '1'); await p.phase('laeuft');
  cam.karte('leer'); await p.click('#naechste'); await p.click('#scan-nummer'); await byNumber(p, '2');
  await p.phase('laeuft'); await p.waitForTimeout(900);
  assert.equal(await label(p), 'Karte M01-0002');
  assert.equal(await p.getAttribute('[data-ansicht="spiel"]', 'data-phase'), 'laeuft');
  await p.context().close();
});

test('Zeitlimit, Pause, Weiter, Von vorn', async () => {
  const p = await handy(cam.browser, s.url, { settings: { mode: 'youtube', youtubeOk: true, cameraOk: true, limit: 15 } });
  await byNumber(p, '6'); await p.phase('laeuft');
  await p.waitForTimeout(3000); await p.click('#pause'); await p.phase('pause');
  const a = await p.textContent('#spiel-zeit'); await p.waitForTimeout(1500);
  assert.equal(await p.textContent('#spiel-zeit'), a, 'Pause zählt nicht');
  assert.equal(await p.textContent('#pause-text'), 'Weiter');
  await p.click('#pause'); await p.phase('laeuft');
  await p.click('#vonvorn'); assert.match(await p.textContent('#spiel-zeit'), /^[01] von 15/);
  const t0 = Date.now(); await p.phase('fertig', 20000);
  assert.ok(Math.abs(Date.now() - t0 - 15000) < 2500);
  assert.equal(await status(p), '15 Sekunden gespielt');
  assert.equal(await p.evaluate(() => __yt.players[0].state), 2);
  await p.context().close();
});

test('Lösung erst nach zwei Tipps, vor der nächsten Karte wieder weg', async () => {
  const p = await handy(cam.browser, s.url);
  await byNumber(p, '7'); await p.phase('laeuft');
  await p.click('#loesen'); await assertSecret(p);
  await p.click('#loesen'); assert.match(await p.textContent('#loesung'), /2012.*Augenbling.*Seeed/);
  cam.karte('leer'); await p.click('#naechste'); await assertSecret(p);
  await p.context().close();
});

test('Player erfüllt die sichtbaren Vorgaben von YouTube', async () => {
  for (const [width, height] of [[320, 568], [360, 640], [390, 780], [412, 915]]) {
    const p = await handy(cam.browser, s.url, { context: { viewport: { width, height } } });
    await byNumber(p, '1'); await p.phase('laeuft');
    const r = await p.evaluate(() => {
      const f = document.querySelector('#player iframe'), b = f.getBoundingClientRect(), hit = [];
      for (let x = b.left + 4; x < b.right; x += 20) for (let y = b.top + 4; y < b.bottom; y += 20) hit.push(document.elementFromPoint(x, y) === f);
      const small = [...document.querySelectorAll('button, .knopf, select, a.knopf')].filter((e) => e.offsetParent && (e.offsetWidth < 48 || e.offsetHeight < 48)).map((e) => e.id || e.textContent);
      return { w: b.width, h: b.height, top: b.top, bottom: b.bottom, free: hit.every(Boolean), small, next: document.getElementById('naechste').getBoundingClientRect().bottom <= innerHeight, wide: document.documentElement.scrollWidth <= innerWidth };
    });
    assert.ok(r.w >= 200 && r.h >= 200 && r.top >= 0 && r.bottom <= height, JSON.stringify(r));
    assert.ok(r.free, 'nichts liegt über dem Player'); assert.deepEqual(r.small, []); assert.ok(r.next, `Nächste Karte sichtbar bei ${width}×${height}`); assert.ok(r.wide);
    assert.equal(await p.evaluate(() => __yt.log[0][2]), s.url.slice(0, -1), 'Herkunft wird übergeben');
    await p.context().close();
  }
});

test('im Hintergrund pausiert YouTube', async () => {
  const p = await handy(cam.browser, s.url);
  await byNumber(p, '1'); await p.phase('laeuft');
  await p.evaluate(() => { Object.defineProperty(document, 'hidden', { get: () => true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await p.phase('pause');
  await p.context().close();
});

test('unbekanntes Video nur nach Bestätigung und ohne erfundene Lösung, nie im Modus „Alle raten mit“', async () => {
  const p = await handy(cam.browser, s.url);
  cam.karte('unbekanntes-video'); await p.click('#scannen');
  await p.waitForSelector('#frage-titel:visible');
  assert.equal(await p.evaluate(() => typeof __yt), 'undefined');
  await p.click('#frage-knoepfe >> text=Trotzdem abspielen'); await p.phase('laeuft');
  assert.equal(await label(p), 'Unbekanntes Video'); assert.ok(!await p.isVisible('#loesen'));
  await p.context().close();
  const q = await handy(cam.browser, s.url, { settings: lokal });
  await q.click('#scannen'); await q.waitForFunction(() => /gehört zu keiner Karte/.test(document.getElementById('scanmeldung').textContent));
  await q.context().close();
});

test('mehrdeutige Altkennung fragt nach der Kartennummer', async () => {
  const b = await withBackup();
  const c = structuredClone(b.catalog); c.cards[1].legacyVideoIds.push(IDS[0]); b.write(c);
  const p = await handy(cam.browser, b.url);
  cam.karte('alt-01'); await p.click('#scannen'); await p.waitForSelector('#frage-titel:visible');
  assert.equal(await p.textContent('#frage-titel'), 'Welche Karte ist es?'); await assertSecret(p);
  await p.click('#frage-knoepfe >> text=M01-0002'); await p.phase('laeuft');
  assert.equal(await label(p), 'Karte M01-0002');
  await p.context().close(); b.close();
});

// ------------------------------------------------------------------ Eigene Dateien

function wav(seconds, freq, title) {
  const rate = 8000, n = rate * seconds, b = Buffer.alloc(44 + n, 128);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40);
  for (let i = 0; i < n; i++) b[44 + i] = 128 + Math.round(60 * Math.sin((2 * Math.PI * freq * i) / rate));
  return { name: title, mimeType: 'audio/wav', buffer: b };
}

test('Alle raten mit: Zuordnung, Lückenprüfung, verdeckte Wiedergabe, Neustart, offline', async () => {
  const p = await handy(cam.browser, s.url, { settings: lokal });
  const external = []; p.on('request', (r) => { if (/youtube|google/.test(new URL(r.url()).hostname)) external.push(r.url()); });
  await p.waitForSelector('#start-luecke:visible');
  await p.click('#start-luecke');
  const names = ['M01-0001 Geheimer Titel.wav', 'mix1-m01-0002.wav', '03 - Noch geheimer.wav', 'ohne Nummer.wav'];
  await p.setInputFiles('#datei-wahl', names.map((n, i) => wav(40, 300 + i * 60, n)));
  await p.waitForSelector('#datei-vorschlag:visible');
  assert.deepEqual(await p.$$eval('#datei-vorschlag select', (l) => l.map((x) => x.value)), ['MIX1-M01-0001', 'MIX1-M01-0002', 'MIX1-M01-0003', '']);
  await p.selectOption('#datei-vorschlag li:nth-child(4) select', 'MIX1-M01-0003');
  assert.ok(await p.isDisabled('#datei-vorschlag .haupt'), 'doppelte Zuordnung gesperrt');
  await p.selectOption('#datei-vorschlag li:nth-child(4) select', 'MIX1-M01-0004');
  await p.click('#datei-vorschlag .haupt');
  await p.waitForFunction(() => /^4 von 12/.test(document.getElementById('datei-stand').textContent));
  await assertSecret(p, ['Geheimer Titel', 'ohne Nummer']);
  await p.click('[data-ansicht="dateien"] [data-gehe="start"]');
  await p.waitForFunction(() => /8 Karten/.test(document.getElementById('start-luecke').textContent) && !document.getElementById('start-luecke').hidden);

  cam.karte('alt-01'); await p.click('#scannen'); await p.phase('laeuft');
  await p.waitForFunction(() => document.getElementById('ton').currentTime > 1);
  assert.equal(await label(p), 'Karte M01-0001'); assert.ok(!await p.isVisible('#player'));
  await assertSecret(p, ['Geheimer Titel']);
  assert.deepEqual(await p.evaluate(() => [navigator.mediaSession.metadata.title, navigator.mediaSession.metadata.artist]), ['Mixtape', 'Verdeckte Karte']);

  cam.karte('neu-02'); await p.click('#naechste'); await p.phase('laeuft');
  assert.equal(await label(p), 'Karte M01-0002');
  await p.click('#pause'); await p.phase('pause'); await p.click('#pause'); await p.phase('laeuft');

  cam.karte('neu-05'); await p.click('#naechste'); await p.waitForSelector('#frage-titel:visible');
  assert.match(await p.textContent('#frage-text'), /keine Audiodatei/);
  assert.ok(await p.isVisible('text=Karte überspringen'));
  await p.setInputFiles('#frage-knoepfe input', wav(5, 500, 'Nachgereicht.wav')); await p.phase('laeuft');
  await assertSecret(p, ['Nachgereicht']);
  await p.phase('ende');

  await p.waitForFunction(() => navigator.serviceWorker.controller);
  await p.context().setOffline(true);
  await p.reload(); await p.waitForSelector('html[data-bereit]');
  assert.match(await p.textContent('#katalog-stand'), /möglicherweise veraltet/);
  await byNumber(p, '2'); await p.phase('laeuft');
  await p.waitForFunction(() => document.getElementById('ton').currentTime > 0.5);
  assert.deepEqual(external, []);
  await p.context().close();
});

test('fehlende Datei: Musikquelle lässt sich von dort bewusst auf YouTube umstellen', async () => {
  const p = await handy(cam.browser, s.url, { settings: { mode: 'lokal', cameraOk: true } });
  await byNumber(p, '7'); await p.waitForSelector('#frage-titel:visible');
  assert.match(await p.textContent('#frage-text'), /Alle raten mit/);
  await p.click('#frage-knoepfe >> text=Musikquelle ändern');
  assert.equal(await p.evaluate(() => typeof YT), 'undefined', 'kein ungefragter Wechsel');
  await p.click('text=YouTube mit Spielleitung >> visible=true'); await p.click('#youtube-ja');
  assert.match(await p.textContent('#start-modus'), /YouTube mit Spielleitung/);
  await byNumber(p, '7'); await p.phase('laeuft');
  assert.equal(await label(p), 'Karte M01-0007');
  await p.context().close();
});

test('Testton ist als solcher beschriftet und meldet keine Quelle als abspielbar', async () => {
  const p = await handy(cam.browser, s.url, { settings: { ...lokal, testTone: true } });
  await byNumber(p, '1'); await p.phase('laeuft');
  assert.equal(await status(p), 'Testton läuft'); assert.match(await label(p), /Testton statt Musik/);
  await p.waitForTimeout(3600);
  assert.equal(await p.evaluate(() => new Promise((ok) => { const r = indexedDB.open('mixtape'); r.onsuccess = () => { const q = r.result.transaction('reports').objectStore('reports').count(); q.onsuccess = () => ok(q.result); }; })), 0);
  await p.context().close();
});

test('blockierter Start bei eigenen Dateien und nicht lesbare Datei', async () => {
  const p = await handy(cam.browser, s.url, { settings: { ...lokal, testTone: true } });
  await p.evaluate(() => { const real = HTMLMediaElement.prototype.play; let n = 0; HTMLMediaElement.prototype.play = function () { return this.src.startsWith('blob:') && n++ === 0 ? Promise.reject(new DOMException('x', 'NotAllowedError')) : real.call(this); }; });
  await byNumber(p, '1'); await p.phase('blockiert'); await p.click('#musik-start'); await p.phase('laeuft');
  await p.context().close();
  const q = await handy(cam.browser, s.url, { settings: lokal });
  await byNumber(q, '1'); await q.setInputFiles('#frage-knoepfe input', { name: 'kaputt.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('keine Musik') });
  await q.phase('fehler'); assert.equal(await status(q), 'Datei nicht abspielbar'); assert.ok(await q.isVisible('#datei-tausch'));
  await q.context().close();
});

// ------------------------------------------------------------------ Katalogverteilung

test('zweites Gerät bekommt neue Fassung beim nächsten Start, Runde bleibt ungestört, Rückkehr möglich', async () => {
  const b = await withBackup();
  const p = await handy(cam.browser, b.url);
  assert.equal(await p.textContent('#katalog-stand'), 'Katalog Version 2, aktuell');
  await byNumber(p, '1'); await p.phase('laeuft');
  const v3 = structuredClone(b.catalog); v3.version = 3; v3.songs[0].year = 1999; b.write(v3);
  await p.evaluate(() => dispatchEvent(new Event('online'))); await p.waitForTimeout(300);
  await p.click('#loesen'); await p.click('#loesen'); assert.match(await p.textContent('#loesung'), /2011/, 'laufende Runde unverändert');
  await p.reload(); await p.waitForSelector('html[data-bereit]');
  assert.equal(await p.textContent('#katalog-stand'), 'Katalog Version 3, aktuell');
  await byNumber(p, '1'); await p.phase('laeuft'); await p.click('#loesen'); await p.click('#loesen'); assert.match(await p.textContent('#loesung'), /1999/);
  b.write('{ kaputt'); await p.reload(); await p.waitForSelector('html[data-bereit]');
  assert.match(await p.textContent('#katalog-stand'), /Version 3, möglicherweise veraltet/);
  b.write(b.catalog); await p.reload(); await p.waitForSelector('html[data-bereit]');
  assert.equal(await p.textContent('#katalog-stand'), 'Katalog Version 2, aktuell', 'frühere Fassung wiederhergestellt');
  await p.context().close(); b.close();
});

test('der Webserver nimmt keine Schreibzugriffe an', async () => {
  for (const method of ['PUT', 'POST', 'DELETE', 'PATCH']) assert.equal((await fetch(`${s.url}katalog/katalog.json`, { method, body: method === 'DELETE' ? undefined : '{}' })).status, 405);
  assert.equal((await fetch(`${s.url}..%2f..%2fetc/passwd`)).status >= 400, true);
});

test('App ist installierbar vorbereitet: Manifest, Symbole, Service Worker', async () => {
  const p = await handy(cam.browser, s.url);
  const m = await (await fetch(`${s.url}manifest.webmanifest`)).json();
  assert.equal(m.display, 'standalone');
  for (const i of m.icons) assert.equal((await fetch(s.url + i.src)).status, 200);
  await p.waitForFunction(() => navigator.serviceWorker.controller);
  const cdp = await p.context().newCDPSession(p);
  const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
  assert.deepEqual(installabilityErrors.filter((e) => e.errorId !== 'in-incognito'), []);
  await p.context().close();
});

test('neue App-Version wartet, bis keine Runde läuft, und gilt beim nächsten Start', async () => {
  const x = await site();
  const p = await handy(cam.browser, x.url);
  const stand = async () => { await p.click('#zu-einstellungen'); const t = await p.textContent('#app-version'); await p.click('[data-ansicht="einstellungen"] [data-gehe="start"]'); return t; };
  await p.waitForFunction(() => navigator.serviceWorker.controller);
  const before = await stand(), old = before.replace('App-Stand ', '');
  for (const f of ['sw.js', 'js/version.js']) fs.writeFileSync(path.join(x.dir, f), fs.readFileSync(path.join(x.dir, f), 'utf8').replace(old, 'neuerstand'));
  await byNumber(p, '1'); await p.phase('laeuft');
  await p.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update()));
  await p.waitForFunction(() => navigator.serviceWorker.getRegistration().then((r) => !!r.waiting));
  await p.waitForTimeout(500);
  assert.equal(await p.getAttribute('[data-ansicht="spiel"]', 'data-phase'), 'laeuft', 'Runde läuft weiter');
  // App schließen und neu öffnen. Ein Neuladen im selben Tab reicht Chromium nicht immer.
  const ctx = p.context(); await p.close();
  const q = await ctx.newPage(); await q.goto(x.url);
  await q.waitForFunction(() => document.documentElement.dataset.stand === 'neuerstand', null, { timeout: 15000 });
  assert.match(await q.textContent('#katalog-stand'), /Version 1/);
  await ctx.close(); x.close();
});

test('App-Update lädt nicht neu, wenn direkt nach dem Start schon eine Runde begonnen hat', async () => {
  const x = await site();
  const p = await handy(cam.browser, x.url);
  await p.waitForFunction(() => navigator.serviceWorker.controller);
  const old = /'(.*)'/.exec(fs.readFileSync(path.join(x.dir, 'js/version.js'), 'utf8'))[1];
  for (const f of ['sw.js', 'js/version.js']) fs.writeFileSync(path.join(x.dir, f), fs.readFileSync(path.join(x.dir, f), 'utf8').replace(old, 'neuerstand'));
  await p.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update()));
  await p.waitForFunction(() => navigator.serviceWorker.getRegistration().then((r) => !!r.waiting));
  await p.addInitScript(() => { // Umschalten künstlich verzögern, damit die Runde sicher vorher beginnt
    const real = ServiceWorker.prototype.postMessage;
    ServiceWorker.prototype.postMessage = function (m) { setTimeout(() => real.call(this, m), 1500); };
  });
  await p.reload(); await byNumber(p, '2'); await p.phase('laeuft');
  await p.waitForFunction(() => navigator.serviceWorker.getRegistration().then((r) => !r.waiting));
  await p.waitForTimeout(1200);
  assert.equal(await p.getAttribute('[data-ansicht="spiel"]', 'data-phase'), 'laeuft', 'Runde läuft weiter');
  await p.context().close(); x.close();
});

test('läuft auch in einem Unterordner wie bei GitHub Pages', async () => {
  const x = await site({ unterordner: 'mixtape' });
  const p = await handy(cam.browser, x.url);
  assert.equal(await p.textContent('#katalog-stand'), 'Katalog Version 1, aktuell');
  await p.waitForFunction(() => navigator.serviceWorker.controller);
  cam.karte('neu-08'); await p.click('#scannen'); await p.phase('laeuft');
  await p.context().setOffline(true); await p.goto(x.url); await p.waitForSelector('html[data-bereit]');
  assert.match(await p.textContent('#katalog-stand'), /möglicherweise veraltet/);
  assert.deepEqual(p.errors.filter((e) => !/ERR_INTERNET_DISCONNECTED/.test(e)), []);
  await p.context().close(); x.close();
});
