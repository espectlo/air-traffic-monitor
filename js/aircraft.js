/**
 * aircraft.js — Modelo de aeronave, gestor de tráfico y simulador ADS-B.
 *
 *  Aircraft        Un avión: identidad, último reporte (fix), posición estimada.
 *  TrafficManager  Consulta la fuente de datos, mantiene el conjunto de aeronaves,
 *                  calcula cada segundo distancia, estado, ETA y estelas, y estima
 *                  la posición en cada fotograma (dead reckoning) para que el
 *                  movimiento sea continuo aunque los datos lleguen cada 5 s.
 *  Simulator       Genera 150-300 vuelos realistas cuando no hay datos reales.
 */
(function () {
  'use strict';
  const { U, bus } = ATM;
  const api = () => ATM.api;

  /* ================================================================== */
  /* Aeronave                                                           */
  /* ================================================================== */
  class Aircraft {
    constructor(hex) {
      this.hex = hex;
      this.icao24 = hex.toUpperCase();
      this.trail = [];
      this.firstSeen = Date.now();
      this.display = null;   // posición suavizada para dibujar
      this.route = null;     // { origin, destination, airline, iata }
      this.info = null;      // datos de adsbdb
      this.simulated = false;
    }

    /** Incorpora un reporte normalizado (ver api.js). */
    update(r, now) {
      this.fix = { lat: r.lat, lon: r.lon, alt: r.alt, t: now - (r.seen || 0) * 1000 };
      this.callsign = r.flight || this.callsign || '';
      this.reg = r.reg || this.reg || '';
      this.typeCode = r.type || this.typeCode || '';
      this.desc = r.desc || this.desc || '';
      this.ownOp = r.ownOp || this.ownOp || '';
      this.alt = r.alt;
      this.onGround = r.onGround;
      this.gs = r.gs;
      this.track = r.track != null ? r.track : (this.track || 0);
      this.vr = r.vr || 0;
      this.squawk = r.squawk || '';
      this.emergency = r.emergency || '';
      this.category = r.category || this.category || '';
      this.srcType = r.srcType;
      this.selAlt = r.selAlt;
      this.rssi = r.rssi;
      this.lastUpdate = now;
      if (r.route) this.route = r.route;
      if (r.simulated) this.simulated = true;
      if (!this.identified) this.identify();
    }

    /** Deduce operador, modelo, fabricante y país a partir de los datos disponibles. */
    identify() {
      const A = api();
      this.country = U.countryFromHex(this.hex) || this.country || null;
      const m = /^([A-Z]{3})(\d[A-Z0-9]*)$/.exec(this.callsign || '');
      const airline = m ? A.airline(m[1]) : null;
      if (airline) {
        this.operator = airline.name;
        this.operatorCode = airline.icao;
        this.flightIata = airline.iata ? airline.iata + m[2] : '';
      } else if (this.ownOp) {
        this.operator = this.ownOp;
        this.operatorCode = this.ownOp.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase();
      } else if (this.callsign) {
        this.operator = null; // privado / aviación general
        this.operatorCode = 'GA';
      }
      const t = A.aircraftType(this.typeCode);
      if (t) {
        this.manufacturer = t.manufacturer; this.model = t.model; this.wake = t.wake; this.engine = t.engine;
      } else if (this.desc) {
        const parts = this.desc.split(' ');
        this.manufacturer = parts[0].charAt(0) + parts[0].slice(1).toLowerCase();
        this.model = parts.slice(1).join(' ') || this.desc;
      }
      if (this.info) this.applyInfo(this.info);
      this.identified = !!(this.callsign && (this.typeCode || this.info));
    }

    /** Datos de adsbdb (fabricante, operador, matrícula, foto). */
    applyInfo(info) {
      this.info = info;
      if (!info) return;
      if (!this.reg && info.reg) this.reg = info.reg;
      if (!this.typeCode && info.icaoType) this.typeCode = info.icaoType;
      if (!this.manufacturer && info.manufacturer) this.manufacturer = info.manufacturer;
      if (!this.model && info.type) this.model = info.type;
      // Operador según el registro de la aeronave (útil cuando no transmite callsign)
      if ((!this.operatorCode || this.operatorCode === 'GA') && info.opCode) {
        const al = api().airline(info.opCode);
        this.operatorCode = info.opCode;
        this.operator = (al && al.name) || info.owner || this.operator;
      }
      if (!this.operator && info.owner) this.operator = info.owner;
      if (!this.country && info.ownerCountry) this.country = info.ownerCountry;
    }

    /** Posición estimada en el instante `now` a partir del último reporte. */
    predict(now) {
      const f = this.fix;
      if (!f) return null;
      const dt = U.clamp((now - f.t) / 1000, 0, 45);
      if (this.onGround && (this.gs || 0) < 3) return { lat: f.lat, lon: f.lon, alt: this.alt };
      const km = ((this.gs || 0) * U.KT_TO_KMH * dt) / 3600;
      const p = km > 0.001 ? U.destination(f.lat, f.lon, this.track || 0, km) : { lat: f.lat, lon: f.lon };
      let alt = this.alt;
      if (alt != null && !this.onGround) {
        alt = Math.max(0, alt + (this.vr || 0) * dt / 60);
        if (this.selAlt && this.vr > 0 && alt > this.selAlt && this.alt <= this.selAlt) alt = this.selAlt;
        if (this.selAlt && this.vr < 0 && alt < this.selAlt && this.alt >= this.selAlt) alt = this.selAlt;
      }
      p.alt = alt;
      return p;
    }

    /** Suaviza la posición mostrada hacia la estimada (se llama en cada fotograma). */
    step(now, dt) {
      const p = this.predict(now);
      if (!p) return;
      const d = this.display;
      if (!d || Math.abs(d.lat - p.lat) + Math.abs(d.lon - p.lon) > 0.08) {
        this.display = { lat: p.lat, lon: p.lon, track: this.track || 0, alt: p.alt };
        return;
      }
      const k = 1 - Math.exp(-dt * 3.5);
      d.lat += (p.lat - d.lat) * k;
      d.lon += (p.lon - d.lon) * k;
      d.track = U.lerpAngle(d.track, this.track || 0, Math.min(1, k * 1.5));
      d.alt = p.alt;
    }

    get emergencyActive() {
      return !!this.emergency || ['7500', '7600', '7700'].includes(this.squawk);
    }
    get label() { return this.callsign || this.reg || this.icao24; }
    get modelLabel() { return this.model || this.typeCode || '—'; }
    get fullModel() {
      if (this.manufacturer && this.model) return `${this.manufacturer} ${this.model}`;
      return this.model || this.desc || this.typeCode || '';
    }
  }

  /* ================================================================== */
  /* Simulador                                                          */
  /* ================================================================== */
  const BIG_CARRIERS = ['AAL', 'UAL', 'DAL', 'SWA', 'AMX', 'VOI', 'VIV', 'AAY', 'JBU', 'ASA', 'ACA', 'WJA',
    'BAW', 'AFR', 'DLH', 'KLM', 'IBE', 'UAE', 'QTR', 'THY', 'LAN', 'AVA', 'CMP', 'ANA', 'JAL', 'CPA',
    'SIA', 'QFA', 'FDX', 'UPS', 'RYR', 'EZY', 'AEA', 'TAP', 'SKU', 'ARG', 'GLO', 'AZU'];
  const FLEET = {
    AMX: ['B38M', 'B738', 'B39M', 'B788', 'B789', 'E190'], VOI: ['A20N', 'A21N', 'A320', 'A321'],
    VIV: ['A20N', 'A21N', 'A320', 'A321'], AAL: ['B738', 'A321', 'A21N', 'B38M', 'B772', 'B789'],
    UAL: ['B739', 'B38M', 'A320', 'B772', 'B789', 'B763'], DAL: ['A321', 'B739', 'A20N', 'A332', 'A359', 'B752'],
    SWA: ['B737', 'B38M'], FDX: ['B763', 'B77L', 'MD11'], UPS: ['B763', 'B748', 'MD11'],
    JBU: ['A320', 'A321', 'A21N', 'BCS3'], ASA: ['B739', 'B38M', 'E75L'], ACA: ['A320', 'B38M', 'B789', 'A333'],
    WJA: ['B738', 'B38M', 'B789'], BAW: ['A320', 'A35K', 'B77W', 'B789'], AFR: ['A320', 'A359', 'B77W'],
    DLH: ['A20N', 'A359', 'B748', 'A388'], KLM: ['B738', 'B789', 'B77W'], IBE: ['A20N', 'A359', 'A333'],
    UAE: ['B77W', 'A388'], QTR: ['A359', 'B77W', 'A35K'], THY: ['A21N', 'B38M', 'A359', 'B77W'],
    RYR: ['B738', 'B38M'], EZY: ['A319', 'A20N', 'A21N'], AVA: ['A20N', 'A320', 'B788'], CMP: ['B738', 'B38M']
  };
  const NARROW = ['A320', 'A20N', 'A321', 'A21N', 'B738', 'B38M', 'B739', 'E190', 'E195', 'A319', 'BCS3', 'CRJ9', 'E75L'];
  const WIDE = ['B789', 'B788', 'A359', 'B77W', 'A333', 'B763', 'A35K'];
  const GA_TYPES = ['C172', 'C182', 'C208', 'PC12', 'BE20', 'B350', 'C56X', 'C68A', 'CL35', 'GLF6', 'E55P', 'PA34', 'SR22', 'TBM9', 'LJ45'];
  const HELI_TYPES = ['AS50', 'B407', 'EC45', 'A139', 'B412', 'R44'];
  const rnd = (a, b) => a + Math.random() * (b - a);
  const pick = arr => arr[Math.floor(Math.random() * arr.length)];
  const L = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

  class Simulator {
    constructor(manager) { this.m = manager; this.planes = []; }

    /** Prepara aerolíneas, aeropuertos locales y destinos para la estación actual. */
    setup() {
      const st = this.m.station;
      const A = api();
      this.local = A.airports.within(st.lat, st.lon, Math.max(60, this.m.radiusKm * 1.1));
      if (!this.local.length) { const n = A.airports.nearest(st.lat, st.lon); if (n) this.local = [n]; }
      this.localLarge = this.local.filter(a => a.large);
      if (!this.localLarge.length) this.localLarge = this.local.slice(0, 3);
      // Destinos: aeropuertos grandes entre 300 y 9000 km
      this.far = A.airports.list.filter(a => a.large && (d => d > 300 && d < 9000)(U.distance(st.lat, st.lon, a.lat, a.lon)));
      this.farNear = this.far.filter(a => U.distance(st.lat, st.lon, a.lat, a.lon) < 2500);
      // Aerolíneas: las del país de la estación tienen más peso
      const iso = (this.local[0] && this.local[0].country) || 'US';
      let cname = '';
      try { cname = new Intl.DisplayNames(['en'], { type: 'region' }).of(iso); } catch (e) { /* */ }
      const all = A.airlines;
      const fav = Object.keys(all).filter(k => all[k][4] === 1 && all[k][3] === cname && all[k][1]);
      const known = BIG_CARRIERS.filter(c => all[c]);
      const localKnown = known.filter(c => all[c][3] === cname);
      this.homeCarriers = localKnown.length ? localKnown.concat(fav.slice(0, 6)) : (fav.length ? fav.slice(0, 10) : known);
      this.intlCarriers = known;
      this.country = iso;
    }

    reset() {
      this.setup();
      this.planes = [];
      const n = U.clamp(ATM.config.get('simCount') || 220, 150, 300);
      for (let i = 0; i < n; i++) this.planes.push(this.spawn(true));
    }

    newHex(iso) {
      const r = (window.ATM_ICAO_RANGES || []).find(x => x[2] === iso) || [0xA00000, 0xAFFFFF];
      return Math.floor(rnd(r[0], r[1])).toString(16).padStart(6, '0');
    }
    newReg(iso) {
      const p = (window.ATM_REG_PREFIX[iso] || ['N'])[0];
      if (p === 'N') return 'N' + Math.floor(rnd(100, 999)) + pick(L) + pick(L);
      if (p === 'JA' || p === 'HL' || p === 'YV' || p === 'HI') return p + Math.floor(rnd(1000, 9999));
      return p + pick(L) + pick(L) + pick(L);
    }
    newSquawk() {
      let s;
      do { s = Array.from({ length: 4 }, () => Math.floor(rnd(0, 8))).join(''); }
      while (['7500', '7600', '7700', '7000', '1200', '0000'].includes(s));
      return s;
    }

    /**
     * Crea un vuelo. kind: dep (despega de un aeropuerto local), arr (llega a uno local),
     * over (sobrevuelo), ga (aviación general / helicóptero).
     */
    spawn(initial) {
      const st = this.m.station, R = this.m.radiusKm;
      const roll = Math.random();
      // Reparto: más sobrevuelos para cubrir todo el radio y no saturar el aeropuerto
      const kind = roll < 0.22 ? 'dep' : roll < 0.47 ? 'arr' : roll < 0.9 ? 'over' : 'ga';
      const p = { sim: true, kind, t: 0 };

      // Aerolínea y avión
      if (kind === 'ga') {
        const heli = Math.random() < 0.35;
        p.type = heli ? pick(HELI_TYPES) : pick(GA_TYPES);
        p.country = this.country;
        p.reg = this.newReg(p.country);
        p.flight = p.reg.replace('-', '');
        p.category = heli ? 'A7' : 'A1';
      } else {
        const intl = Math.random() < 0.35;
        const code = intl ? pick(this.intlCarriers) : pick(this.homeCarriers);
        const al = api().airline(code);
        const iso = this._isoFromName(al && al.country) || this.country;
        const far = intl ? pick(this.far) : pick(this.farNear.length ? this.farNear : this.far);
        p.type = pick(FLEET[code] || ((far && U.distance(st.lat, st.lon, far.lat, far.lon) > 4000) ? WIDE : NARROW));
        p.country = iso;
        p.reg = this.newReg(iso);
        p.flight = code + Math.floor(rnd(1, 2999));
        p.category = (api().aircraftType(p.type) || {}).wake === 'H' ? 'A5' : 'A3';
        p.far = far;
      }
      p.hex = this.newHex(p.country);
      p.squawk = this.newSquawk();

      // Geometría inicial según el tipo de vuelo
      if (kind === 'dep') {
        const ap = pick(this.localLarge.length && Math.random() < 0.8 ? this.localLarge : this.local);
        p.home = ap;
        p.route = { origin: this._ap(ap), destination: this._ap(p.far) };
        p.lat = ap.lat; p.lon = ap.lon;
        p.track = p.far ? U.bearing(ap.lat, ap.lon, p.far.lat, p.far.lon) : rnd(0, 360);
        p.targetTrack = p.track;
        p.alt = ap.elev || 0; p.gs = 150; p.vr = 2500;
        p.cruise = Math.round(rnd(310, 410) / 10) * 1000;
        if (initial) this._advance(p, rnd(0, 900));
      } else if (kind === 'arr') {
        const ap = pick(this.localLarge.length && Math.random() < 0.8 ? this.localLarge : this.local);
        p.home = ap;
        p.route = { origin: this._ap(p.far), destination: this._ap(ap) };
        const from = p.far ? U.bearing(ap.lat, ap.lon, p.far.lat, p.far.lon) : rnd(0, 360);
        const d = initial ? rnd(15, R * 1.05) : R * 1.08;
        const pos = U.destination(ap.lat, ap.lon, from + rnd(-25, 25), d);
        p.lat = pos.lat; p.lon = pos.lon;
        p.track = U.bearing(p.lat, p.lon, ap.lat, ap.lon);
        p.alt = Math.min(37000, (ap.elev || 0) + d * 200 + rnd(1500, 6000));
        p.gs = p.alt > 10000 ? rnd(300, 440) : rnd(200, 250); p.vr = -1500;
      } else if (kind === 'over') {
        // Origen y destino coherentes con el rumbo: uno detrás y otro delante del avión
        const brg = rnd(0, 360);
        const near = (list, target) => {
          const ok = list.filter(x => Math.abs(((U.bearing(st.lat, st.lon, x.lat, x.lon) - target + 540) % 360) - 180) < 22);
          return ok.length ? pick(ok) : null;
        };
        const b = near(this.far, brg), a = near(this.far, brg + 180);
        p.route = a && b ? { origin: this._ap(a), destination: this._ap(b) } : null;
        const off = rnd(-0.85, 0.85) * R;
        const d = initial ? rnd(-R, R) : -R * 1.08;
        const c = U.destination(st.lat, st.lon, brg + 90, off);
        const pos = U.destination(c.lat, c.lon, brg, d);
        p.lat = pos.lat; p.lon = pos.lon; p.track = brg; p.targetTrack = brg;
        p.alt = Math.round(rnd(280, 410) / 10) * 1000; p.gs = rnd(420, 500); p.vr = 0;
        p.cruise = p.alt;
      } else {
        const ap = pick(this.local);
        p.home = ap;
        const pos = U.destination(st.lat, st.lon, rnd(0, 360), rnd(5, R * 0.8));
        p.lat = pos.lat; p.lon = pos.lon; p.track = rnd(0, 360); p.targetTrack = p.track;
        const heli = p.category === 'A7';
        p.alt = (ap ? ap.elev : 0) + (heli ? rnd(500, 1800) : rnd(2500, 11000));
        p.gs = heli ? rnd(90, 135) : rnd(110, 260); p.vr = 0; p.cruise = p.alt;
        p.route = null;
      }
      p.onGround = false;
      return p;
    }

    _isoFromName(name) {
      if (!name) return null;
      if (!this._names) {
        this._names = {};
        try {
          const dn = new Intl.DisplayNames(['en'], { type: 'region' });
          (window.ATM_ICAO_RANGES || []).forEach(r => { this._names[dn.of(r[2])] = r[2]; });
        } catch (e) { /* */ }
        Object.assign(this._names, { 'United States': 'US', 'United Kingdom': 'GB', 'Russia': 'RU', 'South Korea': 'KR' });
      }
      return this._names[name] || null;
    }
    _ap(a) {
      return a ? { icao: a.icao, iata: a.iata, name: a.name, city: a.city, country: a.country, lat: a.lat, lon: a.lon } : null;
    }
    /** Avanza la simulación de un avión `secs` segundos (en pasos de 5 s). */
    _advance(p, secs) { for (let t = 0; t < secs; t += 5) this.physics(p, 5); }

    /** Física simplificada: virajes, ascensos, descensos y aproximaciones con senda de 3°. */
    physics(p, dt) {
      if (p.onGround) {
        p.gs = Math.max(0, p.gs - 6 * dt);
        p.vr = 0;
        p.groundTime = (p.groundTime || 0) + dt;
        if (p.groundTime > 40) p.dead = true;
      } else if (p.kind === 'dep') {
        if (p.far) p.targetTrack = U.bearing(p.lat, p.lon, p.far.lat, p.far.lon);
        const agl = p.alt - (p.home ? p.home.elev : 0);
        p.vr = p.alt < p.cruise - 300 ? (agl < 10000 ? 2600 : 1800) * (p.alt > 25000 ? 0.7 : 1) : 0;
        if (p.vr === 0) p.alt = p.cruise;
        const tgs = p.alt < 10000 ? 250 : p.alt < 25000 ? 380 : 460;
        p.gs += U.clamp(tgs - p.gs, -3 * dt, 4 * dt);
      } else if (p.kind === 'arr') {
        const ap = p.home;
        const d = U.distance(p.lat, p.lon, ap.lat, ap.lon);
        p.targetTrack = U.bearing(p.lat, p.lon, ap.lat, ap.lon);
        const glide = ap.elev + d * 172; // ~3° de pendiente
        const tvr = p.alt > glide + 300 ? -U.clamp((p.alt - glide) * 0.6, 700, 2200) : (p.alt > ap.elev + 50 ? -700 : 0);
        p.vr = U.lerp(p.vr, tvr, Math.min(1, dt / 8));
        const tgs = d < 12 ? 140 : d < 40 ? 190 : p.alt < 10000 ? 250 : 360;
        p.gs += U.clamp(tgs - p.gs, -4 * dt, 3 * dt);
        if (d < 1.2 || p.alt <= ap.elev + 30) { p.onGround = true; p.alt = ap.elev; p.vr = 0; }
      } else if (p.kind === 'ga') {
        if (Math.random() < 0.01 * dt) p.targetTrack = U.norm360(p.track + rnd(-90, 90));
        p.vr = 0;
      }
      // Viraje con régimen estándar (3°/s)
      if (p.targetTrack != null) {
        const diff = ((((p.targetTrack - p.track) % 360) + 540) % 360) - 180;
        p.track = U.norm360(p.track + U.clamp(diff, -3 * dt, 3 * dt));
      }
      p.alt = Math.max(p.onGround ? p.alt : 0, p.alt + p.vr * dt / 60);
      const km = (p.gs * U.KT_TO_KMH * dt) / 3600;
      if (km > 0) { const n = U.destination(p.lat, p.lon, p.track, km); p.lat = n.lat; p.lon = n.lon; }
      p.t += dt;
    }

    /** Un ciclo ADS-B de la simulación (1 s): mueve los aviones y genera reportes. */
    tick(dt) {
      const st = this.m.station, R = this.m.radiusKm;
      const out = [];
      for (let i = 0; i < this.planes.length; i++) {
        let p = this.planes[i];
        this.physics(p, dt);
        const d = U.distance(st.lat, st.lon, p.lat, p.lon);
        if (p.dead || d > R * 1.15 || p.t > 7200) { p = this.planes[i] = this.spawn(false); }
        out.push({
          hex: p.hex, flight: p.flight, reg: p.reg, type: p.type, desc: '', ownOp: '',
          lat: p.lat, lon: p.lon, alt: Math.round(p.alt), onGround: p.onGround,
          gs: Math.round(p.gs), track: p.track, vr: Math.round(p.vr / 64) * 64,
          squawk: p.squawk, emergency: '', category: p.category, selAlt: null,
          srcType: 'adsb', seen: 0, route: p.route, simulated: true
        });
      }
      return out;
    }
  }

  /* ================================================================== */
  /* Gestor de tráfico                                                  */
  /* ================================================================== */
  class TrafficManager {
    constructor() {
      this.aircraft = new Map();
      this.selected = null;
      this.following = false;
      this.mode = 'init';
      this.sim = new Simulator(this);
      this.stats = {};
      const loc = ATM.config.get('location');
      this.station = Object.assign({}, loc);
      this.radiusKm = ATM.config.get('radiusKm');
      this._pollTimer = null;
      this._lastFrame = performance.now();
      this._lastTrail = 0;
      this.lastFetch = null;

      bus.on('api:route', ({ callsign, route }) => {
        this.aircraft.forEach(a => { if (a.callsign === callsign && !a.simulated) { a.route = route; a.routeChecked = true; } });
        if (this.selected && this.selected.callsign === callsign) bus.emit('traffic:selected-updated', this.selected);
      });
      bus.on('api:aircraft', ({ hex, info }) => {
        const a = this.aircraft.get(hex);
        if (a) { a.applyInfo(info); if (a === this.selected) bus.emit('traffic:selected-updated', a); }
      });
      bus.on('config:change', ({ key }) => {
        if (key === 'radiusKm') this.setRadius(ATM.config.get('radiusKm'));
        if (key === 'source' || key === 'apiKeys') this.refresh(true);
        if (key === 'simCount' && this.mode === 'sim') { this.sim.reset(); this.aircraft.clear(); this._simTick(0); }
      });
    }

    start() {
      this.refresh(true);
      setInterval(() => this.tick(), 1000);  // ciclo ADS-B: 1 Hz
    }

    /** Cambia la estación (centro del radar). */
    setStation(loc) {
      this.station = { name: loc.name, icao: loc.icao || '', lat: +loc.lat, lon: +loc.lon };
      ATM.config.set('location', this.station);
      this.aircraft.clear();
      this.select(null);
      if (this.mode === 'sim') { this.sim.reset(); this._simTick(0); } // regenerar tráfico en la nueva zona
      bus.emit('traffic:station', this.station);
      this.refresh(true);
    }
    setRadius(km) {
      this.radiusKm = km;
      bus.emit('traffic:radius', km);
      if (this.mode === 'sim') { this.sim.reset(); this.aircraft.clear(); this._simTick(0); }
      this.refresh(true);
    }

    /** Consulta inmediata de datos (botón Actualizar). */
    async refresh(force) {
      clearTimeout(this._pollTimer);
      if (this._fetching && !force) return;
      this._fetching = true;
      const reqId = this._reqId = (this._reqId || 0) + 1;
      bus.emit('traffic:fetching', true);
      let res = null;
      try { res = await api().getTraffic(this.station.lat, this.station.lon, this.radiusKm); }
      catch (e) { res = null; }
      // Descartar respuestas de una consulta anterior (p. ej. tras cambiar de estación)
      if (reqId !== this._reqId) return;
      this._fetching = false;
      bus.emit('traffic:fetching', false);
      if (res) {
        if (this.mode !== 'real') { this.aircraft.clear(); this.mode = 'real'; bus.emit('traffic:mode', 'real'); }
        this.ingest(res.aircraft);
        this.lastFetch = Date.now();
        const sec = Math.max(ATM.config.get('refreshSec') || 5, res.minInterval || 2);
        this._pollTimer = setTimeout(() => this.refresh(), sec * 1000);
      } else {
        if (this.mode !== 'sim') {
          this.mode = 'sim';
          this.aircraft.clear();
          this.sim.reset();
          this._simTick(0);
          bus.emit('traffic:mode', 'sim');
        }
        // Reintentar datos reales periódicamente (salvo simulación elegida)
        if (ATM.config.get('source') !== 'sim') this._pollTimer = setTimeout(() => this.refresh(), 60000);
      }
    }

    /** Fusiona reportes con el conjunto de aeronaves conocidas. */
    ingest(list) {
      const now = Date.now();
      const st = this.station, R = this.radiusKm * 1.02;
      for (const r of list) {
        if (!r.hex) continue;
        if (U.distance(st.lat, st.lon, r.lat, r.lon) > R) continue; // fuera de cobertura (p. ej. bbox de OpenSky)
        let a = this.aircraft.get(r.hex);
        if (!a) {
          a = new Aircraft(r.hex);
          const info = api().cachedAircraft(r.hex);
          if (info) a.info = info;
          this.aircraft.set(r.hex, a);
        }
        const hadEmerg = a.emergencyActive;
        a.update(r, now);
        if (a.simulated) a.routeChecked = true;
        else if (!a.routeChecked && a.callsign) {
          if (!api().routeLookupable(a.callsign)) a.routeChecked = true; // aviación general: sin ruta publicada
          else {
            const cr = api().cachedRoute(a.callsign);
            if (cr !== undefined) { a.route = cr; a.routeChecked = true; } else api().requestRoute(a.callsign);
          }
        }
        if (a.emergencyActive && !hadEmerg) bus.emit('traffic:emergency', a);
      }
    }

    _simTick(dt) {
      this.ingest(this.sim.tick(dt));
      this.lastFetch = Date.now();
    }

    /** Ciclo de 1 s: avance de la simulación, purga, estado, ETA, estelas y estadísticas. */
    tick() {
      const now = Date.now();
      if (this.mode === 'sim') this._simTick(1);
      const st = this.station;
      const localAps = this._localAirports();
      const stats = { total: 0, climb: 0, desc: 0, level: 0, ground: 0, emerg: 0, bins: [0, 0, 0, 0, 0, 0, 0], maxDist: 0 };
      const trailEvery = 2000, keepTrail = (ATM.config.get('trailSeconds') || 90) * 1000;
      const addTrail = now - this._lastTrail >= trailEvery;
      if (addTrail) this._lastTrail = now;

      for (const [hex, a] of this.aircraft) {
        const stale = now - a.lastUpdate;
        if (stale > (this.mode === 'sim' ? 3000 : 75000)) {
          this.aircraft.delete(hex);
          if (a === this.selected) { this.select(null); bus.emit('toast', { msg: ATM.t('t_lost') + ': ' + a.label, type: 'warn' }); }
          continue;
        }
        const pos = a.display || a.fix;
        if (!pos) continue;
        a.distance = U.distance(st.lat, st.lon, pos.lat, pos.lon);
        a.bearing = U.bearing(st.lat, st.lon, pos.lat, pos.lon);
        a.status = this._status(a, localAps);
        // ETA y progreso
        const dst = a.route && a.route.destination, org = a.route && a.route.origin;
        if (dst && dst.lat != null && !a.onGround && a.gs > 50) {
          a.distToDest = U.distance(pos.lat, pos.lon, dst.lat, dst.lon);
          a.eta = new Date(now + (a.distToDest / (a.gs * U.KT_TO_KMH)) * 3600e3);
          if (org && org.lat != null) {
            const total = U.distance(org.lat, org.lon, dst.lat, dst.lon);
            a.progress = total > 0 ? U.clamp(1 - a.distToDest / total, 0, 1) : null;
          }
        } else { a.eta = null; a.distToDest = null; a.progress = null; }
        // Estelas
        if (addTrail) {
          a.trail.push({ lat: pos.lat, lon: pos.lon, alt: a.alt, t: now });
          while (a.trail.length && now - a.trail[0].t > keepTrail) a.trail.shift();
        }
        // Estadísticas
        stats.total++;
        if (a.onGround) stats.ground++;
        else if (a.vr > 300) stats.climb++;
        else if (a.vr < -300) stats.desc++;
        else stats.level++;
        if (a.emergencyActive) stats.emerg++;
        const alt = a.alt || 0;
        stats.bins[a.onGround ? 0 : alt < 5000 ? 1 : alt < 10000 ? 2 : alt < 20000 ? 3 : alt < 30000 ? 4 : alt < 40000 ? 5 : 6]++;
        stats.maxDist = Math.max(stats.maxDist, a.distance);
      }
      this.stats = stats;
      if (this.following && this.selected) bus.emit('traffic:follow', this.selected);
      bus.emit('traffic:update', { list: this.list(), stats, mode: this.mode });
    }

    _localAirports() {
      const key = `${this.station.lat},${this.station.lon},${this.radiusKm}`;
      if (this._apKey !== key) {
        this._apKey = key;
        this._aps = api().airports.within(this.station.lat, this.station.lon, this.radiusKm + 80);
      }
      return this._aps;
    }

    /** Determina el estado del vuelo a partir de su cinemática. */
    _status(a, aps) {
      if (a.emergencyActive) return 'emergency';
      const gs = a.gs || 0, alt = a.alt, vr = a.vr || 0;
      if (a.onGround) return gs > 50 ? 'takeoff' : gs > 4 ? 'taxi' : 'ground';
      let near = Infinity, elev = 0;
      const p = a.display || a.fix;
      for (const ap of aps) {
        if (Math.abs(ap.lat - p.lat) > 0.6) continue;
        const d = U.distance(p.lat, p.lon, ap.lat, ap.lon);
        if (d < near) { near = d; elev = ap.elev || 0; }
      }
      const agl = alt != null ? alt - elev : 99999;
      if (vr > 300 && agl < 2500 && near < 15) return 'takeoff';
      if (vr < -300 && agl < 9000 && near < 60) return 'approach';
      if (vr > 300) return 'climb';
      if (vr < -300) return 'descent';
      return alt != null && alt >= 18000 ? 'cruise' : 'level';
    }

    /** Avance por fotograma: suavizado de posiciones (llamado por el radar). */
    frame() {
      const now = performance.now();
      const dt = Math.min(0.25, (now - this._lastFrame) / 1000);
      this._lastFrame = now;
      const t = Date.now();
      this.aircraft.forEach(a => a.step(t, dt));
    }

    list() { return Array.from(this.aircraft.values()).filter(a => a.display || a.fix); }

    select(hexOrAc, opts = {}) {
      const a = typeof hexOrAc === 'string' ? this.aircraft.get(hexOrAc) : hexOrAc;
      if (a === this.selected && !opts.force) return;
      this.selected = a || null;
      if (!a) this.following = false;
      if (a && !a.simulated) {
        api().requestAircraft(a.hex, true);
        if (a.callsign && !a.routeChecked) api().requestRoute(a.callsign, true);
      }
      bus.emit('traffic:select', { ac: this.selected, source: opts.source || 'api' });
    }
    setFollow(on) {
      this.following = !!on && !!this.selected;
      bus.emit('traffic:following', this.following);
    }
  }

  ATM.Aircraft = Aircraft;
  ATM.traffic = new TrafficManager();
})();
