// Gemeinsame Werkzeuge der Browsertests.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { serve } from '../../tools/serve.mjs';

export const root = fileURLToPath(new URL('../..', import.meta.url));
export const videos = process.env.MIXTAPE_KAMERA ?? path.join(os.tmpdir(), 'mixtape-kamera');
if (!fs.existsSync(path.join(videos, 'neu-01.y4m'))) execFileSync('python3', [path.join(root, 'tests/extern/kamerabilder.py'), videos], { stdio: 'inherit' });

async function loadPlaywright() {
  try { return await import('playwright'); } catch {
    return createRequire(`${execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim()}/x.js`)('playwright');
  }
}
const pw = await loadPlaywright();
export const chromium = pw.chromium ?? pw.default.chromium;

/** Nachgebaute YouTube-Schnittstelle. Sie prüft Ablauf und Fehlerfälle, nicht echte Wiedergabe. */
export const YT_MOCK = `
(() => {
  const cfg = window.__yt = window.__yt || { video: {}, log: [], players: [], maxPlaying: 0 };
  const params = () => JSON.parse(sessionStorage.getItem('yt') || '{}');
  class Player {
    constructor(mount, opt) {
      this.opt = opt; this.state = -1; this.t = opt.playerVars.start || 0; this.id = opt.videoId; this.playing = false; this.gen = 0;
      const f = document.createElement('iframe');
      f.src = 'https://www.youtube.com/embed/' + opt.videoId + '?origin=' + encodeURIComponent(opt.playerVars.origin);
      f.width = opt.width; f.height = opt.height; f.allow = 'autoplay';
      mount.replaceWith(f); this.f = f; cfg.players.push(this); cfg.log.push(['neu', opt.videoId, opt.playerVars.origin]);
      this.clock = setInterval(() => { if (this.playing) this.t += 0.1 * (params().tempo || 1); }, 100);
      if (opt.playerVars.autoplay) this.lost = true;
      setTimeout(() => { this.ready = true; opt.events.onReady({ target: this }); }, 60);
    }
    how() { return params()[this.id] || params()['*'] || 'ok'; }
    emit(s) { this.state = s; this.playing = s === 1; const n = cfg.players.filter(p => p.playing).length; cfg.maxPlaying = Math.max(cfg.maxPlaying, n); this.opt.events.onStateChange({ target: this, data: s }); }
    begin(gesture) {
      const g = ++this.gen, how = this.how(); cfg.log.push(['start', this.id, how, !!this.muted, this.f.getBoundingClientRect().height]);
      const later = (ms, fn) => setTimeout(() => { if (g === this.gen) fn(); }, ms);
      if (/^err/.test(how) && this.lost) { this.lost = false; return; } // zu früh gestartet, Meldung verloren
      // Reihenfolge wie beim echten Player am 25.12.2026: erstes Video sofort Fehler, jedes weitere -1, 3, Fehler, -1.
      if (/^err/.test(how)) {
        if (cfg.players[0] === this && !this.later) { this.later = true; later(80, () => { this.state = -1; this.opt.events.onError({ data: Number(how.slice(3)) }); }); return; }
        later(20, () => { this.emit(-1); this.emit(3); });
        later(100, () => { this.opt.events.onError({ data: Number(how.slice(3)) }); this.emit(-1); });
        return;
      }
      this.later = true;
      if (how === 'langsam') { later(100, () => this.emit(3)); return; }
      if (how === 'blockiert' && !gesture) { later(120, () => { this.emit(-1); this.opt.events.onAutoplayBlocked({ target: this }); }); return; }
      if (how === 'spaeterFehler') { setTimeout(() => this.opt.events.onError({ data: 150 }), 700); }
      later(60, () => { this.emit(3); later(120, () => this.emit(1)); });
    }
    loadVideoById(o) { this.id = o.videoId; this.t = o.startSeconds || 0; this.playing = false; this.state = -1; this.begin(false); }
    playVideo() { if (this.playing) return; if (this.state === 2) { this.emit(1); return; } this.begin(!!this.once); this.once = true; }
    pauseVideo() { if (this.playing || this.state === 3) { this.gen++; this.emit(2); } }
    stopVideo() { this.gen++; this.playing = false; this.state = 5; cfg.log.push(['stopp', this.id]); }
    seekTo(t) { this.t = t; }
    mute() { this.muted = true; } unMute() { this.muted = false; }
    getCurrentTime() { return this.t; } getDuration() { return 200; } getPlayerState() { return this.state; }
    getVideoUrl() { return 'https://www.youtube.com/watch?v=' + this.id; }
  }
  window.YT = { Player, PlayerState: { PLAYING: 1 } };
  setTimeout(() => window.onYouTubeIframeAPIReady && window.onYouTubeIframeAPIReady(), 30);
})();`;

