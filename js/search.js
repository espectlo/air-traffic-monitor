/**
 * search.js — Buscador inteligente.
 * Localiza aeronaves en cobertura por callsign, ICAO24, vuelo IATA, matrícula,
 * ciudad u aeropuerto de origen/destino; busca aeropuertos en la base local y,
 * con el servidor local activo, busca aeronaves en todo el mundo (adsb.lol).
 */
(function () {
  'use strict';
  const { U, bus } = ATM;
  const strip = s => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

  class Search {
    constructor(root) {
      this.root = root;
      this.mode = 'all';
      this.input = U.$('#searchInput', root);
      this.results = U.$('#searchResults', root);
      this.input.addEventListener('input', U.debounce(() => this.run(), 120));
      this.input.addEventListener('keydown', e => {
        if (e.key === 'Enter') {
          const first = U.$('[data-hex],[data-ap]', this.results);
          if (first) first.click();
        }
      });
      root.addEventListener('click', e => this._onClick(e));
      bus.on('traffic:update', U.throttle(() => { if (this.input.value.trim().length >= 2 && this.root.closest('.pane.active')) this.run(true); }, 3000));
    }

    setMode(mode) {
      this.mode = mode;
      U.$$('.chip[data-mode]', this.root).forEach(c => c.classList.toggle('active', c.dataset.mode === mode));
      this.run();
    }
    focus(mode) {
      if (mode) this.setMode(mode);
      setTimeout(() => { this.input.focus(); this.input.select(); }, 320);
    }

    /** Coincidencia de una aeronave con el texto según el modo. */
    _match(a, q, Q, mode) {
      const r = a.route || {};
      const o = r.origin || {}, d = r.destination || {};
      const tests = {
        callsign: () => (a.callsign || '').includes(Q),
        icao: () => a.hex.startsWith(q) || a.hex.includes(q),
        iata: () => (a.flightIata || r.iata || '').includes(Q) || o.iata === Q || d.iata === Q,
        reg: () => (a.reg || '').replace(/-/g, '').includes(Q.replace(/-/g, '')),
        city: () => strip(o.city).includes(q) || strip(d.city).includes(q),
        airport: () => [o.icao, o.iata, d.icao, d.iata].includes(Q) || strip(o.name).includes(q) || strip(d.name).includes(q)
      };
      if (mode !== 'all') return tests[mode] ? tests[mode]() : false;
      return Object.values(tests).some(t => t());
    }

    run(quiet) {
      const raw = this.input.value.trim();
      const q = strip(raw), Q = raw.toUpperCase();
      if (raw.length < 2) {
        this.results.innerHTML = `<div class="empty"><i class="fa-solid fa-magnifying-glass"></i> ${ATM.t('s_hint')}</div>`;
        return;
      }
      const ac = ATM.traffic.list().filter(a => this._match(a, q, Q, this.mode)).slice(0, 60);
      const showAp = ['all', 'city', 'airport', 'iata', 'icao'].includes(this.mode);
      const aps = showAp ? ATM.api.airports.search(raw, 12) : [];
      const globalOk = ['all', 'callsign', 'reg', 'icao'].includes(this.mode);

      let html = `<div class="res-group"><h4><i class="fa-solid fa-plane"></i> ${ATM.t('s_local')} <span class="badge">${ac.length}</span></h4>`;
      html += ac.length ? ac.map(a => this._acRow(a)).join('') : `<div class="empty sm">${ATM.t('s_none')}</div>`;
      html += '</div>';
      if (aps.length) {
        html += `<div class="res-group"><h4><i class="fa-solid fa-tower-observation"></i> ${ATM.t('s_airports')} <span class="badge">${aps.length}</span></h4>`;
        html += aps.map(ap => `<button class="res-row" data-ap="${ap.icao}">
          ${U.flagHTML(ap.country)}
          <div class="res-main"><b>${ap.icao}${ap.iata ? ' · ' + ap.iata : ''}</b><small>${U.escape(ap.name)}</small></div>
          <div class="res-side"><span>${U.escape(ap.city)}</span><small>${ap.large ? ATM.t('ap_large') : ATM.t('ap_medium')}</small></div>
        </button>`).join('');
        html += '</div>';
      }
      if (globalOk) {
        html += `<div class="res-group"><h4><i class="fa-solid fa-earth-americas"></i> ${ATM.t('s_global')}</h4>
          <div id="globalRes">${ATM.api.hasServer
            ? `<button class="btn btn-sm" data-global="1"><i class="fa-solid fa-satellite"></i> ${ATM.t('s_global_btn')} “${U.escape(raw)}”</button>`
            : `<div class="empty sm">${ATM.t('s_global_na')}</div>`}</div></div>`;
      }
      if (quiet && document.activeElement !== this.input && this._lastHtml === html) return;
      this._lastHtml = html;
      const keepGlobal = quiet && U.$('#globalRes .res-row', this.results);
      const globalHtml = keepGlobal ? U.$('#globalRes', this.results).innerHTML : null;
      this.results.innerHTML = html;
      if (globalHtml) U.$('#globalRes', this.results).innerHTML = globalHtml;
    }

    /** Fila de resultado de aeronave. `side` reemplaza el texto secundario derecho. */
    _acRow(a, global, side) {
      const r = a.route || {};
      const route = r.origin || r.destination ? `${(r.origin && (r.origin.iata || r.origin.icao)) || '???'} → ${(r.destination && (r.destination.iata || r.destination.icao)) || '???'}` : '';
      const sub = side != null ? side : (route || (a.distance != null ? U.fmtNum(a.distance, 0) + ' km' : ''));
      return `<button class="res-row" data-hex="${U.escape(a.hex)}" ${global ? 'data-global-ac="1"' : ''}>
        ${U.operatorBadge(a.operatorCode || 'GA', 'sm')}
        <div class="res-main"><b>${U.escape(a.label)}</b><small>${U.escape(a.modelLabel || '')} · ${U.escape(a.reg || a.icao24)}</small></div>
        <div class="res-side"><span>${U.fmtFL(a.alt, a.onGround)}</span><small>${U.escape(sub)}</small></div>
      </button>`;
    }

    async _global() {
      const raw = this.input.value.trim();
      const box = U.$('#globalRes', this.results);
      box.innerHTML = `<div class="empty sm"><i class="fa-solid fa-circle-notch fa-spin"></i> ${ATM.t('loading')}</div>`;
      const kind = this.mode === 'all' ? (/^[0-9a-f]{6}$/i.test(raw) ? 'icao' : /-/.test(raw) || /^N\d/.test(raw.toUpperCase()) ? 'reg' : 'callsign') : this.mode;
      const list = await ATM.api.searchGlobal(kind, kind === 'icao' ? raw.toLowerCase() : raw.toUpperCase());
      this.globalList = list || [];
      if (!list || !list.length) { box.innerHTML = `<div class="empty sm">${ATM.t('s_none')}</div>`; return; }
      box.innerHTML = list.slice(0, 20).map(r => {
        const a = new ATM.Aircraft(r.hex); a.update(r, Date.now());
        const near = ATM.api.airports.nearest(r.lat, r.lon);
        return this._acRow(a, true, near ? '≈ ' + (near.city || near.icao) : '');
      }).join('');
    }

    _onClick(e) {
      const chip = e.target.closest('.chip[data-mode]');
      if (chip) { this.setMode(chip.dataset.mode); return; }
      if (e.target.closest('[data-global]')) { this._global(); return; }
      const row = e.target.closest('[data-hex]');
      if (row) {
        const hex = row.dataset.hex;
        if (row.dataset.globalAc) {
          // Reubicar la estación sobre la aeronave encontrada y seleccionarla
          const r = (this.globalList || []).find(x => x.hex === hex);
          if (!r) return;
          ATM.traffic.setStation({ name: `${(r.flight || r.reg || hex).toUpperCase()} · ADS-B`, icao: '', lat: r.lat, lon: r.lon });
          const off = bus.on('traffic:update', () => {
            if (ATM.traffic.aircraft.has(hex)) { ATM.traffic.select(hex, { source: 'search' }); off(); }
          });
          setTimeout(off, 20000);
          bus.emit('toast', { msg: ATM.t('t_found') + ': ' + (r.flight || hex), type: 'ok' });
        } else {
          ATM.traffic.select(hex, { source: 'search' });
        }
        bus.emit('ui:close-drawer');
        return;
      }
      const ap = e.target.closest('[data-ap]');
      if (ap) {
        const a = ATM.api.airports.get(ap.dataset.ap);
        if (!a) return;
        bus.emit('ui:airport-focus', a);
      }
    }
  }

  ATM.Search = Search;
})();
