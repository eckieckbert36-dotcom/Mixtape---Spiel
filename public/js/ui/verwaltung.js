// Verwaltung: arbeitet nur auf einem Entwurf auf diesem Gerät. Andere Geräte
// ändern sich erst, wenn die Katalogdatei beim Webspeicher ersetzt wurde.

import { $, el, plural, dateTime, download } from './dom.js';
import { settings, reports, kv } from '../store/db.js';
import { fetchPublished, readStored, store, history, readDraft, same } from '../store/katalog.js';
import {
  CatalogIndex, SOURCE_STATUS, YEAR_STATUS, MAX_SOURCES, addCard, addEdition, archiveCard, cardIssues, clone, contentHash, diffCatalogs,
  emptyCatalog, findDuplicates, normalize, restoreCard, serialize, setSources, validateCatalog,
} from '../core/catalog.js';
import { VIDEO_ID, parseManual, parseVideoInput, shortCode } from '../core/codes.js';
import { applyImport, catalogToCSV, csvTemplate, decodeText, previewImport } from '../core/csv.js';
import { buildCardsPdf, buildCoverPdf, buildTestPdf, printableCards } from '../core/print.js';
import { encodeQR } from '../core/qr-encode.js';
import { decodeGray } from '../core/qr-decode.js';
import { Engine } from '../play/engine.js';
import { YouTubeAdapter } from '../play/youtube.js';

let published = null;          // zuletzt gesehene veröffentlichte Fassung
let onlineError = null;
let draft = null;              // { catalog, baseVersion, baseHash, changedAt }
let index = null;
let tab = 'karten';
const undo = [];
const picked = new Set();
let printLog = {};             // letzter Druck je Karte, um falsche Rückseiten zu erkennen

const c = () => draft.catalog;
const songOf = (code) => index.song(index.card(code));

// ------------------------------------------------------------------ Entwurf

async function commit(next, message, { remember = true } = {}) {
  const v = validateCatalog(next);
  if (!v.ok) throw new Error(v.errors[0]);
  if (remember) { undo.push(draft.catalog); if (undo.length > 30) undo.shift(); }
  draft = { ...draft, catalog: next, changedAt: new Date().toISOString() };
  index = new CatalogIndex(next);
  try { await kv.set('entwurf', draft); } catch { note('Der Entwurf konnte nicht gespeichert werden. Sichere ihn jetzt als JSON-Backup.', true); render(); return; }
  if (message) note(message);
  render();
}
const change = (message, fn) => { const next = clone(c()); const r = fn(next); return commit(next, message).then(() => r); };

let noteTimer;
function note(text, bad = false) {
  $('meldung').textContent = text;
  $('meldung').hidden = false;
  $('meldung').classList.toggle('fehler', bad);
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => { $('meldung').hidden = true; }, bad ? 9000 : 4500);
}

function ask({ title, text = '', yes, fields = [], check }) {
  $('frage-titel').textContent = title;
  $('frage-text').textContent = text;
  $('frage-ja').textContent = yes;
  $('frage-fehler').textContent = '';
  const inputs = fields.map((f) => el('input', { type: 'text', id: `frage-${f.id}`, value: f.value ?? '', maxlength: f.max ?? 80, autocomplete: 'off' }));
  $('frage-felder').replaceChildren(...fields.map((f, i) => el('div', { class: 'feld' }, el('label', { for: `frage-${f.id}` }, f.label), inputs[i])));
  const d = $('frage');
  d.showModal();
  return new Promise((resolve) => {
    d.querySelector('form').onsubmit = (e) => {
      if (e.submitter?.value !== 'ja') return;
      const values = Object.fromEntries(fields.map((f, i) => [f.id, inputs[i].value.trim()]));
      try { check?.(values); } catch (err) { e.preventDefault(); $('frage-fehler').textContent = err.message; return; }
      d.returnValue = 'ja';
      d.values = values;
    };
    d.onclose = () => resolve(d.returnValue === 'ja' ? d.values ?? {} : null);
    d.returnValue = '';
    d.values = null;
  });
}

// ------------------------------------------------------------------ Darstellung

function render() {
  const diff = published ? diffCatalogs(published.catalog, c()) : null;
  const n = diff?.total ?? 0;
  $('stand').textContent = n ? `Entwurf mit ${plural(n, 'Änderung', 'Änderungen')}, nur auf diesem Gerät. Online ist Version ${published.catalog.version}.`
    : published ? `Entspricht der veröffentlichten Version ${published.catalog.version}.${onlineError ? ' Server gerade nicht erreichbar.' : ''}` : 'Noch keine veröffentlichte Fassung gefunden.';
  $('stand').classList.toggle('entwurf', n > 0);
  $('zahl-online').textContent = n || '';
  for (const b of document.querySelectorAll('[data-reiter]')) b.toggleAttribute('aria-current', b.dataset.reiter === tab);
  for (const s of document.querySelectorAll('[data-bereich]')) s.hidden = s.dataset.bereich !== tab;
  const eds = c().editions, options = () => eds.map((e) => el('option', { value: e.id }, `${e.id}, ${e.name}`));
  const refill = (id, extra = []) => { const v = $(id).value; $(id).replaceChildren(...extra, ...options()); if ([...$(id).options].some((o) => o.value === v)) $(id).value = v; };
  refill('edition', [el('option', { value: '' }, 'Alle Editionen')]);
  refill('ziel');
  refill('druck-was', [el('option', { value: '*auswahl' }, `Auswahl (${picked.size})`), el('option', { value: '*einzeln' }, 'Einzelne Karten')]);
  $('zurueck').disabled = !undo.length;
  ({ karten: renderCards, pruefen: renderCheck, daten: () => {}, druck: renderPrint, online: () => renderOnline(diff) })[tab]();
  countReports();
}
for (const b of document.querySelectorAll('[data-reiter]')) b.onclick = () => { tab = b.dataset.reiter; location.hash = tab; render(); };

