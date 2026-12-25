// QR-Code-Erkennung für Kamerabilder, ohne Fremdbibliothek.
// Findet mehrere Codes in einem Bild. Ablauf: Graustufen, lokale Schwelle,
// Suchmuster, Perspektive, Abtastung, Fehlerkorrektur (Reed-Solomon), Inhalt.
// Alles läuft auf dem Gerät. Eigenständige Umsetzung nach ISO/IEC 18004.

import {
  EXP, LOG, ALNUM, MASKS, ECC_PER_BLOCK, NUM_BLOCKS, totalCodewords, alignmentPositions,
  functionMask, formatInfo,
} from './qr-encode.js';

const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
const inv = (a) => EXP[255 - LOG[a]];
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// ---------------------------------------------------------------- Bildaufbereitung

export function toGray(rgba, w, h) {
  const g = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
  return g;
}

/** Lokale Schwelle in Blöcken: gleicht Schatten und Verläufe aus. */
function binarizeLocal(g, w, h) {
  const B = 8, bw = Math.ceil(w / B), bh = Math.ceil(h / B);
  const pts = new Float32Array(bw * bh);
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    let sum = 0, lo = 255, hi = 0, n = 0;
    const y1 = Math.min(h, by * B + B), x1 = Math.min(w, bx * B + B);
    for (let y = by * B; y < y1; y++) for (let x = bx * B; x < x1; x++) {
      const v = g[y * w + x];
      sum += v; n++;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    let avg = sum / n;
    if (hi - lo <= 24) {
      avg = lo / 2;
      if (by && bx) {
        const near = (pts[(by - 1) * bw + bx] + 2 * pts[by * bw + bx - 1] + pts[(by - 1) * bw + bx - 1]) / 4;
        if (lo < near) avg = near;
      }
    }
    pts[by * bw + bx] = avg;
  }
  const out = new Uint8Array(w * h);
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    let sum = 0, n = 0;
    for (let j = Math.max(0, by - 2); j <= Math.min(bh - 1, by + 2); j++)
      for (let i = Math.max(0, bx - 2); i <= Math.min(bw - 1, bx + 2); i++) { sum += pts[j * bw + i]; n++; }
    const t = sum / n;
    const y1 = Math.min(h, by * B + B), x1 = Math.min(w, bx * B + B);
    for (let y = by * B; y < y1; y++) for (let x = bx * B; x < x1; x++) out[y * w + x] = g[y * w + x] <= t ? 1 : 0;
  }
  return out;
}

/** Globale Schwelle nach Otsu, hilft bei unscharfen, gleichmäßig beleuchteten Bildern. */
function binarizeGlobal(g, w, h) {
  const hist = new Float64Array(256);
  for (const v of g) hist[v]++;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let wB = 0, sB = 0, best = -1, t = 127;
  for (let i = 0; i < 256; i++) {
    wB += hist[i];
    if (!wB) continue;
    const wF = g.length - wB;
    if (!wF) break;
    sB += i * hist[i];
    const d = sB / wB - (sum - sB) / wF;
    const v = wB * wF * d * d;
    if (v > best) { best = v; t = i; }
  }
  const out = new Uint8Array(w * h);
  for (let i = 0; i < g.length; i++) out[i] = g[i] <= t ? 1 : 0;
  return out;
}

function halve(g, w, h) {
  const W = w >> 1, H = h >> 1, o = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = 2 * y * w + 2 * x;
    o[y * W + x] = (g[i] + g[i + 1] + g[i + w] + g[i + w + 1]) >> 2;
  }
  return { g: o, w: W, h: H };
}

// ---------------------------------------------------------------- Suchmuster

function isFinder(c) {
  const total = c[0] + c[1] + c[2] + c[3] + c[4];
  if (total < 7 || !c[0] || !c[1] || !c[2] || !c[3] || !c[4]) return false;
  const m = total / 7, tol = m / 1.8;
  return Math.abs(m - c[0]) < tol && Math.abs(m - c[1]) < tol && Math.abs(3 * m - c[2]) < 3 * tol
    && Math.abs(m - c[3]) < tol && Math.abs(m - c[4]) < tol;
}

