/**
 * ui.js — Capa de interfaz: encabezado, dashboard, barra lateral, panel de
 * estación, tabla de tráfico, detalle de vuelo, tarjeta flotante, tooltip,
 * pestañas (ubicación, aeropuertos, configuración, acerca de), barra de estado,
 * notificaciones, exportación CSV, captura, pantalla completa y atajos.
 */
(function () {
  'use strict';
  const { U, bus } = ATM;
  const $ = U.$, $$ = U.$$;
  const t = k => ATM.t(k);

  const RADII = [50, 100, 150, 250, 500];
  const STATUS_ICON = {
    ground: 'fa-square-parking', taxi: 'fa-road', takeoff: 'fa-plane-departure', climb: 'fa-arrow-trend-up',
    cruise: 'fa-plane', level: 'fa-arrow-right-long', descent: 'fa-arrow-trend-down',
    approach: 'fa-plane-arrival', emergency: 'fa-triangle-exclamation'
  };
  const PRESETS = ['MMMX', 'MMGL', 'MMMY', 'MMUN', 'MMTJ', 'KLAX', 'KJFK', 'KATL', 'KORD', 'CYYZ',
    'EGLL', 'LEMD', 'LFPG', 'EDDF', 'OMDB', 'RJTT', 'SBGR', 'SCEL'];

  /* ------------------------------------------------------------------ */
  /* Valores formateados de una aeronave (compartidos por todos los paneles) */
  /* ------------------------------------------------------------------ */
  function fields(a) {
    const p = a.display || a.fix || {};
    const r = a.route || {};
    const ap = x => x ? `${x.iata || x.icao || ''}${x.city ? ' · ' + x.city : ''}` : t('unknown');
    const vr = a.onGround ? 0 : Math.round((a.vr || 0) / 10) * 10;
    const src = { adsb: 'ADS-B', mlat: 'MLAT', tisb: 'TIS-B', adsr: 'ADS-R', modes: 'Mode S', asterix: 'ASTERIX', flarm: 'FLARM' }[a.srcType] || 'ADS-B';
    return {
      callsign: a.callsign || '—',
      icao24: a.icao24,
      hex: `0x${a.icao24} / ${parseInt(a.hex, 16).toString(8).padStart(8, '0')}`,
      reg: a.reg || '—',
      model: a.modelLabel,
      manufacturer: a.manufacturer || '—',
      operator: a.operator || (a.operatorCode === 'GA' ? t('private_op') : '—'),
      country: a.country ? U.countryName(a.country) : '—',
      origin: r.origin ? ap(r.origin) : '—',
      destination: r.destination ? ap(r.destination) : '—',
      altitude: U.fmtAlt(p.alt != null ? p.alt : a.alt, a.onGround) + (a.onGround ? '' : ` · ${U.fmtFL(p.alt != null ? p.alt : a.alt)}`),
      speed: a.gs != null ? `${Math.round(a.gs)} kt · ${U.fmtNum(a.gs * U.KT_TO_KMH)} km/h` : '—',
      vrate: `${vr > 0 ? '+' : ''}${U.fmtNum(vr)} ft/min`,
      heading: a.track != null ? `${U.pad(Math.round(U.norm360(p.track != null ? p.track : a.track)), 3)}°` : '—',
      lat: U.fmtCoord(p.lat, true),
      lon: U.fmtCoord(p.lon, false),
      distance: a.distance != null ? `${U.fmtNum(a.distance, 1)} km · ${U.fmtNum(a.distance / U.NM_TO_KM, 1)} NM` : '—',
      bearing: a.bearing != null ? `${U.pad(Math.round(a.bearing), 3)}°` : '—',
      eta: a.eta ? `${U.fmtUTC(a.eta, false)} UTC` : '—',
      remaining: a.distToDest != null ? `${U.fmtNum(a.distToDest)} km · ${U.fmtDuration(a.distToDest / (a.gs * U.KT_TO_KMH) * 60)}` : '—',
      squawk: a.squawk || '—',
      status: t('st_' + (a.status || 'level')),
      category: a.category || '—',
      wake: a.wake ? { L: 'Light', M: 'Medium', H: 'Heavy', J: 'Super' }[a.wake] : '—',
      source: `${src}${a.simulated ? ' · SIM' : (ATM.api.status.provider ? ' · ' + ATM.api.status.provider : '')}`,
      seen: a.lastUpdate ? U.fmtAgo((Date.now() - a.lastUpdate) / 1000) : '—',
      flightIata: a.flightIata || (r.iata || '—')
    };
  }

  class UI {
    constructor({ radar, map, liveatc, search }) {
      this.radar = radar; this.map = map; this.liveatc = liveatc; this.search = search;
      this.sort = { key: 'dist', dir: 1 };
      this.rows = new Map();
      this.filter = '';
      this.lastList = [];
      this.cursorText = '—';
    }

    init() {
      this._header();
      this._sidebar();
      this._tabs();
      this._station();
      this._table();
      this._detail();
      this._location();
      this._airports();
      this._config();
      this._about();
      this._mapCtrl();
      this._keyboard();
      this._events();
      this.applyTheme();
      this.applyLang();
      this._clock();
      setInterval(() => this._clock(), 1000);
      setInterval(() => this._memory(), 2000);
      this.renderDetail();
    }

    /* ================================================================ */
    /* Encabezado, reloj y estado                                       */
    /* ================================================================ */
    _header() {
      $('#langBtn').addEventListener('click', () => ATM.config.set('lang', ATM.config.get('lang') === 'es' ? 'en' : 'es'));
      $$('.appVersion').forEach(e => { e.textContent = ATM.VERSION; });
    }

    _clock() {
      const d = new Date();
      $('#clockUtc').textContent = U.fmtUTC(d);
      const lang = ATM.config.get('lang') === 'en' ? 'en-US' : 'es-MX';
      $('#clockDate').textContent = d.toLocaleDateString(lang, { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).toUpperCase();
      $('#dUtc').textContent = U.fmtUTC(d);
      $('#dLocal').textContent = U.fmtLocal(d);
      try {
        const tz = Intl.DateTimeFormat(lang, { timeZoneName: 'short' }).formatToParts(d).find(p => p.type === 'timeZoneName');
        $('#dLocalSub').textContent = tz ? tz.value : '';
      } catch (e) { /* */ }
      $('#stUtc').textContent = U.fmtUTC(d);
      $('#stDate').textContent = U.fmtDateUTC(d);
      $('#sbUtc').textContent = U.fmtUTC(d);
      const tr = ATM.traffic;
      $('#stLastUpd').textContent = tr.lastFetch ? U.fmtAgo((Date.now() - tr.lastFetch) / 1000) : '—';
      this._statusCards();
    }

    _memory() {
      const m = performance.memory;
      $('#sbMem').textContent = m ? U.fmtBytes(m.usedJSHeapSize) : 'N/D';
    }

    /** Indicadores de servidor, conexión, API y ADS-B. */
    _statusCards() {
      const s = ATM.api.status, mode = ATM.traffic.mode;
      const real = mode === 'real';
      // Modo
      const chipMode = $('#chipMode');
      chipMode.className = 'status-chip ' + (real ? 'ok' : 'warn');
      $('#modeText').textContent = real ? t('mode_real') : t('mode_sim');
      chipMode.title = real ? s.provider || '' : t('t_sim_hint');
      $('#hudMode').textContent = real ? (s.provider || 'ADS-B') : t('mode_sim');
      // Servidor
      const srvOk = s.server === 'online';
      $('#chipServer').className = 'status-chip ' + (srvOk ? 'ok' : 'warn');
      $('#serverText').textContent = srvOk ? t('local_server') : t('no_server');
      $('#dServer').textContent = srvOk ? t('online') : t('no_server');
      $('#dServerSub').textContent = srvOk ? location.host : (location.protocol === 'file:' ? 'file://' : location.host);
      $('[data-card="server"]').dataset.state = srvOk ? 'ok' : 'warn';
      // Conexión
      const online = navigator.onLine;
      $('#chipConn').className = 'status-chip ' + (online ? 'ok' : 'err');
      $('#connText').textContent = online ? (s.latency != null && real ? `${s.latency} ms` : t('online')) : t('offline');
      $('#sbConnVal').textContent = online ? (real ? `${t('online')} · ${s.latency || '—'} ms` : t('online')) : t('offline');
      $('#sbConn').className = 'sb-item ' + (online ? 'ok' : 'err');
      // API
      const apiState = s.api === 'ok' ? 'ok' : s.api === 'error' ? 'err' : 'idle';
      $('#dApi').textContent = s.api === 'ok' ? `OK · ${s.latency} ms` : s.api === 'error' ? 'Error' : (mode === 'sim' ? 'SIM' : '—');
      $('#dApiSub').textContent = s.api === 'error' ? (s.lastError || '').slice(0, 40) : (s.provider || (srvOk ? 'proxy' : '—'));
      $('[data-card="api"]').dataset.state = apiState === 'idle' && mode === 'sim' ? 'warn' : apiState;
      // ADS-B
      const age = ATM.traffic.lastFetch ? (Date.now() - ATM.traffic.lastFetch) / 1000 : null;
      const adsbTxt = real ? (age != null && age < 30 ? 'Activo' : 'Degradado') : 'Simulado';
      const adsbTxtEn = real ? (age != null && age < 30 ? 'Active' : 'Degraded') : 'Simulated';
      const lbl = ATM.config.get('lang') === 'en' ? adsbTxtEn : adsbTxt;
      $('#dAdsb').textContent = lbl;
      $('#dAdsbSub').textContent = real ? `${s.provider || ''} · ${U.fmtAgo(age)}` : 'Simulator 1 Hz';
      $('[data-card="adsb"]').dataset.state = real ? (age < 30 ? 'ok' : 'warn') : 'warn';
      const stAdsb = $('#stAdsb');
      stAdsb.textContent = lbl;
      stAdsb.className = real ? 'ok' : 'warn';
      $('#stSource').textContent = real ? (s.provider || '—') : t('mode_sim');
      // LiveATC
      const lv = this.liveatc;
      if (lv.playing) {
        $('#dAtc').textContent = t('connected');
        $('#dAtcSub').textContent = `${lv.playing.icao} ${lv.playing.type} ${lv.playing.mhz.toFixed(3)}`;
        $('[data-card="liveatc"]').dataset.state = 'ok';
      } else {
        const n = lv.list ? lv.list.filter(f => f.real).length : 0;
        $('#dAtc').textContent = `${lv.icao || '—'} · ${n}`;
        $('#dAtcSub').textContent = t('freqs');
        $('[data-card="liveatc"]').dataset.state = 'idle';
      }
    }

    /* ================================================================ */
    /* Barra lateral                                                     */
    /* ================================================================ */
    _sidebar() {
      const tip = $('#sbTip');
      $$('#sidebar .sb-btn').forEach(b => {
        b.addEventListener('mouseenter', () => {
          if (b.closest('.sb-radius.open')) return;
          const r = b.getBoundingClientRect();
          tip.textContent = b.dataset.tip || '';
          const side = window.innerWidth < 900;
          tip.style.left = (side ? r.left + r.width / 2 : r.right + 12) + 'px';
          tip.style.top = (side ? r.top - 34 : r.top + r.height / 2 - 14) + 'px';
          tip.classList.toggle('above', side);
          tip.classList.add('show');
        });
        b.addEventListener('mouseleave', () => tip.classList.remove('show'));
        b.addEventListener('click', () => { tip.classList.remove('show'); this.action(b.dataset.action, b); });
      });
      // Deslizador del radio de detección
      const slider = $('#radiusSlider');
      const sync = () => {
        const km = ATM.config.get('radiusKm');
        slider.value = Math.max(0, RADII.indexOf(km));
        $('#radiusVal').textContent = km + ' km';
      };
      slider.addEventListener('input', () => {
        const km = RADII[+slider.value];
        $('#radiusVal').textContent = km + ' km';
      });
      slider.addEventListener('change', () => this.setRadius(RADII[+slider.value]));
      document.addEventListener('pointerdown', e => {
        if (!e.target.closest('#sbRadius')) $('#sbRadius').classList.remove('open');
      });
      bus.on('config:change', ({ key }) => { if (key === 'radiusKm') sync(); });
      sync();
    }

    setRadius(km) {
      ATM.config.set('radiusKm', km);
      if (km > 463 && ATM.traffic.mode === 'real') bus.emit('toast', { msg: t('t_radius_cap'), type: 'info' });
    }

    action(name) {
      const setActive = n => $$('#sidebar .sb-btn').forEach(b => b.classList.toggle('active', b.dataset.action === n));
      switch (name) {
        case 'radar': this.closeDrawer(); this.closeCard(); setActive('radar'); break;
        case 'info':
          if (ATM.traffic.selected) this.openModal(ATM.traffic.selected);
          else bus.emit('toast', { msg: t('select_flight'), type: 'info' });
          break;
        case 'search-airport': this.openTab('search'); this.search.focus('airport'); break;
        case 'search-city': this.openTab('search'); this.search.focus('city'); break;
        case 'search-callsign': this.openTab('search'); this.search.focus('callsign'); break;
        case 'search-reg': this.openTab('search'); this.search.focus('reg'); break;
        case 'search-icao': this.openTab('search'); this.search.focus('icao'); break;
        case 'radius': $('#sbRadius').classList.toggle('open'); break;
        case 'liveatc': this.openTab('liveatc'); break;
        case 'config': this.openTab('config'); break;
        case 'csv': this.exportCSV(); break;
        case 'capture': this.capture(); break;
        case 'map':
          ATM.config.set('mapVisible', !ATM.config.get('mapVisible'));
          this._applyLayout();
          break;
        case 'station':
          // En pantallas medianas el panel es flotante; en grandes se pliega la columna
          if (window.innerWidth <= 1100) document.body.classList.toggle('station-open');
          else document.body.classList.toggle('no-station');
          setTimeout(() => this.map.invalidate(), 350);
          break;
        case 'fullscreen': this.toggleFullscreen(); break;
      }
    }

    _applyLayout() {
      document.body.classList.toggle('no-map', !ATM.config.get('mapVisible'));
      $('[data-action="map"]').classList.toggle('on', ATM.config.get('mapVisible'));
      setTimeout(() => this.map.invalidate(), 350);
    }

    toggleFullscreen() {
      if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => { /* */ });
      else document.exitFullscreen();
    }

    /* ================================================================ */
    /* Pestañas y cajón                                                  */
    /* ================================================================ */
    _tabs() {
      $$('#tabs .tab').forEach(tb => tb.addEventListener('click', () => {
        if (tb.classList.contains('active')) this.closeDrawer(); else this.openTab(tb.dataset.tab);
      }));
      $('#drawerClose').addEventListener('click', () => this.closeDrawer());
      window.addEventListener('resize', U.debounce(() => this._ink(), 100));
    }
    openTab(name) {
      $$('#tabs .tab').forEach(tb => tb.classList.toggle('active', tb.dataset.tab === name));
      $$('#drawer .pane').forEach(p => p.classList.toggle('active', p.dataset.pane === name));
      $('#drawer').classList.add('open');
      this.closeCard();
      this._ink();
      if (name === 'airports') this.renderAirports();
      if (name === 'location') this.renderLocation();
      if (name === 'search') this.search.run();
    }
    closeDrawer() {
      $('#drawer').classList.remove('open');
      $$('#tabs .tab').forEach(tb => tb.classList.remove('active'));
      this._ink();
    }
    _ink() {
      const a = $('#tabs .tab.active'), ink = $('#tabInk');
      if (!a) { ink.style.opacity = 0; return; }
      ink.style.opacity = 1;
      ink.style.left = a.offsetLeft + 'px';
      ink.style.width = a.offsetWidth + 'px';
    }

    /* ================================================================ */
    /* Panel de estación                                                 */
    /* ================================================================ */
    _station() {
      $('#refreshBtn').addEventListener('click', () => {
        bus.emit('toast', { msg: t('t_refresh'), type: 'info' });
        ATM.traffic.refresh(true);
      });
      $('#locDisplay').addEventListener('click', () => this.openTab('location'));
      $('#altBars').innerHTML = '<i></i>'.repeat(7);
      this.renderStation();
    }
    renderStation() {
      const st = ATM.traffic.station;
      $('#stName').textContent = st.name;
      $('#stLat').textContent = U.fmtCoord(st.lat, true);
      $('#stLon').textContent = U.fmtCoord(st.lon, false);
      $('#stRadius').textContent = `${ATM.traffic.radiusKm} km`;
      $('#dCoverage').textContent = `${ATM.traffic.radiusKm} km`;
      $('#dCoverageSub').textContent = `${U.fmtNum(Math.PI * ATM.traffic.radiusKm ** 2)} km²`;
      $('#hudRange').textContent = `${U.fmtNum(ATM.traffic.radiusKm / this.radar.zoom, 0)} km`;
      const aps = ATM.api.airports.within(st.lat, st.lon, ATM.traffic.radiusKm);
      $('#dAirports').textContent = aps.length;
    }
    _updateStats(stats) {
      const set = (id, v) => { const e = $(id); if (e.textContent !== String(v)) { e.textContent = v; e.classList.remove('bump'); void e.offsetWidth; e.classList.add('bump'); } };
      set('#stCount', stats.total);
      set('#stClimb', stats.climb);
      set('#stDesc', stats.desc);
      set('#stLevel', stats.level);
      set('#stGround', stats.ground);
      set('#dFlights', stats.total);
      $('#dFlightsSub').textContent = `↑ ${stats.climb} · ↓ ${stats.desc}`;
      $('#sbFlights').textContent = stats.total;
      const max = Math.max(1, ...stats.bins);
      $$('#altBars i').forEach((b, i) => {
        b.style.height = Math.max(3, (stats.bins[i] / max) * 100) + '%';
        b.dataset.n = stats.bins[i];
      });
    }

    /* ================================================================ */
    /* Tabla de tráfico                                                  */
    /* ================================================================ */
    _table() {
      const body = $('#acBody');
      $$('#acTable th[data-sort]').forEach(th => th.addEventListener('click', () => {
        const k = th.dataset.sort;
        this.sort = { key: k, dir: this.sort.key === k ? -this.sort.dir : (['alt', 'gs'].includes(k) ? -1 : 1) };
        $$('#acTable th').forEach(h => h.classList.remove('sorted', 'asc', 'desc'));
        th.classList.add('sorted', this.sort.dir > 0 ? 'asc' : 'desc');
        this.renderTable(this.lastList, true);
      }));
      $('#tblFilter').addEventListener('input', U.debounce(e => { this.filter = e.target.value.trim().toUpperCase(); this.renderTable(this.lastList, true); }, 120));
      body.addEventListener('click', e => {
        const tr = e.target.closest('tr[data-hex]');
        if (tr) ATM.traffic.select(tr.dataset.hex, { source: 'table' });
      });
      body.addEventListener('mouseover', e => {
        const tr = e.target.closest('tr[data-hex]');
        this.radar.hover = tr ? ATM.traffic.aircraft.get(tr.dataset.hex) || null : null;
      });
      body.addEventListener('mouseleave', () => { this.radar.hover = null; });
    }

    _sortVal(a, k) {
      switch (k) {
        case 'callsign': return a.label;
        case 'model': return a.modelLabel || '';
        case 'alt': return a.onGround ? -1 : (a.alt || 0);
        case 'gs': return a.gs || 0;
        case 'dist': return a.distance != null ? a.distance : 1e9;
        case 'status': return a.status || '';
        default: return 0;
      }
    }

    renderTable(list, force) {
      this.lastList = list;
      const f = this.filter;
      let rows = f ? list.filter(a => (a.label + ' ' + (a.modelLabel || '') + ' ' + (a.reg || '') + ' ' + a.icao24 + ' ' + (a.operator || '')).toUpperCase().includes(f)) : list.slice();
      const { key, dir } = this.sort;
      rows.sort((x, y) => {
        const a = this._sortVal(x, key), b = this._sortVal(y, key);
        return (a < b ? -1 : a > b ? 1 : 0) * dir;
      });
      // Emergencias siempre arriba
      rows.sort((x, y) => (y.emergencyActive ? 1 : 0) - (x.emergencyActive ? 1 : 0));

      const body = $('#acBody');
      const sel = ATM.traffic.selected;
      const seen = new Set();
      const frag = document.createDocumentFragment();
      for (const a of rows) {
        seen.add(a.hex);
        let tr = this.rows.get(a.hex);
        if (!tr) {
          tr = document.createElement('tr');
          tr.dataset.hex = a.hex;
          tr.innerHTML = `<td class="c-cs"><span class="cs-badge"></span><span class="cs"></span></td><td class="c-model"></td><td class="num c-alt"></td><td class="num c-gs"></td><td class="num c-dist"></td><td class="c-st"><span class="pill"></span></td>`;
          tr.classList.add('row-new');
          this.rows.set(a.hex, tr);
        }
        const c = tr.children;
        const vrIcon = a.onGround ? '' : a.vr > 300 ? '<i class="fa-solid fa-caret-up up"></i>' : a.vr < -300 ? '<i class="fa-solid fa-caret-down dn"></i>' : '';
        const cells = [
          null,
          U.escape(a.modelLabel),
          `${a.onGround ? 'GND' : a.alt != null ? U.fmtNum(Math.round(a.alt / 25) * 25) : '—'}${vrIcon}`,
          a.gs != null ? `${Math.round(a.gs)}` : '—',
          a.distance != null ? `${U.fmtNum(a.distance, 1)}` : '—',
          null
        ];
        const csHTML = U.operatorBadge(a.operatorCode || 'GA', 'xs');
        if (tr._badge !== csHTML) { c[0].firstChild.innerHTML = csHTML; tr._badge = csHTML; }
        if (c[0].lastChild.textContent !== a.label) c[0].lastChild.textContent = a.label;
        for (let i = 1; i <= 4; i++) if (tr['_c' + i] !== cells[i]) { c[i].innerHTML = cells[i]; tr['_c' + i] = cells[i]; }
        const st = a.status || 'level';
        if (tr._st !== st || force) {
          const pill = c[5].firstChild;
          pill.className = 'pill st-' + st;
          pill.innerHTML = `<i class="fa-solid ${STATUS_ICON[st]}"></i><span class="ptxt">${t('st_' + st)}</span>`;
          pill.title = t('st_' + st);
          tr._st = st;
        }
        tr.classList.toggle('sel', a === sel);
        tr.classList.toggle('emerg', a.emergencyActive);
        frag.appendChild(tr);
      }
      for (const [hex, tr] of this.rows) if (!seen.has(hex)) { tr.remove(); this.rows.delete(hex); }
      body.appendChild(frag);
      setTimeout(() => $$('#acBody tr.row-new').forEach(r => r.classList.remove('row-new')), 900);
      $('#tblCount').textContent = rows.length;
      $('#tblEmpty').classList.toggle('show', rows.length === 0);
    }

    _scrollToRow(a) {
      const tr = a && this.rows.get(a.hex);
      if (!tr) return;
      const wrap = $('#tableWrap');
      const top = tr.offsetTop - wrap.clientHeight / 2 + tr.offsetHeight;
      wrap.scrollTo({ top, behavior: 'smooth' });
    }

    /* ================================================================ */
    /* Detalle, tarjeta flotante, tooltip y ventana completa            */
    /* ================================================================ */
    _detail() {
      $('#detailExpand').addEventListener('click', () => { if (ATM.traffic.selected) this.openModal(ATM.traffic.selected); });
      const handle = e => {
        const b = e.target.closest('[data-cmd]');
        if (!b) return;
        const a = ATM.traffic.selected;
        if (!a) return;
        switch (b.dataset.cmd) {
          case 'center':
            this.map.centerOn(a, 9);
            this.radar.centerOnKm(...Object.values(this.radar.geoToKm(a.display.lat, a.display.lon)));
            break;
          case 'follow':
            ATM.traffic.setFollow(!ATM.traffic.following);
            bus.emit('toast', { msg: ATM.traffic.following ? t('t_follow_on') + ': ' + a.label : t('t_follow_off'), type: 'info' });
            break;
          case 'full': this.openModal(a); break;
          case 'close-card': this.closeCard(); break;
          case 'deselect': ATM.traffic.select(null); break;
        }
      };
      $('#detail').addEventListener('click', handle);
      $('#flightCard').addEventListener('click', handle);
      $('#infoModal').addEventListener('click', e => {
        if (e.target.closest('[data-close]')) this.closeModal(); else handle(e);
      });
    }

    /** Encabezado común: distintivo del operador, callsign, operador, bandera y estado. */
    _headHTML(a, big) {
      const st = a.status || 'level';
      return `<div class="fl-head ${big ? 'big' : ''}">
        ${U.operatorBadge(a.operatorCode || 'GA', big ? 'lg' : '')}
        <div class="fl-id">
          <div class="fl-cs">${U.escape(a.label)} ${a.flightIata ? `<small>${U.escape(a.flightIata)}</small>` : ''}</div>
          <div class="fl-op">${U.escape(a.operator || (a.operatorCode === 'GA' ? t('private_op') : t('unknown')))}</div>
        </div>
        <div class="fl-flag">${U.flagHTML(a.country)}<span class="pill st-${st}" data-f="statusPill"><i class="fa-solid ${STATUS_ICON[st]}"></i>${t('st_' + st)}</span></div>
      </div>`;
    }
    _routeHTML(a) {
      const r = a.route || {};
      const o = r.origin, d = r.destination;
      const known = !!(o || d);
      const done = a.routeChecked || a.simulated || !a.callsign; // sin callsign no hay ruta que consultar
      const code = x => x ? (x.iata || x.icao) : (done ? '—' : '???');
      const city = x => x ? (x.city || x.name || '') : (done ? (known ? '' : t('unknown')) : t('loading'));
      const pct = a.progress != null ? Math.round(a.progress * 100) : null;
      return `<div class="fl-route">
        <div class="rt-ap">${o ? U.flagHTML(o.country, 'flag xs') : ''}<b>${U.escape(code(o))}</b><small>${U.escape(city(o))}</small></div>
        <div class="rt-mid">
          <div class="rt-bar"><span data-f="progressBar" style="width:${pct != null ? pct : 0}%"></span><i class="fa-solid fa-plane" data-f="progressPlane" style="left:${pct != null ? pct : 0}%"></i></div>
          <small data-f="etaLine">${a.eta ? 'ETA ' + U.fmtUTC(a.eta, false) + ' UTC' : ''}</small>
        </div>
        <div class="rt-ap end">${d ? U.flagHTML(d.country, 'flag xs') : ''}<b>${U.escape(code(d))}</b><small>${U.escape(city(d))}</small></div>
      </div>`;
    }
    _grid(a, keys) {
      const f = fields(a);
      const label = { flightIata: 'f_flight_iata' };
      return `<div class="fl-grid">${keys.map(k => `<div class="fg"><span>${t(label[k] || 'f_' + k)}</span><b data-f="${k}">${U.escape(f[k])}</b></div>`).join('')}</div>`;
    }
    _photoHTML(a) {
      const i = a.info;
      const photo = i && U.safeUrl(i.photo);
      if (!photo) return '';
      const full = U.safeUrl(i.photoFull) || photo;
      return `<a class="fl-photo" href="${U.escape(full)}" target="_blank" rel="noopener noreferrer"><img src="${U.escape(photo)}" alt="${U.escape(a.reg || '')}" loading="lazy" referrerpolicy="no-referrer" data-fallback="parent"><span>© airport-data.com</span></a>`;
    }
    _actionsHTML(card) {
      const fol = ATM.traffic.following;
      return `<div class="fl-actions">
        <button class="btn btn-sm" data-cmd="center"><i class="fa-solid fa-location-crosshairs"></i> ${t('center_map')}</button>
        <button class="btn btn-sm ${fol ? 'on' : 'btn-ghost'}" data-cmd="follow"><i class="fa-solid fa-crosshairs"></i> ${t('follow')}</button>
        <button class="btn btn-sm btn-ghost" data-cmd="full"><i class="fa-solid fa-circle-info"></i> ${t('full_info')}</button>
        ${card ? `<button class="icon-btn" data-cmd="close-card" title="${t('close')}"><i class="fa-solid fa-xmark"></i></button>` : ''}
      </div>`;
    }

    renderDetail() {
      const a = ATM.traffic.selected;
      const box = $('#detailBody');
      if (!a) {
        box.innerHTML = `<div class="empty detail-empty"><i class="fa-solid fa-hand-pointer"></i><span>${t('select_flight')}</span></div>`;
        return;
      }
      box.innerHTML = this._headHTML(a) + this._routeHTML(a) +
        this._grid(a, ['model', 'reg', 'altitude', 'speed', 'vrate', 'heading', 'squawk', 'distance', 'eta', 'icao24']) +
        this._actionsHTML(false);
      box.classList.remove('fade-in'); void box.offsetWidth; box.classList.add('fade-in');
    }
    renderCard() {
      const a = ATM.traffic.selected, card = $('#flightCard');
      if (!a || !card.classList.contains('open')) return;
      card.innerHTML = this._headHTML(a) + this._photoHTML(a) + this._routeHTML(a) +
        this._grid(a, ['model', 'manufacturer', 'reg', 'country', 'altitude', 'speed', 'vrate', 'heading', 'squawk', 'status', 'distance', 'eta']) +
        this._actionsHTML(true);
    }
    openCard() { $('#flightCard').classList.add('open'); this.renderCard(); }
    closeCard() { $('#flightCard').classList.remove('open'); }

    openModal(a) {
      const box = $('#infoModalBox');
      const keys = ['callsign', 'flightIata', 'icao24', 'hex', 'reg', 'model', 'manufacturer', 'operator', 'country',
        'origin', 'destination', 'altitude', 'speed', 'vrate', 'heading', 'lat', 'lon', 'distance', 'bearing',
        'eta', 'remaining', 'squawk', 'status', 'category', 'wake', 'source', 'seen'];
      box.innerHTML = `<button class="drawer-close" data-close title="${t('close')}"><i class="fa-solid fa-xmark"></i></button>
        <h3 class="modal-title"><i class="fa-solid fa-plane-circle-check"></i> ${t('full_info')}</h3>
        ${this._headHTML(a, true)}
        <div class="modal-split">${this._photoHTML(a)}${this._routeHTML(a)}</div>
        ${this._grid(a, keys)}
        ${this._actionsHTML(false)}`;
      $('#infoModal').hidden = false;
      requestAnimationFrame(() => $('#infoModal').classList.add('open'));
      this.modalHex = a.hex;
    }
    closeModal() {
      $('#infoModal').classList.remove('open');
      setTimeout(() => { $('#infoModal').hidden = true; }, 300);
      this.modalHex = null;
    }

    /** Actualiza los valores vivos ([data-f]) sin reconstruir los paneles. */
    _liveFields() {
      const a = ATM.traffic.selected;
      if (!a) return;
      const f = fields(a);
      const roots = [$('#detailBody'), $('#flightCard')];
      if (this.modalHex === a.hex) roots.push($('#infoModalBox'));
      const pct = a.progress != null ? Math.round(a.progress * 100) : 0;
      const st = a.status || 'level';
      for (const root of roots) {
        $$('[data-f]', root).forEach(el => {
          const k = el.dataset.f;
          if (k === 'progressBar') el.style.width = pct + '%';
          else if (k === 'progressPlane') el.style.left = pct + '%';
          else if (k === 'etaLine') el.textContent = a.eta ? 'ETA ' + U.fmtUTC(a.eta, false) + ' UTC' : '';
          else if (k === 'statusPill') {
            if (!el.classList.contains('st-' + st)) { el.className = 'pill st-' + st; el.innerHTML = `<i class="fa-solid ${STATUS_ICON[st]}"></i>${t('st_' + st)}`; }
          } else if (f[k] != null && el.textContent !== f[k]) el.textContent = f[k];
        });
      }
    }

    /** Tooltip de aeronave sobre el radar. */
    showTooltip(h) {
      const tip = $('#acTooltip');
      if (!h) { tip.classList.remove('show'); return; }
      const a = h.ac, f = fields(a), r = a.route || {};
      const route = r.origin || r.destination ? `<div class="tt-route"><b>${U.escape((r.origin && (r.origin.iata || r.origin.icao)) || '???')}</b><i class="fa-solid fa-arrow-right-long"></i><b>${U.escape((r.destination && (r.destination.iata || r.destination.icao)) || '???')}</b></div>` : '';
      tip.innerHTML = `<div class="tt-head">${U.operatorBadge(a.operatorCode || 'GA', 'xs')}<b>${U.escape(a.label)}</b>${U.flagHTML(a.country, 'flag xs')}</div>
        <div class="tt-sub">${U.escape(a.fullModel || a.modelLabel)}${a.reg ? ' · ' + U.escape(a.reg) : ''}</div>${route}
        <div class="tt-grid"><span>ALT</span><b>${U.escape(f.altitude.split(' · ')[0])}</b><span>GS</span><b>${a.gs != null ? Math.round(a.gs) + ' kt' : '—'}</b>
        <span>V/S</span><b>${U.escape(f.vrate)}</b><span>HDG</span><b>${U.escape(f.heading)}</b><span>DIST</span><b>${a.distance != null ? U.fmtNum(a.distance, 1) + ' km' : '—'}</b><span>SQK</span><b>${U.escape(f.squawk)}</b></div>`;
      const wrap = $('#radarWrap').getBoundingClientRect();
      let x = h.x - wrap.left + 16, y = h.y - wrap.top + 16;
      const w = 230, hh = 170;
      if (x + w > wrap.width) x = h.x - wrap.left - w - 16;
      if (y + hh > wrap.height) y = h.y - wrap.top - hh - 10;
      tip.style.transform = `translate(${x}px, ${y}px)`;
      tip.classList.add('show');
    }

    /* ================================================================ */
    /* Pestaña Ubicación                                                 */
    /* ================================================================ */
    _location() {
      const input = $('#locSearch'), res = $('#locResults');
      input.addEventListener('input', U.debounce(() => {
        const list = ATM.api.airports.search(input.value, 10);
        res.innerHTML = list.map(a => `<button class="suggest-item" data-loc="${a.icao}">${U.flagHTML(a.country)}<b>${a.icao}</b><span>${U.escape(a.iata || '')}</span><em>${U.escape(a.name)} — ${U.escape(a.city)}</em></button>`).join('');
      }, 140));
      $('#drawer').addEventListener('click', e => {
        const b = e.target.closest('[data-loc]');
        if (!b) return;
        const a = ATM.api.airports.get(b.dataset.loc);
        if (a) this.setStationAirport(a);
      });
      $('#locApply').addEventListener('click', () => {
        const lat = parseFloat($('#locLat').value), lon = parseFloat($('#locLon').value);
        if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return;
        const name = $('#locName').value.trim() || `${U.fmtCoord(lat, true)} ${U.fmtCoord(lon, false)}`;
        ATM.traffic.setStation({ name, icao: '', lat, lon });
        bus.emit('toast', { msg: t('t_loc'), type: 'ok' });
        this.closeDrawer();
      });
      $('#locGeo').addEventListener('click', () => {
        if (!navigator.geolocation) return bus.emit('toast', { msg: t('t_geo_fail'), type: 'warn' });
        navigator.geolocation.getCurrentPosition(p => {
          const { latitude: lat, longitude: lon } = p.coords;
          const near = ATM.api.airports.nearest(lat, lon);
          ATM.traffic.setStation({ name: near ? `GPS · ${near.city || near.icao}` : 'GPS', icao: '', lat, lon });
          bus.emit('toast', { msg: t('t_loc'), type: 'ok' });
          this.closeDrawer();
        }, () => bus.emit('toast', { msg: t('t_geo_fail'), type: 'warn' }), { timeout: 10000 });
      });
      $('#presets').innerHTML = PRESETS.map(c => ATM.api.airports.get(c)).filter(Boolean).map(a =>
        `<button class="preset" data-loc="${a.icao}">${U.flagHTML(a.country, 'flag xs')}<b>${a.iata}</b><small>${U.escape(a.city)}</small></button>`).join('');
    }
    setStationAirport(a) {
      ATM.traffic.setStation({ name: `${a.iata || a.icao} · ${a.name}`, icao: a.icao, lat: a.lat, lon: a.lon });
      bus.emit('toast', { msg: `${t('t_loc')}: ${a.icao}`, type: 'ok' });
      this.closeDrawer();
    }
    renderLocation() {
      const st = ATM.traffic.station;
      $('#curLoc').innerHTML = `<i class="fa-solid fa-tower-broadcast"></i><div><b>${U.escape(st.name)}</b><small>${U.fmtCoord(st.lat, true)} · ${U.fmtCoord(st.lon, false)} · ${U.fmtDMS(st.lat, true)} ${U.fmtDMS(st.lon, false)}</small></div>`;
      $('#locLat').value = st.lat.toFixed(4);
      $('#locLon').value = st.lon.toFixed(4);
      $('#locName').value = st.name;
    }

    /* ================================================================ */
    /* Pestaña Aeropuertos                                               */
    /* ================================================================ */
    _airports() {
      $('#apFilter').addEventListener('input', U.debounce(() => this.renderAirports(), 120));
      $('#apList').addEventListener('click', e => {
        const b = e.target.closest('[data-apact]');
        if (!b) return;
        const a = ATM.api.airports.get(b.dataset.icao);
        if (!a) return;
        if (b.dataset.apact === 'station') this.setStationAirport(a);
        if (b.dataset.apact === 'atc') { this.liveatc.setAirport(a.icao); this.openTab('liveatc'); }
        if (b.dataset.apact === 'map') bus.emit('ui:airport-focus', a);
      });
    }
    renderAirports() {
      const st = ATM.traffic.station;
      const q = ($('#apFilter').value || '').trim().toLowerCase();
      let list = ATM.api.airports.within(st.lat, st.lon, ATM.traffic.radiusKm);
      if (q) list = list.filter(a => a._s.includes(q));
      $('#apCount').textContent = list.length;
      $('#apList').innerHTML = list.length ? list.slice(0, 200).map((a, i) => {
        const nf = ATM.api.airports.frequencies(a.icao).length;
        return `<div class="ap-row" style="--i:${Math.min(i, 20)}">
          ${U.flagHTML(a.country)}
          <div class="ap-main"><b>${a.icao}${a.iata ? ' · ' + a.iata : ''}</b><small>${U.escape(a.name)}</small></div>
          <div class="ap-meta"><span class="tag ${a.large ? 'tag-l' : ''}">${a.large ? t('ap_large') : t('ap_medium')}</span><small>${U.escape(a.city)}</small></div>
          <div class="ap-dist"><b>${U.fmtNum(a.dist, 1)} km</b><small>${U.pad(Math.round(a.brg), 3)}° · ${U.fmtNum(a.elev)} ft</small></div>
          <div class="ap-act">
            <button class="icon-btn" data-apact="map" data-icao="${a.icao}" title="${t('center_map')}"><i class="fa-solid fa-map-pin"></i></button>
            <button class="icon-btn" data-apact="atc" data-icao="${a.icao}" title="LiveATC (${nf})"><i class="fa-solid fa-headset"></i></button>
            <button class="icon-btn" data-apact="station" data-icao="${a.icao}" title="${t('ap_set')}"><i class="fa-solid fa-satellite-dish"></i></button>
          </div></div>`;
      }).join('') : `<div class="empty">${t('ap_none')}</div>`;
    }

    /* ================================================================ */
    /* Pestaña Configuración                                             */
    /* ================================================================ */
    _config() {
      const pane = $('[data-pane="config"]');
      const cfg = ATM.config;
      const fmt = {
        sweepPeriod: v => `${v} ${t('c_rpm')}`, radiusKm: v => `${v} km`, brightness: v => `${v}%`,
        radarScale: v => `${(+v).toFixed(1)}×`, trailSeconds: v => v >= 60 ? `${(v / 60).toFixed(v % 60 ? 1 : 0)} min` : `${v} s`,
        refreshSec: v => `${v} s`, simCount: v => `${v}`
      };
      this._syncConfig = () => {
        $$('[data-cfg]', pane).forEach(el => {
          const k = el.dataset.cfg, v = cfg.get(k);
          if (el.classList.contains('seg')) $$('button', el).forEach(b => b.classList.toggle('active', String(v) === b.dataset.v));
          else if (el.type === 'checkbox') el.checked = !!v;
          else if (el.tagName === 'SELECT' || el.type === 'range') el.value = v;
        });
        $$('[data-val]', pane).forEach(el => { el.textContent = fmt[el.dataset.val] ? fmt[el.dataset.val](cfg.get(el.dataset.val)) : ''; });
        const keys = cfg.get('apiKeys') || {};
        $$('[data-key]', pane).forEach(el => { if (document.activeElement !== el) el.value = keys[el.dataset.key] || ''; });
      };
      pane.addEventListener('click', e => {
        const b = e.target.closest('.seg button');
        if (!b) return;
        const k = b.closest('.seg').dataset.cfg;
        const v = k === 'radiusKm' ? +b.dataset.v : b.dataset.v;
        if (k === 'radiusKm') this.setRadius(v); else cfg.set(k, v);
      });
      pane.addEventListener('change', e => {
        const el = e.target;
        if (el.dataset.key) {
          const keys = Object.assign({}, cfg.get('apiKeys'));
          keys[el.dataset.key] = el.value.trim();
          cfg.set('apiKeys', keys);
          return;
        }
        const k = el.dataset.cfg;
        if (!k) return;
        if (el.type === 'checkbox') cfg.set(k, el.checked);
        else if (el.type === 'range') cfg.set(k, +el.value);
        else cfg.set(k, el.value);
      });
      pane.addEventListener('input', e => {
        const el = e.target;
        if (el.type === 'range' && el.dataset.cfg) {
          const lbl = $(`[data-val="${el.dataset.cfg}"]`, pane);
          if (lbl && fmt[el.dataset.cfg]) lbl.textContent = fmt[el.dataset.cfg](el.value);
          // Ajustes visuales en vivo mientras se arrastra
          if (['sweepPeriod', 'brightness', 'radarScale'].includes(el.dataset.cfg)) cfg.set(el.dataset.cfg, +el.value);
        }
      });
      $('#cfgReset').addEventListener('click', () => { cfg.reset(); bus.emit('toast', { msg: t('t_reset'), type: 'ok' }); });
      bus.on('config:change', () => this._syncConfig());
      this._syncConfig();
    }

    applyTheme() {
      const th = ATM.config.get('theme');
      document.body.classList.remove('theme-green', 'theme-blue', 'theme-amber');
      document.body.classList.add('theme-' + th);
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.content = '#050505';
    }
    applyLang() {
      ATM.i18n.apply();
      const lang = ATM.config.get('lang');
      $('#langText').textContent = lang.toUpperCase();
      $('#sbLang').textContent = lang === 'es' ? 'Español' : 'English';
      this.renderStation();
      this.renderDetail();
      this.renderCard();
      this.renderTable(this.lastList, true);
      this._about();
      this._ink();
      this._clock();
    }

    /* ================================================================ */
    /* Acerca de                                                         */
    /* ================================================================ */
    _about() {
      const srv = ATM.api.hasServer;
      const rows = [
        ['adsb.lol', 'ADS-B · ODbL', srv], ['adsb.fi', 'ADS-B', srv], ['OpenSky Network', 'ADS-B · API', srv],
        ['Airplanes.live', 'ADS-B · API key', !!(ATM.config.get('apiKeys') || {}).airplaneslive],
        ['ADS-B Exchange', 'ADS-B · RapidAPI key', !!(ATM.config.get('apiKeys') || {}).adsbexchange && srv],
        ['adsbdb.com', 'Rutas / Aeronaves', true], ['OurAirports', `${ATM.api.airports.list.length} aeropuertos`, true],
        ['OpenFlights', `${Object.keys(ATM.api.airlines).length} aerolíneas`, true], ['LiveATC.net', 'Audio ATC', true],
        ['FlightAware AeroAPI', 'API key', !!(ATM.config.get('apiKeys') || {}).flightaware],
        ['AviationStack', 'API key', !!(ATM.config.get('apiKeys') || {}).aviationstack],
        ['OpenAIP', 'API key', !!(ATM.config.get('apiKeys') || {}).openaip]
      ];
      $('#srcList').innerHTML = rows.map(([n, d, ok]) => `<li class="${ok ? 'ok' : ''}"><i class="fa-solid ${ok ? 'fa-circle-check' : 'fa-circle-minus'}"></i><b>${n}</b><small>${d}</small></li>`).join('');
    }

    /* ================================================================ */
    /* Controles del mapa y redimensionado                               */
    /* ================================================================ */
    _mapCtrl() {
      $$('.map-tg[data-layer]').forEach(b => b.addEventListener('click', () => {
        const on = !b.classList.contains('on');
        b.classList.toggle('on', on);
        this.map.setLayer(b.dataset.layer, on);
        if (b.dataset.layer === 'routes') ATM.config.set('showRoutes', on);
        if (b.dataset.layer === 'airports') ATM.config.set('showAirports', on);
      }));
      bus.on('config:change', ({ key }) => {
        if (key === 'showRoutes') $('.map-tg[data-layer="routes"]').classList.toggle('on', ATM.config.get('showRoutes'));
        if (key === 'showAirports') $('.map-tg[data-layer="airports"]').classList.toggle('on', ATM.config.get('showAirports'));
      });
      $('.map-tg[data-layer="routes"]').classList.toggle('on', ATM.config.get('showRoutes'));
      $('.map-tg[data-layer="airports"]').classList.toggle('on', ATM.config.get('showAirports'));
      if (!ATM.config.get('showAirports')) this.map.setLayer('airports', false);
      $('#mapFit').addEventListener('click', () => this.map.fitCoverage());
      $('#mapZoomIn').addEventListener('click', () => this.map.map.zoomIn());
      $('#mapZoomOut').addEventListener('click', () => this.map.map.zoomOut());

      // Arrastrar el borde superior del mapa para cambiar su altura
      const rz = $('#mapResizer');
      const saved = U.store.get('mapH', null);
      if (saved) document.documentElement.style.setProperty('--map-h', saved + 'px');
      let start = null;
      rz.addEventListener('pointerdown', e => {
        rz.setPointerCapture(e.pointerId);
        start = { y: e.clientY, h: $('#mapArea').getBoundingClientRect().height };
        document.body.classList.add('resizing');
      });
      rz.addEventListener('pointermove', e => {
        if (!start) return;
        const h = U.clamp(start.h - (e.clientY - start.y), 120, window.innerHeight * 0.6);
        document.documentElement.style.setProperty('--map-h', h + 'px');
        this.map.invalidate();
      });
      rz.addEventListener('pointerup', () => {
        if (!start) return;
        start = null;
        document.body.classList.remove('resizing');
        U.store.set('mapH', parseInt(getComputedStyle(document.documentElement).getPropertyValue('--map-h'), 10));
      });
      this._applyLayout();
    }

    /* ================================================================ */
    /* Teclado                                                           */
    /* ================================================================ */
    _keyboard() {
      document.addEventListener('keydown', e => {
        const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
        if (e.key === 'Escape') {
          if (!$('#infoModal').hidden) return this.closeModal();
          if ($('#drawer').classList.contains('open')) return this.closeDrawer();
          if ($('#flightCard').classList.contains('open')) return this.closeCard();
          ATM.traffic.select(null);
          return;
        }
        if (typing) return;
        if (e.key === '+' || e.key === '=') this.radar.zoomBy(1.25);
        else if (e.key === '-') this.radar.zoomBy(0.8);
        else if (e.key === '0') this.radar.resetView();
        else if (e.key === 'f' || e.key === 'F') this.toggleFullscreen();
        else if (e.key === '/') { e.preventDefault(); this.openTab('search'); this.search.focus(); }
        else if (e.key === 'j' || e.key === 'k') {
          const rows = $$('#acBody tr');
          if (!rows.length) return;
          const i = rows.findIndex(r => r.classList.contains('sel'));
          const n = e.key === 'j' ? (i + 1) % rows.length : (i - 1 + rows.length) % rows.length;
          ATM.traffic.select(rows[n].dataset.hex, { source: 'keyboard' });
        }
      });
    }

    /* ================================================================ */
    /* Exportación y captura                                             */
    /* ================================================================ */
    exportCSV() {
      const list = ATM.traffic.list();
      const head = ['callsign', 'icao24', 'hex', 'registration', 'model', 'type_code', 'manufacturer', 'operator', 'country',
        'origin', 'destination', 'altitude_ft', 'speed_kt', 'vertical_rate_fpm', 'heading_deg', 'latitude', 'longitude',
        'distance_km', 'eta_utc', 'squawk', 'status', 'source'];
      const q = v => {
        const s = v == null ? '' : String(v);
        return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
      };
      const rows = list.map(a => {
        const p = a.display || a.fix || {};
        const r = a.route || {};
        return [a.callsign, a.icao24, '0x' + a.icao24, a.reg, a.model || '', a.typeCode, a.manufacturer, a.operator,
          a.country || '', r.origin ? (r.origin.icao || r.origin.iata) : '', r.destination ? (r.destination.icao || r.destination.iata) : '',
          a.onGround ? 0 : Math.round(p.alt != null ? p.alt : a.alt || 0), a.gs != null ? Math.round(a.gs) : '', Math.round(a.vr || 0),
          a.track != null ? Math.round(a.track) : '', p.lat != null ? p.lat.toFixed(5) : '', p.lon != null ? p.lon.toFixed(5) : '',
          a.distance != null ? a.distance.toFixed(2) : '', a.eta ? a.eta.toISOString() : '', a.squawk, a.status,
          a.simulated ? 'SIM' : (ATM.api.status.provider || '')].map(q).join(',');
      });
      const csv = '﻿' + head.join(',') + '\n' + rows.join('\n');
      const d = new Date();
      U.download(`trafico_${U.fmtDateUTC(d)}_${U.pad(d.getUTCHours())}${U.pad(d.getUTCMinutes())}Z.csv`, new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      bus.emit('toast', { msg: `${t('t_csv')} · ${list.length}`, type: 'ok' });
    }
    async capture() {
      const blob = await this.radar.capture();
      const d = new Date();
      U.download(`radar_${U.fmtDateUTC(d)}_${U.pad(d.getUTCHours())}${U.pad(d.getUTCMinutes())}${U.pad(d.getUTCSeconds())}Z.png`, blob);
      $('#radarWrap').classList.remove('flash'); void $('#radarWrap').offsetWidth; $('#radarWrap').classList.add('flash');
      bus.emit('toast', { msg: t('t_capture'), type: 'ok' });
    }

    /* ================================================================ */
    /* Notificaciones y sonidos                                          */
    /* ================================================================ */
    toast({ msg, type = 'info' }) {
      const box = $('#toasts');
      const icon = { ok: 'fa-circle-check', warn: 'fa-triangle-exclamation', err: 'fa-circle-xmark', info: 'fa-circle-info', danger: 'fa-triangle-exclamation' }[type];
      const el = document.createElement('div');
      el.className = 'toast t-' + type;
      el.innerHTML = `<i class="fa-solid ${icon}"></i><span>${U.escape(msg)}</span>`;
      box.appendChild(el);
      while (box.children.length > 4) box.firstChild.remove();
      setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 350); }, type === 'danger' ? 8000 : 3800);
    }
    sound(name) {
      if (!ATM.config.get('sound')) return;
      const a = new Audio(`assets/sounds/${name}.wav`);
      a.volume = 0.5;
      a.play().catch(() => { /* el navegador puede bloquear audio sin interacción */ });
    }

    /* ================================================================ */
    /* Suscripciones                                                     */
    /* ================================================================ */
    _events() {
      bus.on('toast', d => this.toast(d));
      bus.on('traffic:update', ({ list, stats }) => {
        this._updateStats(stats);
        this.renderTable(list);
        this._liveFields();
        const em = list.filter(a => a.emergencyActive);
        const banner = $('#emergBanner');
        banner.hidden = !em.length;
        if (em.length) $('span', banner).textContent = `${t('t_emergency')}: ${em.map(a => `${a.label} (${a.squawk || a.emergency})`).join(' · ')}`;
      });
      bus.on('traffic:select', ({ ac, source }) => {
        this.renderDetail();
        $$('#acBody tr').forEach(r => r.classList.toggle('sel', !!ac && r.dataset.hex === ac.hex));
        if (ac && source !== 'table') this._scrollToRow(ac);
        // La tarjeta flotante solo se abre si el radar tiene espacio; si no, basta el panel de detalle
        const roomy = $('#radarWrap').clientWidth >= 820 || window.innerWidth <= 860;
        if (ac && source === 'radar' && roomy) this.openCard(); else if (!ac) this.closeCard(); else this.renderCard();
        $('#followBtn').classList.toggle('on', ATM.traffic.following);
      });
      bus.on('traffic:selected-updated', () => { this.renderDetail(); this.renderCard(); });
      bus.on('traffic:following', on => {
        $('#followBtn').classList.toggle('on', on);
        $$('[data-cmd="follow"]').forEach(b => { b.classList.toggle('on', on); b.classList.toggle('btn-ghost', !on); });
      });
      bus.on('traffic:station', () => { this.renderStation(); this.renderLocation(); if ($('[data-pane="airports"]').classList.contains('active')) this.renderAirports(); });
      bus.on('traffic:radius', () => { this.renderStation(); this.renderAirports(); });
      bus.on('traffic:fetching', on => $('#fetchDot').classList.toggle('busy', on));
      bus.on('traffic:mode', mode => {
        this.toast({ msg: mode === 'real' ? t('t_real') : `${t('t_sim')}. ${ATM.api.hasServer ? '' : t('t_sim_hint')}`, type: mode === 'real' ? 'ok' : 'warn' });
        if (mode === 'real') this.sound('ping');
        this._statusCards();
      });
      bus.on('traffic:emergency', a => { this.toast({ msg: `${t('t_emergency')} · ${a.label} · SQK ${a.squawk}`, type: 'danger' }); this.sound('alert'); });
      bus.on('api:status', () => this._statusCards());
      bus.on('liveatc:state', () => this._statusCards());
      bus.on('radar:hover', h => this.showTooltip(h));
      bus.on('radar:fps', fps => {
        $('#dFps').textContent = fps; $('#stFps').textContent = fps + ' fps'; $('#sbFps').textContent = fps;
        $('[data-card="fps"]').dataset.state = fps >= 45 ? 'ok' : fps >= 25 ? 'warn' : 'err';
      });
      bus.on('radar:view', v => {
        $('#hudZoom').textContent = v.zoom.toFixed(1) + '×';
        $('#sbZoom').textContent = v.zoom.toFixed(1) + '×';
        $('#hudRange').textContent = `${U.fmtNum(v.rangeKm, v.rangeKm < 10 ? 1 : 0)} km`;
      });
      bus.on('radar:cursor', c => {
        if (!c) { $('#sbCursor').textContent = '—'; return; }
        const txt = `${U.fmtCoord(c.lat, true)}  ${U.fmtCoord(c.lon, false)}`;
        $('#sbCursor').textContent = txt;
        if (!c.map) {
          $('#hudCoord').textContent = txt;
          $('#hudBrg').textContent = `${U.pad(Math.round(c.brg), 3)}° / ${U.fmtNum(c.rng, 1)} km`;
        }
      });
      bus.on('ui:close-drawer', () => this.closeDrawer());
      bus.on('ui:liveatc', icao => { this.liveatc.setAirport(icao); this.openTab('liveatc'); });
      bus.on('ui:airport-focus', a => {
        this.closeDrawer();
        this.map.map.flyTo([a.lat, a.lon], 11, { duration: 0.8 });
        setTimeout(() => this.map._airportPopup(a), 850);
      });
      bus.on('config:change', ({ key }) => {
        if (key === 'theme') this.applyTheme();
        if (key === 'lang') this.applyLang();
        if (key === 'sweepPeriod') $('#hudSweep').textContent = ATM.config.get('sweepPeriod') + ' s';
        if (key === 'mapVisible') this._applyLayout();
      });
      $('#hudSweep').textContent = ATM.config.get('sweepPeriod') + ' s';
      $('#zoomIn').addEventListener('click', () => this.radar.zoomBy(1.4));
      $('#zoomOut').addEventListener('click', () => this.radar.zoomBy(1 / 1.4));
      $('#zoomReset').addEventListener('click', () => this.radar.resetView());
      $('#followBtn').addEventListener('click', () => {
        if (!ATM.traffic.selected) return bus.emit('toast', { msg: t('select_flight'), type: 'info' });
        ATM.traffic.setFollow(!ATM.traffic.following);
      });
      document.addEventListener('fullscreenchange', () => {
        const i = $('[data-action="fullscreen"] i');
        i.className = document.fullscreenElement ? 'fa-solid fa-compress' : 'fa-solid fa-expand';
      });
    }
  }

  ATM.UI = UI;
  ATM.fields = fields;
})();
