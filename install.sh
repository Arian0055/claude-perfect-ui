#!/usr/bin/env bash
# claude-rtl installer for macOS and Linux.
#
#   curl -fsSL https://raw.githubusercontent.com/hpakdaman/claude-rtl/main/install.sh | bash
#   ./install.sh                 (from a local clone: uses the clone, no network)
#
# Re-run it to update. Flags:
#   --yes          no questions (default when stdin is not a terminal)
#   --no-app       macOS: don't install the Claude View app
#   --no-hook      don't add the Claude Code hook
#   --no-aliases   don't add rtl / rtl-log / rtl-restart
#   --uninstall    remove services, hook, aliases and runtime links
#   --purge        with --uninstall: also delete session data and ~/.claude-rtl
#   --dry-run      write files but don't touch services, download the app or open anything
#
# Code comes from GitHub only. Env: CLAUDE_RTL_DIR (default ~/.claude-rtl).
set -euo pipefail

REPO_URL="https://github.com/hpakdaman/claude-rtl"
APP_NAME="Claude View.app"
URL="http://127.0.0.1:8787"
CODE_DIR="${CLAUDE_RTL_DIR:-$HOME/.claude-rtl}"
RUNTIME="$HOME/.claude/claude-rtl-viewer"
LINKED="index.html watcher.py server.py extract.py css js"
SERVICES="server watcher"
OLD_LABELS="com.hamed.claude-rtl-viewer com.hamed.claude-rtl-viewer-watcher"
MARK_BEGIN="# >>> claude-rtl >>>"
MARK_END="# <<< claude-rtl <<<"

YES=0; [ -t 0 ] || YES=1
NO_APP=0; NO_HOOK=0; NO_ALIASES=0; UNINSTALL=0; PURGE=0
DRY="${CLAUDE_RTL_DRY_RUN:-0}"

for a in "$@"; do
  case "$a" in
    -y|--yes) YES=1 ;;
    --no-app) NO_APP=1 ;;
    --no-hook) NO_HOOK=1 ;;
    --no-aliases) NO_ALIASES=1 ;;
    --uninstall) UNINSTALL=1 ;;
    --purge) PURGE=1 ;;
    --dry-run) DRY=1 ;;
    -h|--help) sed -n '2,18p' "$0" 2>/dev/null | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unknown option: $a (try --help)" >&2; exit 2 ;;
  esac
done

ok()   { printf '  \033[32m✔\033[0m %s\n' "$*"; }
info() { printf '  \033[36m•\033[0m %s\n' "$*"; }
warn() { printf '  \033[33m!\033[0m %s\n' "$*"; }
die()  { printf '  \033[31m✘\033[0m %s\n' "$*" >&2; exit 1; }
run()  { if [ "$DRY" = 1 ]; then info "[dry-run] $*"; else "$@"; fi; }

ask() {  # ask "Question" -> 0 for yes (default yes)
  [ "$YES" = 1 ] && return 0
  local r; printf '  ? %s [Y/n] ' "$1"; read -r r </dev/tty || r=""
  case "$r" in n|N|no|NO) return 1 ;; *) return 0 ;; esac
}

# ---------- 1. checks ----------
OS="$(uname -s)"
case "$OS" in
  Darwin) OS=mac ;;
  Linux)  OS=linux ;;
  *) die "Unsupported OS: $OS. On Windows use install.ps1." ;;
esac

find_python() {
  local c p
  for c in python3 python; do
    p="$(command -v "$c" 2>/dev/null)" || continue
    if "$p" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)' 2>/dev/null; then
      echo "$p"; return 0
    fi
  done
  return 1
}

# xml-escape for plist values
xml() { local s="$1"; s="${s//&/&amp;}"; s="${s//</&lt;}"; s="${s//>/&gt;}"; printf '%s' "$s"; }

# fill a template: render <file> KEY=value ...  (python: safe for any path)
render() {
  "$PY" -c 'import sys
t = open(sys.argv[1], encoding="utf-8").read()
for kv in sys.argv[2:]:
    k, v = kv.split("=", 1)
    t = t.replace("@%s@" % k, v)
sys.stdout.write(t)' "$@"
}

