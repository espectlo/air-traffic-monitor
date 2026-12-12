/**
 * app.js — Punto de entrada. Crea los módulos en orden, muestra la secuencia
 * de arranque y conecta la fuente de datos (real o simulada).
 */
(function () {
  'use strict';
  const { U } = ATM;

  async function boot() {
    const line = U.$('#bootLine'), bar = U.$('#bootBar');
    const step = (key, pct) => { line.textContent = ATM.t(key) + '…'; bar.style.width = pct + '%'; };

    step('boot_init', 15);
    ATM.i18n.apply();

    // Radar PPI
    step('boot_radar', 35);
    const radar = new ATM.Radar(U.$('#radarCanvas'));

    // Mapa
    step('boot_data', 55);
    let map;
    try {
      map = new ATM.TrafficMap(U.$('#map'));
    } catch (e) {
      console.error('Leaflet no disponible', e);
      map = { invalidate() {}, centerOn() {}, setLayer() {}, fitCoverage() {}, map: { flyTo() {}, zoomIn() {}, zoomOut() {} }, _airportPopup() {} };
    }

    // Paneles
    const liveatc = new ATM.LiveATC(U.$('#atcPane'));
    const search = new ATM.Search(U.$('#searchPane'));
    const ui = new ATM.UI({ radar, map, liveatc, search });
    ui.init();
    ATM.app = { radar, map, liveatc, search, ui };

    // Enlace de datos
    step('boot_link', 80);
    await ATM.api.detectServer();
    ATM.traffic.start();

    bar.style.width = '100%';
    setTimeout(() => {
      document.body.classList.remove('booting');
      U.$('#boot').classList.add('done');
      map.invalidate();
      setTimeout(() => U.$('#boot').remove(), 900);
    }, 450);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
