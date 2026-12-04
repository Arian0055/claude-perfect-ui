#!/usr/bin/env python3
"""
claude-perfect-ui watcher — the always-on liveness engine.

Problem with hooks: PostToolUse(async) is best-effort — it sometimes doesn't fire,
so the viewer goes stale ("sometimes not alive"). This watcher removes that
dependency entirely. It's a daemon (launchd KeepAlive) that continuously scans
every Claude session transcript and keeps each session's .md in sync — append-only,
byte-offset, so it's cheap even on 15MB transcripts.

It replaces the extract hooks as the source of truth for liveness. The hook can
stay as a belt-and-suspenders trigger, but the viewer no longer depends on it.
"""
import os, json, time, glob

HOME = os.path.expanduser("~")
BASE = os.path.join(HOME, ".claude", "claude-perfect-ui")
DIR  = os.path.join(BASE, "sessions")
ARC  = os.path.join(BASE, "archive")
OFF  = os.path.join(BASE, "offsets")
PROJ = os.path.join(HOME, ".claude", "projects")
for d in (DIR, ARC, OFF):
    os.makedirs(d, exist_ok=True)

def cfg(key, default):
    try:
        with open(os.path.join(BASE, "config.json"), encoding="utf-8") as f:
            return json.load(f).get(key, default)
    except Exception:
        return default

# tools whose edits/code we want to SHOW (as fenced code so hljs colors them)
_LANG_BY_EXT = {
    "py":"python","js":"javascript","ts":"typescript","jsx":"jsx","tsx":"tsx",
    "json":"json","html":"html","css":"css","md":"markdown","sh":"bash",
    "php":"php","sql":"sql","go":"go","rs":"rust","java":"java","yml":"yaml","yaml":"yaml",
}
def _lang_for(path):
    ext = (path or "").rsplit(".", 1)[-1].lower() if "." in (path or "") else ""
    return _LANG_BY_EXT.get(ext, "")

def _fence(lang, body):
    body = (body or "").rstrip("\n")
    if not body: return ""
    return f"```{lang}\n{body}\n```"

import difflib
def _diff(old, new):
    """Unified git-style diff of old->new as a ```diff fenced block.
    hljs 'diff' colors - lines red, + lines green. One block, real compare —
    much better than two separate old/new blocks."""
    o = (old or "").splitlines()
    n = (new or "").splitlines()
    if not o and new:   return _fence("diff", "\n".join("+ " + l for l in n))
    if not n and old:   return _fence("diff", "\n".join("- " + l for l in o))
    lines = list(difflib.unified_diff(o, n, lineterm="", n=2))
    # drop the ---/+++ file headers (we already show the path above)
    lines = [l for l in lines if not (l.startswith("--- ") or l.startswith("+++ "))]
    if not lines:       return _fence("diff", "\n".join(" " + l for l in n))  # no textual change
    return _fence("diff", "\n".join(lines))

import re
# The model sometimes writes the tool-call SYNTAX as plain TEXT instead of a real
# tool_use event (a model glitch). It then shows up raw in the viewer:
#   call <invoke name="Bash"> <parameter name="command">...</parameter> </invoke>
# This rewrites any such leaked block into a clean, readable markdown block so it
# renders like a normal tool call instead of a wall of XML.
_INVOKE_RE = re.compile(
    r'(?:\bcall\s+)?<\s*(?:antml:)?invoke\s+name="([^"]+)"\s*>(.*?)</\s*(?:antml:)?invoke\s*>',
    re.DOTALL | re.IGNORECASE)
_PARAM_RE = re.compile(
    r'<\s*(?:antml:)?parameter\s+name="([^"]+)"\s*>(.*?)</\s*(?:antml:)?parameter\s*>',
    re.DOTALL | re.IGNORECASE)

