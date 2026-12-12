# Air Traffic Monitor · XE1EE - N1KEE

Monitor de tráfico aéreo con radar PPI, datos ADS-B reales, mapa en vivo, frecuencias de control (LiveATC) y búsqueda avanzada.

## Cómo abrirlo

| Forma | Qué se ve |
|---|---|
| **Doble clic en `INICIAR.bat`** (recomendado) | Aviones **reales** en tiempo real. Abre el navegador solo. Deje abierta la ventana negra mientras usa la app. |
| Doble clic en `index.html` | Funciona igual, pero en **modo simulación** (150–300 vuelos generados). |

`INICIAR.bat` necesita Python 3 (gratis en <https://www.python.org/downloads/>, marcar *"Add python.exe to PATH"* al instalar). No hay que instalar nada más.

> Por qué hace falta el servidor: los servicios de datos ADS-B no permiten que una página abierta como archivo les pida información (restricción CORS del navegador). `servidor.py` sirve la app en `http://127.0.0.1:8787` y hace las consultas por ella. Solo escucha en el propio equipo.

## Uso rápido

- **Radar:** rueda del ratón = zoom · arrastrar = mover · clic = seleccionar avión · doble clic en un avión = seguirlo · doble clic en vacío = centrar ahí · botón 🏠 = vista inicial.
- **Estación:** pestaña *Ubicación* (buscar aeropuerto/ciudad, coordenadas o "Usar mi ubicación").
- **Radio:** icono 🎯 de la barra lateral (50 · 100 · 150 · 250 · 500 km).
- **LiveATC:** frecuencias reales del aeropuerto; "Abrir en LiveATC.net" para la transmisión real.
- **Teclado:** `+` `−` zoom · `0` vista inicial · `/` buscar · `J` `K` siguiente/anterior avión · `F` pantalla completa · `Esc` cerrar.

## Fuentes de datos

- Posiciones: [adsb.lol](https://adsb.lol) (principal) → [adsb.fi](https://adsb.fi) → [OpenSky Network](https://opensky-network.org) (respaldo automático).
- Rutas, fabricante y fotos: [adsbdb.com](https://www.adsbdb.com).
- Aeropuertos y frecuencias: [OurAirports](https://ourairports.com/data/) (dominio público) — incluidos en `js/data/`.
- Aerolíneas: [OpenFlights](https://openflights.org/data.html) (ODbL) — incluidas en `js/data/`.
- Mapa base: Esri World Dark Gray.

Con clave propia (pestaña *Configuración → Claves de API*): Airplanes.live, ADS-B Exchange (RapidAPI), FlightAware AeroAPI, AviationStack y OpenAIP. Toda la comunicación externa está en `js/api.js`.

## Estructura

```
index.html            Interfaz
INICIAR.bat           Lanzador (Windows)
servidor.py           Servidor local + proxy de APIs (solo biblioteca estándar)
css/                  variables · style · panels · radar · map · animations
js/                   app · radar · aircraft · map · ui · search · config · liveatc · api · utils
js/data/              aeropuertos, frecuencias, aerolíneas y tablas OACI
lib/                  Leaflet y Font Awesome (copias locales)
assets/               logotipo, iconos y sonidos
```
