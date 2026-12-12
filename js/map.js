/**
 * map.js — Mapa de tráfico con Leaflet.
 * Capas: aeropuertos (OurAirports), cobertura de la estación, aeronaves con
 * iconos orientados por rumbo, rutas ortodrómicas y ruta del vuelo seleccionado.
 * Al seleccionar un avión el mapa se centra automáticamente sobre él.
 */
(function () {
  'use strict';
  const { U, bus } = ATM;

  const PLANE_SVG = `<svg viewBox="-1.05 -1.05 2.1 2.1" aria-hidden="true"><path d="M0,-1 L0.13,-0.72 L0.13,-0.28 L0.98,0.12 L0.98,0.3 L0.13,0.1 L0.1,0.62 L0.4,0.84 L0.4,0.98 L0,0.88 L-0.4,0.98 L-0.4,0.84 L-0.1,0.62 L-0.13,0.1 L-0.98,0.3 L-0.98,0.12 L-0.13,-0.28 L-0.13,-0.72 Z"/></svg>`;
  const HELI_SVG = `<svg viewBox="-1.1 -1.1 2.2 2.2" aria-hidden="true"><path d="M0,-0.55 C0.3,-0.55 0.32,-0.05 0.18,0.15 L0.06,0.95 L-0.06,0.95 L-0.18,0.15 C-0.32,-0.05 -0.3,-0.55 0,-0.55 Z"/><path class="rotor" d="M-1,0 L1,0 M0,-1 L0,1" stroke-width="0.1"/></svg>`;

  class TrafficMap {
    constructor(el) {
      this.el = el;
      this.markers = new Map();
      this.layersOn = { planes: true, airports: true, routes: ATM.config.get('showRoutes'), range: true };
      this.map = L.map(el, {
        zoomControl: false, preferCanvas: true, worldCopyJump: true,
        attributionControl: true, minZoom: 2, maxZoom: 16, zoomSnap: 0.25
      });
      this.map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
      // Mapa base oscuro de Esri (gratuito, sin clave) + capa de nombres
      const esri = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/';
      L.tileLayer(esri + 'World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', {
        maxNativeZoom: 16, maxZoom: 19,
        attribution: 'Tiles &copy; <a href="https://www.esri.com" target="_blank" rel="noopener">Esri</a> — Esri, HERE, Garmin, &copy; OpenStreetMap'
      }).addTo(this.map);
      L.tileLayer(esri + 'World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}', {
        maxNativeZoom: 16, maxZoom: 19, opacity: 0.85
      }).addTo(this.map);

      this.canvasRenderer = L.canvas({ padding: 0.3 });
      this.airportLayer = L.layerGroup().addTo(this.map);
      this.rangeLayer = L.layerGroup().addTo(this.map);
      this.routeLayer = L.layerGroup().addTo(this.map);
      this.selRouteLayer = L.layerGroup().addTo(this.map);
      this.planeLayer = L.layerGroup().addTo(this.map);

      this._buildAirports();
      this._drawStation();
      this._bindEvents();
      setTimeout(() => this.fitCoverage(false), 50);
    }

    /* ---------------- Aeropuertos ---------------- */
    _buildAirports() {
      const accent = U.cssVar('--accent') || '#00ff66';
      this.airportLayer.clearLayers();
      for (const ap of ATM.api.airports.list) {
        const m = L.circleMarker([ap.lat, ap.lon], {
          renderer: this.canvasRenderer, radius: ap.large ? 4 : 2.6, weight: 1.2,
          color: accent, opacity: ap.large ? 0.9 : 0.55,
          fillColor: '#050505', fillOpacity: 0.9
        });
        m.bindTooltip(`<b>${U.escape(ap.icao)}${ap.iata ? ' / ' + U.escape(ap.iata) : ''}</b><br>${U.escape(ap.name)}`, { className: 'map-tip', direction: 'top', offset: [0, -4] });
        m.on('click', () => this._airportPopup(ap));
        m.addTo(this.airportLayer);
      }
    }
    _airportPopup(ap) {
      const freqs = ATM.api.airports.frequencies(ap.icao);
      const html = `
        <div class="ap-pop">
          <div class="ap-pop-head">${U.flagHTML(ap.country)}<div><b>${U.escape(ap.icao)}${ap.iata ? ' · ' + U.escape(ap.iata) : ''}</b>
          <small>${U.escape(ap.name)}</small></div></div>
          <div class="ap-pop-row"><span>${U.escape(ap.city)}</span><span>${U.fmtNum(ap.elev)} ft</span></div>
          <div class="ap-pop-row"><span>${U.fmtCoord(ap.lat, true)}</span><span>${U.fmtCoord(ap.lon, false)}</span></div>
          ${freqs.length ? `<div class="ap-pop-row"><span>${freqs.length} ${ATM.t('freqs')}</span></div>` : ''}
          <div class="ap-pop-actions">
            <button class="btn btn-sm" data-act="station" data-icao="${ap.icao}"><i class="fa-solid fa-satellite-dish"></i> ${ATM.t('ap_set')}</button>
            <button class="btn btn-sm btn-ghost" data-act="atc" data-icao="${ap.icao}"><i class="fa-solid fa-headset"></i> LiveATC</button>
          </div>
        </div>`;
      L.popup({ className: 'glass-popup', maxWidth: 280 }).setLatLng([ap.lat, ap.lon]).setContent(html).openOn(this.map);
    }

    /* ---------------- Estación y cobertura ---------------- */
    _drawStation() {
      const st = ATM.traffic.station, km = ATM.traffic.radiusKm;
      const accent = U.cssVar('--accent') || '#00ff66';
      this.rangeLayer.clearLayers();
      if (!this.layersOn.range) return;
      L.circle([st.lat, st.lon], {
        radius: km * 1000, color: accent, weight: 1.5, opacity: 0.8, dashArray: '6 6',
        fillColor: accent, fillOpacity: 0.04, interactive: false
      }).addTo(this.rangeLayer);
      [0.2, 0.4, 0.6, 0.8].forEach(f => L.circle([st.lat, st.lon], {
        radius: km * 1000 * f, color: accent, weight: 0.6, opacity: 0.25, fill: false, interactive: false
      }).addTo(this.rangeLayer));
      L.marker([st.lat, st.lon], {
        icon: L.divIcon({ className: 'station-mk', html: '<span class="ring"></span><i class="fa-solid fa-tower-broadcast"></i>', iconSize: [30, 30], iconAnchor: [15, 15] }),
        interactive: false, keyboard: false
      }).addTo(this.rangeLayer);
    }
    fitCoverage(animate = true) {
      const st = ATM.traffic.station, km = ATM.traffic.radiusKm;
      const b = L.latLng(st.lat, st.lon).toBounds(km * 2000);
      this.map.fitBounds(b, { animate, padding: [10, 10] });
    }

    /* ---------------- Aeronaves ---------------- */
    _iconFor(a) {
      const heli = a.category === 'A7' || a.engine === 'H';
      return L.divIcon({
        className: 'ac-mk-wrap',
        html: `<div class="ac-mk">${heli ? HELI_SVG : PLANE_SVG}</div>`,
        iconSize: [22, 22], iconAnchor: [11, 11]
      });
    }
    updateAircraft(list) {
      if (!this.layersOn.planes) return;
      const seen = new Set();
      const sel = ATM.traffic.selected;
      const altColors = ATM.config.get('altColors');
      for (const a of list) {
        const p = a.display || a.fix;
        if (!p) continue;
        seen.add(a.hex);
        let m = this.markers.get(a.hex);
        if (!m) {
          m = L.marker([p.lat, p.lon], { icon: this._iconFor(a), keyboard: false, riseOnHover: true });
          m.on('click', () => ATM.traffic.select(a.hex, { source: 'map' }));
          m.bindTooltip('', { className: 'map-tip', direction: 'top', offset: [0, -10] });
          m.addTo(this.planeLayer);
          this.markers.set(a.hex, m);
        } else m.setLatLng([p.lat, p.lon]);
        const el = m.getElement();
        if (el) {
          const inner = el.firstChild;
          inner.style.transform = `rotate(${(p.track || 0).toFixed(1)}deg)`;
          inner.classList.toggle('sel', a === sel);
          inner.classList.toggle('emerg', a.emergencyActive);
          inner.style.color = altColors && a !== sel && !a.emergencyActive ? U.altColor(a.alt, a.onGround) : '';
        }
        const tip = `<b>${U.escape(a.label)}</b> · ${U.escape(a.modelLabel)}<br>${U.fmtAlt(a.alt, a.onGround)} · ${a.gs != null ? Math.round(a.gs) + ' kt' : '—'}`;
        if (m.getTooltip()) m.setTooltipContent(tip);
        if (a === sel) m.setZIndexOffset(1000); else m.setZIndexOffset(0);
      }
      for (const [hex, m] of this.markers) {
        if (!seen.has(hex)) { this.planeLayer.removeLayer(m); this.markers.delete(hex); }
      }
      this._updateRoutes(list);
    }

    _updateRoutes(list) {
      const now = Date.now();
      const sel = ATM.traffic.selected;
      const accent = U.cssVar('--accent') || '#00ff66';
      // Ruta del seleccionado: origen → posición → destino
      this.selRouteLayer.clearLayers();
      if (sel && (sel.display || sel.fix)) {
        const p = sel.display || sel.fix;
        if (sel.trail.length) {
          L.polyline(sel.trail.map(t => [t.lat, t.lon]).concat([[p.lat, p.lon]]), { color: '#ffffff', weight: 2.5, opacity: 0.9, interactive: false }).addTo(this.selRouteLayer);
        }
        const r = sel.route;
        if (r && this.layersOn.routes) {
          if (r.origin && r.origin.lat != null) {
            L.polyline(U.greatCircle(r.origin.lat, r.origin.lon, p.lat, p.lon), { color: accent, weight: 2, opacity: 0.55, interactive: false }).addTo(this.selRouteLayer);
            this._apLabel(r.origin, 'org');
          }
          if (r.destination && r.destination.lat != null) {
            L.polyline(U.greatCircle(p.lat, p.lon, r.destination.lat, r.destination.lon), { color: '#ffffff', weight: 2, opacity: 0.75, dashArray: '8 8', interactive: false }).addTo(this.selRouteLayer);
            this._apLabel(r.destination, 'dst');
          }
        }
      }
      // Rutas de todo el tráfico (cada 5 s para ahorrar CPU)
      if (now - (this._routesT || 0) < 5000) return;
      this._routesT = now;
      this.routeLayer.clearLayers();
      if (!this.layersOn.routes) return;
      // Con tráfico muy denso solo se dibujan las rutas de los 60 vuelos más cercanos
      const subset = list.length > 60 ? list.slice().sort((x, y) => (x.distance || 0) - (y.distance || 0)).slice(0, 60) : list;
      for (const a of subset) {
        if (a === sel || !a.route || !a.route.destination || a.route.destination.lat == null) continue;
        const p = a.display || a.fix;
        L.polyline(U.greatCircle(p.lat, p.lon, a.route.destination.lat, a.route.destination.lon, 16), {
          renderer: this.canvasRenderer, color: accent, weight: 1, opacity: 0.16, interactive: false
        }).addTo(this.routeLayer);
      }
    }
    _apLabel(ap, cls) {
      L.marker([ap.lat, ap.lon], {
        icon: L.divIcon({ className: 'route-ap ' + cls, html: `<span>${U.escape(ap.iata || ap.icao || '')}</span>`, iconSize: [44, 18], iconAnchor: [22, 9] }),
        interactive: false
      }).addTo(this.selRouteLayer);
    }

    centerOn(a, minZoom = 8) {
      const p = a && (a.display || a.fix);
      if (!p) return;
      this.map.flyTo([p.lat, p.lon], Math.max(this.map.getZoom(), minZoom), { duration: 0.8 });
    }

    setLayer(name, on) {
      this.layersOn[name] = on;
      const map = { planes: this.planeLayer, airports: this.airportLayer, routes: this.routeLayer, range: this.rangeLayer };
      if (name === 'range') { this._drawStation(); return; }
      if (on) map[name].addTo(this.map); else this.map.removeLayer(map[name]);
      if (name === 'routes') { this._routesT = 0; if (!on) this.selRouteLayer.clearLayers(); }
      bus.emit('map:layers', this.layersOn);
    }

    _bindEvents() {
      bus.on('traffic:update', ({ list }) => this.updateAircraft(list));
      bus.on('traffic:select', ({ ac, source }) => { if (ac && source !== 'map-noop') this.centerOn(ac); });
      bus.on('traffic:follow', a => { const p = a.display || a.fix; if (p) this.map.panTo([p.lat, p.lon], { animate: true, duration: 0.9 }); });
      bus.on('traffic:station', () => { this._drawStation(); this.fitCoverage(); });
      bus.on('traffic:radius', () => { this._drawStation(); this.fitCoverage(); });
      bus.on('traffic:mode', () => { this.markers.forEach(m => this.planeLayer.removeLayer(m)); this.markers.clear(); });
      bus.on('config:change', ({ key }) => {
        if (key === 'theme') setTimeout(() => { this._buildAirports(); this._drawStation(); this._routesT = 0; }, 60);
        if (key === 'showRoutes') this.setLayer('routes', ATM.config.get('showRoutes'));
        if (key === 'showAirports') this.setLayer('airports', ATM.config.get('showAirports'));
      });
      // Botones dentro de las ventanas emergentes de aeropuertos
      this.el.addEventListener('click', e => {
        const b = e.target.closest('[data-act]');
        if (!b) return;
        const ap = ATM.api.airports.get(b.dataset.icao);
        if (!ap) return;
        if (b.dataset.act === 'station') {
          ATM.traffic.setStation({ name: `${ap.iata || ap.icao} · ${ap.name}`, icao: ap.icao, lat: ap.lat, lon: ap.lon });
          bus.emit('toast', { msg: ATM.t('t_loc') + ': ' + ap.icao, type: 'ok' });
        } else bus.emit('ui:liveatc', ap.icao);
        this.map.closePopup();
      });
      // Coordenadas del cursor en la barra de estado
      this.map.on('mousemove', U.throttle(e => bus.emit('radar:cursor', { lat: e.latlng.lat, lon: e.latlng.lng, map: true }), 60));
      // Iconos más pequeños con poco zoom para que el tráfico denso se lea mejor
      const zoomClass = () => this.el.classList.toggle('z-low', this.map.getZoom() < 8);
      this.map.on('zoomend', () => { zoomClass(); bus.emit('map:zoom', this.map.getZoom()); });
      zoomClass();
    }

    invalidate() { this.map.invalidateSize({ animate: false }); }
  }

  ATM.TrafficMap = TrafficMap;
})();
