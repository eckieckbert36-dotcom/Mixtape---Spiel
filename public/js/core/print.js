// Druckbögen: A4 hochkant, 3 Spalten × 4 Reihen, 65 × 65 mm je Karte.
// Beidseitig an der langen Kante: Die Rückseite spiegelt die Spalten je Reihe,
// die Schrift bleibt normal lesbar. Leere Plätze bleiben dabei an der richtigen Stelle.

import { PdfDocument, TrueTypeFont } from './pdf.js';
import { encodeQR } from './qr-encode.js';
import { shortCode, TEST_CODE } from './codes.js';

export const SHEET = { w: 210, h: 297, cols: 3, rows: 4, card: 65, left: 7.5, top: 18.5 };
export const PER_SHEET = SHEET.cols * SHEET.rows;
const BLACK = [0, 0, 0], GREY = [0.42, 0.42, 0.42], CUT = [0.6, 0.6, 0.6];
// Helle Flächen, die auch in Graustufen genug Kontrast zu schwarzer Schrift lassen.
const TINTS = [[1, 0.78, 0.24], [0.56, 0.78, 1], [1, 0.7, 0.54], [0.8, 0.74, 0.98], [0.86, 0.84, 0.78], [0.62, 0.9, 0.86], [1, 0.76, 0.88], [0.87, 0.9, 0.5]];

export function cellOrigin(index, side = 'vorn') {
  const row = Math.floor(index / SHEET.cols), col = index % SHEET.cols;
  const c = side === 'hinten' ? SHEET.cols - 1 - col : col;
  return { x: SHEET.left + c * SHEET.card, y: SHEET.top + row * SHEET.card, row, col: c };
}

export function makeFonts({ regular, semibold, extrabold }) {
  return {
    regular: new TrueTypeFont(regular, 'FiraSans-Regular'),
    semibold: new TrueTypeFont(semibold, 'FiraSans-SemiBold'),
    extrabold: new TrueTypeFont(extrabold, 'FiraSans-ExtraBold'),
  };
}

/** Umbruch nach Wörtern, überlange Wörter werden getrennt. */
export function wrap(font, text, size, maxWidth) {
  const lines = [];
  let line = '';
  for (let word of text.trim().split(/\s+/)) {
    while (font.width(word, size) > maxWidth) {
      if (line) { lines.push(line); line = ''; }
      let n = [...word].length - 1;
      while (n > 1 && font.width(`${[...word].slice(0, n).join('')}-`, size) > maxWidth) n--;
      lines.push(`${[...word].slice(0, n).join('')}-`);
      word = [...word].slice(n).join('');
    }
    const next = line ? `${line} ${word}` : word;
    if (font.width(next, size) <= maxWidth) line = next;
    else { lines.push(line); line = word; }
  }
  if (line) lines.push(line);
  return lines;
}

/** Sucht die größte Schriftgröße, bei der Titel und Interpret in den Kasten passen. */
export function fitBack(fonts, title, artist, width, height) {
  const lead = (s) => (s * 1.16) / (72 / 25.4);
  for (let t = 17; t >= 7; t -= 0.5) {
    const a = Math.max(7, Math.min(12, t * 0.8));
    const tl = wrap(fonts.semibold, title, t, width), al = wrap(fonts.regular, artist, a, width);
    const h = tl.length * lead(t) + 2 + al.length * lead(a);
    if (h <= height) return { t, a, tl, al, leadT: lead(t), leadA: lead(a), h, ok: true };
  }
  const t = 7, tl = wrap(fonts.semibold, title, t, width), al = wrap(fonts.regular, artist, t, width);
  return { t, a: t, tl, al, leadT: lead(t), leadA: lead(t), h: 0, ok: false };
}

function drawQR(page, text, x, y, size, level = 'Q') {
  const qr = encodeQR(text, { level });
  const m = size / (qr.size + 8); // vier Module Ruhezone auf jeder Seite
  const rects = [];
  qr.modules.forEach((row, r) => {
    for (let c = 0; c < row.length; c++) {
      if (!row[c]) continue;
      let w = 1;
      while (row[c + w]) w++;
      rects.push([x + (c + 4) * m, y + (r + 4) * m, w * m, m]);
      c += w;
    }
  });
  page.fill([1, 1, 1]).rect(x, y, size, size).fill(BLACK).rects(rects);
  return { module: m, quiet: 4 * m };
}

