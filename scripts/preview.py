#!/usr/bin/env python3
"""Serve Rookery on this computer only, for previewing without installing the extension.

    python3 scripts/preview.py            # http://localhost:8427

Outside the extension, games and settings fall back to the page's localStorage.
"""

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript", ".wasm": "application/wasm"}

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, *_):
        pass


class Server(ThreadingHTTPServer):
    # Chrome opens many module requests at once; the default backlog of 5 drops some.
    request_queue_size = 128
    daemon_threads = True


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8427
    with Server(("127.0.0.1", port), partial(Handler, directory=str(ROOT))) as server:
        print(f"Rookery preview: http://localhost:{port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
