/**
 * liveatc.js — Pestaña LiveATC: frecuencias de control del aeropuerto
 * (Torre, Superficie, Autorizaciones, Aproximación, Salidas y ATIS).
 *
 * Las frecuencias provienen de OurAirports (reales). Si un servicio no figura
 * en la base, se indica como "no publicada" (nunca se inventan valores).
 * El botón "Escuchar" reproduce audio de radio simulado (Web Audio API);
 * el enlace "Abrir en LiveATC.net" abre la transmisión real cuando existe.
 */
(function () {
  'use strict';
  const { U, bus } = ATM;
  const ORDER = ['TWR', 'GND', 'DEL', 'APP', 'DEP', 'ATIS'];
  const ICONS = { TWR: 'fa-tower-observation', GND: 'fa-road', DEL: 'fa-clipboard-check', APP: 'fa-plane-arrival', DEP: 'fa-plane-departure', ATIS: 'fa-cloud-sun-rain' };

  /** Radio simulada: estática filtrada + ráfagas con cadencia de voz y squelch. */
  class RadioSim {
    constructor() { this.ctx = null; }
    _init() {
      if (this.ctx) return;
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
      const len = this.ctx.sampleRate * 2;
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.noiseBuf = buf;
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 64;
      this.analyser.connect(this.ctx.destination);
    }
    start() {
      this._init();
      this.stop();
      if (this.ctx.state === 'suspended') this.ctx.resume();
      const c = this.ctx;
      const src = c.createBufferSource(); src.buffer = this.noiseBuf; src.loop = true;
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1400; bp.Q.value = 0.7;
      const hiss = c.createGain(); hiss.gain.value = 0.018;
      const voice = c.createGain(); voice.gain.value = 0;
      const vf = c.createBiquadFilter(); vf.type = 'bandpass'; vf.frequency.value = 900; vf.Q.value = 2.5;
      src.connect(bp); bp.connect(hiss); hiss.connect(this.analyser);
      src.connect(vf); vf.connect(voice); voice.connect(this.analyser);
      src.start();
      this.nodes = { src, voice, vf, hiss };
      this._schedule();
    }
    /** Programa "transmisiones": sílabas moduladas en amplitud y frecuencia. */
    _schedule() {
      const c = this.ctx, n = this.nodes;
      if (!n) return;
      const t0 = c.currentTime + 0.4 + Math.random() * 3.5;
      const dur = 1.2 + Math.random() * 3.2;
      n.hiss.gain.setValueAtTime(0.018, t0);
      n.hiss.gain.linearRampToValueAtTime(0.006, t0 + 0.05);
      let t = t0;
      while (t < t0 + dur) {
        const syl = 0.07 + Math.random() * 0.16;
        n.voice.gain.setValueAtTime(0.0, t);
        n.voice.gain.linearRampToValueAtTime(0.35 + Math.random() * 0.4, t + syl * 0.3);
        n.voice.gain.linearRampToValueAtTime(0.0, t + syl);
        n.vf.frequency.setValueAtTime(500 + Math.random() * 1300, t);
        t += syl + Math.random() * 0.06;
      }
      // Cola de squelch al soltar el PTT
      n.hiss.gain.setValueAtTime(0.09, t);
      n.hiss.gain.exponentialRampToValueAtTime(0.018, t + 0.25);
      this._timer = setTimeout(() => this._schedule(), (t - c.currentTime + 0.3) * 1000);
    }
    level() {
      if (!this.analyser || !this.nodes) return 0;
      const a = new Uint8Array(this.analyser.frequencyBinCount);
      this.analyser.getByteFrequencyData(a);
      return a.reduce((s, v) => s + v, 0) / (a.length * 255);
    }
    stop() {
      clearTimeout(this._timer);
      if (this.nodes) { try { this.nodes.src.stop(); } catch (e) { /* */ } this.nodes = null; }
    }
  }

  class LiveATC {
    constructor(root) {
      this.root = root;
      this.radio = new RadioSim();
      this.playing = null; // { icao, idx, mhz }
      this.icao = null;
      root.addEventListener('click', e => this._onClick(e));
      const input = U.$('#atcAirport', root);
      const sugg = U.$('#atcSuggest', root);
      input.addEventListener('input', U.debounce(() => {
        const res = ATM.api.airports.search(input.value, 8);
        sugg.innerHTML = res.map(a => `<button class="suggest-item" data-ap="${a.icao}">
          ${U.flagHTML(a.country)}<b>${a.icao}</b><span>${U.escape(a.iata || '')}</span><em>${U.escape(a.name)}</em></button>`).join('');
        sugg.classList.toggle('open', res.length > 0);
      }, 150));
      input.addEventListener('blur', () => setTimeout(() => sugg.classList.remove('open'), 200));
      bus.on('traffic:station', st => this.setAirport(this._defaultIcao(st)));
      bus.on('config:change', ({ key }) => { if (key === 'lang') this.render(); });
      this.setAirport(this._defaultIcao(ATM.traffic.station));
      this._meter();
    }

    _defaultIcao(st) {
      if (st.icao && ATM.api.airports.get(st.icao)) return st.icao;
      const n = ATM.api.airports.nearest(st.lat, st.lon, true);
      return n ? n.icao : null;
    }

    setAirport(icao) {
      this.icao = icao;
      const ap = ATM.api.airports.get(icao);
      U.$('#atcAirport', this.root).value = ap ? `${ap.icao}${ap.iata ? ' / ' + ap.iata : ''} — ${ap.name}` : '';
      this.render();
    }

    /**
     * Lista de frecuencias reales (OurAirports), sin duplicados. Si un servicio no
     * figura en la base se muestra como "no publicada": nunca se inventa una frecuencia.
     */
    frequencies(icao) {
      const real = ATM.api.airports.frequencies(icao);
      const out = [];
      for (const type of ORDER) {
        const seen = new Set();
        const r = real.filter(f => f[0] === type && !seen.has(f[1]) && seen.add(f[1]));
        if (r.length) r.forEach(f => out.push({ type, mhz: f[1], name: f[2] || `${icao} ${type}`, real: true }));
        else out.push({ type, mhz: null, name: `${icao} ${type}`, real: false });
      }
      return out;
    }

    render() {
      const list = U.$('#atcList', this.root);
      const ap = ATM.api.airports.get(this.icao);
      if (!ap) { list.innerHTML = `<div class="empty">${ATM.t('s_none')}</div>`; return; }
      this.list = this.frequencies(ap.icao);
      U.$('#atcOpen', this.root).href = ATM.api.liveAtcUrl(ap.icao);
      U.$('#atcHead', this.root).innerHTML = `${U.flagHTML(ap.country)}
        <div><b>${U.escape(ap.icao)} ${ap.iata ? '· ' + U.escape(ap.iata) : ''}</b><small>${U.escape(ap.name)} — ${U.escape(ap.city)}</small></div>`;
      list.innerHTML = this.list.map((f, i) => {
        const on = this.playing && this.playing.icao === ap.icao && this.playing.idx === i;
        if (!f.real) {
          return `<div class="freq-row na" style="--i:${i}">
            <div class="freq-ico"><i class="fa-solid ${ICONS[f.type]}"></i></div>
            <div class="freq-name"><b>${ATM.t(f.type)}</b><small><em>${ATM.t('atc_na')}</em></small></div>
            <div class="freq-mhz">———<span>MHz</span></div>
            <div class="freq-vu"></div>
            <button class="btn btn-sm btn-ghost" disabled><i class="fa-solid fa-ban"></i> ${ATM.t('atc_listen')}</button>
          </div>`;
        }
        return `<div class="freq-row ${on ? 'playing' : ''}" style="--i:${i}">
          <div class="freq-ico"><i class="fa-solid ${ICONS[f.type]}"></i></div>
          <div class="freq-name"><b>${ATM.t(f.type)}</b><small>${U.escape(f.name)}</small></div>
          <div class="freq-mhz">${f.mhz.toFixed(3)}<span>MHz</span></div>
          <div class="freq-vu"><i></i><i></i><i></i><i></i><i></i></div>
          <button class="btn btn-sm ${on ? 'btn-danger' : ''}" data-play="${i}">
            <i class="fa-solid ${on ? 'fa-stop' : 'fa-play'}"></i> ${on ? ATM.t('atc_stop') : ATM.t('atc_listen')}</button>
        </div>`;
      }).join('');
    }

    _onClick(e) {
      const sug = e.target.closest('[data-ap]');
      if (sug) { this.setAirport(sug.dataset.ap); U.$('#atcSuggest', this.root).classList.remove('open'); return; }
      const b = e.target.closest('[data-play]');
      if (!b) return;
      const i = +b.dataset.play;
      if (this.playing && this.playing.icao === this.icao && this.playing.idx === i) this.stop();
      else this.play(i);
    }

    play(i) {
      const f = this.list[i];
      this.radio.start();
      this.playing = { icao: this.icao, idx: i, mhz: f.mhz, type: f.type };
      this.render();
      bus.emit('liveatc:state', this.playing);
    }
    stop() {
      this.radio.stop();
      this.playing = null;
      this.render();
      bus.emit('liveatc:state', null);
    }
    /** Anima los vúmetros de la frecuencia activa. */
    _meter() {
      const row = this.playing && U.$('.freq-row.playing', this.root);
      if (row) {
        const lv = this.radio.level();
        U.$$('.freq-vu i', row).forEach((el, k) => {
          el.style.transform = `scaleY(${Math.min(1, 0.15 + lv * (3 + k * 0.6) * (0.6 + Math.random() * 0.8))})`;
        });
      }
      requestAnimationFrame(() => this._meter());
    }
  }

  ATM.LiveATC = LiveATC;
})();
