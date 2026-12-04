#!/usr/bin/env python3
"""
claude-perfect-ui extract — append-only, incremental, Python.

The transcript JSONL only grows (append-only). We remember a BYTE offset per
session and each run reads ONLY the new bytes past it, appending new turns to
the session .md. No slurp, no 15MB re-read, no rebuild. O(new), not O(file).

Runs on PostToolUse (mid-turn, near-live) AND Stop (end of turn), every session.
Reads the hook JSON on stdin; zero model tokens.
"""
import sys, os, json, time

BASE = os.path.expanduser("~/.claude/claude-perfect-ui")
DIR  = os.path.join(BASE, "sessions")
ARC  = os.path.join(BASE, "archive")
OFF  = os.path.join(BASE, "offsets")
for d in (DIR, ARC, OFF):
    os.makedirs(d, exist_ok=True)

def cfg(key, default):
    try:
        with open(os.path.join(BASE, "config.json")) as f:
            return json.load(f).get(key, default)
    except Exception:
        return default

MAX_LINES = int(cfg("max_lines", 10000))

# --- DISABLED ---
# watcher.py is now the single source of truth for the .md files and offsets.
# Running this hook too would double-write / fight the watcher over the shared
# offsets/ and sessions/ dirs (race → corrupt turns). So the hook is a no-op.
# Drain stdin so the hook exits clean and exit immediately.
try:
    sys.stdin.read()
except Exception:
    pass
sys.exit(0)

# --- hook input (unreachable; kept for reference) ---
try:
    hook = json.load(sys.stdin)
except Exception:
    sys.exit(0)

sid = hook.get("session_id") or "unknown"
tp  = hook.get("transcript_path") or ""
cwd = hook.get("cwd") or ""
if not tp or not os.path.isfile(tp):
    sys.exit(0)

md_file  = os.path.join(DIR, f"{sid}.md")
off_file = os.path.join(OFF, f"{sid}.offset")

# previous byte offset
prev = 0
try:
    with open(off_file) as f:
        prev = int(f.read().strip() or 0)
except Exception:
    prev = 0

size = os.path.getsize(tp)

# transcript shrank or md missing -> reset
if size < prev or not os.path.exists(md_file):
    prev = 0
    open(md_file, "w").close()

def extract_text(msg):
    """Pull joined text parts from a transcript message."""
    content = (msg or {}).get("message", {}).get("content")
    if isinstance(content, list):
        parts = [c.get("text", "") for c in content if isinstance(c, dict) and c.get("type") == "text"]
        return "\n".join(p for p in parts if p)
    if isinstance(content, str):
        return content
    return ""

# read only new bytes
new_turns = []
with open(tp, "r", encoding="utf-8", errors="replace") as f:
    f.seek(prev)
    for line in f:
        line = line.strip()
        if not line:
            continue
        try:
            ev = json.loads(line)
        except Exception:
            continue
        if ev.get("type") not in ("user", "assistant"):
            continue
        txt = extract_text(ev)
        if not txt or not txt.strip():
            continue
        ts = ev.get("timestamp", "") or ""
        new_turns.append(f"<<<FAVIEW:{ev['type']}|{ts}>>>\n{txt}")

# save new offset (end of file we just read)
with open(off_file, "w") as f:
    f.write(str(size))

# append new turns
if new_turns:
    with open(md_file, "a", encoding="utf-8") as f:
        for t in new_turns:
            f.write(t + "\n\n")

    # archive overflow: keep newest MAX_LINES lines live
    with open(md_file, "r", encoding="utf-8") as f:
        lines = f.readlines()
    if len(lines) > MAX_LINES:
        over = len(lines) - MAX_LINES
        with open(os.path.join(ARC, f"{sid}.md"), "a", encoding="utf-8") as a:
            a.writelines(lines[:over])
        with open(md_file, "w", encoding="utf-8") as f:
            f.writelines(lines[over:])

# active session + index (always refresh, even when nothing new)
with open(os.path.join(DIR, "active.txt"), "w") as f:
    f.write(sid + "\n")

label = os.path.basename(cwd) if cwd else sid
now = int(time.time())
meta = os.path.join(DIR, "index.tsv")
rows = {}
if os.path.exists(meta):
    with open(meta) as f:
        for ln in f:
            parts = ln.rstrip("\n").split("\t")
            if len(parts) >= 3:
                rows[parts[0]] = (parts[1], parts[2])
rows[sid] = (label, str(now))
with open(meta, "w") as f:
    for s, (lb, mt) in rows.items():
        f.write(f"{s}\t{lb}\t{mt}\n")
