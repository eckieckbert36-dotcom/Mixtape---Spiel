// Service Worker: Die App startet auch ohne Netz. Neue Versionen gelten ab dem
// nächsten Start und unterbrechen nie eine laufende Runde.
import { BUILD } from '../version.js';

const sw = globalThis.navigator?.serviceWorker;
// Schon beim Laden lauschen: Der Browser kann während des Seitenstarts von selbst umschalten.
const hadController = !!sw?.controller;
let switched = false, onSwitch = () => { switched = true; };
sw?.addEventListener('controllerchange', () => onSwitch());

export async function setupServiceWorker({ canReload, onWaiting }) {
  if (BUILD === 'dev' || !sw) return;
  let byHand = false;
  // Bei der allerersten Installation gibt es keinen alten Stand, also nichts neu zu laden.
  onSwitch = () => {
    if (!hadController && !byHand) return;
    // Zwischen Start und Umschalten kann schon eine Runde begonnen haben. Dann nicht stören.
    if (byHand || canReload()) location.reload();
    else onWaiting(() => location.reload());
  };
  if (switched) onSwitch();
  const activate = (reg, hand = false) => { byHand = hand; reg.waiting?.postMessage('aktivieren'); };
  try {
    const reg = await sw.register('sw.js', { updateViaCache: 'none' });
    // Meist schaltet der Browser sofort um. Hält er die alte Version noch fest,
    // übernimmt die neue, sobald die App einmal ganz geschlossen war.
    if (reg.waiting && sw.controller) canReload() ? activate(reg) : onWaiting(() => activate(reg, true));
    reg.addEventListener('updatefound', () => {
      const next = reg.installing;
      next?.addEventListener('statechange', () => { if (next.state === 'installed' && sw.controller) onWaiting(() => activate(reg, true)); });
    });
  } catch { /* App läuft auch ohne */ }
}
