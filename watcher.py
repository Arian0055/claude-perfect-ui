#!/usr/bin/env python3
"""
fa-view watcher — the always-on liveness engine.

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
BASE = os.path.join(HOME, ".claude", "claude-rtl-viewer")
DIR  = os.path.join(BASE, "sessions")
ARC  = os.path.join(BASE, "archive")
OFF  = os.path.join(BASE, "offsets")
PROJ = os.path.join(HOME, ".claude", "projects")
for d in (DIR, ARC, OFF):
    os.makedirs(d, exist_ok=True)

def cfg(key, default):
    try:
        with open(os.path.join(BASE, "config.json")) as f:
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

def _tool_use_md(block):
    """Render a tool_use block as readable markdown so the diffs/code I write
    actually appear in fa-view (they're tool_use events, not text — that's why
    'you change code but I don't see them')."""
    name = block.get("name", "tool")
    inp = block.get("input") or {}
    if name in ("Edit", "Update"):
        path = inp.get("file_path", "")
        old = inp.get("old_string", ""); new = inp.get("new_string", "")
        return f"**✏️ Edit** `{path}`\n\n" + _diff(old, new)
    if name in ("Write",):
        path = inp.get("file_path", "")
        return f"**📝 Write** `{path}`\n\n" + _fence(_lang_for(path), inp.get("content", ""))
    if name in ("Bash",):
        cmd = inp.get("command", "")
        return f"**💻 Bash**\n\n" + _fence("bash", cmd)
    if name in ("Read", "Glob", "Grep"):
        q = inp.get("file_path") or inp.get("pattern") or inp.get("path") or ""
        return f"*{name}* `{q}`"
    # generic: show the tool + its input compactly
    try:
        pretty = json.dumps(inp, ensure_ascii=False, indent=2)
    except Exception:
        pretty = str(inp)
    if len(pretty) > 1200: pretty = pretty[:1200] + "\n…"
    return f"*{name}*\n\n" + _fence("json", pretty)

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

def extract_text(msg):
    content = (msg or {}).get("message", {}).get("content")
    if isinstance(content, str):
        return content
    if not isinstance(content, list):
        return ""
    parts = []
    for c in content:
        if not isinstance(c, dict): continue
        t = c.get("type")
        if t == "text":
            if c.get("text"): parts.append(_clean_leaked_invokes(c["text"]))
        elif t == "tool_use":
            md = _tool_use_md(c)
            if md: parts.append(md)
        # tool_result (user events) left out on purpose — too noisy, mostly file dumps
    return "\n\n".join(p for p in parts if p)

def count_tokens(tp):
    """Sum output tokens for a session (the meaningful 'work' number).
    Reads only the tail — usage accumulates, last assistant msg has near-total,
    but output tokens are per-message so we sum them. Cheap: tail scan."""
    out_tok = 0
    try:
        with open(tp, "r", encoding="utf-8", errors="replace") as f:
            for line in f:
                try: ev = json.loads(line)
                except Exception: continue
                u = (ev.get("message") or {}).get("usage")
                if u: out_tok += u.get("output_tokens", 0)
    except Exception:
        pass
    return out_tok

# cache token counts by (sid, size) so we don't re-scan unchanged files
_tok_cache = {}
def tokens_cached(tp, sid):
    try: size = os.path.getsize(tp)
    except Exception: return _tok_cache.get(sid, (0,0))[1]
    c = _tok_cache.get(sid)
    if c and c[0] == size: return c[1]
    t = count_tokens(tp)
    _tok_cache[sid] = (size, t)
    return t

def project_label(transcript_path):
    # transcript lives in ~/.claude/projects/<slug>/<sid>.jsonl ; slug is cwd with / and . -> -
    slug = os.path.basename(os.path.dirname(transcript_path))
    # take the last path-ish segment of the slug as a friendly label
    parts = [p for p in slug.split("-") if p]
    return parts[-1] if parts else slug

def process(tp, max_lines):
    sid = os.path.splitext(os.path.basename(tp))[0]
    md_file  = os.path.join(DIR, f"{sid}.md")
    off_file = os.path.join(OFF, f"{sid}.offset")

    prev = 0
    try:
        with open(off_file) as f: prev = int(f.read().strip() or 0)
    except Exception: prev = 0

    size = os.path.getsize(tp)
    if size < prev or not os.path.exists(md_file):
        prev = 0
        open(md_file, "w").close()
    if size == prev:
        return None   # nothing new

    new_turns = []
    with open(tp, "r", encoding="utf-8", errors="replace") as f:
        f.seek(prev)
        for line in f:
            line = line.strip()
            if not line: continue
            try: ev = json.loads(line)
            except Exception: continue
            if ev.get("type") not in ("user", "assistant"): continue
            txt = extract_text(ev)
            if not txt or not txt.strip(): continue
            ts = ev.get("timestamp", "") or ""
            new_turns.append(f"<<<FAVIEW:{ev['type']}|{ts}>>>\n{txt}")

    with open(off_file, "w") as f: f.write(str(size))

    if new_turns:
        with open(md_file, "a", encoding="utf-8") as f:
            for t in new_turns: f.write(t + "\n\n")
        # archive overflow
        with open(md_file, "r", encoding="utf-8") as f: lines = f.readlines()
        if len(lines) > max_lines:
            over = len(lines) - max_lines
            with open(os.path.join(ARC, f"{sid}.md"), "a", encoding="utf-8") as a:
                a.writelines(lines[:over])
            with open(md_file, "w", encoding="utf-8") as f:
                f.writelines(lines[over:])
        return sid   # this session got new content
    return None

import subprocess, re

def live_session_ids():
    """Session ids of Claude processes running RIGHT NOW (open terminals).
    This is the key insight: a 'live' session is an actual `claude` process, not
    a file that changed 15 min ago. Fixes the 3585-tabs explosion — we only ever
    show the terminals you actually have open. Parses `claude --resume <uuid>` and
    plain `claude` invocations from ps."""
    ids = set()
    try:
        out = subprocess.run(["ps", "-axo", "pid=,command="], capture_output=True, text=True, timeout=3).stdout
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
    """Open Claude sessions = (--resume sessions from ps) ∪ (recently-active files).
    ps catches resumed sessions reliably; the recency window catches fresh `claude`
    sessions that have no uuid in their command line. Union, deduped by path."""
    paths = set()
    for sid in live_session_ids():
        tp = transcript_for(sid)
        if tp: paths.add(tp)
    window = int(cfg("live_window_sec", 1200))   # 20 min of activity = "open"
    for tp in recent_transcripts(window):
        paths.add(tp)
    return list(paths)

def rewrite_index(transcripts):
    """Rewrite index.tsv from scratch each cycle = ONLY currently-open sessions.
    No accumulation, no ghosts, no 3585 tabs."""
    lines = []
    for tp in transcripts:
        sid = os.path.splitext(os.path.basename(tp))[0]
        if not os.path.exists(os.path.join(DIR, f"{sid}.md")): continue
        label = project_label(tp)
        mt = int(os.path.getmtime(tp))
        tok = tokens_cached(tp, sid)              # output tokens for this session
        lines.append(f"{sid}\t{label}\t{mt}\t{tok}")
    with open(os.path.join(DIR, "index.tsv"), "w") as f:
        f.write("\n".join(lines) + ("\n" if lines else ""))

def main():
    while True:
        max_lines = int(cfg("max_lines", 10000))
        interval  = float(cfg("watch_ms", 500)) / 1000.0
        transcripts = live_transcripts()          # only open terminals
        changed_sid, changed_mtime = None, 0
        for tp in transcripts:
            try:
                sid = process(tp, max_lines)
                mt = os.path.getmtime(tp)
                if sid and mt > changed_mtime:
                    changed_sid, changed_mtime = sid, mt
            except Exception:
                continue
        rewrite_index(transcripts)                 # index = live sessions only
        if changed_sid:
            with open(os.path.join(DIR, "active.txt"), "w") as f:
                f.write(changed_sid + "\n")
        time.sleep(interval)

if __name__ == "__main__":
    main()
