// Spielansicht: verbindet Scanner, Katalog, Wiedergabe und Oberfläche.
// Titel und Interpret gelangen erst nach „Lösung anzeigen“ in die Seite.

import { $, el, plural, dateTime, download } from './dom.js';
import { setupServiceWorker } from './app-update.js';
import { BUILD } from '../version.js';
import { settings, reports } from '../store/db.js';
import { fetchPublished, readStored, readDraft, store, same } from '../store/katalog.js';
import { CatalogIndex, emptyCatalog, validateCatalog } from '../core/catalog.js';
import { classifyScan, parseManual, shortCode, parseCode } from '../core/codes.js';
import { Scanner } from '../scan/scanner.js';
import { Confirm } from '../scan/auswahl.js';
import { Engine } from '../play/engine.js';
import { YouTubeAdapter } from '../play/youtube.js';
import { AudioAdapter, testTone } from '../play/audio.js';
import { files, codeFromFilename } from '../play/dateien.js';
import { checkCards, stateHere } from '../play/check.js';

// ------------------------------------------------------------------ Zustand

let index = new CatalogIndex(emptyCatalog());
let catalogInfo = { from: 'leer', checkedAt: null, error: null, pending: null, draft: false };
let roundNo = 0;          // jede neue Karte entwertet ältere Antworten
let current = null;       // { card, code, label, adapterName }
let sessionStarted = false;
let fileMap = new Map();
let shownUntil = 0;       // „Karte erkannt“ kurz stehen lassen

const scanner = new Scanner($('kamera'), $('scanrahmen'));
const youtube = new YouTubeAdapter($('player'));
const audio = new AudioAdapter($('ton'), { artwork: new URL('../../icons/icon-512.png', import.meta.url).href });
const engine = new Engine({ onChange: renderPlay, report: (r) => { reports.add(r); } });
const mode = () => settings.all.mode;

// ------------------------------------------------------------------ Ansichten

let view = null;
function show(name) {
  if (view === 'scanner' && name !== 'scanner') scanner.stop();
  if (view === 'spiel' && name !== 'spiel') { clearInterval(turnTimer); engine.stop(); hideSolution(); releaseWakeLock(); }
  if (view === 'check' && name !== 'check') stopCheck();
  const before = view;
  view = name;
  for (const s of document.querySelectorAll('[data-ansicht]')) s.hidden = s.dataset.ansicht !== name;
  if (before === 'dateien') { closeProposal(); $('dateiliste').replaceChildren(); $('dateinamen').checked = false; }
  if (name === 'start') { roundNo++; current = null; renderStart(); }
  if (name === 'nummer') renderNumber();
  if (name === 'einstellungen') renderSettings();
  if (name === 'dateien') renderFiles();
  if (name === 'check') renderCheck();
  if (name !== 'start' && (before === 'start' || before === null) && history.state?.view !== 'offen') history.pushState({ view: 'offen' }, '');
  const h = document.querySelector(`[data-ansicht="${name}"] h1`);
  if (h && before) { h.tabIndex = -1; h.focus({ preventScroll: true }); }
}
addEventListener('popstate', () => { if (view !== 'start' && mode()) show('start'); });
document.addEventListener('click', (e) => { const b = e.target.closest('[data-gehe]'); if (b) show(b.dataset.gehe); });

const MODE_NAME = { youtube: 'YouTube mit Spielleitung', lokal: 'Alle raten mit' };
const limitText = (s) => (s ? `${s} Sekunden` : 'ganzer Titel');

async function renderStart() {
  const c = index.catalog, n = index.activeCards().length;
  const names = c.editions.filter((e) => index.activeCards(e.id).length).map((e) => e.name);
  $('start-edition').textContent = n ? `${names.length > 2 ? `${names.length} Editionen` : names.join(', ')} mit ${plural(n, 'Karte', 'Karten')}` : 'Noch keine Karten geladen';
  $('start-modus').textContent = `${MODE_NAME[mode()] ?? ''}, ${limitText(settings.all.limit)}`;
  $('entwurf-hinweis').hidden = !catalogInfo.draft;
  $('entwurf-hinweis').textContent = 'Entwurf-Vorschau, nur auf diesem Gerät';
  renderCatalogLine();
  const gap = $('start-luecke');
  gap.hidden = true;
  if (mode() === 'lokal') {
    fileMap = await files.list();
    const missing = index.activeCards().filter((k) => !fileMap.has(k.code)).length;
    if (missing && view === 'start') {
      gap.hidden = false;
      gap.textContent = missing === n ? 'Noch keine Audiodateien. Jetzt zuordnen' : `Für ${plural(missing, 'Karte', 'Karten')} fehlt eine Datei. Jetzt prüfen`;
    }
  }
}

function catalogLine() {
  const { version } = index.catalog, i = catalogInfo;
  if (i.draft) return `Entwurf auf Basis von Katalog Version ${version}`;
  if (i.from === 'leer') return i.error ? `Kein Katalog. ${i.error}` : 'Katalog wird geladen';
  if (i.pending) return `Katalog Version ${version}. Version ${i.pending} gilt ab dem nächsten Start`;
  if (i.error) return `Katalog Version ${version}, möglicherweise veraltet. Zuletzt geprüft: ${dateTime(i.checkedAt)}`;
  return i.from === 'server' ? `Katalog Version ${version}, aktuell` : `Katalog Version ${version}, wird geprüft`;
}
function renderCatalogLine() { $('katalog-stand').textContent = catalogLine(); }

// ------------------------------------------------------------------ Katalog

function useCatalog(catalog) { index = new CatalogIndex(catalog); }

