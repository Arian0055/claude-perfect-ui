#!/usr/bin/env python3
"""
claude-rtl-viewer web server (replaces `python3 -m http.server`).

- Serves the runtime folder (~/.claude/claude-rtl-viewer): index.html, sessions/, media/.
- GET /file?path=/abs/or/~/path  -> the raw file, so the viewer can show any file
  the transcript mentions (code with syntax colors, images) in its modal.
- No access log (the old server.log grew to 120 MB).

Safety: binds 127.0.0.1 only; rejects requests whose Host header is not
localhost (blocks DNS-rebinding pages from reading files); /file only serves
regular files under $HOME, max 5 MB, and never secret-looking paths.
"""
import os, re, sys, json, socket, secrets, subprocess, ipaddress, mimetypes, html as htmlmod
import urllib.request, urllib.parse
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from urllib.parse import urlparse, parse_qs

HOME = os.path.expanduser("~")
BASE = os.path.join(HOME, ".claude", "claude-rtl-viewer")
PORT = int(os.environ.get("RTL_VIEWER_PORT", "8787"))
MAX_BYTES = 5_000_000
ALLOWED_HOSTS = {f"127.0.0.1:{PORT}", f"localhost:{PORT}"}
SECRET = re.compile(
    r"(/\.ssh/|/\.aws/|/\.gnupg/|/\.kube/|/\.docker/|/Keychains/|/\.netrc$|/\.npmrc$|/\.pypirc$"
    r"|/\.env(\.[^/]*)?$|sftp\.json$|\.pgpass$|/auth\.json$|\.htpasswd$|wp-config\.php$|\.pem$|\.key$|\.p12$|\.pfx$|id_rsa|id_ed25519|credentials|\.mysql-gate-creds|secrets?\.)",
    re.I)
TEXT_EXT = {"php", "blade", "py", "js", "mjs", "cjs", "ts", "tsx", "jsx", "vue", "svelte", "json", "md", "txt",
            "sh", "zsh", "bash", "yml", "yaml", "toml", "ini", "conf", "sql", "css", "scss", "less", "html",
            "xml", "csv", "tsv", "log", "go", "rs", "java", "kt", "swift", "rb", "c", "h", "cpp", "hpp", "lock", "plist"}


# Secret for POST /prompt. Only a page served from this origin can read it
# (GET /token has no CORS headers), and the custom header forces a CORS
# preflight we never answer, so other websites cannot send prompts.
TOKEN = secrets.token_urlsafe(24)
SESSIONS_DIR = os.path.join(HOME, ".claude", "sessions")

# Types text into the iTerm2 session that owns a tty. Text arrives as argv,
# never pasted into the script source. Bracketed paste keeps newlines from
# submitting early; a final Enter sends it.
ITERM_SCRIPT = """
on run argv
  set theTty to item 1 of argv
  set theText to item 2 of argv
  set esc to ASCII character 27
  tell application "iTerm2"
    repeat with w in windows
      repeat with t in tabs of w
        repeat with s in sessions of t
          if tty of s is theTty then
            tell s to write text (esc & "[200~" & theText & esc & "[201~") newline NO
            delay 0.35
            tell s to write text (ASCII character 13) newline NO
            return "ok"
          end if
        end repeat
      end repeat
    end repeat
  end tell
  return "notfound"
end run
"""


def session_tty(sid):
    """tty of the live, foreground Claude Code process for a session id."""
    best = None
    for f in os.listdir(SESSIONS_DIR) if os.path.isdir(SESSIONS_DIR) else []:
        if not f.endswith(".json"):
            continue
        try:
            d = json.load(open(os.path.join(SESSIONS_DIR, f)))
        except Exception:
            continue
        if d.get("sessionId") != sid or d.get("kind") != "interactive":
            continue
        pid = int(d.get("pid") or 0)
        try:
            os.kill(pid, 0)
        except Exception:
            continue
        out = subprocess.run(["ps", "-o", "tty=,stat=", "-p", str(pid)], capture_output=True, text=True).stdout.split()
        if len(out) < 2 or out[0] in ("?", "??"):
            continue
        tty, fg = "/dev/" + out[0], "+" in out[1]
        if fg or best is None:
            best = tty
    return best


