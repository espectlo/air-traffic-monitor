/**
 * radar.js — Pantalla de radar PPI (Plan Position Indicator) con Canvas API.
 *
 * Capas de dibujo:
 *   1. Fondo estático (degradado, anillos de distancia, radiales, bisel graduado):
 *      se pre-renderiza en un canvas fuera de pantalla y solo se rehace al
 *      cambiar la vista (zoom, desplazamiento, tamaño, tema o radio).
 *   2. Ruido digital (textura pre-generada desplazada en cada fotograma).
 *   3. Aeropuertos, estelas, ecos persistentes, vectores de velocidad,
 *      aeronaves, etiquetas y selección.
 *   4. Barrido de antena con degradado cónico.
 *
 * Interacción: rueda = zoom hacia el cursor, arrastre = desplazar, doble clic =
 * centrar (sobre un avión: centrar y seguir), clic = seleccionar, pellizco táctil = zoom.
 */
(function () {
  'use strict';
  const { U, bus } = ATM;

  /* Silueta de avión de reacción (unidad: nariz en y = -1). */
  const JET = new Path2D('M0,-1 L0.13,-0.72 L0.13,-0.28 L0.98,0.12 L0.98,0.3 L0.13,0.1 L0.1,0.62 L0.4,0.84 L0.4,0.98 L0,0.88 L-0.4,0.98 L-0.4,0.84 L-0.1,0.62 L-0.13,0.1 L-0.98,0.3 L-0.98,0.12 L-0.13,-0.28 L-0.13,-0.72 Z');
  /* Avioneta de ala recta. */
  const PROP = new Path2D('M0,-0.95 L0.12,-0.7 L0.12,-0.42 L1,-0.38 L1,-0.18 L0.12,-0.16 L0.08,0.55 L0.42,0.62 L0.42,0.8 L0,0.78 L-0.42,0.8 L-0.42,0.62 L-0.08,0.55 L-0.12,-0.16 L-1,-0.18 L-1,-0.38 L-0.12,-0.42 L-0.12,-0.7 Z');
  /* Helicóptero (fuselaje; el rotor se dibuja aparte). */
  const HELI = new Path2D('M0,-0.55 C0.3,-0.55 0.32,-0.05 0.18,0.15 L0.06,0.95 L-0.06,0.95 L-0.18,0.15 C-0.32,-0.05 -0.3,-0.55 0,-0.55 Z');

  const SIZE_BY_WAKE = { L: 0.78, M: 1, H: 1.22, J: 1.38 };

  class Radar {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.wrap = canvas.parentElement;
      this.zoom = 1;
      this.pan = { x: 0, y: 0 };      // km: centro de la vista respecto a la estación
      this.sweep = 0;                 // rumbo actual de la antena (°)
      this.echo = new Map();          // hex → { hits:[{x,y,t}], last }
      this.screen = [];               // posiciones en pantalla (detección de clic)
      this.hover = null;
      this.dirty = true;
      this.fps = 0; this._frames = 0; this._fpsT = performance.now();
      this._last = performance.now();
      this._noise = this._makeNoise();
      this._blip = null;
      this.readTheme();
      this._bind();
      this._resize();
      new ResizeObserver(() => this._resize()).observe(this.wrap);
      bus.on('config:change', ({ key }) => {
        if (key === 'theme') { this.readTheme(); }
        if (key === 'brightness') this._applyBrightness();
        this.dirty = true;
      });
      ['traffic:station', 'traffic:radius'].forEach(e => bus.on(e, () => { this.echo.clear(); this.resetView(); }));
      bus.on('traffic:select', ({ ac, source }) => {
        if (ac && source !== 'radar') this.ensureVisible(ac);
      });
      this._applyBrightness();
      requestAnimationFrame(t => this._loop(t));
    }

    /* ------------------------------------------------------------ */
    /* Tema y recursos                                              */
    /* ------------------------------------------------------------ */
    readTheme() {
      // El tema se aplica como clase en <body>; leer variables tras el cambio
      requestAnimationFrame(() => {
        this.rgb = U.cssVar('--accent-rgb') || '0,255,102';
        this.accent = `rgb(${this.rgb})`;
        this.accent2 = U.cssVar('--accent-2') || '#00ff99';
        this._blip = this._makeBlip();
        this.dirty = true;
      });
      this.rgb = this.rgb || '0,255,102';
      this.accent = `rgb(${this.rgb})`;
    }
    _applyBrightness() {
      const b = ATM.config.get('brightness') / 100;
      this.canvas.style.filter = b === 1 ? '' : `brightness(${b}) saturate(${0.85 + b * 0.15})`;
    }
    _makeNoise() {
      const c = document.createElement('canvas');
      c.width = c.height = 192;
      const x = c.getContext('2d');
      const img = x.createImageData(192, 192);
      for (let i = 0; i < img.data.length; i += 4) {
        const v = Math.random() * 255;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
        img.data[i + 3] = Math.random() < 0.5 ? Math.random() * 60 : 0;
      }
      x.putImageData(img, 0, 0);
      return c;
    }
    /** Sprite de eco radar (mancha luminosa) para la persistencia. */
    _makeBlip() {
      const c = document.createElement('canvas');
      c.width = c.height = 48;
      const x = c.getContext('2d');
      const g = x.createRadialGradient(24, 24, 0, 24, 24, 24);
      g.addColorStop(0, `rgba(${this.rgb},0.95)`);
      g.addColorStop(0.25, `rgba(${this.rgb},0.45)`);
      g.addColorStop(1, `rgba(${this.rgb},0)`);
      x.fillStyle = g;
      x.fillRect(0, 0, 48, 48);
      return c;
    }

    /* ------------------------------------------------------------ */
    /* Geometría de la vista                                         */
    /* ------------------------------------------------------------ */
    _resize() {
      const r = this.wrap.getBoundingClientRect();
      this.dpr = Math.min(2, window.devicePixelRatio || 1);
      this.W = Math.max(50, r.width); this.H = Math.max(50, r.height);
      this.canvas.width = Math.round(this.W * this.dpr);
      this.canvas.height = Math.round(this.H * this.dpr);
      this.canvas.style.width = this.W + 'px';
      this.canvas.style.height = this.H + 'px';
      this.cx = this.W / 2; this.cy = this.H / 2;
      this.R = Math.max(40, Math.min(this.W, this.H) / 2 - 30);
      this.dirty = true;
    }
    get radiusKm() { return ATM.traffic.radiusKm; }
    get ppk() { return (this.R / this.radiusKm) * this.zoom; } // píxeles por km
    /** km (este, norte respecto a la estación) → pantalla. */
    toScreen(x, y) {
      const k = this.ppk;
      return { x: this.cx + (x - this.pan.x) * k, y: this.cy - (y - this.pan.y) * k };
    }
    toKm(sx, sy) {
      const k = this.ppk;
      return { x: (sx - this.cx) / k + this.pan.x, y: -(sy - this.cy) / k + this.pan.y };
    }
    geoToKm(lat, lon) {
      const s = ATM.traffic.station;
      return U.project(lat, lon, s.lat, s.lon);
    }
    kmToGeo(x, y) {
      const s = ATM.traffic.station;
      return U.unproject(x, y, s.lat, s.lon);
    }
    resetView() { this.zoom = 1; this.pan = { x: 0, y: 0 }; ATM.traffic.setFollow(false); this.dirty = true; this._emitView(); }
    zoomBy(f, sx = this.cx, sy = this.cy) {
      const before = this.toKm(sx, sy);
      this.zoom = U.clamp(this.zoom * f, 0.3, 40);
      const after = this.toKm(sx, sy);
      this.pan.x += before.x - after.x;
      this.pan.y += before.y - after.y;
      this.dirty = true;
      this._emitView();
    }
    centerOnKm(x, y) { this.pan = { x, y }; this.dirty = true; this._emitView(); }
    ensureVisible(ac) {
      const p = ac.display || ac.fix;
      if (!p) return;
      const k = this.geoToKm(p.lat, p.lon);
      const s = this.toScreen(k.x, k.y);
      if (Math.hypot(s.x - this.cx, s.y - this.cy) > this.R * 0.85) this.centerOnKm(k.x, k.y);
    }
    _emitView() { bus.emit('radar:view', { zoom: this.zoom, rangeKm: this.radiusKm / this.zoom }); }

    /* ------------------------------------------------------------ */
    /* Eventos de ratón / táctiles                                   */
    /* ------------------------------------------------------------ */
    _bind() {
      const c = this.canvas;
      const pointers = new Map();
      let drag = null, pinch = null;

      c.addEventListener('wheel', e => {
        e.preventDefault();
        const r = c.getBoundingClientRect();
        this.zoomBy(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
        if (ATM.traffic.following) ATM.traffic.setFollow(false);
      }, { passive: false });

      c.addEventListener('pointerdown', e => {
        c.setPointerCapture(e.pointerId);
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pointers.size === 1) drag = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false };
        if (pointers.size === 2) {
          const [a, b] = [...pointers.values()];
          pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) };
          drag = null;
        }
      });
      c.addEventListener('pointermove', e => {
        const r = c.getBoundingClientRect();
        const sx = e.clientX - r.left, sy = e.clientY - r.top;
        if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pinch && pointers.size === 2) {
          const [a, b] = [...pointers.values()];
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          this.zoomBy(d / pinch.d, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
          pinch.d = d;
          return;
        }
        if (drag) {
          const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
          if (Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy) > 4) drag.moved = true;
          if (drag.moved) {
            this.pan.x -= dx / this.ppk; this.pan.y += dy / this.ppk;
            drag.x = e.clientX; drag.y = e.clientY;
            this.dirty = true;
            c.classList.add('grabbing');
            if (ATM.traffic.following) ATM.traffic.setFollow(false);
          }
          return;
        }
        // Coordenadas del cursor y aeronave bajo el puntero
        const km = this.toKm(sx, sy);
        const g = this.kmToGeo(km.x, km.y);
        bus.emit('radar:cursor', {
          lat: g.lat, lon: g.lon,
          brg: U.norm360(U.toDeg(Math.atan2(km.x, km.y))), rng: Math.hypot(km.x, km.y)
        });
        const hit = this.hitTest(sx, sy);
        if (hit !== this.hover) { this.hover = hit; c.style.cursor = hit ? 'pointer' : ''; }
        bus.emit('radar:hover', hit ? { ac: hit, x: e.clientX, y: e.clientY } : null);
      });
      const end = e => {
        pointers.delete(e.pointerId);
        if (pointers.size < 2) pinch = null;
        if (drag && !drag.moved && e.type === 'pointerup') {
          const r = c.getBoundingClientRect();
          const hit = this.hitTest(e.clientX - r.left, e.clientY - r.top);
          ATM.traffic.select(hit, { source: 'radar' });
        }
        drag = null;
        c.classList.remove('grabbing');
      };
      c.addEventListener('pointerup', end);
      c.addEventListener('pointercancel', end);
      c.addEventListener('pointerleave', () => { this.hover = null; bus.emit('radar:hover', null); bus.emit('radar:cursor', null); });
      c.addEventListener('dblclick', e => {
        const r = c.getBoundingClientRect();
        const sx = e.clientX - r.left, sy = e.clientY - r.top;
        const hit = this.hitTest(sx, sy);
        if (hit) {
          ATM.traffic.select(hit, { source: 'radar' });
          ATM.traffic.setFollow(true);
        } else {
          const km = this.toKm(sx, sy);
          this.centerOnKm(km.x, km.y);
        }
      });
    }

    hitTest(sx, sy) {
      let best = null, bd = 14 * (ATM.config.get('radarScale') || 1);
      for (const p of this.screen) {
        const d = Math.hypot(p.x - sx, p.y - sy);
        if (d < bd) { bd = d; best = p.a; }
      }
      return best;
    }

    /* ------------------------------------------------------------ */
    /* Fondo estático                                                */
    /* ------------------------------------------------------------ */
    _niceStep(v) {
      const steps = [1, 2, 5, 10, 20, 25, 50, 100, 150, 200, 250, 500];
      return steps.find(s => s >= v * 0.85) || 500;
    }

    _buildBackground() {
      const dpr = this.dpr, W = this.W, H = this.H;
      if (!this.bg) this.bg = document.createElement('canvas');
      this.bg.width = this.canvas.width; this.bg.height = this.canvas.height;
      const x = this.bg.getContext('2d');
      x.setTransform(dpr, 0, 0, dpr, 0, 0);
      const rgb = this.rgb, R = this.R, cx = this.cx, cy = this.cy;
      const S = this.toScreen(0, 0); // estación

      // Tubo: fondo con degradado radial
      const g = x.createRadialGradient(cx, cy, 0, cx, cy, R);
      g.addColorStop(0, `rgba(${rgb},0.07)`);
      g.addColorStop(0.7, `rgba(${rgb},0.03)`);
      g.addColorStop(1, 'rgba(0,0,0,0.0)');
      x.fillStyle = '#020403';
      x.beginPath(); x.arc(cx, cy, R, 0, Math.PI * 2); x.fill();
      x.fillStyle = g; x.fill();

      x.save();
      x.beginPath(); x.arc(cx, cy, R, 0, Math.PI * 2); x.clip();

      // Rejilla fina de fondo
      x.strokeStyle = `rgba(${rgb},0.035)`;
      x.lineWidth = 1;
      const grid = 40;
      x.beginPath();
      for (let gx = (cx % grid); gx < W; gx += grid) { x.moveTo(gx, 0); x.lineTo(gx, H); }
      for (let gy = (cy % grid); gy < H; gy += grid) { x.moveTo(0, gy); x.lineTo(W, gy); }
      x.stroke();

      // Anillos de distancia centrados en la estación
      const ppk = this.ppk;
      const step = this._niceStep(this.radiusKm / 5 / this.zoom);
      const farKm = (Math.hypot(S.x - cx, S.y - cy) + R) / ppk;
      x.font = `600 10px ${U.cssVar('--font-mono') || 'monospace'}`;
      x.textAlign = 'left'; x.textBaseline = 'bottom';
      for (let km = step, i = 1; km <= farKm && i < 60; km += step, i++) {
        const rr = km * ppk;
        const major = Math.abs(km - this.radiusKm) < 0.01 || i % 5 === 0;
        x.strokeStyle = `rgba(${rgb},${major ? 0.42 : 0.2})`;
        x.lineWidth = major ? 1.4 : 1;
        x.setLineDash(major ? [] : [2, 4]);
        x.beginPath(); x.arc(S.x, S.y, rr, 0, Math.PI * 2); x.stroke();
        // Etiqueta de distancia a 30° de marcación
        const a = U.toRad(30 - 90);
        const lx = S.x + Math.cos(a) * rr + 3, ly = S.y + Math.sin(a) * rr - 2;
        x.fillStyle = `rgba(${rgb},0.75)`;
        x.fillText(`${km % 1 ? km.toFixed(1) : km} km`, lx, ly);
      }
      x.setLineDash([]);

      // Círculo del radio de detección resaltado
      x.strokeStyle = `rgba(${rgb},0.55)`;
      x.lineWidth = 1.6;
      x.shadowColor = `rgba(${rgb},0.6)`; x.shadowBlur = 8;
      x.beginPath(); x.arc(S.x, S.y, this.radiusKm * ppk, 0, Math.PI * 2); x.stroke();
      x.shadowBlur = 0;

      // Radiales cada 30° (mayores) y 10° (menores)
      const reach = farKm * ppk;
      for (let d = 0; d < 360; d += 10) {
        const a = U.toRad(d - 90);
        const major = d % 30 === 0;
        x.strokeStyle = `rgba(${rgb},${major ? 0.16 : 0.06})`;
        x.lineWidth = 1;
        x.beginPath();
        x.moveTo(S.x + Math.cos(a) * (major ? 6 : step * ppk), S.y + Math.sin(a) * (major ? 6 : step * ppk));
        x.lineTo(S.x + Math.cos(a) * reach, S.y + Math.sin(a) * reach);
        x.stroke();
      }
      x.restore();

      // Bisel graduado (fijo en pantalla)
      x.save();
      x.strokeStyle = `rgba(${rgb},0.65)`;
      x.lineWidth = 1.5;
      x.shadowColor = `rgba(${rgb},0.8)`; x.shadowBlur = 10;
      x.beginPath(); x.arc(cx, cy, R, 0, Math.PI * 2); x.stroke();
      x.shadowBlur = 0;
      x.strokeStyle = `rgba(${rgb},0.25)`;
      x.beginPath(); x.arc(cx, cy, R + 14, 0, Math.PI * 2); x.stroke();
      for (let d = 0; d < 360; d += 2) {
        const a = U.toRad(d - 90);
        const len = d % 30 === 0 ? 10 : d % 10 === 0 ? 7 : 3.5;
        x.strokeStyle = `rgba(${rgb},${d % 10 === 0 ? 0.75 : 0.35})`;
        x.lineWidth = d % 30 === 0 ? 1.6 : 1;
        x.beginPath();
        x.moveTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
        x.lineTo(cx + Math.cos(a) * (R + len), cy + Math.sin(a) * (R + len));
        x.stroke();
      }
      // Números y puntos cardinales
      const lang = ATM.config.get('lang');
      const card = { 0: 'N', 90: 'E', 180: 'S', 270: lang === 'es' ? 'O' : 'W' };
      x.textAlign = 'center'; x.textBaseline = 'middle';
      for (let d = 0; d < 360; d += 30) {
        const a = U.toRad(d - 90);
        const rr = R + 22;
        const tx = cx + Math.cos(a) * rr, ty = cy + Math.sin(a) * rr;
        if (card[d] != null) {
          x.font = `700 15px ${U.cssVar('--font-ui') || 'sans-serif'}`;
          x.fillStyle = '#fff';
          x.shadowColor = `rgba(${rgb},1)`; x.shadowBlur = 12;
          x.fillText(card[d], tx, ty);
          x.shadowBlur = 0;
        } else {
          x.font = `600 9.5px ${U.cssVar('--font-mono') || 'monospace'}`;
          x.fillStyle = `rgba(${rgb},0.8)`;
          x.fillText(U.pad(d, 3), tx, ty);
        }
      }
      x.restore();
      this.dirty = false;
    }

    /* ------------------------------------------------------------ */
    /* Bucle de animación                                            */
    /* ------------------------------------------------------------ */
    _loop(t) {
      const dt = Math.min(0.1, (t - this._last) / 1000);
      this._last = t;
      ATM.traffic.frame();
      // Seguimiento de la aeronave seleccionada
      const sel = ATM.traffic.selected;
      if (ATM.traffic.following && sel && sel.display) {
        const k = this.geoToKm(sel.display.lat, sel.display.lon);
        this.pan.x += (k.x - this.pan.x) * Math.min(1, dt * 4);
        this.pan.y += (k.y - this.pan.y) * Math.min(1, dt * 4);
        this.dirty = true;
      }
      const prevSweep = this.sweep;
      this.sweep = U.norm360(this.sweep + (360 / (ATM.config.get('sweepPeriod') || 4)) * dt);
      try { this._draw(prevSweep, t); } catch (e) { console.error(e); }
      // FPS
      this._frames++;
      if (t - this._fpsT >= 500) {
        this.fps = Math.round((this._frames * 1000) / (t - this._fpsT));
        this._frames = 0; this._fpsT = t;
        bus.emit('radar:fps', this.fps);
      }
      requestAnimationFrame(tt => this._loop(tt));
    }

    _draw(prevSweep, tNow) {
      const ctx = this.ctx, dpr = this.dpr, cfg = ATM.config.data;
      if (this.dirty || !this.bg) this._buildBackground();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      ctx.drawImage(this.bg, 0, 0);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const rgb = this.rgb, R = this.R, cx = this.cx, cy = this.cy;
      const S = this.toScreen(0, 0);
      const now = Date.now();
      const period = (cfg.sweepPeriod || 4) * 1000;
      const scale = cfg.radarScale || 1;

      ctx.save();
      ctx.beginPath(); ctx.arc(cx, cy, R - 0.5, 0, Math.PI * 2); ctx.clip();

      // Ruido digital
      if (cfg.noise) {
        ctx.globalAlpha = 0.09;
        const pat = ctx.createPattern(this._noise, 'repeat');
        const ox = Math.random() * 192, oy = Math.random() * 192;
        ctx.translate(ox, oy);
        ctx.fillStyle = pat;
        ctx.fillRect(-ox, -oy, this.W, this.H);
        ctx.translate(-ox, -oy);
        ctx.globalAlpha = 1;
      }

      // Aeropuertos
      if (cfg.showAirports) this._drawAirports(ctx);

      // Estación (antena)
      ctx.strokeStyle = `rgba(${rgb},0.9)`;
      ctx.fillStyle = `rgba(${rgb},0.25)`;
      ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(S.x, S.y, 4, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.arc(S.x, S.y, 9, 0, Math.PI * 2); ctx.stroke();

      // Barrido: detección de aeronaves cruzadas por la antena
      const list = ATM.traffic.list();
      const crossed = (b) => {
        const a0 = prevSweep, a1 = this.sweep;
        return a1 >= a0 ? (b > a0 && b <= a1) : (b > a0 || b <= a1);
      };

      // Estelas
      if (cfg.showTrails) {
        ctx.lineWidth = 1.3 * scale;
        ctx.lineCap = 'round';
        for (const a of list) {
          if (a.trail.length < 1 || !a.display) continue;
          const pts = a.trail.map(p => { const k = this.geoToKm(p.lat, p.lon); return this.toScreen(k.x, k.y); });
          const k = this.geoToKm(a.display.lat, a.display.lon);
          pts.push(this.toScreen(k.x, k.y));
          const n = pts.length;
          const col = cfg.altColors ? U.altColor(a.alt, a.onGround).replace('rgb', 'rgba').replace(')', ',') : `rgba(${rgb},`;
          const maxA = a === ATM.traffic.selected ? 0.85 : 0.45;
          // Cuatro tramos con opacidad creciente (más barato que segmento a segmento)
          const bands = Math.min(4, n - 1);
          for (let b = 0; b < bands; b++) {
            const i0 = Math.floor((b * (n - 1)) / bands), i1 = Math.floor(((b + 1) * (n - 1)) / bands);
            ctx.strokeStyle = col + (((b + 1) / bands) * maxA).toFixed(3) + ')';
            ctx.beginPath(); ctx.moveTo(pts[i0].x, pts[i0].y);
            for (let i = i0 + 1; i <= i1; i++) ctx.lineTo(pts[i].x, pts[i].y);
            ctx.stroke();
          }
        }
      }

      // Aeronaves
      this.screen.length = 0;
      const sel = ATM.traffic.selected, hov = this.hover;
      const showLabels = cfg.showLabels;
      const compact = list.length > 160;
      const placed = []; // rectángulos de etiquetas ya dibujadas
      // Dibujar primero las prioritarias para que reserven su espacio
      list.sort((x, y) => (y === sel || y.emergencyActive ? 1 : 0) - (x === sel || x.emergencyActive ? 1 : 0));
      ctx.font = `600 ${10.5 * scale}px ${U.cssVar('--font-mono') || 'monospace'}`;
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';

      for (const a of list) {
        const pos = a.display;
        if (!pos) continue;
        const km = this.geoToKm(pos.lat, pos.lon);
        const p = this.toScreen(km.x, km.y);
        if (Math.hypot(p.x - cx, p.y - cy) > R + 20) continue;

        // Eco: registrar paso de la antena
        let e = this.echo.get(a.hex);
        if (!e) { e = { hits: [], last: 0 }; this.echo.set(a.hex, e); }
        if (crossed(U.norm360(U.toDeg(Math.atan2(km.x, km.y))))) {
          e.hits.push({ x: km.x, y: km.y, t: now });
          if (e.hits.length > 4) e.hits.shift();
          e.last = now;
        }
        const since = now - e.last;
        const lum = e.last ? 0.5 + 0.5 * Math.exp(-since / (period * 0.55)) : 0.75;

        // Persistencia de eco (manchas residuales que se desvanecen)
        if (cfg.echo && this._blip) {
          for (const h of e.hits) {
            const age = (now - h.t) / (period * 2.6);
            if (age >= 1) continue;
            const hp = this.toScreen(h.x, h.y);
            const s = 22 * scale;
            ctx.globalAlpha = (1 - age) * (1 - age) * 0.55;
            ctx.drawImage(this._blip, hp.x - s / 2, hp.y - s / 2, s, s);
          }
          ctx.globalAlpha = 1;
        }

        const isSel = a === sel, isHov = a === hov;
        const emerg = a.emergencyActive;
        const color = emerg ? '#ff3b5c' : isSel ? '#ffffff' : cfg.altColors ? U.altColor(a.alt, a.onGround) : this.accent;

        // Vector de velocidad (posición estimada a 60 s)
        if (!a.onGround && a.gs > 30) {
          const vk = (a.gs * U.KT_TO_KMH) / 60;
          const tr = U.toRad(pos.track);
          const v = this.toScreen(km.x + Math.sin(tr) * vk, km.y + Math.cos(tr) * vk);
          ctx.strokeStyle = emerg ? 'rgba(255,59,92,0.7)' : isSel ? 'rgba(255,255,255,0.7)' : `rgba(${rgb},${0.25 + 0.3 * lum})`;
          ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(v.x, v.y); ctx.stroke();
        }

        // Destello al cruzar el barrido
        if (since < 450) {
          const f = since / 450;
          ctx.strokeStyle = `rgba(${emerg ? '255,59,92' : rgb},${(1 - f) * 0.9})`;
          ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.arc(p.x, p.y, (5 + f * 14) * scale, 0, Math.PI * 2); ctx.stroke();
          if (this._blip) {
            ctx.globalAlpha = (1 - f) * 0.9;
            const s = 34 * scale;
            ctx.drawImage(this._blip, p.x - s / 2, p.y - s / 2, s, s);
            ctx.globalAlpha = 1;
          }
        }

        // Icono orientado según el rumbo
        const size = 7.5 * scale * (SIZE_BY_WAKE[a.wake] || (a.category === 'A5' ? 1.22 : a.category === 'A1' ? 0.8 : 1));
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(U.toRad(pos.track || 0));
        ctx.scale(size, size);
        ctx.globalAlpha = isSel || isHov || emerg ? 1 : lum;
        if (isSel || isHov || emerg || since < 300) { ctx.shadowColor = color; ctx.shadowBlur = 14; }
        ctx.fillStyle = color;
        const heli = a.category === 'A7' || a.engine === 'H';
        ctx.fill(heli ? HELI : (a.engine === 'P' || a.category === 'A1') ? PROP : JET);
        if (heli) {
          ctx.strokeStyle = color; ctx.lineWidth = 0.12;
          const r = (now / 90) % (Math.PI * 2);
          ctx.rotate(r);
          ctx.beginPath(); ctx.moveTo(-1.1, 0); ctx.lineTo(1.1, 0); ctx.moveTo(0, -1.1); ctx.lineTo(0, 1.1); ctx.stroke();
        }
        ctx.restore();
        ctx.globalAlpha = 1;
        ctx.shadowBlur = 0;

        // Selección y cursor
        if (isSel) this._drawSelection(ctx, p, now, size);
        else if (isHov) {
          ctx.strokeStyle = `rgba(${rgb},0.9)`; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.arc(p.x, p.y, size + 7, 0, Math.PI * 2); ctx.stroke();
        }

        // Bloque de datos (estilo consola ATC)
        // En tierra solo se etiqueta con zoom alto (evita amontonamiento en el aeropuerto)
        const groundHidden = a.onGround && this.zoom < 3;
        const forced = isSel || isHov || emerg;
        const ox = 12 * scale, oy = -12 * scale;
        let showThis = forced || (showLabels && !groundHidden);
        if (showThis) {
          // Antisolapamiento: si el bloque de datos tapa otro ya dibujado, se omite
          const lines = compact && !forced ? 1 : emerg ? 3 : 2;
          const box = { x: p.x + ox, y: p.y + oy - 10 * scale, w: Math.max(a.label.length, 9) * 6.4 * scale + 4, h: lines * 11.5 * scale + 2 };
          if (!forced && placed.some(b => box.x < b.x + b.w && box.x + box.w > b.x && box.y < b.y + b.h && box.y + box.h > b.y)) showThis = false;
          else placed.push(box);
        }
        if (showThis) {
          ctx.strokeStyle = `rgba(${emerg ? '255,59,92' : rgb},0.45)`;
          ctx.lineWidth = 0.8;
          ctx.beginPath(); ctx.moveTo(p.x + 4, p.y - 4); ctx.lineTo(p.x + ox, p.y + oy + 3); ctx.stroke();
          ctx.globalAlpha = isSel || isHov || emerg ? 1 : 0.55 + 0.45 * lum;
          ctx.fillStyle = emerg ? '#ff6b84' : isSel ? '#ffffff' : color;
          ctx.fillText(a.label, p.x + ox + 2, p.y + oy);
          if (!compact || isSel || isHov) {
            const arrow = a.vr > 300 ? '↑' : a.vr < -300 ? '↓' : ' ';
            const fl = a.onGround ? 'GND' : U.fmtFL(pos.alt != null ? pos.alt : a.alt).replace('FL', '');
            ctx.fillStyle = emerg ? '#ff9db0' : `rgba(${isSel ? '255,255,255' : '220,255,235'},0.8)`;
            ctx.fillText(`${fl}${arrow} ${a.gs != null ? Math.round(a.gs) : '---'}`, p.x + ox + 2, p.y + oy + 11.5 * scale);
            if (emerg) { ctx.fillStyle = '#ff3b5c'; ctx.fillText(a.squawk || 'EMERG', p.x + ox + 2, p.y + oy + 23 * scale); }
          }
          ctx.globalAlpha = 1;
        }
        this.screen.push({ a, x: p.x, y: p.y });
      }

      // Ruta de la aeronave seleccionada hacia su destino
      if (sel && sel.display && cfg.showRoutes && sel.route && sel.route.destination && sel.route.destination.lat != null) {
        const d = sel.route.destination;
        const k0 = this.geoToKm(sel.display.lat, sel.display.lon);
        const kd = this.geoToKm(d.lat, d.lon);
        const p0 = this.toScreen(k0.x, k0.y), p1 = this.toScreen(kd.x, kd.y);
        ctx.setLineDash([6, 6]);
        ctx.lineDashOffset = -now / 60;
        ctx.strokeStyle = 'rgba(255,255,255,0.5)';
        ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke();
        ctx.setLineDash([]);
      }

      // Barrido con degradado cónico
      this._drawSweep(ctx, S);
      ctx.restore();

      // Limpiar ecos de aeronaves que ya no existen
      if (this.echo.size > list.length + 50) {
        const live = new Set(list.map(a => a.hex));
        for (const k of this.echo.keys()) if (!live.has(k)) this.echo.delete(k);
      }
    }

    _drawSweep(ctx, S) {
      const rgb = this.rgb;
      const reach = Math.hypot(S.x - this.cx, S.y - this.cy) + this.R;
      const ang = U.toRad(this.sweep - 90);
      const trail = U.toRad(70);
      if (ctx.createConicGradient) {
        const g = ctx.createConicGradient(ang - trail, S.x, S.y);
        const f = trail / (Math.PI * 2);
        g.addColorStop(0, `rgba(${rgb},0)`);
        g.addColorStop(f * 0.6, `rgba(${rgb},0.06)`);
        g.addColorStop(f * 0.97, `rgba(${rgb},0.26)`);
        g.addColorStop(f, `rgba(${rgb},0.34)`);
        g.addColorStop(Math.min(1, f + 0.0005), `rgba(${rgb},0)`);
        g.addColorStop(1, `rgba(${rgb},0)`);
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.moveTo(S.x, S.y); ctx.arc(S.x, S.y, reach, ang - trail, ang + 0.01); ctx.closePath(); ctx.fill();
      } else {
        // Alternativa para navegadores sin degradado cónico
        for (let i = 0; i < 24; i++) {
          const a0 = ang - trail * (1 - i / 24), a1 = ang - trail * (1 - (i + 1) / 24);
          ctx.fillStyle = `rgba(${rgb},${(i / 24) ** 2 * 0.3})`;
          ctx.beginPath(); ctx.moveTo(S.x, S.y); ctx.arc(S.x, S.y, reach, a0, a1 + 0.002); ctx.closePath(); ctx.fill();
        }
      }
      // Línea de barrido brillante
      ctx.strokeStyle = `rgba(${rgb},0.95)`;
      ctx.shadowColor = `rgba(${rgb},1)`; ctx.shadowBlur = 12;
      ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.moveTo(S.x, S.y);
      ctx.lineTo(S.x + Math.cos(ang) * reach, S.y + Math.sin(ang) * reach); ctx.stroke();
      ctx.shadowBlur = 0;
    }

    _drawSelection(ctx, p, now, size) {
      const r = size + 9;
      const rot = (now / 1400) % (Math.PI * 2);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.strokeStyle = '#ffffff';
      ctx.shadowColor = `rgba(${this.rgb},1)`; ctx.shadowBlur = 10;
      ctx.lineWidth = 1.4;
      ctx.rotate(rot);
      for (let i = 0; i < 4; i++) {
        ctx.beginPath(); ctx.arc(0, 0, r, i * Math.PI / 2 + 0.25, i * Math.PI / 2 + 1.3); ctx.stroke();
      }
      ctx.rotate(-rot);
      const pulse = (now % 1600) / 1600;
      ctx.strokeStyle = `rgba(${this.rgb},${1 - pulse})`;
      ctx.beginPath(); ctx.arc(0, 0, r + pulse * 16, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }

    _drawAirports(ctx) {
      const st = ATM.traffic.station;
      const reachKm = (Math.hypot(this.toScreen(0, 0).x - this.cx, this.toScreen(0, 0).y - this.cy) + this.R) / this.ppk;
      const key = `${st.lat},${st.lon},${Math.round(reachKm / 10)}`;
      if (this._apKey !== key) {
        this._apKey = key;
        this._aps = ATM.api.airports.within(st.lat, st.lon, Math.min(1200, reachKm));
      }
      const rgb = this.rgb;
      ctx.font = `600 ${9.5 * (ATM.config.get('radarScale') || 1)}px ${U.cssVar('--font-mono') || 'monospace'}`;
      ctx.textAlign = 'left';
      const many = this._aps.length > 40 && this.zoom < 2;
      for (const ap of this._aps) {
        if (many && !ap.large) continue;
        const k = this.geoToKm(ap.lat, ap.lon);
        const p = this.toScreen(k.x, k.y);
        if (Math.hypot(p.x - this.cx, p.y - this.cy) > this.R) continue;
        const s = ap.large ? 4.5 : 3;
        ctx.strokeStyle = `rgba(${rgb},${ap.large ? 0.85 : 0.5})`;
        ctx.lineWidth = 1.1;
        ctx.strokeRect(p.x - s, p.y - s, s * 2, s * 2);
        if (ap.large) { ctx.beginPath(); ctx.moveTo(p.x - s - 3, p.y); ctx.lineTo(p.x + s + 3, p.y); ctx.stroke(); }
        ctx.fillStyle = `rgba(${rgb},${ap.large ? 0.8 : 0.45})`;
        ctx.fillText(ap.icao, p.x + s + 4, p.y + 3.5);
      }
      ctx.textAlign = 'left';
    }

    /** Captura PNG del radar con marca de agua. */
    capture() {
      return new Promise(resolve => {
        const c = document.createElement('canvas');
        c.width = this.canvas.width; c.height = this.canvas.height;
        const x = c.getContext('2d');
        x.fillStyle = '#050505'; x.fillRect(0, 0, c.width, c.height);
        x.drawImage(this.canvas, 0, 0);
        x.scale(this.dpr, this.dpr);
        x.font = `700 14px ${U.cssVar('--font-ui') || 'sans-serif'}`;
        x.fillStyle = this.accent;
        x.fillText('AIR TRAFFIC MONITOR', 14, 24);
        x.font = `500 11px ${U.cssVar('--font-mono') || 'monospace'}`;
        x.fillStyle = 'rgba(255,255,255,0.8)';
        const st = ATM.traffic.station;
        x.fillText(`${st.name}  ${U.fmtCoord(st.lat, true)} ${U.fmtCoord(st.lon, false)}`, 14, 42);
        x.fillText(`${U.fmtDateUTC()} ${U.fmtUTC()} UTC · ${ATM.traffic.stats.total || 0} ${ATM.t('sb_flights')} · R ${ATM.traffic.radiusKm} km`, 14, 58);
        c.toBlob(resolve, 'image/png');
      });
    }
  }

  ATM.Radar = Radar;
})();
