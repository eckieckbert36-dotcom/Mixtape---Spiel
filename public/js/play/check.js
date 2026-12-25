// Kartencheck: spielt jede Karte kurz und stumm an und merkt sich nur, ob sie läuft.
// Startet ausschließlich nach ausdrücklicher Zustimmung. Der Player bleibt dabei sichtbar,
// geprüft wird nacheinander, nie zwei Videos zugleich. Titel gibt diese Datei nie weiter.

import { REASONS } from './engine.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Prüft eine Quelle: laeuft, gesperrt, unklar, blockiert, netz, konfig, technik oder abbruch. */
export function probe(adapter, source, { stopped = () => false, now = () => performance.now(), sleep = wait, enough = 1.2, timeout = 15000 } = {}) {
  return new Promise((resolve) => {
    let done = false, playing = false, base = null;
    const end = (result, code = null) => { if (done) return; done = true; adapter.stop(); resolve({ result, code }); };
    adapter.load(source, {
      playing: () => { playing = true; }, paused() {}, buffering() {}, hint() {},
      ended: () => end('laeuft'), blocked: () => end('blockiert'),
      error: (kind, code) => end(kind === 'quelle' ? 'gesperrt' : kind, code),
    });
    const from = now();
    (async () => {
      while (!done) {
        await sleep(200);
        if (stopped()) return end('abbruch');
        if (playing) {
          const t = adapter.time();
          base ??= t;
          if (t - base >= enough) return end('laeuft');
        }
        if (now() - from > timeout) return end('unklar');
      }
    })();
  });
}

/**
 * Prüft Karten der Reihe nach. Eine Karte gilt als spielbar, sobald eine Quelle läuft.
 * Lehnt YouTube von Anfang an alles ab, liegt es am Gerät oder Netz und nicht an den Karten.
 * Deshalb werden Fehler erst gespeichert, wenn mindestens eine Karte gelaufen ist.
 */
const ALL_REFUSED = 6;
export async function checkCards(cards, { adapter, sourcesOf, report = async () => {}, onProgress = () => {}, stopped = () => false, online = () => true, sleep = wait, ...opts }) {
  const sum = { ok: [], bad: [], unclear: [], stoppedBy: null };
  let held = [];
  const note = async (r) => { if (sum.ok.length || r.status === 'abspielbar') { for (const h of [...held, r]) await report(h); held = []; } else held.push(r); };
  for (const [i, card] of cards.entries()) {
    onProgress({ index: i, total: cards.length, ...sum });
    let state = 'bad';
    for (const source of sourcesOf(card)) {
      if (stopped()) return { ...sum, stoppedBy: 'abbruch' };
      if (!online()) return { ...sum, stoppedBy: 'offline' };
      const { result, code } = await probe(adapter, source, { stopped, sleep, ...opts });
      if (['abbruch', 'netz', 'konfig', 'blockiert'].includes(result)) return { ...sum, stoppedBy: result };
      if (result === 'laeuft') {
        await note({ code: card.code, source, status: 'abspielbar', reason: 'Im Kartencheck abgespielt', errorCode: null });
        state = 'ok';
        break;
      }
      if (result === 'gesperrt') await note({ code: card.code, source, status: 'gemeldet', reason: REASONS[code] ?? `Fehler ${code}`, errorCode: code });
      else state = 'unclear';
      await sleep(300);
    }
    sum[state].push(card.code);
    if (!sum.ok.length && sum.bad.length >= ALL_REFUSED) return { ...sum, bad: [], stoppedBy: 'alles' };
    await sleep(300);
  }
  for (const h of held) await report(h);
  onProgress({ index: cards.length, total: cards.length, ...sum });
  return sum;
}

/** Stand einer Karte auf diesem Gerät aus den gespeicherten Beobachtungen. */
export function stateHere(card, sources, reports) {
  const mine = sources.map((q) => reports.get(`${card.code}|${q.videoId}`)?.status);
  if (mine.includes('abspielbar')) return 'ok';
  return mine.length === 0 || mine.every((s) => s === 'gemeldet') ? 'bad' : 'open';
}
