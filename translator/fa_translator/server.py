"""Local HTTP API (127.0.0.1 only).

GET  /health                      -> {"ok": true, "model": "en-fa-1.5", "version": "1.0.0"}
POST /translate {"texts": [md…]}  -> {"texts": [md…], "ms": 12}
"""
from __future__ import annotations

import json
import logging
import time
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from . import __version__
from .cache import Cache
from .config import Config
from .engine import Engine
from .markdown import translate_many

log = logging.getLogger("fa_translator")


class Service:
    """Ties model, markdown handling and cache together; independent of HTTP."""

    def __init__(self, cfg: Config) -> None:
        self.cfg = cfg
        self.engine = Engine(cfg.model_dir, cfg.threads, cfg.beam_size)
        self.cache = Cache(cfg.cache_db, namespace=f"{self.engine.model_id}/{__version__}")

    def translate(self, texts: list[str]) -> list[str]:
        hits = self.cache.get_many(texts)
        todo = [t for t in dict.fromkeys(texts) if t not in hits]
        if todo:
            done = dict(zip(todo, translate_many(todo, self.engine.translate)))
            self.cache.put_many(done)
            hits.update(done)
        return [hits[t] for t in texts]


def make_handler(svc: Service) -> type[BaseHTTPRequestHandler]:
    cfg = svc.cfg

    class Handler(BaseHTTPRequestHandler):
        server_version = "fa-translator/" + __version__
        protocol_version = "HTTP/1.1"

        def log_message(self, fmt: str, *args: object) -> None:
            log.debug("%s " + fmt, self.address_string(), *args)

        def _origin_ok(self) -> bool:
            o = self.headers.get("Origin")
            return o is None or o.rstrip("/") in cfg.origins

        def _send(self, status: int, body: dict) -> None:
            data = json.dumps(body, ensure_ascii=False).encode()
            self.send_response(status)
            o = self.headers.get("Origin")
            if o and self._origin_ok():
                self.send_header("Access-Control-Allow-Origin", o)
                self.send_header("Vary", "Origin")
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)

        def do_OPTIONS(self) -> None:  # CORS preflight
            if not self._origin_ok():
                return self._send(HTTPStatus.FORBIDDEN, {"error": "origin not allowed"})
            self.send_response(HTTPStatus.NO_CONTENT)
            self.send_header("Access-Control-Allow-Origin", self.headers.get("Origin", ""))
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Max-Age", "86400")
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_GET(self) -> None:
            if self.path.split("?")[0] == "/health":
                return self._send(HTTPStatus.OK, {"ok": True, "model": svc.engine.model_id, "version": __version__})
            self._send(HTTPStatus.NOT_FOUND, {"error": "not found"})

        def do_POST(self) -> None:
            if self.path.split("?")[0] != "/translate":
                return self._send(HTTPStatus.NOT_FOUND, {"error": "not found"})
            if not self._origin_ok():
                return self._send(HTTPStatus.FORBIDDEN, {"error": "origin not allowed"})
            try:
                n = int(self.headers.get("Content-Length", "0"))
                if not 0 < n <= cfg.max_body:
                    return self._send(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, {"error": "body too large or empty"})
                texts = json.loads(self.rfile.read(n)).get("texts")
                if (not isinstance(texts, list) or not 0 < len(texts) <= cfg.max_texts
                        or not all(isinstance(t, str) and len(t) <= cfg.max_chars for t in texts)):
                    return self._send(HTTPStatus.BAD_REQUEST, {"error": f"texts: 1-{cfg.max_texts} strings, each <= {cfg.max_chars} chars"})
            except (ValueError, AttributeError):
                return self._send(HTTPStatus.BAD_REQUEST, {"error": "invalid JSON"})
            t0 = time.perf_counter()
            try:
                out = svc.translate(texts)
            except Exception:  # keep serving; the page shows a retry
                log.exception("translation failed")
                return self._send(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": "translation failed"})
            ms = round((time.perf_counter() - t0) * 1000)
            log.info("translated %d text(s), %d chars in %d ms", len(texts), sum(map(len, texts)), ms)
            self._send(HTTPStatus.OK, {"texts": out, "ms": ms})

    return Handler


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    cfg = Config()
    svc = Service(cfg)
    httpd = ThreadingHTTPServer((cfg.host, cfg.port), make_handler(svc))
    httpd.daemon_threads = True
    log.info("fa-translator %s on http://%s:%d (model %s, origins %s)", __version__, cfg.host, cfg.port,
             svc.engine.model_id, ", ".join(cfg.origins))
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
