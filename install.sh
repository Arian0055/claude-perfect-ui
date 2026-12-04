#!/usr/bin/env bash
# claude-perfect-ui installer for macOS and Linux.
#
#   curl -fsSL https://raw.githubusercontent.com/pakdamanit/claude-perfect-ui/main/install.sh | bash
#   ./install.sh                 (from a local clone: builds the clone with Go, no download)
#
# Installs one small program (no Python, no Node) and runs it as a background service.
# Re-run it to update. Flags:
#   --yes          no questions, take the defaults (also used when there is no terminal)
#   --no-app       macOS: don't install the Claude Perfect UI app
#   --no-aliases   don't add rtl / rtl-log / rtl-restart
#   --from-source  build with Go instead of downloading the release binary
#   --uninstall    remove the service, aliases and program
#   --purge        with --uninstall: also delete session data (~/.claude/claude-perfect-ui)
#   --dry-run      show what would happen, change nothing important
#
# Env: CLAUDE_PERFECT_UI_VERSION=v1.2.3 to install one release (default: the latest).
set -euo pipefail

REPO="pakdamanit/claude-perfect-ui"
REPO_URL="https://github.com/$REPO"
APP_NAME="Claude Perfect UI.app"
PORT="${RTL_VIEWER_PORT:-8787}"
URL="http://127.0.0.1:$PORT"
RUNTIME="$HOME/.claude/claude-perfect-ui"
BIN_DIR="$RUNTIME/bin"
BIN="$BIN_DIR/claude-perfect-ui"
LOG="$RUNTIME/claude-perfect-ui.log"
LABEL="com.claude-perfect-ui"
UNIT="claude-perfect-ui"
MARK_BEGIN="# >>> claude-perfect-ui >>>"
MARK_END="# <<< claude-perfect-ui <<<"
WEB_FILES="index.html css js assets"

# Older installs (Python version, and the claude-rtl name before it). All are migrated.
OLD_LABELS="com.claude-perfect-ui.server com.claude-perfect-ui.watcher com.hamed.claude-rtl-viewer com.hamed.claude-rtl-viewer-watcher com.claude-rtl.server com.claude-rtl.watcher com.hamed.claude-perfect-ui com.hamed.claude-perfect-ui-watcher"
OLD_UNITS="claude-perfect-ui-server claude-perfect-ui-watcher claude-rtl-server claude-rtl-watcher"
OLD_FILES="watcher.py server.py extract.py __pycache__ server.log watcher.log"
OLD_RUNTIME="$HOME/.claude/claude-rtl-viewer"
OLD_CODE_DIRS="$HOME/.claude-perfect-ui $HOME/.claude-rtl"
OLD_APP_NAME="Claude View.app"
OLD_MARK_BEGIN="# >>> claude-rtl >>>"
OLD_MARK_END="# <<< claude-rtl <<<"

# `curl | bash` gives bash the pipe as stdin, so ask through /dev/tty instead.
# Only skip the questions when there is no terminal at all (CI, scripts).
YES=0; { [ -t 0 ] || { [ -r /dev/tty ] && : </dev/tty; } 2>/dev/null; } || YES=1
NO_APP=0; NO_ALIASES=0; UNINSTALL=0; PURGE=0; FROM_SOURCE=0
DRY="${CLAUDE_RTL_DRY_RUN:-0}"

for a in "$@"; do
  case "$a" in
    -y|--yes) YES=1 ;;
    --no-app) NO_APP=1 ;;
    --no-hook) ;;  # old flag: there is no hook any more
    --no-aliases) NO_ALIASES=1 ;;
    --from-source) FROM_SOURCE=1 ;;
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
  Darwin) OS=mac; GOOS=darwin ;;
  Linux)  OS=linux; GOOS=linux ;;
  *) die "Unsupported OS: $OS. On Windows use install.ps1." ;;
esac
case "$(uname -m)" in
  x86_64|amd64) GOARCH=amd64 ;;
  arm64|aarch64) GOARCH=arm64 ;;
  *) die "Unsupported CPU: $(uname -m) (supported: x86_64, arm64)" ;;
