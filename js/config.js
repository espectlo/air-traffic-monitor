/**
 * config.js — Preferencias persistentes del usuario e internacionalización (ES / EN).
 * Toda opción configurable pasa por ATM.config.set(), que guarda en localStorage
 * y emite 'config:change' para que los módulos se actualicen en vivo.
 */
(function () {
  'use strict';
  const { U, bus } = ATM;

  const DEFAULTS = {
    lang: 'es',
    theme: 'green',            // green | blue | amber
    showLabels: true,
    showTrails: true,
    showRoutes: true,
    showAirports: true,
    altColors: false,          // colorear aeronaves por altitud
    noise: true,               // ruido digital de fondo
    echo: true,                // persistencia de eco
    sweepPeriod: 4,            // segundos por vuelta de antena
    radiusKm: 100,
    brightness: 100,           // %
    radarScale: 1,             // escala de iconos y etiquetas
    trailSeconds: 90,
    source: 'auto',            // auto | adsblol | adsbfi | opensky | airplaneslive | sim
    refreshSec: 5,
    simCount: 220,             // aeronaves en modo simulación (150-300)
    sound: false,
    mapVisible: true,
    location: { name: 'MEX · AICM (CDMX)', icao: 'MMMX', lat: 19.4361, lon: -99.0719 },
    apiKeys: { airplaneslive: '', adsbexchange: '', flightaware: '', aviationstack: '', openaip: '' }
  };

  class Config {
    constructor() {
      const saved = U.store.get('config', {});
      this.data = Object.assign({}, DEFAULTS, saved);
      this.data.apiKeys = Object.assign({}, DEFAULTS.apiKeys, saved.apiKeys || {});
      if (!saved.lang) this.data.lang = (navigator.language || 'es').toLowerCase().startsWith('es') ? 'es' : 'en';
    }
    get(k) { return this.data[k]; }
    set(k, v) {
      if (JSON.stringify(this.data[k]) === JSON.stringify(v)) return;
      this.data[k] = v;
      U.store.set('config', this.data);
      bus.emit('config:change', { key: k, value: v });
    }
    reset() {
      this.data = JSON.parse(JSON.stringify(DEFAULTS));
      U.store.set('config', this.data);
      Object.keys(DEFAULTS).forEach(k => bus.emit('config:change', { key: k, value: this.data[k] }));
    }
  }
  ATM.config = new Config();
  ATM.CONFIG_DEFAULTS = DEFAULTS;

  /* ------------------------------------------------------------------ */
  /* Diccionario                                                         */
  /* ------------------------------------------------------------------ */
  const DICT = {
    es: {
      subtitle: 'Seguimiento de Tráfico Aéreo en Tiempo Real',
      boot_init: 'Inicializando sistemas', boot_radar: 'Calibrando radar PPI',
      boot_data: 'Cargando base de aeropuertos', boot_link: 'Estableciendo enlace ADS-B',
      server: 'Servidor', connection: 'Conexión', online: 'En línea', offline: 'Sin conexión',
      local_server: 'Local', no_server: 'Sin servidor', version: 'Versión',
      mode_real: 'DATOS REALES', mode_sim: 'SIMULACIÓN',
      // Dashboard
      d_flights: 'Vuelos activos', d_airports: 'Aeropuertos', d_coverage: 'Cobertura',
      d_liveatc: 'LiveATC', d_adsb: 'Estado ADS-B', d_fps: 'FPS radar', d_utc: 'Hora UTC',
      d_local: 'Hora local', d_server: 'Servidor', d_api: 'API Status',
      in_range: 'en rango', freqs: 'frecuencias', connected: 'Conectado', disconnected: 'Desconectado',
      // Sidebar
      sb_radar: 'Radar PPI', sb_info: 'Información del avión', sb_airport: 'Buscar aeropuerto',
      sb_city: 'Buscar ciudad', sb_callsign: 'Buscar por Callsign', sb_reg: 'Buscar por matrícula',
      sb_icao: 'Buscar por ICAO', sb_radius: 'Radio de detección', sb_liveatc: 'LiveATC',
      sb_config: 'Configuración', sb_csv: 'Exportar CSV', sb_capture: 'Capturar radar',
      sb_fullscreen: 'Pantalla completa', sb_map: 'Mostrar / ocultar mapa', sb_station: 'Panel de estación',
      // Tabs
      tab_location: 'Ubicación', tab_airports: 'Aeropuertos', tab_search: 'Búsqueda',
      tab_liveatc: 'LiveATC', tab_config: 'Configuración', tab_about: 'Acerca de',
      // Station panel
      station: 'Estación', location: 'Ubicación', latitude: 'Latitud', longitude: 'Longitud',
      radius: 'Radio', refresh: 'Actualizar', flights_detected: 'Vuelos detectados',
      climbing: 'Ascendiendo', descending: 'Descendiendo', cruising: 'Nivelados', on_ground: 'En tierra',
      utc_time: 'Hora (UTC)', date: 'Fecha', radar_fps: 'FPS del radar', adsb_status: 'Estado ADS-B',
      source: 'Fuente', last_update: 'Última actualización', alt_distribution: 'Distribución de altitud',
      // Table
      traffic: 'Tráfico detectado', filter: 'Filtrar…', col_callsign: 'Callsign', col_model: 'Modelo',
      col_alt: 'Alt. ft', col_speed: 'Vel. kt', col_dist: 'Dist. km', col_status: 'Estado',
      no_traffic: 'Sin tráfico en el área', flight_detail: 'Detalle del vuelo',
      select_flight: 'Seleccione una aeronave en el radar, el mapa o la tabla',
      // Fields
      f_callsign: 'Callsign', f_icao24: 'ICAO24', f_hex: 'Hex / Octal', f_reg: 'Matrícula',
      f_model: 'Modelo', f_manufacturer: 'Fabricante', f_operator: 'Operador', f_country: 'País',
      f_origin: 'Origen', f_destination: 'Destino', f_altitude: 'Altitud', f_speed: 'Velocidad',
      f_vrate: 'Vel. vertical', f_heading: 'Rumbo', f_lat: 'Latitud', f_lon: 'Longitud',
      f_distance: 'Distancia', f_eta: 'ETA', f_squawk: 'Squawk', f_status: 'Estado del vuelo',
      f_category: 'Categoría', f_source: 'Fuente', f_seen: 'Visto hace', f_bearing: 'Marcación',
      f_wake: 'Estela', f_flight_iata: 'Vuelo IATA', f_progress: 'Progreso', f_remaining: 'Restante',
      unknown: 'Desconocido', private_op: 'Privado / Aviación general', loading: 'Consultando…',
      full_info: 'Información completa', center_map: 'Centrar', follow: 'Seguir', close: 'Cerrar',
      // Flight status
      st_ground: 'En tierra', st_taxi: 'Rodaje', st_takeoff: 'Despegue', st_climb: 'Ascenso',
      st_cruise: 'Crucero', st_descent: 'Descenso', st_approach: 'Aproximación', st_level: 'Nivelado',
      st_emergency: 'Emergencia',
      // Location tab
      loc_title: 'Ubicación de la estación', loc_current: 'Ubicación actual', loc_search: 'Buscar aeropuerto o ciudad…',
      loc_coords: 'Coordenadas manuales', loc_apply: 'Aplicar', loc_geo: 'Usar mi ubicación',
      loc_presets: 'Aeropuertos destacados', loc_name: 'Nombre',
      // Airports tab
      ap_title: 'Aeropuertos en cobertura', ap_filter: 'Filtrar aeropuertos…', ap_set: 'Fijar como estación',
      ap_large: 'Internacional', ap_medium: 'Regional', ap_none: 'No hay aeropuertos en el radio seleccionado',
      // Search tab
      s_title: 'Buscador inteligente', s_placeholder: 'Callsign, ICAO24, IATA, matrícula, ciudad o aeropuerto…',
      s_all: 'Todo', s_callsign: 'Callsign', s_icao: 'ICAO24', s_iata: 'IATA', s_reg: 'Matrícula',
      s_city: 'Ciudad', s_airport: 'Aeropuerto', s_local: 'Aeronaves en cobertura',
      s_airports: 'Aeropuertos', s_global: 'Búsqueda mundial (ADS-B)', s_none: 'Sin resultados',
      s_hint: 'Escriba al menos 2 caracteres', s_global_btn: 'Buscar en todo el mundo',
      s_global_na: 'La búsqueda mundial requiere el servidor local (INICIAR.bat)',
      s_goto: 'Ir', s_route_match: 'Ruta',
      // LiveATC
      atc_title: 'LiveATC · Frecuencias', atc_airport: 'Aeropuerto', atc_listen: 'Escuchar',
      atc_stop: 'Detener', atc_open: 'Abrir en LiveATC.net', atc_real: 'Frecuencias reales (OurAirports)',
      atc_na: 'No publicada en la base de datos', atc_sim_note: 'Audio simulado. Use "Abrir en LiveATC.net" para escuchar la transmisión real cuando esté disponible.',
      TWR: 'Torre', GND: 'Superficie', DEL: 'Autorizaciones', APP: 'Aproximación', DEP: 'Salidas', ATIS: 'ATIS',
      // Config
      c_title: 'Configuración', c_general: 'General', c_display: 'Visualización', c_radar: 'Radar',
      c_data: 'Fuente de datos', c_lang: 'Idioma', c_theme: 'Tema', c_green: 'Verde', c_blue: 'Azul', c_amber: 'Ámbar',
      c_labels: 'Mostrar etiquetas', c_trails: 'Mostrar estelas', c_routes: 'Mostrar rutas',
      c_airports: 'Mostrar aeropuertos', c_altcolors: 'Color por altitud', c_noise: 'Ruido digital',
      c_echo: 'Persistencia de eco', c_sweep: 'Velocidad del radar', c_radius: 'Radio de detección',
      c_brightness: 'Nivel de brillo', c_scale: 'Escala del radar', c_trail_len: 'Longitud de estela',
      c_source: 'Proveedor', c_refresh: 'Intervalo de consulta', c_sound: 'Sonidos del sistema',
      c_simcount: 'Aeronaves simuladas', c_keys: 'Claves de API (opcional)', c_reset: 'Restablecer valores',
      c_auto: 'Automático (recomendado)', c_sim: 'Simulación', c_rpm: 's/vuelta',
      // About
      about_desc: 'Software de monitoreo de tráfico aéreo con radar PPI, datos ADS-B reales, mapa en vivo, frecuencias de control y búsqueda avanzada.',
      about_sources: 'Fuentes de datos', about_shortcuts: 'Atajos de teclado', about_license: 'Datos de aeropuertos: OurAirports (dominio público). Aerolíneas: OpenFlights (ODbL). Posiciones: adsb.lol (ODbL) / adsb.fi / OpenSky Network. Rutas y aeronaves: adsbdb.com. Mapa base © Esri, HERE, Garmin, OpenStreetMap.',
      k_zoom: 'Zoom del radar', k_reset: 'Restablecer vista', k_full: 'Pantalla completa',
      k_esc: 'Cerrar paneles', k_search: 'Buscar', k_next: 'Siguiente / anterior aeronave',
      // Status bar
      sb_conn: 'Conexión', sb_zoom: 'Zoom', sb_cursor: 'Cursor', sb_flights: 'Vuelos', sb_fps: 'FPS',
      sb_mem: 'Memoria', sb_utc: 'UTC', sb_ver: 'Versión', sb_lang: 'Idioma',
      // Map
      map_title: 'Mapa de tráfico', map_planes: 'Aeronaves', map_airports: 'Aeropuertos', map_routes: 'Rutas',
      map_range: 'Cobertura', map_fit: 'Ajustar a cobertura',
      // Toasts / misc
      t_csv: 'CSV exportado', t_capture: 'Captura del radar guardada', t_loc: 'Estación actualizada',
      t_real: 'Conectado a datos ADS-B reales', t_sim: 'Sin acceso a datos reales: modo simulación',
      t_sim_hint: 'Para datos reales ejecute INICIAR.bat', t_geo_fail: 'No se pudo obtener la ubicación',
      t_refresh: 'Actualizando datos…', t_emergency: 'EMERGENCIA', t_radius_cap: 'El proveedor limita el radio a 463 km (250 NM)',
      t_lost: 'Señal perdida', t_found: 'Aeronave localizada', t_follow_on: 'Siguiendo aeronave',
      t_follow_off: 'Seguimiento desactivado', t_reset: 'Configuración restablecida',
      zoom_in: 'Acercar', zoom_out: 'Alejar', view_reset: 'Restablecer vista', range: 'Alcance',
      brg_rng: 'MARC/DIST'
    },
    en: {
      subtitle: 'Real-Time Air Traffic Tracking',
      boot_init: 'Initializing systems', boot_radar: 'Calibrating PPI radar',
      boot_data: 'Loading airport database', boot_link: 'Establishing ADS-B link',
      server: 'Server', connection: 'Connection', online: 'Online', offline: 'Offline',
      local_server: 'Local', no_server: 'No server', version: 'Version',
      mode_real: 'LIVE DATA', mode_sim: 'SIMULATION',
      d_flights: 'Active flights', d_airports: 'Airports', d_coverage: 'Coverage',
      d_liveatc: 'LiveATC', d_adsb: 'ADS-B status', d_fps: 'Radar FPS', d_utc: 'UTC time',
      d_local: 'Local time', d_server: 'Server', d_api: 'API status',
      in_range: 'in range', freqs: 'frequencies', connected: 'Connected', disconnected: 'Disconnected',
      sb_radar: 'PPI Radar', sb_info: 'Aircraft information', sb_airport: 'Search airport',
      sb_city: 'Search city', sb_callsign: 'Search by callsign', sb_reg: 'Search by registration',
      sb_icao: 'Search by ICAO', sb_radius: 'Detection radius', sb_liveatc: 'LiveATC',
      sb_config: 'Settings', sb_csv: 'Export CSV', sb_capture: 'Capture radar',
      sb_fullscreen: 'Full screen', sb_map: 'Show / hide map', sb_station: 'Station panel',
      tab_location: 'Location', tab_airports: 'Airports', tab_search: 'Search',
      tab_liveatc: 'LiveATC', tab_config: 'Settings', tab_about: 'About',
      station: 'Station', location: 'Location', latitude: 'Latitude', longitude: 'Longitude',
      radius: 'Radius', refresh: 'Refresh', flights_detected: 'Flights detected',
      climbing: 'Climbing', descending: 'Descending', cruising: 'Level', on_ground: 'On ground',
      utc_time: 'Time (UTC)', date: 'Date', radar_fps: 'Radar FPS', adsb_status: 'ADS-B status',
      source: 'Source', last_update: 'Last update', alt_distribution: 'Altitude distribution',
      traffic: 'Detected traffic', filter: 'Filter…', col_callsign: 'Callsign', col_model: 'Model',
      col_alt: 'Alt. ft', col_speed: 'GS kt', col_dist: 'Dist. km', col_status: 'Status',
      no_traffic: 'No traffic in the area', flight_detail: 'Flight detail',
      select_flight: 'Select an aircraft on the radar, map or table',
      f_callsign: 'Callsign', f_icao24: 'ICAO24', f_hex: 'Hex / Octal', f_reg: 'Registration',
      f_model: 'Model', f_manufacturer: 'Manufacturer', f_operator: 'Operator', f_country: 'Country',
      f_origin: 'Origin', f_destination: 'Destination', f_altitude: 'Altitude', f_speed: 'Speed',
      f_vrate: 'Vertical rate', f_heading: 'Heading', f_lat: 'Latitude', f_lon: 'Longitude',
      f_distance: 'Distance', f_eta: 'ETA', f_squawk: 'Squawk', f_status: 'Flight status',
      f_category: 'Category', f_source: 'Source', f_seen: 'Last seen', f_bearing: 'Bearing',
      f_wake: 'Wake', f_flight_iata: 'IATA flight', f_progress: 'Progress', f_remaining: 'Remaining',
      unknown: 'Unknown', private_op: 'Private / General aviation', loading: 'Looking up…',
      full_info: 'Full information', center_map: 'Center', follow: 'Follow', close: 'Close',
      st_ground: 'On ground', st_taxi: 'Taxiing', st_takeoff: 'Takeoff', st_climb: 'Climbing',
      st_cruise: 'Cruise', st_descent: 'Descending', st_approach: 'Approach', st_level: 'Level',
      st_emergency: 'Emergency',
      loc_title: 'Station location', loc_current: 'Current location', loc_search: 'Search airport or city…',
      loc_coords: 'Manual coordinates', loc_apply: 'Apply', loc_geo: 'Use my location',
      loc_presets: 'Featured airports', loc_name: 'Name',
      ap_title: 'Airports in coverage', ap_filter: 'Filter airports…', ap_set: 'Set as station',
      ap_large: 'International', ap_medium: 'Regional', ap_none: 'No airports within the selected radius',
      s_title: 'Smart search', s_placeholder: 'Callsign, ICAO24, IATA, registration, city or airport…',
      s_all: 'All', s_callsign: 'Callsign', s_icao: 'ICAO24', s_iata: 'IATA', s_reg: 'Registration',
      s_city: 'City', s_airport: 'Airport', s_local: 'Aircraft in coverage',
      s_airports: 'Airports', s_global: 'Worldwide search (ADS-B)', s_none: 'No results',
      s_hint: 'Type at least 2 characters', s_global_btn: 'Search worldwide',
      s_global_na: 'Worldwide search requires the local server (INICIAR.bat)',
      s_goto: 'Go', s_route_match: 'Route',
      atc_title: 'LiveATC · Frequencies', atc_airport: 'Airport', atc_listen: 'Listen',
      atc_stop: 'Stop', atc_open: 'Open on LiveATC.net', atc_real: 'Real frequencies (OurAirports)',
      atc_na: 'Not published in the database', atc_sim_note: 'Simulated audio. Use "Open on LiveATC.net" to hear the real feed when available.',
      TWR: 'Tower', GND: 'Ground', DEL: 'Clearance', APP: 'Approach', DEP: 'Departure', ATIS: 'ATIS',
      c_title: 'Settings', c_general: 'General', c_display: 'Display', c_radar: 'Radar',
      c_data: 'Data source', c_lang: 'Language', c_theme: 'Theme', c_green: 'Green', c_blue: 'Blue', c_amber: 'Amber',
      c_labels: 'Show labels', c_trails: 'Show trails', c_routes: 'Show routes',
      c_airports: 'Show airports', c_altcolors: 'Color by altitude', c_noise: 'Digital noise',
      c_echo: 'Echo persistence', c_sweep: 'Radar speed', c_radius: 'Detection radius',
      c_brightness: 'Brightness', c_scale: 'Radar scale', c_trail_len: 'Trail length',
      c_source: 'Provider', c_refresh: 'Polling interval', c_sound: 'System sounds',
      c_simcount: 'Simulated aircraft', c_keys: 'API keys (optional)', c_reset: 'Reset to defaults',
      c_auto: 'Automatic (recommended)', c_sim: 'Simulation', c_rpm: 's/rev',
      about_desc: 'Air traffic monitoring software with PPI radar, real ADS-B data, live map, ATC frequencies and advanced search.',
      about_sources: 'Data sources', about_shortcuts: 'Keyboard shortcuts', about_license: 'Airport data: OurAirports (public domain). Airlines: OpenFlights (ODbL). Positions: adsb.lol (ODbL) / adsb.fi / OpenSky Network. Routes and aircraft: adsbdb.com. Basemap © Esri, HERE, Garmin, OpenStreetMap.',
      k_zoom: 'Radar zoom', k_reset: 'Reset view', k_full: 'Full screen',
      k_esc: 'Close panels', k_search: 'Search', k_next: 'Next / previous aircraft',
      sb_conn: 'Link', sb_zoom: 'Zoom', sb_cursor: 'Cursor', sb_flights: 'Flights', sb_fps: 'FPS',
      sb_mem: 'Memory', sb_utc: 'UTC', sb_ver: 'Version', sb_lang: 'Language',
      map_title: 'Traffic map', map_planes: 'Aircraft', map_airports: 'Airports', map_routes: 'Routes',
      map_range: 'Coverage', map_fit: 'Fit to coverage',
      t_csv: 'CSV exported', t_capture: 'Radar capture saved', t_loc: 'Station updated',
      t_real: 'Connected to live ADS-B data', t_sim: 'No live data available: simulation mode',
      t_sim_hint: 'Run INICIAR.bat for live data', t_geo_fail: 'Could not get your location',
      t_refresh: 'Refreshing data…', t_emergency: 'EMERGENCY', t_radius_cap: 'Provider limits radius to 463 km (250 NM)',
      t_lost: 'Signal lost', t_found: 'Aircraft located', t_follow_on: 'Following aircraft',
      t_follow_off: 'Follow disabled', t_reset: 'Settings reset',
      zoom_in: 'Zoom in', zoom_out: 'Zoom out', view_reset: 'Reset view', range: 'Range',
      brg_rng: 'BRG/RNG'
    }
  };

  ATM.i18n = {
    dict: DICT,
    t(key) {
      const lang = ATM.config.get('lang');
      return (DICT[lang] && DICT[lang][key]) || DICT.es[key] || key;
    },
    /** Traduce todos los elementos marcados con data-i18n*. */
    apply(root = document) {
      document.documentElement.lang = ATM.config.get('lang');
      U.$$('[data-i18n]', root).forEach(el => { el.textContent = ATM.i18n.t(el.dataset.i18n); });
      U.$$('[data-i18n-title]', root).forEach(el => {
        const t = ATM.i18n.t(el.dataset.i18nTitle);
        el.title = t; el.setAttribute('aria-label', t);
      });
      U.$$('[data-i18n-tip]', root).forEach(el => { el.dataset.tip = ATM.i18n.t(el.dataset.i18nTip); });
      U.$$('[data-i18n-placeholder]', root).forEach(el => { el.placeholder = ATM.i18n.t(el.dataset.i18nPlaceholder); });
    }
  };
  ATM.t = ATM.i18n.t;
})();
