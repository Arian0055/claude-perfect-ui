#!/usr/bin/env python3
"""
claude-perfect-ui web server (replaces `python3 -m http.server`).

- Serves the runtime folder (~/.claude/claude-perfect-ui): index.html, sessions/, media/.
- GET /file?path=/abs/or/~/path  -> the raw file, so the viewer can show any file
  the transcript mentions (code with syntax colors, images) in its modal.
- No access log (the old server.log grew to 120 MB).

Safety: binds 127.0.0.1 only; rejects requests whose Host header is not
localhost (blocks DNS-rebinding pages from reading files); /file only serves
regular files under $HOME, max 5 MB, and never secret-looking paths.
"""
import os, re, sys, json, glob, time, socket, secrets, subprocess, ipaddress, mimetypes, html as htmlmod
import urllib.request, urllib.parse
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from urllib.parse import urlparse, parse_qs

HOME = os.path.expanduser("~")
BASE = os.path.join(HOME, ".claude", "claude-perfect-ui")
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
def _load_token():
    """Same token across restarts (kept in a 600 file), so open pages keep working
    after the server restarts instead of failing with "bad token"."""
    path = os.path.join(BASE, ".token")
    try:
        t = open(path).read().strip()
        if len(t) >= 24:
            return t
    except OSError:
        pass
    t = secrets.token_urlsafe(24)
    try:
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            f.write(t)
    except OSError:
        pass
    return t


TOKEN = _load_token()
SESSIONS_DIR = os.path.join(HOME, ".claude", "sessions")

# Types text into the iTerm2 session that owns a tty. Text arrives as argv,
# never pasted into the script source. Bracketed paste keeps newlines from
# submitting early; a final Enter sends it.
ITERM_SCRIPT = """
on run argv
  set theTty to item 1 of argv
  set theText to item 2 of argv
  set esc to ASCII character 27
  -- items 3.. are image paths: each pasted alone becomes [Image #n] in Claude Code
  set imgs to {}
  if (count of argv) > 2 then set imgs to items 3 thru -1 of argv
  if application "iTerm2" is not running then return "notfound"
  tell application "iTerm2"
    repeat with w in windows
      repeat with t in tabs of w
        repeat with s in sessions of t
          if tty of s is theTty then
            repeat with p in imgs
              tell s to write text (esc & "[200~" & p & esc & "[201~") newline NO
              delay 0.5
            end repeat
            if theText is not "" then
              if (count of imgs) > 0 then set theText to " " & theText
              tell s to write text (esc & "[200~" & theText & esc & "[201~") newline NO
            end if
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


UPLOADS = os.path.join(BASE, "media", "uploads")
IMG_TYPES = {"image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp"}


def save_images(images):
    """Pasted/dropped images arrive as data URLs; save them and return file paths."""
    import base64, hashlib
    if not isinstance(images, list) or len(images) > 8:
        raise ValueError("too many images (max 8)")
    os.makedirs(UPLOADS, exist_ok=True)
    out = []
    for im in images:
        m = re.match(r"data:(image/[a-z+]+);base64,(.+)$", str((im or {}).get("data", "")), re.S)
        if not m or m.group(1) not in IMG_TYPES:
            raise ValueError("unsupported image type")
        raw = base64.b64decode(m.group(2), validate=False)
        if len(raw) > 10_000_000:
            raise ValueError("image too large (max 10 MB)")
        p = os.path.join(UPLOADS, hashlib.sha1(raw).hexdigest()[:16] + "." + IMG_TYPES[m.group(1)])
        if not os.path.exists(p):
            with open(p, "wb") as f:
                f.write(raw)
        out.append(p)
    return out


# ---------- slash menu: built-in commands, skills, custom commands, plugins ----------
BUILTINS = [
    ("clear", "Start a new conversation (clears the context)"), ("compact", "Summarize the conversation to free context"),
    ("model", "Pick the model"), ("effort", "Set how hard Claude thinks"), ("context", "Show what fills the context window"),
    ("cost", "Show token use and cost"), ("resume", "Resume an older session"), ("init", "Create a CLAUDE.md for this project"),
    ("memory", "Edit memory files"), ("agents", "Manage subagents"), ("mcp", "Manage MCP servers"),
    ("permissions", "Allow / deny tool rules"), ("status", "Version, model, account"), ("config", "Open settings"),
    ("help", "List commands"), ("fast", "Toggle fast mode"), ("review", "Review a pull request"), ("exit", "Quit Claude Code"),
]
_usage = {"t": 0, "counts": {}}


def _frontmatter(path):
    """name/description from a SKILL.md or command .md header."""
    meta = {}
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            head = f.read(4000)
    except Exception:
        return meta
    m = re.match(r"---\s*\n(.*?)\n---", head, re.S)
    if m:
        for line in m.group(1).splitlines():
            k, _, v = line.partition(":")
            if k.strip() in ("name", "description") and v.strip():
                meta[k.strip()] = v.strip().strip("\"'")
    if "description" not in meta:   # first real text line
        body = head[m.end():] if m else head
        for line in body.splitlines():
            line = line.strip().lstrip("#").strip()
            if line:
                meta["description"] = line[:200]; break
    return meta


HISTORY = os.path.join(HOME, ".claude", "history.jsonl")


def usage_counts():
    """How often each /command was typed, from Claude Code's prompt history (cached by file mtime)."""
    try:
        mt = os.path.getmtime(HISTORY)
    except OSError:
        return {}
    if _usage["t"] == mt:
        return _usage["counts"]
    counts = {}
    with open(HISTORY, encoding="utf-8", errors="replace") as f:
        for m in re.finditer(r'"display":"/([A-Za-z0-9:_-]+)', f.read()):
            counts[m.group(1)] = counts.get(m.group(1), 0) + 1
    _usage.update(t=mt, counts=counts)
    return counts


def prompt_history(cwd, limit=200):
    """Your earlier prompts in this project, newest first (for the up-arrow in the prompt box)."""
    out, seen = [], set()
    try:
        with open(HISTORY, "rb") as f:
            f.seek(0, 2); size = f.tell(); f.seek(max(0, size - 4_000_000))
            lines = f.read().decode("utf-8", "replace").splitlines()
    except OSError:
        return out
    for line in reversed(lines):
        try:
            e = json.loads(line)
        except Exception:
            continue
        d = (e.get("display") or "").strip()
        if not d or (cwd and e.get("project") != cwd) or d in seen or re.fullmatch(r"\[Image #\d+\]", d):
            continue
        seen.add(d); out.append(d)
        if len(out) >= limit:
            break
    return out


def _session_cwd(sid):
    try:
        with open(os.path.join(BASE, "sessions", "index.tsv"), encoding="utf-8") as f:
            for line in f:
                c = line.rstrip("\n").split("\t")
                if c[0] == sid and len(c) > 9:
                    return c[9]
    except Exception:
        pass
    return ""


def list_commands(sid):
    items = {}
    def add(name, desc, kind, src=""):
        if name and name not in items:
            items[name] = {"name": name, "desc": (desc or "")[:220], "kind": kind, "src": src}
    def scan(root, kind, prefix="", src=""):
        if not os.path.isdir(root):
            return
        sk = os.path.join(root, "skills")
        if os.path.isdir(sk):
            for d in sorted(os.listdir(sk)):
                f = os.path.join(sk, d, "SKILL.md")
                if os.path.isfile(f):
                    fm = _frontmatter(f); add(prefix + (fm.get("name") or d), fm.get("description"), kind, src)
        cm = os.path.join(root, "commands")
        if os.path.isdir(cm):
            for dp, _, fs in os.walk(cm):
                for fn in sorted(fs):
                    if fn.endswith(".md"):
                        rel = os.path.relpath(os.path.join(dp, fn), cm)[:-3].replace(os.sep, ":")
                        add(prefix + rel, _frontmatter(os.path.join(dp, fn)).get("description"), "command", src)
    cwd = _session_cwd(sid)
    if cwd:
        scan(os.path.join(cwd, ".claude"), "project", src="project")
    scan(os.path.join(HOME, ".claude"), "skill", src="you")
    try:
        conf = json.load(open(os.path.join(HOME, ".claude", "settings.json")))
        enabled = {k for k, v in (conf.get("enabledPlugins") or {}).items() if v}
        inst = json.load(open(os.path.join(HOME, ".claude", "plugins", "installed_plugins.json")))
        for key, recs in (inst.get("plugins") or inst).items():
            if key in enabled and recs:
                plug = key.split("@")[0]
                scan(recs[0].get("installPath", ""), "plugin", plug + ":", plug)
    except Exception:
        pass
    for n, d in BUILTINS:
        add(n, d, "builtin")
    counts = usage_counts()
    for it in items.values():
        it["uses"] = counts.get(it["name"], 0)
    return sorted(items.values(), key=lambda x: (-x["uses"], x["kind"] != "builtin", x["name"]))


