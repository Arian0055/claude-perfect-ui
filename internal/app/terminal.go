package app

import (
	"bytes"
	"context"
	"crypto/sha1"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// ---------- talking to Claude Code: iTerm2 (macOS) or a hidden `claude -p` run ----------

// itermScript types text into the iTerm2 session that owns a tty. Text arrives as argv,
// never pasted into the script source. Bracketed paste keeps newlines from submitting
// early; a final Enter sends it. Items 3.. are image paths: each pasted alone becomes
// [Image #n] in Claude Code.
const itermScript = `
on run argv
  set theTty to item 1 of argv
  set theText to item 2 of argv
  set esc to ASCII character 27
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
`

// launchScript opens a new iTerm2 tab (or focuses the tab that already runs the session).
const launchScript = `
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
`

// typeScript types one line + Enter into the iTerm2 session on a tty (the shell, after claude quit).
const typeScript = `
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
`

// osascript runs an AppleScript (from stdin) with argv. Returns trimmed stdout, stderr.
func osascript(script string, timeout time.Duration, args ...string) (string, string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	c := exec.CommandContext(ctx, "osascript", append([]string{"-"}, args...)...)
	c.Stdin = strings.NewReader(script)
	var out, er bytes.Buffer
	c.Stdout, c.Stderr = &out, &er
	err := c.Run()
	return strings.TrimSpace(out.String()), strings.TrimSpace(er.String()), err
}

func itermInstalled() bool {
	if !IsMac {
		return false
	}
	return isDir("/Applications/iTerm.app") || isDir(filepath.Join(Home, "Applications", "iTerm.app"))
}

// sessionTty: tty of the live, foreground Claude Code process for a session id ("" if none).
func sessionTty(sid string) string {
	if IsWin || sid == "" {
		return ""
	}
	best := ""
	for _, p := range claudeProcs() {
		if p.sid != sid || p.kind != "interactive" {
			continue
		}
		f := strings.Fields(strings.Join(psLines("-o", "tty=,stat=", "-p", strconv.Itoa(p.pid)), " "))
		if len(f) < 2 || f[0] == "?" || f[0] == "??" {
			continue
		}
		tty := "/dev/" + f[0]
		if strings.Contains(f[1], "+") || best == "" {
			best = tty
		}
	}
	return best
}

// cleanPrompt drops control chars (ESC would let text escape bracketed paste); keeps \n and \t.
func cleanPrompt(text string) string {
	text = strings.ReplaceAll(strings.ReplaceAll(text, "\r\n", "\n"), "\r", "\n")
	var b strings.Builder
	for _, c := range text {
		if c == '\n' || c == '\t' || (c >= 32 && c != 127) {
			b.WriteRune(c)
		}
	}
	return strings.TrimSpace(b.String())
}

var (
	imgTypes  = map[string]string{"image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp"}
	dataURLRx = regexp.MustCompile(`(?s)^data:(image/[a-z+]+);base64,(.+)$`)
)

// saveImages: pasted/dropped images arrive as data URLs; save them and return file paths.
func saveImages(images []any) ([]string, error) {
	if len(images) > 8 {
		return nil, errors.New("too many images (max 8)")
	}
	out := []string{}
	if len(images) == 0 {
		return out, nil
	}
	if err := os.MkdirAll(UploadsDir, 0o755); err != nil {
		return nil, err
	}
	for _, im := range images {
		m := dataURLRx.FindStringSubmatch(str(mp(im)["data"]))
		if m == nil || imgTypes[m[1]] == "" {
			return nil, errors.New("unsupported image type")
		}
		raw, err := decodeB64(m[2])
		if err != nil {
			raw, err = base64.StdEncoding.DecodeString(strings.Map(func(r rune) rune {
				if strings.ContainsRune("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=", r) {
					return r
				}
				return -1
			}, m[2]))
			if err != nil {
				return nil, errors.New("bad image data")
			}
		}
		if len(raw) > 10_000_000 {
			return nil, errors.New("image too large (max 10 MB)")
		}
		h := sha1.Sum(raw)
		p := filepath.Join(UploadsDir, hex.EncodeToString(h[:])[:16]+"."+imgTypes[m[1]])
		if !isFile(p) {
			if err := os.WriteFile(p, raw, 0o644); err != nil {
				return nil, err
			}
		}
		out = append(out, p)
	}
	return out, nil
}

// shQuote quotes for a POSIX shell (like Python's shlex.quote).
var shSafeRx = regexp.MustCompile(`^[\w@%+=:,./-]+$`)

func shQuote(s string) string {
	if s == "" {
		return "''"
	}
	if shSafeRx.MatchString(s) {
		return s
	}
	return "'" + strings.ReplaceAll(s, "'", `'"'"'`) + "'"
}

// ---------- the claude CLI ----------

var (
	claudeMu  sync.Mutex
	claudeExe string
)

// claudeBin: path of a working claude CLI. The service runs with a bare PATH, so look in the
// usual install places and keep the first one that really runs (`--version`).
func claudeBin() string {
	claudeMu.Lock()
	defer claudeMu.Unlock()
	if claudeExe != "" && isFile(claudeExe) {
		return claudeExe
	}
	dirs := filepath.SplitList(os.Getenv("PATH"))
	dirs = append(dirs, filepath.Join(Home, ".local", "bin"), filepath.Join(Home, ".claude", "local"))
	nvm, _ := filepath.Glob(filepath.Join(Home, ".nvm", "versions", "node", "*", "bin"))
	sort.Sort(sort.Reverse(sort.StringSlice(nvm)))
	dirs = append(dirs, nvm...)
	dirs = append(dirs, "/opt/homebrew/bin", "/usr/local/bin", filepath.Join(Home, ".npm-global", "bin"),
		filepath.Join(Home, "Library", "pnpm"), filepath.Join(Home, "AppData", "Roaming", "npm"))
	names := []string{"claude"}
	if IsWin {
		names = []string{"claude.exe", "claude.cmd", "claude"}
	}
	cands := []string{os.Getenv("CLAUDE_BIN")}
	for _, d := range dirs {
		for _, n := range names {
			if d != "" {
				cands = append(cands, filepath.Join(d, n))
			}
		}
	}
	seen := map[string]bool{}
	for _, c := range cands {
		if c == "" || seen[c] || !isFile(c) {
			continue
		}
		seen[c] = true
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		cmd := exec.CommandContext(ctx, c, "--version")
		cmd.Env = append(os.Environ(), "PATH="+filepath.Dir(c)+string(os.PathListSeparator)+os.Getenv("PATH"))
		out, err := cmd.Output()
		cancel()
		if err == nil && strings.Contains(strings.ToLower(string(out)), "claude") {
			claudeExe = c
			return c
		}
	}
	return ""
}

var proxyKeys = map[string]bool{"HTTPS_PROXY": true, "HTTP_PROXY": true, "ALL_PROXY": true, "NO_PROXY": true,
	"https_proxy": true, "http_proxy": true, "all_proxy": true, "no_proxy": true, "NODE_EXTRA_CA_CERTS": true}

// shellProxyEnv: proxy settings from the user's login shell. The service starts without them,
// so a background `claude` would skip the VPN/proxy and get blocked. Read fresh each time.
func shellProxyEnv() map[string]string {
	env := map[string]string{}
	if IsWin {
		for _, kv := range os.Environ() {
			if k, v, ok := strings.Cut(kv, "="); ok && proxyKeys[k] {
				env[k] = v
			}
		}
		return env
	}
	sh := os.Getenv("SHELL")
	if sh == "" {
		sh = "/bin/bash"
		if IsMac {
			sh = "/bin/zsh"
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	c := exec.CommandContext(ctx, sh, "-ilc", "env -0")
	c.Stdin = nil
	out, _ := c.Output()
	for _, item := range bytes.Split(out, []byte{0}) {
		k, v, _ := strings.Cut(strings.ToValidUTF8(string(item), "�"), "=")
		if t := strings.TrimSpace(k); t != "" { // drop any banner text before the first var
			ls := strings.Split(t, "\n")
			k = ls[len(ls)-1]
		}
		if proxyKeys[k] {
			env[k] = v
		}
	}
	return env
}

// ---------- background runs: `claude -p --resume <sid>` with no terminal ----------

type bgRun struct {
	cmd  *exec.Cmd
	done chan struct{}
}

func (r *bgRun) running() bool {
	select {
	case <-r.done:
		return false
	default:
		return true
	}
}

type queued struct {
	text  string
	paths []string
}

var (
	bgMu    sync.Mutex
	bgProcs = map[string]*bgRun{}   // sid -> background claude run
	bgQueue = map[string][]queued{} // sid -> prompts waiting for the running turn to end
	bgNew   = map[string]string{}   // sid -> project folder, for a new session whose transcript is not written yet
)

// runBackground sends a prompt to a session that has no open terminal. Still answering?
// The prompt waits in the queue and is sent when the turn ends (like typing ahead).
func runBackground(sid, text string, paths []string) (bool, string) {
	bgMu.Lock()
	defer bgMu.Unlock()
	old := bgProcs[sid]
	tracked := old != nil && old.running()
	var stray []int
	if !tracked && len(bgQueue[sid]) == 0 {
		// a run we don't track (the server restarted while it was going): never start a
		// second copy next to it, wait for it like for our own run
		stray = strayRuns(sid)
	}
	if tracked || len(bgQueue[sid]) > 0 || len(stray) > 0 {
		if len(bgQueue[sid]) >= 20 {
			return false, "queue_full"
		}
		bgQueue[sid] = append(bgQueue[sid], queued{text, paths})
		if len(stray) > 0 {
			go waitStray(sid, stray)
		}
		return true, "queued"
	}
	return startBg(sid, text, paths)
}

// waitStray waits until untracked runs end, then sends the queue as one turn.
func waitStray(sid string, pids []int) {
	for {
		alive := false
		for _, p := range pids {
			alive = alive || pidAlive(p)
		}
		if !alive {
			break
		}
		time.Sleep(time.Second)
	}
	bgMu.Lock()
	defer bgMu.Unlock()
	if r := bgProcs[sid]; r != nil && r.running() {
		return // our own run took over; bgAfter sends the queue
	}
	flushQueue(sid)
}

// flushQueue sends everything that waited as ONE turn. Call with bgMu held.
func flushQueue(sid string) {
	q := bgQueue[sid]
	delete(bgQueue, sid)
	if len(q) == 0 {
		return
	}
	var texts, paths []string
	for _, it := range q {
		if it.text != "" {
			texts = append(texts, it.text)
		}
		paths = append(paths, it.paths...)
	}
	startBg(sid, strings.Join(texts, "\n\n"), paths)
}

// bgQueueList: prompts still waiting for a background session (short previews).
func bgQueueList(sid string) []map[string]any {
	bgMu.Lock()
	defer bgMu.Unlock()
	out := []map[string]any{}
	for _, q := range bgQueue[sid] {
		out = append(out, map[string]any{"text": runeCut(q.text, 200), "images": len(q.paths)})
	}
	return out
}

func bgUnqueue(sid string, idx int) bool {
	bgMu.Lock()
	defer bgMu.Unlock()
	q := bgQueue[sid]
	if idx < 0 || idx >= len(q) {
		return false
	}
	bgQueue[sid] = append(q[:idx:idx], q[idx+1:]...)
	return true
}

// stopRun: Ctrl-C the run; still alive after 4 s → stop it for real.
func stopRun(r *bgRun) {
	_ = interrupt(r.cmd.Process.Pid)
	go func() {
		select {
		case <-r.done:
		case <-time.After(4 * time.Second):
			_ = r.cmd.Process.Kill()
		}
	}()
}

func sessionBusy(sid string) bool {
	row := indexRow(sid)
	return len(row) > 11 && row[10] == "1"
}

// stopTurn stops the answer Claude is writing now, like Esc in the terminal.
func stopTurn(sid string) bool {
	bgMu.Lock()
	r := bgProcs[sid]
	bgMu.Unlock()
	if r != nil && r.running() {
		stopRun(r)
		return true
	}
	if !sessionBusy(sid) {
		return false // nothing to stop: never send a stray Esc
	}
	if tty := sessionTty(sid); tty != "" && IsMac {
		out, _ := sendKeys(tty, []int{27})
		return out == "ok"
	}
	// a background run we don't track (started before a restart, or by the old server)
	stopped := false
	for _, pid := range strayRuns(sid) {
		if sigint(pid) == nil {
			stopped = true
		}
	}
	return stopped
}

// strayRuns: pids of `claude -p … --resume <sid>` processes (Unix; uses ps).
func strayRuns(sid string) []int {
	var pids []int
	for _, l := range psLines("-axo", "pid=,args=") {
		f := strings.Fields(l)
		if len(f) < 3 {
			continue
		}
		hasP, hasSid := false, false
		for i, a := range f[1:] {
			hasP = hasP || a == "-p" || a == "--print"
			if a == "--resume" && i+2 < len(f) && f[i+2] == sid {
				hasSid = true
			}
		}
		if !hasP || !hasSid || !strings.Contains(strings.ToLower(f[1]+" "+f[2]), "claude") {
			continue
		}
		if pid, err := strconv.Atoi(f[0]); err == nil && pid != os.Getpid() {
			pids = append(pids, pid)
		}
	}
	return pids
}

// bgSendNow moves a queued prompt to the front and stops the running turn; the
// after-turn hook then sends it at once.
func bgSendNow(sid string, idx int) bool {
	bgMu.Lock()
	q := bgQueue[sid]
	if idx < 0 || idx >= len(q) {
		bgMu.Unlock()
		return false
	}
	item := q[idx]
	q = append(q[:idx:idx], q[idx+1:]...)
	bgQueue[sid] = append([]queued{item}, q...)
	r := bgProcs[sid]
	if r == nil || !r.running() { // nothing running: send it now
		bgQueue[sid] = bgQueue[sid][1:]
		ok, _ := startBg(sid, item.text, item.paths)
		bgMu.Unlock()
		return ok
	}
	bgMu.Unlock()
	stopRun(r)
	return true
}

// bgAfter waits for one background turn, then sends all queued prompts together as ONE
// turn (like Claude Code does): each extra turn would read the whole conversation again.
func bgAfter(sid string, r *bgRun) {
	<-r.done
	bgMu.Lock()
	defer bgMu.Unlock()
	if bgProcs[sid] != r {
		return
	}
	flushQueue(sid)
}

var permModeRx = regexp.MustCompile(`^[A-Za-z]+$`)

// startBg starts one background turn. Call with bgMu held.
func startBg(sid, text string, paths []string) (bool, string) {
	cwd, fresh := sessionCwd(sid), false
	if cwd == "" {
		if cwd, fresh = bgNew[sid], true; cwd == "" {
			return false, "no_terminal"
		}
	}
	exe := claudeBin()
	if exe == "" {
		return false, "no_claude"
	}
	// no terminal to paste into: name each picture the way Claude Code does
	prompt := text
	if len(paths) > 0 {
		ls := make([]string, len(paths))
		for i, p := range paths {
			ls[i] = "[Image: source: " + p + "]"
		}
		prompt += "\n\n" + strings.Join(ls, "\n")
	}
	args := []string{"-p"}
	if mode := cliMode(bgMode(sid)); permModeRx.MatchString(mode) {
		args = append(args, "--permission-mode", mode)
	}
	if fresh {
		args = append(args, "--session-id", sid, prompt) // first turn of a new session
	} else {
		args = append(args, "--resume", sid, prompt)
	}
	logdir := filepath.Join(Base, "bg")
	if err := os.MkdirAll(logdir, 0o755); err != nil {
		return false, "start: " + err.Error()
	}
	log, err := os.OpenFile(filepath.Join(logdir, sid+".log"), os.O_WRONLY|os.O_CREATE|os.O_APPEND, 0o644)
	if err != nil {
		return false, "start: " + err.Error()
	}
	env := []string{}
	for _, kv := range os.Environ() {
		k, _, _ := strings.Cut(kv, "=")
		if !proxyKeys[k] && k != "PATH" {
			env = append(env, kv)
		}
	}
	for k, v := range shellProxyEnv() {
		env = append(env, k+"="+v)
	}
	env = append(env, "PATH="+filepath.Dir(exe)+string(os.PathListSeparator)+os.Getenv("PATH"))
	c := exec.Command(exe, args...)
	c.Dir, c.Env, c.Stdout, c.Stderr = cwd, env, log, log
	detach(c)
	if err := c.Start(); err != nil {
		log.Close()
		return false, "start: " + runeCut(err.Error(), 120)
	}
	r := &bgRun{c, make(chan struct{})}
	go func() { _ = c.Wait(); log.Close(); close(r.done) }()
	bgProcs[sid] = r
	go bgAfter(sid, r)
	return true, ""
}

// ---------- sending a prompt ----------

// newSession starts a brand-new session in a project folder with its first prompt,
// in the background (`claude -p --session-id`): no terminal window at all.
func newSession(cwd, text string, images []any) (int, map[string]any) {
	text = cleanPrompt(text)
	if !knownCwds()[cwd] || !isDir(cwd) {
		return 400, map[string]any{"error": "unknown project"}
	}
	paths, err := saveImages(images)
	if err != nil {
		return 400, map[string]any{"error": err.Error()}
	}
	if text == "" && len(paths) == 0 {
		return 400, map[string]any{"error": "missing text"}
	}
	sid := newUUID()
	bgMu.Lock()
	bgNew[sid] = cwd
	ok, info := startBg(sid, text, paths)
	if !ok {
		delete(bgNew, sid)
	}
	bgMu.Unlock()
	if !ok {
		return 409, map[string]any{"error": info}
	}
	return 200, map[string]any{"ok": true, "background": true, "sid": sid}
}

// sendPrompt types into the session's terminal tab, or runs it in the background.
// Returns (http code, result) with the same shape the page expects.
func sendPrompt(sid, text string, images []any) (int, map[string]any) {
	text = cleanPrompt(text)
	paths, err := saveImages(images)
	if err != nil {
		return 400, map[string]any{"error": err.Error()}
	}
	if !sid36Rx.MatchString(sid) || (text == "" && len(paths) == 0) {
		return 400, map[string]any{"error": "missing session or text"}
	}
	tty := sessionTty(sid)
	if tty == "" || !IsMac {
		// no open terminal (tab closed, no iTerm, Linux, Windows): run it in the background
		ok, info := runBackground(sid, text, paths)
		if !ok {
			return 409, map[string]any{"error": info}
		}
		if info == "queued" {
			return 200, map[string]any{"ok": true, "background": true, "queued": len(bgQueueList(sid))}
		}
		return 200, map[string]any{"ok": true, "background": true}
	}
	if !itermInstalled() {
		return 409, map[string]any{"error": "open_elsewhere"}
	}
	out, er, err := osascript(itermScript, 20*time.Second, append([]string{tty, text}, paths...)...)
	switch {
	case out == "ok":
		return 200, map[string]any{"ok": true}
	case out == "notfound":
		return 409, map[string]any{"error": "open_elsewhere"}
	}
	msg := er
	if msg == "" {
		msg = out
	}
	if msg == "" && err != nil {
		msg = "osascript: " + err.Error()
	}
	if msg == "" {
		msg = "failed"
	}
	return 500, map[string]any{"error": runeCut(msg, 200)}
}

// ---------- open / resume / reload in a terminal ----------

// launch: new session in cwd (sid empty), or resume / focus session sid.
// bg: don't bring iTerm to the front. fork: start a copy (--fork-session) in a new tab.
func launch(cwd, sid string, bg, fork bool) (bool, string) {
	if !knownCwds()[cwd] || !isDir(cwd) {
		return false, "unknown project"
	}
	if sid != "" && !sid36Rx.MatchString(sid) {
		return false, "bad session"
	}
	if bg && sid != "" && !fork {
		// closed sessions stay in the background (prompts run with `claude -p`). Mark the transcript
		// as just used so the viewer lists it again, even when it is days old. No terminal opens.
		if tp := transcriptFor(sid); tp != "" {
			t := time.Now()
			_ = os.Chtimes(tp, t, t)
		}
		return true, "background"
	}
	tty := ""
	if sid != "" && !fork {
		tty = sessionTty(sid)
	}
	var args []string
	if tty != "" {
		if bg {
			return true, "open" // already running in a terminal: nothing to do
		}
		args = []string{"focus", tty}
	} else {
		cmd := "claude"
		if sid != "" {
			cmd += " --resume " + sid
			if fork {
				cmd += " --fork-session"
			}
		}
		if !IsMac || !itermInstalled() {
			return openTerminalWith(cwd, cmd)
		}
		mode := "new"
		if bg {
			mode = "newbg"
		}
		args = []string{mode, "cd " + shQuote(cwd) + " && " + cmd}
	}
	out, er, err := osascript(launchScript, 15*time.Second, args...)
	if err != nil || out != "ok" {
		msg := er
		if msg == "" {
			msg = out
		}
		if msg == "" {
			msg = "failed"
		}
		return false, runeCut(msg, 200)
	}
	switch {
	case tty != "":
		return true, "focused"
	case fork:
		return true, "cloned"
	case sid != "":
		return true, "resumed"
	}
	return true, "started"
}

// reloadSession restarts Claude Code for a session in its own terminal tab, so settings,
// hooks, skills, MCP servers and CLAUDE.md load fresh with the full history.
func reloadSession(sid string) (int, map[string]any) {
	if !uuidStrictRx.MatchString(sid) {
		return 400, map[string]any{"error": "bad session"}
	}
	cwd := sessionCwd(sid)
	if cwd == "" {
		return 404, map[string]any{"error": "not found"}
	}
	pid, tty := liveSessions()[sid], sessionTty(sid)
	if pid == 0 || tty == "" || !IsMac {
		return 200, map[string]any{"ok": true, "how": "background"} // every background prompt starts fresh
	}
	if sessionBusy(sid) {
		return 409, map[string]any{"error": "busy"}
	}
	_ = terminate(pid)
	gone := false
	for i := 0; i < 60; i++ { // up to 6 s for a clean exit
		time.Sleep(100 * time.Millisecond)
		if !pidAlive(pid) {
			gone = true
			break
		}
	}
	if !gone {
		_ = kill(pid)
		time.Sleep(500 * time.Millisecond)
	}
	time.Sleep(400 * time.Millisecond) // let the shell print its prompt
	cmd := "cd " + shQuote(cwd) + " && claude --resume " + sid
	if out, _, _ := osascript(typeScript, 15*time.Second, tty, cmd); out == "ok" {
		return 200, map[string]any{"ok": true, "how": "reloaded"}
	}
	// the tab closed with claude: open a new one instead
	if out, _, _ := osascript(launchScript, 15*time.Second, "newbg", cmd); out == "ok" {
		return 200, map[string]any{"ok": true, "how": "reopened"}
	}
	return 500, map[string]any{"error": "could not restart"}
}
