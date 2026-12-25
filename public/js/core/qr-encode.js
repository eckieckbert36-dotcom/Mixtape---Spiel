// QR-Code-Erzeugung nach ISO/IEC 18004, ohne Fremdbibliothek.
// Unterstützt Versionen 1 bis 40, Modi numerisch, alphanumerisch und Byte (UTF-8).
// Die Ausgabe ist eine quadratische Matrix aus true (dunkel) und false (hell).

export const EC_LEVELS = { L: 0, M: 1, Q: 2, H: 3 };
const FORMAT_BITS = [1, 0, 3, 2]; // L, M, Q, H

// Fehlerkorrektur-Codewörter je Block, Index [Stufe][Version]
export const ECC_PER_BLOCK = [
  [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  [0, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  [0, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
];
export const NUM_BLOCKS = [
  [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  [0, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  [0, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
];

export function rawModules(version) {
  let n = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const a = Math.floor(version / 7) + 2;
    n -= (25 * a - 10) * a - 55;
    if (version >= 7) n -= 36;
  }
  return n;
}
export const totalCodewords = (version) => rawModules(version) >> 3;
export const dataCodewords = (version, level) =>
  totalCodewords(version) - ECC_PER_BLOCK[level][version] * NUM_BLOCKS[level][version];

export function alignmentPositions(version) {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
  const out = [6];
  for (let pos = version * 4 + 10; out.length < count; pos -= step) out.splice(1, 0, pos);
  return out;
}

// --- Rechnen in GF(256) mit Polynom 0x11D ---
export const EXP = new Uint8Array(512);
export const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x;
  LOG[x] = i;
  x <<= 1;
  if (x & 0x100) x ^= 0x11d;
}
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

function rsGenerator(degree) {
  const poly = new Uint8Array(degree);
  poly[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      poly[j] = mul(poly[j], root);
      if (j + 1 < degree) poly[j] ^= poly[j + 1];
    }
    root = mul(root, 2);
  }
  return poly;
}
function rsRemainder(data, gen) {
  const rem = new Uint8Array(gen.length);
  for (const b of data) {
    const f = b ^ rem[0];
    rem.copyWithin(0, 1);
    rem[rem.length - 1] = 0;
    for (let i = 0; i < gen.length; i++) rem[i] ^= mul(gen[i], f);
  }
  return rem;
}

// --- Segment-Kodierung ---
export const ALNUM = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
const MODES = {
  num: { bits: 1, count: [10, 12, 14] },
  alnum: { bits: 2, count: [9, 11, 13] },
  byte: { bits: 4, count: [8, 16, 16] },
};
const countBits = (mode, version) => MODES[mode].count[version <= 9 ? 0 : version <= 26 ? 1 : 2];

function makeSegment(text) {
  const bits = [];
  const push = (value, n) => { for (let i = n - 1; i >= 0; i--) bits.push((value >>> i) & 1); };
  if (/^\d+$/.test(text)) {
    for (let i = 0; i < text.length; i += 3) {
      const part = text.slice(i, i + 3);
      push(parseInt(part, 10), part.length * 3 + 1);
    }
    return { mode: 'num', length: text.length, bits };
  }
  if ([...text].every((c) => ALNUM.includes(c))) {
    for (let i = 0; i < text.length; i += 2) {
      if (i + 1 < text.length) push(ALNUM.indexOf(text[i]) * 45 + ALNUM.indexOf(text[i + 1]), 11);
      else push(ALNUM.indexOf(text[i]), 6);
    }
    return { mode: 'alnum', length: text.length, bits };
  }
  const bytes = new TextEncoder().encode(text);
  for (const b of bytes) push(b, 8);
  return { mode: 'byte', length: bytes.length, bits };
}

/** Prüft für jede Position, ob sie zu einem Funktionsmuster gehört. */
export function functionMask(version) {
  const size = version * 4 + 17;
  const fn = Array.from({ length: size }, () => new Uint8Array(size));
  const rect = (x, y, w, h) => {
    for (let j = Math.max(0, y); j < Math.min(size, y + h); j++)
      for (let i = Math.max(0, x); i < Math.min(size, x + w); i++) fn[j][i] = 1;
  };
  rect(0, 0, 9, 9);
  rect(size - 8, 0, 8, 9);
  rect(0, size - 8, 9, 8);
  rect(6, 0, 1, size);
  rect(0, 6, size, 1);
  const pos = alignmentPositions(version);
  const last = pos.length - 1;
  for (let i = 0; i <= last; i++)
    for (let j = 0; j <= last; j++)
      if (!((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)))
        rect(pos[i] - 2, pos[j] - 2, 5, 5);
  if (version >= 7) {
    rect(size - 11, 0, 3, 6);
    rect(0, size - 11, 6, 3);
  }
  return fn;
}

export const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

export function formatInfo(level, mask) {
  const data = (FORMAT_BITS[level] << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}
export function versionInfo(version) {
  let rem = version;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  return (version << 12) | rem;
}

/**
 * Erzeugt einen QR-Code.
 * @param {string} text Inhalt
 * @param {{level?: 'L'|'M'|'Q'|'H', boost?: boolean}} [opts] boost hebt die
 *        Fehlerkorrektur an, solange die Größe gleich bleibt.
 */
export function encodeQR(text, { level = 'M', boost = true } = {}) {
  const seg = makeSegment(String(text));
  let ecl = EC_LEVELS[level];
  let version = 1;
  let used = 0;
  for (; ; version++) {
    if (version > 40) throw new RangeError('Text ist zu lang für einen QR-Code.');
    used = 4 + countBits(seg.mode, version) + seg.bits.length;
    if (used <= dataCodewords(version, ecl) * 8 && seg.length < 1 << countBits(seg.mode, version)) break;
  }
  if (boost) for (const next of [1, 2, 3]) if (next > ecl && used <= dataCodewords(version, next) * 8) ecl = next;

  // Datenbits mit Modus, Länge, Abschluss und Füllbytes
  const bits = [];
  const push = (value, n) => { for (let i = n - 1; i >= 0; i--) bits.push((value >>> i) & 1); };
  push(MODES[seg.mode].bits, 4);
  push(seg.length, countBits(seg.mode, version));
  for (const b of seg.bits) bits.push(b);
  const capacity = dataCodewords(version, ecl) * 8;
  push(0, Math.min(4, capacity - bits.length));
  push(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) push(pad, 8);
  const data = new Uint8Array(bits.length / 8);
  bits.forEach((b, i) => { data[i >> 3] |= b << (7 - (i & 7)); });

  // In Blöcke teilen, Fehlerkorrektur anhängen, verschränken
  const blocks = NUM_BLOCKS[ecl][version];
  const eccLen = ECC_PER_BLOCK[ecl][version];
  const total = totalCodewords(version);
  const shortBlocks = blocks - (total % blocks);
  const shortLen = Math.floor(total / blocks);
  const gen = rsGenerator(eccLen);
  const parts = [];
  for (let i = 0, k = 0; i < blocks; i++) {
    const len = shortLen - eccLen + (i < shortBlocks ? 0 : 1);
    const d = data.subarray(k, k + len);
    k += len;
    parts.push({ d, e: rsRemainder(d, gen) });
  }
  const code = [];
  for (let i = 0; i <= shortLen - eccLen; i++) for (const p of parts) if (i < p.d.length) code.push(p.d[i]);
  for (let i = 0; i < eccLen; i++) for (const p of parts) code.push(p.e[i]);

  // Matrix aufbauen
  const size = version * 4 + 17;
  const fn = functionMask(version);
  const m = Array.from({ length: size }, () => new Uint8Array(size));
  for (let i = 0; i < size; i++) { m[6][i] = +(i % 2 === 0); m[i][6] = +(i % 2 === 0); }
  const finder = (cx, cy) => {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx, y = cy + dy, d = Math.max(Math.abs(dx), Math.abs(dy));
      if (x >= 0 && y >= 0 && x < size && y < size) m[y][x] = +(d !== 2 && d !== 4);
    }
  };
  finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
  const pos = alignmentPositions(version);
  const last = pos.length - 1;
  for (let i = 0; i <= last; i++) for (let j = 0; j <= last; j++) {
    if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++)
      m[pos[j] + dy][pos[i] + dx] = +(Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
  if (version >= 7) {
    const v = versionInfo(version);
    for (let i = 0; i < 18; i++) {
      const a = size - 11 + (i % 3), b = Math.floor(i / 3), bit = (v >>> i) & 1;
      m[b][a] = bit; m[a][b] = bit;
    }
  }
  let bit = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) {
      const x = right - j;
      const y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
      if (!fn[y][x] && bit < code.length * 8) { m[y][x] = (code[bit >> 3] >>> (7 - (bit & 7))) & 1; bit++; }
    }
  }

  const drawFormat = (mask) => {
    const f = formatInfo(ecl, mask);
    const get = (i) => (f >>> i) & 1;
    for (let i = 0; i <= 5; i++) m[i][8] = get(i);
    m[7][8] = get(6); m[8][8] = get(7); m[8][7] = get(8);
    for (let i = 9; i < 15; i++) m[8][14 - i] = get(i);
    for (let i = 0; i < 8; i++) m[8][size - 1 - i] = get(i);
    for (let i = 8; i < 15; i++) m[size - 15 + i][8] = get(i);
    m[size - 8][8] = 1;
  };
  const applyMask = (mask) => {
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fn[y][x] && MASKS[mask](x, y)) m[y][x] ^= 1;
  };
  let best = 0, bestPenalty = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    applyMask(mask); drawFormat(mask);
    const p = penalty(m);
    if (p < bestPenalty) { bestPenalty = p; best = mask; }
    applyMask(mask);
  }
  applyMask(best); drawFormat(best);
  return { version, size, level: 'LMQH'[ecl], mask: best, modules: m.map((row) => Array.from(row, Boolean)) };
}

