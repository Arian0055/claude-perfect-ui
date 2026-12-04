#!/usr/bin/env bash
# claude-perfect-ui installer for macOS and Linux.
#
#   curl -fsSL https://raw.githubusercontent.com/hpakdaman/claude-perfect-ui/main/install.sh | bash
#   ./install.sh                 (from a local clone: uses the clone, no network)
#
# Re-run it to update. Flags:
#   --yes          no questions (default when stdin is not a terminal)
#   --no-app       macOS: don't install the Claude Perfect UI app
#   --no-hook      don't add the Claude Code hook
#   --no-aliases   don't add rtl / rtl-log / rtl-restart
#   --uninstall    remove services, hook, aliases and runtime links
#   --purge        with --uninstall: also delete session data and ~/.claude-perfect-ui
#   --dry-run      write files but don't touch services, download the app or open anything
#
# Code comes from GitHub only. Env: CLAUDE_RTL_DIR (default ~/.claude-perfect-ui).
set -euo pipefail

REPO_URL="https://github.com/hpakdaman/claude-perfect-ui"
APP_NAME="Claude Perfect UI.app"
URL="http://127.0.0.1:8787"
CODE_DIR="${CLAUDE_RTL_DIR:-$HOME/.claude-perfect-ui}"
RUNTIME="$HOME/.claude/claude-perfect-ui"
LINKED="index.html watcher.py server.py extract.py css js assets"
SERVICES="server watcher"
MARK_BEGIN="# >>> claude-perfect-ui >>>"
MARK_END="# <<< claude-perfect-ui <<<"

# Old names (the project was called claude-rtl). An install with these is migrated.
OLD_LABELS="com.hamed.claude-rtl-viewer com.hamed.claude-rtl-viewer-watcher com.claude-rtl.server com.claude-rtl.watcher com.hamed.claude-perfect-ui com.hamed.claude-perfect-ui-watcher"
OLD_RUNTIME="$HOME/.claude/claude-rtl-viewer"
OLD_CODE_DIR="$HOME/.claude-rtl"
OLD_UNITS="claude-rtl-server claude-rtl-watcher"
OLD_APP_NAME="Claude View.app"
OLD_MARK_BEGIN="# >>> claude-rtl >>>"
OLD_MARK_END="# <<< claude-rtl <<<"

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

strip_block() {  # remove our block from a file (if present): strip_block <file> [begin end]
  local f="$1" mb="${2:-$MARK_BEGIN}" me="${3:-$MARK_END}"
  [ -f "$f" ] && grep -qF "$mb" "$f" || return 1
  awk -v b="$mb" -v e="$me" '$0==b{skip=1;next} $0==e{skip=0;next} !skip' "$f" >"$f.tmp-claude-perfect-ui"
  cat "$f.tmp-claude-perfect-ui" >"$f"; rm -f "$f.tmp-claude-perfect-ui"
  return 0
}

# ---------- services ----------
mac_label() { echo "com.claude-perfect-ui.$1"; }
mac_plist() { echo "$HOME/Library/LaunchAgents/$(mac_label "$1").plist"; }
unit_file() { echo "$HOME/.config/systemd/user/claude-perfect-ui-$1.service"; }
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
      for s in $SERVICES; do run systemctl --user disable --now "claude-perfect-ui-$s.service" 2>/dev/null || true; done
      for u in $OLD_UNITS; do run systemctl --user disable --now "$u.service" 2>/dev/null || true; done
    fi
    for s in $SERVICES; do rm -f "$(unit_file "$s")"; done
    for u in $OLD_UNITS; do rm -f "$HOME/.config/systemd/user/$u.service"; done
    has_systemd_user && run systemctl --user daemon-reload || true
    stop_nohup
  fi
}

