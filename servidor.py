#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Air Traffic Monitor — Servidor local
====================================

Sirve la aplicación en http://127.0.0.1:8787 y reenvía (proxy) las consultas a
las APIs de tráfico aéreo que no permiten llamadas directas desde el navegador
(CORS). Solo usa la biblioteca estándar de Python 3: no hay que instalar nada.

    py servidor.py            (o doble clic en INICIAR.bat)
    py servidor.py --port 9000 --no-browser

Rutas:
    /                       → archivos de la aplicación
    /api/health             → estado del servidor
    /proxy/<servicio>/...   → reenvío a la API indicada (lista permitida abajo)
"""
import argparse
import gzip
import json
import mimetypes
import os
import socket
import sys
import threading
import time
import urllib.error
import urllib.request
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

VERSION = "2.0.0"
ROOT = os.path.dirname(os.path.abspath(__file__))

# Servicios permitidos: nombre → (URL base, segundos mínimos entre consultas)
UPSTREAMS = {
    "adsblol": ("https://api.adsb.lol", 0.5),
    "adsbfi": ("https://opendata.adsb.fi", 1.1),
    "opensky": ("https://opensky-network.org", 5.0),
    "airplaneslive": ("https://api.airplanes.live", 1.1),
    "adsbexchange": ("https://adsbexchange-com1.p.rapidapi.com", 1.0),
    "adsbdb": ("https://api.adsbdb.com", 0.2),
    "flightaware": ("https://aeroapi.flightaware.com", 0.5),
    "aviationstack": ("http://api.aviationstack.com", 1.0),
    "openaip": ("https://api.core.openaip.net", 0.5),
}
# Cabeceras del cliente que se reenvían (claves de API)
FORWARD_HEADERS = ("x-api-key", "x-apikey", "x-openaip-api-key", "x-rapidapi-key", "x-rapidapi-host",
                   "content-type", "accept")
CACHE_SECONDS = 2.0
MAX_BODY = 64 * 1024              # tamaño máximo del cuerpo de un POST reenviado
MAX_UPSTREAM = 20 * 1024 * 1024   # tamaño máximo de una respuesta de la API
# Nombres de host con los que se acepta el servidor (protección contra DNS rebinding)
ALLOWED_HOSTS = {"127.0.0.1", "localhost", "[::1]"}
# Política de seguridad de contenido: solo scripts propios, conexiones solo a las APIs conocidas
CSP = ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
       "img-src 'self' data: blob: https:; font-src 'self' data:; media-src 'self' data: blob:; "
       "connect-src 'self' https://api.adsbdb.com https://api.airplanes.live; "
       "object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
USER_AGENT = "AirTrafficMonitor/%s (local proxy)" % VERSION

_cache = {}
_cache_lock = threading.Lock()
_last_call = {}
_rate_lock = threading.Lock()

# Tipos MIME explícitos (en Windows el registro puede traer valores erróneos)
for ext, mime in {
    ".js": "application/javascript", ".css": "text/css", ".svg": "image/svg+xml",
    ".json": "application/json", ".wav": "audio/wav", ".woff2": "font/woff2",
    ".ttf": "font/ttf", ".png": "image/png", ".html": "text/html",
}.items():
    mimetypes.add_type(mime, ext)


def wait_rate(name, min_interval):
    """Respeta el intervalo mínimo entre consultas a cada servicio."""
    with _rate_lock:
        now = time.monotonic()
        wait = _last_call.get(name, 0) + min_interval - now
        _last_call[name] = max(now, _last_call.get(name, 0) + min_interval)
    if wait > 0:
        time.sleep(wait)


class Handler(SimpleHTTPRequestHandler):
    server_version = "ATM/" + VERSION
    extensions_map = dict(SimpleHTTPRequestHandler.extensions_map, **{
        ".js": "application/javascript", ".css": "text/css", ".svg": "image/svg+xml",
        ".wav": "audio/wav", ".woff2": "font/woff2",
    })

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    # Sin caché para que siempre se cargue la última versión de la app + cabeceras de seguridad
    def end_headers(self):
        if not self.path.startswith("/proxy/"):
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Content-Security-Policy", CSP)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        super().end_headers()

    # No mostrar el contenido de las carpetas
    def list_directory(self, path):
        self.send_error(404)
        return None

    def _host_ok(self):
        """Solo atiende peticiones dirigidas a 127.0.0.1/localhost (evita DNS rebinding)."""
        host = (self.headers.get("Host") or "").strip().lower()
        if host.startswith("["):
            name = host.split("]")[0] + "]"
        else:
            name = host.rsplit(":", 1)[0]
        return name in ALLOWED_HOSTS

    def _same_origin(self):
        """El proxy solo acepta peticiones de la propia aplicación, no de otras páginas web."""
        site = self.headers.get("Sec-Fetch-Site")
        if site and site not in ("same-origin", "none"):
            return False
        origin = self.headers.get("Origin")
        if origin and origin != "http://" + (self.headers.get("Host") or ""):
            return False
        return True

    def log_message(self, fmt, *args):
        # Registrar solo errores para no saturar la consola
        if len(args) > 1 and str(args[1])[:1] in ("4", "5") and not self.path.startswith("/favicon"):
            sys.stderr.write("  [%s] %s\n" % (args[1], self.path[:120]))

    def _json(self, code, obj):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if not self._host_ok():
            return self._json(403, {"error": "Host no permitido"})
        if self.path.startswith("/api/health"):
            return self._json(200, {"ok": True, "version": VERSION, "time": time.time(),
                                    "services": sorted(UPSTREAMS.keys())})
        if self.path.startswith("/proxy/"):
            return self._proxy("GET")
        return super().do_GET()

    def do_HEAD(self):
        if not self._host_ok():
            return self._json(403, {"error": "Host no permitido"})
        return super().do_HEAD()

    def do_POST(self):
        if not self._host_ok():
            return self._json(403, {"error": "Host no permitido"})
        if self.path.startswith("/proxy/"):
            return self._proxy("POST")
        self.send_error(405)

    def _proxy(self, method):
        parts = self.path.split("/", 3)  # ['', 'proxy', servicio, resto]
        name = parts[2] if len(parts) > 2 else ""
        rest = "/" + parts[3] if len(parts) > 3 else "/"
        if not self._same_origin():
            return self._json(403, {"error": "Origen no permitido"})
        if name not in UPSTREAMS:
            return self._json(404, {"error": "Servicio no permitido"})
        if any(c in rest for c in ("\\", "\r", "\n", "@")) or "/../" in rest + "/":
            return self._json(400, {"error": "Ruta no válida"})
        base, min_interval = UPSTREAMS[name]
        url = base + rest

        headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
        for h in FORWARD_HEADERS:
            v = self.headers.get(h)
            if v:
                headers[h] = v
        body = None
        if method == "POST":
            try:
                length = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                return self._json(400, {"error": "Content-Length no válido"})
            if length < 0 or length > MAX_BODY:
                return self._json(413, {"error": "Cuerpo demasiado grande"})
            body = self.rfile.read(length) if length else b""

        # Caché breve: varias pestañas o recargas no multiplican las consultas
        key = (method, url, tuple(sorted(headers.items())), body)
        if method == "GET":
            with _cache_lock:
                hit = _cache.get(key)
            if hit and time.monotonic() - hit[0] < CACHE_SECONDS:
                return self._send_raw(hit[1], hit[2], hit[3])

        wait_rate(name, min_interval)
        req = urllib.request.Request(url, data=body, headers=headers, method=method)
        try:
            with _opener.open(req, timeout=15) as r:
                data = r.read(MAX_UPSTREAM + 1)
                if len(data) > MAX_UPSTREAM:
                    return self._json(502, {"error": "Respuesta demasiado grande", "service": name})
                if r.headers.get("Content-Encoding", "") == "gzip":
                    data = gzip.decompress(data)
                status, ctype = r.status, r.headers.get("Content-Type", "application/json")
        except urllib.error.HTTPError as e:
            data = e.read(MAX_UPSTREAM) or b"{}"
            status, ctype = e.code, e.headers.get("Content-Type", "application/json")
            if name == "adsbdb" and status == 404:
                # Ruta o aeronave no registrada: respuesta normal, sin error en la consola
                status, ctype, data = 200, "application/json", b'{"response": null}'
        except Exception as e:  # red caída, DNS, tiempo agotado...
            sys.stderr.write("  [proxy] %s: %s\n" % (name, e))
            return self._json(502, {"error": "No se pudo contactar el servicio", "service": name})

        if method == "GET" and status == 200:
            with _cache_lock:
                _cache[key] = (time.monotonic(), status, ctype, data)
                if len(_cache) > 500:
                    for k in list(_cache.keys())[:250]:
                        _cache.pop(k, None)
        self._send_raw(status, ctype, data)

    def _send_raw(self, status, ctype, data):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """No seguir redirecciones: evita que las claves de API se reenvíen a otro dominio."""
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


_opener = urllib.request.build_opener(_NoRedirect)


class QuietServer(ThreadingHTTPServer):
    """Ignora las desconexiones del navegador (pestaña cerrada, recarga, consulta cancelada)."""
    daemon_threads = True

    def handle_error(self, request, client_address):
        exc = sys.exc_info()[1]
        if isinstance(exc, (ConnectionAbortedError, ConnectionResetError, BrokenPipeError)):
            return
        super().handle_error(request, client_address)


def free_port(start):
    for p in range(start, start + 20):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.bind(("127.0.0.1", p))
                return p
            except OSError:
                continue
    raise SystemExit("No hay puertos libres entre %d y %d" % (start, start + 19))


def main():
    ap = argparse.ArgumentParser(description="Servidor local de Air Traffic Monitor")
    ap.add_argument("--port", type=int, default=8787)
    ap.add_argument("--no-browser", action="store_true", help="no abrir el navegador")
    args = ap.parse_args()

    port = free_port(args.port)
    httpd = QuietServer(("127.0.0.1", port), Handler)
    url = "http://127.0.0.1:%d/" % port
    print("")
    print("  ==========================================================")
    print("   AIR TRAFFIC MONITOR  v%s   ·   XE1EE - N1KEE" % VERSION)
    print("  ==========================================================")
    print("   Aplicación:  %s" % url)
    print("   Datos ADS-B: adsb.lol · adsb.fi · OpenSky Network")
    print("   Cierre esta ventana (o Ctrl+C) para detener el servidor.")
    print("")
    if not args.no_browser:
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n  Servidor detenido.")
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
