/**
 * api.js — Capa única de comunicación con servicios externos.
 *
 * Proveedores de posiciones ADS-B (normalizados a un formato común):
 *   - adsb.lol        (gratuito, sin clave)          → vía servidor local (no admite CORS)
 *   - adsb.fi         (gratuito, sin clave, 1 req/s)  → vía servidor local
 *   - OpenSky Network (gratuito, cuota diaria)        → vía servidor local
 *   - Airplanes.live  (requiere clave)                → directo (admite CORS)
 *   - ADS-B Exchange  (requiere clave RapidAPI)       → vía servidor local
 * Información complementaria:
 *   - adsbdb.com      rutas (origen/destino) y datos de la aeronave → directo (CORS)
 *   - OurAirports     base local de aeropuertos y frecuencias (js/data/airports.js)
 *   - LiveATC         enlaces a las transmisiones de audio
 * Preparados para uso con clave: FlightAware AeroAPI, AviationStack, OpenAIP.
 *
 * El navegador no permite que una página abierta como archivo (file://) consulte
 * APIs sin CORS. Por eso INICIAR.bat arranca servidor.py, que sirve la app y
 * reenvía las consultas (/proxy/<servicio>/...). Sin servidor, la app usa simulación.
 */
(function () {
  'use strict';
  const { U, bus } = ATM;

  /* ------------------------------------------------------------------ */
  /* Base de datos de aeropuertos (OurAirports, local)                   */
  /* ------------------------------------------------------------------ */
  const strip = s => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

  class AirportDB {
    constructor(rows, freqs) {
      this.list = (rows || []).map(r => ({
        icao: r[0], iata: r[1], name: r[2], city: r[3], country: r[4],
        lat: r[5], lon: r[6], large: r[7] === 1, elev: r[8],
        _s: strip(`${r[0]} ${r[1]} ${r[2]} ${r[3]}`)
      }));
      this.byIcao = new Map(this.list.map(a => [a.icao, a]));
      this.byIata = new Map(this.list.filter(a => a.iata).map(a => [a.iata, a]));
      this.freqs = freqs || {};
    }
    get(code) {
      if (!code) return null;
      code = code.toUpperCase();
      return this.byIcao.get(code) || this.byIata.get(code) || null;
    }
    /** Aeropuertos dentro de un radio (km), ordenados por distancia. */
    within(lat, lon, km) {
      const out = [];
      for (const a of this.list) {
        if (Math.abs(a.lat - lat) > km / 100) continue; // pre-filtro rápido
        const d = U.distance(lat, lon, a.lat, a.lon);
        if (d <= km) out.push(Object.assign({ dist: d, brg: U.bearing(lat, lon, a.lat, a.lon) }, a));
      }
      return out.sort((x, y) => x.dist - y.dist);
    }
    nearest(lat, lon, largeOnly = false) {
      let best = null, bd = Infinity;
      for (const a of this.list) {
        if (largeOnly && !a.large) continue;
        const d = U.distance(lat, lon, a.lat, a.lon);
        if (d < bd) { bd = d; best = a; }
      }
      return best ? Object.assign({ dist: bd }, best) : null;
    }
    /** Búsqueda de texto (ICAO, IATA, nombre o ciudad), insensible a acentos. */
    search(q, limit = 30) {
      const s = strip(q).trim();
      if (s.length < 2) return [];
      const up = q.trim().toUpperCase();
      const res = [];
      for (const a of this.list) {
        let score = 0;
        if (a.icao === up || a.iata === up) score = 100;
        else if (strip(a.city).startsWith(s)) score = 60;
        else if (a._s.includes(s)) score = 30;
        if (score) res.push({ a, score: score + (a.large ? 10 : 0) });
      }
      return res.sort((x, y) => y.score - x.score).slice(0, limit).map(r => r.a);
    }
    frequencies(icao) { return this.freqs[icao] || []; }
  }

  /* ------------------------------------------------------------------ */
  /* Normalizadores de proveedores                                       */
  /* ------------------------------------------------------------------ */
  function srcKind(type) {
    if (!type) return 'adsb';
    if (type.startsWith('mlat')) return 'mlat';
    if (type.startsWith('tisb')) return 'tisb';
    if (type.startsWith('adsr')) return 'adsr';
    if (type.startsWith('mode_s')) return 'modes';
    return 'adsb';
  }

  /** Formato readsb/tar1090 (adsb.lol, adsb.fi, airplanes.live). */
  function normReadsb(a) {
    if (!a || typeof a !== 'object') return null;
    const N = U.num, S = U.str;
    const lat = N(a.lat), lon = N(a.lon);
    if (lat == null || lon == null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    const hex = S(a.hex, 8).replace('~', '').toLowerCase();
    if (!U.isHex(hex)) return null; // los datos externos no se usan si el identificador no es válido
    const ground = a.alt_baro === 'ground';
    const altGeom = N(a.alt_geom);
    const alt = ground ? 0 : (N(a.alt_baro) != null ? N(a.alt_baro) : altGeom);
    const pick = (...v) => { for (const x of v) { const n = N(x); if (n != null) return n; } return null; };
    return {
      hex,
      flight: S(a.flight, 10).trim(),
      reg: S(a.r, 12),
      type: S(a.t, 6),
      desc: S(a.desc, 60),
      ownOp: S(a.ownOp, 60),
      year: S(a.year, 4),
      lat, lon,
      alt, altGeom,
      onGround: ground,
      gs: N(a.gs),
      track: pick(a.track, a.true_heading, a.nav_heading),
      vr: pick(a.baro_rate, a.geom_rate) || 0,
      squawk: /^[0-7]{4}$/.test(a.squawk) ? a.squawk : '',
      emergency: a.emergency && a.emergency !== 'none' ? S(a.emergency, 16) : '',
      category: /^[A-D][0-7]$/.test(a.category) ? a.category : '',
      selAlt: N(a.nav_altitude_mcp),
      srcType: srcKind(a.type),
      seen: pick(a.seen_pos, a.seen) || 0,
      rssi: N(a.rssi)
    };
  }

  /** Formato de vector de estado de OpenSky. */
  function normOpenSky(s) {
    if (!Array.isArray(s)) return null;
    const N = U.num;
    if (N(s[5]) == null || N(s[6]) == null || !U.isHex(String(s[0] || '').toLowerCase())) return null;
    s = s.slice();
    s[0] = String(s[0]).toLowerCase(); s[1] = U.str(s[1], 10); s[2] = U.str(s[2], 60);
    for (const i of [3, 5, 6, 7, 9, 10, 11, 13, 16, 17]) s[i] = N(s[i]);
    s[14] = /^[0-7]{4}$/.test(s[14]) ? s[14] : null;
    const cats = ['', '', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'B1', 'B2', 'B3', 'B4', '', 'B6', 'B7', 'C1', 'C2', 'C3'];
    const nowS = Date.now() / 1000;
    return {
      hex: s[0], flight: (s[1] || '').trim(), reg: '', type: '', desc: '', ownOp: '', year: '',
      lat: s[6], lon: s[5],
      alt: s[7] != null ? s[7] / U.FT_TO_M : (s[13] != null ? s[13] / U.FT_TO_M : null),
      altGeom: s[13] != null ? s[13] / U.FT_TO_M : null,
      onGround: !!s[8],
      gs: s[9] != null ? s[9] * 1.943844 : null,
      track: s[10], vr: s[11] != null ? s[11] * 196.85 : 0,
      squawk: s[14] || '', emergency: s[14] === '7700' ? 'general' : '',
      category: cats[s[17]] || '', selAlt: null,
      srcType: ['adsb', 'asterix', 'mlat', 'flarm'][s[16]] || 'adsb',
      seen: s[3] ? Math.max(0, nowS - s[3]) : 0, rssi: null, originCountry: s[2]
    };
  }

  const NM = km => Math.min(250, Math.max(1, Math.round(km / U.NM_TO_KM)));

  /** Catálogo de proveedores de posiciones. */
  const PROVIDERS = {
    adsblol: {
      label: 'adsb.lol', proxy: 'adsblol', minInterval: 2,
      path: (lat, lon, km) => `/v2/point/${lat.toFixed(4)}/${lon.toFixed(4)}/${NM(km)}`,
      parse: j => (j.ac || []).map(normReadsb)
    },
    adsbfi: {
      label: 'adsb.fi', proxy: 'adsbfi', minInterval: 2,
      path: (lat, lon, km) => `/api/v2/lat/${lat.toFixed(4)}/lon/${lon.toFixed(4)}/dist/${NM(km)}`,
      parse: j => (j.aircraft || j.ac || []).map(normReadsb)
    },
    opensky: {
      label: 'OpenSky Network', proxy: 'opensky', minInterval: 15,
      path: (lat, lon, km) => {
        const dLat = km / 110.574, dLon = km / (111.32 * Math.cos(U.toRad(lat)));
        return `/api/states/all?lamin=${(lat - dLat).toFixed(3)}&lomin=${(lon - dLon).toFixed(3)}` +
          `&lamax=${(lat + dLat).toFixed(3)}&lomax=${(lon + dLon).toFixed(3)}&extended=1`;
      },
      parse: j => (j.states || []).map(normOpenSky)
    },
    airplaneslive: {
      label: 'Airplanes.live', proxy: 'airplaneslive', minInterval: 2, needsKey: 'airplaneslive',
      direct: 'https://api.airplanes.live', // admite CORS: funciona incluso sin servidor
      path: (lat, lon, km) => `/v2/point/${lat.toFixed(4)}/${lon.toFixed(4)}/${NM(km)}`,
      headers: key => ({ 'X-API-Key': key }),
      parse: j => (j.ac || []).map(normReadsb)
    },
    adsbexchange: {
      // ADS-B Exchange (API comercial vía RapidAPI): https://rapidapi.com/adsbx/api/adsbexchange-com1
      label: 'ADS-B Exchange', proxy: 'adsbexchange', minInterval: 5, needsKey: 'adsbexchange',
      path: (lat, lon, km) => `/v2/lat/${lat.toFixed(4)}/lon/${lon.toFixed(4)}/dist/${NM(km)}/`,
      headers: key => ({ 'X-RapidAPI-Key': key, 'X-RapidAPI-Host': 'adsbexchange-com1.p.rapidapi.com' }),
      parse: j => (j.ac || []).map(normReadsb)
    }
  };

  /* ------------------------------------------------------------------ */
  /* Cliente                                                             */
  /* ------------------------------------------------------------------ */
  class ApiClient {
    constructor() {
      this.airports = new AirportDB(window.ATM_AIRPORTS, window.ATM_FREQUENCIES);
      this.airlines = window.ATM_AIRLINES || {};
      this.types = window.ATM_AIRCRAFT_TYPES || {};
      this.status = {
        server: 'checking',     // checking | online | none
        api: 'idle',            // idle | ok | error
        mode: 'sim',            // real | sim
        provider: null, latency: null, lastOk: null, lastError: '',
        online: navigator.onLine
      };
      this.failures = {};
      this.routeCache = new Map(Object.entries(U.store.get('routeCache', {})));
      this.acCache = new Map(Object.entries(U.store.get('acCache', {})));
      this.queue = []; this.workers = 0; this.pending = new Set();
      window.addEventListener('online', () => this._set({ online: true }));
      window.addEventListener('offline', () => this._set({ online: false }));
      this._persist = U.debounce(() => this._saveCaches(), 3000);
    }

    _set(patch) { Object.assign(this.status, patch); bus.emit('api:status', this.status); }

    /** ¿Hay servidor local (servidor.py)? Solo posible si la página se sirve por http. */
    async detectServer() {
      if (!/^https?:$/.test(location.protocol)) { this._set({ server: 'none' }); return false; }
      try {
        const r = await this.fetchJSON('/api/health', { timeout: 2500 });
        this.serverInfo = r;
        this._set({ server: r && r.ok ? 'online' : 'none' });
      } catch (e) { this._set({ server: 'none' }); }
      return this.status.server === 'online';
    }
    get hasServer() { return this.status.server === 'online'; }

    async fetchJSON(url, { timeout = 12000, headers = {}, method = 'GET', body } = {}) {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), timeout);
      const t0 = performance.now();
      try {
        const res = await fetch(url, { signal: ctl.signal, headers, method, body, cache: 'no-store' });
        this._lastLatency = Math.round(performance.now() - t0);
        if (res.status === 404) return null;
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return await res.json();
      } finally { clearTimeout(timer); }
    }

    /** URL de un servicio: por el servidor local si existe; si no, directa. */
    _url(prov, path) {
      if (this.hasServer) return `/proxy/${prov.proxy}${path}`;
      if (prov.direct) return prov.direct + path;
      return null;
    }

    /** Orden de proveedores según la configuración. */
    providerOrder() {
      const src = ATM.config.get('source');
      const keys = ATM.config.get('apiKeys') || {};
      if (src === 'sim') return [];
      if (src !== 'auto') return [src];
      const order = [];
      if (keys.airplaneslive) order.push('airplaneslive');
      if (keys.adsbexchange) order.push('adsbexchange');
      order.push('adsblol', 'adsbfi', 'opensky');
      return order;
    }

    /**
     * Obtiene el tráfico real alrededor de un punto.
     * @returns {Promise<{provider:string, aircraft:object[]}|null>} null si no hay datos reales.
     */
    async getTraffic(lat, lon, km) {
      const order = this.providerOrder();
      for (const id of order) {
        const prov = PROVIDERS[id];
        if (!prov) continue;
        const keys = ATM.config.get('apiKeys') || {};
        if (prov.needsKey && !keys[prov.needsKey]) continue;
        const f = this.failures[id];
        if (f && f.until > Date.now()) continue; // en pausa tras fallos repetidos
        const url = this._url(prov, prov.path(lat, lon, km));
        if (!url) continue;
        try {
          const headers = prov.headers ? prov.headers(keys[prov.needsKey]) : {};
          const t0 = performance.now();
          const j = await this.fetchJSON(url, { headers });
          if (!j) throw new Error('Sin datos');
          const latency = Math.round(performance.now() - t0);
          const list = prov.parse(j).filter(Boolean);
          this.failures[id] = null;
          this._set({ api: 'ok', mode: 'real', provider: prov.label, providerId: id, latency, lastOk: Date.now(), lastError: '' });
          return { provider: prov.label, providerId: id, minInterval: prov.minInterval, aircraft: list };
        } catch (e) {
          const n = ((f && f.n) || 0) + 1;
          this.failures[id] = { n, until: Date.now() + Math.min(300000, 15000 * n) };
          this._set({ api: 'error', lastError: `${prov.label}: ${e.message || e}` });
        }
      }
      this._set({ mode: 'sim', provider: null });
      return null;
    }

    /** Búsqueda mundial por callsign / matrícula / hex (requiere servidor local). */
    async searchGlobal(kind, q) {
      if (!this.hasServer) return null;
      const map = { callsign: 'callsign', reg: 'reg', icao: 'hex' };
      const path = `/v2/${map[kind] || 'callsign'}/${encodeURIComponent(q.trim())}`;
      try {
        const j = await this.fetchJSON(`/proxy/adsblol${path}`);
        return j ? (j.ac || []).map(normReadsb).filter(Boolean) : [];
      } catch (e) { return []; }
    }

    /* ---------------- adsbdb: rutas y datos de aeronave ---------------- */
    _saveCaches() {
      const trim = (m, max) => {
        const arr = Array.from(m.entries());
        return Object.fromEntries(arr.slice(Math.max(0, arr.length - max)));
      };
      U.store.set('routeCache', trim(this.routeCache, 1500));
      U.store.set('acCache', trim(this.acCache, 1500));
    }
    cachedRoute(cs) {
      const e = this.routeCache.get(cs);
      return e && Date.now() - e.t < 12 * 3600e3 ? e.v : undefined;
    }
    cachedAircraft(hex) {
      const e = this.acCache.get(hex);
      return e && Date.now() - e.t < 7 * 86400e3 ? e.v : undefined;
    }
    /** Encola una consulta. Se atienden 3 en paralelo, con pausa entre cada una. */
    _enqueue(key, fn, priority) {
      if (this.pending.has(key)) {
        // Si ya estaba en cola y ahora es prioritaria, adelantarla
        if (priority) {
          const i = this.queue.findIndex(j => j.key === key);
          if (i > 0) this.queue.unshift(this.queue.splice(i, 1)[0]);
        }
        return;
      }
      this.pending.add(key);
      const job = { key, fn };
      priority ? this.queue.unshift(job) : this.queue.push(job);
      if (this.queue.length > 400) this.queue.length = 400;
      this.workers = this.workers || 0;
      while (this.workers < 3 && this.queue.length) this._worker();
    }
    async _worker() {
      this.workers++;
      while (this.queue.length) {
        const job = this.queue.shift();
        try { await job.fn(); } catch (e) { /* ignorar */ }
        this.pending.delete(job.key);
        await new Promise(r => setTimeout(r, 250));
      }
      this.workers--;
    }
    get queueBusy() { return (this.workers || 0) > 0; }
    /** ¿El callsign corresponde a un vuelo de aerolínea (consultable en adsbdb)? */
    routeLookupable(cs) { return !!cs && /^[A-Z]{3}\d[A-Z0-9]{0,4}$/.test(cs); }
    _adsbdbUrl(path) {
      return this.hasServer ? `/proxy/adsbdb${path}` : `https://api.adsbdb.com${path}`;
    }
    /** Ruta del vuelo (origen y destino) a partir del callsign. */
    requestRoute(callsign, priority = false) {
      if (!this.routeLookupable(callsign)) return; // solo vuelos de aerolínea
      if (this.cachedRoute(callsign) !== undefined) return;
      this._enqueue('r:' + callsign, async () => {
        let v = null;
        try {
          const j = await this.fetchJSON(this._adsbdbUrl(`/v0/callsign/${callsign}`), { timeout: 8000 });
          const fr = j && j.response && j.response.flightroute;
          if (fr) {
            const S = U.str, N = U.num;
            const ap = p => p && ({
              icao: S(p.icao_code, 4), iata: S(p.iata_code, 3), name: S(p.name, 80), city: S(p.municipality, 60),
              country: S(p.country_iso_name, 2), lat: N(p.latitude), lon: N(p.longitude)
            });
            v = {
              origin: ap(fr.origin), destination: ap(fr.destination),
              airline: fr.airline ? { name: S(fr.airline.name, 80), icao: S(fr.airline.icao, 3), iata: S(fr.airline.iata, 2), country: S(fr.airline.country_iso, 2) } : null,
              iata: S(fr.callsign_iata, 10)
            };
          }
        } catch (e) { return; } // error de red: no guardar, se reintentará
        this.routeCache.set(callsign, { t: Date.now(), v });
        this._persist();
        bus.emit('api:route', { callsign, route: v });
      }, priority);
    }
    /** Datos de la aeronave (fabricante, operador, foto) a partir del hex. */
    requestAircraft(hex, priority = false) {
      if (!U.isHex(hex) || this.cachedAircraft(hex) !== undefined) return;
      this._enqueue('a:' + hex, async () => {
        let v = null;
        try {
          const j = await this.fetchJSON(this._adsbdbUrl(`/v0/aircraft/${hex}`), { timeout: 8000 });
          const a = j && j.response && j.response.aircraft;
          const S = U.str;
          if (a) v = {
            type: S(a.type, 60), icaoType: S(a.icao_type, 6), manufacturer: S(a.manufacturer, 60), reg: S(a.registration, 12),
            owner: S(a.registered_owner, 80), ownerCountry: S(a.registered_owner_country_iso_name, 2),
            opCode: /^[A-Z0-9]{2,3}$/.test(a.registered_owner_operator_flag_code || '') ? a.registered_owner_operator_flag_code : '',
            photo: U.safeUrl(a.url_photo_thumbnail) || null, photoFull: U.safeUrl(a.url_photo) || null
          };
        } catch (e) { return; }
        this.acCache.set(hex, { t: Date.now(), v });
        this._persist();
        bus.emit('api:aircraft', { hex, info: v });
      }, priority);
    }

    /* ---------------- Integraciones preparadas (requieren clave) ---------------- */
    /** FlightAware AeroAPI v4 — https://www.flightaware.com/aeroapi/ */
    async flightAware(ident) {
      const key = (ATM.config.get('apiKeys') || {}).flightaware;
      if (!key || !this.hasServer) throw new Error('FlightAware requiere clave y servidor local');
      return this.fetchJSON(`/proxy/flightaware/aeroapi/flights/${encodeURIComponent(ident)}`, { headers: { 'x-apikey': key } });
    }
    /** AviationStack — https://aviationstack.com/documentation */
    async aviationStack(flightIcao) {
      const key = (ATM.config.get('apiKeys') || {}).aviationstack;
      if (!key || !this.hasServer) throw new Error('AviationStack requiere clave y servidor local');
      return this.fetchJSON(`/proxy/aviationstack/v1/flights?access_key=${encodeURIComponent(key)}&flight_icao=${encodeURIComponent(flightIcao)}`);
    }
    /** OpenAIP — aeropuertos, espacios aéreos y navaids. https://docs.openaip.net */
    async openAIP(kind, lat, lon, km) {
      const key = (ATM.config.get('apiKeys') || {}).openaip;
      if (!key || !this.hasServer) throw new Error('OpenAIP requiere clave y servidor local');
      return this.fetchJSON(`/proxy/openaip/api/${kind}?pos=${lat},${lon}&dist=${Math.round(km * 1000)}&limit=200`, { headers: { 'x-openaip-api-key': key } });
    }
    /** LiveATC: enlace a la página de transmisiones del aeropuerto. */
    liveAtcUrl(icao) { return `https://www.liveatc.net/search/?icao=${encodeURIComponent(icao || '')}`; }

    /* ---------------- Datos de referencia ---------------- */
    airline(code) {
      const a = code && this.airlines[code];
      return a ? { icao: code, name: a[0], iata: a[1], callsign: a[2], country: a[3] } : null;
    }
    aircraftType(code) {
      const t = code && this.types[code];
      return t ? { code, manufacturer: t[0], model: t[1], wake: t[2], engine: t[3] } : null;
    }
  }

  ATM.api = new ApiClient();
  ATM.PROVIDERS = PROVIDERS;
})();