function visibleCards() {
  const ed = $('edition').value, filter = $('filter').value, q = normalize($('suche').value), raw = $('suche').value.trim();
  let list = c().cards.filter((k) => !ed || k.edition === ed);
  list = list.filter((k) => (filter === 'archiv' ? k.status === 'archiviert' : k.status === 'aktiv'));
  if (filter === 'offen') list = list.filter((k) => cardIssues(index, k).length || outdatedPrint(k.code));
  if (filter === 'dubletten') { const d = new Set(findDuplicates(c()).flatMap((x) => x.codes)); list = list.filter((k) => d.has(k.code)); }
  if (raw) list = list.filter((k) => {
    const s = index.song(k);
    return normalize(`${s.artist} | ${s.title}`).includes(q) && q || `${s.title} ${s.artist}`.toLowerCase().includes(raw.toLowerCase()) || String(s.year) === raw || k.code.toLowerCase().includes(raw.toLowerCase())
      || k.legacyVideoIds.includes(raw) || index.sources(k).some((x) => x.videoId === raw);
  });
  const sorted = list.sort((a, b) => a.code.localeCompare(b.code));
  if (filter === 'dubletten') { const key = (k) => { const s = index.song(k); return `${normalize(s.title)}|${normalize(s.artist)}`; }; sorted.sort((a, b) => key(a).localeCompare(key(b))); }
  return sorted;
}
function outdatedPrint(code) {
  const p = printLog[code], s = index.card(code) && songOf(code);
  return !!p && !!s && (p.title !== s.title || p.artist !== s.artist || p.year !== s.year);
}
function renderCards() {
  const list = visibleCards();
  $('karten-zahl').textContent = `${plural(list.length, 'Karte', 'Karten')} angezeigt${picked.size ? `, ${picked.size} ausgewählt` : ''}`;
  $('karten').replaceChildren(...list.map((k) => {
    const s = index.song(k), q = index.sources(k), issues = cardIssues(index, k);
    if (outdatedPrint(k.code)) issues.push('Rückseite weicht vom letzten Druck ab');
    const box = el('input', { type: 'checkbox', 'aria-label': `${shortCode(k.code)} auswählen`, checked: picked.has(k.code) });
    box.onchange = () => { box.checked ? picked.add(k.code) : picked.delete(k.code); updatePicked(list); };
    return el('tr', {}, el('td', {}, box), el('td', { class: 'code' }, shortCode(k.code)),
      el('td', {}, el('button', { class: 'song', onclick: () => openEditor(k.code) }, el('strong', {}, s.title || 'Ohne Titel'), el('span', {}, s.artist || 'Ohne Interpret'))),
      el('td', {}, s.year === null ? '–' : String(s.year)), el('td', { class: 'q' }, q.length ? q.map((x) => SOURCE_STATUS[x.status]).join(', ') : ''),
      el('td', { class: 'offen' }, issues.join(', ')));
  }));
  updatePicked(list);
}
function updatePicked(list) {
  $('auswahl-druck').disabled = !picked.size;
  $('alle').checked = list.length > 0 && list.every((k) => picked.has(k.code));
  $('karten-zahl').textContent = `${plural(list.length, 'Karte', 'Karten')} angezeigt${picked.size ? `, ${picked.size} ausgewählt` : ''}`;
}
$('alle').onchange = (e) => { for (const k of visibleCards()) e.target.checked ? picked.add(k.code) : picked.delete(k.code); renderCards(); };
$('suche').oninput = renderCards;
$('filter').onchange = renderCards;
$('edition').onchange = renderCards;
$('zurueck').onclick = async () => { const last = undo.pop(); if (last) await commit(last, 'Letzte Änderung zurückgenommen.', { remember: false }); };
$('auswahl-druck').onclick = () => { tab = 'druck'; render(); $('druck-was').value = '*auswahl'; renderPrint(); };
$('neue-edition').onclick = async () => {
  const v = await ask({
    title: 'Neue Edition', text: 'Das Kürzel steht auf jeder Karte und im QR-Code. Es lässt sich später nicht ändern.', yes: 'Edition anlegen',
    fields: [{ id: 'id', label: 'Kürzel, zum Beispiel M02', max: 6 }, { id: 'name', label: 'Name, zum Beispiel Mixtape 02' }],
    check: (x) => addEdition(clone(c()), x),
  });
  if (!v) return;
  await change(`Edition ${v.id.toUpperCase()} angelegt.`, (n) => addEdition(n, v));
  $('edition').value = v.id.toUpperCase();
  renderCards();
};
$('edition-name').onclick = async () => {
  const id = $('edition').value || c().editions[0]?.id;
  const e = c().editions.find((x) => x.id === id);
  if (!e) return note('Lege zuerst eine Edition an.', true);
  const v = await ask({ title: `Edition ${id} umbenennen`, text: 'Kürzel und Kartencodes bleiben gleich.', yes: 'Umbenennen', fields: [{ id: 'name', label: 'Name', value: e.name }], check: (x) => { if (!x.name) throw new Error('Bitte gib einen Namen ein.'); } });
  if (v) change('Edition umbenannt.', (n) => { n.editions.find((x) => x.id === id).name = v.name; });
};

