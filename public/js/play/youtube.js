// Offizieller eingebetteter YouTube-Player über die IFrame Player API.
// Der Player bleibt sichtbar, unverdeckt und bedienbar. Die Schnittstelle wird
// erst geladen, wenn der YouTube-Modus bewusst gewählt wurde und eine Karte startet.
// Vorgaben: https://developers.google.com/youtube/terms/required-minimum-functionality

const API = 'https://www.youtube.com/iframe_api';
let apiPromise = null;

function loadApi() {
  if (globalThis.YT?.Player) return Promise.resolve();
  apiPromise ??= new Promise((resolve, reject) => {
    const tag = document.createElement('script');
    tag.src = API;
    globalThis.onYouTubeIframeAPIReady = () => resolve();
    tag.onerror = () => { apiPromise = null; tag.remove(); reject(new Error('netz')); };
    document.head.append(tag);
  });
  return apiPromise;
}

/** Fehlercodes der IFrame API. 5 ist ein Playerfehler, 153 eine fehlende Herkunftsangabe. */
export function errorKind(code) {
  if ([2, 100, 101, 150].includes(code)) return 'quelle';
  if (code === 153) return 'konfig';
  return 'technik';
}

export class YouTubeAdapter {
  needsNetwork = true;

  /** log: nur zur Fehlersuche mit ?diagnose=1, zeichnet Ereignisse des Players auf. */
  constructor(box, { muted = false, log = () => {} } = {}) {
    this.log = log;
    this.box = box; // Element, in dem der Player sitzt
    this.muted = muted; // nur der Kartencheck läuft stumm
    this.player = null;
    this.ready = false;
    this.job = null;
  }

  /** Holt die Schnittstelle vorab, damit nach der Pause sofort Musik kommt. Spielt nichts ab. */
  warm() { loadApi().catch(() => {}); }

  load(source, cb) {
    const job = { source, cb, loadedAt: 0, changed: false };
    this.job = job;
    // Vorgabe von YouTube: Wiedergabe erst, wenn der Player überwiegend sichtbar ist.
    this.box.scrollIntoView?.({ block: 'nearest' });
    loadApi().then(() => { if (this.job === job) this.#begin(job); }, () => { if (this.job === job) cb.error('netz'); });
    job.timer = setTimeout(() => {
      if (this.job === job && (!this.ready || [-1, 5].includes(this.#state()))) cb.hint();
    }, 3000);
  }

  #begin(job) {
    const { videoId, start = 0 } = job.source;
    job.loadedAt = performance.now();
    this.log(`lade ${videoId}${this.player ? this.ready ? '' : ' (wartet)' : ' (neuer Player)'}`);
    if (this.player) {
      // Derselbe Player bleibt bestehen. So gilt ein früherer Fingertipp auf vielen
      // Geräten weiter, und es gibt nie zwei Player gleichzeitig.
      if (this.ready) this.player.loadVideoById({ videoId, startSeconds: start });
      return;
    }
    const mount = document.createElement('div');
    this.box.replaceChildren(mount);
    this.player = new YT.Player(mount, {
      width: '100%', height: '100%', videoId,
      // Kein autoplay-Parameter: Der Player würde sonst starten, bevor die Ereignisse
      // verbunden sind, und ein früher Fehler ginge verloren. Gestartet wird in onReady.
      playerVars: {
        autoplay: 0, playsinline: 1, controls: 1, rel: 0, start: Math.floor(start), hl: 'de',
        origin: location.origin, widget_referrer: location.href,
      },
      events: {
        onReady: () => {
          this.log('bereit');
          this.ready = true;
          // YouTube merkt sich die Lautstärke. Der Spielplayer soll nach einem Check nicht stumm bleiben.
          if (this.muted) this.player.mute(); else this.player.unMute();
          const now = this.job;
          if (!now) return this.player.stopVideo();
          if (now !== job) return this.player.loadVideoById({ videoId: now.source.videoId, startSeconds: now.source.start || 0 });
          this.player.playVideo();
        },
        onStateChange: ({ data }) => this.#onState(data),
        onError: ({ data }) => this.#onError(data),
        onAutoplayBlocked: () => { if (this.#current()) this.job.cb.blocked(); },
      },
    });
  }

  #state() { try { return this.player?.getPlayerState?.() ?? -1; } catch { return -1; } }

  /** Gehört die Rückmeldung zum aktuell gewünschten Video? */
  #current() {
    if (!this.job) return false;
    let id = null;
    try { id = new URL(this.player.getVideoUrl()).searchParams.get('v'); } catch { /* noch keine Adresse */ }
    return !id || id === this.job.source.videoId;
  }

  #onState(s) {
    this.log(`Zustand ${s}${this.#current() ? '' : ' von anderem Video'}`);
    if (!this.#current()) return;
    const { cb } = this.job;
    this.job.changed = true;
    if (s === 1) this.job.failed = undefined;
    if (s === -1 && this.job.failed !== undefined) return this.#judge(this.job, 400);
    if (s === 1) cb.playing();
    else if (s === 2) cb.paused();
    else if (s === 3) cb.buffering();
    else if (s === 0) cb.ended();
  }

  #onError(code) {
    const job = this.job;
    this.log(`Fehler ${code}, Zustand ${this.#state()}, ${this.#current() ? 'aktuell' : 'anderes Video'}`);
    if (!job) return;
    // Beim ersten Video steht der Player dann auf -1. Bei jedem weiteren meldet YouTube den Fehler
    // noch während des Ladens (Zustand 3) und geht erst danach auf -1. Umgekehrt kann direkt nach
    // einem Wechsel ein Fehler des alten Videos eintreffen. Deshalb kurz warten und nur gelten
    // lassen, wenn das neue Video dann weder lädt noch läuft.
    job.failed = code;
    this.#judge(job, job.changed || performance.now() - job.loadedAt >= 400 ? 0 : 400);
  }

  #judge(job, ms) {
    setTimeout(() => {
      if (this.job === job && job.failed !== undefined && this.#current() && ![1, 3].includes(this.#state())) { const code = job.failed; job.failed = undefined; job.cb.error(errorKind(code), code); }
    }, ms);
  }

  play() { if (this.ready) this.player.playVideo(); }
  pause() { if (this.ready) this.player.pauseVideo(); }
  seek(t) { if (this.ready) this.player.seekTo(t, true); }
  time() { try { return this.player?.getCurrentTime?.() ?? 0; } catch { return 0; } }
  duration() { try { return this.player?.getDuration?.() ?? 0; } catch { return 0; } }
  stop() {
    clearTimeout(this.job?.timer);
    this.job = null;
    if (this.ready) try { this.player.stopVideo(); } catch { /* Player nicht bereit */ }
  }
}
