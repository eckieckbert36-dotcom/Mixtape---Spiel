import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine, HELP_AFTER } from '../../public/js/play/engine.js';
import { errorKind } from '../../public/js/play/youtube.js';
import { codeFromFilename } from '../../public/js/play/dateien.js';
import { stripTags, testTone } from '../../public/js/play/audio.js';

function setup({ online = true, network = true } = {}) {
  const w = { t: 0, media: 0, online, loads: [], calls: [], reports: [], tick: null, last: null };
  const adapter = {
    needsNetwork: network,
    load: (s, cb) => { w.loads.push({ id: s.id, cb }); w.last = cb; w.media = s.start || 0; },
    play: () => w.calls.push('play'), pause: () => w.calls.push('pause'), seek: (t) => { w.media = t; w.calls.push(`seek ${t}`); }, stop: () => w.calls.push('stop'), time: () => w.media,
  };
  w.states = [];
  w.engine = new Engine({ onChange: (s) => w.states.push(s.phase), report: (r) => w.reports.push(`${r.source.id} ${r.status}`), online: () => w.online, now: () => w.t, every: (fn) => { w.tick = fn; return 1; }, clear: () => { w.tick = null; } });
  w.start = (ids = ['a'], limit = 30) => w.engine.start({ code: 'MIX1-M01-0001', sources: ids.map((id) => ({ id, start: 5 })), adapter, limit });
  w.run = (sec, playing = true) => { for (let i = 0; i < sec * 5; i++) { w.t += 200; if (playing) w.media += 0.2; w.tick?.(); } };
  Object.defineProperty(w, 'phase', { get: () => w.engine.state.phase });
  return w;
}

test('Status wechselt erst bei tatsächlicher Wiedergabe auf „läuft“', () => {
  const w = setup(); w.start();
  assert.equal(w.phase, 'laden');
  w.last.playing();
  assert.equal(w.phase, 'laeuft');
});

test('nur gespielte Zeit zählt, bei 30 Sekunden ist Schluss', () => {
  const w = setup(); w.start(); w.last.playing();
  w.run(10); w.last.buffering(); w.run(5, false); w.last.playing(); w.run(10);
  assert.ok(Math.abs(w.engine.state.played - 20) < 0.7, `gezählt: ${w.engine.state.played}`);
  w.engine.pause(); w.run(60, false); w.engine.resume(); w.last.playing(); w.media += 100; w.run(5);
  assert.ok(w.engine.state.played < 26, 'Pause und Sprung zählen nicht');
  w.run(6);
  assert.equal(w.phase, 'fertig');
  assert.ok(w.calls.includes('pause'));
  w.last.paused();
  assert.equal(w.phase, 'fertig');
  w.engine.resume(); w.last.playing();
  assert.equal(w.phase, 'laeuft');
  assert.ok(w.engine.state.played < 1);
});

test('ganzer Titel hat kein Limit, Von vorn springt zum Startpunkt', () => {
  const w = setup(); w.start(['a'], 0); w.last.playing(); w.run(90);
  assert.equal(w.phase, 'laeuft');
  w.engine.restart();
  assert.ok(w.calls.includes('seek 5'));
  assert.equal(w.engine.state.played, 0);
  w.last.ended();
  assert.equal(w.phase, 'ende');
});

test('Fehler 100, 101 und 150 schalten weiter, jede Quelle höchstens einmal', () => {
  for (const code of [100, 101, 150]) assert.equal(errorKind(code), 'quelle');
  assert.equal(errorKind(153), 'konfig'); assert.equal(errorKind(5), 'technik');
  const w = setup(); w.start(['a', 'b', 'c']);
  w.last.error('quelle', 100); w.last.error('quelle', 150);
  assert.deepEqual(w.loads.map((l) => l.id), ['a', 'b', 'c']);
  w.last.playing();
  assert.equal(w.phase, 'laeuft');
  w.engine.retry();
  w.last.error('quelle', 101); // c ist zuerst dran, danach die noch nicht versuchten
  w.last.error('quelle', 101); w.last.error('quelle', 101);
  assert.equal(w.phase, 'fehler'); assert.equal(w.engine.state.reason, 'keineQuelle');
  assert.equal(w.loads.length, 6);
  w.run(60);
  assert.equal(w.loads.length, 6, 'keine Endlosschleife');
  assert.deepEqual(new Set(w.reports), new Set(['a gemeldet', 'b gemeldet', 'c gemeldet']));
});

test('153, Netz- und Playerfehler melden die Karte nicht als defekt', () => {
  for (const [kind, reason] of [['konfig', 'konfig'], ['netz', 'netz'], ['technik', 'technik']]) {
    const w = setup(); w.start(['a', 'b']); w.last.error(kind, 153);
    assert.equal(w.engine.state.reason, reason); assert.equal(w.loads.length, 1); assert.deepEqual(w.reports, []);
  }
});