def _clean_leaked_invokes(text):
    if "invoke" not in text.lower() or "<" not in text:
        return text
    def repl(m):
        name = m.group(1)
        params = dict(_PARAM_RE.findall(m.group(2)))
        cmd = params.get("command")
        if name == "Bash" and cmd is not None:
            return f"**💻 Bash**\n\n" + _fence("bash", cmd.strip())
        # generic: show tool name + its params as a small json block
        body = json.dumps({k: v.strip() for k, v in params.items()},
                          ensure_ascii=False, indent=2)
        return f"*{name}*\n\n" + _fence("json", body)
    return _INVOKE_RE.sub(repl, text)

FORMAT = 4   # bump -> every live session .md is rebuilt from its transcript

def _marker(role, ts, **attrs):
    """One event header line: <<<FAVIEW:role|ts|{json attrs}>>>
    '>' is escaped inside the JSON so the closing >>> is unambiguous."""
    a = {k: v for k, v in attrs.items() if v not in (None, "", 0, False)}
    js = json.dumps(a, ensure_ascii=False, separators=(",", ":")).replace(">", "\\u003e") if a else ""
    return f"<<<FAVIEW:{role}|{ts}|{js}>>>"

def _event(role, ts, body="", **attrs):
    body = (body or "").strip("\n").replace("\n<<<FAVIEW:", "\n <<<FAVIEW:")
    if body.startswith("<<<FAVIEW:"): body = " " + body
    return _marker(role, ts, **attrs) + "\n" + body

def _first_line(s, n=120):
    s = (s or "").strip()
    s = s.splitlines()[0].strip() if s else ""
    return s[:n] + ("…" if len(s) > n else "")

_SALIENT = ("url", "query", "q", "selector", "uid", "text", "description", "prompt",
            "path", "file_path", "name", "function", "script", "code", "command", "reason")

def _tool_event(block, ts, **extra):
    """A tool_use block -> one 'tool' event: short title in the header (shown on
    the collapsed row), details in the body (shown when the row is opened)."""
    name = block.get("name", "tool")
    inp = block.get("input") or {}
    a = dict(extra); a["name"] = name; a["tid"] = block.get("id", "")
    body = ""
    if name in ("Edit", "Update"):
        a["title"] = inp.get("file_path", "")
        body = _diff(inp.get("old_string", ""), inp.get("new_string", ""))
        a["add"] = sum(1 for l in body.splitlines() if l.startswith("+"))
        a["del"] = sum(1 for l in body.splitlines() if l.startswith("-"))
    elif name == "Write":
        path = inp.get("file_path", ""); content = inp.get("content", "") or ""
        a["title"] = path; a["lines"] = content.count("\n") + 1 if content else 0
        body = _fence(_lang_for(path), content)
    elif name == "Bash":
        cmd = inp.get("command", "") or ""
        a["title"] = inp.get("description") or _first_line(cmd)
        if inp.get("run_in_background"): a["bg"] = 1
        body = _fence("bash", cmd)
    elif name in ("Read", "Glob", "Grep"):
        q = inp.get("file_path") or inp.get("pattern") or inp.get("path") or ""
        if name == "Grep" and inp.get("path"): q += "  in " + inp["path"]
        a["title"] = q
    elif name in ("Agent", "Task"):
        a["title"] = inp.get("description", ""); a["sub"] = inp.get("subagent_type", "")
        body = inp.get("prompt", "")
    elif name == "SendMessage":
        a["title"] = "to " + str(inp.get("to", "")) + (" · " + inp["summary"] if inp.get("summary") else "")
        body = str(inp.get("message", ""))
    elif name == "Skill":
        a["title"] = (inp.get("skill", "") + " " + _first_line(inp.get("args", ""), 80)).strip()
    elif name == "AskUserQuestion":
        qs = inp.get("questions") or []
        a["title"] = " · ".join(q.get("header") or _first_line(q.get("question"), 40) for q in qs if isinstance(q, dict))
        out = []
        for q in qs:
            if not isinstance(q, dict): continue
            out.append("**" + str(q.get("question", "")) + "**")
            for o in q.get("options") or []:
                if isinstance(o, dict):
                    out.append("- **" + str(o.get("label", "")) + "**" + (" — " + str(o["description"]) if o.get("description") else ""))
            out.append("")
        body = "\n".join(out)
    elif name == "TodoWrite":
        todos = inp.get("todos") or []
        a["title"] = f"{len(todos)} items"
        mark = {"completed": "[x]", "in_progress": "[~]"}
        body = "\n".join(f"- {mark.get(t.get('status'), '[ ]')} {t.get('content', '')}" for t in todos if isinstance(t, dict))
    elif name == "TaskCreate":
        a["title"] = inp.get("subject", ""); body = inp.get("description", "") or ""
    elif name == "TaskUpdate":
        a["title"] = "#" + str(inp.get("taskId", "")) + (" → " + inp["status"] if inp.get("status") else "")
    elif name == "Workflow":
        a["title"] = inp.get("name") or "inline script"
        s = inp.get("script") or ""
        body = _fence("javascript", s[:6000] + ("\n// …" if len(s) > 6000 else ""))
    else:
        for k in _SALIENT:
            v = inp.get(k)
            if isinstance(v, str) and v.strip():
                a["title"] = _first_line(v); break
        if inp:
            try: pretty = json.dumps(inp, ensure_ascii=False, indent=2)
            except Exception: pretty = str(inp)
            if len(pretty) > 2000: pretty = pretty[:2000] + "\n…"
            body = _fence("json", pretty)
    if isinstance(a.get("title"), str): a["title"] = a["title"][:200]
    return _event("tool", ts, body, **a)