async function loadCatalog() {
  if (settings.all.useDraft) {
    const d = await readDraft();
    if (d && validateCatalog(d.catalog).ok) {
      useCatalog(d.catalog);
      catalogInfo = { ...catalogInfo, from: 'entwurf', draft: true };
      return;
    }
    settings.set({ useDraft: false });
  }
  const stored = await readStored();
  if (stored) { useCatalog(stored.catalog); catalogInfo = { from: 'geraet', checkedAt: stored.checkedAt, error: null, pending: null, draft: false }; }
}

/** Neue Fassungen gelten sofort nur, solange noch keine Runde begonnen hat. */
async function refreshCatalog() {
  if (catalogInfo.draft) return;
  try {
    const rec = await fetchPublished();
    const stored = await readStored();
    if (catalogInfo.draft) return;
    const isNew = !same(rec, stored);
    await store(rec);
    if (isNew && sessionStarted && catalogInfo.from !== 'leer') catalogInfo = { ...catalogInfo, error: null, checkedAt: rec.checkedAt, pending: rec.catalog.version };
    else {
      if (!catalogInfo.pending) { useCatalog(rec.catalog); catalogInfo = { from: 'server', checkedAt: rec.checkedAt, error: null, pending: null, draft: false }; }
    }
  } catch (e) {
    catalogInfo = { ...catalogInfo, error: e.message };
  }
  if (view === 'start') renderStart();
  if (view === 'einstellungen') renderSettings();
}

// ------------------------------------------------------------------ Einrichtung

$('wahl-youtube').onclick = () => show('youtube-ok');
$('wahl-lokal').onclick = () => { settings.set({ mode: 'lokal' }); files.persist(); show(index.activeCards().length ? 'dateien' : 'start'); };
$('youtube-ja').onclick = () => { settings.set({ mode: 'youtube', youtubeOk: true }); show('start'); };
$('youtube-nein').onclick = () => show(mode() ? 'einstellungen' : 'modus');
$('zu-einstellungen').onclick = () => show('einstellungen');
$('start-luecke').onclick = () => show('dateien');
$('zur-nummer').onclick = () => show('nummer');

// ------------------------------------------------------------------ Scannen

let lastText = null, lastSeen = null, messageUntil = 0, busy = false, unreadSince = null;
const confirm = new Confirm();

$('scannen').onclick = () => { lastText = null; openScanner(); };
$('kamera-ja').onclick = () => { settings.set({ cameraOk: true }); openScanner(); };
$('kf-nochmal').onclick = () => openScanner();
$('nummer-scan').onclick = () => openScanner();
$('scan-abbrechen').onclick = () => show('start');
$('scan-nummer').onclick = () => show('nummer');

async function openScanner() {
  roundNo++;
  engine.stop();
  hideSolution();
  if (mode() === 'lokal') audio.unlock();
  if (!settings.all.cameraOk) return show('kamera-ok');
  sessionStarted = true;
  show('scanner');
  busy = false;
  confirm.reset();
  lastSeen = { since: null, gone: null };
  $('scanrahmen').classList.remove('treffer');
  $('licht').hidden = true;
  $('kamera-wechsel').hidden = true;
  setTorchButton(false);
  say('Kamera startet', 0);
  try {
    const ok = await scanner.start({ deviceId: settings.all.cameraId, onResult, onEnded: () => { if (view === 'scanner') cameraProblem('belegt'); } });
    if (!ok) return;
    say('Karte in den Rahmen halten', 0);
    $('licht').hidden = !scanner.torch;
    $('kamera-wechsel').hidden = (await scanner.cameras()).length < 2;
  } catch (e) {
    if (view === 'scanner') cameraProblem(e.kind ?? 'belegt');
  }
}

function say(text, hold = 1600) {
  if ($('scanmeldung').textContent !== text) $('scanmeldung').textContent = text;
  messageUntil = performance.now() + hold;
}
const sayIdle = (text) => { if (performance.now() > messageUntil) say(text, 0); };

function onResult({ status, text }) {
  if (busy || view !== 'scanner') return;
  const now = performance.now(), sure = confirm.add({ status, text }, now);
  unreadSince = status === 'unlesbar' ? unreadSince ?? now : null;
  if (status !== 'treffer') {
    lastSeen.gone ??= now;
    lastSeen.since = null;
    if (now - lastSeen.gone > 500) lastText = null; // Karte war weg: dieselbe Karte darf sofort wieder
    if (status === 'mehrere') say('Mehrere Codes im Bild. Geh näher an eine Karte heran.', 600);
    else if (status === 'mitte') say('Halte den Code in die Mitte des Rahmens.', 600);
    else if (unreadSince && now - unreadSince > 900) say('Der Code ist nicht lesbar. Halte die Karte ruhig, sorge für Licht oder gib die Nummer ein.', 900);
    else sayIdle('Karte in den Rahmen halten');
    return;
  }
  lastSeen.gone = null;
  if (!sure) return;
  // Liegt noch die letzte Karte im Bild, startet sie nicht versehentlich neu.
  if (text === lastText) {
    lastSeen.since ??= now;
    if (now - lastSeen.since < 2000) return say('Das ist noch die letzte Karte. Halte sie kurz still, um sie erneut zu spielen.', 400);
  }
  handleScan(text);
}

