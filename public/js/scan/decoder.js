// QR-Erkennung: Browserfunktion, wenn vorhanden, sonst der mitgelieferte Decoder im Worker.
// Beides läuft auf dem Gerät. Es werden keine Bilder gespeichert oder übertragen.

export class Decoder {
  constructor() { this.native = null; this.worker = null; this.pending = new Map(); this.next = 1; this.name = ''; }

  async init() {
    if (this.name) return this;
    const forced = new URLSearchParams(location.search).get('decoder'); // nur für Tests
    if ('BarcodeDetector' in globalThis && forced !== 'eigen') {
      try {
        if ((await BarcodeDetector.getSupportedFormats()).includes('qr_code')) {
          this.native = new BarcodeDetector({ formats: ['qr_code'] });
          this.name = 'Browser';
          return this;
        }
      } catch { /* weiter mit eigenem Decoder */ }
    }
    this.#fallback();
    return this;
  }

  #fallback() {
    this.native = null;
    this.name = 'Mixtape';
    try {
      this.worker = globalThis.MIXTAPE_WORKER?.() ?? new Worker(new URL('./decoder-worker.js', import.meta.url), { type: 'module' });
      this.worker.onmessage = ({ data }) => { this.pending.get(data.id)?.(data.codes); this.pending.delete(data.id); };
      this.worker.onerror = () => { this.worker = null; for (const done of this.pending.values()) done([]); this.pending.clear(); };
    } catch { this.worker = null; }
  }

  /** Liefert [{ text, corners }] in Koordinaten der übergebenen Zeichenfläche. */
  async detect(canvas, ctx) {
    if (this.native) {
      try {
        const found = await this.native.detect(canvas);
        return found.map((c) => ({ text: c.rawValue, corners: c.cornerPoints.map(({ x, y }) => ({ x, y })) }));
      } catch { this.#fallback(); }
    }
    const { width: w, height: h } = canvas;
    const img = ctx.getImageData(0, 0, w, h);
    if (!this.worker) {
      const { decodeRGBA } = await import('../core/qr-decode.js');
      this.turn = ((this.turn ?? -1) + 1) % 3;
      return decodeRGBA(img.data, w, h, { variant: [0, 2, 1][this.turn], unread: true });
    }
    const id = this.next++;
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      this.worker.postMessage({ id, buffer: img.data.buffer, w, h }, [img.data.buffer]);
    });
  }
}