def _result_text(b):
    c = b.get("content")
    if isinstance(c, str): return c
    if isinstance(c, list):
        return "\n".join(x.get("text", "") for x in c if isinstance(x, dict) and x.get("type") == "text")
    return ""

MEDIA = os.path.join(BASE, "media")
os.makedirs(MEDIA, exist_ok=True)
_EXT = {"image/png":"png","image/jpeg":"jpg","image/gif":"gif","image/webp":"webp"}
import hashlib, base64, shutil
def _save_b64(src):
    """base64 image block -> media/<hash>.<ext> (served by the viewer). Returns url."""
    try:
        data = src.get("data") or ""
        name = hashlib.sha1(data.encode()).hexdigest()[:16] + "." + _EXT.get(src.get("media_type"), "png")
        fp = os.path.join(MEDIA, name)
        if not os.path.exists(fp):
            with open(fp, "wb") as f: f.write(base64.b64decode(data))
        return "media/" + name
    except Exception:
        return ""
def _copy_file(path):
    """[Image: source: /path] with no inline data -> copy the file into media/."""
    try:
        path = path.strip()
        if not re.search(r"\.(png|jpe?g|gif|webp)$", path, re.I) or os.path.getsize(path) > 25_000_000: return ""
        name = hashlib.sha1(path.encode()).hexdigest()[:16] + "." + path.rsplit(".", 1)[-1].lower()
        fp = os.path.join(MEDIA, name)
        if not os.path.exists(fp): shutil.copyfile(path, fp)
        return "media/" + name
    except Exception:
        return ""
_IMG_SRC = re.compile(r"\[Image:\s*source:\s*([^\]]+?)\s*\]", re.I)
def _img_md(url, label="image"):
    return f"![{label}]({url})" if url else ""