function handleScan(text) {
  const scan = classifyScan(text);
  switch (scan.kind) {
    case 'karte': {
      const card = index.card(scan.code);
      if (!card) return say(`${shortCode(scan.code)} steht nicht im Katalog. Scanne eine andere Karte oder suche in den Einstellungen nach einer neuen Version.`, 2500);
      if (card.status !== 'aktiv') return say(`${shortCode(scan.code)} wurde archiviert und ist nicht mehr spielbar.`, 2500);
      return accept(text, () => startRound(card));
    }
    case 'youtube': {
      const cards = index.cardsForLegacy(scan.videoId);
      if (cards.length === 1) return accept(text, () => startRound(cards[0]));
      if (cards.length > 1) return accept(text, () => askWhichCard(cards));
      if (mode() !== 'youtube') return say('Dieses Video gehört zu keiner Karte im Katalog.', 2500);
      return accept(text, () => askUnknownVideo(scan));
    }
    case 'test': return say('Testkarte erkannt. Der Druck ist gut lesbar.', 2500);
    case 'hitster': return say('Original-Hitster-Karten unterstützt Mixtape nicht. Scanne eine Mixtape-Karte.', 2500);
    case 'fremdeAdresse': return say('Das ist keine Musikkarte. Die Adresse wird nicht geöffnet.', 2500);
    default: return say('Dieser Code gehört nicht zu Mixtape.', 2500);
  }
}

function accept(text, next) {
  busy = true; // sperrt weitere Treffer bis „Nächste Karte“
  lastText = text;
  $('scanrahmen').classList.add('treffer');
  navigator.vibrate?.(40);
  scanner.stop();
  next();
}

function cameraProblem(kind) {
  const T = {
    verweigert: ['Kamera ist gesperrt', 'Ohne Freigabe kann Mixtape keine Karten scannen. So erlaubst du sie:', [
      'Android, Chrome: Tippe links neben der Adresse auf das Symbol, dann auf Berechtigungen und Kamera.',
      'iPhone, Safari: Öffne neben der Adresse das Seitenmenü, dann Website-Einstellungen und Kamera.',
      'Als installierte App: Öffne die Einstellungen des Handys, dann die App oder den Browser und Kamera.']],
    keine: ['Keine Kamera gefunden', 'Dieses Gerät oder dieser Browser stellt keine Kamera bereit. Mit der Kartennummer kannst du trotzdem spielen.', []],
    belegt: ['Kamera startet nicht', 'Vielleicht benutzt sie gerade eine andere App. Schließe die App und versuche es erneut.', []],
    unsicher: ['Kamera braucht HTTPS', 'Browser geben die Kamera nur auf Adressen mit https:// frei. Öffne Mixtape über den HTTPS-Link.', []],
  }[kind];
  $('kf-titel').textContent = T[0];
  $('kf-text').textContent = T[1];
  $('kf-schritte').replaceChildren(...T[2].map((t) => el('li', {}, t)));
  show('kamera-fehler');
}

function setTorchButton(on) {
  $('licht').setAttribute('aria-pressed', String(on));
  $('licht').setAttribute('aria-label', on ? 'Licht ausschalten' : 'Licht einschalten');
}
$('licht').onclick = () => { const on = $('licht').getAttribute('aria-pressed') !== 'true'; scanner.setTorch(on); setTorchButton(on); };
$('kamera-wechsel').onclick = async () => {
  const list = await scanner.cameras();
  const at = list.findIndex((d) => d.deviceId === scanner.deviceId);
  settings.set({ cameraId: list[(at + 1) % list.length]?.deviceId ?? null });
  openScanner();
};

// ------------------------------------------------------------------ Handeingabe

function currentEdition() {
  const list = index.catalog.editions;
  return list.find((e) => e.id === settings.all.edition)?.id ?? list[0]?.id ?? null;
}
function renderNumber() {
  const list = index.catalog.editions;
  $('edition-wahl').hidden = list.length < 2;
  $('nummer-edition').replaceChildren(...list.map((e) => el('option', { value: e.id }, `${e.id}, ${e.name}`)));
  $('nummer-edition').value = currentEdition() ?? '';
  $('nummer-beispiel').textContent = `7 oder ${currentEdition() ?? 'M01'}-0007`;
  $('nummer-feld').value = '';
  $('nummer-fehler').textContent = '';
  requestAnimationFrame(() => $('nummer-feld').focus());
}
$('nummer-edition').onchange = (e) => settings.set({ edition: e.target.value });
$('nummer-form').onsubmit = (e) => {
  e.preventDefault();
  const p = parseManual($('nummer-feld').value, currentEdition());
  const err = (t) => { $('nummer-fehler').textContent = t; $('nummer-feld').select(); };
  if (!p) return err('Gib die Nummer von der Karte ein, zum Beispiel 7 oder M01-0007.');
  const card = index.card(p.code);
  if (!card) return err(`${shortCode(p.code)} steht nicht im Katalog.`);
  if (card.status !== 'aktiv') return err(`${shortCode(p.code)} wurde archiviert.`);
  if (mode() === 'lokal') audio.unlock();
  sessionStarted = true;
  lastText = null;
  startRound(card);
};

// ------------------------------------------------------------------ Rückfragen

function ask(title, text, buttons) {
  $('frage-titel').textContent = title;
  $('frage-text').textContent = text;
  $('frage-knoepfe').replaceChildren(...buttons);
  show('frage');
}
const button = (label, onclick, main) => el('button', { class: `knopf ${main ? 'haupt' : 'still'}`, onclick }, label);