# ---------- shell aliases (block between markers) ----------
rc_file() {
  case "$(basename "${SHELL:-}")" in
    zsh)  echo "$HOME/.zshrc" ;;
    bash) echo "$HOME/.bashrc" ;;
    *)    [ -f "$HOME/.zshrc" ] && echo "$HOME/.zshrc" || echo "$HOME/.bashrc" ;;
  esac
}

strip_block() {  # remove our block from a file (if present)
  local f="$1"
  [ -f "$f" ] && grep -qF "$MARK_BEGIN" "$f" || return 1
  awk -v b="$MARK_BEGIN" -v e="$MARK_END" '$0==b{skip=1;next} $0==e{skip=0;next} !skip' "$f" >"$f.tmp-claude-rtl"
  cat "$f.tmp-claude-rtl" >"$f"; rm -f "$f.tmp-claude-rtl"
  return 0
}

# ---------- services ----------
mac_label() { echo "com.claude-rtl.$1"; }
mac_plist() { echo "$HOME/Library/LaunchAgents/$(mac_label "$1").plist"; }
unit_file() { echo "$HOME/.config/systemd/user/claude-rtl-$1.service"; }
has_systemd_user() { command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; }

mac_unload() {  # mac_unload <label>
  run launchctl bootout "gui/$(id -u)/$1" 2>/dev/null || true
}

mac_load() {  # mac_load <plist> — bootout can take a moment, so retry
  local i
  [ "$DRY" = 1 ] && { info "[dry-run] launchctl bootstrap gui/$(id -u) $1"; return 0; }
  for i in 1 2 3 4 5; do
    launchctl bootstrap "gui/$(id -u)" "$1" 2>/dev/null && return 0
    sleep 1
  done
  die "launchctl could not load $1"
}

stop_nohup() {
  local s
  for s in $SERVICES; do
    if command -v pkill >/dev/null 2>&1; then
      [ "$DRY" = 1 ] || pkill -f "$RUNTIME/$s.py" 2>/dev/null || true
    fi
  done
}

remove_services() {
  local s l
  if [ "$OS" = mac ]; then
    for s in $SERVICES; do mac_unload "$(mac_label "$s")"; rm -f "$(mac_plist "$s")"; done
    for l in $OLD_LABELS; do mac_unload "$l"; rm -f "$HOME/Library/LaunchAgents/$l.plist"; done
  else
    if has_systemd_user; then
      for s in $SERVICES; do run systemctl --user disable --now "claude-rtl-$s.service" 2>/dev/null || true; done
    fi
    for s in $SERVICES; do rm -f "$(unit_file "$s")"; done
    has_systemd_user && run systemctl --user daemon-reload || true
    stop_nohup
  fi
}

# ---------- uninstall ----------
if [ "$UNINSTALL" = 1 ]; then
  echo; echo "🧹 Removing claude-rtl"
  remove_services; ok "Services stopped and removed"
  PY="$(find_python || true)"
  HOOKPY=""
  for d in "$CODE_DIR" "$(cd "$(dirname "${BASH_SOURCE[0]:-.}")" 2>/dev/null && pwd)"; do
    [ -f "$d/system/settings_hook.py" ] && HOOKPY="$d/system/settings_hook.py" && break
  done
  if [ -n "$PY" ] && [ -n "$HOOKPY" ] && [ -f "$HOME/.claude/settings.json" ]; then
    r="$("$PY" "$HOOKPY" remove "$HOME/.claude/settings.json")" || r="error"
    case "$r" in removed) ok "Hook removed from ~/.claude/settings.json (backup saved)" ;;
                 none) ok "No hook to remove" ;;
                 *) warn "Could not edit ~/.claude/settings.json — remove the extract.py hooks by hand" ;; esac
  fi
  for f in "$HOME/.zshrc" "$HOME/.bashrc"; do strip_block "$f" && ok "Aliases removed from $f"; done
  for f in $LINKED; do
    if [ -L "$RUNTIME/$f" ] || [ -f "$RUNTIME/$f" ]; then rm -f "$RUNTIME/$f"; fi
  done
  ok "Runtime links removed"
  if [ "$PURGE" = 1 ]; then
    rm -rf "$RUNTIME"; ok "Deleted $RUNTIME"
    if [ -d "$CODE_DIR" ] && [ "$CODE_DIR" = "${CLAUDE_RTL_DIR:-$HOME/.claude-rtl}" ]; then
      rm -rf "$CODE_DIR"; ok "Deleted $CODE_DIR"
    fi
  else
    info "Session data kept in $RUNTIME (use --purge to delete)"
  fi
  [ "$OS" = mac ] && [ -d "/Applications/$APP_NAME" ] && info "Claude View app kept. Remove it with: rm -rf \"/Applications/$APP_NAME\""
  echo; echo "Done. 👋"; exit 0
