// Kamera und Suchschleife. Startet nur auf Wunsch und gibt die Kamera immer wieder frei.

import { Decoder } from './decoder.js';
import { pickCode } from './auswahl.js';

export class CameraError extends Error {
  constructor(kind) { super(kind); this.kind = kind; }
}
const KINDS = {
  NotAllowedError: 'verweigert', SecurityError: 'verweigert', PermissionDeniedError: 'verweigert',
  NotFoundError: 'keine', OverconstrainedError: 'keine', NotSupportedError: 'keine', NotReadableError: 'belegt', AbortError: 'belegt',
};
const CROP = 1.5; // Ausschnitt größer als der Rahmen, um Nachbarcodes zu bemerken
const MAX_SIDE = 640;

export class Scanner {
  constructor(video, frameEl) {
    this.video = video;
    this.frameEl = frameEl;
    this.decoder = new Decoder();
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.run = 0;
    this.stream = null;
  }

  get active() { return !!this.stream; }

  /** onResult bekommt { status, text } für jedes ausgewertete Bild. */
  async start({ deviceId, onResult, onEnded }) {
    this.stop();
    const run = ++this.run;
    if (!navigator.mediaDevices?.getUserMedia) throw new CameraError(globalThis.isSecureContext ? 'keine' : 'unsicher');
    let stream;
    const size = { width: { ideal: 1280 }, height: { ideal: 960 } };
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: deviceId ? { deviceId: { exact: deviceId }, ...size } : { facingMode: { ideal: 'environment' }, ...size },
      });
    } catch (e) {
      if (run !== this.run) return false;
      if (deviceId && KINDS[e.name] === 'keine') return this.start({ onResult, onEnded });
      throw new CameraError(KINDS[e.name] ?? 'belegt');
    }
    // Inzwischen abgebrochen? Dann den späten Zugriff sofort wieder freigeben.
    if (run !== this.run) { stream.getTracks().forEach((t) => t.stop()); return false; }
    this.stream = stream;
    const track = stream.getVideoTracks()[0];
    track.addEventListener('ended', () => { if (run === this.run) { this.stop(); onEnded?.(); } });
    track.applyConstraints?.({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
    this.video.srcObject = stream;
    this.video.muted = true;
    this.video.setAttribute('playsinline', '');
    await this.video.play().catch(() => {});
    await this.decoder.init();
    if (run === this.run) this.#loop(run, onResult);
    return run === this.run;
  }

  stop() {
    this.run++;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    if (this.video.srcObject) { this.video.pause(); this.video.srcObject = null; }
  }

  get torch() { return !!this.stream?.getVideoTracks()[0].getCapabilities?.().torch; }
  setTorch(on) { return this.stream?.getVideoTracks()[0].applyConstraints({ advanced: [{ torch: on }] }).catch(() => {}); }

  async cameras() {
    try { return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput' && d.deviceId); } catch { return []; }
  }
  get deviceId() { return this.stream?.getVideoTracks()[0].getSettings?.().deviceId; }

  async #loop(run, onResult) {
    while (run === this.run) {
      const began = performance.now();
      if (this.video.readyState >= 2 && this.video.videoWidth) {
        const res = await this.#frame();
        if (run !== this.run) return; // Antwort eines beendeten Scans verwerfen
        if (res) onResult(res);
        if (run !== this.run) return;
      }
      await new Promise((r) => setTimeout(r, Math.max(16, 70 - (performance.now() - began))));
    }
  }

  async #frame() {
    const v = this.video.getBoundingClientRect(), f = this.frameEl.getBoundingClientRect();
    const vw = this.video.videoWidth, vh = this.video.videoHeight;
    if (!v.width || !f.width) return null;
    const scale = Math.max(v.width / vw, v.height / vh); // object-fit: cover
    const ox = v.left - (vw * scale - v.width) / 2, oy = v.top - (vh * scale - v.height) / 2;
    const frame = { x: (f.left - ox) / scale, y: (f.top - oy) / scale, w: f.width / scale, h: f.height / scale };
    const pad = (frame.w * (CROP - 1)) / 2;
    const x = Math.max(0, frame.x - pad), y = Math.max(0, frame.y - pad);
    const w = Math.min(vw, frame.x + frame.w + pad) - x, h = Math.min(vh, frame.y + frame.h + pad) - y;
    if (w < 40 || h < 40) return null;
    const k = Math.min(1, MAX_SIDE / Math.max(w, h));
    const cw = Math.round(w * k), ch = Math.round(h * k);
    if (this.canvas.width !== cw || this.canvas.height !== ch) { this.canvas.width = cw; this.canvas.height = ch; }
    this.ctx.drawImage(this.video, x, y, w, h, 0, 0, cw, ch);
    const codes = await this.decoder.detect(this.canvas, this.ctx);
    const pick = pickCode(codes, { x: (frame.x - x) * k, y: (frame.y - y) * k, w: frame.w * k, h: frame.h * k });
    return { status: pick.status, text: pick.code?.text ?? null };
  }
}