/** Prüft das Muster 1:1:3:1:1 entlang einer Richtung durch (x, y). */
function crossCheck(bits, w, h, x, y, dx, dy, limit) {
  const c = [0, 0, 0, 0, 0];
  const at = (k) => {
    const px = x + dx * k, py = y + dy * k;
    return px < 0 || py < 0 || px >= w || py >= h ? -1 : bits[py * w + px];
  };
  if (at(0) !== 1) return null;
  let k = 0;
  while (at(k) === 1) { c[2]++; k--; }
  while (at(k) === 0 && c[1] <= limit) { c[1]++; k--; }
  while (at(k) === 1 && c[0] <= limit) { c[0]++; k--; }
  let p = 1;
  let right = 0;
  while (at(p) === 1) { right++; p++; }
  c[2] += right;
  while (at(p) === 0 && c[3] <= limit) { c[3]++; p++; }
  while (at(p) === 1 && c[4] <= limit) { c[4]++; p++; }
  if (!isFinder(c)) return null;
  // Mitte des mittleren Blocks relativ zum Startpunkt
  return { offset: right - (c[2] - 1) / 2, total: c[0] + c[1] + c[2] + c[3] + c[4] };
}

function findFinders(bits, w, h) {
  const found = [];
  const step = h > 500 ? 2 : 1;
  for (let y = 1; y < h; y += step) {
    const c = [0, 0, 0, 0, 0];
    let state = 0;
    const row = y * w;
    const test = (end) => {
      if (!isFinder(c)) return;
      const total = c[0] + c[1] + c[2] + c[3] + c[4];
      let cx = Math.round(end - c[4] - c[3] - (c[2] + 1) / 2);
      const v = crossCheck(bits, w, h, cx, y, 0, 1, c[2] * 2);
      if (!v || v.total * 5 < total * 2 || v.total * 2 > total * 5) return;
      const cy = Math.round(y + v.offset);
      const hz = crossCheck(bits, w, h, cx, cy, 1, 0, c[2] * 2);
      if (!hz) return;
      cx += hz.offset;
      const dg = crossCheck(bits, w, h, Math.round(cx), cy, 1, 1, c[2] * 2)
        || crossCheck(bits, w, h, Math.round(cx), cy, 1, -1, c[2] * 2);
      if (!dg) return;
      const mod = (hz.total + v.total) / 14;
      const near = found.find((f) => Math.abs(f.x - cx) <= Math.max(2, mod * 1.5) && Math.abs(f.y - cy) <= Math.max(2, mod * 1.5));
      if (near) {
        near.x = (near.x * near.n + cx) / (near.n + 1);
        near.y = (near.y * near.n + y + v.offset) / (near.n + 1);
        near.m = (near.m * near.n + mod) / (near.n + 1);
        near.n++;
      } else found.push({ x: cx, y: y + v.offset, m: mod, n: 1 });
    };
    for (let x = 0; x < w; x++) {
      if (bits[row + x]) {
        if (state & 1) state++;
        c[state]++;
      } else if (!(state & 1)) {
        if (state === 4) {
          test(x);
          c[0] = c[2]; c[1] = c[3]; c[2] = c[4]; c[3] = 1; c[4] = 0;
          state = 3;
        } else if (state === 0 && c[0] === 0) {
          // führender heller Rand
        } else { state++; c[state]++; }
      } else c[state]++;
    }
    if (state === 4) test(w);
  }
  return found.map((f) => ({ x: f.x + 0.5, y: f.y + 0.5, m: f.m, n: f.n }));
}

// ---------------------------------------------------------------- Geometrie

