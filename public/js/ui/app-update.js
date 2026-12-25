// Service Worker: Die App startet auch ohne Netz. Neue Versionen gelten ab dem
// nächsten Start und unterbrechen nie eine laufende Runde.
import { BUILD } from '../version.js';

export async function setupServiceWorker({ canReload, onWaiting }) {
  if (BUILD === 'dev' || !('serviceWorker' in navigator)) return;
  let wanted = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (wanted) location.reload(); });
  const activate = (reg) => { wanted = true; reg.waiting?.postMessage('aktivieren'); };
  try {
    const reg = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
    if (reg.waiting && navigator.serviceWorker.controller) {
      if (canReload()) return activate(reg);
      onWaiting(() => activate(reg));
    }
    reg.addEventListener('updatefound', () => {
      const sw = reg.installing;
      sw?.addEventListener('statechange', () => { if (sw.state === 'installed' && navigator.serviceWorker.controller) onWaiting(() => activate(reg)); });
    });
  } catch { /* App läuft auch ohne */ }
}