# ---------- uninstall ----------
if [ "$UNINSTALL" = 1 ]; then
  echo; echo "🧹 Removing claude-perfect-ui"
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
  for f in "$HOME/.zshrc" "$HOME/.bashrc"; do
    strip_block "$f" && ok "Aliases removed from $f"
    strip_block "$f" "$OLD_MARK_BEGIN" "$OLD_MARK_END" && ok "Old claude-rtl aliases removed from $f"
  done
  for f in $LINKED; do
    if [ -L "$RUNTIME/$f" ] || [ -f "$RUNTIME/$f" ]; then rm -f "$RUNTIME/$f"; fi
  done
  ok "Runtime links removed"
  if [ "$PURGE" = 1 ]; then
    rm -rf "$RUNTIME"; ok "Deleted $RUNTIME"
    if [ -d "$CODE_DIR" ] && [ "$CODE_DIR" = "${CLAUDE_RTL_DIR:-$HOME/.claude-perfect-ui}" ]; then
      rm -rf "$CODE_DIR"; ok "Deleted $CODE_DIR"
    fi
  else
    info "Session data kept in $RUNTIME (use --purge to delete)"
  fi
  [ "$OS" = mac ] && [ -d "/Applications/$APP_NAME" ] && info "Claude Perfect UI app kept. Remove it with: rm -rf \"/Applications/$APP_NAME\""
  echo; echo "Done. 👋"; exit 0
fi

echo; echo "🌙 Installing claude-perfect-ui"

# ---------- 0. migrate an old claude-rtl install ----------
# Stop the old services first, then move the code folder and the session data
# (sessions/, offsets/, archive/, media/, config.json ...) to the new names.
migrate_old() {
  local found=0 l u e
  if [ -d "$OLD_RUNTIME" ] && [ ! -L "$OLD_RUNTIME" ]; then found=1; fi
  if [ -d "$OLD_CODE_DIR" ] && [ ! -L "$OLD_CODE_DIR" ]; then found=1; fi
  [ "$found" = 1 ] || return 0
  info "Found an old claude-rtl install. Moving it to claude-perfect-ui."
  if [ "$OS" = mac ]; then
    for l in $OLD_LABELS; do mac_unload "$l"; done
  else
    if has_systemd_user; then
      for u in $OLD_UNITS; do run systemctl --user disable --now "$u.service" 2>/dev/null || true; done
    fi
    if command -v pkill >/dev/null 2>&1 && [ "$DRY" != 1 ]; then
      pkill -f "$OLD_RUNTIME/watcher.py" 2>/dev/null || true
      pkill -f "$OLD_RUNTIME/server.py" 2>/dev/null || true
    fi
  fi
  [ "$DRY" = 1 ] && { info "[dry-run] would move $OLD_RUNTIME -> $RUNTIME and $OLD_CODE_DIR -> $CODE_DIR"; return 0; }
  # code folder (only the default one; a custom CLAUDE_RTL_DIR is left alone)
  if [ -d "$OLD_CODE_DIR" ] && [ ! -L "$OLD_CODE_DIR" ] && [ ! -e "$CODE_DIR" ] && [ "$CODE_DIR" = "$HOME/.claude-perfect-ui" ]; then
    mv "$OLD_CODE_DIR" "$CODE_DIR"
    [ -d "$CODE_DIR/.git" ] && have_git && git -C "$CODE_DIR" remote set-url origin "$REPO_URL.git" 2>/dev/null || true
    ok "Moved code: $OLD_CODE_DIR -> $CODE_DIR"
  fi
  # runtime data
  if [ -d "$OLD_RUNTIME" ] && [ ! -L "$OLD_RUNTIME" ]; then
    if [ ! -e "$RUNTIME" ]; then
      mv "$OLD_RUNTIME" "$RUNTIME"
      ok "Moved session data: $OLD_RUNTIME -> $RUNTIME"
    else
      for e in "$OLD_RUNTIME"/* "$OLD_RUNTIME"/.[!.]*; do
        [ -e "$e" ] || [ -L "$e" ] || continue
        [ -L "$e" ] && continue                                  # old links are re-made below
        t="$RUNTIME/$(basename "$e")"
        if [ -d "$e" ] && [ -d "$t" ] && [ ! -L "$t" ]; then     # both have sessions/ etc: merge files
          for c in "$e"/* "$e"/.[!.]*; do
            [ -e "$c" ] || continue
            [ -e "$t/$(basename "$c")" ] || mv "$c" "$t/"        # never overwrite new data
          done
          continue
        fi
        [ -e "$t" ] && continue                                  # never overwrite new data
        mv "$e" "$RUNTIME/"
      done
      ok "Moved session data from $OLD_RUNTIME into $RUNTIME (anything left there was a duplicate)"
    fi
  fi
}
have_git()  { git --version >/dev/null 2>&1; }
migrate_old
for f in "$HOME/.zshrc" "$HOME/.bashrc"; do
  strip_block "$f" "$OLD_MARK_BEGIN" "$OLD_MARK_END" && ok "Removed the old claude-rtl aliases from $f"
done

PY="$(find_python)" || die "Python 3.8+ not found. Install it from https://www.python.org and run this again."
ok "Python: $PY ($("$PY" -c 'import platform; print(platform.python_version())'))"
[ -d "$HOME/.claude" ] || die "~/.claude not found. Install Claude Code and run it once first: https://claude.com/claude-code"
ok "Claude Code folder found"

# ---------- 2. get the code ----------
SELF_DIR=""
if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then
  SELF_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
fi

# a tool can be on PATH and still not work (macOS /usr/bin/git is a stub until
# the Xcode command line tools are installed), so run it instead of `command -v`
have_git()  { git --version >/dev/null 2>&1; }
have_curl() { curl --version >/dev/null 2>&1; }

fetch_tarball() {  # download main.tar.gz from GitHub into $CODE_DIR (curl, wget, or Python)
  local tmp; tmp="$(mktemp -d)"
  local tgz="$REPO_URL/archive/refs/heads/main.tar.gz"
  if have_curl; then curl -fsSL "$tgz" -o "$tmp/src.tgz" || { rm -rf "$tmp"; return 1; }
  elif wget --version >/dev/null 2>&1; then wget -qO "$tmp/src.tgz" "$tgz" || { rm -rf "$tmp"; return 1; }
  else
    "$PY" -c 'import sys, urllib.request; urllib.request.urlretrieve(sys.argv[1], sys.argv[2])' "$tgz" "$tmp/src.tgz" \
      || { rm -rf "$tmp"; return 1; }
  fi
  tar -xzf "$tmp/src.tgz" -C "$tmp" || { rm -rf "$tmp"; return 1; }
  rm -rf "$CODE_DIR"; mv "$tmp"/claude-perfect-ui-*/ "$CODE_DIR"; rm -rf "$tmp"
}