/** Homographie, die vier Quellpunkte auf vier Zielpunkte abbildet. */
function homography(src, dst) {
  const A = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i], [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  for (let i = 0; i < 8; i++) {
    let p = i;
    for (let r = i + 1; r < 8; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    if (Math.abs(A[p][i]) < 1e-12) return null;
    [A[i], A[p]] = [A[p], A[i]];
    for (let r = 0; r < 8; r++) {
      if (r === i) continue;
      const f = A[r][i] / A[i][i];
      for (let c = i; c < 9; c++) A[r][c] -= f * A[i][c];
    }
  }
  const s = A.map((row, i) => row[8] / row[i]);
  return (x, y) => {
    const d = s[6] * x + s[7] * y + 1;
    return [(s[0] * x + s[1] * y + s[2]) / d, (s[3] * x + s[4] * y + s[5]) / d];
  };
}

/** Modulgröße aus dem Lauf schwarz-weiß-schwarz vom Zentrum eines Suchmusters. */
function moduleAlong(bits, w, h, from, to) {
  const len = dist(from, to);
  const run = (sx) => {
    const dx = ((to.x - from.x) / len) * sx, dy = ((to.y - from.y) / len) * sx;
    let state = 1, k = 0;
    for (; k < len; k += 0.5) {
      const x = Math.floor(from.x + dx * k), y = Math.floor(from.y + dy * k);
      if (x < 0 || y < 0 || x >= w || y >= h) return NaN;
      const b = bits[y * w + x];
      if (state === 1 && !b) state = 2;
      else if (state === 2 && b) state = 3;
      else if (state === 3 && !b) return k;
    }
    return NaN;
  };
  const a = run(1), b = run(-1);
  if (a && b) return (a + b) / 7;
  return (a || b) / 3.5;
}

function orderTriple(a, b, c) {
  const ab = dist(a, b), bc = dist(b, c), ac = dist(a, c);
  let tl, p, q;
  if (bc >= ab && bc >= ac) [tl, p, q] = [a, b, c];
  else if (ac >= ab && ac >= bc) [tl, p, q] = [b, a, c];
  else [tl, p, q] = [c, a, b];
  const cross = (p.x - tl.x) * (q.y - tl.y) - (p.y - tl.y) * (q.x - tl.x);
  return cross > 0 ? { tl, tr: p, bl: q } : { tl, tr: q, bl: p };
}

function tripleScore({ tl, tr, bl }) {
  const a = dist(tl, tr), b = dist(tl, bl), c = dist(tr, bl);
  const mMax = Math.max(tl.m, tr.m, bl.m), mMin = Math.min(tl.m, tr.m, bl.m);
  if (mMax / mMin > 1.8) return Infinity;
  if (Math.max(a, b) / Math.min(a, b) > 1.7) return Infinity;
  if (Math.min(a, b) < mMin * 10) return Infinity;
  const hyp = Math.abs(c / Math.hypot(a, b) - 1);
  if (hyp > 0.3) return Infinity;
  return hyp * 2 + Math.abs(a - b) / (a + b) + (mMax / mMin - 1);
}

// ---------------------------------------------------------------- Abtastung

function sampleGrid(bits, w, h, dim, map) {
  const m = Array.from({ length: dim }, () => new Uint8Array(dim));
  const off = [[0.5, 0.5], [0.32, 0.5], [0.68, 0.5], [0.5, 0.32], [0.5, 0.68]];
  for (let y = 0; y < dim; y++) for (let x = 0; x < dim; x++) {
    let dark = 0;
    for (const [ox, oy] of off) {
      const p = map(x + ox, y + oy);
      const px = Math.floor(p[0]), py = Math.floor(p[1]);
      if (px < 0 || py < 0 || px >= w || py >= h) { if (px < -4 || py < -4 || px > w + 4 || py > h + 4) return null; continue; }
      dark += bits[py * w + px];
    }
    m[y][x] = dark >= 3 ? 1 : 0;
  }
  return m;
}

/** Schnelle Vorprüfung einer Abbildung: Die Taktlinien müssen weitgehend stimmen. */
function timingFits(bits, w, h, dim, map) {
  let ok = 0, n = 0;
  for (let i = 8; i <= dim - 9; i++) for (const [a, b] of [[i, 6], [6, i]]) {
    const p = map(a + 0.5, b + 0.5), x = Math.floor(p[0]), y = Math.floor(p[1]);
    n++;
    if (x >= 0 && y >= 0 && x < w && y < h && bits[y * w + x] === (i % 2 === 0 ? 1 : 0)) ok++;
  }
  return ok >= n * 0.8;
}

/** Sucht das Ausrichtungsmuster rechts unten per Schablonenvergleich. */
function findAlignment(bits, w, h, est, ux, uy, reach) {
  let best = null, score = 21;
  const step = 0.34;
  for (let j = -reach; j <= reach; j += step) for (let i = -reach; i <= reach; i += step) {
    const cx = est[0] + ux[0] * i + uy[0] * j, cy = est[1] + ux[1] * i + uy[1] * j;
    let ok = 0;
    for (let b = -2; b <= 2 && ok >= 0; b++) for (let a = -2; a <= 2; a++) {
      const x = Math.floor(cx + ux[0] * a + uy[0] * b), y = Math.floor(cy + ux[1] * a + uy[1] * b);
      const want = Math.max(Math.abs(a), Math.abs(b)) !== 1 ? 1 : 0;
      if (x >= 0 && y >= 0 && x < w && y < h && bits[y * w + x] === want) ok++;
    }
    const s = ok - Math.hypot(i, j) * 0.05;
    if (s > score + 0.4) { score = s; best = { x: cx, y: cy, n: 1, sx: cx, sy: cy, ok }; }
    else if (best && ok === best.ok && Math.hypot(cx - best.x, cy - best.y) < 1.2 * Math.hypot(...ux)) {
      best.sx += cx; best.sy += cy; best.n++;
    }
  }
  return best ? { x: best.sx / best.n, y: best.sy / best.n } : null;
}

// Karten und Links brauchen höchstens Version 4 bis 6. Größere Codes kosten nur Zeit.
const MAX_VERSION = 14;
const MAX_MS = 120;

/**
 * Anteil korrekter Wechsel hell/dunkel auf den Taktlinien zwischen den
 * Suchmustern. Verwirft falsche Tripel und falsche Größen früh.
 */
function timingScore(bits, w, h, dim, tl, ux, uy) {
  let best = 0;
  // Die Taktlinie liegt drei Module neben der Verbindungslinie der Zentren.
  for (const shift of [0, 0.35, -0.35]) {
    let ok = 0, n = 0;
    for (let i = 8; i <= dim - 9; i++) {
      const want = i % 2 === 0 ? 1 : 0;
      for (const [a, b] of [[i - 3, 3], [3, i - 3]]) {
        const x = Math.floor(tl.x + ux[0] * (a + (a === 3 ? shift : 0)) + uy[0] * (b + (b === 3 ? shift : 0)));
        const y = Math.floor(tl.y + ux[1] * (a + (a === 3 ? shift : 0)) + uy[1] * (b + (b === 3 ? shift : 0)));
        n++;
        if (x >= 0 && y >= 0 && x < w && y < h && bits[y * w + x] === want) ok++;
      }
    }
    best = Math.max(best, ok / n);
  }
  return best;
}

/**
 * Kantenlänge aus der Zahl der Wechsel auf einer Taktlinie. Anders als Abstände
 * bleibt diese Zahl auch bei starker Schräglage gleich: Wechsel = Kantenlänge - 13.
 */
function dimFromTiming(bits, w, h, from, to, side, mod) {
  const a = [from.x + side[0] * 3 * (from.m / mod), from.y + side[1] * 3 * (from.m / mod)];
  const b = [to.x + side[0] * 3 * (to.m / mod), to.y + side[1] * 3 * (to.m / mod)];
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]), steps = Math.ceil(len * 2);
  let last = 1, run = 0, changes = 0, pending = 1;
  for (let i = 0; i <= steps; i++) {
    const x = Math.floor(a[0] + ((b[0] - a[0]) * i) / steps), y = Math.floor(a[1] + ((b[1] - a[1]) * i) / steps);
    if (x < 0 || y < 0 || x >= w || y >= h) return NaN;
    const v = bits[y * w + x];
    if (v === pending) run += len / steps; else { pending = v; run = len / steps; }
    if (pending !== last && run >= mod * 0.35) { last = pending; changes++; }
  }
  return changes + 13;
}