fi

echo; echo "🌙 Installing claude-rtl"

PY="$(find_python)" || die "Python 3.8+ not found. Install it from https://www.python.org and run this again."
ok "Python: $PY ($("$PY" -c 'import platform; print(platform.python_version())'))"
[ -d "$HOME/.claude" ] || die "~/.claude not found. Install Claude Code and run it once first: https://claude.com/claude-code"
ok "Claude Code folder found"

# ---------- 2. get the code ----------
SELF_DIR=""
if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then
  SELF_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
fi

fetch_tarball() {  # download main.tar.gz from GitHub into $CODE_DIR
  local tmp; tmp="$(mktemp -d)"
  local tgz="$REPO_URL/archive/refs/heads/main.tar.gz"
  if command -v curl >/dev/null 2>&1; then curl -fsSL "$tgz" -o "$tmp/src.tgz"
  elif command -v wget >/dev/null 2>&1; then wget -qO "$tmp/src.tgz" "$tgz"
  else die "Need git, curl or wget to download the code."; fi
  tar -xzf "$tmp/src.tgz" -C "$tmp"
  rm -rf "$CODE_DIR"; mv "$tmp"/claude-rtl-*/ "$CODE_DIR"; rm -rf "$tmp"
}

if [ -n "$SELF_DIR" ] && [ -f "$SELF_DIR/watcher.py" ] && [ -f "$SELF_DIR/index.html" ]; then
  SRC="$SELF_DIR"
  ok "Using local copy: $SRC"
elif [ -d "$CODE_DIR/.git" ] && command -v git >/dev/null 2>&1; then
  git -C "$CODE_DIR" pull --ff-only -q || warn "git pull failed — keeping the current version"
  SRC="$CODE_DIR"; ok "Updated code in $CODE_DIR"
elif command -v git >/dev/null 2>&1; then
  rm -rf "$CODE_DIR.tmp"
  git clone -q --depth 1 "$REPO_URL.git" "$CODE_DIR.tmp" || die "git clone failed. Check your network."
  rm -rf "$CODE_DIR"; mv "$CODE_DIR.tmp" "$CODE_DIR"
  SRC="$CODE_DIR"; ok "Downloaded code to $CODE_DIR"
else
  fetch_tarball || die "Download failed. Check your network."
  SRC="$CODE_DIR"; ok "Downloaded code to $CODE_DIR (no git; re-run to update)"
fi
for f in $LINKED config.json system/settings_hook.py; do
  [ -e "$SRC/$f" ] || die "Missing $f in $SRC"
done

# ---------- 3. runtime links ----------
mkdir -p "$RUNTIME"
for f in $LINKED; do
  # a real folder in the way (old manual setup) -> move it aside, never delete it
  if [ -d "$RUNTIME/$f" ] && [ ! -L "$RUNTIME/$f" ]; then mv "$RUNTIME/$f" "$RUNTIME/$f.bak-$(date +%s)"; fi
  ln -sfn "$SRC/$f" "$RUNTIME/$f"
done
if [ -L "$RUNTIME/config.json" ] && [ ! -e "$RUNTIME/config.json" ]; then rm -f "$RUNTIME/config.json"; fi
if [ -e "$RUNTIME/config.json" ]; then
  ok "Linked files into $RUNTIME (kept your config.json)"
else
  cp "$SRC/config.json" "$RUNTIME/config.json"
  ok "Linked files into $RUNTIME"
fi

