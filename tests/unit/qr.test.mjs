import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeQR } from '../../public/js/core/qr-encode.js';
import { decodeGray, decodeMatrix } from '../../public/js/core/qr-decode.js';
import { Confirm, pickCode } from '../../public/js/scan/auswahl.js';

/** Zeichnet Codes perspektivisch verzerrt in ein Graustufenbild. */
function render(items, w = 640, h = 640) {
  const g = new Uint8Array(w * h).fill(110);
  for (const { text, x, y, size, angle = 0, tilt = 0, level = 'Q' } of items) {
    const q = encodeQR(text, { level }), n = q.size + 8, c = Math.cos(-angle), s = Math.sin(-angle);
    for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) {
      const k = 1 / (1 + tilt * ((px - x) / size)), dx = (px - x) * k, dy = (py - y) * k;
      const u = Math.floor(((dx * c - dy * s) / size + 0.5) * n), v = Math.floor(((dx * s + dy * c) / size + 0.5) * n);
      if (u >= 0 && v >= 0 && u < n && v < n) g[py * w + px] = q.modules[v - 4]?.[u - 4] ? 35 : 225;
    }
  }
  return g;
}

test('Codes überstehen Kodierung und Fehlerkorrektur', () => {
  for (const [t, level] of [['MIX1-M01-0001', 'Q'], ['https://www.youtube.com/watch?v=F3bF-iNHxxE', 'M'], ['Grüße ’54', 'L'], ['0123456789', 'H'], ['A'.repeat(300), 'M']]) {
    const q = encodeQR(t, { level }), m = q.modules.map((r) => Uint8Array.from(r, Number));
    assert.equal(decodeMatrix(m).text, t);
    m[10][10] ^= 1; m[12][11] ^= 1; // zwei beschädigte Module
    assert.equal(decodeMatrix(m).text, t);
  }
  assert.equal(encodeQR('MIX1-M01-0001', { level: 'Q' }).version, 1, 'kleinste Größe, also große Module');
});

test('alle zwölf neuen Codes und alten Links lesen sich gedreht und gekippt', () => {
  const ids = 'xAgv1mAyxr8 gOUpBDSeWlA 5qZQEq_C3vc JnYr3wlVF08 CwYZOdrM52M Jp1WLIB9bMU 5YIIqRFYX5w x_GqgW94eSg F3bF-iNHxxE NxxjLD2pmlk tqxRidAWER8 K1FlAphL2p8'.split(' ');
  ids.forEach((id, i) => {
    for (const text of [`MIX1-M01-${String(i + 1).padStart(4, '0')}`, `https://www.youtube.com/watch?v=${id}`]) {
      const g = render([{ text, x: 320, y: 310, size: 420, angle: i * 0.52, tilt: i % 2 ? 0.18 : -0.15 }]);
      assert.deepEqual(decodeGray(g, 640, 640).map((c) => c.text), [text]);
    }
  });
});

test('zwei Codes im Bild werden beide gefunden, leere Bilder ergeben nichts', () => {
  const g = render([{ text: 'MIX1-M01-0001', x: 170, y: 320, size: 250 }, { text: 'MIX1-M01-0002', x: 470, y: 320, size: 250, angle: 0.2 }]);
  assert.deepEqual(decodeGray(g, 640, 640).map((c) => c.text).sort(), ['MIX1-M01-0001', 'MIX1-M01-0002']);
  assert.deepEqual(decodeGray(new Uint8Array(640 * 640).fill(128), 640, 640), []);
  const noise = Uint8Array.from({ length: 640 * 640 }, (_, i) => (Math.sin(i * 12.9898) * 43758.5453 - Math.floor(Math.sin(i * 12.9898) * 43758.5453)) * 255);
  assert.deepEqual(decodeGray(noise, 640, 640), []);
});

test('nur der eindeutig im Rahmen liegende Code zählt', () => {
  const box = (text, x, y, s) => ({ text, corners: [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }] });
  const f = { x: 100, y: 100, w: 200, h: 200 };
  assert.equal(pickCode([], f).status, 'nichts');
  assert.equal(pickCode([box('a', 120, 120, 100)], f).code.text, 'a');
  assert.equal(pickCode([box('a', 60, 110, 180)], f).status, 'treffer', 'einziger Code, Mitte im Rahmen');
  assert.equal(pickCode([box('a', 0, 0, 80)], f).status, 'mitte');
  assert.equal(pickCode([box('a', 120, 120, 100), box('b', 280, 280, 100)], f).code.text, 'a');
  assert.equal(pickCode([box('a', 110, 110, 60), box('b', 210, 210, 60)], f).status, 'mehrere');
  assert.equal(pickCode([box('a', 50, 110, 120), box('b', 230, 110, 120)], f).status, 'mehrere');
});

test('ein Treffer braucht zwei gleiche Bilder, nach mehreren Codes fünf', () => {
  const c = new Confirm(), hit = { status: 'treffer', text: 'a' };
  assert.equal(c.add(hit, 0), false); assert.equal(c.add(hit, 80), true);
  c.reset();
  assert.equal(c.add({ status: 'mehrere' }, 0), false);
  assert.deepEqual([1, 2, 3, 4, 5].map((i) => c.add(hit, i * 80)), [false, false, false, false, true]);
  c.reset(); c.add(hit, 0); assert.equal(c.add({ status: 'treffer', text: 'b' }, 80), false, 'wechselnder Inhalt zählt nicht');
});

test('unlesbare Nachbarcodes werden bemerkt, einzelne Karten nicht verfälscht', () => {
  const g = render([{ text: 'MIX1-M01-0001', x: 170, y: 320, size: 250 }, { text: 'MIX1-M01-0002', x: 470, y: 320, size: 250 }]);
  for (let y = 290; y < 400; y++) g.fill(225, y * 640 + 475, y * 640 + 560); // zweiter Code beschädigt
  const all = decodeGray(g, 640, 640, { unread: true });
  assert.deepEqual(all.map((c) => c.text), ['MIX1-M01-0001', null]);
  assert.equal(pickCode(all, { x: 20, y: 20, w: 600, h: 600 }).status, 'mehrere');
  for (let a = 0; a < 6.28; a += 0.4) for (const text of ['MIX1-M01-0007', 'https://www.youtube.com/watch?v=F3bF-iNHxxE'])
    assert.equal(decodeGray(render([{ text, x: 320, y: 320, size: 380, angle: a, tilt: 0.15 }]), 640, 640, { unread: true }).length, 1);
});