/** Kleine Kassette mit Suchmuster-Spulen, das eigene Zeichen von Mixtape. */
function drawMark(page, x, y, w, color = BLACK, paper = [1, 1, 1]) {
  const h = w * 0.62, s = w * 0.24;
  page.fill(color).roundRect(x, y, w, h, w * 0.09);
  for (const cx of [x + w * 0.29, x + w * 0.71]) {
    const cy = y + h * 0.5;
    page.fill(paper).rect(cx - s / 2, cy - s / 2, s, s);
    page.fill(color).rect(cx - s * 0.26, cy - s * 0.26, s * 0.52, s * 0.52);
  }
}

function drawFront(page, o, card, fonts) {
  const S = SHEET.card, q = 44;
  drawQR(page, card.code, o.x + (S - q) / 2, o.y + 3.2, q);
  const base = o.y + S - 7;
  drawMark(page, o.x + 6, base - 4.5, 8.4);
  const code = shortCode(card.code), room = S - 6 - fonts.extrabold.width(code, 14) - 1.5 - 16.5;
  const name = fitName(fonts.regular, card.editionName, room);
  name.lines.forEach((l, i) => page.text(l, o.x + 16.5, base - 0.1 - (name.lines.length - 1 - i) * name.size * 0.4, { font: fonts.regular, size: name.size }));
  page.text(code, o.x + S - 6, base, { font: fonts.extrabold, size: 14, align: 'right' });
}

const fitOne = (font, text, size, width) => { let s = size; while (s > 5 && font.width(text, s) > width) s -= 0.25; return s; };

/** Name der Edition neben der Kartennummer: eine Zeile, sonst zwei, nie über die Nummer hinaus. */
export function fitName(font, text, width) {
  if (font.width(text, 8.5) <= width) return { size: 8.5, lines: [text] };
  for (let size = 8.5; size > 5; size -= 0.25) { const lines = wrap(font, text, size, width); if (lines.length <= 2 && lines.every((l) => text.includes(l))) return { size, lines }; }
  const [first, second = ''] = wrap(font, text, 5, width);
  return { size: 5, lines: [first, `${second} …`] };
}

function drawBack(page, o, card, fonts, { color }) {
  const S = SHEET.card, pad = 6;
  const block = 25;
  if (color) page.fill(TINTS[card.tint % TINTS.length]).roundRect(o.x + 4, o.y + 4, S - 8, block, 2.4);
  else {
    page.fill(BLACK).rect(o.x + pad, o.y + 4 + block - 0.6, S - 2 * pad, 0.6);
  }
  const year = card.year === null ? '?' : String(card.year);
  page.text(year, o.x + S / 2, o.y + 4 + block / 2 + 7.35, { font: fonts.extrabold, size: 60, align: 'center' });
  const top = o.y + 4 + block + 4.5, bottom = o.y + S - 9;
  const fit = fitBack(fonts, card.title, card.artist, S - 2 * pad, bottom - top);
  let y = top + fit.leadT * 0.78;
  for (const l of fit.tl) { page.text(l, o.x + pad, y, { font: fonts.semibold, size: fit.t }); y += fit.leadT; }
  y += 2 - fit.leadT + fit.leadA;
  for (const l of fit.al) { page.text(l, o.x + pad, y, { font: fonts.regular, size: fit.a }); y += fit.leadA; }
  page.text(shortCode(card.code), o.x + S - pad, o.y + S - 4.6, { font: fonts.regular, size: 6.5, color: GREY, align: 'right' });
  return fit.ok;
}

function cutLines(page, side) {
  const { left, top, card, cols, rows } = SHEET, r = left + cols * card, b = top + rows * card;
  for (let c = 0; c <= cols; c++) {
    const x = left + c * card;
    page.line(x, top - 6, x, top - 1.2).line(x, b + 1.2, x, b + 6);
    if (side === 'vorn') page.line(x, top, x, b, { width: 0.12, color: CUT });
  }
  for (let i = 0; i <= rows; i++) {
    const y = top + i * card;
    page.line(left - 4.6, y, left - 1, y).line(r + 1, y, r + 4.6, y);
    if (side === 'vorn') page.line(left, y, r, y, { width: 0.12, color: CUT });
  }
}