def events_from(ev):
    """One transcript line -> list of viewer events (strings)."""
    t = ev.get("type"); ts = ev.get("timestamp", "") or ""
    msg = ev.get("message") or {}
    content = msg.get("content")
    out = []
    if t == "assistant":
        mid = msg.get("id", ""); tok = (msg.get("usage") or {}).get("output_tokens", 0)
        if isinstance(content, str): content = [{"type": "text", "text": content}]
        for c in content or []:
            if not isinstance(c, dict): continue
            if c.get("type") == "text" and (c.get("text") or "").strip():
                out.append(_event("assistant", ts, _clean_leaked_invokes(c["text"]), id=mid, out=tok))
            elif c.get("type") == "tool_use":
                out.append(_tool_event(c, ts, id=mid, out=tok))
        return out
    if t == "attachment":
        # a message the user typed while Claude was still working
        at = ev.get("attachment") or {}
        if at.get("type") == "queued_command" and (at.get("commandMode") or "prompt") == "prompt":
            txt = at.get("prompt")
            if isinstance(txt, list):
                txt = "\n".join(x.get("text", "") for x in txt if isinstance(x, dict))
            if isinstance(txt, str) and txt.strip():
                out.append(_event("user", at.get("timestamp") or ts, txt, kind="queued"))
        return out
    if t != "user": return out
    # who really sent this "user" line? (the harness also injects agent reports,
    # task notifications, skill docs and compaction summaries as user lines)
    origin = ev.get("origin") or {}
    attrs = {}
    if origin.get("kind") == "peer":
        attrs = {"kind": "agent", "from": origin.get("from", ""), "name": origin.get("name", "")}
    elif origin.get("kind") == "task-notification": attrs = {"kind": "task"}
    elif ev.get("isCompactSummary"): attrs = {"kind": "compact"}
    elif ev.get("isMeta"): attrs = {"kind": "meta"}
    if isinstance(content, str):
        if content.strip(): out.append(_event("user", ts, content, **attrs))
        return out
    texts = []; imgs = []
    for c in content or []:
        if not isinstance(c, dict): continue
        if c.get("type") == "text" and (c.get("text") or "").strip():
            texts.append(c["text"])
        elif c.get("type") == "image" and isinstance(c.get("source"), dict):
            u = _save_b64(c["source"])
            if u: imgs.append(u)
        elif c.get("type") == "tool_result":
            # screenshots returned by tools -> thumbnail row
            rc = c.get("content")
            if isinstance(rc, list):
                urls = [_save_b64(x["source"]) for x in rc if isinstance(x, dict) and x.get("type") == "image" and isinstance(x.get("source"), dict)]
                urls = [u for u in urls if u]
                if urls:
                    out.append(_event("result", ts, "\n".join(_img_md(u, "screenshot") for u in urls), **{"for": c.get("tool_use_id", ""), "img": len(urls)}))
            # results are mostly file dumps -> skipped. Kept: failures + question answers.
            tur = ev.get("toolUseResult")
            if c.get("is_error"):
                txt = _result_text(c).strip()
                if len(txt) > 1500: txt = txt[:1500] + "\n…"
                out.append(_event("result", ts, _fence("", txt), **{"for": c.get("tool_use_id", ""), "err": 1}))
            elif isinstance(tur, dict) and tur.get("answers"):
                ans = tur["answers"]
                items = ans.items() if isinstance(ans, dict) else enumerate(ans)
                body = "**Answer**\n\n" + "\n".join(f"- {k}: **{v}**" for k, v in items)
                out.append(_event("result", ts, body, **{"for": c.get("tool_use_id", ""), "ans": 1}))
    if texts or imgs:
        body = "\n\n".join(texts)
        names = _IMG_SRC.findall(body)
        if imgs:     # inline data wins; the "[Image: source: …]" line only names it
            body = _IMG_SRC.sub("", body).strip()
            body = (body + "\n\n" if body else "") + "\n".join(
                _img_md(u, os.path.basename(names[i]) if i < len(names) else "image") for i, u in enumerate(imgs))
        else:
            body = _IMG_SRC.sub(lambda m: _img_md(_copy_file(m.group(1)), os.path.basename(m.group(1).strip())) or m.group(0), body)
        out.append(_event("user", ts, body, **attrs))
    return out

def read_new(tp, off):
    """Parsed JSON events past byte offset `off`. Stops at the last full line, so
    a line that is still being written is picked up next cycle, never lost."""
    with open(tp, "rb") as f:
        f.seek(off); data = f.read()
    end = data.rfind(b"\n")
    if end < 0: return [], off
    evs = []
    for line in data[:end].split(b"\n"):
        line = line.strip()
        if not line: continue
        try: evs.append(json.loads(line.decode("utf-8", "replace")))
        except Exception: continue
    return evs, off + end + 1

# ---- token stats: incremental, in memory (first sight = one full scan) ----
# The transcript repeats the same assistant message (same id, same usage) once
# per content block, so tokens must be counted per message id, not per line.
_stats = {}
def _epoch(ev):
    try:
        from datetime import datetime
        return int(datetime.fromisoformat(ev.get("timestamp", "").replace("Z", "+00:00")).timestamp())
    except Exception:
        return int(time.time())

