import { decodeRGBA } from '../core/qr-decode.js';

let turn = 0;
self.onmessage = ({ data: { id, buffer, w, h } }) => {
  // Die Schwellwert-Varianten wechseln von Bild zu Bild, das hält jedes Bild schnell.
  const variant = [0, 2, 1][turn++ % 3];
  let codes = [];
  try { codes = decodeRGBA(new Uint8ClampedArray(buffer), w, h, { variant, unread: true }); } catch { /* unlesbares Bild */ }
  self.postMessage({ id, codes: codes.map((c) => ({ text: c.text, corners: c.corners })) });
};