function tryTriple(bits, w, h, t) {
  const { tl, tr, bl } = t;
  const ms = [moduleAlong(bits, w, h, tl, tr), moduleAlong(bits, w, h, tr, tl), moduleAlong(bits, w, h, tl, bl), moduleAlong(bits, w, h, bl, tl)]
    .filter((v) => v > 0.8);
  if (!ms.length) return null;
  const mod = ms.reduce((a, b) => a + b, 0) / ms.length;
  const raw = (dist(tl, tr) + dist(tl, bl)) / 2 / mod + 7;
  const base = Math.max(21, Math.min(177, Math.round((raw - 17) / 4) * 4 + 17));
  const mAvg = (tl.m + tr.m + bl.m) / 3;
  const unit = (p, q) => [((q.x - p.x) / dist(p, q)) * mod, ((q.y - p.y) / dist(p, q)) * mod];
  const counted = [dimFromTiming(bits, w, h, tl, tr, unit(tl, bl), mAvg), dimFromTiming(bits, w, h, tl, bl, unit(tl, tr), mAvg)]
    .filter((d) => d >= 20 && d <= 178).map((d) => Math.round((d - 17) / 4) * 4 + 17);
  const dims = [...new Set([...counted, base, raw > base ? base + 4 : base - 4, raw > base ? base - 4 : base + 4])].filter((d) => d >= 21 && d <= 177);

  for (const dim of dims) {
    const version = (dim - 17) / 4;
    if (version > MAX_VERSION) continue;
    const span = dim - 7;
    const ux = [(tr.x - tl.x) / span, (tr.y - tl.y) / span];
    const uy = [(bl.x - tl.x) / span, (bl.y - tl.y) / span];
    if (!counted.includes(dim) && timingScore(bits, w, h, dim, tl, ux, uy) < 0.68) continue;
    const src3 = [[3.5, 3.5], [dim - 3.5, 3.5], [3.5, dim - 3.5]];
    const dst3 = [[tl.x, tl.y], [tr.x, tr.y], [bl.x, bl.y]];
    const attempt = (sx, sy, px, py) => {
      const map = homography([...src3, [sx, sy]], [...dst3, [px, py]]);
      if (!map || !timingFits(bits, w, h, dim, map)) return null;
      const grid = sampleGrid(bits, w, h, dim, map);
      if (!grid) return null;
      const res = decodeMatrix(grid);
      if (!res) return null;
      const P = ([x, y]) => ({ x, y });
      return { ...res, corners: [P(map(0, 0)), P(map(dim, 0)), P(map(dim, dim)), P(map(0, dim))] };
    };
    if (version >= 2) {
      const a = alignmentPositions(version).at(-1) + 0.5; // Mitte des Ausrichtungsmusters
      const k = a - 3.5;
      const est = [tl.x + ux[0] * k + uy[0] * k, tl.y + ux[1] * k + uy[1] * k];
      for (const reach of [2.5, 5]) {
        const hit = findAlignment(bits, w, h, est, ux, uy, reach);
        if (hit) { const r = attempt(a, a, hit.x, hit.y); if (r) return r; }
      }
    }
    // Ohne Ausrichtungsmuster: rechte untere Ecke schätzen und um den Schätzwert variieren.
    const e = dim - 3.5, k = dim - 7;
    const est = [tl.x + ux[0] * k + uy[0] * k, tl.y + ux[1] * k + uy[1] * k];
    const reach = version === 1 ? 5 : 2;
    const offsets = [];
    for (let j = -reach; j <= reach; j++) for (let i = -reach; i <= reach; i++) offsets.push([i * 0.75, j * 0.75]);
    offsets.sort((p, q) => Math.hypot(...p) - Math.hypot(...q));
    for (const [i, j] of offsets) {
      const r = attempt(e, e, est[0] + ux[0] * i + uy[0] * j, est[1] + ux[1] * i + uy[1] * j);
      if (r) return r;
    }
  }
  return null;
}

