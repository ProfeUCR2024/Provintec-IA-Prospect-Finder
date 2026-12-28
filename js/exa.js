/* Provintec Prospect Finder — Motor Exa
 * Búsqueda por significado de empresas (category:company) y personas (category:people).
 *
 * Se usa el acceso MCP de Exa y no https://api.exa.ai/search porque ese acceso no permite leer
 * la respuesta desde una página abierta en el navegador (CORS). Las respuestas llegan como texto con
 * secciones; parseCompany() y parsePerson() las convierten en datos.
 * Depende de: Config, Filters, Store.
 */
'use strict';

const Exa = {
  URL: 'https://mcp.exa.ai/mcp?tools=web_search_exa',
  TIMEOUT_MS: 45000,
  RETRY_MS: 5000,

  hasKey() {
    return !!Store.aiSettings.exaApiKey?.trim();
  },

  /** Devuelve [{ title, url, text }]. Si Exa pide bajar el ritmo, espera y repite una vez. */
  async search(query, options = {}) {
    try {
      return await this._request(query, options);
    } catch (err) {
      if (!err.rateLimited) throw err;
      await new Promise(r => setTimeout(r, this.RETRY_MS));
      return this._request(query, options);
    }
  },

  /** Lanza un Error con mensaje para el usuario. */
  async _request(query, { objective, num = 20 }) {
    const key = Store.aiSettings.exaApiKey?.trim();
    if (!key) throw new Error('Falta la clave de Exa.');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.TIMEOUT_MS);
    let body;
    try {
      const res = await fetch(this.URL, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'x-api-key': key },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'web_search_exa', arguments: { query, objective: objective || query, numResults: num } }
        })
      });
      body = await res.text();
      if (!res.ok) throw this._error(`HTTP ${res.status} ${body}`);
    } catch (err) {
      if (err.exa) throw err;
      throw new Error(err.name === 'AbortError' ? 'Exa tardó demasiado en responder.' : 'No se pudo conectar con Exa. Revisa tu conexión a internet.');
    } finally {
      clearTimeout(timer);
    }
    const message = this._readMessage(body);
    const text = (message?.result?.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n\n');
    if (!message || message.error || message.result?.isError) throw this._error(message?.error?.message || text || 'respuesta vacía');
    return this._splitResults(text);
  },

  _error(detail) {
    const d = String(detail);
    let msg = `Exa respondió con un error: ${d.slice(0, 140)}`;
    if (/\b401\b|invalid api key/i.test(d)) msg = 'Exa rechazó la clave. Revísala en "Motores e IA".';
    else if (/\b402\b|credit|payment|billing/i.test(d)) msg = 'Se agotaron los créditos de Exa de este mes.';
    else if (/\b429\b|rate limit/i.test(d)) msg = 'Exa alcanzó su límite de consultas por minuto. Espera un momento y repite.';
    return Object.assign(new Error(msg), { exa: true, rateLimited: /\b429\b|rate limit/i.test(d) });
  },

  /** La respuesta puede venir como JSON o como evento SSE ("data: {...}"). */
  _readMessage(body) {
    const candidates = [body, ...body.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5))];
    for (const c of candidates) {
      try {
        const m = JSON.parse(c);
        if (m && (m.result || m.error)) return m;
      } catch { /* siguiente */ }
    }
    return null;
  },

  _splitResults(text) {
    return String(text)
      .split(/(?:^|\n)(?:---\s*\n\s*)?(?=Title: )/)
      .map(block => {
        const title = (block.match(/^Title: (.*)$/m) || [])[1]?.trim() || '';
        const url = (block.match(/^URL: (\S+)$/m) || [])[1] || '';
        const text = block.replace(/^[\s\S]*?\nHighlights:\s*\n/, '').replace(/\n---\s*$/, '');
        return { title, url, text };
      })
      .filter(r => r.title && /^https?:\/\//.test(r.url));
  },

  // ---------------- Empresas ----------------

  async searchCompanies(description, place, num = 20) {
    const results = await this.search(`category:company ${description} en ${place}`, {
      num,
      objective: `Empresas con operación física (planta, bodega, empacadora, taller o centro de distribución) ubicadas en ${place}. ` +
        'Incluir sede, oficinas, teléfono, correo y sitio web. Excluir agencias de empleo, hoteles, restaurantes, consultoras y directorios.'
    });
    return results.map(r => this.parseCompany(r)).filter(Boolean);
  },

  parseCompany({ title, url, text }) {
    const field = name => (text.match(new RegExp(`^- ${name}: (.+)$`, 'mi')) || [])[1]?.trim() || '';
    const linkedin = field('LinkedIn') || (/linkedin\.com\/company\//i.test(url) ? url : '');
    const isSocial = Filters.isNewsOrSocial(url) || /linkedin\.com/i.test(url);
    const homepage = field('Homepage');
    // "Headquarters: X (CR)" y "Offices: A (CR), B (US)" → lugares individuales
    const places = [...text.matchAll(/^- (?:Headquarters|Offices): (.+)$/gmi)]
      .sort((a, b) => /^- Offices/i.test(a[0]) - /^- Offices/i.test(b[0]))
      .flatMap(m => m[1].split(/(?<=\([A-Z]{2}\)),\s*/))
      .map(p => p.trim());
    const headline = (text.match(/Headquartered in ([^.\n]+)/i) || [])[1];
    if (headline) places.push(headline);
    return {
      title: title.trim(),
      url,
      website: !isSocial ? url : homepage ? `https://${homepage.replace(/^https?:\/\//i, '')}` : '',
      linkedin: linkedin ? `https://www.${linkedin.replace(/^https?:\/\/(www\.)?/i, '')}` : '',
      industry: field('Industry'),
      employees: Number((text.match(/employs ([\d,]+) (?:people|person)/i) || [])[1]?.replace(/,/g, '')) || 0,
      phone: field('Phone').split(/[,;]/)[0].trim(),
      email: (field('Emails').match(/[^\s,;]+@[^\s,;]+/) || [])[0]?.toLowerCase() || '',
      places: [...new Set(places)],
      snippet: text.slice(0, 600)
    };
  },

  // ---------------- Personas ----------------

  /** Una entrada por cada puesto ACTUAL de la persona, en el formato que usa ContactFinder. */
  async searchPeople(titles, companyName, num = 20) {
    const results = await this.search(`category:people ${titles} que trabaja actualmente en ${companyName}, Costa Rica`, {
      num,
      objective: `Perfiles de personas cuyo puesto actual es ${titles} en la empresa ${companyName} en Costa Rica. Excluir ex-empleados, estudiantes y reclutadores.`
    });
    return results.flatMap(r => this.parsePerson(r));
  },

  parsePerson({ title, url, text }) {
    if (!/linkedin\.com\/in\//i.test(url)) return [];
    const [head, experience = ''] = text.split(/^## Experience\s*$/m);
    const location = (head.match(/^(.+)\((?:[A-Z]{2})\)\s*$/m) || [])[0]?.trim() || '';
    const clean = s => s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim();
    const jobs = [];
    let group = '';
    for (const line of experience.split(/^## /m)[0].split('\n')) {
      const m = line.match(/^(#{3,4}) (.+)$/);
      if (!m) continue;
      const current = /\(Current\)\s*$/i.test(m[2]);
      const label = clean(m[2].replace(/\(Current\)\s*$/i, ''));
      if (m[1] === '####') {
        if (current) jobs.push({ cargo: label, empresa: group });
        continue;
      }
      // "### Cargo - [Empresa](url)" o "### [Empresa](url)" con los cargos debajo
      const linked = m[2].match(/^(.*?) - \[([^\]]+)\]\(/);
      const at = label.indexOf(' - ');
      group = linked || at === -1 ? (linked ? linked[2] : label) : label;
      if (current && linked) jobs.push({ cargo: linked[1].trim(), empresa: linked[2] });
      else if (current && at !== -1) jobs.push({ cargo: label.slice(0, at), empresa: label.slice(at + 3) });
    }
    const slug = url.split('?')[0].split('/in/')[1]?.replace(/\/.*$/, '') || '';
    return jobs.map(job => ({
      title: `${title} - ${job.cargo} - ${job.empresa}`,
      url: `https://www.linkedin.com/in/${slug}`,
      snippet: `Experiencia: ${job.empresa} · Ubicación: ${location} · ${job.cargo}`,
      person: { nombre: title, headline: `${job.cargo} - ${job.empresa}`, experiencia: job.empresa, ubicacion: location }
    }));
  }
};