// ------------------------------------------------------------------ Editor

let ed = null; // { code|null, edition, sources, listening }
$('ed-yearStatus').replaceChildren(...Object.entries(YEAR_STATUS).map(([k, v]) => el('option', { value: k }, v)));
$('neue-karte').onclick = () => {
  const edition = $('edition').value || (c().editions.length === 1 ? c().editions[0].id : '');
  if (!c().editions.length) return note('Lege zuerst eine Edition an.', true);
  if (!edition) return note('Wähle links zuerst eine Edition.', true);
  openEditor(null, edition);
};

function openEditor(code, edition) {
  const k = code && index.card(code), s = k ? index.song(k) : { title: '', artist: '', year: null, yearStatus: 'offen', yearSource: '', genre: '', note: '' };
  ed = { code, edition: k?.edition ?? edition, sources: k ? clone(index.sources(k)) : [], listening: null };
  $('ed-titel').textContent = k ? `Karte ${shortCode(code)}` : `Neue Karte in ${edition}`;
  const p = code && printLog[code];
  $('ed-info').textContent = k ? `${k.status === 'archiviert' ? `Archiviert am ${dateTime(k.archivedAt)}. ` : ''}${outdatedPrint(code) ? `Gedruckt am ${dateTime(p.at)} mit anderen Angaben. Die Rückseite braucht eine Ersatzkarte.` : p ? `Zuletzt gedruckt am ${dateTime(p.at)}.` : ''}` : 'Die Kartennummer vergibt Mixtape beim Speichern.';
  for (const f of ['title', 'artist', 'yearStatus', 'yearSource', 'genre', 'note']) $(`ed-${f}`).value = s[f] ?? '';
  $('ed-year').value = s.year ?? '';
  $('ed-alt').value = k ? k.legacyVideoIds.join(' ') : '';
  $('ed-fehler').textContent = '';
  $('ed-archiv').hidden = !k;
  $('ed-archiv').textContent = k?.status === 'archiviert' ? 'Wieder aktivieren' : 'Karte archivieren';
  $('ed-ersatz').hidden = !k || k.status !== 'aktiv';
  $('ed-hoeren').hidden = true;
  renderSources();
  $('editor').showModal();
}

function renderSources() {
  const list = ed.sources;
  $('ed-quelle-neu').hidden = list.length >= MAX_SOURCES;
  $('ed-quellen').replaceChildren(...(list.length ? list.map((q, i) => {
    const input = el('input', { type: 'text', value: q.raw ?? q.videoId ?? '', autocomplete: 'off', placeholder: 'YouTube-Link oder Video-ID', 'aria-label': `Quelle ${i + 1}: Link oder Video-ID` });
    input.onchange = () => {
      const p = parseVideoInput(input.value);
      q.raw = input.value;
      if (p && p.videoId !== q.videoId) {
        // Neues Video: Prüfstand und Startzeit gehören zur alten Version.
        Object.assign(q, { videoId: p.videoId, start: p.start, status: 'ungeprueft', statusAt: null, statusReason: '', note: '', raw: p.videoId, id: undefined });
        renderSources();
      } else if (p) q.raw = p.videoId;
    };
    const start = el('input', { type: 'number', min: '0', step: '1', value: String(q.start ?? 0), 'aria-label': `Quelle ${i + 1}: Start in Sekunden` });
    start.onchange = () => { q.start = Math.max(0, Number(start.value) || 0); };
    const status = el('select', { 'aria-label': `Quelle ${i + 1}: Prüfstatus` }, Object.entries(SOURCE_STATUS).map(([k, v]) => el('option', { value: k, selected: k === (q.status ?? 'ungeprueft') }, v)));
    status.onchange = () => { Object.assign(q, { status: status.value, statusAt: new Date().toISOString(), statusReason: 'In der Verwaltung gesetzt' }); renderSources(); };
    const small = (label, text, fn, off) => el('button', { type: 'button', class: 'rund', 'aria-label': label, disabled: off, onclick: fn }, text);
    const named = (text, field) => el('label', {}, el('span', { class: 'leise' }, text), field);
    return el('div', { class: 'quelle' }, named(`Quelle ${i + 1}`, input), named('Start (Sekunde)', start), named('Prüfstatus', status),
      el('p', { class: 'leise grund' }, `${q.statusAt ? `${dateTime(q.statusAt)}: ${q.statusReason || SOURCE_STATUS[q.status]}.` : 'Noch nicht geprüft.'} ${q.note ?? ''}`),
      el('div', { class: 'aktionen' }, el('button', { type: 'button', class: 'knopf still klein', onclick: () => listen(q) }, 'Vorhören'),
        small('Nach oben', '↑', () => { list.splice(i - 1, 0, ...list.splice(i, 1)); renderSources(); }, i === 0),
        small('Nach unten', '↓', () => { list.splice(i + 1, 0, ...list.splice(i, 1)); renderSources(); }, i === list.length - 1),
        el('button', { type: 'button', class: 'knopf still klein', onclick: () => { list.splice(i, 1); renderSources(); } }, 'Entfernen')));
  }) : [el('p', { class: 'leise' }, 'Noch keine Quelle eingetragen.')]));
}
$('ed-quelle-neu').onclick = () => { ed.sources.push({ videoId: '', raw: '', start: 0, status: 'ungeprueft' }); renderSources(); $('ed-quellen').lastElementChild.querySelector('input').focus(); };