// ---------------------------------------------------------------- Dekodierung der Matrix

const FORMATS = [];
for (let l = 0; l < 4; l++) for (let m = 0; m < 8; m++) FORMATS.push({ level: l, mask: m, bits: formatInfo(l, m) });
const popcount = (v) => { let n = 0; for (; v; v &= v - 1) n++; return n; };

function readFormat(m) {
  const n = m.length;
  let a = 0, b = 0;
  const get = (x, y) => m[y][x];
  for (let i = 0; i <= 5; i++) a |= get(8, i) << i;
  a |= get(8, 7) << 6; a |= get(8, 8) << 7; a |= get(7, 8) << 8;
  for (let i = 9; i < 15; i++) a |= get(14 - i, 8) << i;
  for (let i = 0; i < 8; i++) b |= get(n - 1 - i, 8) << i;
  for (let i = 8; i < 15; i++) b |= get(8, n - 15 + i) << i;
  let best = null, d = 4;
  for (const f of FORMATS) for (const v of [a, b]) {
    const e = popcount(f.bits ^ v);
    if (e < d) { d = e; best = f; }
  }
  return best;
}

/** Dekodiert eine Modulmatrix (0/1). Gibt null zurück, wenn sie nicht lesbar ist. */
export function decodeMatrix(m) {
  const r = decodeOriented(m);
  if (r) return r;
  // Gespiegelte Darstellung, etwa durch Frontkameras
  const n = m.length;
  const t = Array.from({ length: n }, (_, y) => Uint8Array.from({ length: n }, (_, x) => m[x][y]));
  return decodeOriented(t);
}