esac
# Rosetta: an Intel shell on an Apple Silicon Mac still gets the native program
if [ "$OS" = mac ] && [ "$GOARCH" = amd64 ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" = 1 ]; then
  GOARCH=arm64
fi

# a tool can be on PATH and still not work (macOS /usr/bin/git is a stub until
# the Xcode command line tools are installed), so run it instead of `command -v`
have_curl() { curl --version >/dev/null 2>&1; }
have_wget() { wget --version >/dev/null 2>&1; }
find_go() {
  local g
  for g in "$(command -v go 2>/dev/null || true)" /usr/local/go/bin/go /opt/homebrew/bin/go /usr/local/bin/go "$HOME/go/bin/go" "$HOME/sdk/go/bin/go"; do
    [ -n "$g" ] && [ -x "$g" ] && "$g" version >/dev/null 2>&1 && { echo "$g"; return 0; }
  done
  return 1
}
download() {  # download <url> <file>
  if have_curl; then curl -fsSL --retry 2 "$1" -o "$2"
  elif have_wget; then wget -qO "$2" "$1"
  else return 1; fi
}
sha256_of() {
  if command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | cut -d' ' -f1
  elif command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1
  else echo ""; fi
}

# xml-escape for plist values
xml() { local s="$1"; s="${s//&/&amp;}"; s="${s//</&lt;}"; s="${s//>/&gt;}"; printf '%s' "$s"; }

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
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
UNIT_FILE="$HOME/.config/systemd/user/$UNIT.service"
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

stop_old_processes() {  # the Python version (and plain background copies of the Go one)
  command -v pkill >/dev/null 2>&1 || return 0
  [ "$DRY" = 1 ] && return 0
  pkill -f "$RUNTIME/watcher.py" 2>/dev/null || true
  pkill -f "$RUNTIME/server.py" 2>/dev/null || true
  pkill -f "$OLD_RUNTIME/watcher.py" 2>/dev/null || true
  pkill -f "$OLD_RUNTIME/server.py" 2>/dev/null || true
  pkill -f "$BIN run" 2>/dev/null || true
}

remove_old_services() {
  local l u
  if [ "$OS" = mac ]; then
    for l in $OLD_LABELS; do
      if [ -f "$HOME/Library/LaunchAgents/$l.plist" ] || launchctl print "gui/$(id -u)/$l" >/dev/null 2>&1; then
        mac_unload "$l"; [ "$DRY" = 1 ] || rm -f "$HOME/Library/LaunchAgents/$l.plist"
        ok "Removed old service $l"
      fi
    done
  else
    if has_systemd_user; then
      for u in $OLD_UNITS; do
        [ -f "$HOME/.config/systemd/user/$u.service" ] || continue
        run systemctl --user disable --now "$u.service" 2>/dev/null || true
        [ "$DRY" = 1 ] || rm -f "$HOME/.config/systemd/user/$u.service"
        ok "Removed old service $u"
      done
      run systemctl --user daemon-reload 2>/dev/null || true
    fi
  fi
  stop_old_processes
}

remove_service() {
  if [ "$OS" = mac ]; then
    mac_unload "$LABEL"; [ "$DRY" = 1 ] || rm -f "$PLIST"
  else
    if has_systemd_user; then run systemctl --user disable --now "$UNIT.service" 2>/dev/null || true; fi
    [ "$DRY" = 1 ] || rm -f "$UNIT_FILE"
    has_systemd_user && run systemctl --user daemon-reload 2>/dev/null || true
  fi
  stop_old_processes
}

# ---------- uninstall ----------
if [ "$UNINSTALL" = 1 ]; then
  echo; echo "🧹 Removing claude-perfect-ui"
  remove_old_services
  remove_service; ok "Service stopped and removed"
  if [ -x "$BIN" ] && [ -f "$HOME/.claude/settings.json" ]; then
    r="$("$BIN" unhook 2>/dev/null)" || r="error"
    case "$r" in removed) ok "Old hook removed from ~/.claude/settings.json (backup saved)" ;;
                 error) warn "Could not read ~/.claude/settings.json — check it for extract.py hooks by hand" ;; esac
  fi
  for f in "$HOME/.zshrc" "$HOME/.bashrc"; do
    strip_block "$f" && ok "Aliases removed from $f"
    strip_block "$f" "$OLD_MARK_BEGIN" "$OLD_MARK_END" && ok "Old claude-rtl aliases removed from $f"
  done
  [ "$DRY" = 1 ] || rm -rf "$BIN_DIR"
  for f in $WEB_FILES $OLD_FILES; do
    if [ -L "$RUNTIME/$f" ]; then [ "$DRY" = 1 ] || rm -f "$RUNTIME/$f"; fi
  done
  ok "Program removed"
  if [ "$PURGE" = 1 ]; then
    [ "$DRY" = 1 ] || rm -rf "$RUNTIME"; ok "Deleted $RUNTIME"
  else
    info "Session data kept in $RUNTIME (use --purge to delete)"
  fi
  for d in $OLD_CODE_DIRS; do [ -d "$d" ] && info "Old code folder $d is not used any more. Remove it with: rm -rf \"$d\""; done
  [ "$OS" = mac ] && [ -d "/Applications/$APP_NAME" ] && info "Claude Perfect UI app kept. Remove it with: rm -rf \"/Applications/$APP_NAME\""
  echo; echo "Done. 👋"; exit 0
