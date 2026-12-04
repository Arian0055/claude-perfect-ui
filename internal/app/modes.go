package app

import (
	"encoding/base64"
	"encoding/json"
	"mime"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

// ---------- permission mode (Shift+Tab in Claude Code) ----------
// "manual" = the normal mode that asks before edits (transcripts and the CLI say "default").

var modes = map[string]bool{"manual": true, "acceptEdits": true, "plan": true, "auto": true, "bypassPermissions": true, "dontAsk": true}

var modeText = []struct {
	rx   *regexp.Regexp
	mode string
}{
	{regexp.MustCompile(`accept edits on`), "acceptEdits"},
	{regexp.MustCompile(`plan mode on`), "plan"},
	{regexp.MustCompile(`bypass permissions on`), "bypassPermissions"},
	{regexp.MustCompile(`auto mode on`), "auto"},
	{regexp.MustCompile(`don.?t ask( mode)? on`), "dontAsk"},
}

var permModeLineRx = regexp.MustCompile(`"permissionMode":\s*"([A-Za-z]+)"`)

func modeFile() string { return filepath.Join(Base, "modes.json") }

func savedModes() map[string]any {
	b, err := os.ReadFile(modeFile())
	if err != nil {
		return map[string]any{}
	}
	m, ok := decodeJSON(b)
	if !ok {
		return map[string]any{}
	}
	return m
}

func normMode(v any) string {
	m := str(v)
	if m == "default" {
		return "manual"
	}
	if modes[m] {
		return m
	}
	return ""
}

// cliMode: the --permission-mode value for a mode name ("manual" is "default" there).
func cliMode(m string) string {
	if m == "manual" {
		return "default"
	}
	return m
}

// screenMode: mode line Claude Code shows under the prompt box ("⏸ plan mode on (shift+tab to cycle)").
func screenMode(screen string) string {
	var keep []string
	for _, l := range strings.Split(strings.ReplaceAll(screen, "\r", ""), "\n") {
		if strings.TrimSpace(l) != "" {
			keep = append(keep, l)
		}
	}
	tail := strings.ToLower(strings.Join(keep[maxInt(0, len(keep)-8):], "\n"))
	for _, t := range modeText {
		if t.rx.MatchString(tail) {
			return t.mode
		}
	}
	return "manual"
}

// readScreen: text of the iTerm2 session on tty, ok=false when it can't be read.
func readScreen(tty string) (string, bool) {
	out, _, _ := osascript(screenScript, 15*time.Second, tty)
	if strings.HasPrefix(out, "SCREEN:") {
		return out[7:], true
	}
	return "", false
}

func transcriptMode(sid string) string {
	for _, p := range transcriptsFor(sid) {
		tail, err := readTail(p, 262144)
		if err != nil {
			continue
		}
		if all := permModeLineRx.FindAllSubmatch(tail, -1); len(all) > 0 {
			return normMode(string(all[len(all)-1][1]))
		}
	}
	return ""
}

// bgMode: mode for the next background run (picked here, else the global setting).
func bgMode(sid string) string {
	if m := normMode(savedModes()[sid]); m != "" {
		return m
	}
	return cfgString("bg_permission_mode", "")
}

// sessionMode: {mode, terminal}. Terminal: read from its screen. Background: what you picked
// here, else the global bg setting, else the last mode the transcript recorded.
func sessionMode(sid string) map[string]any {
	if !sid36Rx.MatchString(sid) {
		return map[string]any{"error": "bad session"}
	}
	if IsMac {
		if tty := sessionTty(sid); tty != "" {
			if scr, ok := readScreen(tty); ok {
				return map[string]any{"mode": screenMode(scr), "terminal": true}
			}
		}
	}
	m := normMode(savedModes()[sid])
	if m == "" {
		m = normMode(cfgString("bg_permission_mode", ""))
	}
	if m == "" {
		m = transcriptMode(sid)
	}
	if m == "" {
		m = "manual"
	}
	return map[string]any{"mode": m, "terminal": false}
}

// setMode: terminal: press Shift+Tab until its screen shows the mode (max 7 presses).
// Background: remember it; the next `claude -p` gets --permission-mode.
func setMode(sid, mode string) (int, map[string]any) {
	mode = normMode(mode)
	if !sid36Rx.MatchString(sid) || mode == "" {
		return 400, map[string]any{"error": "bad mode"}
	}
	tty := ""
	if IsMac {
		tty = sessionTty(sid)
	}
	if tty != "" {
		for i := 0; i < 7; i++ {
			scr, ok := readScreen(tty)
			if !ok {
				break
			}
			if screenMode(scr) == mode {
				return 200, map[string]any{"ok": true, "mode": mode, "terminal": true}
			}
			if parsePermission(scr) != nil {
				return 409, map[string]any{"error": "dialog_open"} // a question is on screen: keys would answer it
			}
			if out, _ := sendKeys(tty, []int{27, 91, 90}); out != "ok" { // Shift+Tab = ESC [ Z
				break
			}
			time.Sleep(350 * time.Millisecond)
		}
		scr, _ := readScreen(tty)
		return 200, map[string]any{"ok": false, "mode": screenMode(scr), "terminal": true, "error": "not_in_cycle"}
	}
	bgMu.Lock()
	defer bgMu.Unlock()
	// keep insertion order (newest last) so the cap drops the oldest
	b, _ := os.ReadFile(modeFile())
	keys, vals := []string{}, map[string]any{}
	if len(b) > 0 {
		d := json.NewDecoder(strings.NewReader(string(b)))
		if v, err := decodeOrdered(d); err == nil {
			if o, ok := v.(*okv); ok {
				keys, vals = o.keys, o.vals
			}
		}
	}
	if _, ok := vals[sid]; !ok {
		keys = append(keys, sid)
	}
	vals[sid] = mode
	if len(keys) > 500 {
		for _, k := range keys[:len(keys)-500] {
			delete(vals, k)
		}
		keys = keys[len(keys)-500:]
	}
	out, _ := marshalNoEscape(&okv{keys, vals})
	if err := writeAtomic(modeFile(), string(out)); err != nil {
		return 500, map[string]any{"error": "save: " + err.Error()}
	}
	return 200, map[string]any{"ok": true, "mode": mode, "terminal": false}
}

// bgTakeback: ↑ in the box takes the newest queued prompt back out, with its pictures (data URLs).
func bgTakeback(sid string) map[string]any {
	bgMu.Lock()
	q := bgQueue[sid]
	if len(q) == 0 {
		bgMu.Unlock()
		return nil
	}
	item := q[len(q)-1]
	bgQueue[sid] = q[:len(q)-1]
	bgMu.Unlock()
	imgs := []map[string]any{}
	for _, p := range item.paths {
		b, err := os.ReadFile(p)
		if err != nil {
			continue
		}
		ct := strings.Split(mime.TypeByExtension(filepath.Ext(p)), ";")[0]
		if ct == "" {
			ct = "image/png"
		}
		imgs = append(imgs, map[string]any{"name": filepath.Base(p), "data": "data:" + ct + ";base64," + base64.StdEncoding.EncodeToString(b)})
	}
	return map[string]any{"text": item.text, "images": imgs}
}