def stats(tp, key):
    st = _stats.get(key)
    try: size = os.path.getsize(tp)
    except Exception: return st or {}
    if not st or size < st["off"]:
        st = _stats[key] = {"off": 0, "out": {}, "resp": {}, "tok": 0, "last": 0,
                            "ctx": 0, "tools": 0, "title": "", "cwd": "",
                            "busy": 0, "phase": "", "since": 0, "model": ""}
    if size == st["off"]: return st
    evs, st["off"] = read_new(tp, st["off"])
    for ev in evs:
        t = ev.get("type")
        if t == "ai-title":
            st["title"] = ev.get("aiTitle") or st["title"]; continue
        if t == "queue-operation":
            # /compact writes nothing until it is done: mark it from the queued command
            if ev.get("operation") == "enqueue" and str(ev.get("content", "")).strip().startswith("/compact"):
                st["busy"], st["phase"], st["since"] = 1, "compacting", _epoch(ev)
            continue
        if not st["cwd"] and ev.get("cwd"): st["cwd"] = ev["cwd"]
        msg = ev.get("message") or {}; content = msg.get("content")
        if t == "user":
            # only a REAL human prompt starts a new response (not agent reports,
            # task notifications, skill docs or compaction summaries)
            kind = (ev.get("origin") or {}).get("kind", "human")
            human = kind == "human" and not ev.get("isMeta") and not ev.get("isCompactSummary")
            is_prompt = isinstance(content, str) or any(
                isinstance(c, dict) and c.get("type") == "text" for c in content or [])
            loc = [content] if isinstance(content, str) else [
                c.get("text", "") for c in content or [] if isinstance(c, dict) and c.get("type") == "text"]
            if st["phase"] == "compacting" and any(x.lstrip().startswith(("<command-name>", "<local-command-caveat>")) for x in loc):
                continue                              # the /compact echo lines: still compacting
            if any(x.startswith("<local-command-stdout>") for x in loc) and st["phase"] == "compacting":
                st["busy"], st["phase"] = 0, ""; continue   # /compact finished
            if human and is_prompt:
                st["resp"] = {}                       # a new response starts here
                st["busy"], st["phase"], st["since"] = 1, "thinking", _epoch(ev)
            texts = [content] if isinstance(content, str) else [
                c.get("text", "") for c in content or [] if isinstance(c, dict) and c.get("type") == "text"]
            if any(x.startswith("[Request interrupted by user") for x in texts):
                st["busy"], st["phase"] = 0, ""       # Esc ends the turn without turn_duration
            elif st["busy"] and any(isinstance(c, dict) and c.get("type") == "tool_result" for c in content or []
                                    if not isinstance(content, str)):
                st["phase"] = "thinking"              # tool finished, model reads the result
        elif t == "system" and ev.get("subtype") in ("turn_duration", "stop_hook_summary"):
            st["busy"], st["phase"] = 0, ""           # the turn is over
        elif t == "assistant":
            u = msg.get("usage") or {}; mid = msg.get("id") or ev.get("uuid")
            if msg.get("model") and not str(msg["model"]).startswith("<"): st["model"] = msg["model"]
            o = u.get("output_tokens", 0)
            st["out"][mid] = o; st["resp"][mid] = o
            st["ctx"] = (u.get("input_tokens", 0) + u.get("cache_read_input_tokens", 0)
                         + u.get("cache_creation_input_tokens", 0)) or st["ctx"]
            if isinstance(content, list):
                st["tools"] += sum(1 for c in content if isinstance(c, dict) and c.get("type") == "tool_use")
                last = content[-1] if content and isinstance(content[-1], dict) else {}
                if st["busy"]:
                    st["phase"] = ("tool:" + _clean(last.get("name")) if last.get("type") == "tool_use"
                                   else "writing" if last.get("type") == "text" else "thinking")
    st["tok"] = sum(st["out"].values()); st["last"] = sum(st["resp"].values())
    return st