if [ -n "$SELF_DIR" ] && [ -f "$SELF_DIR/watcher.py" ] && [ -f "$SELF_DIR/index.html" ]; then
  SRC="$SELF_DIR"
  ok "Using local copy: $SRC"
elif [ -d "$CODE_DIR/.git" ] && have_git; then
  git -C "$CODE_DIR" pull --ff-only -q || warn "git pull failed — keeping the current version"
  SRC="$CODE_DIR"; ok "Updated code in $CODE_DIR"
elif have_git && { rm -rf "$CODE_DIR.tmp"; git clone -q --depth 1 "$REPO_URL.git" "$CODE_DIR.tmp"; }; then
  rm -rf "$CODE_DIR"; mv "$CODE_DIR.tmp" "$CODE_DIR"
  SRC="$CODE_DIR"; ok "Downloaded code to $CODE_DIR"
else
  rm -rf "$CODE_DIR.tmp"
  have_git && warn "git clone failed — trying the zip download instead"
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
  ok "Services running (launchd: com.claude-perfect-ui.server, com.claude-perfect-ui.watcher)"
elif has_systemd_user || [ "$DRY" = 1 ]; then
  mkdir -p "$HOME/.config/systemd/user"
  for s in $SERVICES; do
    render "$SRC/system/systemd.service.in" \
      "NAME=$s" "PYTHON=$PY" "SCRIPT=$RUNTIME/$s.py" "RUNTIME=$RUNTIME" "LOG=$RUNTIME/$s.log" >"$(unit_file "$s")"
  done
  stop_nohup
  run systemctl --user daemon-reload
  for s in $SERVICES; do
    run systemctl --user enable -q "claude-perfect-ui-$s.service"
    run systemctl --user restart "claude-perfect-ui-$s.service"
  done
  SERVICE_MODE=systemd
  ok "Services running (systemd --user: claude-perfect-ui-server, claude-perfect-ui-watcher)"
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
      RESTART_CMD='launchctl kickstart -k gui/$(id -u)/com.claude-perfect-ui.watcher; launchctl kickstart -k gui/$(id -u)/com.claude-perfect-ui.server' ;;
    systemd)
      OPEN_CMD="xdg-open $URL"
      RESTART_CMD='systemctl --user restart claude-perfect-ui-watcher claude-perfect-ui-server' ;;
    *)
      OPEN_CMD="xdg-open $URL"
      RESTART_CMD='pkill -f "$HOME/.claude/claude-perfect-ui/watcher.py"; pkill -f "$HOME/.claude/claude-perfect-ui/server.py"; rtl-start' ;;
  esac
  existed=0; strip_block "$RC" && existed=1
  {
    echo "$MARK_BEGIN"
    echo "# claude-perfect-ui — RTL viewer for Claude Code ($URL). Managed by install.sh."
    echo "alias rtl='$OPEN_CMD'"
    echo "alias rtl-log='tail -f \"\$HOME/.claude/claude-perfect-ui/watcher.log\"'"
    if [ "$SERVICE_MODE" = nohup ]; then
      echo "rtl-start() { for s in watcher server; do pgrep -f \"\$HOME/.claude/claude-perfect-ui/\$s.py\" >/dev/null || nohup \"$PY\" \"\$HOME/.claude/claude-perfect-ui/\$s.py\" >>\"\$HOME/.claude/claude-perfect-ui/\$s.log\" 2>&1 </dev/null & done; }"
    fi
    echo "rtl-restart() { $RESTART_CMD; echo 'claude-perfect-ui restarted'; }"
    echo "$MARK_END"
  } >>"$RC"
  if [ "$existed" = 1 ]; then ok "Aliases updated in $RC"; else ok "Aliases added to $RC (rtl, rtl-log, rtl-restart)"; fi