/**
 * Erzeugt das Karten-PDF.
 * cards: [{ code, artist, title, year, editionName, tint }]
 * offset: Versatz der Rückseite in mm, x nach rechts, y nach unten.
 */
export async function buildCardsPdf(cards, fontFiles, { color = true, offset = { x: 0, y: 0 }, title = 'Mixtape Karten' } = {}) {
  if (!cards.length) throw new Error('Es sind keine Karten ausgewählt.');
  const doc = new PdfDocument({ title });
  const fonts = makeFonts(fontFiles);
  Object.values(fonts).forEach((x) => doc.addFont(x));
  const warnings = [];
  const sheets = Math.ceil(cards.length / PER_SHEET);
  for (let s = 0; s < sheets; s++) {
    const part = cards.slice(s * PER_SHEET, (s + 1) * PER_SHEET);
    const names = [...new Set(part.map((k) => k.editionName))];
    const label = (side) => `${names.length === 1 ? `${names[0]}, ` : ''}Bogen ${s + 1} von ${sheets}, ${side}. Bei 100 % drucken, beidseitig über die lange Kante.`;
    const front = doc.addPage();
    cutLines(front, 'vorn');
    front.text(label('Vorderseite'), SHEET.left, 9.5, { font: fonts.regular, size: 7.5, color: GREY });
    part.forEach((card, i) => drawFront(front, cellOrigin(i, 'vorn'), card, fonts));
    const back = doc.addPage().offset(offset.x, offset.y);
    cutLines(back, 'hinten');
    back.text(label('Rückseite'), SHEET.left, 9.5, { font: fonts.regular, size: 7.5, color: GREY });
    part.forEach((card, i) => {
      if (!drawBack(back, cellOrigin(i, 'hinten'), card, fonts, { color })) warnings.push(`${shortCode(card.code)}: Titel oder Interpret ist sehr lang und ragt über den Textbereich.`);
      const miss = fonts.regular.missing(card.title + card.artist);
      if (miss.length) warnings.push(`${shortCode(card.code)}: Diese Zeichen fehlen in der Druckschrift: ${miss.join(' ')}`);
    });
  }
  return { bytes: await doc.build(), warnings, sheets };
}