const player = new Engine({ onChange: (s) => {
  if (!ed?.listening) return;
  const t = { laden: 'Wird geladen', puffert: 'Wird geladen', laeuft: `Läuft, Sekunde ${Math.floor(s.position)}`, pause: 'Pause', blockiert: 'Der Browser wartet. Tippe direkt auf den Player.', ende: 'Zu Ende', fehler: { offline: 'Keine Internetverbindung.', netz: 'YouTube ist nicht erreichbar.', konfig: 'Fehler 153: YouTube bekommt keine Herkunftsangabe. Öffne die Verwaltung über den HTTPS-Link.', keineQuelle: 'Dieses Video lässt sich hier nicht abspielen (gelöscht, privat, gesperrt oder Einbetten verboten).', technik: 'Der Player meldet einen Fehler.' }[s.reason] }[s.phase];
  $('ed-hoeren-stand').textContent = `${t ?? ''}${s.help ? ' Das dauert ungewöhnlich lange.' : ''}`;
} });
let adminYt = null;
async function listen(q) {
  if (!VIDEO_ID.test(q.videoId ?? '')) { $('ed-fehler').textContent = 'Trage zuerst einen gültigen YouTube-Link ein.'; return; }
  if (!settings.all.youtubeOk) {
    const ok = await ask({ title: 'YouTube laden?', text: 'Zum Vorhören lädt die Seite den YouTube-Player. Google erhält dabei IP-Adresse, Angaben zu Browser und Gerät und das Video und kann Cookies setzen. Es gelten die Nutzungsbedingungen von YouTube und die Datenschutzerklärung von Google.', yes: 'YouTube laden' });
    if (!ok) return;
    settings.set({ youtubeOk: true });
  }
  $('ed-fehler').textContent = '';
  $('ed-hoeren').hidden = false;
  $('ed-hoeren').scrollIntoView({ block: 'nearest' });
  adminYt ??= new YouTubeAdapter($('ed-player'));
  ed.listening = q;
  player.start({ code: null, sources: [{ id: 'probe', type: 'probe', videoId: q.videoId, start: q.start }], adapter: adminYt, limit: 0 });
}
function stopListening() { player.stop(); if (ed) ed.listening = null; $('ed-hoeren').hidden = true; }
const mark = (status, reason) => () => { if (ed.listening) Object.assign(ed.listening, { status, statusAt: new Date().toISOString(), statusReason: reason }); stopListening(); renderSources(); };
$('ed-ok').onclick = mark('abspielbar', 'In der Verwaltung vorgehört');
$('ed-defekt').onclick = mark('defekt', 'In der Verwaltung vorgehört und als defekt bestätigt');
$('ed-stopp').onclick = stopListening;
$('editor').addEventListener('close', stopListening);
$('ed-abbrechen').onclick = () => $('editor').close();

$('ed-form').onsubmit = async (e) => {
  e.preventDefault();
  try { await saveEditor(); $('editor').close(); } catch (err) { $('ed-fehler').textContent = err.message; }
};
async function saveEditor() {
  const val = (f) => $(`ed-${f}`).value.trim();
  if (!val('title') || !val('artist')) throw new Error('Titel und Interpret müssen ausgefüllt sein.');
  const y = val('year');
  if (y && !(/^\d{4}$/.test(y) && +y >= 1000 && +y <= 2200)) throw new Error('Das Jahr braucht vier Ziffern.');
  const alt = val('alt').split(/[\s,;|]+/).filter(Boolean).map((t) => parseVideoInput(t)?.videoId ?? t);
  const bad = alt.find((t) => !VIDEO_ID.test(t));
  if (bad) throw new Error(`Altkennung „${bad}“ ist keine gültige Video-ID.`);
  const taken = c().cards.find((k) => k.code !== ed.code && k.status === 'aktiv' && k.legacyVideoIds.some((v) => alt.includes(v)));
  const sources = ed.sources.filter((q) => q.raw !== '' || q.videoId);
  for (const [i, q] of sources.entries()) if (!parseVideoInput(q.raw ?? q.videoId)) throw new Error(`Quelle ${i + 1} ist kein gültiger YouTube-Link.`);
  const song = { title: val('title'), artist: val('artist'), year: y ? Number(y) : null, yearStatus: $('ed-yearStatus').value, yearSource: val('yearSource'), genre: val('genre'), note: val('note') };
  let code = ed.code;
  await change(null, (n) => {
    if (!code) { code = addCard(n, { edition: ed.edition, song, legacyVideoIds: alt, sources }).code; return; }
    const k = n.cards.find((x) => x.code === code);
    Object.assign(n.songs.find((s) => s.id === k.songId), song);
    k.legacyVideoIds = [...new Set(alt)];
    setSources(n, k.songId, sources);
  });
  note(taken ? `${shortCode(code)} gespeichert. Achtung: Eine Altkennung gehört auch zu ${shortCode(taken.code)}. Beim Scannen fragt Mixtape dann nach.` : `${shortCode(code)} im Entwurf gespeichert.`, !!taken);
}
$('ed-archiv').onclick = async () => {
  const k = index.card(ed.code), on = k.status === 'archiviert';
  $('editor').close();
  await change(on ? `${shortCode(k.code)} ist wieder aktiv.` : `${shortCode(k.code)} archiviert. Die Nummer wird nie neu vergeben.`, (n) => (on ? restoreCard(n, k.code) : archiveCard(n, k.code)));
};
$('ed-ersatz').onclick = async () => {
  try { await saveEditor(); } catch (err) { $('ed-fehler').textContent = err.message; return; }
  const code = ed.code;
  $('editor').close();
  await printCards([code], `Mixtape-Ersatzkarte-${shortCode(code)}.pdf`);
};

