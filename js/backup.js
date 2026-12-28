/* Provintec Prospect Finder — Respaldo (lógica, sin interfaz)
 * Genera y restaura un archivo .json con todos los datos del asesor. Es también el formato
 * previsto para pasar los datos a SQLite en la versión de escritorio.
 * Las claves de los motores de búsqueda NO se incluyen. Depende de: Config, Store.
 */
'use strict';

const Backup = {
  APP_ID: 'provintec-prospect-finder',
  /** Versión del formato del archivo. Subirla sólo si cambia la estructura de "datos". */
  FORMAT: 1,
  /** Días sin respaldo a partir de los cuales el indicador se pone ámbar. */
  REMIND_DAYS: 7,

  build() {
    return {
      app: this.APP_ID,
      formato: this.FORMAT,
      versionApp: Config.APP_VERSION,
      fecha: new Date().toISOString(),
      datos: structuredClone({
        companies: Store.companies,
        schema: Store.schema,
        blocklist: Store.blocklist,
        templates: Store.templates,
        userProfile: Store.userProfile
      })
    };
  },

  fileName(date = new Date()) {
    const p = n => String(n).padStart(2, '0');
    return `respaldo-prospect-finder-${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}.json`;
  },

  download() {
    const blob = new Blob([JSON.stringify(this.build(), null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = this.fileName();
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    this.lastDate = new Date().toISOString();
    try { localStorage.setItem(Config.STORAGE_KEYS.LAST_BACKUP, this.lastDate); } catch { /* sin espacio: queda en memoria */ }
  },

  /** Fecha del último respaldo descargado, o null. */
  lastBackup() {
    let raw = this.lastDate;
    try { raw = raw || localStorage.getItem(Config.STORAGE_KEYS.LAST_BACKUP); } catch { /* sin acceso */ }
    const d = raw ? new Date(raw) : null;
    return d && !isNaN(d) ? d : null;
  },

  isDue() {
    const last = this.lastBackup();
    return !last || (Date.now() - last.getTime()) / 86400000 > this.REMIND_DAYS;
  },

  /** Lee y valida el texto de un respaldo. Lanza un Error con mensaje para el usuario si no sirve. */
  parse(text) {
    let raw;
    try {
      raw = JSON.parse(String(text).replace(/^\uFEFF/, ''));
    } catch {
      throw new Error('El archivo está dañado o no es un respaldo.');
    }
    if (raw?.app !== this.APP_ID || !raw.datos || typeof raw.datos !== 'object') {
      throw new Error('Este archivo no es un respaldo de Prospect Finder.');
    }
    if (!(Number(raw.formato) <= this.FORMAT)) {
      throw new Error('El respaldo es de una versión más nueva de la app. Actualiza la app para restaurarlo.');
    }
    const d = this._clean(raw.datos);
    const isObj = x => x && typeof x === 'object' && !Array.isArray(x);
    if (!Array.isArray(d.companies)) throw new Error('El respaldo no contiene la lista de empresas.');

    const seen = new Set();
    const withId = (item, prefix) => {
      // Los id se usan en los botones de la interfaz: sólo se aceptan los que genera la app.
      const ok = /^[\w-]{1,80}$/.test(String(item.id || '')) && !seen.has(item.id);
      const id = ok ? item.id : Store._newId(prefix);
      seen.add(id);
      return { ...item, id };
    };
    const list = (x, prefix) => (Array.isArray(x) ? x : []).filter(isObj).map(i => withId(i, prefix));

    const companies = list(d.companies, 'c').filter(c => String(c.empresa || '').trim())
      .map(c => ({ ...c, actividades: list(c.actividades, 'a') }));
    const schema = (Array.isArray(d.schema) ? d.schema : []).filter(f => isObj(f) && /^[\w-]+$/.test(f.key || '') && f.label);
    const templates = list(d.templates, 'tpl').filter(t => Config.CHANNELS.some(c => c.key === t.canal));
    return {
      fecha: raw.fecha,
      versionApp: String(raw.versionApp || ''),
      omitidas: d.companies.length - companies.length,
      datos: {
        companies,
        schema: schema.some(f => f.key === 'empresa') ? schema : null,
        blocklist: list(d.blocklist, 'b'),
        templates: templates.length ? templates : null,
        userProfile: isObj(d.userProfile) ? d.userProfile : null
      }
    };
  },

  /** Quita enlaces ejecutables (javascript:, data:) de cualquier texto del archivo. */
  _clean(value) {
    if (typeof value === 'string') return /^\s*(javascript|data|vbscript):/i.test(value) ? '' : value;
    if (Array.isArray(value)) return value.map(v => this._clean(v));
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, this._clean(v)]));
    }
    return value;
  },

  /** Reemplaza los datos actuales. Devuelve los anteriores, para deshacer con apply(). */
  async apply(datos) {
    const previous = this.build().datos;
    await Store.replaceData(datos);
    return previous;
  }
};