/** Testbogen: Maßstab, QR-Lesbarkeit und Versatz der Rückseite. */
export async function buildTestPdf(fontFiles, { offset = { x: 0, y: 0 } } = {}) {
  const doc = new PdfDocument({ title: 'Mixtape Testbogen' });
  const fonts = makeFonts(fontFiles);
  Object.values(fonts).forEach((x) => doc.addFont(x));
  const T = (p, s, x, y, size = 10, font = fonts.regular) => p.text(s, x, y, { font, size });
  const targets = [[35, 60], [175, 60], [35, 250], [175, 250]];
  const a = doc.addPage();
  T(a, 'Testbogen, Vorderseite', 20, 22, 16, fonts.extrabold);
  T(a, 'Bei 100 % drucken, beidseitig, über die lange Kante wenden.', 20, 29);
  const o = { x: 72.5, y: 95 };
  drawQR(a, TEST_CODE, o.x + 10.5, o.y + 3.2, 44);
  a.text('TEST-0001', o.x + 59, o.y + 58, { font: fonts.extrabold, size: 14, align: 'right' });
  for (const [x1, y1, x2, y2] of [[0, 0, 65, 0], [0, 65, 65, 65], [0, 0, 0, 65], [65, 0, 65, 65]]) a.line(o.x + x1, o.y + y1, o.x + x2, o.y + y2, { width: 0.2 });
  T(a, '1. Diese Karte muss außen genau 65 × 65 mm messen.', 40, 172);
  T(a, '2. Diese Linie muss genau 100 mm lang sein:', 40, 180);
  a.line(55, 188, 155, 188, { width: 0.3 });
  for (let i = 0; i <= 100; i += 10) a.line(55 + i, 185.5, 55 + i, 190.5, { width: 0.3 });
  T(a, '3. Scanne den Code mit Mixtape. Die App meldet „Testkarte erkannt“.', 40, 200);
  T(a, '4. Halte das Blatt gegen das Licht und vergleiche die Kreuze mit den', 40, 208);
  T(a, 'Skalen auf der Rückseite. Ein Teilstrich ist 1 mm.', 44, 213);
  for (const [x, y] of targets) a.line(x - 9, y, x + 9, y, { width: 0.35 }).line(x, y - 9, x, y + 9, { width: 0.35 });
  const b = doc.addPage().offset(offset.x, offset.y);
  T(b, 'Testbogen, Rückseite', 20, 22, 16, fonts.extrabold);
  T(b, 'Miss, wo das Kreuz der Vorderseite auf der Skala liegt, von dieser Seite aus gesehen.', 20, 29);
  T(b, 'Liegt das Kreuz 1 mm rechts vom Nullpunkt, trage bei „nach rechts“ 1 ein.', 20, 34);
  T(b, 'Liegt es 1 mm unter dem Nullpunkt, trage bei „nach unten“ 1 ein. Gegenrichtung mit Minus.', 20, 39);
  T(b, `Dieser Bogen enthält bereits: ${String(offset.x).replace('.', ',')} mm nach rechts, ${String(offset.y).replace('.', ',')} mm nach unten.`, 20, 44);
  for (const [tx, y] of targets) {
    const x = SHEET.w - tx;
    b.line(x - 7, y, x + 7, y, { width: 0.15 }).line(x, y - 7, x, y + 7, { width: 0.15 });
    for (let i = -6; i <= 6; i++) {
      const l = i === 0 ? 0 : i % 5 === 0 ? 2 : 1;
      b.line(x + i, y - l, x + i, y + l, { width: 0.15 }).line(x - l, y + i, x + l, y + i, { width: 0.15 });
    }
  }
  return { bytes: await doc.build(), warnings: [], sheets: 1 };
}

/** Deckblatt mit QR-Code zur App. Getrennte Datei, damit Vorder- und Rückseiten nicht verrutschen. */
export async function buildCoverPdf(fontFiles, { appUrl, editionName, count }) {
  const doc = new PdfDocument({ title: `Mixtape Deckblatt ${editionName}` });
  const fonts = makeFonts(fontFiles);
  Object.values(fonts).forEach((x) => doc.addFont(x));
  const p = doc.addPage();
  drawMark(p, 20, 24, 34);
  p.text(editionName, 20, 66, { font: fonts.extrabold, size: fitOne(fonts.extrabold, editionName, 40, 170) });
  p.text(`${count} Musikkarten für Mixtape`, 20, 76, { font: fonts.regular, size: 16 });
  drawQR(p, appUrl, 14, 90, 80, 'M');
  let y = 182;
  for (const [i, s] of ['Mit der Handykamera scannen, um die App zu öffnen.', 'In der App „Karte scannen“ antippen und eine Karte in den Rahmen halten.', 'Hören, raten, Karte umdrehen.'].entries()) {
    p.text(`${i + 1}.`, 20, y, { font: fonts.extrabold, size: 13 });
    p.text(s, 28, y, { font: fonts.regular, size: 13 });
    y += 9;
  }
  for (const l of wrap(fonts.regular, appUrl, 10, 170)) { p.text(l, 20, y + 4, { font: fonts.regular, size: 10, color: GREY }); y += 5; }
  y += 12;
  for (const l of wrap(fonts.regular, 'Die Codes auf den Karten sind für Mixtape gedacht. In anderen Karten-Apps funktionieren sie möglicherweise nicht.', 10, 170)) { p.text(l, 20, y, { font: fonts.regular, size: 10 }); y += 5; }
  return { bytes: await doc.build(), warnings: [], sheets: 1 };
}

/** Bereitet Karten aus dem Katalog für den Druck auf. */
export function printableCards(index, codes) {
  const order = index.catalog.editions.map((e) => e.id);
  return codes.map((code) => {
    const k = index.card(code), s = index.song(k), e = index.editions.get(k.edition);
    return { code, artist: s.artist, title: s.title, year: s.year, editionName: e.name, tint: Math.max(0, order.indexOf(k.edition)) };
  });
}