def clean_prompt(text):
    # drop control chars (ESC would let text escape bracketed paste); keep \n and \t
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    return "".join(c for c in text if c in "\n\t" or (ord(c) >= 32 and ord(c) != 127)).strip()


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=BASE, **kw)

    def log_message(self, *a):          # quiet
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_GET(self):
        if self.headers.get("Host", "") not in ALLOWED_HOSTS:
            return self.send_error(403, "bad host")
        u = urlparse(self.path)
        if u.path == "/file":
            return self.serve_file(parse_qs(u.query).get("path", [""])[0])
        if u.path == "/linkinfo":
            return self.link_info(parse_qs(u.query).get("url", [""])[0])
        if u.path == "/token":
            return self.send_json({"token": TOKEN})
        return super().do_GET()

    def do_POST(self):
        if self.headers.get("Host", "") not in ALLOWED_HOSTS:
            return self.send_error(403, "bad host")
        if urlparse(self.path).path != "/prompt":
            return self.send_error(404, "not found")
        if not secrets.compare_digest(self.headers.get("X-Viewer-Token", ""), TOKEN):
            return self.send_json({"error": "bad token"}, 403)
        try:
            n = int(self.headers.get("Content-Length") or 0)
            if n > 100_000:
                return self.send_json({"error": "too long"}, 413)
            body = json.loads(self.rfile.read(n) or b"{}")
        except Exception:
            return self.send_json({"error": "bad request"}, 400)
        sid, text = str(body.get("sid", "")), clean_prompt(str(body.get("text", "")))
        if not re.fullmatch(r"[0-9a-f-]{36}", sid) or not text:
            return self.send_json({"error": "missing session or text"}, 400)
        tty = session_tty(sid)
        if not tty:
            return self.send_json({"error": "no_terminal"}, 409)
        try:
            r = subprocess.run(["osascript", "-", tty, text], input=ITERM_SCRIPT, capture_output=True, text=True, timeout=10)
        except Exception as e:
            return self.send_json({"error": "osascript: " + str(e)[:120]}, 500)
        res = (r.stdout or "").strip()
        if res == "ok":
            return self.send_json({"ok": True})
        if res == "notfound":
            return self.send_json({"error": "not_iterm"}, 409)
        return self.send_json({"error": (r.stderr or res or "failed").strip()[:200]}, 500)

    def send_json(self, obj, code=200):
        data = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def link_info(self, url):
        """Can this page be shown in an iframe? Plus title/description/image for a
        preview card when it can't. Public http(s) hosts only (no LAN/localhost)."""
        info = {"url": url, "embeddable": False}
        try:
            pu = urlparse(url)
            if pu.scheme not in ("http", "https") or not pu.hostname:
                return self.send_json(info)
            for fam, _, _, _, addr in socket.getaddrinfo(pu.hostname, None):
                ip = ipaddress.ip_address(addr[0])
                if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved:
                    return self.send_json(info)
            info["site"] = pu.hostname
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (Macintosh) claude-rtl-viewer",
                                                        "Accept": "text/html,*/*;q=0.8"})
            with urllib.request.urlopen(req, timeout=6) as r:
                h = r.headers
                xfo = (h.get("X-Frame-Options") or "").lower()
                csp = (h.get("Content-Security-Policy") or "").lower()
                fa = re.search(r"frame-ancestors([^;]*)", csp)
                blocked = bool(xfo) or (fa is not None and "*" not in fa.group(1))
                info["embeddable"] = not blocked
                info["site"] = pu.hostname
                if "html" in (h.get("Content-Type") or ""):
                    page = r.read(400_000).decode("utf-8", "replace")
                    def meta(*names):
                        for n in names:
                            m = (re.search(r'<meta[^>]+(?:property|name)=["\']%s["\'][^>]*content=["\']([^"\']*)' % re.escape(n), page, re.I)
                                 or re.search(r'<meta[^>]+content=["\']([^"\']*)["\'][^>]*(?:property|name)=["\']%s["\']' % re.escape(n), page, re.I))
                            if m: return htmlmod.unescape(m.group(1)).strip()
                        return ""
                    t = re.search(r"<title[^>]*>(.*?)</title>", page, re.I | re.S)
                    info["title"] = meta("og:title", "twitter:title") or (htmlmod.unescape(t.group(1)).strip() if t else "")
                    info["desc"] = meta("og:description", "description", "twitter:description")[:400]
                    img = meta("og:image", "twitter:image")
                    if img: info["image"] = urllib.parse.urljoin(url, img)
                    info["siteName"] = meta("og:site_name")
        except Exception as e:
            info["error"] = str(e)[:200]
        return self.send_json(info)

    def serve_file(self, raw):
        p = os.path.realpath(os.path.expanduser(re.sub(r":\d+(:\d+)?$", "", raw.strip())))
        # normcase + "/" so the checks also hold on Windows (case-insensitive, "\" paths)
        if not os.path.normcase(p).startswith(os.path.normcase(HOME) + os.sep) or SECRET.search(p.replace(os.sep, "/")):
            return self.send_error(403, "not allowed")
        if not os.path.isfile(p):
            return self.send_error(404, "not found")
        size = os.path.getsize(p)
        if size > MAX_BYTES:
            return self.send_error(413, "file too large")
        ext = p.rsplit(".", 1)[-1].lower() if "." in os.path.basename(p) else ""
        ctype = mimetypes.guess_type(p)[0] or ""
        if ext in TEXT_EXT or not ctype or ctype.startswith("text/") or ctype in ("application/json", "application/javascript"):
            ctype = "text/plain; charset=utf-8"   # show source, never run it
        with open(p, "rb") as f:
            data = f.read()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "sandbox")
        self.end_headers()
        self.wfile.write(data)


if __name__ == "__main__":
    os.chdir(BASE)
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"serving {BASE} on http://127.0.0.1:{PORT}", file=sys.stderr)
    srv.serve_forever()
