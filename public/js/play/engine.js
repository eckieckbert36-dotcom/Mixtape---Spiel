// Ablauf einer Wiedergabe, unabhängig von der Musikquelle.
// Ein Durchlauf versucht jede Quelle höchstens einmal. Rückmeldungen aus
// früheren Ladevorgängen tragen eine alte Nummer und werden verworfen.

export const HELP_AFTER = 8000;
const TICK = 200;

export class Engine {
  constructor({ onChange, report = () => {}, online = () => navigator.onLine !== false, now = () => performance.now(), every = (fn, ms) => setInterval(fn, ms), clear = (id) => clearInterval(id) }) {
    Object.assign(this, { onChange, report, online, now, every, clear });
    this.gen = 0;
    this.round = null;
    this.state = this.#fresh();
  }

  #fresh() { return { phase: 'ruhe', reason: null, help: false, hint: false, index: -1, count: 0, played: 0, limit: 0, position: 0, duration: 0 }; }
  #set(patch) { this.state = { ...this.state, ...patch }; this.onChange(this.state); }

  /** round: { code, sources: [{ id, start, … }], adapter, limit (Sekunden, 0 = ganzer Titel) } */
  start(round) {
    this.stop();
    this.round = round;
    this.tried = new Set();
    this.confirmed = new Set();
    this.state = { ...this.#fresh(), count: round.sources.length, limit: round.limit };
    this.timer = this.every(() => this.#tick(), TICK);
    if (!round.sources.length) return this.#fail('keineQuelle');
    this.#load(0);
  }

  stop() {
    this.gen++;
    if (this.timer) this.clear(this.timer);
    this.timer = null;
    this.round?.adapter.stop();
    this.round = null;
    this.state = this.#fresh();
  }

  #load(index) {
    const { sources, adapter } = this.round;
    const source = sources[index];
    const gen = ++this.gen;
    adapter.stop();
    this.tried.add(source.id);
    this.lastTime = null;
    this.lastWall = this.now();
    this.progressAt = this.now();
    this.#set({ phase: 'laden', reason: null, help: false, hint: false, index, played: 0, position: 0, duration: 0 });
    if (adapter.needsNetwork && !this.online()) return this.#fail('offline');
    const on = (fn) => (...a) => { if (gen === this.gen && this.round) fn(...a); };
    adapter.load(source, {
      playing: on(() => {
        this.progressAt = this.now();
        this.lastTime = null;
        this.lastWall = this.now();
        this.#set({ phase: 'laeuft', reason: null, help: false, hint: false, ...(this.state.phase === 'fertig' ? { played: 0 } : {}) });
      }),
      paused: on(() => {
        if (['fertig', 'ende', 'fehler', 'blockiert'].includes(this.state.phase)) return;
        // Pause, bevor überhaupt etwas lief: Der Browser hat den Start verhindert.
        this.#set({ phase: this.state.phase === 'laden' ? 'blockiert' : 'pause', help: false });
      }),
      buffering: on(() => { if (this.state.phase === 'laeuft') { this.progressAt = this.now(); this.#set({ phase: 'puffert' }); } }),
      ended: on(() => this.#set({ phase: 'ende', help: false })),
      blocked: on(() => this.#set({ phase: 'blockiert', help: false })),
      hint: on(() => { if (this.state.phase === 'laden') this.#set({ hint: true }); }),
      error: on((kind, code) => this.#error(source, kind, code)),
    });
  }

  #error(source, kind, code) {
    if (kind === 'quelle') {
      this.report({ code: this.round.code, source, status: 'gemeldet', reason: REASONS[code] ?? `Fehler ${code}`, errorCode: code });
      const next = this.round.sources.findIndex((q) => !this.tried.has(q.id));
      return next >= 0 ? this.#load(next) : this.#fail('keineQuelle');
    }
    // Netz-, Konfigurations- und Technikfehler sagen nichts über die Karte aus.
    if (kind === 'netz') return this.#fail(this.online() ? 'netz' : 'offline');
    this.#fail(kind);
  }

  #fail(reason) {
    this.gen++;
    this.round?.adapter.stop();
    this.#set({ phase: 'fehler', reason, help: false, hint: false });
  }

  #tick() {
    if (!this.round) return;
    const wall = this.now();
    const { phase } = this.state;
    if (phase === 'laeuft') {
      const t = this.round.adapter.time();
      const dt = this.lastTime === null ? 0 : t - this.lastTime;
      const passed = (wall - this.lastWall) / 1000;
      const patch = { position: t, duration: this.round.adapter.duration?.() ?? 0 };
      // Nur echter Fortschritt zählt, keine Sprünge und keine Wartezeit.
      if (dt > 0.01) {
        this.progressAt = wall;
        if (dt <= passed * 1.5 + 0.4) patch.played = this.state.played + dt;
        if (this.state.help) patch.help = false;
      }
      this.lastTime = t;
      this.lastWall = wall;
      this.#set(patch);
      const source = this.round.sources[this.state.index];
      if (this.state.played >= 3 && !this.confirmed.has(source.id)) {
        this.confirmed.add(source.id);
        this.report({ code: this.round.code, source, status: 'abspielbar', reason: 'Im Spiel abgespielt', errorCode: null });
      }
      if (this.state.limit && this.state.played >= this.state.limit) {
        this.#set({ phase: 'fertig' });
        this.round.adapter.pause();
        return;
      }
    }
    if (['laden', 'puffert', 'laeuft'].includes(phase) && !this.state.help && wall - this.progressAt >= HELP_AFTER) {
      this.#set({ help: true, reason: this.round.adapter.needsNetwork && !this.online() ? 'offline' : 'langsam' });
    }
  }

  // ---- Bedienung ----
  pause() { if (this.round && ['laeuft', 'puffert'].includes(this.state.phase)) { this.round.adapter.pause(); this.#set({ phase: 'pause' }); } }

  /** Weiter, Musik starten. Muss direkt aus einem Fingertipp aufgerufen werden. */
  resume() {
    if (!this.round) return;
    const { phase } = this.state;
    if (phase === 'fertig') this.#set({ played: 0 });
    if (phase === 'ende') return this.restart();
    this.progressAt = this.now();
    this.lastTime = null;
    if (['blockiert', 'laden'].includes(phase)) this.#set({ phase: 'laden', hint: false });
    this.round.adapter.play();
  }

  restart() {
    if (!this.round || this.state.phase === 'fehler') return;
    this.progressAt = this.now();
    this.lastTime = null;
    this.#set({ played: 0 });
    this.round.adapter.seek(this.round.sources[this.state.index].start || 0);
    this.round.adapter.play();
  }

  /** Neuer Durchlauf, beginnt bei der zuletzt benutzten Quelle. */
  retry() {
    if (!this.round?.sources.length) return;
    this.tried = new Set();
    this.#load(this.state.reason === 'keineQuelle' || this.state.index < 0 ? 0 : this.state.index);
  }

  otherSource() {
    const n = this.round?.sources.length ?? 0;
    if (n < 2) return;
    this.#load((this.state.index + 1) % n);
  }
}

export const REASONS = {
  2: 'Video-ID wird nicht akzeptiert (Fehler 2)',
  100: 'Video gelöscht oder privat (Fehler 100)',
  101: 'Einbetten nicht erlaubt (Fehler 101)',
  150: 'YouTube verweigert hier die Wiedergabe, zum Beispiel Einbetten verboten oder regional gesperrt (Fehler 150)',
};
