/**
 * utils.js — Utilidades compartidas por toda la aplicación.
 * Define el espacio de nombres global ATM, el bus de eventos, funciones
 * geográficas (distancias, rumbos, proyección), formato de datos y helpers DOM.
 */
(function () {
  'use strict';

  const ATM = (window.ATM = window.ATM || {});
  ATM.VERSION = '2.0.0';
  ATM.BUILD = '2026.12';

  /* ------------------------------------------------------------------ */
  /* Bus de eventos (publicación / suscripción)                         */
  /* ------------------------------------------------------------------ */
  class EventBus {
    constructor() { this.map = new Map(); }
    on(evt, fn) {
      if (!this.map.has(evt)) this.map.set(evt, new Set());
      this.map.get(evt).add(fn);
      return () => this.map.get(evt).delete(fn);
    }
    emit(evt, data) {
      const set = this.map.get(evt);
      if (set) set.forEach(fn => { try { fn(data); } catch (e) { console.error('[bus]', evt, e); } });
    }
  }
  ATM.bus = new EventBus();

  /* ------------------------------------------------------------------ */
  /* Matemáticas y geografía                                            */
  /* ------------------------------------------------------------------ */
  const R_EARTH = 6371.0088; // km
  const U = {
    KT_TO_KMH: 1.852,
    FT_TO_M: 0.3048,
    NM_TO_KM: 1.852,

    clamp: (v, a, b) => Math.max(a, Math.min(b, v)),
    lerp: (a, b, t) => a + (b - a) * t,
    toRad: d => (d * Math.PI) / 180,
    toDeg: r => (r * 180) / Math.PI,
    norm360: a => ((a % 360) + 360) % 360,

    /** Interpolación angular por el camino más corto. */
    lerpAngle(a, b, t) {
      const d = ((((b - a) % 360) + 540) % 360) - 180;
      return U.norm360(a + d * t);
    },

    /** Distancia ortodrómica en km (fórmula de Haversine). */
    distance(lat1, lon1, lat2, lon2) {
      const dLat = U.toRad(lat2 - lat1);
      const dLon = U.toRad(lon2 - lon1);
      const a = Math.sin(dLat / 2) ** 2 +
        Math.cos(U.toRad(lat1)) * Math.cos(U.toRad(lat2)) * Math.sin(dLon / 2) ** 2;
      return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(a)));
    },

    /** Rumbo inicial (0-360°) de un punto a otro. */
    bearing(lat1, lon1, lat2, lon2) {
      const p1 = U.toRad(lat1), p2 = U.toRad(lat2), dl = U.toRad(lon2 - lon1);
      const y = Math.sin(dl) * Math.cos(p2);
      const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
      return U.norm360(U.toDeg(Math.atan2(y, x)));
    },

    /** Punto de destino dado origen, rumbo (°) y distancia (km). */
    destination(lat, lon, brg, distKm) {
      const d = distKm / R_EARTH, b = U.toRad(brg);
      const p1 = U.toRad(lat), l1 = U.toRad(lon);
      const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
      const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
      return { lat: U.toDeg(p2), lon: ((U.toDeg(l2) + 540) % 360) - 180 };
    },

    /** Puntos intermedios de una ruta ortodrómica (para dibujar rutas en el mapa). */
    greatCircle(lat1, lon1, lat2, lon2, n = 48) {
      const pts = [];
      const d = U.distance(lat1, lon1, lat2, lon2) / R_EARTH;
      if (d === 0) return [[lat1, lon1]];
      const p1 = U.toRad(lat1), l1 = U.toRad(lon1), p2 = U.toRad(lat2), l2 = U.toRad(lon2);
      for (let i = 0; i <= n; i++) {
        const f = i / n;
        const A = Math.sin((1 - f) * d) / Math.sin(d), B = Math.sin(f * d) / Math.sin(d);
        const x = A * Math.cos(p1) * Math.cos(l1) + B * Math.cos(p2) * Math.cos(l2);
        const y = A * Math.cos(p1) * Math.sin(l1) + B * Math.cos(p2) * Math.sin(l2);
        const z = A * Math.sin(p1) + B * Math.sin(p2);
        pts.push([U.toDeg(Math.atan2(z, Math.sqrt(x * x + y * y))), U.toDeg(Math.atan2(y, x))]);
      }
      // Evitar saltos en el antimeridiano
      for (let i = 1; i < pts.length; i++) {
        while (pts[i][1] - pts[i - 1][1] > 180) pts[i][1] -= 360;
        while (pts[i][1] - pts[i - 1][1] < -180) pts[i][1] += 360;
      }
      return pts;
    },

    /** Proyección local (km este/norte respecto a un centro). Precisa hasta ~600 km. */
    project(lat, lon, lat0, lon0) {
      return {
        x: (lon - lon0) * 111.320 * Math.cos(U.toRad(lat0)),
        y: (lat - lat0) * 110.574
      };
    },
    unproject(x, y, lat0, lon0) {
      return { lat: lat0 + y / 110.574, lon: lon0 + x / (111.320 * Math.cos(U.toRad(lat0))) };
    },

    /* ---------------------------------------------------------------- */
    /* Formato                                                          */
    /* ---------------------------------------------------------------- */
    pad: (n, l = 2) => String(n).padStart(l, '0'),
    fmtNum(n, dec = 0) {
      if (n == null || !isFinite(n)) return '—';
      const locale = (ATM.config && ATM.config.get('lang') === 'en') ? 'en-US' : 'es-MX';
      return Number(n).toLocaleString(locale, { minimumFractionDigits: dec, maximumFractionDigits: dec });
    },
    fmtAlt(ft, onGround) {
      if (onGround) return 'GND';
      if (ft == null) return '—';
      return U.fmtNum(Math.round(ft / 25) * 25) + ' ft';
    },
    fmtFL(ft, onGround) {
      if (onGround) return 'GND';
      if (ft == null) return '---';
      return ft >= 18000 ? 'FL' + U.pad(Math.round(ft / 100), 3) : 'A' + U.pad(Math.round(ft / 100), 3);
    },
    fmtCoord(v, isLat) {
      if (v == null) return '—';
      const h = isLat ? (v >= 0 ? 'N' : 'S') : (v >= 0 ? 'E' : (ATM.config && ATM.config.get('lang') === 'es' ? 'O' : 'W'));
      return Math.abs(v).toFixed(4) + '° ' + h;
    },
    fmtDMS(v, isLat) {
      if (v == null) return '—';
      const a = Math.abs(v), d = Math.floor(a), mf = (a - d) * 60, m = Math.floor(mf), s = (mf - m) * 60;
      const h = isLat ? (v >= 0 ? 'N' : 'S') : (v >= 0 ? 'E' : 'W');
      return `${d}°${U.pad(m)}'${U.pad(s.toFixed(1), 4)}"${h}`;
    },
    fmtUTC(d = new Date(), withSec = true) {
      return U.pad(d.getUTCHours()) + ':' + U.pad(d.getUTCMinutes()) + (withSec ? ':' + U.pad(d.getUTCSeconds()) : '');
    },
    fmtLocal(d = new Date(), withSec = true) {
      return U.pad(d.getHours()) + ':' + U.pad(d.getMinutes()) + (withSec ? ':' + U.pad(d.getSeconds()) : '');
    },
    fmtDateUTC(d = new Date()) {
      return d.getUTCFullYear() + '-' + U.pad(d.getUTCMonth() + 1) + '-' + U.pad(d.getUTCDate());
    },
    fmtDuration(min) {
      if (min == null || !isFinite(min)) return '—';
      const h = Math.floor(min / 60), m = Math.round(min % 60);
      return h > 0 ? `${h} h ${U.pad(m)} min` : `${m} min`;
    },
    fmtBytes(b) {
      if (!b) return 'N/D';
      return (b / 1048576).toFixed(1) + ' MB';
    },
    fmtAgo(sec) {
      if (sec == null) return '—';
      if (sec < 60) return Math.round(sec) + ' s';
      return Math.round(sec / 60) + ' min';
    },

    /* ---------------------------------------------------------------- */
    /* Identidad de aeronaves                                           */
    /* ---------------------------------------------------------------- */
    /** País de registro a partir de la dirección ICAO24 (bloques OACI). */
    countryFromHex(hex) {
      if (!hex) return null;
      const n = parseInt(hex, 16);
      if (isNaN(n)) return null;
      const R = window.ATM_ICAO_RANGES || [];
      let lo = 0, hi = R.length - 1;
      while (lo <= hi) { // búsqueda binaria (tabla ordenada)
        const mid = (lo + hi) >> 1;
        if (n < R[mid][0]) hi = mid - 1;
        else if (n > R[mid][1]) lo = mid + 1;
        else return R[mid][2];
      }
      return null;
    },
    countryName(iso) {
      if (!iso) return '—';
      try {
        const lang = ATM.config ? ATM.config.get('lang') : 'es';
        U._dn = U._dn || {};
        U._dn[lang] = U._dn[lang] || new Intl.DisplayNames([lang], { type: 'region' });
        return U._dn[lang].of(iso.toUpperCase()) || iso;
      } catch (e) { return iso; }
    },
    /** Bandera como imagen (los emojis de banderas no se ven en Windows). */
    flagHTML(iso, cls = 'flag') {
      // El código de país puede venir de APIs externas: solo se aceptan dos letras
      if (typeof iso !== 'string' || !/^[A-Za-z]{2}$/.test(iso)) return `<span class="${U.escape(cls)} flag-none"><i class="fa-solid fa-flag"></i></span>`;
      const c = iso.toLowerCase();
      return `<img class="${U.escape(cls)}" src="https://flagcdn.com/w40/${c}.png" srcset="https://flagcdn.com/w80/${c}.png 2x"
        alt="${c.toUpperCase()}" title="${U.escape(U.countryName(c))}" loading="lazy" data-fallback="flag">`;
    },
    /** Devuelve la URL solo si es http(s); evita enlaces javascript: o data: llegados de APIs. */
    safeUrl(url) {
      try {
        const u = new URL(String(url));
        return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : '';
      } catch (e) { return ''; }
    },
    /** Hex ICAO de 24 bits válido (6 dígitos hexadecimales). */
    isHex(h) { return typeof h === 'string' && /^[0-9a-f]{6}$/.test(h); },
    /** Número finito o null (los datos externos pueden traer textos en campos numéricos). */
    num(v) { const n = typeof v === 'number' ? v : (typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN); return Number.isFinite(n) ? n : null; },
    /** Texto limitado a una longitud razonable. */
    str(v, max = 64) { return v == null ? '' : String(v).slice(0, max); },
    /** Color estable a partir de un texto (para los distintivos de aerolínea). */
    hashHue(str) {
      let h = 0;
      for (let i = 0; i < (str || '').length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
      return h % 360;
    },
    operatorBadge(code, size = '') {
      const c = (code || '???').slice(0, 3).toUpperCase();
      const hue = U.hashHue(c);
      return `<span class="op-badge ${size}" style="--h:${hue}">${U.escape(c)}</span>`;
    },
    squawkInfo(sq) {
      switch (sq) {
        case '7500': return { code: 'HIJACK', level: 'danger' };
        case '7600': return { code: 'RADIO', level: 'danger' };
        case '7700': return { code: 'EMERG', level: 'danger' };
        case '1200': return { code: 'VFR', level: 'info' };
        case '2000': return { code: 'IFR', level: 'info' };
        default: return null;
      }
    },

    /* ---------------------------------------------------------------- */
    /* DOM y utilidades generales                                       */
    /* ---------------------------------------------------------------- */
    $: (sel, root = document) => root.querySelector(sel),
    $$: (sel, root = document) => Array.from(root.querySelectorAll(sel)),
    escape(s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, c =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    },
    debounce(fn, ms) {
      let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
    },
    throttle(fn, ms) {
      let last = 0; return (...a) => { const n = performance.now(); if (n - last >= ms) { last = n; fn(...a); } };
    },
    download(filename, blob) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    },
    store: {
      get(k, def) {
        try { const v = localStorage.getItem('atm.' + k); return v == null ? def : JSON.parse(v); }
        catch (e) { return def; }
      },
      set(k, v) { try { localStorage.setItem('atm.' + k, JSON.stringify(v)); } catch (e) { /* lleno o bloqueado */ } }
    },
    /** Lee una variable CSS del documento. */
    cssVar(name) { return getComputedStyle(document.body).getPropertyValue(name).trim(); },
    /** Color por altitud (escala usada en mapas profesionales). */
    altColor(ft, onGround) {
      if (onGround || ft == null) return '#9aa5a0';
      const stops = [[0, [255, 120, 40]], [4000, [255, 200, 0]], [10000, [120, 255, 60]],
        [20000, [0, 230, 200]], [30000, [40, 160, 255]], [40000, [190, 90, 255]]];
      for (let i = 1; i < stops.length; i++) {
        if (ft <= stops[i][0]) {
          const t = (ft - stops[i - 1][0]) / (stops[i][0] - stops[i - 1][0]);
          const a = stops[i - 1][1], b = stops[i][1];
          return `rgb(${a.map((v, j) => Math.round(v + (b[j] - v) * t)).join(',')})`;
        }
      }
      return 'rgb(190,90,255)';
    }
  };

  ATM.U = U;

  // Respaldo de imágenes que no cargan, sin manejadores onerror en línea (lo exige la CSP)
  document.addEventListener('error', e => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement) || !img.dataset.fallback) return;
    if (img.dataset.fallback === 'flag') {
      const span = document.createElement('span');
      span.className = img.className + ' flag-txt';
      span.textContent = img.alt;
      img.replaceWith(span);
    } else if (img.dataset.fallback === 'parent') {
      img.parentNode && img.parentNode.remove();
    }
  }, true);
})();