# ---------- model menu: built-in lineup + models you used / configured ----------
KNOWN_MODELS = ["claude-fable-5-2", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"]
# ids the installed Claude Code knows as "<id>[1m]" (1M-token context variant)
ONE_M = {"claude-opus-5-5", "claude-sonnet-5-5", "claude-opus-4-8", "claude-opus-4-6", "claude-sonnet-4-6", "claude-sonnet-4-5", "claude-fable-5-1"}
FAMILIES = ["fable", "opus", "sonnet", "haiku"]
MODEL_RX = re.compile(r"claude-(fable|opus|sonnet|haiku)-(\d)(?:-(\d{1,2}))?(?:-\d{8})?(?:\[1m\])?$")
_seen_models = {"files": {}, "t": 0, "ids": {}}


def _parse_model(mid):
    m = MODEL_RX.match(mid or "")
    if not m:
        return None
    fam, major, minor = m.group(1), m.group(2), m.group(3)
    return {"id": "claude-%s-%s%s" % (fam, major, "-" + minor if minor else ""), "family": fam,
            "version": major + ("." + minor if minor else ""), "v": (int(major), int(minor or 0))}


def _models_seen():
    """Model ids in the tail (64 KB) of your 200 newest transcripts; per-file mtime cache, 20 s overall cache."""
    import glob, time
    c = _seen_models
    if time.time() - c["t"] < 20:
        return c["ids"]
    files = []
    for p in glob.glob(os.path.join(HOME, ".claude", "projects", "*", "*.jsonl")):
        try:
            files.append((os.path.getmtime(p), p))
        except OSError:
            pass
    files.sort(reverse=True)
    cache, ids = {}, {}
    for mt, p in files[:200]:
        old = c["files"].get(p)
        if old and old[0] == mt:
            found = old[1]
        else:
            found = {}
            try:
                with open(p, "rb") as f:
                    f.seek(0, 2); f.seek(max(0, f.tell() - 65536))
                    for m in re.finditer(rb'"model":"(claude-[a-z0-9-]+)', f.read()):
                        k = m.group(1).decode(); found[k] = found.get(k, 0) + 1
            except OSError:
                pass
        cache[p] = (mt, found)
        for k, n in found.items():
            ids[k] = ids.get(k, 0) + n
    c.update(files=cache, t=time.time(), ids=ids)
    return ids


def list_models(sid=""):
    try:
        conf = json.load(open(os.path.join(HOME, ".claude", "settings.json")))
    except Exception:
        conf = {}
    default = str(conf.get("model") or "")
    src = {}                                             # base id -> set of sources
    def add(mid, how):
        p = _parse_model(mid)
        if p:
            src.setdefault(p["id"], set()).add(how)
    for k in KNOWN_MODELS:
        add(k, "known")
    add(default, "settings")
    for k in (conf.get("modelSettings") or {}):
        add(k, "settings")
    seen = _models_seen()
    for k in seen:
        add(k, "used")
    cur = ""
    if sid:
        try:
            with open(os.path.join(BASE, "sessions", "index.tsv"), encoding="utf-8") as f:
                for line in f:
                    c = line.rstrip("\n").split("\t")
                    if c[0] == sid and len(c) > 13:
                        cur = (_parse_model(c[13]) or {}).get("id", "")
        except Exception:
            pass
    items = []
    for mid, how in src.items():
        p = _parse_model(mid)
        uses = sum(n for k, n in seen.items() if (_parse_model(k) or {}).get("id") == mid)
        items.append({"id": mid, "family": p["family"], "version": p["version"], "v": p["v"],
                      "label": p["family"].capitalize() + " " + p["version"], "oneM": mid in ONE_M,
                      "uses": uses, "sources": sorted(how), "current": mid == cur})
    items.sort(key=lambda x: (FAMILIES.index(x["family"]), tuple(-n for n in x["v"])))
    dp = _parse_model(default)
    for i, it in enumerate(items):
        newest = i == 0 or items[i - 1]["family"] != it["family"]
        if newest:
            it["alias"] = it["family"]
        it["older"] = not newest
        it["isDefault"] = bool(default) and (default.split("[")[0] == it.get("alias") or (dp or {}).get("id") == it["id"])
        del it["v"]
    return {"items": items, "default": default}


# ---------- projects & sessions (the Projects modal) ----------
PROJECTS_DIR = os.path.join(HOME, ".claude", "projects")
_meta_cache = {}      # transcript path -> (mtime, size, {"title", "cwd"})
_hist_cache = {"t": None, "first": {}, "last": {}}


def _history_prompts():
    """sessionId -> first / last prompt you typed (from history.jsonl, cached by mtime)."""
    try:
        mt = os.path.getmtime(HISTORY)
    except OSError:
        return {}, {}
    if _hist_cache["t"] != mt:
        first, last = {}, {}
        with open(HISTORY, encoding="utf-8", errors="replace") as f:
            for line in f:
                try:
                    e = json.loads(line)
                except Exception:
                    continue
                sid, d = e.get("sessionId"), (e.get("display") or "").strip()
                if not sid or not d or re.fullmatch(r"\[Image #\d+\]", d):
                    continue
                first.setdefault(sid, d[:300]); last[sid] = d[:300]
        _hist_cache.update(t=mt, first=first, last=last)
    return _hist_cache["first"], _hist_cache["last"]


def _transcript_meta(path):
    """Newest ai-title of one transcript (cached until the file changes).
    Titles repeat through the file, so the last 256 KB nearly always has the newest one."""
    try:
        st = os.stat(path)
    except OSError:
        return {"title": ""}
    c = _meta_cache.get(path)
    if c and c[0] == st.st_mtime and c[1] == st.st_size:
        return c[2]
    rx = re.compile(rb'"(?:aiTitle|customTitle)":"((?:[^"\\]|\\.)*)"')
    title = ""
    with open(path, "rb") as f:
        for start in ([max(0, st.st_size - 262144)] + ([0] if st.st_size > 262144 else [])):
            f.seek(start)
            found = rx.findall(f.read() if start == 0 else f.read(262144))
            if found:
                try:
                    title = json.loads(b'"' + found[-1] + b'"')
                except Exception:
                    pass
                break
    meta = {"title": title[:200]}
    _meta_cache[path] = (st.st_mtime, st.st_size, meta)
    return meta


def _warm_projects():
    try:
        for p in list_projects()[:15]:
            list_project_sessions(p["slug"])
    except Exception:
        pass


def _live_sessions():
    """sessionId -> pid for Claude Code processes that are running now."""
    live = {}
    for f in os.listdir(SESSIONS_DIR) if os.path.isdir(SESSIONS_DIR) else []:
        try:
            d = json.load(open(os.path.join(SESSIONS_DIR, f)))
            os.kill(int(d.get("pid") or 0), 0)
        except Exception:
            continue
        if d.get("sessionId"):
            live[d["sessionId"]] = int(d["pid"])
    return live


def _index_rows():
    rows = {}
    try:
        with open(os.path.join(BASE, "sessions", "index.tsv"), encoding="utf-8") as f:
            for line in f:
                c = line.rstrip("\n").split("\t")
                if len(c) > 11:
                    rows[c[0]] = {"busy": c[10] == "1", "phase": c[11]}
    except Exception:
        pass
    return rows


def _project_cwd(folder):
    """Real path of a ~/.claude/projects/<slug> folder (read from its newest transcript)."""
    fs = sorted((e for e in os.scandir(folder) if e.name.endswith(".jsonl")), key=lambda e: -e.stat().st_mtime)
    for e in fs[:3]:
        try:
            with open(e.path, "rb") as f:
                for i, line in enumerate(f):
                    m = re.search(rb'"cwd":\s*"((?:[^"\\]|\\.)*)"', line)
                    if m:
                        return json.loads(b'"' + m.group(1) + b'"')
                    if i > 200:
                        break
        except OSError:
            pass
    return ""


def list_projects():
    live = _live_sessions()
    out = []
    for d in os.scandir(PROJECTS_DIR) if os.path.isdir(PROJECTS_DIR) else []:
        if not d.is_dir():
            continue
        fs = [e for e in os.scandir(d.path) if e.name.endswith(".jsonl")]
        if not fs:
            continue
        cwd = _project_cwd(d.path)
        if not cwd:
            continue
        sids = {e.name[:-6] for e in fs}
        out.append({"slug": d.name, "cwd": cwd, "name": os.path.basename(cwd.rstrip("/")) or cwd, "count": len(fs),
                    "mtime": int(max(e.stat().st_mtime for e in fs)), "live": len(sids & live.keys()),
                    "exists": os.path.isdir(cwd)})
    return sorted(out, key=lambda p: -p["mtime"])


def list_project_sessions(slug):
    if not re.fullmatch(r"[A-Za-z0-9._-]+", slug or ""):
        return []
    folder = os.path.join(PROJECTS_DIR, slug)
    if not os.path.isdir(folder):
        return []
    first, last = _history_prompts()
    live, idx = _live_sessions(), _index_rows()
    out = []
    for e in sorted((e for e in os.scandir(folder) if e.name.endswith(".jsonl")), key=lambda e: -e.stat().st_mtime)[:200]:
        sid = e.name[:-6]
        st = e.stat()
        meta = _transcript_meta(e.path)
        if not meta["title"] and sid not in first and st.st_size < 4000:
            continue    # empty session (opened and closed with no prompt)
        row = idx.get(sid, {})
        phase = row.get("phase", "")
        state = "idle"
        if sid in live:
            state = "needs" if phase in ("tool:AskUserQuestion", "tool:ExitPlanMode") else ("working" if row.get("busy") else "open")
        out.append({"sid": sid, "title": meta["title"], "first": first.get(sid, ""), "last": last.get(sid, ""),
                    "mtime": int(st.st_mtime), "size": st.st_size, "state": state})
    return out


# ---------- search inside messages (all sessions, all projects) ----------
# A small in-memory index holds only your prompts and Claude's text blocks
# (about 2% of the 1.9 GB of transcripts). It is built once in the background
# (ripgrep pre-filters the lines), then each search reads only bytes appended
# since the last one. Until it is ready, searches fall back to ripgrep directly.
import threading
RG = next((p for p in ("/usr/local/bin/rg", "/opt/homebrew/bin/rg", "/usr/bin/rg") if os.path.isfile(p)), None)
_search_cache = {}    # (q, slug, start) -> (time, result)
SKIP_TEXT = re.compile(r"^\s*(<(command-|local-command|bash-|task-notification|system-reminder|user-prompt-submit-hook|agent-message)"
                       r"|Another Claude session sent a message|Base directory for this skill:|This session is being continued|\[Request interrupted)", re.I)
STRIP_TAGS = re.compile(r"<(system-reminder|user-prompt-submit-hook)>[\s\S]*?</\1>", re.I)
NOT_TEXT = (b'"type":"tool_result"', b'"type":"tool_use"', b'"isMeta":true', b'"type":"thinking"', b'"type":"redacted_thinking"')
_sidx = {"files": {}, "ready": False, "lock": threading.Lock()}   # path -> {size, mtime, cwd, entries, uuids}


def _event_texts(ev):
    """(role, text) for one transcript line, or None: only human prompts and assistant text blocks."""
    t = ev.get("type")
    if t not in ("user", "assistant") or ev.get("isMeta") or ev.get("isSidechain") or ev.get("isCompactSummary"):
        return None
    c = (ev.get("message") or {}).get("content")
    parts = [c] if isinstance(c, str) else [b.get("text", "") for b in (c or []) if isinstance(b, dict) and b.get("type") == "text"]
    if t == "user" and isinstance(c, list) and any(isinstance(b, dict) and b.get("type") == "tool_result" for b in c):
        return None
    txt = "\n".join(p for p in parts if p and not (t == "user" and SKIP_TEXT.match(p)))
    txt = STRIP_TAGS.sub("", txt).strip()
    return ("you" if t == "user" else "claude", txt) if txt else None


def _snippet(txt, a, b, pad=80):
    s, e = max(0, a - pad), min(len(txt), b + pad)
    out = re.sub(r"\s+", " ", re.sub(r"\*\*|`{1,3}|^#+ ", "", txt[s:e], flags=re.M)).strip()
    return ("…" if s else "") + out + ("…" if e < len(txt) else "")


def _main_transcripts(slug=""):
    roots = [os.path.join(PROJECTS_DIR, slug)] if slug else [d.path for d in os.scandir(PROJECTS_DIR) if d.is_dir()]
    out = []
    for r in roots:
        try:
            out += [(e.path, e.stat()) for e in os.scandir(r) if e.name.endswith(".jsonl")]
        except OSError:
            pass
    return out


def _rg_text_lines(paths, pat=None, timeout=60):
    """(path, line) for transcript lines that may hold prompt / reply text (2nd rg drops tool lines)."""
    a = [RG, "-a", "-N", "--no-messages", "--with-filename", "--null", "-M", "300000", "-F"]
    a += ["-i", "-e", pat] if pat else ["-e", '"type":"user"', "-e", '"type":"assistant"']
    p1 = subprocess.Popen(a + list(paths), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    p2 = subprocess.Popen([RG, "-a", "-v", "-F", "-e", '"type":"tool_result"', "-e", '"type":"tool_use"', "-e", '"isMeta":true', "-e", '"type":"thinking"', "-e", "[Omitted long line"],
                          stdin=p1.stdout, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    p1.stdout.close()
    try:
        data = p2.communicate(timeout=timeout)[0]
    finally:
        p1.kill(); p2.kill(); p1.wait()
    for raw in data.split(b"\n"):
        f, _, line = raw.partition(b"\0")
        if line:
            yield f.decode("utf-8", "replace"), line


B64 = re.compile(rb'"data":"[A-Za-z0-9+/=]{200,}"')


def _idx_add(rec, line):
    if any(k in line for k in NOT_TEXT):
        return
    if b'"base64"' in line:
        line = B64.sub(b'"data":""', line)               # pasted images: never searched, slow to parse
    try:
        ev = json.loads(line)
    except Exception:
        return
    rt = _event_texts(ev)
    u = ev.get("uuid", "")
    if not rt or u in rec["uuids"]:
        return
    rec["uuids"].add(u)
    if ev.get("cwd"):
        rec["cwd"] = ev["cwd"]
    rec["entries"].append((rt[0], ev.get("timestamp", ""), u, rt[1], rt[1].lower()))


def _idx_new(st):
    return {"size": st.st_size, "mtime": st.st_mtime, "cwd": "", "entries": [], "uuids": set()}


def _idx_build():
    import time
    t0 = time.time()
    try:
        files = _main_transcripts()
        recs = {p: _idx_new(st) for p, st in files}
        paths = [p for p, _ in files]
        for i in range(0, len(paths), 48):
            for f, line in _rg_text_lines(paths[i:i + 48], timeout=120):
                if f in recs:
                    _idx_add(recs[f], line)
        with _sidx["lock"]:
            _sidx["files"] = recs; _sidx["ready"] = True
        print("search index: %d files, %d messages, %.1fs" % (len(recs), sum(len(r["entries"]) for r in recs.values()), time.time() - t0), file=sys.stderr)
    except Exception as e:
        print("search index failed:", e, file=sys.stderr)


def _idx_refresh():
    """Read what was appended to each transcript since the last search (JSONL only grows)."""
    files = _main_transcripts()
    recs, live = _sidx["files"], set()
    for p, st in files:
        live.add(p)
        rec = recs.get(p)
        if rec and rec["size"] == st.st_size:
            continue
        if not rec or st.st_size < rec["size"]:
            rec = recs[p] = _idx_new(st); rec["size"] = 0
        try:
            with open(p, "rb") as f:
                start = max(0, rec["size"] - 262144)          # step back: the last read may have cut a line in half
                f.seek(start); data = f.read()
        except OSError:
            continue
        pos = start
        if start:
            k = data.find(b"\n") + 1; data = data[k:]; pos += k
        end = data.rfind(b"\n")
        for line in data[:end + 1].split(b"\n"):
            if line and (b'"type":"user"' in line or b'"type":"assistant"' in line):
                _idx_add(rec, line)
        if end >= 0:
            rec["size"] = pos + end + 1                       # only whole lines count as read
        rec["mtime"] = st.st_mtime
    for p in [p for p in recs if p not in live]:
        del recs[p]


def _search_index(q, slug, start, limit, per_session, t0, budget):
    import time
    with _sidx["lock"]:
        _idx_refresh()
        items = sorted(_sidx["files"].items(), key=lambda kv: -kv[1]["mtime"])
    if slug:
        items = [kv for kv in items if os.path.basename(os.path.dirname(kv[0])) == slug]
    ql, rx = q.lower(), re.compile(re.escape(q), re.I)
    out, per, i = [], {}, start
    while i < len(items) and len(out) < limit and time.time() - t0 < budget:
        f, rec = items[i]; i += 1
        sid = os.path.basename(f)[:-6]
        for role, ts, u, txt, low in reversed(rec["entries"]):
            if ql not in low:
                continue
            m = rx.search(txt)
            a, b = (m.start(), m.end()) if m else (low.find(ql), low.find(ql) + len(ql))
            out.append(_hit(f, sid, rec["cwd"], role, ts, u, _snippet(txt, a, b)))
            per[sid] = per.get(sid, 0) + 1
            if per[sid] >= per_session or len(out) >= limit:
                break
    return out, i, len(items)


def _hit(f, sid, cwd, role, ts, uuid, snip):
    slug = os.path.basename(os.path.dirname(f))
    return {"sid": sid, "slug": slug, "cwd": cwd, "project": os.path.basename(cwd.rstrip("/")) or slug,
            "title": _transcript_meta(f)["title"] or _history_prompts()[0].get(sid, "")[:120],
            "ts": ts, "role": role, "snippet": snip, "uuid": uuid}


def _search_rg(q, slug, start, limit, per_session, t0, budget):
    """Before the index is ready: ripgrep over the newest transcripts first, in growing batches."""
    import time
    paths = [p for p, st in sorted(_main_transcripts(slug), key=lambda x: -x[1].st_mtime)]
    rx, pat = re.compile(re.escape(q), re.I), json.dumps(q, ensure_ascii=False)[1:-1]   # same escaping as the .jsonl text
    out, per, i, batch = [], {}, start, 16
    while RG and i < len(paths) and len(out) < limit and time.time() - t0 < budget:
        chunk = paths[i:i + batch]; i += len(chunk); batch = min(batch * 2, 128)
        by_file = {}
        try:
            for f, line in _rg_text_lines(chunk, pat, timeout=max(0.3, budget + 0.5 - (time.time() - t0))):
                by_file.setdefault(f, []).append(line)
        except Exception:
            pass
        for f in chunk:
            rec = _idx_new(os.stat(f)) if f in by_file else None
            for line in reversed(by_file.get(f, [])):
                _idx_add(rec, line)
            sid = os.path.basename(f)[:-6]
            for role, ts, u, txt, low in (rec["entries"] if rec else []):
                m = rx.search(txt)
                if not m or per.get(sid, 0) >= per_session or len(out) >= limit:
                    continue
                per[sid] = per.get(sid, 0) + 1
                out.append(_hit(f, sid, rec["cwd"], role, ts, u, _snippet(txt, m.start(), m.end())))
    return out, i, len(paths)


def search_messages(q, slug="", start=0, limit=60, budget=1.5, per_session=6):
    import time
    t0 = time.time()
    q = q.strip()
    key = (q.lower(), slug, start)
    hit = _search_cache.get(key)
    if hit and time.time() - hit[0] < 5:
        return hit[1]
    fn = _search_index if _sidx["ready"] else _search_rg
    out, nxt, total = fn(q, slug, start, limit, per_session, t0, budget)
    res = {"items": out, "more": nxt < total, "next": nxt, "files": total, "indexed": _sidx["ready"], "ms": int((time.time() - t0) * 1000)}
    if len(_search_cache) > 50:
        _search_cache.clear()
    _search_cache[key] = (time.time(), res)
    return res


def message_context(slug, sid, uuid, around=4):
    """A few prompts / replies around one message, for the read-only preview in the Projects modal."""
    if not re.fullmatch(r"[A-Za-z0-9._-]+", slug or "") or not re.fullmatch(r"[0-9a-f-]{36}", sid or ""):
        return []
    p = os.path.join(PROJECTS_DIR, slug, sid + ".jsonl")
    msgs, at = [], -1
    try:
        with open(p, "rb") as f:
            for line in f:
                if b'"type":"user"' not in line and b'"type":"assistant"' not in line:
                    continue
                try:
                    ev = json.loads(line)
                except Exception:
                    continue
                rt = _event_texts(ev)
                if not rt:
                    continue
                if ev.get("uuid") == uuid:
                    at = len(msgs)
                msgs.append({"role": rt[0], "ts": ev.get("timestamp", ""), "text": rt[1][:6000], "hit": ev.get("uuid") == uuid})
    except OSError:
        return []
    if at < 0:
        return msgs[-around * 2:]
    return msgs[max(0, at - around):at + around + 1]


def clone_session(sid):
    """Copy a session under a new id, like `claude --resume <sid> --fork-session`, but with
    no terminal: every line's sessionId is rewritten, the original is never touched.
    The copy shows up as a new (closed) tab; prompts to it run in the background.
    Returns (http code, result dict)."""
    import uuid, glob
    if not re.fullmatch(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", sid or ""):
        return 400, {"error": "bad session"}
    root = os.path.realpath(PROJECTS_DIR) + os.sep
    found = [p for p in glob.glob(os.path.join(PROJECTS_DIR, "*", sid + ".jsonl"))
             if os.path.realpath(p).startswith(root) and os.path.isfile(p) and not os.path.islink(p)]
    if not found:
        return 404, {"error": "not found"}
    src = max(found, key=os.path.getmtime)               # same id in 2 folders (renamed project): the live copy
    new = str(uuid.uuid4())
    dst = os.path.join(os.path.dirname(src), new + ".jsonl")
    tmp = dst + ".tmp"
    with open(src, "r", encoding="utf-8", errors="replace") as f, open(tmp, "w", encoding="utf-8") as out:
        for line in f:
            if not line.strip():
                continue
            try:
                j = json.loads(line)
            except Exception:
                continue                                  # a half-written last line: skip it
            if isinstance(j, dict) and j.get("sessionId") == sid:
                j["sessionId"] = new
            out.write(json.dumps(j, ensure_ascii=False, separators=(",", ":")) + "\n")   # same compact form as Claude
    os.replace(tmp, dst)
    return 200, {"ok": True, "sid": new}


def delete_session(sid):
    """Move one transcript (+ its <sid>/ subagent folder) to ~/.Trash/claude-sessions/<date>/.
    Never rm's Claude's files; only the viewer's own cache files (sessions/<sid>*, offsets, archive) are removed.
    Returns (http code, result dict)."""
    import shutil, time, glob
    if not re.fullmatch(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", sid or ""):
        return 400, {"error": "bad session"}
    if sid in _live_sessions():
        return 409, {"error": "open"}
    root = os.path.realpath(PROJECTS_DIR) + os.sep
    found = [p for p in glob.glob(os.path.join(PROJECTS_DIR, "*", sid + ".jsonl"))
             if os.path.realpath(p).startswith(root) and os.path.isfile(p) and not os.path.islink(p)]
    if not found:
        return 404, {"error": "not found"}
    moved = []; dest = ""
    for src in found:                                     # same id in 2 folders (renamed project): trash every copy
        slug = os.path.basename(os.path.dirname(src))
        dest = os.path.join(HOME, ".Trash", "claude-sessions", time.strftime("%Y-%m-%d"), slug)
        os.makedirs(dest, exist_ok=True)
        for p in (src, os.path.join(os.path.dirname(src), sid)):
            if os.path.lexists(p) and os.path.realpath(p).startswith(root):
                to = os.path.join(dest, os.path.basename(p))
                if os.path.lexists(to):
                    to += "." + time.strftime("%H%M%S")
                shutil.move(p, to); moved.append(to)
    for pat in ("sessions/" + sid + "*", "offsets/" + sid + "*", "archive/" + sid + "*"):   # the viewer's own cache
        for p in glob.glob(os.path.join(BASE, pat)):
            if os.path.isfile(p) and not os.path.islink(p):
                try:
                    os.remove(p)
                except OSError:
                    pass
    with _sidx["lock"]:
        for src in found: _sidx["files"].pop(src, None)
    _search_cache.clear()
    return 200, {"ok": True, "trash": dest, "moved": moved}


# Opens a new iTerm2 tab (or focuses the tab that already runs the session).
LAUNCH_SCRIPT = """
on run argv
  set mode to item 1 of argv
  set arg to item 2 of argv
  tell application "iTerm2"
    -- "newbg": open the tab but leave iTerm behind the viewer (no activate)
    if mode is not "newbg" then activate
    if mode is "focus" then
      repeat with w in windows
        repeat with t in tabs of w
          repeat with s in sessions of t
            if tty of s is arg then
              select w
              tell t to select
              tell s to select
              return "ok"
            end if
          end repeat
        end repeat
      end repeat
      return "notfound"
    end if
    if (count of windows) = 0 then
      create window with default profile
    else
      tell current window to create tab with default profile
    end if
    delay 0.4
    tell current session of current window to write text arg
    return "ok"
  end tell
end run
"""


def session_cwd(sid):
    """Folder the session last ran in (newest "cwd" in its transcript). Claude finds a
    session by folder, so after a folder rename the old path would not work."""
    for p in glob.glob(os.path.join(PROJECTS_DIR, "*", sid + ".jsonl")):
        try:
            with open(p, "rb") as f:
                f.seek(max(0, os.path.getsize(p) - 262144))
                found = re.findall(rb'"cwd":\s*"((?:[^"\\]|\\.)*)"', f.read())
        except OSError:
            continue
        for raw in reversed(found):
            try:
                cwd = json.loads(b'"' + raw + b'"')
            except ValueError:
                continue
            if os.path.isdir(cwd):
                return cwd
    return None


BG_PROCS = {}   # sid -> Popen of a background `claude -p` run


_CLAUDE_BIN = None


def claude_bin():
    """Path of a working claude CLI. The service runs with a bare PATH, so look in the
    usual install places and keep the first one that really runs (`--version`)."""
    global _CLAUDE_BIN
    if _CLAUDE_BIN and os.path.isfile(_CLAUDE_BIN):
        return _CLAUDE_BIN
    import shutil
    dirs = os.environ.get("PATH", "").split(os.pathsep)
    dirs += [os.path.join(HOME, ".local", "bin"), os.path.join(HOME, ".claude", "local")]
    dirs += sorted(glob.glob(os.path.join(HOME, ".nvm", "versions", "node", "*", "bin")), reverse=True)
    dirs += ["/opt/homebrew/bin", "/usr/local/bin", os.path.join(HOME, ".npm-global", "bin"),
             os.path.join(HOME, "Library", "pnpm"), os.path.join(HOME, "AppData", "Roaming", "npm")]
    cands = [os.environ.get("CLAUDE_BIN", "")] + [shutil.which("claude", path=d) for d in dirs if d]
    for c in dict.fromkeys(x for x in cands if x and os.path.isfile(x)):
        try:
            r = subprocess.run([c, "--version"], capture_output=True, text=True, timeout=10,
                               env=dict(os.environ, PATH=os.pathsep.join([os.path.dirname(c), os.environ.get("PATH", "")])))
        except Exception:
            continue
        if r.returncode == 0 and "claude" in (r.stdout or "").lower():
            _CLAUDE_BIN = c
            return c
    return None


PROXY_KEYS = ("HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY", "NO_PROXY", "https_proxy", "http_proxy",
              "all_proxy", "no_proxy", "NODE_EXTRA_CA_CERTS")


def shell_proxy_env():
    """Proxy settings from the user's login shell. The service starts without them, so
    a background `claude` would skip the VPN/proxy and get blocked (HTTP 403).
    Read fresh each time, so turning a proxy on or off in the shell is respected."""
    if os.name == "nt":
        return {k: v for k, v in os.environ.items() if k in PROXY_KEYS}
    sh = os.environ.get("SHELL") or ("/bin/zsh" if sys.platform == "darwin" else "/bin/bash")
    try:
        out = subprocess.run([sh, "-ilc", "env -0"], capture_output=True, timeout=8,
                             stdin=subprocess.DEVNULL).stdout
    except Exception:
        return {}
    env = {}
    for item in out.split(b"\0"):
        k, _, v = item.decode("utf-8", "replace").partition("=")
        k = k.strip().splitlines()[-1] if k.strip() else k   # drop any banner text before the first var
        if k in PROXY_KEYS:
            env[k] = v
    return env


BG_QUEUE = {}   # sid -> [(text, paths)] waiting for the running background turn to end
_BG_LOCK = threading.Lock()


def run_background(sid, text, paths):
    """Send a prompt to a session that has no open terminal: run `claude -p --resume`
    hidden. It writes to the same transcript, so the viewer shows the reply live.
    Still answering? The prompt waits in BG_QUEUE and is sent when the turn ends
    (like typing ahead in the terminal). Returns (ok, error_or_"queued")."""
    with _BG_LOCK:
        old = BG_PROCS.get(sid)
        if (old and old.poll() is None) or BG_QUEUE.get(sid):
            if len(BG_QUEUE.setdefault(sid, [])) >= 20:
                return False, "queue_full"
            BG_QUEUE[sid].append((text, paths))
            return True, "queued"
        return _start_bg(sid, text, paths)


def bg_queue(sid):
    """Prompts still waiting for a background session (short previews)."""
    with _BG_LOCK:
        return [{"text": t[:200], "images": len(p)} for t, p in BG_QUEUE.get(sid, [])]


def bg_unqueue(sid, idx):
    with _BG_LOCK:
        q = BG_QUEUE.get(sid) or []
        if 0 <= idx < len(q):
            q.pop(idx); return True
    return False


def bg_takeback(sid):
    """↑ in the box: take the newest queued prompt back out, with its pictures (as data URLs)."""
    import base64, mimetypes
    with _BG_LOCK:
        q = BG_QUEUE.get(sid) or []
        if not q:
            return None
        text, paths = q.pop()
    imgs = []
    for p in paths:
        try:
            with open(p, "rb") as f:
                imgs.append({"name": os.path.basename(p), "data": "data:%s;base64,%s" % (
                    mimetypes.guess_type(p)[0] or "image/png", base64.b64encode(f.read()).decode())})
        except OSError:
            pass
    return {"text": text, "images": imgs}


# ---------- permission mode (Shift+Tab in Claude Code) ----------
# CLI names. "manual" = the normal mode that asks before edits (transcripts may say "default").
MODES = ("manual", "acceptEdits", "plan", "auto", "bypassPermissions", "dontAsk")
_MODE_FILE = os.path.join(BASE, "modes.json")
_MODE_TEXT = ((r"accept edits on", "acceptEdits"), (r"plan mode on", "plan"), (r"bypass permissions on", "bypassPermissions"),
              (r"auto mode on", "auto"), (r"don.?t ask( mode)? on", "dontAsk"))


def _saved_modes():
    try:
        with open(_MODE_FILE, encoding="utf-8") as f:
            d = json.load(f)
            return d if isinstance(d, dict) else {}
    except Exception:
        return {}


def _norm_mode(m):
    m = str(m or "")
    return "manual" if m == "default" else m if m in MODES else ""


def _screen_mode(screen):
    """Mode line Claude Code shows under the prompt box ("⏸ plan mode on (shift+tab to cycle)")."""
    tail = "\n".join([l for l in screen.replace("\r", "").split("\n") if l.strip()][-8:]).lower()
    for pat, m in _MODE_TEXT:
        if re.search(pat, tail):
            return m
    return "manual"


def _read_screen(tty):
    r = subprocess.run(["osascript", "-", tty], input=SCREEN_SCRIPT, capture_output=True, text=True, timeout=15)
    out = r.stdout or ""
    return out[7:] if out.startswith("SCREEN:") else None


def _transcript_mode(sid):
    for p in glob.glob(os.path.join(PROJECTS_DIR, "*", sid + ".jsonl")):
        try:
            with open(p, "rb") as f:
                f.seek(max(0, os.path.getsize(p) - 262144))
                found = re.findall(rb'"permissionMode":\s*"([A-Za-z]+)"', f.read())
        except OSError:
            continue
        if found:
            return _norm_mode(found[-1].decode())
    return ""


def session_mode(sid):
    """{mode, terminal}. Terminal: read from its screen. Background: what you picked here,
    else the global bg setting, else the last mode the transcript recorded."""
    if not re.fullmatch(r"[0-9a-f-]{36}", sid or ""):
        return {"error": "bad session"}
    tty = session_tty(sid) if sys.platform == "darwin" else None
    if tty:
        try:
            scr = _read_screen(tty)
            if scr is not None:
                return {"mode": _screen_mode(scr), "terminal": True}
        except Exception:
            pass
    m = _norm_mode(_saved_modes().get(sid)) or _norm_mode(cfg_value("bg_permission_mode", "")) or _transcript_mode(sid) or "manual"
    return {"mode": m, "terminal": False}


def set_mode(sid, mode):
    """Terminal: press Shift+Tab until its screen shows the mode (max 6 presses).
    Background: remember it; the next `claude -p` gets --permission-mode."""
    mode = _norm_mode(mode)
    if not re.fullmatch(r"[0-9a-f-]{36}", sid or "") or not mode:
        return 400, {"error": "bad mode"}
    tty = session_tty(sid) if sys.platform == "darwin" else None
    if tty:
        for _ in range(7):
            scr = _read_screen(tty)
            if scr is None:
                break
            if _screen_mode(scr) == mode:
                return 200, {"ok": True, "mode": mode, "terminal": True}
            if parse_permission(scr):
                return 409, {"error": "dialog_open"}         # a question is on screen: keys would answer it
            out, _ = _send_keys(tty, [27, 91, 90])          # Shift+Tab = ESC [ Z
            if out != "ok":
                break
            time.sleep(0.35)
        scr = _read_screen(tty) or ""
        return 200, {"ok": False, "mode": _screen_mode(scr), "terminal": True, "error": "not_in_cycle"}
    with _BG_LOCK:
        d = _saved_modes(); d[sid] = mode
        if len(d) > 500:
            d = dict(list(d.items())[-500:])
        tmp = _MODE_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(d, f)
        os.replace(tmp, _MODE_FILE)
    return 200, {"ok": True, "mode": mode, "terminal": False}


# ---------- @ file mention: project files for the composer popup ----------
_FILES_CACHE = {}
_SKIP_DIRS = {".git", "node_modules", "vendor", "__pycache__", ".venv", "venv", "dist", "build", ".next", ".cache", ".idea"}


def _project_files(cwd):
    c = _FILES_CACHE.get(cwd)
    if c and time.time() - c[0] < 30:
        return c[1]
    files = []
    try:
        r = subprocess.run(["git", "-C", cwd, "ls-files", "-co", "--exclude-standard"], capture_output=True, text=True, timeout=8)
        if r.returncode == 0:
            files = [l for l in r.stdout.split("\n") if l][:20000]
    except Exception:
        pass
    if not files:
        for root, dirs, fs in os.walk(cwd):
            dirs[:] = [d for d in dirs if d not in _SKIP_DIRS and not d.startswith(".")]
            rel = os.path.relpath(root, cwd)
            files += [f if rel == "." else os.path.join(rel, f) for f in fs]
            if len(files) > 20000:
                break
    dirs = sorted({os.path.dirname(f) + "/" for f in files if os.path.dirname(f)})
    allp = dirs + files
    if len(_FILES_CACHE) > 20:
        _FILES_CACHE.clear()
    _FILES_CACHE[cwd] = (time.time(), allp)
    return allp


def list_files(sid, q):
    """Best 40 paths for `@q`: name starts with q, then name has q, then path has q, then letters in order."""
    cwd = session_cwd(sid) if re.fullmatch(r"[0-9a-f-]{36}", sid or "") else None
    if not cwd or not os.path.isdir(cwd):
        return []
    q = (q or "").lower()[:200]
    paths = _project_files(cwd)
    if not q:
        top = [p for p in paths if "/" not in p.rstrip("/")]
        return top[:40]
    rx = re.compile(".*?".join(map(re.escape, q)))
    scored = []
    for p in paths:
        lp = p.lower(); name = lp.rstrip("/").rsplit("/", 1)[-1]
        s = 0 if name.startswith(q) else 1 if q in name else 2 if q in lp else 3 if rx.search(lp) else 9
        if s < 9:
            scored.append((s, len(p), p))
    scored.sort()
    return [p for _, _, p in scored[:40]]


def stop_turn(sid):
    """Stop the answer Claude is writing now, like Esc in the terminal.
    Background run: SIGINT (then terminate after 4 s). Terminal: press Esc in its tab."""
    import signal
    with _BG_LOCK:
        proc = BG_PROCS.get(sid)
    if proc and proc.poll() is None:
        try:
            os.killpg(proc.pid, signal.SIGINT) if os.name != "nt" else proc.terminate()
        except OSError:
            pass
        def force():
            time.sleep(4)
            if proc.poll() is None:
                try:
                    proc.terminate()
                except OSError:
                    pass
        threading.Thread(target=force, daemon=True).start()
        return True
    if not _index_rows().get(sid, {}).get("busy"):
        return False                                  # nothing to stop: never send a stray Esc
    tty = session_tty(sid)
    if tty and sys.platform == "darwin":
        out, _ = _send_keys(tty, [27])
        return out == "ok"
    return False


def bg_sendnow(sid, idx):
    """Move a queued prompt to the front and stop the running turn (like Esc in the
    terminal); _bg_after then sends it at once."""
    import signal
    with _BG_LOCK:
        q = BG_QUEUE.get(sid) or []
        if not (0 <= idx < len(q)):
            return False
        q.insert(0, q.pop(idx))
        proc = BG_PROCS.get(sid)
        if not proc or proc.poll() is not None:      # nothing running: send it now
            text, paths = q.pop(0)
            return _start_bg(sid, text, paths)[0]
    try:
        os.killpg(proc.pid, signal.SIGINT) if os.name != "nt" else proc.terminate()
    except OSError:
        pass
    def force():                                      # still alive after 4s: stop it for real
        time.sleep(4)
        if proc.poll() is None:
            try:
                proc.terminate()
            except OSError:
                pass
    threading.Thread(target=force, daemon=True).start()
    return True


def _bg_after(sid, proc):
    """Wait for one background turn, then send the next queued prompt."""
    proc.wait()
    with _BG_LOCK:
        if BG_PROCS.get(sid) is not proc:
            return
        q = BG_QUEUE.get(sid) or []
        while q:
            text, paths = q.pop(0)
            ok, _ = _start_bg(sid, text, paths)
            if ok:
                return


def _start_bg(sid, text, paths):
    cwd = session_cwd(sid)
    if not cwd:
        return False, "no_terminal"
    exe = claude_bin()
    if not exe:
        return False, "no_claude"
    # no terminal to paste into: name each picture the way Claude Code does, so the model
    # knows it is an image (it can Read the file) and the viewer shows it as one
    prompt = text + ("\n\n" + "\n".join("[Image: source: %s]" % p for p in paths) if paths else "")
    cmd = [exe, "-p", "--resume", sid, prompt]
    mode = _norm_mode(_saved_modes().get(sid)) or str(cfg_value("bg_permission_mode", "") or "")
    if re.fullmatch(r"[A-Za-z]+", mode):
        cmd[1:1] = ["--permission-mode", mode]
    logdir = os.path.join(BASE, "bg"); os.makedirs(logdir, exist_ok=True)
    env = {k: v for k, v in os.environ.items() if k not in PROXY_KEYS}
    env.update(shell_proxy_env())
    env["PATH"] = os.pathsep.join([os.path.dirname(exe), os.environ.get("PATH", "")])
    kw = {"creationflags": 0x08000000} if os.name == "nt" else {"start_new_session": True}  # no console window
    try:
        log = open(os.path.join(logdir, sid + ".log"), "ab")
        proc = subprocess.Popen(cmd, cwd=cwd, env=env, stdin=subprocess.DEVNULL,
                                stdout=log, stderr=log, **kw)
    except Exception as e:
        return False, "start: " + str(e)[:120]
    BG_PROCS[sid] = proc
    threading.Thread(target=_bg_after, args=(sid, proc), daemon=True).start()
    return True, None


def iterm_installed():
    return sys.platform == "darwin" and any(os.path.isdir(p) for p in
        ("/Applications/iTerm.app", os.path.join(HOME, "Applications", "iTerm.app")))


def cfg_value(key, default):
    try:
        with open(os.path.join(BASE, "config.json"), encoding="utf-8") as f:
            return json.load(f).get(key, default)
    except Exception:
        return default


def launch(cwd, sid, bg=False, fork=False):
    """New session in cwd (sid empty), or resume / focus session sid. Returns (ok, error).
    bg: open the terminal tab without bringing iTerm to the front.
    fork: start a copy of session sid (claude --resume sid --fork-session) in a new tab."""
    import shlex
    known = {p["cwd"] for p in list_projects()}
    if cwd not in known or not os.path.isdir(cwd):
        return False, "unknown project"
    if sid and not re.fullmatch(r"[0-9a-f-]{36}", sid):
        return False, "bad session"
    if bg and sid and not fork:
        # old pages auto-opened a terminal when a closed tab was clicked; the user wants closed
        # sessions to stay in the background (prompts run with `claude -p`), so ignore that
        return True, "background"
    tty = session_tty(sid) if sid and not fork else None
    if tty:
        if bg:
            return True, "open"                        # already running in a terminal: nothing to do
        args = ["focus", tty]
    else:
        cmd = "cd " + shlex.quote(cwd) + " && claude" + (" --resume " + sid if sid else "") + (" --fork-session" if sid and fork else "")
        args = ["newbg" if bg else "new", cmd]
    try:
        r = subprocess.run(["osascript", "-", *args], input=LAUNCH_SCRIPT, capture_output=True, text=True, timeout=15)
    except Exception as e:
        return False, "osascript: " + str(e)[:120]
    out = (r.stdout or "").strip()
    if r.returncode != 0 or out != "ok":
        return False, (r.stderr or out or "failed").strip()[:200]
    return True, "focused" if tty else ("cloned" if fork else ("resumed" if sid else "started"))


# Types one line + Enter into the iTerm2 session on a tty (the shell, after claude quit).
TYPE_SCRIPT = """
on run argv
  set theTty to item 1 of argv
  set theText to item 2 of argv
  if application "iTerm2" is not running then return "notfound"
  tell application "iTerm2"
    repeat with w in windows
      repeat with t in tabs of w
        repeat with s in sessions of t
          if tty of s is theTty then
            tell s to write text theText
            return "ok"
          end if
        end repeat
      end repeat
    end repeat
  end tell
  return "notfound"
end run
"""


def reload_session(sid):
    """Restart Claude Code for a session in its own terminal tab: quit it, then run
    `claude --resume <sid>` in the same tab, so settings, hooks, skills, MCP servers and
    CLAUDE.md load fresh with the full history. Returns (http code, result dict)."""
    import shlex, signal, time
    if not re.fullmatch(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", sid or ""):
        return 400, {"error": "bad session"}
    cwd = session_cwd(sid)
    if not cwd:
        return 404, {"error": "not found"}
    pid, tty = _live_sessions().get(sid), session_tty(sid)
    if not (pid and tty):
        # no terminal: every background prompt already starts a fresh `claude -p`
        return 200, {"ok": True, "how": "background"}
    if _index_rows().get(sid, {}).get("busy"):
        return 409, {"error": "busy"}
    os.kill(pid, signal.SIGTERM)
    for i in range(60):                                   # up to 6 s for a clean exit
        time.sleep(0.1)
        try:
            os.kill(pid, 0)
        except OSError:
            break
    else:
        try:
            os.kill(pid, signal.SIGKILL); time.sleep(0.5)
        except OSError:
            pass
    time.sleep(0.4)                                       # let the shell print its prompt
    cmd = "cd " + shlex.quote(cwd) + " && claude --resume " + sid
    try:
        r = subprocess.run(["osascript", "-", tty, cmd], input=TYPE_SCRIPT, capture_output=True, text=True, timeout=15)
        out = (r.stdout or "").strip()
    except Exception:
        out = ""
    if out == "ok":
        return 200, {"ok": True, "how": "reloaded"}
    # the tab closed with claude (started as the tab's command): open a new one instead
    try:
        r = subprocess.run(["osascript", "-", "newbg", cmd], input=LAUNCH_SCRIPT, capture_output=True, text=True, timeout=15)
        if (r.stdout or "").strip() == "ok":
            return 200, {"ok": True, "how": "reopened"}
    except Exception:
        pass
    return 500, {"error": "could not restart"}


# ---------- permission prompts: read the iTerm2 screen, answer with one key ----------
# The transcript can't tell "tool is running" from "waiting for permission" (both are a
# tool_use with no tool_result yet), so we read the bottom of the terminal screen and
# look for Claude Code's dialog: "Do you want to …?" + "1. Yes / 2. … / 3. No" + "Esc to cancel".
SCREEN_SCRIPT = """
on run argv
  set theTty to item 1 of argv
  tell application "iTerm2"
    repeat with w in windows
      repeat with t in tabs of w
        repeat with s in sessions of t
          if tty of s is theTty then return "SCREEN:" & (text of s)
        end repeat
      end repeat
    end repeat
  end tell
  return "notfound"
end run
"""
# Sends keys as one write. Codes come from ANSWER_KEYS below (a fixed whitelist), never from the request.
KEY_SCRIPT = """
on run argv
  set theTty to item 1 of argv
  set AppleScript's text item delimiters to ","
  set codes to text items of (item 2 of argv)
  set AppleScript's text item delimiters to ""
  tell application "iTerm2"
    repeat with w in windows
      repeat with t in tabs of w
        repeat with s in sessions of t
          if tty of s is theTty then
            set str to ""
            repeat with c in codes
              set str to str & (ASCII character (c as integer))
            end repeat
            tell s to write text str newline NO
            return "ok"
          end if
        end repeat
      end repeat
    end repeat
  end tell
  return "notfound"
end run
"""
PASTE_SCRIPT = """
on run argv
  set theTty to item 1 of argv
  set esc to ASCII character 27
  tell application "iTerm2"
    repeat with w in windows
      repeat with t in tabs of w
        repeat with s in sessions of t
          if tty of s is theTty then
            tell s to write text (esc & "[200~" & (item 2 of argv) & esc & "[201~") newline NO
            return "ok"
          end if
        end repeat
      end repeat
    end repeat
  end tell
  return "notfound"
end run
"""
# Keys the viewer may press. Request names map to fixed byte codes here; nothing else is ever typed
# except free text for an "Type something" / "Tell Claude what to change" option (sent as a bracketed paste).
ANSWER_KEYS = {**{str(d): [48 + d] for d in range(1, 10)}, "Enter": [13], "Escape": [27], "Tab": [9], "Space": [32],
               "Up": [27, 91, 65], "Down": [27, 91, 66], "Right": [27, 91, 67], "Left": [27, 91, 68]}
OPTION_RX = re.compile(r"^\s*(❯\s*)?([1-9])\.\s+(.*\S)\s*$")
DIALOG_FOOT = re.compile(r"Esc to (cancel|exit|reject|go back)|Enter to (select|confirm|continue)|Space to select|"
                         r"↑/↓ to navigate|Tab/Arrow keys|ctrl\+g to edit", re.I)
INPUT_OPT = re.compile(r"^(\[.\]\s*)?(Type something|Tell Claude what to change)", re.I)
SOLID = re.compile(r"\s*[─▔]{8,}\s*")
ANY_SEP = re.compile(r"\s*[─╌▔━]{8,}(\s.*)?")     # also "──── session-name ─"
PLANS_DIR = os.path.join(HOME, ".claude", "plans")
_perm_cache, _perm_lock = {}, __import__("threading").Lock()


def _plan_text(lines):
    """Plan file named in the plan-approval footer (~/.claude/plans/<name>.md) -> its text."""
    for l in reversed(lines[-6:]):
        m = re.search(r"(~/\.claude/plans/[\w.\-]+\.md)", l)
        if m:
            p = os.path.realpath(os.path.expanduser(m.group(1)))
            if p.startswith(PLANS_DIR + os.sep) and os.path.isfile(p):
                try:
                    with open(p, encoding="utf-8", errors="replace") as f:
                        return f.read(6000)
                except OSError:
                    pass
    return ""


def parse_permission(screen):
    """Claude Code dialog at the bottom of an iTerm2 screen dump -> dict, or None when there is none.
    kind: permission (tool approval), plan (ExitPlanMode), ask (AskUserQuestion, incl. its review step),
    blocked (some other dialog we can see but not safely answer -> "Go to terminal")."""
    import hashlib
    lines = [l.rstrip() for l in screen.replace("\r", "").split("\n")]
    while lines and not lines[-1].strip():
        lines.pop()
    lines = lines[-90:]
    if not lines:
        return None
    seps = [len(l) for l in lines if re.fullmatch(r"[─━]{20,}", l)]     # full-width rules = screen width
    width = max(seps) if seps else max(len(l) for l in lines)
    nonblank = [i for i, l in enumerate(lines) if l.strip()]
    # the empty prompt box near the bottom = Claude is not showing a dialog (idle or working)
    if any(re.fullmatch(r"\s*[❯>]\s*", lines[i]) for i in nonblank[-8:]):
        return None
    tail_txt = [lines[i].strip() for i in nonblank[-12:]]
    blocked = {"pending": True, "kind": "blocked", "tool": "", "question": "", "detail": "\n".join(tail_txt)[:1500],
               "options": [], "hint": ""}
    looks_dialog = any(DIALOG_FOOT.search(lines[i]) for i in nonblank[-4:])

    def join(parts):                                   # a line cut at the screen edge continues mid-word
        out = ""
        for k, (txt, ln) in enumerate(parts):
            out += ("" if k == 0 or parts[k - 1][1] >= width - 1 else " ") + txt
        return out

    opt_lines = [i for i in nonblank if OPTION_RX.match(lines[i])]
    if not opt_lines:
        return _sig(blocked) if looks_dialog else None
    last = opt_lines[-1]
    col = OPTION_RX.match(lines[last]).start(2)
    after = [i for i in nonblank if i > last and not ANY_SEP.fullmatch(lines[i])]
    foot = [i for i in after if len(lines[i]) - len(lines[i].lstrip()) <= col]
    if len(foot) > 3 or (after and foot and any(i > foot[0] and len(lines[i]) - len(lines[i].lstrip()) > col for i in after)):
        return _sig(blocked) if looks_dialog else None
    # walk up from the last option: options count down to 1, wrapped/description lines sit deeper than `col`
    opts, cont = [], [(lines[i].strip(), len(lines[i])) for i in after if i not in foot]
    expect, q_end = int(OPTION_RX.match(lines[last]).group(2)), None
    for i in range(last, -1, -1):
        l = lines[i]
        m = OPTION_RX.match(l)
        if m and int(m.group(2)) == expect and m.start(2) == col:
            lab = re.split(r"\s{3,}", m.group(3))[0]           # preview layout: the preview box starts after the label
            opts.insert(0, {"n": expect, "first": (lab, len(l) if lab == m.group(3) else 0), "more": cont, "sel": bool(m.group(1))})
            cont, expect = [], expect - 1
            if expect == 0:
                q_end = i
                break
        elif not l.strip() or ANY_SEP.fullmatch(l):
            continue
        elif len(l) - len(l.lstrip()) > col:
            cont.insert(0, (l.strip(), len(l)))
            if len(cont) > 8:
                break
        else:
            break
    if q_end is None:
        return _sig(blocked) if looks_dialog else None
    # question: the text lines right above option 1
    qs = []
    for i in range(q_end - 1, max(-1, q_end - 8), -1):
        if not lines[i].strip() and not qs:
            continue                                    # blank line(s) between question and options
        if not lines[i].strip() or ANY_SEP.fullmatch(lines[i]):
            break
        qs.insert(0, (lines[i].strip(), len(lines[i])))
        q_first = i
    question = join(qs)
    if "?" not in question:
        return _sig(blocked) if looks_dialog else None
    q_top = q_first if qs else q_end
    labels = [join([o["first"]]) for o in opts]
    tabs_line = next((lines[i].strip() for i in range(q_top - 1, max(-1, q_top - 4), -1)
                      if re.search(r"[☐☒✔]\s", lines[i])), "")
    is_ask = bool(tabs_line) or any(re.match(r"(Chat about this|Type something|Submit answers)", x) for x in labels)
    is_plan = not is_ask and bool(re.search(r"plan", question, re.I) or any(re.search(r"approve edits|keep planning", x, re.I) for x in labels))
    kind = "ask" if is_ask else ("plan" if is_plan else "permission")
    multi = any(re.match(r"\[.\]", x) for x in labels)
    out_opts = []
    for o, lab in zip(opts, labels):
        more = [t for t, _ in o["more"]]
        checked = None
        mm = re.match(r"\[(.)\]\s*(.*)", lab)
        if mm:
            checked, lab = mm.group(1) not in (" ",), mm.group(2)
        if kind == "ask" or kind == "plan":
            desc = " ".join(t for t in more if t != "Submit" and not re.search(r"[│┌└├┐┘]|^Notes:", t))   # skip preview box
        else:
            lab, desc = join([o["first"]] + o["more"]), ""             # permission: wrapped label
        lab = re.sub(r"^\[.\]\s*", "", lab)
        ok = ("input" if INPUT_OPT.match(lab) else "chat" if lab.startswith("Chat about this")
              else "deny" if re.match(r"(no\b|cancel\b)", lab, re.I) else "always" if re.match(r"yes,", lab, re.I) else "allow")
        e = {"n": o["n"], "label": lab[:300], "desc": desc[:300], "sel": o["sel"], "kind": ok}
        if checked is not None:
            e["checked"] = checked
        out_opts.append(e)
    tool, detail = "", []
    if kind == "ask":                              # review step: "● question / → answer" lines above the question
        top = next((i for i in range(q_top - 1, max(-1, q_top - 40), -1) if re.search(r"[☐☒✔]\s", lines[i])), None)
        if top is not None:
            detail = [lines[i].strip() for i in range(top + 1, q_top) if lines[i].strip() and lines[i].strip() != "Review your answers"]
    if kind == "permission":                       # tool header + detail between the top border and the question
        for i in range(q_top - 1, max(-1, q_top - 50), -1):
            if SOLID.fullmatch(lines[i]):
                body = [l for l in lines[i + 1:q_top] if l.strip()]
                if body:
                    tool = body[0].strip()
                    skip = False
                    for l in body[1:]:
                        s = l.strip()
                        if ANY_SEP.fullmatch(l):
                            continue
                        if s.startswith("Tip:"):
                            skip = True                   # a wrapped tip goes on with lower-case lines
                            continue
                        if skip and s[:1].islower():
                            continue
                        skip = False
                        detail.append(l[1:] if l.startswith(" ") else l)
                break
    out = {"pending": True, "kind": kind, "tool": tool[:80], "question": question[:400], "detail": "\n".join(detail)[:3000],
           "options": out_opts, "multi": multi, "tabs": tabs_line[:200],
           "hint": " ".join(lines[i].strip() for i in foot)[:300]}
    if kind == "plan":
        out["plan"] = _plan_text(lines)
    if kind == "ask":
        out["notes"] = "n to add notes" in out["hint"]           # preview layout: notes per question
        out["review"] = any(o["label"] == "Submit answers" for o in out_opts)
        out["hasSubmit"] = "Submit" in tabs_line
        out["steps"] = [{"label": x[1], "done": x[0] == "☒"} for x in re.findall(r"([☐☒])\s+(.+?)(?=\s+[☐☒✔]|\s*→|$)", tabs_line)]
    return _sig(out)


def _sig(d):
    import hashlib
    d["sig"] = hashlib.sha1(json.dumps([d.get("kind"), d.get("tool"), d.get("question"), d.get("detail"),
                                        [(o["label"], o.get("checked")) for o in d.get("options", [])]]).encode()).hexdigest()[:16]
    return d


_tx_path = {}


def pending_tool(sid):
    """The AskUserQuestion / ExitPlanMode call that is still waiting (tool_use with no tool_result yet),
    read from the tail of the session transcript -> {"name", "input"} or None."""
    import glob
    p = _tx_path.get(sid)
    if not p or not os.path.isfile(p):
        hits = glob.glob(os.path.join(PROJECTS_DIR, "*", sid + ".jsonl"))
        if not hits:
            return None
        p = _tx_path[sid] = hits[0]
    try:
        with open(p, "rb") as f:
            f.seek(0, 2); f.seek(max(0, f.tell() - 600_000))
            data = f.read().decode("utf-8", "replace").splitlines()
    except OSError:
        return None
    uses, done = [], set()
    for line in data:
        if '"tool_use' not in line and '"tool_result' not in line:
            continue
        try:
            e = json.loads(line)
        except Exception:
            continue
        for c in ((e.get("message") or {}).get("content") or []) if isinstance((e.get("message") or {}).get("content"), list) else []:
            if not isinstance(c, dict):
                continue
            if c.get("type") == "tool_use":
                uses.append(c)
            elif c.get("type") == "tool_result":
                done.add(c.get("tool_use_id"))
    for c in reversed(uses):
        if c.get("id") not in done and c.get("name") in ("AskUserQuestion", "ExitPlanMode"):
            return {"name": c["name"], "input": c.get("input") or {}}
    return None


def session_permission(sid, fresh=False):
    """Pending dialog of a live session (cached ~0.8 s; one osascript at a time)."""
    import time
    if not re.fullmatch(r"[0-9a-f-]{36}", sid or ""):
        return {"pending": False, "error": "bad session"}
    c = _perm_cache.get(sid)
    if c and not fresh and time.time() - c[0] < 0.8:
        return c[1]
    with _perm_lock:
        c = _perm_cache.get(sid)
        if c and not fresh and time.time() - c[0] < 0.8:
            return c[1]
        tty = session_tty(sid)
        res = {"pending": False, "terminal": bool(tty)}
        if tty:
            try:
                r = subprocess.run(["osascript", "-", tty], input=SCREEN_SCRIPT, capture_output=True, text=True, timeout=15)
                out = r.stdout or ""
                if out.startswith("SCREEN:"):
                    res = parse_permission(out[7:]) or res
                    res["terminal"] = True
                    if res.get("pending") and res.get("kind") in ("ask", "plan", "blocked"):
                        pt = pending_tool(sid)
                        if pt:
                            res["toolCall"] = pt
                else:
                    res["iterm"] = False
            except Exception as e:
                res["error"] = "osascript: " + str(e)[:120]
        if len(_perm_cache) > 200:
            _perm_cache.clear()
        _perm_cache[sid] = (time.time(), res)
        return res


def _send_keys(tty, codes):
    r = subprocess.run(["osascript", "-", tty, ",".join(str(c) for c in codes)], input=KEY_SCRIPT,
                       capture_output=True, text=True, timeout=8)
    return (r.stdout or "").strip(), (r.stderr or "").strip()


def answer_permission(sid, keys, sig, text="", op="", index=0, note=""):
    """Press whitelisted keys in the session's terminal, only while the same dialog is still open.
    keys: list of ANSWER_KEYS names (max 12). text: only with one digit key that picks an input option."""
    import time
    if not re.fullmatch(r"[0-9a-f-]{36}", sid or ""):
        return False, "bad session", 400
    if isinstance(keys, str):
        keys = [keys]
    if op == "choose":                                  # AskUserQuestion: pick option `index` (+ optional note)
        return choose_option(sid, sig, index, note)
    if not isinstance(keys, list) or not 1 <= len(keys) <= 12 or any(not isinstance(k, str) or k not in ANSWER_KEYS for k in keys):
        return False, "key not allowed", 400
    cur = session_permission(sid, fresh=True)
    if not cur.get("pending"):
        return False, "no_prompt", 409
    if not sig or cur.get("sig") != sig:
        return False, "prompt_changed", 409
    n_opts = len(cur.get("options") or [])
    if any(k.isdigit() and int(k) > n_opts for k in keys):
        return False, "no such option", 400
    text = clean_prompt(str(text or ""))[:4000]
    if text:
        opt = next((o for o in cur["options"] if keys == [str(o["n"])]), None)
        if not opt or opt["kind"] != "input":
            return False, "text only for a type-your-own option", 400
    tty = session_tty(sid)
    if not tty:
        return False, "no_terminal", 409
    try:
        res, err = _send_keys(tty, [c for k in keys for c in ANSWER_KEYS[k]])
        if res == "ok" and text:
            time.sleep(0.5)                                        # the option turns into a text field
            r = subprocess.run(["osascript", "-", tty, text], input=PASTE_SCRIPT, capture_output=True, text=True, timeout=10)
            res, err = (r.stdout or "").strip(), (r.stderr or "").strip()
            if res == "ok":
                time.sleep(0.3)
                res, err = _send_keys(tty, ANSWER_KEYS["Enter"])
    except Exception as e:
        return False, "osascript: " + str(e)[:120], 500
    _perm_cache.pop(sid, None)
    if res == "ok":
        return True, "", 200
    return False, ("not_iterm" if res == "notfound" else (err or res or "failed")[:200]), 409 if res == "notfound" else 500


def choose_option(sid, sig, index, note=""):
    """Move the terminal highlight from the current ❯ row to option `index`, press Enter. With a note
    (preview-style questions only): then ← back to that question, n, paste the note, Enter. A note typed
    before the option is picked is saved as "(no option selected)", so the order matters."""
    import time
    cur = session_permission(sid, fresh=True)
    if not cur.get("pending") or cur.get("kind") != "ask":
        return False, "no_prompt", 409
    if not sig or cur.get("sig") != sig:
        return False, "prompt_changed", 409
    opts = cur.get("options") or []
    try:
        index = int(index)
    except (TypeError, ValueError):
        return False, "no such option", 400
    if not any(o["n"] == index for o in opts):
        return False, "no such option", 400
    note = clean_prompt(str(note or "")).replace("\n", " ")[:2000]
    if note and not (cur.get("notes") and cur.get("hasSubmit")):
        return False, "notes not available here", 400
    sel = next((o["n"] for o in opts if o["sel"]), 1)
    tty = session_tty(sid)
    if not tty:
        return False, "no_terminal", 409
    move = (ANSWER_KEYS["Down"] if index > sel else ANSWER_KEYS["Up"]) * abs(index - sel)
    try:
        res, err = _send_keys(tty, move + ANSWER_KEYS["Enter"])
        if res == "ok" and note:
            time.sleep(0.8)
            res, err = _send_keys(tty, ANSWER_KEYS["Left"])
            time.sleep(0.6)
            if res == "ok":
                res, err = _send_keys(tty, [110])                  # "n" = add notes
                time.sleep(0.5)
            if res == "ok":
                r = subprocess.run(["osascript", "-", tty, note], input=PASTE_SCRIPT, capture_output=True, text=True, timeout=10)
                res, err = (r.stdout or "").strip(), (r.stderr or "").strip()
                time.sleep(0.4)
            if res == "ok":
                res, err = _send_keys(tty, ANSWER_KEYS["Enter"])
    except Exception as e:
        return False, "osascript: " + str(e)[:120], 500
    _perm_cache.pop(sid, None)
    if res == "ok":
        return True, "", 200
    return False, ("not_iterm" if res == "notfound" else (err or res or "failed")[:200]), 409 if res == "notfound" else 500


# ---------- "Open folder" menu: Finder, terminal, editors, reveal transcript ----------
OPEN_APPS = {"vscode": "/Applications/Visual Studio Code.app", "cursor": "/Applications/Cursor.app",
             "zed": "/Applications/Zed.app", "iterm": "/Applications/iTerm.app"}
# path arrives as argv and is quoted by AppleScript itself, never formatted into the source
OPEN_TERM_SCRIPT = """
on run argv
  set theApp to item 1 of argv
  set cmd to "cd " & quoted form of (item 2 of argv) & " && clear"
  if theApp is "iterm" then
    tell application "iTerm2"
      activate
      set w to (create window with default profile)
      delay 0.6
      tell current session of w to write text cmd
    end tell
  else
    tell application "Terminal"
      activate
      do script cmd
    end tell
  end if
  return "ok"
end run
"""


IS_MAC, IS_WIN = sys.platform == "darwin", os.name == "nt"
# Linux terminals, tried in order; each starts in the folder we pass as its working directory
LINUX_TERMS = ["x-terminal-emulator", "gnome-terminal", "konsole", "xfce4-terminal", "kitty", "alacritty", "wezterm", "tilix", "xterm"]
EDITOR_CMDS = {"vscode": ["code"], "cursor": ["cursor"], "zed": ["zed", "zeditor"]}


def _which(names):
    import shutil
    for n in names:
        p = shutil.which(n)
        if p:
            return p
    return None


def _editor(app):
    """Path/command to launch an editor, or None when it is not installed."""
    if IS_MAC and os.path.isdir(OPEN_APPS[app]):
        return OPEN_APPS[app]
    return _which(EDITOR_CMDS[app])


def _linux_term():
    return _which(LINUX_TERMS)


def open_apps():
    """What the "Open folder" menu can offer on this OS (labels are picked by the page)."""
    if IS_MAC:
        files, term = "finder", ("iterm" if os.path.isdir(OPEN_APPS["iterm"]) else "terminal")
    elif IS_WIN:
        files, term = "explorer", ("wt" if _which(["wt"]) else "cmd")
    else:
        t = _linux_term()
        files, term = "files", (os.path.basename(t) if t else "")
    return {"os": "mac" if IS_MAC else ("win" if IS_WIN else "linux"), "files": files, "term": term,
            "finder": True, "terminal": bool(term), "iterm": term == "iterm",
            "vscode": bool(_editor("vscode")), "cursor": bool(_editor("cursor")), "zed": bool(_editor("zed"))}


def _spawn(args, cwd=None):
    """Start a GUI app and do not wait for it (Windows / Linux)."""
    kw = {"cwd": cwd, "stdin": subprocess.DEVNULL, "stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL}
    if IS_WIN:
        kw["creationflags"] = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
    else:
        kw["start_new_session"] = True
    subprocess.Popen(args, **kw)


def _known_cwds():
    known = {p["cwd"] for p in list_projects()}
    for f in os.listdir(SESSIONS_DIR) if os.path.isdir(SESSIONS_DIR) else []:
        if f.endswith(".json"):
            try:
                c = json.load(open(os.path.join(SESSIONS_DIR, f))).get("cwd")
                if isinstance(c, str) and c:
                    known.add(c)
            except Exception:
                pass
    return known


def open_in(cwd, app, sid=""):
    """Open a known project folder in an app. Returns (http code, json)."""
    if app not in ("finder", "terminal", "vscode", "cursor", "zed", "reveal-session"):
        return 400, {"error": "bad app"}
    if not cwd or "\x00" in cwd or not os.path.isabs(cwd):
        return 400, {"error": "bad path"}
    if cwd not in _known_cwds():
        return 403, {"error": "unknown project"}
    if not os.path.isdir(cwd):
        return 404, {"error": "folder missing"}
    args = target = ed = None
    if app in ("vscode", "cursor", "zed"):
        ed = _editor(app)
        if not ed:
            return 404, {"error": "app not installed"}
    elif app == "reveal-session":
        if not re.fullmatch(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", sid or ""):
            return 400, {"error": "bad session"}
        root = os.path.realpath(PROJECTS_DIR) + os.sep
        hits = [p for p in (os.path.realpath(os.path.join(d.path, sid + ".jsonl")) for d in os.scandir(PROJECTS_DIR) if d.is_dir())
                if p.startswith(root) and os.path.isfile(p)]
        if not hits:
            return 404, {"error": "session file missing"}
        target = hits[0]
    try:
        if IS_MAC:
            if app == "finder":
                args = ["open", cwd]
            elif app == "reveal-session":
                args = ["open", "-R", target]
            elif app != "terminal":
                args = ["open", "-a", ed, cwd] if ed.endswith(".app") else [ed, cwd]
            if args:
                r = subprocess.run(args, capture_output=True, text=True, timeout=10)
            else:
                which = "iterm" if os.path.isdir(OPEN_APPS["iterm"]) else "terminal"
                r = subprocess.run(["osascript", "-", which, cwd], input=OPEN_TERM_SCRIPT, capture_output=True, text=True, timeout=15)
            if r.returncode != 0:
                return 500, {"error": (r.stderr or "failed").strip()[:200]}
        elif IS_WIN:
            if app == "finder":
                _spawn(["explorer", cwd])
            elif app == "reveal-session":
                _spawn(["explorer", "/select,", target])
            elif app == "terminal":
                wt = _which(["wt"])
                _spawn([wt, "-d", cwd] if wt else ["cmd.exe", "/c", "start", "", "cmd.exe"], cwd=cwd)
            else:
                _spawn([ed, cwd])
        else:
            opener = _which(["xdg-open", "gio"])
            if app in ("finder", "reveal-session"):
                if not opener:
                    return 404, {"error": "app not installed"}
                folder = cwd if app == "finder" else os.path.dirname(target)   # no portable "select file" on Linux
                _spawn([opener, "open", folder] if opener.endswith("gio") else [opener, folder])
            elif app == "terminal":
                t = _linux_term()
                if not t:
                    return 404, {"error": "app not installed"}
                _spawn([t], cwd=cwd)
            else:
                _spawn([ed, cwd])
    except Exception as e:
        return 500, {"error": "open: " + str(e)[:120]}
    return 200, {"ok": True}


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
        if u.path == "/history":
            return self.send_json({"items": prompt_history(_session_cwd(parse_qs(u.query).get("sid", [""])[0]))})
        if u.path == "/projects":
            return self.send_json({"items": list_projects()})
        if u.path == "/project-sessions":
            return self.send_json({"items": list_project_sessions(parse_qs(u.query).get("slug", [""])[0])})
        if u.path == "/search":
            qs = parse_qs(u.query)
            q = qs.get("q", [""])[0].strip()
            if not (2 <= len(q) <= 200):
                return self.send_json({"error": "query must be 2-200 characters", "items": []}, 400)
            slug = qs.get("slug", [""])[0]
            if slug and not re.fullmatch(r"[A-Za-z0-9._-]+", slug):
                return self.send_json({"error": "bad project", "items": []}, 400)
            try:
                start = max(0, int(qs.get("from", ["0"])[0]))
            except ValueError:
                start = 0
            return self.send_json(search_messages(q, slug, start))
        if u.path == "/search-context":
            qs = parse_qs(u.query)
            return self.send_json({"items": message_context(qs.get("slug", [""])[0], qs.get("sid", [""])[0], qs.get("uuid", [""])[0])})
        if u.path == "/commands":
            return self.send_json({"items": list_commands(parse_qs(u.query).get("sid", [""])[0])})
        if u.path == "/models":
            return self.send_json(list_models(parse_qs(u.query).get("sid", [""])[0]))
        if u.path == "/queue":
            return self.send_json({"items": bg_queue(parse_qs(u.query).get("sid", [""])[0])})
        if u.path == "/mode":
            return self.send_json(session_mode(parse_qs(u.query).get("sid", [""])[0]))
        if u.path == "/files":
            qs = parse_qs(u.query)
            return self.send_json({"items": list_files(qs.get("sid", [""])[0], qs.get("q", [""])[0])})
        if u.path == "/token":
            return self.send_json({"token": TOKEN})
        if u.path == "/open-apps":
            return self.send_json(open_apps())
        if u.path == "/permission":
            return self.send_json(session_permission(parse_qs(u.query).get("sid", [""])[0]))
        return super().do_GET()

    def do_POST(self):
        if self.headers.get("Host", "") not in ALLOWED_HOSTS:
            return self.send_error(403, "bad host")
        if urlparse(self.path).path not in ("/prompt", "/launch", "/answer", "/delete-session", "/open", "/clone", "/reload"):
            return self.send_error(404, "not found")
        if not secrets.compare_digest(self.headers.get("X-Viewer-Token", ""), TOKEN):
            return self.send_json({"error": "bad token"}, 403)
        try:
            n = int(self.headers.get("Content-Length") or 0)
            if n > 40_000_000:
                return self.send_json({"error": "too long"}, 413)
            body = json.loads(self.rfile.read(n) or b"{}")
        except Exception:
            return self.send_json({"error": "bad request"}, 400)
        if urlparse(self.path).path == "/reload":
            try:
                code, res = reload_session(str(body.get("sid", "")))
            except Exception as e:
                code, res = 500, {"error": str(e)[:200]}
            return self.send_json(res, code)
        if urlparse(self.path).path == "/clone":
            try:
                code, res = clone_session(str(body.get("sid", "")))
            except Exception as e:
                code, res = 500, {"error": str(e)[:200]}
            return self.send_json(res, code)
        if urlparse(self.path).path == "/delete-session":
            try:
                code, res = delete_session(str(body.get("sid", "")))
            except Exception as e:
                code, res = 500, {"error": str(e)[:200]}
            return self.send_json(res, code)
        if urlparse(self.path).path == "/open":
            code, res = open_in(str(body.get("cwd", "")), str(body.get("app", "")), str(body.get("sid", "") or ""))
            return self.send_json(res, code)
        if urlparse(self.path).path == "/launch":
            ok, info = launch(str(body.get("cwd", "")), str(body.get("sid", "")), bool(body.get("bg")), bool(body.get("fork")))
            return self.send_json({"ok": True, "how": info} if ok else {"error": info}, 200 if ok else 400)
        if urlparse(self.path).path == "/answer":
            ok, err, code = answer_permission(str(body.get("sid", "")), body.get("keys") or body.get("key") or [],
                                              str(body.get("sig", "")), body.get("text") or "",
                                              str(body.get("op") or ""), body.get("index") or 0, body.get("note") or "")
            return self.send_json({"ok": True} if ok else {"error": err}, code)
        if body.get("stop"):
            sid = str(body.get("sid", ""))
            if not re.fullmatch(r"[0-9a-f-]{36}", sid):
                return self.send_json({"error": "bad session"}, 400)
            return self.send_json({"ok": stop_turn(sid)})
        if body.get("mode"):
            code, res = set_mode(str(body.get("sid", "")), str(body.get("mode")))
            return self.send_json(res, code)
        if body.get("takeback"):
            res = bg_takeback(str(body.get("sid", "")))
            return self.send_json({"ok": bool(res), **(res or {}), "items": bg_queue(str(body.get("sid", "")))})
        if body.get("sendnow") is not None:
            ok = bg_sendnow(str(body.get("sid", "")), int(body.get("sendnow") or 0))
            return self.send_json({"ok": ok, "items": bg_queue(str(body.get("sid", "")))})
        if body.get("unqueue") is not None:
            ok = bg_unqueue(str(body.get("sid", "")), int(body.get("unqueue") or 0))
            return self.send_json({"ok": ok, "items": bg_queue(str(body.get("sid", "")))})
        sid, text = str(body.get("sid", "")), clean_prompt(str(body.get("text", "")))
        try:
            paths = save_images(body.get("images") or [])
        except ValueError as e:
            return self.send_json({"error": str(e)}, 400)
        if not re.fullmatch(r"[0-9a-f-]{36}", sid) or not (text or paths):
            return self.send_json({"error": "missing session or text"}, 400)
        tty = session_tty(sid)
        if not tty or sys.platform != "darwin":
            # no open terminal (tab closed, no iTerm, Linux, Windows): run it in the background
            ok, err = run_background(sid, text, paths)
            if ok and err == "queued":
                return self.send_json({"ok": True, "background": True, "queued": len(bg_queue(sid))})
            return self.send_json({"ok": True, "background": True} if ok else {"error": err}, 200 if ok else 409)
        if not iterm_installed():
            return self.send_json({"error": "open_elsewhere"}, 409)
        try:
            r = subprocess.run(["osascript", "-", tty, text, *paths], input=ITERM_SCRIPT, capture_output=True, text=True, timeout=20)
        except Exception as e:
            return self.send_json({"error": "osascript: " + str(e)[:120]}, 500)
        res = (r.stdout or "").strip()
        if res == "ok":
            return self.send_json({"ok": True})
        if res == "notfound":
            return self.send_json({"error": "open_elsewhere"}, 409)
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
        preview card when it can't. Public hosts get the full check + preview data.
        Loopback (this Mac) gets a headers-only check (no page content returned).
        Other LAN/reserved addresses are not checked at all."""
        info = {"url": url, "embeddable": False}
        try:
            pu = urlparse(url)
            if pu.scheme not in ("http", "https") or not pu.hostname:
                return self.send_json(info)
            try:
                addrs = socket.getaddrinfo(pu.hostname, None)
            except socket.gaierror:
                info["unreachable"] = True
                return self.send_json(info)
            ips = [ipaddress.ip_address(a[4][0]) for a in addrs]
            local = bool(ips) and all(ip.is_loopback for ip in ips)
            if not local and any(ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved for ip in ips):
                info["private"] = True
                return self.send_json(info)
            info["site"] = pu.hostname
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (Macintosh) claude-perfect-ui",
                                                        "Accept": "text/html,*/*;q=0.8"})
            # local URLs must never go through the system HTTP proxy (it answers 503 for them)
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({})) if local else urllib.request.build_opener()
            with opener.open(req, timeout=6) as r:
                h = r.headers
                xfo = (h.get("X-Frame-Options") or "").lower()
                csp = (h.get("Content-Security-Policy") or "").lower()
                fa = re.search(r"frame-ancestors([^;]*)", csp)
                blocked = bool(xfo) or (fa is not None and "*" not in fa.group(1))
                info["embeddable"] = not blocked
                info["site"] = pu.hostname
                if local:                                   # headers only for local services
                    return self.send_json(info)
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
        except urllib.error.HTTPError as e:                 # server answered, with an error status
            info["error"] = str(e)[:200]
        except (urllib.error.URLError, socket.timeout, TimeoutError, ConnectionError) as e:
            info["unreachable"] = True                       # refused / timeout / DNS: not a framing issue
            info["error"] = str(getattr(e, "reason", e))[:200]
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
    import threading
    threading.Thread(target=_models_seen, daemon=True).start()   # warm the /models cache
    threading.Thread(target=_warm_projects, daemon=True).start()  # warm the Projects modal
    threading.Thread(target=_idx_build, daemon=True).start()      # message search index
    srv.serve_forever()
