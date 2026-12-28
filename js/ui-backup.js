/* Provintec Prospect Finder — UI de respaldo y estado del guardado
 * Extiende UI. Depende de: Config, Store, Backup, UI.
 */
'use strict';

Object.assign(UI, {
  _pendingRestore: null,

  // ---------------- Estado del guardado ----------------

  /** Pie de página ("Guardando…") y franja de error según el último guardado. */
  renderSaveStatus(saving = false) {
    const status = document.getElementById('saveStatus');
    if (status) {
      status.textContent = Store.saveError ? 'Hay cambios sin guardar' : saving ? 'Guardando…' : 'Todo guardado en este equipo';
    }
    const messages = {
      quota: 'No hay espacio para guardar: los últimos cambios se perderán al cerrar. Descarga un respaldo antes de cerrar la app.',
      conflicto: 'Abriste la app en otra pestaña y ahí hay cambios más recientes. El último cambio de esta pestaña no se guardó. Recarga y sigue en una sola.',
      otro: 'El navegador no permitió guardar: los últimos cambios se perderán al cerrar. Descarga un respaldo antes de cerrar la app.'
    };
    document.getElementById('saveErrorBar').classList.toggle('hidden', !Store.saveError);
    if (!Store.saveError) return;
    document.getElementById('saveErrorText').textContent = messages[Store.saveError] || messages.otro;
    const conflict = Store.saveError === 'conflicto';
    document.getElementById('btnRetrySave').classList.toggle('hidden', conflict);
    document.getElementById('btnReloadApp').classList.toggle('hidden', !conflict);
  },

  async retrySave() {
    if (await Store.saveAll()) this.toast('Listo: tus datos quedaron guardados.', 'success');
    else this.toast('Todavía no se pudo guardar. Descarga un respaldo.', 'error');
  },

  /** Recarga descartando lo que esta pestaña no pudo guardar. */
  reloadApp() {
    Store.ready = false;
    location.reload();
  },

  /** La base existe pero no abre: se bloquea la app para no trabajar sobre datos equivocados. */
  showStorageFailure() {
    document.querySelector('main').classList.add('hidden');
    document.getElementById('mainMenu').innerHTML = '';
    document.getElementById('saveErrorText').textContent = 'No se pudieron abrir tus datos. No se borró nada. Cierra las otras pestañas de la app y recarga.';
    document.getElementById('btnBarBackup').classList.add('hidden');
    document.getElementById('btnRetrySave').classList.add('hidden');
    document.getElementById('btnReloadApp').classList.remove('hidden');
    document.getElementById('saveErrorBar').classList.remove('hidden');
  },

  /** Aviso al abrir si algún dato guardado estaba dañado. */
  notifyLoadIssues() {
    if (!Store.loadIssues.length) return;
    this.toast('Parte de los datos de la versión anterior estaba dañada y no se pudo leer. Se conservó una copia; restaura tu último respaldo.', 'error', {
      duration: 30000,
      action: { label: 'Respaldo', onClick: () => this.openBackupModal() }
    });
  },

  // ---------------- Ventana de respaldo ----------------

  updateBackupIndicator() {
    const dot = document.getElementById('backupStatusDot');
    if (!dot) return;
    const due = Backup.isDue();
    dot.className = `fa-solid fa-circle text-[8px] ${due ? 'text-amber-400' : 'text-emerald-400'}`;
    dot.parentElement.title = due ? 'Conviene descargar un respaldo' : 'Respaldo al día';
  },

  openBackupModal() {
    this._pendingRestore = null;
    this.renderBackupModal();
    document.getElementById('backupModal').classList.remove('hidden');
  },

  renderBackupModal() {
    const last = Backup.lastBackup();
    document.getElementById('backupLast').textContent = last
      ? `Último respaldo descargado: ${Messaging.formatDate(last.toISOString())}`
      : 'Todavía no has descargado ningún respaldo en este navegador.';
    const box = document.getElementById('backupPreview');
    const p = this._pendingRestore;
    box.classList.toggle('hidden', !p);
    document.getElementById('btnConfirmRestore').classList.toggle('hidden', !p);
    if (!p) return;
    const d = p.datos;
    box.innerHTML = `
      <p class="font-bold">Respaldo del ${this.escape(Messaging.formatDate(p.fecha))}${p.versionApp ? ` · v${this.escape(p.versionApp)}` : ''}</p>
      <p>${d.companies.length} empresas · ${d.blocklist.length} descartados · ${d.templates?.length || 0} plantillas${d.userProfile?.nombre ? ` · Asesor: ${this.escape(d.userProfile.nombre)}` : ''}</p>
      ${p.omitidas ? `<p>${p.omitidas} registros sin nombre de empresa no se van a restaurar.</p>` : ''}
      <p class="font-bold">Reemplazará las ${Store.companies.length} empresas que tienes ahora, junto con los descartados, las plantillas y los datos del asesor.</p>`;
  },

  downloadBackup() {
    Backup.download();
    this.updateBackupIndicator();
    this.renderBackupModal();
    this.toast('Respaldo generado. Guárdalo en OneDrive u otro lugar fuera de esta computadora.', 'success');
  },

  async handleBackupFile(event) {
    const input = event.target;
    const file = input.files?.[0];
    if (!file) return;
    try {
      this._pendingRestore = Backup.parse(await file.text());
    } catch (err) {
      this._pendingRestore = null;
      this.toast(err.message, 'error');
    } finally {
      input.value = '';
    }
    this.renderBackupModal();
  },

  async confirmRestore() {
    const p = this._pendingRestore;
    if (!p) return;
    const previous = await Backup.apply(p.datos);
    this._pendingRestore = null;
    this._afterRestore();
    this.closeModal('backupModal');
    if (Store.saveError) return; // la franja roja ya explica el problema
    this.toast(`Respaldo restaurado: ${Store.companies.length} empresas.`, 'success', {
      duration: 20000,
      action: {
        label: 'Deshacer',
        onClick: async () => {
          await Backup.apply(previous);
          this._afterRestore();
          this.toast('Se recuperaron los datos anteriores.', 'info');
        }
      }
    });
  },

  _afterRestore() {
    this.resetFilters();
    this.updateAdvisorIndicator();
    this.updateBackupIndicator();
  }
});
