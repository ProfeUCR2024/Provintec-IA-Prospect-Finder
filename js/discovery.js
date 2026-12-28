/* Provintec Prospect Finder — Recorrido por zonas (Paso 1)
 * Busca empresas cantón por cantón en Google Maps (Serper) y Exa, con términos cortos.
 * Depende de: Config, Filters, Store, Exa, Services.SearchEngine.
 */
'use strict';

const Discovery = {
  /** Maps entrega unas 10–20 empresas por página; se sigue sólo mientras haya pocas nuevas. */
  MAX_PAGES: 3,
  ENOUGH_NEW: 8,

  /** Lista de { provincia, canton } a recorrer. */
  zones(scope, { province, canton }) {
    if (scope === 'territorio') return Config.TERRITORY.map(z => ({ ...z }));
    if (province === 'Todas') return [{ provincia: 'Todas', canton: 'Todos' }];
    if (canton !== 'Todos') return [{ provincia: province, canton }];
    return Config.PROVINCES_CANTONS[province].map(c => ({ provincia: province, canton: c }));
  },

  /** Términos cortos para Maps, cada uno con el subsector que se asigna a lo que encuentre. */
  mapsTerms(subsector, keyword) {
    const k = keyword.trim();
    if (k) return [{ q: k, subsector: subsector !== 'Todos' ? subsector : '' }];
    if (subsector === 'Todos') return Config.MAPS_TERMS_ALL;
    return (Config.MAPS_TERMS[subsector] || [subsector]).map(q => ({ q, subsector }));
  },

  exaDescription(subsector, keyword) {
    return keyword.trim() || Config.EXA_DESCRIPTIONS[subsector] || 'planta industrial, empacadora, bodega, centro de distribución o taller metalmecánico';
  },

  placeName({ provincia, canton }) {
    return [canton !== 'Todos' ? canton : '', provincia !== 'Todas' && provincia !== canton ? provincia : '', 'Costa Rica'].filter(Boolean).join(', ');
  },

  /** Consultas previstas, para avisar antes de gastar créditos. */
  estimate(zones, subsector, keyword) {
    const min = Store.aiSettings.serperApiKey?.trim() ? zones.length * this.mapsTerms(subsector, keyword).length : 0;
    return { serperMin: min, serperMax: min * this.MAX_PAGES, exa: Exa.hasKey() ? zones.length : 0 };
  },

  // ---------------- Ubicación ----------------

  /**
   * Provincia y cantón que nombra un texto. "explicit" indica si la provincia aparece en él;
   * lo que falte se completa con la zona buscada.
   */
  locate(text, zone = {}) {
    const fallbackProv = zone.provincia && zone.provincia !== 'Todas' ? zone.provincia : '';
    const fallbackCanton = zone.canton && zone.canton !== 'Todos' ? zone.canton : '';
    const w = ` ${Filters.words(text)} `;
    const count = name => (w.match(new RegExp(` ${Filters.words(name)}(?= )`, 'g')) || []).length;
    const provinces = Object.keys(Config.PROVINCES_CANTONS);
    let provincia = provinces.find(p => w.includes(` provincia de ${Filters.words(p)} `) || w.includes(` ${Filters.words(p)} province `));
    if (!provincia) {
      const named = provinces.filter(p => count(p));
      provincia = named.includes(fallbackProv) ? fallbackProv
        : named.sort((a, b) => w.lastIndexOf(` ${Filters.words(b)} `) - w.lastIndexOf(` ${Filters.words(a)} `))[0] || '';
    }
    const explicit = !!provincia;
    provincia ||= fallbackProv;

    let canton = '';
    if (provincia) {
      const cantons = Config.PROVINCES_CANTONS[provincia].filter(c => c !== provincia);
      const named = cantons.filter(c => count(c));
      const district = Object.entries(Config.DISTRICT_CANTON[provincia] || {}).find(([d]) => count(d))?.[1];
      canton = named.includes(fallbackCanton) ? fallbackCanton : named[0] || district || '';
      // "Alajuela, Provincia de Alajuela" → cantón central
      if (!canton && count(provincia) >= 2 && Config.PROVINCES_CANTONS[provincia].includes(provincia)) canton = provincia;
      if (!canton && provincia === fallbackProv) canton = fallbackCanton;
    }
    return { provincia, canton, explicit };
  },

  /** De los lugares de una empresa, el que queda en la zona buscada (o null si ninguno). */
  _placeInZone(places, zone) {
    const located = places.filter(p => Filters.costaRicaSignal(p) > 0).map(p => ({ p, ...this.locate(p, zone) })).filter(l => l.explicit || zone.provincia === 'Todas');
    if (zone.provincia === 'Todas') return located[0] || null;
    const inProvince = located.filter(l => l.provincia === zone.provincia);
    return inProvince.find(l => l.canton === zone.canton) || inProvince[0] || null;
  },

  subsectorFromIndustry(industry, fallback) {
    const hit = Config.INDUSTRY_SUBSECTOR.find(([re]) => re.test(industry));
    return hit ? hit[1] : fallback;
  },

  // ---------------- Recorrido ----------------

  /**
   * Recorre las zonas. save(record) devuelve 'added' | 'enriched' | 'exists' | undefined (descartada).
   * Si un motor falla (clave, créditos), se deja de usar y se sigue con el otro.
   */
  async sweep({ zones, subsector, keyword, save, reject, onProgress, isCancelled }) {
    const terms = this.mapsTerms(subsector, keyword);
    const description = this.exaDescription(subsector, keyword);
    const off = { serper: !Store.aiSettings.serperApiKey?.trim(), exa: !Exa.hasKey() };
    const engines = new Set();
    const warnings = [];
    let visited = 0;

    const maps = async zone => {
      for (const term of terms) {
        let fresh = 0;
        for (let page = 1; page <= this.MAX_PAGES && !off.serper && !isCancelled(); page++) {
          let places;
          try {
            places = await Services.SearchEngine.serperPlaces(`${term.q} en ${this.placeName(zone)}`, page);
          } catch (err) {
            off.serper = true;
            warnings.push(`Google Maps: ${err.message}`);
            return;
          }
          engines.add('Google Maps');
          for (const p of places) {
            if (this._savePlace(p, term, zone, save, reject) === 'added') fresh++;
          }
          if (places.length < 10 || fresh >= this.ENOUGH_NEW) break;
        }
      }
    };

    const exa = async zone => {
      if (off.exa) return;
      try {
        const companies = await Exa.searchCompanies(description, this.placeName(zone));
        engines.add('Exa');
        companies.forEach(c => this._saveExa(c, subsector, zone, save, reject));
      } catch (err) {
        off.exa = true;
        warnings.push(err.message);
      }
    };

    for (const zone of zones) {
      if (isCancelled() || (off.serper && off.exa)) break;
      onProgress?.({ done: visited, total: zones.length, zone });
      await Promise.all([maps(zone), exa(zone)]);
      visited++;
    }
    onProgress?.({ done: visited, total: zones.length, zone: null });
    return { engines, warnings, visited };
  },

  _savePlace(p, term, zone, save, reject) {
    if (!p.title) return undefined;
    if (Filters.isExcludedMapCategory(p.category)) return reject('categoría no objetivo');
    if (Filters.isJobPosting({ title: p.title, url: p.website, snippet: '' })) return reject('oferta laboral');
    const loc = this.locate(p.address, zone);
    if (zone.provincia !== 'Todas' && loc.provincia !== zone.provincia) return reject('fuera de la zona');
    return save({
      empresa: p.title,
      provincia: loc.provincia,
      canton: loc.canton,
      subsector: term.subsector || Config.SUBSECTORS[0],
      telefono: p.phone || '',
      correo: '',
      web: Filters.isNewsOrSocial(p.website) ? '' : (p.website || ''),
      direccion: p.address || '',
      notas: p.category ? `Categoría Google Maps: ${p.category}` : '',
      fuentes: p.mapsUrl ? [{ title: 'Google Maps', url: p.mapsUrl }] : []
    });
  },

  _saveExa(c, subsector, zone, save, reject) {
    if (Config.INDUSTRY_EXCLUDED.test(c.industry)) return reject('industria no objetivo');
    const loc = this._placeInZone(c.places, zone);
    if (!loc) return reject('fuera de la zona');
    const notes = [c.industry && `Industria: ${c.industry}`, c.employees && `${c.employees} empleados en LinkedIn`].filter(Boolean).join(' · ');
    return save({
      empresa: c.title,
      provincia: loc.provincia,
      canton: loc.canton,
      subsector: subsector !== 'Todos' ? subsector : this.subsectorFromIndustry(c.industry, 'Manufactura'),
      telefono: /^\+?506|^\d{4}/.test(c.phone.replace(/[\s()-]/g, '')) ? c.phone : '',
      correo: c.email,
      web: c.website,
      direccion: loc.p.replace(/\s*\(CR\)$/, ''),
      notas: notes,
      fuentes: [{ title: 'Exa', url: c.url }, c.linkedin && c.linkedin !== c.url ? { title: 'LinkedIn de la empresa', url: c.linkedin } : null].filter(Boolean)
    });
  }
};