function decodeOriented(m) {
  const size = m.length, version = (size - 17) / 4;
  if (!Number.isInteger(version) || version < 1 || version > 40) return null;
  const fmt = readFormat(m);
  if (!fmt) return null;
  const fn = functionMask(version), mask = MASKS[fmt.mask];
  const total = totalCodewords(version);
  const raw = new Uint8Array(total);
  let bit = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) {
      const x = right - j, y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
      if (!fn[y][x] && bit < total * 8) {
        if (m[y][x] ^ (mask(x, y) ? 1 : 0)) raw[bit >> 3] |= 0x80 >> (bit & 7);
        bit++;
      }
    }
  }
  const blocks = NUM_BLOCKS[fmt.level][version], ecc = ECC_PER_BLOCK[fmt.level][version];
  const shortBlocks = blocks - (total % blocks), shortLen = Math.floor(total / blocks);
  const parts = Array.from({ length: blocks }, (_, i) => new Uint8Array(shortLen + (i < shortBlocks ? 0 : 1)));
  let k = 0;
  for (let i = 0; i <= shortLen - ecc; i++) for (const p of parts) if (i < p.length - ecc) p[i] = raw[k++];
  for (let i = 0; i < ecc; i++) for (const p of parts) p[p.length - ecc + i] = raw[k++];
  const data = [];
  for (const p of parts) {
    if (!correct(p, ecc)) return null;
    for (let i = 0; i < p.length - ecc; i++) data.push(p[i]);
  }
  const text = parseSegments(data, version);
  return text === null ? null : { text, version, level: 'LMQH'[fmt.level] };
}

