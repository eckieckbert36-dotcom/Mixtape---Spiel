// Eigene Audiodateien: Zuordnung nach Dateiname und Ablage auf dem Gerät.

import { db } from '../store/db.js';
import { stripTags } from './audio.js';
import { makeCode, parseCode } from '../core/codes.js';

/**
 * Leitet aus dem Dateinamen einen Kartencode ab.
 * sicher: vollständiger Code oder Kürzel mit Nummer (MIX1-M01-0007, M01-0007, M01_7).
 * vorschlag: nur eine Zahl am Anfang (07 - ….mp3), muss geprüft werden.
 */
export function codeFromFilename(name, editions, currentEdition) {
  const base = name.replace(/\.[^.]+$/, '').toUpperCase();
  for (const e of [...editions].sort((a, b) => b.length - a.length)) {
    const m = new RegExp(`(?:^|[^A-Z0-9])${e}[-_ .]*0*([1-9][0-9]{0,3})(?![0-9])`).exec(base);
    if (m) return { code: makeCode(e, Number(m[1])), sure: true };
  }
  const m = /^\s*0*([1-9][0-9]{0,3})(?=$|[^0-9])/.exec(base);
  return m && currentEdition ? { code: makeCode(currentEdition, Number(m[1])), sure: false } : null;
}

const memory = new Map(); // Ausweichspeicher, falls das Gerät nichts dauerhaft ablegt

export const files = {
  async list() {
    const stored = await db.all('audio').catch(() => []);
    const map = new Map(stored.map((r) => [r.code, { ...r, blob: undefined, permanent: true }]));
    for (const [code, r] of memory) map.set(code, { ...r, blob: undefined, permanent: false });
    return map;
  },
  async get(code) { return memory.get(code) ?? (await db.get('audio', code).catch(() => null)) ?? null; },
  async put(code, file) {
    if (!parseCode(code)) throw new Error('Ungültiger Kartencode');
    const blob = await stripTags(file);
    const rec = { code, name: file.name, size: file.size, type: file.type, addedAt: new Date().toISOString(), blob };
    memory.delete(code);
    try { await db.put('audio', rec); return { permanent: true }; } catch {
      await db.delete('audio', code).catch(() => {});
      memory.set(code, rec);
      return { permanent: false };
    }
  },
  async remove(code) { memory.delete(code); await db.delete('audio', code).catch(() => {}); },
  async clear() { memory.clear(); await db.clear('audio').catch(() => {}); },
  /** Bittet den Browser, die Ablage nicht von selbst zu räumen. */
  persist: () => navigator.storage?.persist?.().catch(() => false) ?? Promise.resolve(false),
};