def project_label(tp, st):
    if st.get("cwd"): return os.path.basename(st["cwd"].rstrip("/\\")) or st["cwd"]
    slug = os.path.basename(os.path.dirname(tp))
    parts = [p for p in slug.split("-") if p]
    return parts[-1] if parts else slug

def process(tp, key, max_lines):
    """Append the new events of transcript `tp` to sessions/<key>.md."""
    md_file  = os.path.join(DIR, f"{key}.md")
    off_file = os.path.join(OFF, f"{key}.offset")
    prev = -1
    try:
        with open(off_file, encoding="utf-8") as f: ver, _, num = f.read().strip().partition(":")
        if ver == str(FORMAT): prev = int(num or 0)
    except Exception: prev = -1
    size = os.path.getsize(tp)
    if prev < 0 or size < prev or not os.path.exists(md_file):
        prev = 0
        open(md_file, "w", encoding="utf-8").close()
        try: os.remove(os.path.join(ARC, f"{key}.md"))     # rebuilt from scratch
        except OSError: pass
    if size == prev:
        return False
    evs, new_off = read_new(tp, prev)
    chunks = []
    for ev in evs:
        if ev.get("type") in ("user", "assistant", "attachment"):
            chunks.extend(events_from(ev))
    with open(off_file, "w", encoding="utf-8") as f: f.write(f"{FORMAT}:{new_off}")
    if not chunks: return False
    with open(md_file, "a", encoding="utf-8") as f:
        f.write("".join(c + "\n\n" for c in chunks))
    with open(md_file, "r", encoding="utf-8") as f: lines = f.readlines()
    if len(lines) > max_lines:                              # archive overflow
        over = len(lines) - max_lines
        with open(os.path.join(ARC, f"{key}.md"), "a", encoding="utf-8") as a:
            a.writelines(lines[:over])
        with open(md_file, "w", encoding="utf-8") as f:
            f.writelines(lines[over:])
    return True

def _write_atomic(path, text):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f: f.write(text)
    os.replace(tmp, path)

def _clean(s): return re.sub(r"[\t\r\n]+", " ", str(s or "")).strip()

# ---- multi-agent: every subagent of a live session gets its own transcript ----
def agent_files(tp):
    d = tp[:-len(".jsonl")]
    if not os.path.isdir(d): return []
    files = glob.glob(os.path.join(d, "**", "agent-*.jsonl"), recursive=True)
    def born(p):
        s = os.stat(p); return getattr(s, "st_birthtime", s.st_mtime)
    return sorted(files, key=born)

_agents_written = {}
def sync_agents(tp, sid, max_lines):
    """Process each subagent transcript, write sessions/<sid>.agents.tsv.
    Returns (agent count, running count, newest agent mtime, any changed)."""
    rows = []; running = 0; newest = 0; changed = False; now = time.time()
    for ap in agent_files(tp):
        aid = os.path.basename(ap)[len("agent-"):-len(".jsonl")]
        key = f"{sid}.agent-{aid}"
        try:
            if process(ap, key, max_lines): changed = True
            mt = int(os.path.getmtime(ap)); st = stats(ap, key)
        except Exception: continue
        meta = {}
        try:
            with open(ap[:-len(".jsonl")] + ".meta.json", encoding="utf-8") as f: meta = json.load(f)
        except Exception: pass
        fin = 1 if meta.get("finished") else 0
        if not fin and now - mt < 60: running += 1
        newest = max(newest, mt)
        rows.append("\t".join([aid, _clean(meta.get("description")) or aid[:8], _clean(meta.get("agentType")),
                               _clean(meta.get("pickedEffortModel")), str(mt), str(fin),
                               str(st.get("tok", 0)), str(st.get("tools", 0)), _clean(meta.get("toolUseId")),
                               # what the agent is doing now (thinking / writing / tool:<name>) and since when
                               _clean(st.get("phase")) if not fin else "", str(st.get("since", 0))]))
    text = "\n".join(rows) + ("\n" if rows else "")
    if rows and _agents_written.get(sid) != text:
        _write_atomic(os.path.join(DIR, f"{sid}.agents.tsv"), text)
        _agents_written[sid] = text
    return len(rows), running, newest, changed