test('ohne Internet wird nichts geladen und nichts gemeldet', () => {
  const w = setup({ online: false }); w.start(['a', 'b']);
  assert.equal(w.engine.state.reason, 'offline'); assert.equal(w.loads.length, 0);
  w.online = true; w.engine.retry();
  assert.equal(w.loads.length, 1); assert.deepEqual(w.reports, []);
  const l = setup({ online: false, network: false }); l.start();
  assert.equal(l.phase, 'laden', 'eigene Dateien brauchen kein Internet');
});

test('nach acht Sekunden ohne Fortschritt gibt es Hilfe, aber keinen automatischen Wechsel', () => {
  const w = setup(); w.start(['a', 'b']);
  w.run(HELP_AFTER / 1000 - 0.4, false); assert.equal(w.engine.state.help, false);
  w.run(1, false); assert.equal(w.engine.state.help, true); assert.equal(w.engine.state.reason, 'langsam');
  w.run(60, false); assert.equal(w.loads.length, 1);
  w.engine.otherSource(); assert.equal(w.loads.at(-1).id, 'b'); assert.equal(w.engine.state.help, false);
  w.last.playing(); w.run(2); w.online = false; w.run(9, false);
  assert.equal(w.engine.state.help, true); assert.equal(w.engine.state.reason, 'offline');
});

test('blockierter Start wartet auf den Fingertipp', () => {
  const w = setup(); w.start(); w.last.blocked();
  assert.equal(w.phase, 'blockiert');
  w.run(30, false); assert.equal(w.engine.state.help, false);
  w.engine.resume(); assert.equal(w.calls.at(-1), 'play'); assert.equal(w.phase, 'laden');
  w.last.playing(); assert.equal(w.phase, 'laeuft');
  const v = setup(); v.start(); v.last.paused(); assert.equal(v.phase, 'blockiert', 'Pause vor dem ersten Ton zählt als blockiert');
});

test('verspätete Antworten älterer Karten und Quellen werden verworfen', () => {
  const w = setup(); w.start(['a', 'b']); const old = w.last;
  old.error('quelle', 150); old.playing(); old.error('quelle', 150);
  assert.equal(w.phase, 'laden'); assert.equal(w.engine.state.index, 1);
  const second = w.last; w.start(['x']); second.playing(); second.error('quelle', 100);
  assert.equal(w.phase, 'laden'); assert.equal(w.loads.at(-1).id, 'x');
  w.engine.stop(); w.last.playing(); assert.equal(w.phase, 'ruhe'); assert.equal(w.tick, null);
});

test('nach drei Sekunden Musik gilt die Quelle als zuletzt abspielbar', () => {
  const w = setup(); w.start(); w.last.playing(); w.run(2); assert.deepEqual(w.reports, []);
  w.run(10); assert.deepEqual(w.reports, ['a abspielbar']);
});

test('Kartencode aus Dateinamen', () => {
  const f = (n, e = ['M01', 'M02']) => { const r = codeFromFilename(n, e, 'M01'); return r && `${r.code} ${r.sure ? 'sicher' : 'vorschlag'}`; };
  assert.equal(f('MIX1-M01-0007.mp3'), 'MIX1-M01-0007 sicher');
  assert.equal(f('m02_12 Titel.m4a'), 'MIX1-M02-0012 sicher');
  assert.equal(f('Lied M01-0003 (live).flac'), 'MIX1-M01-0003 sicher');
  assert.equal(f('07 - Irgendwas.mp3'), 'MIX1-M01-0007 vorschlag');
  assert.equal(f('Irgendwas.mp3'), null);
  assert.equal(f('XM01-0003.mp3'), null);
});

test('Testton ist eine gültige WAV-Datei, ID3-Angaben werden entfernt', async () => {
  const wav = new Uint8Array(await testTone(3, 2).arrayBuffer());
  assert.equal(String.fromCharCode(...wav.subarray(0, 4)), 'RIFF'); assert.equal(wav.length, 44 + 16000);
  const text = (s) => [...s].map((x) => x.charCodeAt(0));
  const tag = [...text('ID3'), 3, 0, 0, 0, 0, 0, 20, ...text('TIT2 Geheimer Titel ')];
  const frames = [0xff, 0xfb, 0x90, 0, 1, 2, 3], v1 = [...text('TAG'), ...new Array(125).fill(65)];
  const out = new Uint8Array(await (await stripTags(new Blob([new Uint8Array([...tag, ...frames, ...v1])]))).arrayBuffer());
  assert.deepEqual([...out], frames);
  assert.equal((await stripTags(new Blob(['RIFFxxxxWAVE']))).size, 12);
});
