#!/usr/bin/env bash
# fa-view extract — APPEND-ONLY, incremental.
#
# Design: the transcript JSONL only ever grows (append-only). So we remember how
# many lines we've already consumed per session (an offset), and each run processes
# ONLY the new lines past that offset, APPENDING new turns to the .md. No slurp, no
# 15MB re-read, no full rebuild. O(new lines), not O(file). ~ms instead of ~70s.
#
# Runs on PostToolUse (mid-turn, near-live) AND Stop (end of turn). Globally, every session.
set -euo pipefail

BASE="$HOME/.claude/fa-view"
DIR="$BASE/sessions"
ARC="$BASE/archive"
OFF="$BASE/offsets"
mkdir -p "$DIR" "$ARC" "$OFF"
IN="$(cat)"   # hook JSON on stdin

CFG="$BASE/config.json"
MAX_LINES="$( { jq -r '.max_lines // 10000' "$CFG" 2>/dev/null; } || echo 10000 )"
[ -z "$MAX_LINES" ] && MAX_LINES=10000

SID="$(printf '%s' "$IN" | jq -r '.session_id // empty' 2>/dev/null || true)"
TP="$(printf '%s' "$IN" | jq -r '.transcript_path // empty' 2>/dev/null || true)"
CWD="$(printf '%s' "$IN" | jq -r '.cwd // empty' 2>/dev/null || true)"
[ -z "$SID" ] && SID="unknown"
[ -z "$TP" ] && exit 0
[ -f "$TP" ] || exit 0

FILE="$DIR/$SID.md"
OFFFILE="$OFF/$SID.offset"

# how many transcript lines have we already consumed for this session?
PREV_OFF=0
[ -f "$OFFFILE" ] && PREV_OFF="$(cat "$OFFFILE" 2>/dev/null || echo 0)"
case "$PREV_OFF" in ''|*[!0-9]*) PREV_OFF=0 ;; esac

TOTAL="$(wc -l < "$TP" | tr -d ' ')"

# if transcript shrank or md is missing, reset (rebuild tail from scratch)
if [ "$TOTAL" -lt "$PREV_OFF" ] || [ ! -f "$FILE" ]; then
  PREV_OFF=0
  : > "$FILE"
fi

# nothing new -> only refresh active/index (cheap) and exit
NEW_COUNT=$(( TOTAL - PREV_OFF ))
if [ "$NEW_COUNT" -le 0 ]; then
  printf '%s\n' "$SID" > "$DIR/active.txt"
  exit 0
fi

# process ONLY the new lines (from PREV_OFF+1 to end), stream with jq -c (low mem, fast).
# @base64 keeps each turn on one line; decode + separate with a blank line.
tail -n "+$((PREV_OFF + 1))" "$TP" | jq -c -r '
  select(.type=="user" or .type=="assistant")
  | . as $m
  | ($m.message.content
      | if type=="array" then (map(select(.type=="text").text) | join("\n")) else (. // "") end
    ) as $txt
  | select($txt != null and ($txt|gsub("\\s";"")) != "")
  | ("<<<FAVIEW:" + $m.type + "|" + ($m.timestamp // "") + ">>>\n" + $txt) | @base64
' 2>/dev/null | while IFS= read -r b64; do
  printf '%s\n\n' "$(printf '%s' "$b64" | base64 --decode)"
done >> "$FILE"

# remember new offset
printf '%s\n' "$TOTAL" > "$OFFFILE"

# archive overflow: move oldest lines out, keep newest MAX_LINES live
LINES="$(wc -l < "$FILE" | tr -d ' ')"
if [ "$LINES" -gt "$MAX_LINES" ]; then
  OVER=$(( LINES - MAX_LINES ))
  head -n "$OVER" "$FILE" >> "$ARC/$SID.md"
  tail -n "$MAX_LINES" "$FILE" > "$FILE.tmp" && mv "$FILE.tmp" "$FILE"
fi

# active session + index (id, project label, mtime)
printf '%s\n' "$SID" > "$DIR/active.txt"
LABEL="$(basename "${CWD:-$SID}")"
NOW="$(date +%s)"
META="$DIR/index.tsv"
touch "$META"
grep -v -E "^$SID	" "$META" > "$META.tmp" 2>/dev/null || true
printf '%s\t%s\t%s\n' "$SID" "$LABEL" "$NOW" >> "$META.tmp"
mv "$META.tmp" "$META"

exit 0
