// Kleiner PDF-Schreiber für den Kartendruck. Maße in Millimetern, Ursprung oben links.
// Schriften werden als TrueType eingebettet (Identity-H), damit Umlaute und
// andere europäische Zeichen überall gleich aussehen.

const MM = 72 / 25.4;
const enc = new TextEncoder();
const f = (n) => { const s = n.toFixed(3); return s.includes('.') ? s.replace(/\.?0+$/, '') : s; };
const hex4 = (n) => n.toString(16).padStart(4, '0');

/** Liest Zeichentabelle und Breiten aus einer TrueType-Datei. */
export class TrueTypeFont {
  constructor(buffer, name) {
    this.name = name;
    this.data = new Uint8Array(buffer);
    const v = new DataView(this.data.buffer, this.data.byteOffset, this.data.byteLength);
    const tables = {};
    for (let i = 0; i < v.getUint16(4); i++) {
      const o = 12 + i * 16;
      tables[String.fromCharCode(...this.data.subarray(o, o + 4))] = v.getUint32(o + 8);
    }
    this.unitsPerEm = v.getUint16(tables.head + 18);
    this.bbox = [0, 1, 2, 3].map((i) => v.getInt16(tables.head + 36 + i * 2));
    this.ascent = v.getInt16(tables.hhea + 4);
    this.descent = v.getInt16(tables.hhea + 6);
    const metrics = v.getUint16(tables.hhea + 34);
    this.numGlyphs = v.getUint16(tables.maxp + 4);
    this.widths = Array.from({ length: this.numGlyphs }, (_, g) => v.getUint16(tables.hmtx + Math.min(g, metrics - 1) * 4));
    this.capHeight = this.ascent * 0.7;
    if (tables['OS/2'] && v.getUint16(tables['OS/2']) >= 2) this.capHeight = v.getInt16(tables['OS/2'] + 88);
    this.map = new Map();
    const cmap = tables.cmap;
    for (let i = 0; i < v.getUint16(cmap + 2); i++) {
      const sub = cmap + v.getUint32(cmap + 4 + i * 8 + 4);
      if (v.getUint16(sub) !== 4) continue;
      const n = v.getUint16(sub + 6) / 2;
      const end = sub + 14, start = end + n * 2 + 2, delta = start + n * 2, range = delta + n * 2;
      for (let s = 0; s < n; s++) {
        const a = v.getUint16(start + s * 2), b = v.getUint16(end + s * 2), ro = v.getUint16(range + s * 2);
        for (let ch = a; ch <= b && ch !== 0xffff; ch++) {
          let g;
          if (!ro) g = (ch + v.getInt16(delta + s * 2)) & 0xffff;
          else {
            g = v.getUint16(range + s * 2 + ro + (ch - a) * 2);
            if (g) g = (g + v.getInt16(delta + s * 2)) & 0xffff;
          }
          if (g) this.map.set(ch, g);
        }
      }
    }
  }
  glyph(ch) { return this.map.get(ch) ?? 0; }
  /** Zeichen, die die Schrift nicht enthält. */
  missing(text) { return [...new Set([...text.normalize('NFC')])].filter((c) => !this.map.has(c.codePointAt(0)) && !/\s/.test(c)); }
  /** Textbreite in mm bei Schriftgröße in pt. */
  width(text, size) {
    let w = 0;
    for (const c of text.normalize('NFC')) w += this.widths[this.glyph(c.codePointAt(0))];
    return (w / this.unitsPerEm) * (size / MM);
  }
}

