/* Provintec Prospect Finder — Store
 * Estado de la app. El guardado lo hace js/storage.js. Depende de: Config, DataStorage.
 */
'use strict';

/**
 * 2. CAPA: STORE
 */
const Store = {
  companies: [],
  schema: [],
  /** Las claves predeterminadas están en js/claves.js; se completan en init(). */
  aiSettings: {
    serperApiKey: '',
    exaApiKey: '',
    tavilyApiKey: '',
    apiKey: '',
    model: 'gemini-3.5-flash-lite',
    useSearch: true,
    availableModels: []
  },
  filters: {
    province: 'Todas',
    canton: 'Todos',
    subsector: 'Todos',
    state: 'Todos',
    search: ''
  },
  sort: {
    key: 'empresa',
    dir: 'asc'
  },
  pagination: {
    page: 1,
    pageSize: 10
  },
  activeCompanyId: null,
  /** Lista de descartados: empresas y perfiles que no deben volver a aparecer en búsquedas. */
  blocklist: [],
  /** Plantillas de mensajes (editables). */
  templates: [],
  /** Datos del asesor para firmar los mensajes. */
  userProfile: { nombre: '', cargo: 'Asesor Técnico Comercial', whatsapp: '', correo: '', linkedin: '' },
  /** Selección múltiple de la tabla (estado de UI, no se persiste). */
  selectedIds: new Set(),
  /** Motivo por el que falló el último guardado: null, 'quota', 'conflicto' u 'otro'. */
  saveError: null,
  /** La interfaz se suscribe aquí para mostrar el estado del guardado. */
  onSaveStatus: null,
  /** Datos de versiones anteriores que no se pudieron leer al abrir. */
  loadIssues: [],
  /** Hasta que no se cargan los datos no se guarda nada, para no reemplazarlos. */
  ready: false,
  _driver: null,
  _dirty: false,
  _flushing: null,
  /** Lo último guardado, como texto, para escribir sólo lo que cambió. */
  _saved: { companies: new Map(), order: '', settings: {} },

  /** Carga los datos. Lanza un error si la base existe pero no se puede abrir. */
  async init() {
    const { driver, data, issues } = await DataStorage.open();
    this._driver = driver;
    this.loadIssues = issues;

    this.schema = Array.isArray(data.schema) ? data.schema : structuredClone(Config.DEFAULT_SCHEMA);
    const seen = new Set();
    this.companies = (data.companies || structuredClone(Config.SEED_COMPANIES)).map(c => {
      const company = this._normalizeCompany(c);
      // Cada empresa es una fila: el id tiene que existir y ser único.
      if (!company.id || seen.has(company.id)) company.id = this._newId('c');
      seen.add(company.id);
      return company;
    });
    const savedAI = data.aiSettings || {};
    this.aiSettings = {
      ...this.aiSettings,
      ...savedAI
    };
    // Lo guardado en "Motores e IA" tiene prioridad; lo vacío se completa con js/claves.js.
    const defaults = typeof Claves === 'undefined' ? {} : Claves;
    Object.entries({ serperApiKey: 'serper', exaApiKey: 'exa', tavilyApiKey: 'tavily', apiKey: 'gemini' }).forEach(([field, name]) => {
      this.aiSettings[field] = String(this.aiSettings[field] || defaults[name] || '').trim();
    });
    this.blocklist = Array.isArray(data.blocklist) ? data.blocklist : [];
    this.templates = Array.isArray(data.templates) && data.templates.length
      ? data.templates
      : structuredClone(Config.DEFAULT_TEMPLATES);
    const savedProfile = { ...(data.userProfile || {}) };
    // v0.4.0 guardaba "telefono": pasa a "whatsapp".
    if (savedProfile.telefono && !savedProfile.whatsapp) savedProfile.whatsapp = savedProfile.telefono;
    delete savedProfile.telefono;
    this.userProfile = { ...this.userProfile, ...savedProfile };

    // Lo que ya está en la base no se vuelve a escribir al abrir.
    if (driver.revision) this._saved = this._snapshot(data);
    this.ready = true;
    await this.saveAll();
  },
  _normalizeCompany(c) {
    return {
      ...c,
      estado: c.estado || 'Nuevo',
      direccion: c.direccion || '',
      fuentes: Array.isArray(c.fuentes) ? c.fuentes : [],
      actividades: Array.isArray(c.actividades) ? c.actividades : [],
      encargados: Object.fromEntries(Config.ROLE_DEFINITIONS.map(role => {
        const e = c.encargados?.[role.key] || {};
        return [role.key, {
          ...Object.fromEntries(ContactFinder.ROLE_FIELDS.map(f => [f, String(e[f] || '')])),
          candidatos: Array.isArray(e.candidatos) ? e.candidatos.slice(0, 3) : []
        }];
      }))
    };
  },

  _snapshot(data) {
    return {
      companies: new Map((data.companies || []).map(c => [c.id, JSON.stringify(c)])),
      order: JSON.stringify((data.companies || []).map(c => c.id)),
      settings: Object.fromEntries(DataStorage.SETTINGS.map(k => [k, JSON.stringify(data[k])]))
    };
  },

  /** Diferencias entre lo que hay en memoria y lo último guardado; null si no hay. */
  _changes(snapshot) {
    const saved = this._saved;
    const puts = [];
    snapshot.companies.forEach((text, id) => {
      if (saved.companies.get(id) !== text) puts.push(JSON.parse(text));
    });
    const deletes = [...saved.companies.keys()].filter(id => !snapshot.companies.has(id));
    const order = saved.order !== snapshot.order ? JSON.parse(snapshot.order) : null;
    const settings = {};
    DataStorage.SETTINGS.forEach(k => {
      if (saved.settings[k] !== snapshot.settings[k]) settings[k] = JSON.parse(snapshot.settings[k]);
    });
    return puts.length || deletes.length || order || Object.keys(settings).length
      ? { puts, deletes, order, settings }
      : null;
  },

  /**
   * Guarda lo que haya cambiado. No hace falta esperarla: si se llama varias veces seguidas,
   * los guardados se hacen en orden. Resuelve a true si todo quedó guardado; si no, deja el
   * motivo en saveError y avisa a la interfaz por onSaveStatus.
   */
  saveAll() {
    if (!this.ready) return Promise.resolve(false);
    this._dirty = true;
    this._flushing ||= this._flush().finally(() => { this._flushing = null; });
    return this._flushing;
  },

  async _flush() {
    while (this._dirty) {
      this._dirty = false;
      const snapshot = this._snapshot(this);
      const changes = this._changes(snapshot);
      if (changes) {
        this.onSaveStatus?.(true);
        try {
          await this._driver.save(changes);
          this._saved = snapshot;
        } catch (err) {
          console.error('Error guardando:', err);
          this.saveError = err.code || 'otro';
          this.onSaveStatus?.(false);
          return false;
        }
      }
      this.saveError = null;
    }
    this.onSaveStatus?.(false);
    return true;
  },

  /** ¿Hay cambios que todavía no llegaron a la base? */
  hasPendingChanges() {
    return this._dirty || !!this._flushing || !!this.saveError;
  },

  /** Reemplaza los datos del asesor (restaurar respaldo). Lo que venga en null se conserva. */
  replaceData({ companies, schema, blocklist, templates, userProfile }) {
    if (companies) this.companies = companies.map(c => this._normalizeCompany(c));
    if (schema) this.schema = schema;
    if (blocklist) this.blocklist = blocklist;
    if (templates) this.templates = templates;
    if (userProfile) this.userProfile = { ...this.userProfile, ...userProfile };
    this.selectedIds.clear();
    this.activeCompanyId = null;
    return this.saveAll();
  },

  countFilledRoles(company) {
    let count = 0;
    Config.ROLE_DEFINITIONS.forEach(r => {
      const e = company.encargados?.[r.key];
      if (e && (e.nombre?.trim() || e.telefono?.trim() || e.correo?.trim() || e.linkedin?.trim())) {
        count++;
      }
    });
    return count;
  },

  addCompany(record) {
    const cleanName = (record.empresa || '').trim().toLowerCase();
    if (!cleanName) return false;
    const exists = this.companies.some(c => (c.empresa || '').trim().toLowerCase() === cleanName);
    if (exists) return false;

    const newComp = this._normalizeCompany({
      id: `c-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      ...record
    });
    this.companies.unshift(newComp);
    this.saveAll();
    return newComp;
  },

  /**
   * Guarda una empresa encontrada por un motor. Si ya existe (mismo nombre, o mismo sitio web en el
   * mismo cantón) no la duplica: sólo completa los datos que estaban vacíos.
   * Devuelve 'added', 'enriched' o 'exists'.
   */
  saveFound(record) {
    const existing = this._findSame(record);
    if (!existing) return this.addCompany(record) ? 'added' : 'exists';
    const patch = {};
    ['telefono', 'correo', 'web', 'direccion', 'canton'].forEach(k => {
      if (!String(existing[k] || '').trim() && record[k]) patch[k] = record[k];
    });
    if (!Object.keys(patch).length) return 'exists';
    const urls = new Set(existing.fuentes.map(f => f.url));
    patch.fuentes = [...existing.fuentes, ...(record.fuentes || []).filter(f => !urls.has(f.url))].slice(0, 15);
    this.updateCompany(existing.id, patch);
    return 'enriched';
  },

  _identity(empresa, web) {
    const key = `${empresa}|${web || ''}`;
    let id = this._identityCache.get(key);
    if (!id) {
      const host = Filters.hostOf(web);
      id = { core: Filters.companyProfile(empresa).core, host: host && !Filters.isNewsOrSocial(web) ? host : '' };
      this._identityCache.set(key, id);
    }
    return id;
  },
  _identityCache: new Map(),

  _findSame(record) {
    const exact = String(record.empresa || '').trim().toLowerCase();
    const a = this._identity(record.empresa, record.web);
    return this.companies.find(c => {
      if (String(c.empresa || '').trim().toLowerCase() === exact) return true;
      const b = this._identity(c.empresa, c.web);
      const sameCanton = !c.canton || !record.canton || c.canton === record.canton;
      return sameCanton && ((a.core && a.core === b.core) || (a.host && a.host === b.host && c.canton === record.canton));
    }) || null;
  },

  updateCompany(id, patch) {
    const idx = this.companies.findIndex(c => c.id === id);
    if (idx === -1) return false;
    this.companies[idx] = this._normalizeCompany({ ...this.companies[idx], ...patch });
    this.saveAll();
    return true;
  },

  deleteCompany(id) {
    return this.removeCompanies([id]);
  },

  // ---------------- Eliminación, descartes y deshacer ----------------

  _newId(prefix) {
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  },

  /** Entrada de lista de descartados para una empresa (nombre exacto, dominio propio y URLs de origen). */
  _blockEntryForCompany(company, motivo) {
    const web = String(company.web || '');
    const host = Filters.hostOf(web);
    // Nunca se bloquea un dominio compartido (redes, portales, Google Maps).
    const ownHost = host && !Filters.isNewsOrSocial(web) && !Filters.isJobSite(web) &&
      !/(^|\.)(google\.[a-z.]+|goo\.gl|wa\.me|linktr\.ee|sites\.google\.com)$/.test(host) ? host : '';
    const urls = (company.fuentes || [])
      .map(f => f.url)
      .filter(u => u && !/google\.[a-z.]+\/(maps|\?cid)|maps\.google/i.test(u));
    return {
      id: this._newId('b'),
      tipo: 'empresa',
      empresa: company.empresa,
      nombre: Filters.words(company.empresa),
      dominio: ownHost,
      urls: [...new Set(urls)].slice(0, 10),
      motivo,
      fecha: new Date().toLocaleString('es-CR')
    };
  },

  /**
   * Elimina empresas. Si `bloquear`, quedan en la lista de descartados para no volver a aparecer.
   * Devuelve un "recibo" que permite deshacer con restoreRemoval().
   */
  removeCompanies(ids, { motivo = '', bloquear = false } = {}) {
    const idSet = new Set(ids);
    const removed = [];
    this.companies.forEach((c, index) => {
      if (idSet.has(c.id)) removed.push({ company: c, index });
    });
    if (!removed.length) return null;
    const blockEntries = bloquear ? removed.map(r => this._blockEntryForCompany(r.company, motivo)) : [];
    this.companies = this.companies.filter(c => !idSet.has(c.id));
    this.blocklist.push(...blockEntries);
    ids.forEach(id => this.selectedIds.delete(id));
    if (idSet.has(this.activeCompanyId)) this.activeCompanyId = null;
    this.saveAll();
    return { removed, blockIds: blockEntries.map(b => b.id) };
  },

  /** Deshace removeCompanies(): reinserta en su posición original y quita los descartes creados. */
  restoreRemoval(receipt) {
    if (!receipt) return;
    [...receipt.removed]
      .sort((a, b) => a.index - b.index)
      .forEach(({ company, index }) => {
        if (!this.companies.some(c => c.id === company.id)) {
          this.companies.splice(Math.min(index, this.companies.length), 0, company);
        }
      });
    const blockIds = new Set(receipt.blockIds || []);
    this.blocklist = this.blocklist.filter(b => !blockIds.has(b.id));
    this.saveAll();
  },

  /** ¿Una empresa (o resultado web) fue descartada antes? */
  isCompanyBlocked({ empresa = '', web = '', url = '' } = {}) {
    const name = Filters.words(empresa);
    const host = Filters.hostOf(web);
    return this.blocklist.some(b => b.tipo === 'empresa' && (
      (name && b.nombre === name) ||
      (host && b.dominio && host === b.dominio) ||
      (url && (b.urls || []).includes(url)) ||
      (web && (b.urls || []).includes(web))
    ));
  },

  /** Descarta un perfil de LinkedIn como contacto de una empresa (no se vuelve a sugerir para ella). */
  blockProfile(company, { linkedin = '', nombre = '', roleKey = '', motivo = 'Contacto equivocado' }) {
    const url = String(linkedin || '').split('?')[0];
    if (!url) return null;
    const entry = {
      id: this._newId('b'),
      tipo: 'perfil',
      empresa: company.empresa,
      empresaNombre: Filters.words(company.empresa),
      linkedin: url,
      nombre,
      rol: roleKey,
      motivo,
      fecha: new Date().toLocaleString('es-CR')
    };
    this.blocklist.push(entry);
    this.saveAll();
    return entry;
  },

  /** Perfiles descartados para una empresa. */
  blockedProfilesFor(companyName) {
    const name = Filters.words(companyName);
    return new Set(this.blocklist
      .filter(b => b.tipo === 'perfil' && b.empresaNombre === name)
      .map(b => Filters.linkedinKey(b.linkedin)));
  },

  unblock(blockId) {
    this.blocklist = this.blocklist.filter(b => b.id !== blockId);
    this.saveAll();
  },

  // ---------------- Plantillas ----------------

  saveTemplate(tpl) {
    const clean = {
      id: tpl.id || this._newId('tpl'),
      nombre: String(tpl.nombre || '').trim() || 'Plantilla sin nombre',
      canal: tpl.canal,
      roles: Array.isArray(tpl.roles) ? tpl.roles : [],
      asunto: String(tpl.asunto || ''),
      cuerpo: String(tpl.cuerpo || '')
    };
    const idx = this.templates.findIndex(t => t.id === clean.id);
    if (idx === -1) this.templates.push(clean); else this.templates[idx] = clean;
    this.saveAll();
    return clean;
  },

  deleteTemplate(id) {
    this.templates = this.templates.filter(t => t.id !== id);
    this.saveAll();
  },

  restoreDefaultTemplates() {
    this.templates = structuredClone(Config.DEFAULT_TEMPLATES);
    this.saveAll();
  },

  /** Campos de Info asesor que faltan para poder armar mensajes. */
  missingProfileFields() {
    const p = this.userProfile;
    return [
      !p.nombre?.trim() && 'nombre completo',
      !p.cargo?.trim() && 'cargo',
      !p.whatsapp?.trim() && 'WhatsApp'
    ].filter(Boolean);
  },

  saveUserProfile(profile) {
    this.userProfile = { ...this.userProfile, ...profile };
    this.saveAll();
  },

  // ---------------- Actividades (registro de mensajes) ----------------

  addActivity(companyId, activity) {
    const company = this.getById(companyId);
    if (!company) return null;
    const entry = { id: this._newId('a'), fecha: new Date().toISOString(), ...activity };
    const prevEstado = company.estado || 'Nuevo';
    const patch = { actividades: [...company.actividades, entry] };
    // El primer mensaje mueve el prospecto de "Nuevo" a "Contactado".
    if (prevEstado === 'Nuevo') patch.estado = 'Contactado';
    this.updateCompany(companyId, patch);
    return { entry, prevEstado };
  },

  removeActivity(companyId, activityId) {
    const company = this.getById(companyId);
    if (!company) return null;
    const idx = company.actividades.findIndex(a => a.id === activityId);
    if (idx === -1) return null;
    const removed = company.actividades[idx];
    this.updateCompany(companyId, { actividades: company.actividades.filter(a => a.id !== activityId) });
    return { removed, idx };
  },

  restoreActivity(companyId, receipt, prevEstado) {
    const company = this.getById(companyId);
    if (!company || !receipt) return;
    const list = [...company.actividades];
    list.splice(Math.min(receipt.idx, list.length), 0, receipt.removed);
    this.updateCompany(companyId, { actividades: list, ...(prevEstado ? { estado: prevEstado } : {}) });
  },

  clearBlocklist() {
    this.blocklist = [];
    this.saveAll();
  },

  restoreSeeds() {
    this.companies = structuredClone(Config.SEED_COMPANIES).map(c => this._normalizeCompany(c));
    this.saveAll();
  },

  getById(id) {
    return this.companies.find(c => c.id === id) || null;
  },

  getFiltered() {
    const { province, canton, subsector, state, search } = this.filters;
    const q = search.trim().toLowerCase();

    return this.companies.filter(c => {
      if (province !== 'Todas' && c.provincia !== province) return false;
      if (canton !== 'Todos' && c.canton !== canton) return false;
      if (subsector !== 'Todos' && c.subsector !== subsector) return false;
      if (state !== 'Todos' && (c.estado || 'Nuevo') !== state) return false;
      if (q) {
        const baseText = Object.entries(c)
          .filter(([k]) => k !== 'encargados' && k !== 'fuentes')
          .map(([, v]) => String(v ?? ''))
          .join(' ');
        const contactsText = Config.ROLE_DEFINITIONS
          .map(r => Object.values(c.encargados?.[r.key] || {}).join(' '))
          .join(' ');
        if (!(baseText + ' ' + contactsText).toLowerCase().includes(q)) return false;
      }
      return true;
    });
  },

  getSortedFiltered() {
    const list = this.getFiltered();
    const { key, dir } = this.sort;
    const factor = dir === 'asc' ? 1 : -1;

    return [...list].sort((a, b) => {
      if (key === '_rolesCount') {
        return (this.countFilledRoles(a) - this.countFilledRoles(b)) * factor;
      }
      const av = String(a[key] ?? '').toLowerCase();
      const bv = String(b[key] ?? '').toLowerCase();
      return av.localeCompare(bv, 'es') * factor;
    });
  },

  getPaginated() {
    const sorted = this.getSortedFiltered();
    const total = sorted.length;
    const totalPages = Math.max(1, Math.ceil(total / this.pagination.pageSize));
    if (this.pagination.page > totalPages) this.pagination.page = totalPages;
    const start = (this.pagination.page - 1) * this.pagination.pageSize;
    return {
      items: sorted.slice(start, start + this.pagination.pageSize),
      total,
      totalPages,
      page: this.pagination.page
    };
  }
};