/** Reed-Solomon-Korrektur (Berlekamp-Massey, Chien, Forney), arbeitet direkt im Block. */
function correct(block, ecc) {
  const n = block.length;
  const syn = new Uint8Array(ecc);
  let bad = false;
  for (let i = 0; i < ecc; i++) {
    let s = 0;
    for (let j = 0; j < n; j++) s = mul(s, EXP[i]) ^ block[j];
    syn[i] = s;
    if (s) bad = true;
  }
  if (!bad) return true;
  let C = [1], B = [1], L = 0, m = 1, b = 1;
  for (let i = 0; i < ecc; i++) {
    let d = syn[i];
    for (let j = 1; j <= L; j++) d ^= mul(C[j] || 0, syn[i - j]);
    if (!d) { m++; continue; }
    const T = C.slice(), f = mul(d, inv(b));
    for (let j = 0; j < B.length; j++) C[j + m] = (C[j + m] || 0) ^ mul(f, B[j]);
    for (let j = 0; j < C.length; j++) C[j] = C[j] || 0;
    if (2 * L <= i) { L = i + 1 - L; B = T; b = d; m = 1; } else m++;
  }
  if (L * 2 > ecc) return false;
  const omega = new Uint8Array(ecc);
  for (let i = 0; i < ecc; i++) for (let j = 0; j <= i && j < C.length; j++) omega[i] ^= mul(C[j], syn[i - j]);
  let count = 0;
  for (let p = 0; p < n; p++) {
    const xi = EXP[(255 - p) % 255]; // Kehrwert der Fehlerstelle
    let v = 0;
    for (let j = C.length - 1; j >= 0; j--) v = mul(v, xi) ^ C[j];
    if (v) continue;
    let num = 0;
    for (let j = ecc - 1; j >= 0; j--) num = mul(num, xi) ^ omega[j];
    let den = 0;
    for (let j = 1; j < C.length; j += 2) den ^= mul(C[j], EXP[(LOG[xi] * (j - 1)) % 255]);
    if (!den) return false;
    block[n - 1 - p] ^= mul(EXP[p % 255], mul(num, inv(den)));
    count++;
  }
  if (count !== L) return false;
  for (let i = 0; i < ecc; i++) {
    let s = 0;
    for (let j = 0; j < n; j++) s = mul(s, EXP[i]) ^ block[j];
    if (s) return false;
  }
  return true;
}