async function deflate(bytes) {
  if (typeof CompressionStream === 'undefined') return null;
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

class Page {
  constructor(doc, w, h) { this.doc = doc; this.w = w; this.h = h; this.ops = []; this.dx = 0; this.dy = 0; }
  /** Verschiebt alles Folgende, etwa zum Ausgleich eines Druckversatzes. */
  offset(dx, dy) { this.dx = dx; this.dy = dy; return this; }
  X(x) { return f((x + this.dx) * MM); }
  Y(y) { return f((this.h - y - this.dy) * MM); }
  fill([r, g, b]) { this.ops.push(`${f(r)} ${f(g)} ${f(b)} rg`); return this; }
  rect(x, y, w, h) { this.ops.push(`${this.X(x)} ${this.Y(y + h)} ${f(w * MM)} ${f(h * MM)} re f`); return this; }
  /** Viele Rechtecke in einem Pfad, damit keine Haarlinien zwischen ihnen entstehen. */
  rects(list) {
    this.ops.push(`${list.map(([x, y, w, h]) => `${this.X(x)} ${this.Y(y + h)} ${f(w * MM)} ${f(h * MM)} re`).join('\n')}\nf`);
    return this;
  }
  roundRect(x, y, w, h, r) {
    const k = r * 0.5523, X = (v) => this.X(v), Y = (v) => this.Y(v);
    this.ops.push(`${X(x + r)} ${Y(y)} m ${X(x + w - r)} ${Y(y)} l ${X(x + w - r + k)} ${Y(y)} ${X(x + w)} ${Y(y + r - k)} ${X(x + w)} ${Y(y + r)} c `
      + `${X(x + w)} ${Y(y + h - r)} l ${X(x + w)} ${Y(y + h - r + k)} ${X(x + w - r + k)} ${Y(y + h)} ${X(x + w - r)} ${Y(y + h)} c `
      + `${X(x + r)} ${Y(y + h)} l ${X(x + r - k)} ${Y(y + h)} ${X(x)} ${Y(y + h - r + k)} ${X(x)} ${Y(y + h - r)} c `
      + `${X(x)} ${Y(y + r)} l ${X(x)} ${Y(y + r - k)} ${X(x + r - k)} ${Y(y)} ${X(x + r)} ${Y(y)} c f`);
    return this;
  }
  line(x1, y1, x2, y2, { width = 0.2, color = [0, 0, 0], dash = null } = {}) {
    this.ops.push(`q ${color.map(f).join(' ')} RG ${f(width * MM)} w ${dash ? `[${dash.map((d) => f(d * MM)).join(' ')}] 0 d ` : ''}${this.X(x1)} ${this.Y(y1)} m ${this.X(x2)} ${this.Y(y2)} l S Q`);
    return this;
  }
  /** Text mit Grundlinie bei y. align: left, center, right. */
  text(str, x, y, { font, size, color = [0, 0, 0], align = 'left' }) {
    const s = str.normalize('NFC');
    const w = font.width(s, size);
    const px = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
    let hex = '';
    for (const c of s) { const g = font.glyph(c.codePointAt(0)); hex += hex4(g); font.used.set(g, c); }
    this.ops.push(`BT ${color.map(f).join(' ')} rg /${font.key} ${f(size)} Tf ${this.X(px)} ${this.Y(y)} Td <${hex}> Tj ET`);
    return this;
  }
}

export class PdfDocument {
  constructor({ title = '' } = {}) { this.title = title; this.pages = []; this.fonts = []; }
  addFont(font) { font.key = `F${this.fonts.length + 1}`; font.used = new Map(); this.fonts.push(font); return font; }
  addPage(w = 210, h = 297) { const p = new Page(this, w, h); this.pages.push(p); return p; }

  async build() {
    const chunks = [], offsets = [];
    let pos = 0;
    const put = (data) => { const b = typeof data === 'string' ? enc.encode(data) : data; chunks.push(b); pos += b.length; };
    const obj = (id, body) => { offsets[id] = pos; put(`${id} 0 obj\n${body}\nendobj\n`); };
    const stream = async (id, bytes, extra = '') => {
      const z = await deflate(bytes), data = z ?? bytes;
      offsets[id] = pos;
      put(`${id} 0 obj\n<< /Length ${data.length}${z ? ' /Filter /FlateDecode' : ''}${extra} >>\nstream\n`);
      put(data);
      put('\nendstream\nendobj\n');
    };
    put('%PDF-1.7\n%\u00e2\u00e3\u00cf\u00d3\n');
    const fontBase = 4, pageBase = fontBase + this.fonts.length * 5;
    const kids = this.pages.map((_, i) => `${pageBase + i * 2} 0 R`).join(' ');
    // PrintScaling None: Druckdialoge schlagen dann 100 % vor.
    obj(1, '<< /Type /Catalog /Pages 2 0 R /Lang (de-DE) /ViewerPreferences << /PrintScaling /None /Duplex /DuplexFlipLongEdge /DisplayDocTitle true >> >>');
    obj(2, `<< /Type /Pages /Kids [${kids}] /Count ${this.pages.length} >>`);
    const utf16 = [...`\ufeff${this.title}`].map((c) => (c.length === 1 ? hex4(c.charCodeAt(0)) : hex4(c.charCodeAt(0)) + hex4(c.charCodeAt(1)))).join('');
    obj(3, `<< /Title <${utf16}> /Producer (Mixtape) >>`);
    for (const [i, font] of this.fonts.entries()) {
      const b = fontBase + i * 5, u = 1000 / font.unitsPerEm, n = (v) => Math.round(v * u);
      const glyphs = [...font.used.keys()].sort((x, y) => x - y);
      obj(b, `<< /Type /Font /Subtype /Type0 /BaseFont /${font.name} /Encoding /Identity-H /DescendantFonts [${b + 1} 0 R] /ToUnicode ${b + 4} 0 R >>`);
      obj(b + 1, `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${font.name} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /CIDToGIDMap /Identity /FontDescriptor ${b + 2} 0 R /DW 500 /W [${glyphs.map((g) => `${g} [${n(font.widths[g])}]`).join(' ')}] >>`);
      obj(b + 2, `<< /Type /FontDescriptor /FontName /${font.name} /Flags 4 /FontBBox [${font.bbox.map(n).join(' ')}] /ItalicAngle 0 /Ascent ${n(font.ascent)} /Descent ${n(font.descent)} /CapHeight ${n(font.capHeight)} /StemV 80 /FontFile2 ${b + 3} 0 R >>`);
      await stream(b + 3, font.data, ` /Length1 ${font.data.length}`);
      const pairs = glyphs.map((g) => `<${hex4(g)}> <${[...font.used.get(g)].map((c) => hex4(c.charCodeAt(0))).join('')}>`);
      let cmap = '/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /U def /CMapType 2 def 1 begincodespacerange <0000> <FFFF> endcodespacerange\n';
      for (let k = 0; k < pairs.length; k += 100) { const part = pairs.slice(k, k + 100); cmap += `${part.length} beginbfchar\n${part.join('\n')}\nendbfchar\n`; }
      await stream(b + 4, enc.encode(`${cmap}endcmap end end`));
    }
    const fonts = this.fonts.map((x, i) => `/${x.key} ${fontBase + i * 5} 0 R`).join(' ');
    for (const [i, p] of this.pages.entries()) {
      const id = pageBase + i * 2;
      obj(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(p.w * MM)} ${f(p.h * MM)}] /Resources << /Font << ${fonts} >> >> /Contents ${id + 1} 0 R >>`);
      await stream(id + 1, enc.encode(p.ops.join('\n')));
    }
    const count = pageBase + this.pages.length * 2, xref = pos;
    put(`xref\n0 ${count}\n0000000000 65535 f \n${Array.from({ length: count - 1 }, (_, i) => `${String(offsets[i + 1]).padStart(10, '0')} 00000 n \n`).join('')}`);
    put(`trailer\n<< /Size ${count} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    const out = new Uint8Array(pos);
    let at = 0;
    for (const c of chunks) { out.set(c, at); at += c.length; }
    return out;
  }
}