/** Kopie von dist/ mit dem Startkatalog, damit Tests nicht vom gepflegten Katalog abhängen. */
export async function site({ unterordner = '' } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'mixsite-')), dir = path.join(base, unterordner);
  fs.cpSync(path.join(root, 'dist'), dir, { recursive: true });
  const file = path.join(dir, 'katalog/katalog.json');
  fs.copyFileSync(path.join(root, 'beispiele/Startkatalog.json'), file);
  const s = await serve(base);
  return { ...s, dir, url: `http://localhost:${s.port}/${unterordner ? `${unterordner}/` : ''}`, write: (c) => fs.writeFileSync(file, typeof c === 'string' || Buffer.isBuffer(c) ? c : JSON.stringify(c)), close: () => { s.server.close(); fs.rmSync(base, { recursive: true, force: true }); } };
}

/** Startet Chromium mit simulierter Kamera. karte(name) legt eine andere Karte vor die Linse. */
export async function browserMitKamera({ permission = true } = {}) {
  const feed = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mixcam-')), 'kamera.y4m');
  const karte = (name) => { fs.copyFileSync(path.join(videos, `${name}.y4m`), `${feed}.neu`); fs.renameSync(`${feed}.neu`, feed); };
  karte('leer');
  const browser = await chromium.launch({
    args: ['--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${feed}`, '--autoplay-policy=no-user-gesture-required',
      `--use-fake-ui-for-media-stream${permission ? '' : '=deny'}`],
  });
  return { browser, karte };
}

export const PHONE = { viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'de-DE', timezoneId: 'Europe/Berlin' };

/** Neue Seite wie auf einem Handy, YouTube ist nachgebaut. */
export async function handy(browser, url, { settings = { mode: 'youtube', youtubeOk: true, cameraOk: true }, yt = {}, context = {}, api = 'ok', path: p = '' } = {}) {
  const ctx = await browser.newContext({ ...PHONE, ...context });
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') page.errors.push(m.text()); });
  await ctx.route('https://www.youtube.com/**', (r) => {
    if (r.request().url().includes('iframe_api')) return api === 'ok' ? r.fulfill({ contentType: 'text/javascript', body: YT_MOCK }) : r.abort();
    return r.fulfill({ contentType: 'text/html', body: '<body style="margin:0;background:#222;color:#aaa;font:16px sans-serif;display:grid;place-items:center;height:100vh">Nachgebauter Testplayer</body>' });
  });
  await page.addInitScript(({ s, y }) => {
    if (s && !localStorage.getItem('mixtape.einstellungen')) localStorage.setItem('mixtape.einstellungen', JSON.stringify(s));
    if (!sessionStorage.getItem('yt')) sessionStorage.setItem('yt', JSON.stringify(y));
  }, { s: settings && { flip: 0, ...settings }, y: yt });
  await page.goto(url + p);
  await page.waitForSelector('html[data-bereit]');
  page.phase = (name, timeout = 15000) => page.waitForFunction((n) => n === document.querySelector('[data-ansicht="spiel"]')?.dataset.phase && !document.querySelector('[data-ansicht="spiel"]').hidden, name, { timeout });
  return page;
}