fi

# ---------- 7. macOS app ----------
APP_PATH=""
if [ "$OS" = mac ]; then
  for d in /Applications "$HOME/Applications"; do [ -d "$d/$APP_NAME" ] && APP_PATH="$d/$APP_NAME"; done
  if [ -n "$APP_PATH" ]; then
    ok "Claude Perfect UI app already installed"
  elif [ -z "$APP_PATH" ] && [ -d "/Applications/$OLD_APP_NAME" ] && [ "$NO_APP" = 1 ]; then
    info "The old Claude View app is still in /Applications. It keeps working; the new app is Claude Perfect UI."
  elif [ "$NO_APP" = 1 ]; then
    info "Skipped the Claude Perfect UI app (--no-app)"
  elif [ "$DRY" = 1 ]; then
    info "[dry-run] would install $APP_NAME from Claude-Perfect-UI-macOS.zip"
  elif ask "Install the Claude Perfect UI app (a small Mac window for the viewer)?"; then
    tmp="$(mktemp -d)"
    # the built app ships in the repo root (Claude-Perfect-UI-macOS.zip); use the local copy when we have one
    if { [ -f "$SRC/Claude-Perfect-UI-macOS.zip" ] && cp "$SRC/Claude-Perfect-UI-macOS.zip" "$tmp/app.zip"; } \
       || curl -fsSL "$REPO_URL/raw/main/Claude-Perfect-UI-macOS.zip" -o "$tmp/app.zip" 2>/dev/null; then
      unzip -q "$tmp/app.zip" -d "$tmp/x"
      found="$(find "$tmp/x" -maxdepth 3 -type d \( -name "$APP_NAME" -o -name "$OLD_APP_NAME" \) | head -n 1)"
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