// ------------------------------------------------------------------ Prüfen

async function countReports() {
  const n = (await reports.all()).filter((r) => r.status === 'gemeldet').length;
  $('zahl-pruefen').textContent = n || '';
}
function findSource(r) {
  const k = r.code && index.card(r.code);
  return k ? index.sources(k).find((q) => q.videoId === r.videoId) : null;
}
async function renderCheck() {
  const all = (await reports.all()).sort((a, b) => (a.status === b.status ? b.at.localeCompare(a.at) : a.status === 'gemeldet' ? -1 : 1));
  $('alle-uebernehmen').disabled = !all.length;
  $('meldungen').replaceChildren(...(all.length ? all.map((r) => {
    const known = findSource(r);
    return el('li', {}, el('div', {}, el('strong', {}, `${shortCode(r.code ?? '')} ${SOURCE_STATUS[r.status]}`), el('span', { class: 'leise' }, `${dateTime(r.at)}, Video ${r.videoId}: ${r.reason}${known ? '' : '. Diese Quelle steht nicht mehr im Entwurf.'}`)),
      el('div', { class: 'aktionen' }, known && el('button', { class: 'knopf still klein', onclick: () => openEditor(r.code) }, 'Karte öffnen'), known && el('button', { class: 'knopf still klein', onclick: () => takeReports([r]) }, 'Übernehmen'),
        el('button', { class: 'knopf still klein', onclick: async () => { await reports.remove(r.id); render(); } }, 'Verwerfen')));
  }) : [el('li', {}, el('div', {}, 'Keine Meldungen auf diesem Gerät.'))]));
  const open = index.activeCards().flatMap((k) => index.sources(k).filter((q) => q.status !== 'abspielbar').map((q) => ({ k, q })));
  const rank = { defekt: 0, gemeldet: 1, ungeprueft: 2 };
  open.sort((a, b) => rank[a.q.status] - rank[b.q.status] || a.k.code.localeCompare(b.k.code));
  $('quellen').replaceChildren(...(open.length ? open.map(({ k, q }) => el('li', {},
    el('div', {}, el('strong', {}, `${shortCode(k.code)}, Quelle ${q.order}: ${SOURCE_STATUS[q.status]}`), el('span', { class: 'leise' }, `${index.song(k).title}, ${index.song(k).artist}. ${q.statusAt ? `${dateTime(q.statusAt)}: ${q.statusReason}` : 'Noch nie abgespielt.'}`)),
    el('button', { class: 'knopf still klein', onclick: () => { openEditor(k.code); } }, 'Vorhören oder ersetzen'))) : [el('li', {}, el('div', {}, 'Alle Quellen liefen zuletzt.'))]));
}
async function takeReports(list) {
  const useful = list.filter(findSource);
  await change(`${plural(useful.length, 'Meldung', 'Meldungen')} in den Entwurf übernommen.`, (n) => {
    for (const r of useful) {
      const k = n.cards.find((x) => x.code === r.code);
      const q = n.sources.find((x) => x.songId === k.songId && x.videoId === r.videoId);
      if (q.statusAt && q.statusAt > r.at) continue; // jüngere Prüfung gewinnt
      Object.assign(q, { status: r.status, statusAt: r.at, statusReason: r.reason });
    }
  });
  for (const r of list) await reports.remove(r.id);
  render();
}
$('alle-uebernehmen').onclick = async () => takeReports(await reports.all());
$('bericht').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  try {
    const data = JSON.parse(await file.text());
    if (data.format !== 'mixtape-bericht' || !Array.isArray(data.reports)) throw new Error();
    const ok = data.reports.filter((r) => VIDEO_ID.test(r.videoId ?? '') && ['gemeldet', 'abspielbar'].includes(r.status) && !Number.isNaN(Date.parse(r.at)));
    for (const r of ok) await reports.put({ id: `${r.code}|${r.videoId}`, code: String(r.code ?? ''), videoId: r.videoId, status: r.status, reason: String(r.reason ?? '').slice(0, 200), errorCode: r.errorCode ?? null, at: r.at });
    note(`${plural(ok.length, 'Meldung', 'Meldungen')} geladen.`);
    render();
  } catch { note('Diese Datei ist kein Mixtape-Bericht.', true); }
};

// ------------------------------------------------------------------ Import und Backup

$('vorlage').onclick = () => download('Mixtape-Vorlage.csv', csvTemplate(), 'text/csv;charset=utf-8');
$('csv-export').onclick = () => download(`Mixtape-Karten-${stamp()}.csv`, catalogToCSV(c()), 'text/csv;charset=utf-8');
$('json').onclick = () => download(`Mixtape-Backup-${stamp()}.json`, serialize(c()), 'application/json');
const stamp = () => new Date().toLocaleDateString('sv-SE');

let csvText = null;
$('csv').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  csvText = { name: file.name, ...decodeText(await file.arrayBuffer()) };
  renderImport();
};
$('ziel').onchange = () => csvText && renderImport();
$('alt').onchange = () => csvText && renderImport();