import subprocess, re, sys

def live_session_ids():
    """Session ids of Claude processes running RIGHT NOW (open terminals).
    This is the key insight: a 'live' session is an actual `claude` process, not
    a file that changed 15 min ago. Fixes the 3585-tabs explosion — we only ever
    show the terminals you actually have open. Parses `claude --resume <uuid>` and
    plain `claude` invocations from ps."""
    ids = set()
    if os.name == "nt":
        return ids          # no cheap, safe ps on Windows; the recent-mtime path finds sessions
    # macOS/BSD ps knows `command`; Linux procps prefers `args`
    cols = "pid=,command=" if sys.platform == "darwin" else "pid=,args="
    try:
        out = subprocess.run(["ps", "-axo" if sys.platform == "darwin" else "-eo", cols],
                             capture_output=True, text=True, timeout=3).stdout or ""
    except Exception:
        return ids
    uuid_re = re.compile(r'([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})', re.I)
    for ln in out.splitlines():
        # only real `claude` CLI invocations, not helpers/daemons/chrome
        if re.search(r'(^|/|\s)claude(\s|$)', ln) and 'claude.exe' not in ln and 'fa-view' not in ln and 'Chrome' not in ln:
            m = uuid_re.search(ln)
            if m:
                ids.add(m.group(1).lower())
    return ids

def registered_session_ids():
    """Session ids Claude Code itself lists as running: ~/.claude/sessions/<pid>.json
    (written by every interactive `claude`, resumed or not). Kept only if the pid is alive.
    This is what makes an idle-but-open terminal keep its tab."""
    ids = set()
    d = os.path.join(os.path.expanduser("~"), ".claude", "sessions")
    try: names = os.listdir(d)
    except OSError: return ids
    for n in names:
        if not n.endswith(".json"): continue
        try:
            with open(os.path.join(d, n), encoding="utf-8") as f: j = json.load(f)
            pid, sid = int(j.get("pid") or 0), str(j.get("sessionId") or "").lower()
            if not pid or not sid: continue
            os.kill(pid, 0)                     # raises if the process is gone
        except PermissionError:
            pass                                # alive, owned by someone else: still open
        except Exception:
            continue
        ids.add(sid)
    return ids

def transcript_for(sid):
    """Find the transcript .jsonl path for a session id across all projects."""
    hits = glob.glob(os.path.join(PROJ, "*", f"{sid}.jsonl"))
    if not hits: return None
    # newest if duplicated
    return max(hits, key=lambda p: os.path.getmtime(p))

def recent_transcripts(window_sec):
    """Transcripts modified within window_sec (catches `claude` sessions started
    WITHOUT --resume, which carry no uuid in ps). One scandir pass + mtime filter."""
    now = time.time(); out = []
    try:
        for proj in os.scandir(PROJ):
            if not proj.is_dir(): continue
            try:
                for ent in os.scandir(proj.path):
                    if ent.name.endswith(".jsonl"):
                        try:
                            if (now - ent.stat().st_mtime) <= window_sec:
                                out.append(ent.path)
                        except Exception: continue
            except Exception: continue
    except Exception: pass
    return out

def live_transcripts():
    """Tabs = sessions open in a terminal (any idle time) + recently-closed ones.
    Open: `claude --resume <uuid>` in ps, or listed in ~/.claude/sessions/ with a live pid.
    Recently closed: transcript changed within closed_keep_sec (shown dimmed, then dropped).
    Returns (paths, open_sids)."""
    open_sids = live_session_ids() | registered_session_ids()
    paths = set()
    for sid in open_sids:
        tp = transcript_for(sid)
        if tp: paths.add(tp)
    keep = int(cfg("closed_keep_sec", cfg("live_window_sec", 7200)))
    for tp in recent_transcripts(keep):
        paths.add(tp)
    # one transcript per session id: the same <sid>.jsonl can exist under two project folders
    # (e.g. after a project folder rename the history is copied) -> keep the newest copy only
    best = {}
    for tp in paths:
        sid = os.path.splitext(os.path.basename(tp))[0].lower()
        try: mt = os.path.getmtime(tp)
        except OSError: continue
        if sid not in best or mt > best[sid][0]: best[sid] = (mt, tp)
    return [tp for _, tp in best.values()], open_sids

