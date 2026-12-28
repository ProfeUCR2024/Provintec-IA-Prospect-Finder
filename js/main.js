/* Provintec Prospect Finder — Arranque
 * Inicializa la app cuando el DOM está listo.
 */
'use strict';

// Arranque
window.addEventListener('DOMContentLoaded', async () => {
  try {
    await Store.init();
  } catch (err) {
    console.error('No se pudo abrir la base de datos:', err);
    UI.showStorageFailure();
    return;
  }
  UI.init();
});

// Avisa si se cierra la app con cambios sin guardar.
window.addEventListener('beforeunload', e => {
  if (Store.ready && Store.hasPendingChanges()) e.preventDefault();
});