function renderImport() {
  const box = $('vorschau');
  if (!csvText) return box.replaceChildren();
  const p = previewImport(c(), csvText.text, { edition: $('ziel').value, legacyFromSource: $('alt').checked });
  if (p.fatal) return box.replaceChildren(el('p', { class: 'fehlertext', role: 'alert' }, p.fatal));
  const count = (k) => p.rows.filter((r) => r.kind === k).length;
  const LABEL = { neu: 'Neu', gleich: 'Unverändert', konflikt: 'Konflikt', fehler: 'Fehler' };
  const accept = new Set();
  const go = el('button', { class: 'knopf haupt klein' });
  const label = () => { const n = count('neu') + accept.size; go.textContent = n ? `${plural(n, 'Karte', 'Karten')} übernehmen` : 'Nichts zu übernehmen'; go.disabled = !n; };
  label();
  go.onclick = async () => {
    try {
      const { catalog, summary } = applyImport(c(), p, { acceptLines: accept });
      csvText = null;
      await commit(catalog, `Import fertig: ${summary.added} neu, ${summary.updated} aktualisiert, ${summary.skipped} übersprungen.`);
      renderImport();
    } catch (err) { note(err.message, true); }
  };
  box.replaceChildren(
    el('h3', {}, `Vorschau: ${csvText.name}`),
    el('p', {}, `${count('neu')} neu, ${count('gleich')} unverändert, ${plural(count('konflikt'), 'Konflikt', 'Konflikte')}, ${count('fehler')} fehlerhaft. Zeichensatz ${csvText.encoding}. Noch ist nichts übernommen.`),
    csvText.encoding === 'Windows-1252' && el('p', { class: 'wichtig' }, 'Die Datei ist nicht in UTF-8 gespeichert. Prüfe, ob Umlaute stimmen.'),
    p.unknownColumns.length > 0 && el('p', { class: 'wichtig' }, `Diese Spalten kennt Mixtape nicht und lässt sie weg: ${p.unknownColumns.join(', ')}`),
    p.newEditions.length > 0 && el('p', { class: 'wichtig' }, `Neue Edition wird angelegt: ${p.newEditions.join(', ')}`),
    el('div', { class: 'rolle' }, el('table', { class: 'import' }, el('thead', {}, el('tr', {}, ['Zeile', 'Art', 'Karte', 'Titel und Interpret', 'Hinweise'].map((h) => el('th', {}, h)))),
      el('tbody', {}, p.rows.map((r) => {
        const box2 = r.kind === 'konflikt' && el('input', { type: 'checkbox', onchange: (e) => { e.target.checked ? accept.add(r.line) : accept.delete(r.line); label(); } });
        return el('tr', { class: r.kind }, el('td', {}, String(r.line)), el('td', { class: 'art' }, LABEL[r.kind]), el('td', {}, shortCode(r.code || '–'), r.auto && ' (automatisch)'),
          el('td', {}, el('strong', {}, r.values?.song.title || '–'), el('br'), `${r.values?.song.artist || '–'}, ${r.values?.song.year ?? 'ohne Jahr'}`),
          el('td', {}, [...r.errors, ...r.warnings].map((t) => el('div', {}, t)), r.differences.map((d) => el('div', {}, `${d.field}: „${d.old}“ wird zu „${d.new}“`)),
            box2 && el('label', { class: 'haken' }, box2, el('span', {}, 'Vorhandene Angaben überschreiben'))));
      })))),
    el('div', { class: 'aktionen' }, go, el('button', { class: 'knopf still klein', onclick: () => { csvText = null; renderImport(); } }, 'Verwerfen')),
  );
}

$('restore').onchange = async (e) => {
  const file = e.target.files[0], box = $('restore-vorschau');
  e.target.value = '';
  if (!file) return;
  let data;
  try { data = JSON.parse(await file.text()); } catch { return box.replaceChildren(el('p', { class: 'fehlertext' }, 'Die Datei ist kein lesbares JSON.')); }
  const v = validateCatalog(data);
  if (!v.ok) return box.replaceChildren(el('p', { class: 'fehlertext' }, `Backup nicht verwendbar: ${v.errors.slice(0, 3).join(' ')}`));
  const d = diffCatalogs(c(), data);
  box.replaceChildren(
    el('p', { class: 'wichtig' }, `Backup mit ${plural(data.cards.length, 'Karte', 'Karten')} und ${plural(data.sources.length, 'Quelle', 'Quellen')}. Gegenüber dem Entwurf: ${d.added.length} mehr, ${d.removed.length} weniger, ${d.changed.length} geändert.`),
    el('div', { class: 'aktionen' }, el('button', { class: 'knopf haupt klein', onclick: async () => { box.replaceChildren(); await commit(data, 'Backup als Entwurf wiederhergestellt. Du kannst es im Bereich Karten zurücknehmen.'); } }, 'Entwurf durch Backup ersetzen'),
      el('button', { class: 'knopf still klein', onclick: () => box.replaceChildren() }, 'Abbrechen')),
  );
};

// ------------------------------------------------------------------ Drucken

let fontFiles = null;
async function fonts() {
  fontFiles ??= await Promise.all(['Regular', 'SemiBold', 'ExtraBold'].map(async (n) => (await fetch(`fonts/FiraSans-${n}.ttf`)).arrayBuffer()))
    .then(([regular, semibold, extrabold]) => ({ regular, semibold, extrabold }));
  return fontFiles;
}
const offset = () => settings.all.printOffset ?? { x: 0, y: 0 };

