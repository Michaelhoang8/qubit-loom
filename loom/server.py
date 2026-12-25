"""Loopback-only web adapter; no client paths, commands or network destinations."""

import argparse
import json
import mimetypes
import re
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

from .engine import Engine, Conflict, ROOT

CUPS = "/cups/"
SAME_ORIGIN = "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'"
# The cup game is one closed file: its own script and fonts, and no way to talk to anything.
ONE_FILE = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; frame-ancestors 'none'"


class Handler(BaseHTTPRequestHandler):
    body_deadline_seconds = 5

    def host_ok(self):
        hosts = self.headers.get_all("Host", [])
        return len(hosts) == 1 and re.fullmatch(
            r"(?:127\.0\.0\.1|localhost)(?::[0-9]{1,5})?", hosts[0], re.I
        )

    def send(self, status, body, mime="application/json", download=False):
        raw = (
            body
            if isinstance(body, bytes)
            else json.dumps(body, ensure_ascii=False, allow_nan=False).encode()
        )
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header(
            "Content-Security-Policy",
            ONE_FILE if urlsplit(self.path).path == CUPS else SAME_ORIGIN,
        )
        if download:
            self.send_header(
                "Content-Disposition", 'attachment; filename="qubit-study.json"'
            )
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(raw)

    def do_GET(self):
        try:
            if not self.host_ok():
                return self.send(400, {"error": "Use a loopback Host header."})
            path = urlsplit(self.path).path
            if path == "/api/studies":
                return self.send(200, self.server.engine.list())
            match = re.fullmatch(r"/api/studies/([0-9a-f-]{36})(/download)?", path)
            if match:
                return self.send(
                    200, self.server.engine.get(match[1]), download=bool(match[2])
                )
            if path == "/api/health":
                return self.send(
                    200,
                    {
                        "status": "ready",
                        "build": self.server.engine.build,
                        "source_sha256": self.server.engine.sources,
                    },
                )
            if path == "/legacy":
                self.send_response(308)
                self.send_header("Location", "/legacy/")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            fixed = {
                "/": ROOT / "web/index.html",
                "/legacy/": ROOT / "index.html",
                CUPS: ROOT / "cups/index.html",
                "/cups/page/Bungee.woff2": ROOT / "cups/page/Bungee.woff2",
                "/cups/page/Cabin.woff2": ROOT / "cups/page/Cabin.woff2",
            }
            file = fixed.get(path)
            if path.startswith("/web/") and re.fullmatch(
                r"/web/(?:fonts/)?[a-zA-Z0-9_.-]+", path
            ):
                file = ROOT / path[1:]
            if path.startswith("/legacy/") and path.split("/")[-1] in [
                "core.js",
                "app.js",
                "worker.js",
                "style.css",
            ]:
                file = ROOT / path.split("/")[-1]
            if file is None or not file.is_file():
                return self.send(404, {"error": "Not found"})
            raw = file.read_bytes()
            if path == "/legacy/":
                raw = raw.replace(
                    b"</head>",
                    b'<link rel="stylesheet" href="/web/legacy.css" /></head>',
                )
            mime = mimetypes.guess_type(str(file))[0] or "application/octet-stream"
            return self.send(200, raw, mime)
        except KeyError:
            self.send(404, {"error": "Study not found"})
        except ValueError as error:
            self.send(409, {"error": str(error)})

    do_HEAD = do_GET

    def do_POST(self):
        try:
            if not self.host_ok():
                return self.send(400, {"error": "Invalid Host"})
            origin = self.headers.get_all("Origin", [])
            allowed = {
                f"http://127.0.0.1:{self.server.server_port}",
                f"http://localhost:{self.server.server_port}",
            }
            if (
                len(origin) > 1
                or (origin and origin[0] not in allowed)
                or self.headers.get("X-Loom-Client") != "local-review"
            ):
                return self.send(403, {"error": "Local review client required."})
            lengths = self.headers.get_all("Content-Length", [])
            if (
                self.headers.get("Transfer-Encoding")
                or len(lengths) != 1
                or not lengths[0].isdigit()
            ):
                raise ValueError("One valid Content-Length required.")
            count = int(lengths[0])
            if count < 2 or count > 16384:
                raise ValueError("Request body limit is 16 KiB.")
            if self.headers.get("Content-Type") != "application/json":
                raise ValueError("Use application/json.")
            self.connection.settimeout(2)
            deadline = time.monotonic() + self.body_deadline_seconds
            parts = []
            remaining = count
            while remaining:
                left = deadline - time.monotonic()
                if left <= 0:
                    raise ValueError("Request body deadline exceeded.")
                self.connection.settimeout(min(2, left))
                chunk = self.rfile.read1(remaining)
                if time.monotonic() > deadline:
                    raise ValueError("Request body deadline exceeded.")
                if not chunk:
                    raise ValueError("Incomplete body.")
                parts.append(chunk)
                remaining -= len(chunk)

            def pairs(items):
                value = {}
                for key, item in items:
                    if key in value:
                        raise ValueError("Duplicate JSON key")
                    value[key] = item
                return value

            value = json.loads(b"".join(parts), object_pairs_hook=pairs)
            path = urlsplit(self.path).path
            if path == "/api/studies":
                if not isinstance(value, dict) or set(value) != {"id", "config"}:
                    raise ValueError("Provide id and config.")
                return self.send(
                    200, self.server.engine.start(value["id"], value["config"])
                )
            match = re.fullmatch(r"/api/studies/([0-9a-f-]{36})/cancel", path)
            if match and value == {}:
                return self.send(200, self.server.engine.cancel(match[1]))
            return self.send(404, {"error": "Not found"})
        except Conflict as error:
            self.send(409, {"error": str(error)})
        except (
            ValueError,
            TypeError,
            AttributeError,
            TimeoutError,
            RecursionError,
        ) as error:
            self.close_connection = True
            self.send(400, {"error": str(error)[:300]})
        except KeyError:
            self.send(404, {"error": "Study not found"})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8913)
    parser.add_argument("--database", default=".runtime/studies.sqlite3")
    args = parser.parse_args()
    engine = Engine(args.database)
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    server.engine = engine
    print(f"Qubit Loom: http://127.0.0.1:{server.server_port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        engine.close()


if __name__ == "__main__":
    main()