function askWhichCard(cards) {
  ask('Welche Karte ist es?', 'Dieser ältere Code gehört zu mehreren Karten. Wähle die Nummer, die auf deiner Karte steht.', [
    ...cards.map((k) => button(shortCode(k.code), () => startRound(k))),
    button('Nächste Karte', openScanner),
  ]);
}
function askUnknownVideo({ videoId, start }) {
  ask('Unbekanntes Video', 'Dieser YouTube-Link gehört zu keiner Karte im Katalog. Du kannst ihn trotzdem abspielen. Eine Lösung gibt es dazu nicht.', [
    button('Trotzdem abspielen', () => startRound(null, { videoId, start }), true),
    button('Nächste Karte', openScanner),
  ]);
}
function askForFile(card) {
  const input = el('input', { type: 'file', class: 'unsichtbar', accept: 'audio/*,.mp3,.m4a,.aac,.wav,.flac,.ogg,.opus' });
  input.onchange = async () => {
    if (!input.files[0]) return;
    audio.unlock();
    await files.put(card.code, input.files[0]);
    if (view === 'frage') startRound(card);
  };
  ask(`Karte ${shortCode(card.code)}`, 'Im Modus „Alle raten mit“ spielt Mixtape nur eigene Dateien. Für diese Karte liegt keine Audiodatei auf dem Gerät. Beim Auswählen kann der Dateiname die Lösung verraten.', [
    el('label', { class: 'knopf haupt' }, 'Datei auswählen', input),
    button('Karte überspringen', openScanner),
    button('Musikquelle ändern', () => show('einstellungen')),
  ]);
}

// ------------------------------------------------------------------ Runde

async function startRound(card, video = null) {
  const my = ++roundNo;
  const code = card?.code ?? null;
  const useYouTube = mode() === 'youtube';
  let source = null, isTone = false;
  if (!useYouTube) {
    const rec = await files.get(code);
    if (my !== roundNo) return;
    if (rec) source = { id: 'datei', type: 'datei', blob: rec.blob, start: 0 };
    else if (settings.all.testTone) { source = { id: 'testton', type: 'testton', blob: testTone(parseCode(code).number), start: 0 }; isTone = true; }
    else return askForFile(card);
  }
  // Erst alles nachschlagen, dann umschalten. Sonst wäre kurz der Stand der vorigen Karte zu sehen.
  const sources = !useYouTube ? [source] : card ? await playableHere(card) : [{ id: null, type: 'youtube', videoId: video.videoId, start: video.start }];
  if (my !== roundNo) return;
  show('spiel');
  hideSolution();
  current = { card, label: code ? `Karte ${shortCode(code)}` : 'Unbekanntes Video', code, isTone, youtube: useYouTube };
  showPlayer(useYouTube && !settings.all.flip);
  $('loesen').hidden = !card;
  shownUntil = performance.now() + 450;
  setTimeout(() => { if (my === roundNo && view === 'spiel') renderPlay(engine.state); }, 470);
  keepAwake();
  const begin = () => engine.start({ code, sources, adapter: useYouTube ? youtube : audio, limit: settings.all.limit });
  if (useYouTube) turnFirst(begin); else begin();
}

/** Quellen, die auf diesem Gerät zuletzt nicht liefen, rücken nach hinten. Der Katalog bleibt unverändert. */
async function playableHere(card) {
  const bad = new Set((await reports.all()).filter((r) => r.status === 'gemeldet').map((r) => r.id));
  const isBad = (q) => bad.has(`${card.code}|${q.videoId}`);
  const all = index.playable(card);
  return [...all.filter((q) => !isBad(q)), ...all.filter(isBad)];
}

// ---- Handy umdrehen: YouTube verlangt beim Abspielen einen sichtbaren Player. Deshalb wird er
// nie verdeckt. Er erscheint erst nach einer Pause und verschwindet, sobald nichts mehr läuft. ----
let turnTimer = null, lastPhase = null;
const turning = () => current?.youtube && settings.all.flip > 0;

function showPlayer(on) {
  $('player').hidden = !on;
  $('playerhinweis').hidden = !on;
  $('playerhinweis').textContent = settings.all.flip ? 'Handy umgedreht lassen, bis die Musik endet.' : 'Nur für die Spielleitung. Bildschirm wegdrehen.';
  document.querySelector('[data-ansicht="spiel"]').classList.toggle('mit-player', on);
}

function turnFirst(run) {
  clearInterval(turnTimer);
  if (!turning()) return run();
  const my = roundNo;
  let left = settings.all.flip;
  const go = () => {
    clearInterval(turnTimer);
    if (my !== roundNo || view !== 'spiel' || !current?.turn) return;
    current.turn = null;
    $('loesen').hidden = !current.card || !$('loesung').hidden;
    showPlayer(true);
    run();
  };
  const tick = () => {
    if (my !== roundNo || view !== 'spiel') return clearInterval(turnTimer);
    if (document.hidden) return; // im Hintergrund wird nichts gestartet
    if (left <= 0) return go();
    $('spiel-zeit').textContent = `Musik startet in ${plural(left, 'Sekunde', 'Sekunden')}`;
    left--;
  };
  current.turn = go;
  youtube.warm();
  showPlayer(false);
  const root = document.querySelector('[data-ansicht="spiel"]');
  root.classList.remove('laeuft');
  root.dataset.phase = 'umdrehen';
  $('spiel-karte').textContent = `${current.label} erkannt`;
  $('status-text').textContent = 'Handy umdrehen';
  $('spiel-status').querySelector('svg').style.display = '';
  $('status-symbol').setAttribute('href', '#s-kamera');
  for (const id of ['spiel-hilfe', 'hilfe-knoepfe', 'steuerung', 'loesen']) $(id).hidden = true;
  $('musik-start').hidden = false;
  $('musik-start-text').textContent = 'Sofort starten';
  $('naechste').className = 'knopf still';
  $('naechste').textContent = 'Nächste Karte';
  tick();
  turnTimer = setInterval(tick, 1000);
}

const time = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