function parseSegments(data, version) {
  let pos = 0, latin1 = false;
  const left = () => data.length * 8 - pos;
  const read = (n) => {
    let v = 0;
    for (let i = 0; i < n; i++, pos++) v = (v << 1) | ((data[pos >> 3] >> (7 - (pos & 7))) & 1);
    return v;
  };
  const size = (a, b, c) => (version <= 9 ? a : version <= 26 ? b : c);
  let out = '';
  while (left() >= 4) {
    const mode = read(4);
    if (mode === 0) break;
    if (mode === 1) {
      let n = read(size(10, 12, 14));
      while (n > 0) {
        const d = Math.min(3, n);
        if (left() < d * 3 + 1) return null;
        const v = read(d * 3 + 1);
        if (v >= 10 ** d) return null;
        out += String(v).padStart(d, '0');
        n -= d;
      }
    } else if (mode === 2) {
      let n = read(size(9, 11, 13));
      while (n > 0) {
        if (n >= 2) {
          if (left() < 11) return null;
          const v = read(11);
          if (v >= 2025) return null;
          out += ALNUM[Math.floor(v / 45)] + ALNUM[v % 45];
          n -= 2;
        } else {
          if (left() < 6) return null;
          const v = read(6);
          if (v >= 45) return null;
          out += ALNUM[v];
          n--;
        }
      }
    } else if (mode === 4) {
      const n = read(size(8, 16, 16));
      if (left() < n * 8) return null;
      const bytes = new Uint8Array(n);
      for (let i = 0; i < n; i++) bytes[i] = read(8);
      if (latin1) out += Array.from(bytes, (b) => String.fromCharCode(b)).join('');
      else {
        try { out += new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
        catch { out += Array.from(bytes, (b) => String.fromCharCode(b)).join(''); }
      }
    } else if (mode === 7) {
      let v = read(8);
      if ((v & 0xc0) === 0x80) v = ((v & 0x3f) << 8) | read(8);
      else if ((v & 0xe0) === 0xc0) v = ((v & 0x1f) << 16) | read(16);
      latin1 = v === 1 || v === 3;
    } else if (mode === 5 || mode === 9) {
      if (mode === 9) read(8);
    } else return null; // Kanji und Strukturverkettung kommen bei Mixtape nicht vor
  }
  return out;
}

// ---------------------------------------------------------------- Öffentliche Schnittstelle

function decodeBits(bits, w, h, max) {
  const finders = findFinders(bits, w, h).filter((f) => f.n >= 2 || f.m < 2.5)
    .sort((a, b) => b.n * b.m - a.n * a.m).slice(0, 15);
  const triples = [];
  for (let i = 0; i < finders.length; i++) for (let j = i + 1; j < finders.length; j++) for (let k = j + 1; k < finders.length; k++) {
    const t = orderTriple(finders[i], finders[j], finders[k]);
    const s = tripleScore(t);
    if (s < Infinity) triples.push({ t, s });
  }
  triples.sort((a, b) => a.s - b.s);
  const used = new Set(), out = [];
  const until = performance.now() + MAX_MS;
  for (const { t } of triples.slice(0, 24)) {
    if (performance.now() > until) break; // lieber das nächste Kamerabild nehmen
    if (used.has(t.tl) || used.has(t.tr) || used.has(t.bl)) continue;
    const r = tryTriple(bits, w, h, t);
    if (r) {
      out.push(r);
      used.add(t.tl); used.add(t.tr); used.add(t.bl);
      if (out.length >= max) break;
    }
  }
  return { codes: out, unread: findUnread(bits, w, h, triples, out) };
}

/**
 * Codes, die als QR-Code erkennbar sind, sich aber nicht lesen lassen. Beide
 * Taktlinien müssen dieselbe gültige Größe ergeben, Zufallsmuster fallen so weg.
 */
function findUnread(bits, w, h, triples, codes) {
  const inside = (p, c) => {
    const m = c.corners.reduce((a, q) => ({ x: a.x + q.x / 4, y: a.y + q.y / 4 }), { x: 0, y: 0 });
    const r = Math.max(...c.corners.map((q) => dist(q, m)));
    return dist(p, m) < r;
  };
  const out = [];
  for (const { t, s } of triples) {
    if (s > 0.35) break;
    const { tl, tr, bl } = t;
    if ([tl, tr, bl].some((f) => f.n < 3 || codes.some((c) => inside(f, c)) || out.some((c) => inside(f, c)))) continue;
    const mod = (tl.m + tr.m + bl.m) / 3;
    const unit = (p, q) => [((q.x - p.x) / dist(p, q)) * mod, ((q.y - p.y) / dist(p, q)) * mod];
    const a = dimFromTiming(bits, w, h, tl, tr, unit(tl, bl), mod), b = dimFromTiming(bits, w, h, tl, bl, unit(tl, tr), mod);
    if (a !== b || (a - 17) % 4 || a < 21 || a > MAX_VERSION * 4 + 17) continue;
    const e = 3.5 / (a - 7), X = { x: tr.x - tl.x, y: tr.y - tl.y }, Y = { x: bl.x - tl.x, y: bl.y - tl.y };
    const at = (u, v) => ({ x: tl.x + X.x * u + Y.x * v, y: tl.y + X.y * u + Y.y * v });
    out.push({ text: null, corners: [at(-e, -e), at(1 + e, -e), at(1 + e, 1 + e), at(-e, 1 + e)] });
  }
  return out;
}

/**
 * Liest alle QR-Codes in einem Graustufenbild.
 * variant 0: lokale Schwelle, 1: globale Schwelle, 2: halbe Auflösung.
 * Die Kamera wechselt die Variante von Bild zu Bild, `variant: 'all'` probiert alle.
 * unread: true liefert zusätzlich erkannte, aber nicht lesbare Codes mit text: null.
 */
export function decodeGray(gray, w, h, { variant = 'all', max = 6, unread = false } = {}) {
  const pick = (r) => (unread ? [...r.codes, ...r.unread] : r.codes);
  const run = (v) => {
    if (v === 0) return pick(decodeBits(binarizeLocal(gray, w, h), w, h, max));
    if (v === 1) return pick(decodeBits(binarizeGlobal(gray, w, h), w, h, max));
    const s = halve(gray, w, h);
    return pick(decodeBits(binarizeLocal(s.g, s.w, s.h), s.w, s.h, max))
      .map((c) => ({ ...c, corners: c.corners.map((p) => ({ x: p.x * 2, y: p.y * 2 })) }));
  };
  if (variant !== 'all') return run(variant);
  for (const v of [0, 1, 2]) {
    const r = run(v);
    if (r.length) return r;
  }
  return [];
}

export const decodeRGBA = (rgba, w, h, opts) => decodeGray(toGray(rgba, w, h), w, h, opts);
