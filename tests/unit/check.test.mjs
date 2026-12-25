import test from 'node:test';
import assert from 'node:assert/strict';
import { fitName } from '../../public/js/core/print.js';
import { checkCards, probe, stateHere } from '../../public/js/play/check.js';

/** Player, der je Video ein festes Verhalten zeigt. Die Uhr läuft nur über sleep(). */
function lab(how) {
  let t = 0, cb = null, pos = 0, on = false; const log = [];
  const adapter = {
    load(q, c) { cb = c; pos = 0; on = false; log.push(q.videoId); const h = how[q.videoId] ?? 'ok'; queueMicrotask(() => { if (h === 'ok') { on = true; c.playing(); } else if (Array.isArray(h)) c.error(...h); else if (h === 'blockiert') c.blocked(); }); },
    time: () => pos, stop() { on = false; cb = null; },
  };
  return { log, adapter, now: () => t, sleep: async (ms) => { t += ms; if (on) pos += ms / 1000; await Promise.resolve(); } };
}
const cards = [1, 2, 3].map((n) => ({ code: `MIX1-T1-000${n}`, n }));
const run = (how, src, more = {}) => { const l = lab(how), reported = []; return checkCards(cards, { ...l, sourcesOf: (k) => src[k.n].map((videoId) => ({ videoId })), report: async (r) => reported.push([r.code.slice(-1), r.source.videoId, r.status]), ...more }).then((sum) => ({ sum, reported, log: l.log })); };

test('Kartencheck: Ersatzquelle zählt, gesperrt und unklar werden getrennt', async () => {
  const { sum, reported, log } = await run({ b1: ['quelle', 150], c1: 'still' }, { 1: ['a1', 'a2'], 2: ['b1', 'b2'], 3: ['c1'] });
  assert.deepEqual([sum.ok.length, sum.bad.length, sum.unclear, sum.stoppedBy], [2, 0, ['MIX1-T1-0003'], null]);
  assert.deepEqual(log, ['a1', 'b1', 'b2', 'c1'], 'nach der ersten laufenden Quelle ist Schluss');
  assert.deepEqual(reported, [['1', 'a1', 'abspielbar'], ['2', 'b1', 'gemeldet'], ['2', 'b2', 'abspielbar']], 'unklar wird nicht gemeldet');
});
test('Kartencheck: Netz, Fehler 153 und Blockade stoppen, ohne Karten als defekt zu werten', async () => {
  for (const [how, by] of [[['netz'], 'netz'], [['konfig', 153], 'konfig'], ['blockiert', 'blockiert']]) {
    const { sum, reported, log } = await run({ a1: how }, { 1: ['a1'], 2: ['b1'], 3: ['c1'] });
    assert.equal(sum.stoppedBy, by); assert.deepEqual([sum.bad.length, reported.length, log.length], [0, 0, 1]);
  }
  assert.equal((await run({}, { 1: ['a1'], 2: ['b1'], 3: ['c1'] }, { online: () => false })).sum.stoppedBy, 'offline');
});
test('Kartencheck: Lehnt YouTube alles ab, endet der Check ohne Defektmeldungen', async () => {
  const many = Array.from({ length: 20 }, (_, i) => ({ code: `MIX1-T1-${String(i + 1).padStart(4, '0')}`, n: i + 1 })), go = async (ok) => {
    const l = lab(Object.fromEntries(many.filter((k) => k.n !== ok).map((k) => [`v${k.n}`, ['quelle', 150]]))), reported = [];
    return { sum: await checkCards(many, { ...l, sourcesOf: (k) => [{ videoId: `v${k.n}` }], report: async (r) => reported.push(r.status) }), reported, tried: l.log.length };
  };
  const none = await go(0); assert.deepEqual([none.sum.stoppedBy, none.sum.bad.length, none.reported.length, none.tried], ['alles', 0, 0, 6]);
  const one = await go(4); assert.deepEqual([one.sum.stoppedBy, one.sum.ok.length, one.sum.bad.length, one.reported.length], [null, 1, 19, 20]);
});
test('Kartencheck: Abbruch stoppt den Player', async () => {
  const l = lab({ x: 'still' }); let n = 0;
  assert.equal((await probe(l.adapter, { videoId: 'x' }, { ...l, stopped: () => ++n > 3 })).result, 'abbruch');
});
test('Stand auf diesem Gerät: läuft, nicht spielbar oder offen', () => {
  const k = { code: 'A' }, q = [{ videoId: '1' }, { videoId: '2' }], m = (o) => new Map(Object.entries(o).map(([v, status]) => [`A|${v}`, { status }]));
  assert.equal(stateHere(k, q, m({})), 'open'); assert.equal(stateHere(k, q, m({ 1: 'gemeldet' })), 'open');
  assert.equal(stateHere(k, q, m({ 1: 'gemeldet', 2: 'gemeldet' })), 'bad'); assert.equal(stateHere(k, q, m({ 1: 'gemeldet', 2: 'abspielbar' })), 'ok'); assert.equal(stateHere(k, [], m({})), 'bad');
});
test('Editionsname passt neben die Kartennummer, notfalls in zwei Zeilen', () => {
  const font = { width: (t, s) => t.length * s * 0.19 };
  assert.deepEqual(fitName(font, '80er', 18).lines, ['80er']);
  for (const n of ['Party und Dance', 'Deutscher Hip-Hop', 'Lieder für den Weg nach Hause']) { const r = fitName(font, n, 18); assert.ok(r.lines.length <= 2 && r.lines.every((l) => font.width(l, r.size) <= 18), n); assert.equal(r.lines.join(' '), n); }
  assert.match(fitName(font, 'Eine Edition mit einem wirklich viel zu langen Namen für diese Karte', 18).lines[1], /…$/);
});
