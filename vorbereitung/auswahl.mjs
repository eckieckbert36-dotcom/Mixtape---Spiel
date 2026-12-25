// Stellt aus den geprüften Kandidaten den endgültigen Katalog zusammen (12 Bundles zu je 12 Karten).
import fs from 'node:fs';
import { addEdition, addCard, serialize, validateCatalog, setSources } from '../public/js/core/catalog.js';
import { BUNDLES } from './lieder.mjs';
const [, , from, to] = process.argv;
const c = JSON.parse(fs.readFileSync(from));
const M01 = { 1:'_ovdm2yX4MA', 2:'rj9KyVpCfYg', 3:'kXYiU_JCYtU', 4:'iX-QaNzd-0Y', 5:'yphwzD1XaBY', 6:'VUjdiDeJ0xg', 7:'qttGJ3il62Y', 8:'CvBfHwUxHIk', 9:'fkMg_X9lHMc', 10:'HyHNuVaZJ-k', 11:'YVkUvmDQ3HY', 12:'pXRviuL6vMY' };
for (const [n, videoId] of Object.entries(M01)) { const k = c.cards.find((x) => x.code === `MIX1-M01-${n.padStart(4, '0')}`); setSources(c, k.songId, [...c.sources.filter((q) => q.songId === k.songId), { videoId }]); }
// Nicht verwendet: Live- und Remixfassungen, lange gesprochene Intros, zu viele Titel derselben Gruppe
const DROP = { S60:['Oh, Pretty Woman','Paint It Black','Hey Jude','Space Oddity'], S70:['Imagine','Smoke on the Water','Don’t Stop ’Til You Get Enough'], S80:['Livin’ on a Prayer','Like a Prayer','I Wanna Dance with Somebody'],
  S90:['Creep','Nothing Else Matters','Lemon Tree'], S00:['It’s My Life','Bring Me to Life','I Kissed a Girl'], S10:['Dance Monkey','Blinding Lights','Sorry','Let Her Go'], S20:['Lose Control','Levitating','Anti-Hero'],
  DKL:['Der Kommissar'], DHI:['Deutschland'], PAR:['One More Time','Waka Waka','Lean On','The Rhythm of the Night'], HIP:['Hey Ya!','God’s Plan','Can’t Hold Us'] };
const IDS = { 'Ring of Fire':['1WaV2x8GXj0'], 'Forever Young':['oNjQXmoxiQ8','t1TcDHrkQYg'], 'Dreams':['Y3ywicffOj4','mrZRURcb1cM'], 'Another Brick in the Wall, Part 2':['HrxX9TBj2zY','YR5ApYxkU-U'], 'Das Model':['OQIYEPe6DWY'], 'Major Tom (Völlig losgelöst)':['KQRaj1vcnrs'],
  '99 Luftballons':['Fpu5a0Bl8eY'], 'Haus am See':['j-XKgB5guDQ','YN2YT23x6J0','cIfx8QiNXfs'], 'Rasputin':['Nl_Eo2QzqU4','rk7ITikbhs4'], 'Hot Stuff':['1IdEhvuNxV8','KhcaPNuaJNU'] };
const YEAR = { 'Hotel California':'Album Dezember 1976, Single 1977.', 'Sweet Child O’ Mine':'Album 1987, Single 1988.', 'Wind of Change':'Album 1990, Single 1991.', 'Californication':'Album 1999, Single 2000.', 'Save Your Tears':'Album 2020, Single 2021.' };
const EXTRA = { DHI: [[2013,'Sportfreunde Stiller','Applaus, Applaus',['yeNHxg-ciDI']]] };
// Die Kartennummer steht auf der Vorderseite. Deshalb darf die Reihenfolge das Jahr nicht verraten.
const mix = (s) => { let h = 2166136261; for (const ch of s) h = Math.imul(h ^ ch.codePointAt(0), 16777619); h ^= h >>> 15; h = Math.imul(h, 2246822507); return (h ^ (h >>> 13)) >>> 0; };
const seen = new Set(c.sources.map((q) => q.videoId)), titles = new Set(c.songs.map((s) => s.title));
for (const [id, name, all] of BUNDLES) {
  const list = [...all, ...(EXTRA[id] ?? [])].filter(([, , t]) => !(DROP[id] ?? []).includes(t)).sort((a, b) => mix(a[2] + id) - mix(b[2] + id));
  if (list.length !== 12) throw new Error(`${id}: ${list.length}`);
  addEdition(c, { id, name });
  for (const [year, artist, title, ids] of list) {
    if (titles.has(title)) throw new Error('Titel doppelt: ' + title);
    titles.add(title);
    const use = IDS[title] ?? ids;
    for (const v of use) { if (seen.has(v)) throw new Error('Video doppelt: ' + v); seen.add(v); }
    addCard(c, { edition: id, song: { year, artist, title, yearStatus: YEAR[title] ? 'pruefen' : 'offen', note: YEAR[title] ?? '' }, sources: use.map((videoId) => ({ videoId })) });
  }
  const y = list.map((l) => l[0]); let up = 0; for (let i = 1; i < y.length; i++) up += Math.sign(y[i] - y[i - 1]); console.log(id, y.join(' '));
}
const v = validateCatalog(c); if (!v.ok) throw new Error(v.errors.join('\n'));
fs.writeFileSync(to, serialize(c));
console.log(c.cards.length, 'Karten', c.sources.length, 'Quellen', c.editions.length, 'Editionen', v.warnings?.length ?? 0, 'Hinweise');
