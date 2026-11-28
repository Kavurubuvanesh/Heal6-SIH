"""
Port 8001 Reverse Proxy to Port 8000
Ensures full backward compatibility for any cached mobile clients or emulators
still reaching out to port 8001.
"""
import http.server
import json
import socketserver
import urllib.request
import urllib.error

TARGET_PORT = 8000
LISTEN_PORT = 8001
ALLOWED_ORIGINS = {
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:5174",
    "http://127.0.0.1:5174",
    "http://localhost:8081",
    "http://127.0.0.1:8081",
}


class ProxyHandler(http.server.BaseHTTPRequestHandler):
    def _cors_origin(self):
        origin = (self.headers.get("Origin") or "").strip()
        return origin if origin in ALLOWED_ORIGINS else ""

    def _send_cors_headers(self):
        origin = self._cors_origin()
        if origin:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")

    def do_GET(self):
        self._proxy_request('GET')

    def do_HEAD(self):
        self._proxy_request('HEAD')

    def do_POST(self):
        self._proxy_request('POST')

    def do_PUT(self):
        self._proxy_request('PUT')

    def do_PATCH(self):
        self._proxy_request('PATCH')

    def do_DELETE(self):
        self._proxy_request('DELETE')

    def do_OPTIONS(self):
        self.send_response(204)
        self._send_cors_headers()
        self.send_header('Access-Control-Allow-Methods', 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Authorization, Content-Type, Accept')
        self.end_headers()

    def _proxy_request(self, method):
        # Strictly prevent SSRF / open-proxy path manipulation (path must be a relative route on 127.0.0.1:8000)
        if not self.path.startswith("/") or self.path.startswith("//") or "://" in self.path:
            self.send_response(400)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(b'{"error":"Invalid proxy path"}')
            return

        target_url = f"http://127.0.0.1:{TARGET_PORT}{self.path}"
        content_length = int(self.headers.get('Content-Length', 0))
        if content_length > 25 * 1024 * 1024:
            self.send_response(413)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(b'{"error":"Payload too large"}')
            return
        body = self.rfile.read(content_length) if content_length > 0 else None

        req_headers = {k: v for k, v in self.headers.items() if k.lower() != 'host'}
        req = urllib.request.Request(target_url, data=body, headers=req_headers, method=method)
        skip_headers = ('transfer-encoding', 'content-encoding', 'access-control-allow-origin')
        try:
            with urllib.request.urlopen(req, timeout=120) as resp:
                self.send_response(resp.status)
                for k, v in resp.getheaders():
                    if k.lower() not in skip_headers:
                        self.send_header(k, v)
                self._send_cors_headers()
                self.end_headers()
                if method != 'HEAD':
                    self.wfile.write(resp.read())
        except urllib.error.HTTPError as e:
            self.send_response(e.code)
            for k, v in e.headers.items():
                if k.lower() not in skip_headers:
                    self.send_header(k, v)
            self._send_cors_headers()
            self.end_headers()
            if method != 'HEAD':
                self.wfile.write(e.read())
        except Exception:
            self.send_response(502)
            self.send_header('Content-Type', 'application/json')
            self._send_cors_headers()
            self.end_headers()
            self.wfile.write(json.dumps({"error": "Upstream backend unavailable"}).encode('utf-8'))


class ThreadedTCPServer(socketserver.ThreadingMixIn, socketserver.TCPServer):
    allow_reuse_address = True
    daemon_threads = True


def run():
    with ThreadedTCPServer(('0.0.0.0', LISTEN_PORT), ProxyHandler) as httpd:
        print(f"Threaded Proxy listening on 0.0.0.0:{LISTEN_PORT} -> forwarding to 127.0.0.1:{TARGET_PORT}")
        httpd.serve_forever()

if __name__ == '__main__':
    run()