function printSelection() {
  const what = $('druck-was').value;
  if (what === '*auswahl') return { codes: [...picked].filter((x) => index.card(x)?.status === 'aktiv').sort(), problems: [] };
  if (what === '*einzeln') {
    const problems = [], codes = [];
    for (const t of $('druck-codes').value.split(/[,;\s]+/).filter(Boolean)) {
      const p = parseManual(t, c().editions[0]?.id), k = p && index.card(p.code);
      if (!k) problems.push(`${t} gibt es nicht.`); else if (k.status !== 'aktiv') problems.push(`${shortCode(k.code)} ist archiviert.`); else codes.push(k.code);
    }
    return { codes, problems };
  }
  return { codes: index.activeCards(what).map((k) => k.code), problems: [] };
}
function renderPrint() {
  if (!$('druck-was').value || ($('druck-was').value === '*auswahl' && !picked.size)) $('druck-was').value = c().editions[0]?.id ?? '*einzeln';
  $('druck-codes').parentElement.hidden = $('druck-was').value !== '*einzeln';
  const { codes, problems } = printSelection();
  const sheets = Math.ceil(codes.length / 12);
  $('druck-info').textContent = codes.length ? `${plural(codes.length, 'Karte', 'Karten')} auf ${plural(sheets, 'Bogen', 'Bögen')}, ${sheets * 2} Seiten.` : 'Noch keine Karte ausgewählt.';
  $('druck-karten').disabled = !codes.length;
  $('versatz-x').value = offset().x;
  $('versatz-y').value = offset().y;
  if (!$('app-url').value) $('app-url').value = location.protocol === 'https:' ? new URL('./', location.href).href : '';
  $('druck-hinweise').replaceChildren(...problems.map((t) => el('li', {}, el('div', {}, t))));
}
for (const id of ['druck-was', 'druck-codes']) $(id).oninput = renderPrint;
for (const id of ['versatz-x', 'versatz-y']) $(id).onchange = () => {
  const num = (v) => Math.max(-10, Math.min(10, Number(String(v).replace(',', '.')) || 0));
  settings.set({ printOffset: { x: num($('versatz-x').value), y: num($('versatz-y').value) } });
};
$('druck-karten').onclick = () => {
  const what = $('druck-was').value;
  return printCards(printSelection().codes, what.startsWith('*') ? `Mixtape-Karten-${stamp()}.pdf` : `Mixtape-Karten-${what}.pdf`);
};

/** Liest jeden QR-Code nach dem Erzeugen einmal zurück. */
export function selfCheck(codes) {
  return codes.filter((code) => {
    const q = encodeQR(code, { level: 'Q' }), s = 6, n = (q.size + 8) * s, g = new Uint8Array(n * n).fill(255);
    q.modules.forEach((row, y) => row.forEach((on, x) => { if (on) for (let j = 0; j < s; j++) g.fill(0, ((y + 4) * s + j) * n + (x + 4) * s, ((y + 4) * s + j) * n + (x + 5) * s); }));
    return decodeGray(g, n, n)[0]?.text === code;
  }).length;
}

async function printCards(codes, name) {
  try {
    const cards = printableCards(index, codes);
    const r = await buildCardsPdf(cards, await fonts(), { color: $('druck-farbe').value === 'farbe', offset: offset(), title: name.replace('.pdf', '') });
    const good = selfCheck(codes);
    download(name, r.bytes, 'application/pdf');
    const at = new Date().toISOString();
    for (const k of cards) printLog[k.code] = { title: k.title, artist: k.artist, year: k.year, at };
    await kv.set('druck', printLog).catch(() => {});
    const missing = cards.filter((k) => k.year === null).map((k) => shortCode(k.code));
    const hints = [...r.warnings, ...(missing.length ? [`Ohne Jahr gedruckt: ${missing.join(', ')}`] : [])];
    note(`${name} erstellt. ${good} von ${codes.length} QR-Codes zurückgelesen.`, good !== codes.length);
    render();
    if (tab === 'druck') $('druck-hinweise').replaceChildren(...hints.map((t) => el('li', {}, el('div', {}, t))));
  } catch (err) { note(`PDF konnte nicht erstellt werden: ${err.message}`, true); }
}
$('druck-test').onclick = async () => { const r = await buildTestPdf(await fonts(), { offset: offset() }); download('Mixtape-Testbogen.pdf', r.bytes, 'application/pdf'); note('Testbogen erstellt.'); };
$('druck-deckblatt').onclick = async () => {
  let url;
  try { url = new URL($('app-url').value.trim()); if (url.protocol !== 'https:') throw new Error(); } catch { return note('Trage die vollständige Adresse der App ein, beginnend mit https://.', true); }
  const what = $('druck-was').value, e = c().editions.find((x) => x.id === what) ?? c().editions[0];
  const r = await buildCoverPdf(await fonts(), { appUrl: url.href, editionName: e?.name ?? 'Mixtape', count: index.activeCards(e?.id).length });
  download(`Mixtape-Deckblatt-${e?.id ?? 'App'}.pdf`, r.bytes, 'application/pdf');
  note('Deckblatt erstellt.');
};

// ------------------------------------------------------------------ Veröffentlichen

