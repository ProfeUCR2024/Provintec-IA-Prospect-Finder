/* Provintec Prospect Finder — Almacenamiento
 * Único lugar que sabe DÓNDE se guardan los datos. Store sólo pide leer y guardar cambios.
 * Hoy: IndexedDB (base de datos del navegador). En la versión de escritorio se agrega un
 * controlador SQLite con las mismas funciones load() y save(), sin tocar el resto de la app.
 * Depende de: Config.
 *
 * Datos:   { companies, schema, aiSettings, blocklist, templates, userProfile }
 * Cambios: { puts: [empresa], deletes: [id], order: [id]|null, settings: { clave: valor } }
 */
'use strict';

/** Error de guardado con motivo: 'quota' (sin espacio), 'conflicto' (otra pestaña) u 'otro'. */
class StorageError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const DataStorage = {
  DB_NAME: 'provintec_prospect_finder',
  DB_VERSION: 1,
  SETTINGS: ['schema', 'aiSettings', 'blocklist', 'templates', 'userProfile'],

  /**
   * Abre el almacenamiento y devuelve { driver, data, issues }.
   * La primera vez copia a IndexedDB lo que había en localStorage (versiones hasta 0.5.1).
   * Si IndexedDB no existe o está bloqueado y nunca se usó, sigue con localStorage.
   */
  async open() {
    let driver;
    try {
      driver = await IndexedDBDriver.open(this.DB_NAME, this.DB_VERSION);
    } catch (err) {
      // Si los datos ya viven en IndexedDB, mostrar la copia vieja de localStorage confundiría.
      if (this._usesIndexedDB()) throw err;
      console.warn('IndexedDB no disponible; se usa localStorage:', err);
      const { data, issues } = LocalStorageDriver.load();
      return { driver: LocalStorageDriver, data, issues };
    }

    const data = await driver.load();
    if (data) {
      this._markIndexedDB();
      return { driver, data, issues: [] };
    }

    // Base vacía: primera apertura con esta versión. localStorage queda intacto como copia.
    const legacy = LocalStorageDriver.load();
    return { driver, data: legacy.data, issues: legacy.issues };
  },

  _usesIndexedDB() {
    try { return localStorage.getItem(Config.STORAGE_KEYS.DRIVER) === 'indexeddb'; } catch { return false; }
  },

  _markIndexedDB() {
    try { localStorage.setItem(Config.STORAGE_KEYS.DRIVER, 'indexeddb'); } catch { /* sin espacio: no es crítico */ }
  }
};

/** IndexedDB: una fila por empresa; el resto en "ajustes". Cada guardado es una sola transacción. */
const IndexedDBDriver = {
  name: 'indexeddb',

  open(name, version) {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(name, version);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('empresas')) db.createObjectStore('empresas', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('ajustes')) db.createObjectStore('ajustes');
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => db.close(); // otra pestaña abre una versión más nueva
        resolve(Object.assign(Object.create(this), { db, revision: 0 }));
      };
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('La base de datos está abierta en otra pestaña con una versión anterior.'));
    });
  },

  /** Devuelve los datos, o null si la base todavía está vacía. */
  load() {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(['empresas', 'ajustes']);
      const rows = tx.objectStore('empresas').getAll();
      const settings = tx.objectStore('ajustes');
      const order = settings.get('orden');
      const revision = settings.get('revision');
      const values = Object.fromEntries(DataStorage.SETTINGS.map(k => [k, settings.get(k)]));
      tx.oncomplete = () => {
        this.revision = revision.result || 0;
        if (!this.revision) return resolve(null);
        const position = new Map((order.result || []).map((id, i) => [id, i]));
        const companies = rows.result.sort((a, b) => (position.get(a.id) ?? -1) - (position.get(b.id) ?? -1));
        resolve({ companies, ...Object.fromEntries(DataStorage.SETTINGS.map(k => [k, values[k].result])) });
      };
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  },

  /** Guarda sólo los cambios. Si otra pestaña guardó antes, no escribe nada y avisa. */
  save({ puts, deletes, order, settings }) {
    return new Promise((resolve, reject) => {
      let tx;
      let conflict = false;
      const fail = err => {
        if (conflict) return reject(new StorageError('conflicto', 'Otra pestaña guardó cambios más recientes.'));
        const code = /quota/i.test(`${err?.name} ${err?.message}`) ? 'quota' : 'otro';
        reject(new StorageError(code, err?.message || 'No se pudo guardar.'));
      };
      try {
        tx = this.db.transaction(['empresas', 'ajustes'], 'readwrite');
      } catch (err) {
        return fail(err);
      }
      const companies = tx.objectStore('empresas');
      const kv = tx.objectStore('ajustes');
      const next = this.revision + 1;
      const current = kv.get('revision');
      current.onsuccess = () => {
        if ((current.result || 0) !== this.revision) {
          conflict = true;
          tx.abort();
          return;
        }
        try {
          puts.forEach(c => companies.put(c));
          deletes.forEach(id => companies.delete(id));
          if (order) kv.put(order, 'orden');
          Object.entries(settings).forEach(([k, v]) => kv.put(v, k));
          kv.put(next, 'revision');
        } catch (err) {
          tx.abort();
          fail(err);
        }
      };
      tx.oncomplete = () => {
        this.revision = next;
        DataStorage._markIndexedDB();
        resolve();
      };
      tx.onabort = () => fail(tx.error);
    });
  }
};

/** localStorage: formato de las versiones hasta 0.5.1. Se usa para migrar y como alternativa. */
const LocalStorageDriver = {
  name: 'localstorage',
  _key: { companies: 'COMPANIES', schema: 'SCHEMA', aiSettings: 'AI_SETTINGS', blocklist: 'BLOCKLIST', templates: 'TEMPLATES', userProfile: 'USER_PROFILE' },
  _companies: new Map(),
  _order: [],

  load() {
    const data = {};
    const issues = [];
    for (const [field, name] of Object.entries(this._key)) {
      const key = Config.STORAGE_KEYS[name];
      let raw = null;
      try {
        raw = localStorage.getItem(key);
        data[field] = raw ? JSON.parse(raw) : null;
      } catch {
        data[field] = null;
        issues.push(key);
        // Copia del dato dañado, por si este controlador llega a reescribir la clave.
        try { if (raw) localStorage.setItem(`${key}_danado`, raw); } catch { /* sin espacio */ }
      }
    }
    if (!Array.isArray(data.companies)) data.companies = null;
    this._companies = new Map((data.companies || []).map(c => [c.id, c]));
    this._order = [...this._companies.keys()];
    return { data, issues };
  },

  async save({ puts, deletes, order, settings }) {
    puts.forEach(c => this._companies.set(c.id, c));
    deletes.forEach(id => this._companies.delete(id));
    if (order) this._order = order;
    const companies = this._order.map(id => this._companies.get(id)).filter(Boolean);
    try {
      localStorage.setItem(Config.STORAGE_KEYS.COMPANIES, JSON.stringify(companies));
      Object.entries(settings).forEach(([k, v]) => localStorage.setItem(Config.STORAGE_KEYS[this._key[k]], JSON.stringify(v)));
    } catch (err) {
      throw new StorageError(/quota/i.test(err?.name || '') ? 'quota' : 'otro', err?.message);
    }
  }
};