fi

echo; echo "🌙 Installing claude-perfect-ui"
[ -d "$HOME/.claude" ] || die "~/.claude not found. Install Claude Code and run it once first: https://claude.com/claude-code"
ok "Claude Code folder found"

# ---------- 2. get the program ----------
SELF_DIR=""
if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then
  SELF_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
fi
IS_CLONE=0
[ -n "$SELF_DIR" ] && [ -f "$SELF_DIR/go.mod" ] && [ -f "$SELF_DIR/cmd/claude-perfect-ui/main.go" ] && IS_CLONE=1

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
NEW_BIN="$TMP/claude-perfect-ui"

build_from() {  # build_from <source dir>
  local go ver
  go="$(find_go)" || return 1
  ver="$(git -C "$1" describe --tags --always --dirty 2>/dev/null || echo dev)"
  info "Building with $("$go" version | cut -d' ' -f3) …"
  (cd "$1" && CGO_ENABLED=0 "$go" build -trimpath \
    -ldflags "-s -w -X github.com/$REPO/internal/app.Version=$ver" \
    -o "$NEW_BIN" ./cmd/claude-perfect-ui)
}

download_release() {
  local asset="claude-perfect-ui-$GOOS-$GOARCH" base want got
  if [ -n "${CLAUDE_PERFECT_UI_VERSION:-}" ]; then base="$REPO_URL/releases/download/$CLAUDE_PERFECT_UI_VERSION"
  else base="$REPO_URL/releases/latest/download"; fi
  download "$base/$asset" "$NEW_BIN" || return 1
  if download "$base/checksums.txt" "$TMP/checksums.txt"; then
    want="$(awk -v a="$asset" '$2==a || $2=="*"a {print $1}' "$TMP/checksums.txt")"
    got="$(sha256_of "$NEW_BIN")"
    if [ -n "$want" ] && [ -n "$got" ] && [ "$want" != "$got" ]; then
      die "Checksum mismatch for $asset (download damaged or changed). Nothing was installed."
    fi
    [ -n "$want" ] && [ -n "$got" ] && ok "Checksum verified"
  else
    warn "No checksums.txt in the release; skipped the checksum check"
  fi
  chmod +x "$NEW_BIN"
}

if [ "$IS_CLONE" = 1 ] && find_go >/dev/null; then
  build_from "$SELF_DIR" || die "Build failed (see above)."
  ok "Built from your clone: $SELF_DIR"
elif [ "$FROM_SOURCE" = 1 ]; then
  find_go >/dev/null || die "--from-source needs Go (https://go.dev/dl). Or run without it to download the program."
  download "$REPO_URL/archive/refs/heads/main.tar.gz" "$TMP/src.tgz" || die "Download failed. Check your network."
  mkdir -p "$TMP/src" && tar -xzf "$TMP/src.tgz" -C "$TMP/src" --strip-components 1
  build_from "$TMP/src" || die "Build failed (see above)."
  ok "Built from the latest source"