async function renderOnline(diff) {
  const ahead = published && published.catalog.version > draft.baseVersion;
  $('online-stand').textContent = !published ? `Der veröffentlichte Katalog ist nicht erreichbar. ${onlineError ?? ''}`
    : `Online ist Version ${published.catalog.version} vom ${dateTime(published.catalog.publishedAt)}.${onlineError ? ' Der Server ist gerade nicht erreichbar, das ist der zuletzt gesehene Stand.' : ''}${ahead ? ` Dein Entwurf baut noch auf Version ${draft.baseVersion} auf. Beim Veröffentlichen ersetzt er die neueren Änderungen.` : ''}`;
  const items = [];
  if (diff) {
    const line = (label, list) => { if (list.length) items.push(el('li', {}, el('div', {}, el('strong', {}, `${label}: ${list.length}`), el('span', { class: 'leise' }, list.slice(0, 40).map(shortCode).join(', ') + (list.length > 40 ? ' und weitere' : ''))))); };
    line('Neue Karten', diff.added); line('Geänderte Karten', diff.changed); line('Fehlen gegenüber online', diff.removed);
    if (diff.editions) items.push(el('li', {}, el('div', {}, el('strong', {}, 'Editionen geändert'))));
  }
  $('unterschiede').replaceChildren(...(items.length ? items : [el('li', {}, el('div', {}, 'Keine Unterschiede zum veröffentlichten Stand.'))]));
  $('verwerfen').disabled = !diff?.total;
  $('vorschau-spiel').textContent = settings.all.useDraft ? 'Entwurf-Vorschau im Spiel beenden' : 'Entwurf im Spiel ausprobieren';
  const wait = await kv.get('ausstehend');
  $('datei').textContent = `katalog.json als Version ${nextVersion()} speichern`;
  $('online-pruefen').textContent = wait ? `Prüfen, ob Version ${wait.version} online ist` : 'Veröffentlichung prüfen';
  const list = await history();
  $('verlauf').replaceChildren(...(list.length ? list.map((r) => el('li', {}, el('div', {}, el('strong', {}, `Version ${r.catalog.version}`), el('span', { class: 'leise' }, `${dateTime(r.catalog.publishedAt)}, ${plural(r.catalog.cards.length, 'Karte', 'Karten')}${r.catalog.note ? `. ${r.catalog.note}` : ''}`)),
    same(r, published) ? el('span', { class: 'leise' }, 'Aktuell online') : el('button', { class: 'knopf still klein', onclick: () => commit(clone(r.catalog), `Version ${r.catalog.version} als Entwurf geladen. Veröffentliche sie als neue Version.`) }, 'Wiederherstellen'))) : [el('li', {}, el('div', {}, 'Noch keine Fassung gesehen.'))]));
}
const nextVersion = () => Math.max(published?.catalog.version ?? 0, draft.baseVersion) + 1;

$('datei').onclick = async () => {
  const next = { ...clone(c()), version: nextVersion(), publishedAt: new Date().toISOString(), note: $('online-notiz').value.trim() };
  const v = validateCatalog(next);
  if (!v.ok) return note(`So lässt sich der Katalog nicht veröffentlichen: ${v.errors[0]}`, true);
  download('katalog.json', serialize(next), 'application/json');
  await kv.set('ausstehend', { version: next.version, hash: await contentHash(next) });
  note(`Version ${next.version} gespeichert. Lade die Datei jetzt hoch.`);
  render();
};
$('online-pruefen').onclick = async () => {
  await loadPublished();
  const wait = await kv.get('ausstehend');
  if (onlineError) note(`Nicht erreichbar: ${onlineError}`, true);
  else if (wait && published.catalog.version === wait.version && published.hash === wait.hash) {
    await kv.del('ausstehend');
    draft = { ...draft, baseVersion: published.catalog.version, baseHash: published.hash };
    await kv.set('entwurf', draft);
    settings.set({ useDraft: false });
    note(`Version ${wait.version} ist online. Andere Geräte bekommen sie beim nächsten Start.`);
  } else if (wait) note(`Online ist noch Version ${published.catalog.version}. Nach dem Hochladen kann es ein paar Minuten dauern.`, true);
  else note(`Online ist Version ${published.catalog.version}.`);
  render();
};
$('vorschau-spiel').onclick = () => {
  const on = !settings.all.useDraft;
  settings.set({ useDraft: on });
  note(on ? 'Das Spiel auf diesem Gerät benutzt jetzt den Entwurf.' : 'Das Spiel benutzt wieder die veröffentlichte Fassung.');
  render();
};
$('verwerfen').onclick = async () => {
  if (!await ask({ title: 'Entwurf verwerfen?', text: `Alle Änderungen seit Version ${published.catalog.version} gehen auf diesem Gerät verloren. Sichere sie vorher als JSON-Backup, falls du unsicher bist.`, yes: 'Entwurf verwerfen' })) return;
  draft = { ...draft, baseVersion: published.catalog.version, baseHash: published.hash };
  await commit(clone(published.catalog), 'Entwurf verworfen.');
};

// ------------------------------------------------------------------ Start

async function loadPublished() {
  try { const rec = await fetchPublished(); await store(rec); published = rec; onlineError = null; } catch (e) { onlineError = e.message; published ??= await readStored(); }
}
await loadPublished();
draft = await readDraft();
const base = published?.catalog ?? emptyCatalog();
const untouched = draft && published && draft.baseVersion !== published.catalog.version && await contentHash(draft.catalog) === draft.baseHash;
if (!draft || !validateCatalog(draft.catalog).ok || untouched) draft = { catalog: clone(base), baseVersion: base.version, baseHash: published?.hash ?? null, changedAt: null };
index = new CatalogIndex(draft.catalog);
printLog = await kv.get('druck', {});
tab = ['karten', 'pruefen', 'daten', 'druck', 'online'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'karten';
render();
document.documentElement.dataset.bereit = 'ja';
