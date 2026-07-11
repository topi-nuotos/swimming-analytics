"""Local dev server that disables caching, so ES-module edits always reload.

Plain `python -m http.server` lets the browser heuristically cache modules,
which makes verifying front-end edits unreliable. This sends no-store on every
response. Dev-only; not part of the app.

Usage: python3 devserver.py [port]
"""
import http.server
import socketserver
import sys


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        super().end_headers()


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.TCPServer(("", port), NoCacheHandler) as httpd:
        print(f"No-cache dev server on http://localhost:{port}")
        httpd.serve_forever()