function describe(s) {
  const yt = current.youtube, where = yt ? ' oder direkt auf den Player' : '';
  switch (s.phase) {
    case 'laden': return performance.now() < shownUntil ? ['haken', 'Karte erkannt'] : [null, 'Musik wird geladen'];
    case 'puffert': return [null, 'Musik wird geladen'];
    case 'laeuft': return ['play', current.isTone ? 'Testton läuft' : 'Läuft'];
    case 'pause': return ['pause', 'Pause'];
    case 'blockiert': return ['play', 'Bereit', `Der Browser wartet auf dich. Tippe auf „Musik starten“${where}.`];
    case 'fertig': return ['haken', `${s.limit} Sekunden gespielt`];
    case 'ende': return ['haken', 'Titel zu Ende'];
    case 'fehler': return ['warnung', ...{
      offline: ['Keine Internetverbindung', 'YouTube braucht Internet. Prüfe WLAN oder mobile Daten und versuche es erneut.'],
      netz: ['YouTube ist nicht erreichbar', 'Vielleicht blockiert ein Werbeblocker oder dein Netzwerk den Player.'],
      konfig: ['YouTube lehnt diese Seite ab', 'YouTube bekommt keine Herkunftsangabe (Fehler 153). Das liegt nicht an der Karte. Öffne Mixtape direkt über den HTTPS-Link.'],
      technik: ['Der Player meldet einen Fehler', 'Versuche es erneut oder nimm eine andere Quelle.'],
      datei: ['Datei nicht abspielbar', 'Dieser Browser kann das Format nicht lesen. MP3 und M4A funktionieren fast überall.'],
      keineQuelle: ['Keine Musik verfügbar', `Für ${current.label} ist gerade keine Musik verfügbar.`],
    }[s.reason] ?? ['Wiedergabe nicht möglich', 'Versuche es erneut.']];
    default: return [null, ''];
  }
}

function renderPlay(s) {
  if (view !== 'spiel' || !current || current.turn) return;
  if (turning()) {
    showPlayer(!['fertig', 'ende', 'fehler', 'ruhe'].includes(s.phase));
    // Das Handy liegt umgedreht: Ende und Störung sind fühlbar.
    if (s.phase !== lastPhase) navigator.vibrate?.({ fertig: [120, 90, 120], ende: [120, 90, 120], fehler: 500, blockiert: 500 }[s.phase] ?? 0);
  }
  lastPhase = s.phase;
  const root = document.querySelector('[data-ansicht="spiel"]');
  let [icon, title, help] = describe(s);
  if (s.help) help = s.reason === 'offline' ? 'Die Internetverbindung ist weg. Sobald sie zurück ist, kannst du es erneut versuchen.' : 'Das dauert ungewöhnlich lange. Warte noch kurz oder nutze einen dieser Wege.';
  else if (s.phase === 'laden' && s.hint) help = 'Falls nichts zu hören ist, tippe auf „Musik starten“ oder direkt auf den Player.';
  const set = (id, t) => { if ($(id).textContent !== t) $(id).textContent = t; };
  set('spiel-karte', current.isTone ? `${current.label}, Testton statt Musik` : current.label);
  set('status-text', title);
  $('spiel-status').querySelector('svg').style.display = icon ? '' : 'none';
  if (icon) $('status-symbol').setAttribute('href', `#s-${icon}`);
  root.classList.toggle('laeuft', s.phase === 'laeuft');
  root.dataset.phase = s.phase;

  const p = Math.min(1, s.limit ? s.played / s.limit : s.duration ? s.position / s.duration : 0);
  const r = (a, b) => Math.sqrt(a * a + (b * b - a * a) * p).toFixed(1);
  $('wickel-l').setAttribute('r', r(44, 24));
  $('wickel-r').setAttribute('r', r(24, 44));
  const showTime = ['laeuft', 'puffert', 'pause'].includes(s.phase);
  set('spiel-zeit', !showTime ? '' : s.limit ? `${Math.floor(s.played)} von ${s.limit} Sekunden` : `${time(s.played)} gespielt`);

  const trouble = s.phase === 'fehler' || s.help;
  $('spiel-hilfe').hidden = !help;
  set('spiel-hilfe', help ?? '');
  $('hilfe-knoepfe').hidden = !trouble;
  $('nochmal').hidden = s.count === 0;
  $('andere-quelle').hidden = s.count < 2;
  $('datei-tausch').hidden = current.youtube;
  const visible = [...$('hilfe-knoepfe').children].filter((x) => !x.hidden);
  for (const x of $('hilfe-knoepfe').children) x.classList.toggle('allein', visible.length === 1);

  const needsTap = s.phase === 'blockiert' || (s.phase === 'laden' && s.hint && !s.help);
  $('musik-start').hidden = !needsTap;
  set('musik-start-text', 'Musik starten');
  $('naechste').className = `knopf ${needsTap ? 'still' : 'haupt'}`;
  set('naechste', trouble ? 'Überspringen, nächste Karte' : 'Nächste Karte');
  const playing = ['laeuft', 'puffert'].includes(s.phase);
  $('steuerung').hidden = !(playing || ['pause', 'fertig', 'ende'].includes(s.phase));
  $('pause').hidden = s.phase === 'ende';
  $('vonvorn').classList.toggle('allein', s.phase === 'ende');
  set('pause-text', playing ? 'Pause' : 'Weiter');
  $('pause-symbol').setAttribute('href', playing ? '#s-pause' : '#s-play');
}