# ---------- 4. services ----------
SERVICE_MODE=""
if [ "$OS" = mac ]; then
  mkdir -p "$HOME/Library/LaunchAgents"
  for l in $OLD_LABELS; do  # migrate from the old hand-made plists
    if [ -f "$HOME/Library/LaunchAgents/$l.plist" ]; then
      mac_unload "$l"; [ "$DRY" = 1 ] || rm -f "$HOME/Library/LaunchAgents/$l.plist"
      ok "Removed old service $l"
    fi
  done
  for s in $SERVICES; do
    p="$(mac_plist "$s")"
    render "$SRC/system/launchd.plist.in" \
      "LABEL=$(mac_label "$s")" "PYTHON=$(xml "$PY")" "SCRIPT=$(xml "$RUNTIME/$s.py")" \
      "RUNTIME=$(xml "$RUNTIME")" "LOG=$(xml "$RUNTIME/$s.log")" >"$p"
    mac_unload "$(mac_label "$s")"
    mac_load "$p"
  done
  SERVICE_MODE=launchd
  ok "Services running (launchd: com.claude-rtl.server, com.claude-rtl.watcher)"
elif has_systemd_user || [ "$DRY" = 1 ]; then
  mkdir -p "$HOME/.config/systemd/user"
  for s in $SERVICES; do
    render "$SRC/system/systemd.service.in" \
      "NAME=$s" "PYTHON=$PY" "SCRIPT=$RUNTIME/$s.py" "RUNTIME=$RUNTIME" "LOG=$RUNTIME/$s.log" >"$(unit_file "$s")"
  done
  stop_nohup
  run systemctl --user daemon-reload
  for s in $SERVICES; do
    run systemctl --user enable -q "claude-rtl-$s.service"
    run systemctl --user restart "claude-rtl-$s.service"
  done
  SERVICE_MODE=systemd
  ok "Services running (systemd --user: claude-rtl-server, claude-rtl-watcher)"
else
  stop_nohup
  for s in $SERVICES; do
    if [ "$DRY" = 1 ]; then info "[dry-run] nohup $PY $RUNTIME/$s.py &"
    else nohup "$PY" "$RUNTIME/$s.py" >>"$RUNTIME/$s.log" 2>&1 </dev/null & fi
  done
  SERVICE_MODE=nohup
  ok "Services started in the background"
  warn "No systemd user session (WSL?). They won't start after a reboot by themselves."
  info "Run 'rtl-start' (added to your shell) after login, or add it to your startup."
fi

# ---------- 5. Claude Code hook ----------
if [ "$NO_HOOK" = 1 ]; then
  info "Skipped the Claude Code hook (--no-hook)"
else
  if r="$("$PY" "$SRC/system/settings_hook.py" add "$HOME/.claude/settings.json" "$PY" "$RUNTIME/extract.py")"; then
    case "$r" in
      added) ok "Hook set in ~/.claude/settings.json (backup saved)" ;;
      *)     ok "Hook already in ~/.claude/settings.json" ;;
    esac
  else
    warn "Could not edit ~/.claude/settings.json (is it valid JSON?). Skipped the hook."
  fi
fi

# ---------- 6. aliases ----------
if [ "$NO_ALIASES" = 1 ]; then
  info "Skipped shell aliases (--no-aliases)"