else
  [ "$IS_CLONE" = 1 ] && info "Go not found, so downloading the release instead of building your clone"
  have_curl || have_wget || die "Need curl or wget to download the program."
  if download_release; then
    ok "Downloaded claude-perfect-ui ($GOOS/$GOARCH)"
  elif find_go >/dev/null && download "$REPO_URL/archive/refs/heads/main.tar.gz" "$TMP/src.tgz"; then
    warn "No release download for $GOOS/$GOARCH; building from source with Go"
    mkdir -p "$TMP/src" && tar -xzf "$TMP/src.tgz" -C "$TMP/src" --strip-components 1
    build_from "$TMP/src" || die "Build failed (see above)."
  else
    die "Could not download the program from $REPO_URL/releases. Check your network, or install Go and run with --from-source."
  fi
fi
"$NEW_BIN" version >/dev/null 2>&1 || die "The program does not run on this system ($GOOS/$GOARCH)."
VERSION="$("$NEW_BIN" version)"

# ---------- 3. migrate older installs ----------
# Python version: two services (server + watcher) and a hook. claude-rtl: other names too.
remove_old_services

if [ -d "$OLD_RUNTIME" ] && [ ! -L "$OLD_RUNTIME" ]; then
  if [ "$DRY" = 1 ]; then info "[dry-run] would move session data $OLD_RUNTIME -> $RUNTIME"
  elif [ ! -e "$RUNTIME" ]; then
    mv "$OLD_RUNTIME" "$RUNTIME"; ok "Moved session data: $OLD_RUNTIME -> $RUNTIME"
  else
    for e in "$OLD_RUNTIME"/* "$OLD_RUNTIME"/.[!.]*; do
      [ -e "$e" ] || continue
      [ -L "$e" ] && continue
      t="$RUNTIME/$(basename "$e")"
      if [ -d "$e" ] && [ -d "$t" ] && [ ! -L "$t" ]; then    # both have sessions/ etc: merge files
        for c in "$e"/* "$e"/.[!.]*; do
          [ -e "$c" ] || continue
          [ -e "$t/$(basename "$c")" ] || mv "$c" "$t/"       # never overwrite new data
        done
        continue
      fi
      [ -e "$t" ] || mv "$e" "$RUNTIME/"
    done
    ok "Moved session data from $OLD_RUNTIME into $RUNTIME"
  fi
fi
for f in "$HOME/.zshrc" "$HOME/.bashrc"; do
  strip_block "$f" "$OLD_MARK_BEGIN" "$OLD_MARK_END" && ok "Removed the old claude-rtl aliases from $f"
done

# ---------- 4. install the program + runtime folder ----------
mkdir -p "$RUNTIME" "$BIN_DIR"
if [ "$DRY" = 1 ]; then info "[dry-run] install $BIN"
else
  cp "$NEW_BIN" "$BIN.new" && chmod 755 "$BIN.new" && mv -f "$BIN.new" "$BIN"
fi
ok "Installed $BIN ($VERSION)"
for f in $OLD_FILES; do  # leftovers of the Python version
  if [ -L "$RUNTIME/$f" ] || [ -e "$RUNTIME/$f" ]; then [ "$DRY" = 1 ] || rm -rf "${RUNTIME:?}/$f"; fi
done
# Web files are built into the program. From a clone, link them instead, so edits show
# up on reload without a rebuild. A real old copy is moved aside, never deleted.
for f in $WEB_FILES; do
  t="$RUNTIME/$f"
  if [ -e "$t" ] && [ ! -L "$t" ]; then [ "$DRY" = 1 ] || mv "$t" "$t.bak-$(date +%s)"; fi
  if [ "$IS_CLONE" = 1 ]; then [ "$DRY" = 1 ] || ln -sfn "$SELF_DIR/$f" "$t"
  else [ "$DRY" = 1 ] || rm -f "$t"; fi
done
[ "$IS_CLONE" = 1 ] && ok "Web files linked from your clone (edit + reload, no rebuild)"
if [ ! -e "$RUNTIME/config.json" ]; then
  [ -L "$RUNTIME/config.json" ] && rm -f "$RUNTIME/config.json"   # a broken link from an old install
  info "config.json will be created on first start"
else
  ok "Kept your config.json"
fi

# the program reads transcripts itself; the old extract.py hook only costs time now
if [ "$DRY" = 1 ]; then r=none; info "[dry-run] $BIN unhook"
else r="$("$BIN" unhook 2>&1)" || r="error: $r"; fi
case "$r" in
  removed) ok "Removed the old hook from ~/.claude/settings.json (backup saved)" ;;
  none) ;;
  *) warn "Could not check ~/.claude/settings.json for the old hook ($r)" ;;
esac

# ---------- 5. service ----------
SERVICE_MODE=""
if [ "$OS" = mac ]; then
  mkdir -p "$HOME/Library/LaunchAgents"
  cat >"$TMP/plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>$LABEL</string>
    <key>ProgramArguments</key>
    <array>
        <string>$(xml "$BIN")</string>
        <string>run</string>
    </array>
    <key>WorkingDirectory</key>
    <string>$(xml "$RUNTIME")</string>
    <key>EnvironmentVariables</key>
    <dict>
        <key>RTL_VIEWER_PORT</key>
        <string>$PORT</string>
    </dict>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
    <key>ProcessType</key>
    <string>Background</string>
    <key>StandardOutPath</key>
    <string>$(xml "$LOG")</string>
    <key>StandardErrorPath</key>
    <string>$(xml "$LOG")</string>
</dict>
</plist>
PLIST
  if [ "$DRY" = 1 ]; then info "[dry-run] write $PLIST"; else cp "$TMP/plist" "$PLIST"; fi
  mac_unload "$LABEL"
  mac_load "$PLIST"
  SERVICE_MODE=launchd
  ok "Service running (launchd: $LABEL)"
elif has_systemd_user || [ "$DRY" = 1 ]; then
  mkdir -p "$(dirname "$UNIT_FILE")"
  cat >"$TMP/unit" <<UNITEOF
[Unit]
Description=claude-perfect-ui (Claude Code sessions in your browser)

[Service]
ExecStart="$BIN" run
WorkingDirectory=$RUNTIME
Environment=RTL_VIEWER_PORT=$PORT
Restart=always
RestartSec=3
StandardOutput=append:$LOG
StandardError=append:$LOG

[Install]
WantedBy=default.target
UNITEOF
  if [ "$DRY" = 1 ]; then info "[dry-run] write $UNIT_FILE"; else cp "$TMP/unit" "$UNIT_FILE"; fi
  run systemctl --user daemon-reload
  run systemctl --user enable -q "$UNIT.service"
  run systemctl --user restart "$UNIT.service"
  SERVICE_MODE=systemd
  ok "Service running (systemd --user: $UNIT)"
else
  if [ "$DRY" = 1 ]; then info "[dry-run] nohup $BIN run &"
  else nohup "$BIN" run >>"$LOG" 2>&1 </dev/null & fi
  SERVICE_MODE=nohup
  ok "Started in the background"
  warn "No systemd user session (WSL?). It won't start after a reboot by itself."
  info "Run 'rtl-start' (added to your shell) after login, or add it to your startup."
fi

# ---------- 6. aliases ----------
if [ "$NO_ALIASES" = 1 ]; then
  info "Skipped shell aliases (--no-aliases)"
else
  RC="$(rc_file)"
  case "$SERVICE_MODE" in
    launchd) OPEN_CMD="open -a \"${APP_NAME%.app}\" 2>/dev/null || open $URL"; RESTART_CMD="launchctl kickstart -k gui/\$(id -u)/$LABEL" ;;
    systemd) OPEN_CMD="xdg-open $URL"; RESTART_CMD="systemctl --user restart $UNIT" ;;
    *)       OPEN_CMD="xdg-open $URL"; RESTART_CMD="pkill -f '$BIN run'; sleep 0.5; rtl-start" ;;
  esac
  existed=0; strip_block "$RC" && existed=1
  if [ "$DRY" = 1 ]; then info "[dry-run] add aliases to $RC"
  else
    {
      echo "$MARK_BEGIN"
      echo "# claude-perfect-ui — Claude Code sessions in your browser ($URL). Managed by install.sh."
      echo "alias rtl='$OPEN_CMD'"
      echo "alias rtl-log='tail -f \"$LOG\"'"
      if [ "$SERVICE_MODE" = nohup ]; then
        echo "rtl-start() { pgrep -f '$BIN run' >/dev/null || nohup '$BIN' run >>'$LOG' 2>&1 </dev/null & }"
      fi
      echo "rtl-restart() { $RESTART_CMD; echo 'claude-perfect-ui restarted'; }"
      echo "$MARK_END"
    } >>"$RC"
  fi
  if [ "$existed" = 1 ]; then ok "Aliases updated in $RC"; else ok "Aliases added to $RC (rtl, rtl-log, rtl-restart)"; fi
fi

# ---------- 7. macOS app ----------
APP_PATH=""
if [ "$OS" = mac ]; then
  for d in /Applications "$HOME/Applications"; do [ -d "$d/$APP_NAME" ] && APP_PATH="$d/$APP_NAME"; done
  if [ -n "$APP_PATH" ]; then
    ok "Claude Perfect UI app already installed"
  elif [ "$NO_APP" = 1 ]; then
    info "Skipped the Claude Perfect UI app (--no-app)"
  elif [ "$DRY" = 1 ]; then
    info "[dry-run] would install $APP_NAME from Claude-Perfect-UI-macOS.zip"
  elif {
      [ "$YES" = 1 ] || {
        echo
        info "Claude Perfect UI has a Mac app: its own window and Dock icon, no browser tab."
        info "Say no to use it in the browser only. You can add the app later by running this again."
      }
      ask "Install the Mac app?"
    }; then
    # the built app ships in the repo root; use the local copy when we have one
    if { [ "$IS_CLONE" = 1 ] && [ -f "$SELF_DIR/Claude-Perfect-UI-macOS.zip" ] && cp "$SELF_DIR/Claude-Perfect-UI-macOS.zip" "$TMP/app.zip"; } \
       || download "$REPO_URL/raw/main/Claude-Perfect-UI-macOS.zip" "$TMP/app.zip" 2>/dev/null; then
      unzip -q "$TMP/app.zip" -d "$TMP/x"
      found="$(find "$TMP/x" -maxdepth 3 -type d \( -name "$APP_NAME" -o -name "$OLD_APP_NAME" \) | head -n 1)"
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
  fi
fi
for d in $OLD_CODE_DIRS; do
  [ -d "$d" ] && [ "$d" != "$SELF_DIR" ] && info "Old code folder $d is not used any more. You can remove it: rm -rf \"$d\""
done

# ---------- 8. health check ----------
if [ "$DRY" = 1 ]; then
  info "[dry-run] skipped the health check"
  echo; echo "Dry run done."; exit 0
fi
up() {  # bash's /dev/tcp: no curl needed
  if have_curl; then curl -fsS -o /dev/null --max-time 1 "$URL/token" 2>/dev/null; return; fi
  (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null
}
alive=0
for _ in $(seq 1 40); do up && { alive=1; break; }; sleep 0.25; done
if [ "$alive" = 1 ]; then
  ok "Viewer is up at $URL"
  if [ "$OS" = mac ]; then
    # open the Mac app when we have it; the browser is only the fallback
    if [ -n "$APP_PATH" ]; then open "$APP_PATH" || open "$URL" || true
    else open -a "${APP_NAME%.app}" 2>/dev/null || open "$URL" || true; fi
  elif [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] && command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$URL" >/dev/null 2>&1 || true
  fi
  echo; echo "🎉 Done. Open a new terminal to use: rtl, rtl-log, rtl-restart"
else
  warn "The viewer did not answer at $URL. Last log lines:"
  [ -f "$LOG" ] && tail -n 15 "$LOG" | sed 's/^/  /'
  exit 1
fi