// War der Player schon ausgeblendet, gibt es vor dem Weiterspielen wieder Zeit zum Umdrehen.
const again = (run) => ($('player').hidden && current?.youtube ? turnFirst(run) : run());
$('musik-start').onclick = () => (current?.turn ? current.turn() : engine.resume());
$('pause').onclick = () => (['laeuft', 'puffert'].includes(engine.state.phase) ? engine.pause() : again(() => engine.resume()));
$('vonvorn').onclick = () => again(() => engine.restart());
$('naechste').onclick = () => openScanner();
$('nochmal').onclick = () => again(() => engine.retry());
$('andere-quelle').onclick = () => again(() => engine.otherSource());
$('datei-tausch').querySelector('input').onchange = async (e) => {
  const file = e.target.files[0], card = current?.card;
  e.target.value = '';
  if (!file || !card) return;
  audio.unlock();
  await files.put(card.code, file);
  if (current?.card === card) startRound(card);
};

// ---- Lösung: zwei bewusste Tipps, danach verschwindet sie vor der nächsten Karte ----
let armed = null;
$('loesen').onclick = () => {
  if (!current?.card) return;
  if (!armed) {
    $('loesen').textContent = 'Wirklich auflösen? Nochmal tippen';
    armed = setTimeout(disarm, 4000);
    return;
  }
  disarm();
  const s = index.song(current.card);
  $('loesung').replaceChildren(
    el('span', { class: 'jahr' }, s.year === null ? '?' : String(s.year)),
    el('span', { class: 'titel' }, s.title), el('span', { class: 'wer' }, s.artist),
  );
  $('loesung').hidden = false;
  $('loesen').hidden = true;
};
function disarm() { clearTimeout(armed); armed = null; $('loesen').textContent = 'Lösung anzeigen'; }
function hideSolution() { disarm(); $('loesung').replaceChildren(); $('loesung').hidden = true; }

let lock = null;
async function keepAwake() { try { lock ??= await navigator.wakeLock?.request('screen'); lock?.addEventListener('release', () => { lock = null; }); } catch { /* nicht nötig */ } }
function releaseWakeLock() { lock?.release().catch(() => {}); lock = null; }

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (view === 'scanner') scanner.stop();
    // YouTube darf nicht unsichtbar im Hintergrund weiterspielen.
    if (view === 'spiel' && current?.youtube) engine.pause();
    if (checking) stopCheck();
  } else {
    if (view === 'scanner') openScanner();
    if (view === 'spiel') keepAwake();
  }
});
addEventListener('pagehide', () => { scanner.stop(); });

// ------------------------------------------------------------------ Einstellungen

