// Entscheidet, welcher Code zählt. Reine Funktion, damit sie sich testen lässt.

/**
 * codes: [{ text, corners: [{x, y} × 4] }], text null heißt erkannt, aber nicht lesbar. frame: { x, y, w, h } im selben Koordinatensystem.
 *   treffer  genau ein Code liegt vollständig im Rahmen, oder es gibt im ganzen
 *            Ausschnitt nur einen Code und seine Mitte liegt im Rahmen
 *   mehrere  Auswahl ist nicht eindeutig
 *   mitte    ein Code ist zu sehen, liegt aber neben dem Rahmen
 *   unlesbar ein Code liegt im Rahmen, der Inhalt ist nicht zu entziffern
 */
export function pickCode(codes, frame, tolerance = 0.05) {
  const t = frame.w * tolerance;
  const isIn = (p, m) => p.x >= frame.x - m && p.x <= frame.x + frame.w + m && p.y >= frame.y - m && p.y <= frame.y + frame.h + m;
  const center = (c) => ({ x: c.corners.reduce((a, p) => a + p.x, 0) / 4, y: c.corners.reduce((a, p) => a + p.y, 0) / 4 });
  if (!codes.length) return { status: 'nichts' };
  const inside = codes.filter((c) => c.corners.every((p) => isIn(p, t)));
  const hit = (c) => (c.text === null ? { status: 'unlesbar' } : { status: 'treffer', code: c });
  if (inside.length === 1) return hit(inside[0]);
  if (inside.length > 1) return { status: 'mehrere' };
  if (codes.length > 1) return { status: 'mehrere' };
  return isIn(center(codes[0]), 0) ? hit(codes[0]) : { status: 'mitte' };
}

/**
 * Ein Treffer zählt erst, wenn aufeinanderfolgende Bilder dasselbe zeigen.
 * Lagen kurz vorher mehrere Codes im Bild, sind mehr gleiche Bilder nötig.
 */
export class Confirm {
  constructor({ frames = 2, afterMany = 5, window = 1000 } = {}) { Object.assign(this, { frames, afterMany, window }); this.reset(); }
  reset() { this.text = null; this.count = 0; this.manyAt = -Infinity; }
  /** Gibt true zurück, sobald der Text sicher ist. */
  add({ status, text }, now) {
    if (status === 'mehrere') this.manyAt = now;
    if (status !== 'treffer') { if (status !== 'nichts' && status !== 'unlesbar') { this.text = null; this.count = 0; } return false; }
    if (text === this.text) this.count++; else { this.text = text; this.count = 1; }
    return this.count >= (now - this.manyAt < this.window ? this.afterMany : this.frames);
  }
}