# ---- auto-delete: drop viewer files of sessions untouched for keep_days ----
_UUID_NAME = re.compile(r'^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.', re.I)
PRUNE_EVERY = 3600
_last_prune = 0

def prune_old(keep_days, live_sids):
    """Delete sessions/<sid>.md, <sid>.agent-*.md, <sid>.agents.tsv,
    offsets/<sid>[.agent-*].offset and archive/<sid>[.agent-*].md for every
    session whose files were ALL last modified more than keep_days ago.
    Only files named <uuid>.* are touched; live sessions are never deleted.
    (media/ is content-hashed and shared, so it can't be tied to a session.)
    index.tsv is rebuilt every cycle, so it needs no pruning."""
    if keep_days <= 0: return 0
    cutoff = time.time() - keep_days * 86400
    groups = {}                                       # sid -> [paths]
    for d in (DIR, OFF, ARC):
        try: names = os.listdir(d)
        except OSError: continue
        for n in names:
            m = _UUID_NAME.match(n)
            if m: groups.setdefault(m.group(1).lower(), []).append(os.path.join(d, n))
    removed = 0
    for sid, paths in groups.items():
        if sid in live_sids: continue
        try:
            if max(os.path.getmtime(p) for p in paths) >= cutoff: continue
        except OSError: continue                      # a file vanished/changed; try next hour
        for p in paths:
            try: os.remove(p); removed += 1
            except OSError: pass
        _agents_written.pop(sid, None)
        for k in [k for k in _stats if k == sid or k.startswith(sid + ".")]:
            _stats.pop(k, None)
    return removed

def main():
    global _last_prune
    while True:
        max_lines = int(cfg("max_lines", 10000))
        interval  = float(cfg("watch_ms", 500)) / 1000.0
        changed_sid, changed_mtime = None, 0
        rows = []
        live, open_sids = live_transcripts()
        if time.time() - _last_prune >= PRUNE_EVERY:
            _last_prune = time.time()
            try:
                live_sids = {os.path.splitext(os.path.basename(p))[0].lower() for p in live}
                prune_old(float(cfg("keep_days", 30)), live_sids)
            except Exception: pass
        for tp in live:                               # only open terminals
            try:
                sid = os.path.splitext(os.path.basename(tp))[0]
                changed = process(tp, sid, max_lines)
                nag, nrun, amt, achanged = sync_agents(tp, sid, max_lines)
                mt = max(int(os.path.getmtime(tp)), amt)
                if (changed or achanged) and mt > changed_mtime:
                    changed_sid, changed_mtime = sid, mt
                if not os.path.exists(os.path.join(DIR, f"{sid}.md")): continue
                st = stats(tp, sid)
                is_open = sid.lower() in open_sids
                # sid, label, mtime, total out tokens, last response tokens,
                # context size, agents, running agents, title, cwd,
                # busy (Claude is working), phase (thinking/writing/tool:<name>), busy since,
                # model, open (1 = a terminal still runs it, 0 = closed recently)
                rows.append("\t".join([sid, _clean(project_label(tp, st)), str(mt), str(st.get("tok", 0)),
                                       str(st.get("last", 0)), str(st.get("ctx", 0)),
                                       str(nag), str(nrun), _clean(st.get("title")), _clean(st.get("cwd")),
                                       str(st.get("busy", 0) if is_open else 0), _clean(st.get("phase") if is_open else ""),
                                       str(st.get("since", 0)), _clean(st.get("model")), "1" if is_open else "0"]))
            except Exception:
                continue
        # index = live sessions only, rewritten each cycle (no ghosts)
        _write_atomic(os.path.join(DIR, "index.tsv"), "\n".join(rows) + ("\n" if rows else ""))
        if changed_sid:
            _write_atomic(os.path.join(DIR, "active.txt"), changed_sid + "\n")
        time.sleep(interval)

if __name__ == "__main__":
    main()