async function renderSettings() {
  for (const r of document.getElementsByName('modus')) r.checked = r.value === mode();
  for (const r of document.getElementsByName('dauer')) r.checked = Number(r.value) === settings.all.limit;
  $('zu-dateien').hidden = mode() !== 'lokal';
  $('umdrehen-zeile').hidden = $('zum-check').hidden = mode() !== 'youtube';
  $('umdrehen').checked = settings.all.flip > 0;
  $('kat-text').textContent = `${catalogLine()}.${catalogInfo.error && !catalogInfo.draft ? ` ${catalogInfo.error}` : ''}`;
  $('entwurf-aus').hidden = !catalogInfo.draft;
  $('kat-pruefen').hidden = catalogInfo.draft;
  $('app-version').textContent = `App-Stand ${BUILD}`;
  const list = (await reports.all()).filter((r) => r.status === 'gemeldet');
  $('melde-text').textContent = list.length ? `${plural(list.length, 'Quelle hat', 'Quellen haben')} auf diesem Gerät nicht gespielt: ${list.map((r) => shortCode(r.code ?? 'unbekannt')).join(', ')}.` : 'Auf diesem Gerät gibt es keine gemeldeten Quellen.';
  $('melde-teilen').hidden = !list.length;
}
for (const r of document.getElementsByName('modus')) r.onchange = () => {
  if (r.value === 'youtube' && !settings.all.youtubeOk) return show('youtube-ok');
  settings.set({ mode: r.value });
  if (r.value === 'lokal') files.persist();
  renderSettings();
};
for (const r of document.getElementsByName('dauer')) r.onchange = () => settings.set({ limit: Number(r.value) });
$('zu-dateien').onclick = () => show('dateien');
$('umdrehen').onchange = (e) => settings.set({ flip: e.target.checked ? 4 : 0 });
$('zum-check').onclick = () => show('check');
$('kat-pruefen').onclick = async () => {
  $('kat-pruefen').disabled = true;
  sessionStarted = false; // hier läuft keine Runde, neue Fassung darf sofort gelten
  catalogInfo.pending = null;
  await refreshCatalog();
  $('kat-pruefen').disabled = false;
};
$('entwurf-aus').onclick = async () => {
  settings.set({ useDraft: false });
  catalogInfo.draft = false;
  sessionStarted = false;
  await loadCatalog();
  await refreshCatalog();
  renderSettings();
};
$('melde-teilen').onclick = shareReport;
async function shareReport() {
  const data = JSON.stringify({ format: 'mixtape-bericht', schema: 1, createdAt: new Date().toISOString(), reports: await reports.all() }, null, 1);
  const file = new File([data], 'Mixtape-Bericht.json', { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  download(file.name, file);
}

// ------------------------------------------------------------------ Kartencheck

let checking = null; // { stop }
const checkPlayer = new YouTubeAdapter($('check-player'), {
  muted: true,
  // Nur zur Fehlersuche: ?diagnose=1 zeigt die Ereignisse des Players unter dem Check.
  log: new URLSearchParams(location.search).has('diagnose') ? (t) => $('check-diagnose').append(`${(performance.now() / 1000).toFixed(1)} s ${t}\n`) : undefined,
});
const numbers = (codes) => codes.map(shortCode).join(', ');
const reportMap = async () => new Map((await reports.all()).map((r) => [r.id, r]));

async function checkList() {
  const map = await reportMap(), only = $('check-offen').checked;
  const all = index.activeCards($('check-edition').value || undefined);
  return { all, map, todo: only ? all.filter((k) => stateHere(k, index.sources(k), map) === 'open') : all };
}
async function renderCheck() {
  const keep = $('check-edition').value;
  $('check-edition').replaceChildren(el('option', { value: '' }, 'Alle Editionen'), ...index.catalog.editions.map((e) => el('option', { value: e.id }, `${e.id}, ${e.name}`)));
  $('check-edition').value = keep;
  $('check-start').hidden = false;
  $('check-lauf').hidden = true;
  await renderCheckState();
}
async function renderCheckState(note = '') {
  const { all, map, todo } = await checkList();
  const by = (s) => all.filter((k) => stateHere(k, index.sources(k), map) === s).map((k) => k.code);
  const ok = by('ok'), bad = by('bad'), open = by('open');
  $('check-dauer').textContent = todo.length ? `${plural(todo.length, 'Karte', 'Karten')}, etwa ${plural(Math.max(1, Math.round((todo.length * 5) / 60)), 'Minute', 'Minuten')}.` : 'Alle ausgewählten Karten haben schon ein Ergebnis.';
  $('check-los').disabled = !todo.length;
  const box = $('check-ergebnis');
  box.hidden = !(ok.length || bad.length || note);
  box.replaceChildren(...[
    el('h2', {}, `${ok.length} von ${all.length} Karten laufen`),
    note && el('p', { class: 'wichtig' }, note),
    bad.length > 0 && el('p', {}, el('strong', {}, 'Nicht spielbar: '), numbers(bad)),
    open.length > 0 && el('p', { class: 'leise' }, open.length === all.length ? 'Noch keine Karte geprüft.' : `Noch offen: ${open.length > 24 ? plural(open.length, 'Karte', 'Karten') : numbers(open)}`),
    bad.length > 0 && el('button', { class: 'knopf still', onclick: shareReport }, 'Bericht speichern'),
  ].filter(Boolean));
}
$('check-edition').onchange = () => renderCheckState();
$('check-offen').onchange = () => renderCheckState();
$('check-ende').onclick = () => stopCheck();
function stopCheck() { if (checking) { checking.stopped = true; checkPlayer.stop(); } releaseWakeLock(); }

$('check-los').onclick = async () => {
  if (checking) return;
  const { todo } = await checkList();
  if (!todo.length) return;
  const run = { stopped: false };
  checking = run;
  sessionStarted = true;
  keepAwake();
  $('check-start').hidden = true;
  $('check-ergebnis').hidden = true;
  $('check-lauf').hidden = false;
  $('check-player').hidden = true;
  $('check-balken').value = 0;
  $('check-zahlen').textContent = '';
  for (let s = 5; s > 0 && !run.stopped; s--) { $('check-titel').textContent = `Handy umdrehen, Start in ${s}`; await new Promise((r) => setTimeout(r, 1000)); }
  let sum = { stoppedBy: 'abbruch' };
  if (!run.stopped) {
    $('check-player').hidden = false;
    document.querySelector('[data-ansicht="check"]').scrollTop = 0;
    sum = await checkCards(todo, {
      adapter: checkPlayer, sourcesOf: (k) => index.playable(k), report: (r) => reports.add(r), stopped: () => run.stopped, online: () => navigator.onLine !== false,
      onProgress: ({ index: i, total, ok, bad, unclear }) => {
        $('check-titel').textContent = i < total ? `Karte ${i + 1} von ${total}` : 'Fertig';
        $('check-balken').value = i / total;
        $('check-zahlen').textContent = `${ok.length} laufen, ${bad.length} nicht${unclear.length ? `, ${unclear.length} unklar` : ''}`;
      },
    });
  }
  checking = null;
  $('check-player').hidden = true;
  if (view !== 'check') return;
  releaseWakeLock();
  if (!run.stopped) navigator.vibrate?.([700, 300, 700, 300, 700]);
  $('check-lauf').hidden = true;
  $('check-start').hidden = false;
  await renderCheckState({
    offline: 'Die Internetverbindung ist abgebrochen. Starte den Check später noch einmal, er macht bei den offenen Karten weiter.',
    netz: 'YouTube ist nicht erreichbar. Vielleicht blockiert ein Werbeblocker den Player.',
    alles: 'YouTube hat bisher jedes Video abgelehnt. Das liegt wahrscheinlich nicht an den Karten. Prüfe Netz, VPN und Werbeblocker und starte den Check noch einmal.',
    konfig: 'YouTube bekommt keine Herkunftsangabe (Fehler 153). Öffne Mixtape direkt über den HTTPS-Link.',
    blockiert: 'Der Browser hat den automatischen Start blockiert. Tippe noch einmal auf „Kartencheck starten“.',
    abbruch: 'Check beendet. Beim nächsten Mal geht es mit den offenen Karten weiter.',
  }[sum.stoppedBy] ?? (sum.unclear?.length ? `Unklar blieb: ${numbers(sum.unclear)}. Diese Karten bleiben offen.` : ''));
};

// ------------------------------------------------------------------ Audiodateien

function fileEdition() { return $('datei-edition').value || currentEdition(); }
async function renderFiles() {
  const list = index.catalog.editions;
  const keep = $('datei-edition').value || currentEdition();
  $('datei-edition').replaceChildren(...list.map((e) => el('option', { value: e.id }, `${e.id}, ${e.name}`)));
  if (list.some((e) => e.id === keep)) $('datei-edition').value = keep;
  $('datei-edition-feld').hidden = list.length < 2;
  $('testton').checked = settings.all.testTone;
  fileMap = await files.list();
  const cards = index.activeCards(fileEdition()), names = $('dateinamen').checked;
  const missing = cards.filter((k) => !fileMap.has(k.code)).length;
  $('datei-stand').textContent = missing ? `${cards.length - missing} von ${cards.length} Karten bereit` : `Alle ${cards.length} Karten sind bereit`;
  $('dateiliste').replaceChildren(...cards.map((k) => {
    const f = fileMap.get(k.code);
    const input = el('input', { type: 'file', class: 'unsichtbar', accept: 'audio/*,.mp3,.m4a,.aac,.wav,.flac,.ogg,.opus' });
    input.onchange = async () => { if (input.files[0]) { await files.put(k.code, input.files[0]); renderFiles(); } };
    return el('li', {}, el('div', {}, el('div', { class: 'code' }, shortCode(k.code)),
      el('div', { class: f ? 'was' : 'was fehlt' }, f ? `${names ? f.name : 'Datei zugeordnet'}${f.permanent ? '' : ' (nur bis zum Schließen)'}` : 'Datei fehlt')),
    el('label', { class: 'knopf still' }, f ? 'Ändern' : 'Auswählen', input));
  }));
  const temp = [...fileMap.values()].some((f) => !f.permanent);
  $('datei-dauer').textContent = temp
    ? 'Ein Teil der Dateien passte nicht in den Gerätespeicher und muss nach einem Neustart des Browsers neu ausgewählt werden.'
    : 'Mixtape legt eine Kopie im Speicher dieses Browsers ab. Nach einem Neustart ist keine neue Auswahl nötig. Der Browser kann den Speicher aber räumen, zum Beispiel im privaten Modus, bei Platzmangel oder auf dem iPhone nach längerer Pause, wenn Mixtape nicht auf dem Home-Bildschirm liegt.';
  $('dateien-loeschen').hidden = !fileMap.size;
}
$('datei-edition').onchange = renderFiles;
$('dateinamen').onchange = renderFiles;
$('testton').onchange = (e) => settings.set({ testTone: e.target.checked });
let clearArmed = null;
$('dateien-loeschen').onclick = async (e) => {
  if (!clearArmed) { e.target.textContent = 'Wirklich alle löschen? Nochmal tippen'; clearArmed = setTimeout(() => { clearArmed = null; e.target.textContent = 'Alle Zuordnungen löschen'; }, 4000); return; }
  clearTimeout(clearArmed); clearArmed = null; e.target.textContent = 'Alle Zuordnungen löschen';
  await files.clear();
  renderFiles();
};
$('datei-wahl').onchange = (e) => { const list = [...e.target.files]; e.target.value = ''; if (list.length) proposeFiles(list); };

// Dateinamen auch aus der verborgenen Seite entfernen
function closeProposal() { $('datei-vorschlag').hidden = true; $('datei-vorschlag').replaceChildren(); }

function proposeFiles(list) {
  const editions = index.catalog.editions.map((e) => e.id), cards = index.activeCards();
  const rows = list.map((file) => {
    const guess = codeFromFilename(file.name, editions, fileEdition());
    const known = guess && cards.some((k) => k.code === guess.code) ? guess : null;
    const select = el('select', { 'aria-label': `Karte für ${file.name}` }, el('option', { value: '' }, 'Nicht zuordnen'), cards.map((k) => el('option', { value: k.code }, shortCode(k.code))));
    select.value = known?.code ?? '';
    return { file, select, note: known ? (known.sure ? 'Karte im Dateinamen erkannt' : 'Vorschlag aus der Nummer am Anfang') : 'Keine Karte erkannt' };
  });
  const problem = el('p', { class: 'fehlertext', role: 'alert' });
  const go = el('button', { class: 'knopf haupt' }, 'Zuordnung übernehmen');
  const check = () => {
    const used = rows.map((r) => r.select.value).filter(Boolean);
    const twice = [...new Set(used.filter((c, i) => used.indexOf(c) !== i))];
    problem.textContent = twice.length ? `Mehrere Dateien für ${twice.map(shortCode).join(', ')}. Bitte korrigieren.` : '';
    go.disabled = twice.length > 0 || !used.length;
  };
  rows.forEach((r) => { r.select.onchange = check; });
  go.onclick = async () => {
    go.disabled = true;
    go.textContent = 'Dateien werden übernommen';
    for (const r of rows) if (r.select.value) await files.put(r.select.value, r.file);
    files.persist();
    closeProposal();
    renderFiles();
  };
  $('datei-vorschlag').replaceChildren(el('h2', {}, 'Zuordnung prüfen'),
    el('ul', { class: 'dateiliste' }, rows.map((r) => el('li', {}, el('div', {}, el('div', {}, r.file.name), el('div', { class: 'was' }, r.note)), r.select))),
    problem, go, el('button', { class: 'knopf still', onclick: closeProposal }, 'Verwerfen'));
  $('datei-vorschlag').hidden = false;
  check();
  $('datei-vorschlag').scrollIntoView({ block: 'start' });
}

// ------------------------------------------------------------------ Start

history.replaceState({ view: 'start' }, '');
await loadCatalog();
show(mode() ? 'start' : 'modus');
const refreshed = refreshCatalog();
addEventListener('online', () => { if (catalogInfo.error) refreshCatalog(); });
setupServiceWorker({
  canReload: () => !sessionStarted && view === 'start',
  onWaiting: (activate) => { $('app-neu').hidden = false; $('app-neu').onclick = activate; },
});
await refreshed;
document.documentElement.dataset.stand = BUILD;
document.documentElement.dataset.bereit = 'ja';