else
  RC="$(rc_file)"
  case "$SERVICE_MODE" in
    launchd)
      OPEN_CMD="open $URL"
      RESTART_CMD='launchctl kickstart -k gui/$(id -u)/com.claude-rtl.watcher; launchctl kickstart -k gui/$(id -u)/com.claude-rtl.server' ;;
    systemd)
      OPEN_CMD="xdg-open $URL"
      RESTART_CMD='systemctl --user restart claude-rtl-watcher claude-rtl-server' ;;
    *)
      OPEN_CMD="xdg-open $URL"
      RESTART_CMD='pkill -f "$HOME/.claude/claude-rtl-viewer/watcher.py"; pkill -f "$HOME/.claude/claude-rtl-viewer/server.py"; rtl-start' ;;
  esac
  existed=0; strip_block "$RC" && existed=1
  {
    echo "$MARK_BEGIN"
    echo "# claude-rtl — RTL viewer for Claude Code ($URL). Managed by install.sh."
    echo "alias rtl='$OPEN_CMD'"
    echo "alias rtl-log='tail -f \"\$HOME/.claude/claude-rtl-viewer/watcher.log\"'"
    if [ "$SERVICE_MODE" = nohup ]; then
      echo "rtl-start() { for s in watcher server; do pgrep -f \"\$HOME/.claude/claude-rtl-viewer/\$s.py\" >/dev/null || nohup \"$PY\" \"\$HOME/.claude/claude-rtl-viewer/\$s.py\" >>\"\$HOME/.claude/claude-rtl-viewer/\$s.log\" 2>&1 </dev/null & done; }"
    fi
    echo "rtl-restart() { $RESTART_CMD; echo 'claude-rtl restarted'; }"
    echo "$MARK_END"
  } >>"$RC"
  if [ "$existed" = 1 ]; then ok "Aliases updated in $RC"; else ok "Aliases added to $RC (rtl, rtl-log, rtl-restart)"; fi
fi

# ---------- 7. macOS app ----------
APP_PATH=""
if [ "$OS" = mac ]; then
  for d in /Applications "$HOME/Applications"; do [ -d "$d/$APP_NAME" ] && APP_PATH="$d/$APP_NAME"; done
  if [ -n "$APP_PATH" ]; then
    ok "Claude View app already installed"
  elif [ "$NO_APP" = 1 ]; then
    info "Skipped the Claude View app (--no-app)"
  elif [ "$DRY" = 1 ]; then
    info "[dry-run] would download $APP_NAME from GitHub Releases"
  elif ask "Install the Claude View app (a small Mac window for the viewer)?"; then
    tmp="$(mktemp -d)"
    if curl -fsSL "$REPO_URL/releases/latest/download/Claude-View-macOS.zip" -o "$tmp/app.zip" 2>/dev/null \
       || curl -fsSL "$REPO_URL/releases/download/v1.0.0/Claude-View-macOS.zip" -o "$tmp/app.zip" 2>/dev/null; then
      unzip -q "$tmp/app.zip" -d "$tmp/x"
      found="$(find "$tmp/x" -maxdepth 3 -type d -name "$APP_NAME" | head -n 1)"
      dest=/Applications; [ -w "$dest" ] || { dest="$HOME/Applications"; mkdir -p "$dest"; }
      if [ -n "$found" ]; then
        rm -rf "${dest:?}/$APP_NAME"; ditto "$found" "$dest/$APP_NAME"
        xattr -dr com.apple.quarantine "$dest/$APP_NAME" 2>/dev/null || true
        APP_PATH="$dest/$APP_NAME"; ok "Installed $APP_PATH"
      else
        warn "The download did not contain $APP_NAME. Skipped."
      fi
    else
      warn "Could not download the app from GitHub. Skipped (the browser works fine)."
    fi
    rm -rf "$tmp"
  fi
fi

# ---------- 8. health check ----------
if [ "$DRY" = 1 ]; then
  info "[dry-run] skipped the health check"
  echo; echo "Dry run done."; exit 0
fi
if "$PY" - "$URL" <<'PY'
import sys, time, urllib.request
for _ in range(20):
    try:
        urllib.request.urlopen(sys.argv[1], timeout=1); sys.exit(0)
    except Exception:
        time.sleep(0.25)
sys.exit(1)
PY
then
  ok "Viewer is up at $URL"
  if [ "$OS" = mac ]; then
    if [ -n "$APP_PATH" ]; then open "$APP_PATH" || true; else open "$URL" || true; fi
  elif [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] && command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$URL" >/dev/null 2>&1 || true
  fi
  echo; echo "🎉 Done. Open a new terminal to use: rtl, rtl-log, rtl-restart"
else
  warn "The viewer did not answer at $URL. Last log lines:"
  for s in $SERVICES; do
    [ -f "$RUNTIME/$s.log" ] && { echo "  --- $s.log"; tail -n 10 "$RUNTIME/$s.log" | sed 's/^/  /'; }
  done
  exit 1
fi
