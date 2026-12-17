"""Preview the site locally at http://localhost:8452/ (Ctrl+C to stop).

  python tools/serve.py          # live: code from site/, recipes and scans from the content repo
  python tools/serve.py --dist   # exactly what gets deployed (run tools/build_site.py first)

Live mode needs no build step: edits to site/ or to the content show on the next reload, and the
recipe and tag lists are rebuilt on each request. There is no password here, so the server answers
only on this Mac (localhost), never to other devices on the network.

Use this instead of `python -m http.server`. That server opens a new connection for every file and
holds only 5 waiting connections, so pages with many thumbnails sometimes had requests dropped. This
one keeps connections open (HTTP/1.1), queues more of them, and tells the browser to recheck every
file, so an edit always shows on the next reload.
"""
import argparse
import posixpath
import socket
import threading
import urllib.parse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

import build_index
from build_site import CONTENT_PATHS
from paths import DIST, SITE, content_dir

PORT = 8452


# the generated lists (built fresh on each request in live mode)
LISTS = {f"/recipes/{name}" for name in build_index.GENERATED}


class Handler(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"  # keep connections open between requests
    content = None  # set in live mode: the content repo folder

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")  # browsers recheck, so edits show on reload
        super().end_headers()

    def do_GET(self):
        path = urllib.parse.urlsplit(self.path).path
        if self.content and path in LISTS:
            try:
                body = build_index.as_lines(build_index.build(self.content)[path.rsplit("/", 1)[1]]).encode()
                status, kind = 200, "application/json"
            except build_index.BuildProblems as e:
                # show what to fix, in the browser and here, and keep serving
                print(e, flush=True)
                body, status, kind = str(e).encode(), 500, "text/plain; charset=utf-8"
            self.send_response(status)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        super().do_GET()

    def translate_path(self, path):
        """Live mode: content paths come from the content repo, everything else from site/."""
        if not self.content:
            return super().translate_path(path)
        rel = posixpath.normpath(urllib.parse.unquote(urllib.parse.urlsplit(path).path)).lstrip("/")
        for src, dest in CONTENT_PATHS.items():
            if rel == dest or rel.startswith(dest + "/"):
                root, rel = self.content / src, rel[len(dest):].lstrip("/")
                break
        else:
            root = SITE
        target = (root / rel).resolve()
        # never serve anything outside the chosen root (no ../ escapes)
        return str(target) if target.is_relative_to(root.resolve()) else str(root / "__missing__")


class Server(ThreadingHTTPServer):
    request_queue_size = 128
    daemon_threads = True


class Server6(Server):
    address_family = socket.AF_INET6

    def server_bind(self):
        self.socket.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 1)
        super().server_bind()


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--dist", action="store_true", help="serve the built dist/ folder instead")
    ap.add_argument("--port", type=int, default=PORT)
    args = ap.parse_args()
    if args.dist:
        root, Handler.content = DIST, None
    else:
        root, Handler.content = SITE, content_dir()
    handler = partial(Handler, directory=str(root))
    # loopback only, on both address families, since browsers try either for "localhost"
    servers = [Server(("127.0.0.1", args.port), handler), Server6(("::1", args.port), handler)]
    threading.Thread(target=servers[1].serve_forever, daemon=True).start()
    print(f"Serving {root}{'' if args.dist else ' + ' + str(Handler.content)} at http://localhost:{args.port}/ (this Mac only)")
    servers[0].serve_forever()