function penalty(m) {
  const n = m.length;
  let score = 0, dark = 0;
  const line = (get) => {
    let run = 1, bits = '';
    for (let i = 0; i < n; i++) {
      bits += get(i);
      if (i && get(i) === get(i - 1)) { run++; if (run === 5) score += 3; else if (run > 5) score++; } else run = 1;
    }
    for (const pat of ['10111010000', '00001011101'])
      for (let at = bits.indexOf(pat); at >= 0; at = bits.indexOf(pat, at + 1)) score += 40;
  };
  for (let k = 0; k < n; k++) { line((i) => m[k][i]); line((i) => m[i][k]); }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    dark += m[y][x];
    if (x < n - 1 && y < n - 1 && m[y][x] === m[y][x + 1] && m[y][x] === m[y + 1][x] && m[y][x] === m[y + 1][x + 1]) score += 3;
  }
  score += Math.floor(Math.abs((dark * 20) / (n * n) - 10)) * 10;
  return score;
}

/** Pfaddaten für SVG, Einheit: ein Modul, inklusive Ruhezone. */
export function qrPath(qr, quiet = 4) {
  let d = '';
  qr.modules.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (!row[x]) continue;
      let w = 1;
      while (row[x + w]) w++;
      d += `M${x + quiet} ${y + quiet}h${w}v1h-${w}z`;
      x += w;
    }
  });
  return { d, size: qr.size + quiet * 2 };
}
