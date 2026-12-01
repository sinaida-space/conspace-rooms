# A static server that never lets the browser cache: python3 -m http.server keeps
# serving old ES modules after an edit. Usage: python3 tools/nocache.py 4830 [host]
# Serves the repository root from any folder; host 0.0.0.0 opens it to the
# local network (a phone on the same Wi-Fi).
import functools, http.server, pathlib, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()


class Server(http.server.ThreadingHTTPServer):
    # the default backlog of 5 resets connections when the page asks for
    # dozens of pictures and models at once (ERR_CONNECTION_RESET)
    request_queue_size = 128
    daemon_threads = True


host = sys.argv[2] if len(sys.argv) > 2 else '127.0.0.1'
Server((host, int(sys.argv[1])), functools.partial(Handler, directory=str(ROOT))).serve_forever()
