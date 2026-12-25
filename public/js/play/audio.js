// Wiedergabe eigener Audiodateien und des Testtons über genau ein Audio-Element.

/** Eine Zehntelsekunde Stille. Ein leerer Clip würde auf iOS keine Freigabe bewirken. */
const SILENCE = `data:audio/wav;base64,UklGRkQDAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YSADAACA${'gICA'.repeat(266)}gA==`;

export class AudioAdapter {
  needsNetwork = false;

  constructor(el, { artwork } = {}) {
    this.el = el;
    this.artwork = artwork;
    this.url = null;
    this.job = null;
  }

  /** In einem Fingertipp aufrufen: Danach darf das Element auf iOS auch ohne Tipp starten. */
  unlock() {
    if (this.job) return;
    this.el.src = SILENCE;
    this.el.play().then(() => { if (!this.job) this.el.pause(); }, () => {});
  }

  load(source, cb) {
    this.stop();
    const job = { cb, off: new AbortController() };
    this.job = job;
    const on = (type, fn) => this.el.addEventListener(type, () => { if (this.job === job) fn(); }, { signal: job.off.signal });
    on('playing', () => cb.playing());
    on('pause', () => { if (!this.el.ended && this.el.currentTime > 0) cb.paused(); });
    on('waiting', () => cb.buffering());
    on('ended', () => cb.ended());
    on('error', () => { if (this.el.getAttribute('src')) cb.error('datei'); });
    if (source.start) on('loadedmetadata', () => { this.el.currentTime = Math.min(source.start, this.el.duration || source.start); });
    this.url = URL.createObjectURL(source.blob);
    this.el.src = this.url;
    this.#neutralMediaInfo();
    this.play();
  }

  play() {
    const job = this.job;
    if (!job) return;
    this.el.play().catch((e) => {
      if (this.job !== job || e.name === 'AbortError') return;
      if (e.name === 'NotAllowedError') job.cb.blocked();
      else job.cb.error('datei');
    });
  }
  pause() { this.el.pause(); }
  seek(t) { try { this.el.currentTime = t; } catch { /* noch keine Metadaten */ } }
  time() { return this.el.currentTime || 0; }
  duration() { return Number.isFinite(this.el.duration) ? this.el.duration : 0; }

  stop() {
    this.job?.off.abort();
    this.job = null;
    this.el.pause();
    if (this.url) {
      this.el.removeAttribute('src');
      this.el.load();
      URL.revokeObjectURL(this.url);
      this.url = null;
    }
  }

  /** Sperrbildschirm und Bluetooth bekommen nur neutrale Angaben, soweit das System das übernimmt. */
  #neutralMediaInfo() {
    const ms = navigator.mediaSession;
    if (!ms || typeof MediaMetadata === 'undefined') return;
    ms.metadata = new MediaMetadata({ title: 'Mixtape', artist: 'Verdeckte Karte', album: '', artwork: this.artwork ? [{ src: this.artwork, sizes: '512x512', type: 'image/png' }] : [] });
    const set = (a, fn) => { try { ms.setActionHandler(a, fn); } catch { /* nicht unterstützt */ } };
    set('play', () => this.play());
    set('pause', () => this.pause());
    for (const a of ['nexttrack', 'previoustrack', 'seekto']) set(a, null);
  }
}

/** Entfernt ID3-Angaben aus MP3-Dateien, damit Titel und Cover gar nicht erst in der Kopie stecken. */
export async function stripTags(blob) {
  const head = new Uint8Array(await blob.slice(0, 10).arrayBuffer());
  let from = 0, to = blob.size;
  if (String.fromCharCode(...head.subarray(0, 3)) === 'ID3') {
    from = 10 + ((head[6] & 127) << 21 | (head[7] & 127) << 14 | (head[8] & 127) << 7 | (head[9] & 127)) + (head[5] & 0x10 ? 10 : 0);
  } else if (!(head[0] === 0xff && (head[1] & 0xe0) === 0xe0)) return blob; // kein MP3
  const tail = new Uint8Array(await blob.slice(Math.max(0, to - 128), Math.max(0, to - 125)).arrayBuffer());
  if (String.fromCharCode(...tail) === 'TAG') to -= 128;
  return from < to ? blob.slice(from, to, blob.type || 'audio/mpeg') : blob;
}

/** Selbst erzeugter Testton: kurze Pieptöne, je Karte eine andere Tonhöhe. Keine Musik. */
export function testTone(number = 1, seconds = 60) {
  const rate = 8000, n = rate * seconds, buf = new ArrayBuffer(44 + n), v = new DataView(buf);
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + n, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate, true);
  v.setUint16(32, 1, true); v.setUint16(34, 8, true); str(36, 'data'); v.setUint32(40, n, true);
  const freq = 330 * 2 ** (((number - 1) % 12) / 12);
  for (let i = 0; i < n; i++) {
    const t = i / rate, beat = t % 1;
    const env = beat < 0.35 ? Math.min(1, beat / 0.01, (0.35 - beat) / 0.05) : 0;
    v.setUint8(44 + i, 128 + Math.round(70 * env * Math.sin(2 * Math.PI * freq * t)));
  }
  return new Blob([buf], { type: 'audio/wav' });
}
