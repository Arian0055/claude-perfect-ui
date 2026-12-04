package app

import (
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

// ---------- "Open folder" menu: Finder, terminal, editors, reveal transcript ----------

var openAppsMac = map[string]string{"vscode": "/Applications/Visual Studio Code.app", "cursor": "/Applications/Cursor.app",
	"zed": "/Applications/Zed.app", "iterm": "/Applications/iTerm.app"}

// openTermScript: path (and an optional command) arrive as argv and are quoted by AppleScript
// itself, never formatted into the source.
const openTermScript = `
on run argv
  set theApp to item 1 of argv
  set cmd to "cd " & quoted form of (item 2 of argv) & " && clear"
  if (count of argv) > 2 then set cmd to "cd " & quoted form of (item 2 of argv) & " && " & (item 3 of argv)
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
`

// Linux terminals, tried in order; each starts in the folder we pass as its working directory.
var linuxTerms = []string{"x-terminal-emulator", "gnome-terminal", "konsole", "xfce4-terminal", "kitty", "alacritty", "wezterm", "tilix", "xterm"}
var editorCmds = map[string][]string{"vscode": {"code"}, "cursor": {"cursor"}, "zed": {"zed", "zeditor"}}

func which(names ...string) string {
	for _, n := range names {
		if p, err := exec.LookPath(n); err == nil {
			return p
		}
	}
	return ""
}

// editorPath: path/command to launch an editor, or "" when it is not installed.
func editorPath(app string) string {
	if IsMac && isDir(openAppsMac[app]) {
		return openAppsMac[app]
	}
	return which(editorCmds[app]...)
}

func linuxTerm() string { return which(linuxTerms...) }

// openApps: what the "Open folder" menu can offer on this OS (labels are picked by the page).
func openApps() map[string]any {
	osName, files, term := "linux", "files", ""
	switch {
	case IsMac:
		osName, files, term = "mac", "finder", "terminal"
		if isDir(openAppsMac["iterm"]) {
			term = "iterm"
		}
	case IsWin:
		osName, files, term = "win", "explorer", "cmd"
		if which("wt") != "" {
			term = "wt"
		}
	default:
		if t := linuxTerm(); t != "" {
			term = filepath.Base(t)
		}
	}
	return map[string]any{"os": osName, "files": files, "term": term, "finder": true, "terminal": term != "",
		"iterm": term == "iterm", "vscode": editorPath("vscode") != "", "cursor": editorPath("cursor") != "", "zed": editorPath("zed") != ""}
}

// spawn starts a GUI app and does not wait for it.
func spawn(dir string, args ...string) error {
	c := exec.Command(args[0], args[1:]...)
	c.Dir = dir
	detach(c)
	if err := c.Start(); err != nil {
		return err
	}
	go c.Wait() //nolint:errcheck // reap it
	return nil
}

// openTerminalWith opens a terminal window in cwd that runs cmd (a `claude …` line).
// Used to start / resume a session when iTerm2 is not there (Terminal.app, Linux, Windows).
func openTerminalWith(cwd, cmd string) (bool, string) {
	var err error
	switch {
	case IsMac:
		which := "terminal"
		if isDir(openAppsMac["iterm"]) {
			which = "iterm"
		}
		var out, er string
		out, er, err = osascript(openTermScript, 15*time.Second, which, cwd, cmd)
		if err == nil && out != "ok" {
			return false, runeCut(er+out, 200)
		}
	case IsWin:
		if wt := which("wt"); wt != "" {
			err = spawn(cwd, wt, "-d", cwd, "cmd.exe", "/k", cmd)
		} else {
			err = spawn(cwd, "cmd.exe", "/c", "start", "", "cmd.exe", "/k", cmd)
		}
	default:
		t := linuxTerm()
		if t == "" {
			return false, "no terminal app"
		}
		sh := cmd + `; exec "${SHELL:-sh}"`
		switch filepath.Base(t) {
		case "gnome-terminal":
			err = spawn(cwd, t, "--", "sh", "-c", sh)
		case "kitty":
			err = spawn(cwd, t, "sh", "-c", sh)
		case "wezterm":
			err = spawn(cwd, t, "start", "--cwd", cwd, "--", "sh", "-c", sh)
		case "xfce4-terminal":
			err = spawn(cwd, t, "-x", "sh", "-c", sh)
		case "tilix":
			err = spawn(cwd, t, "-e", "sh -c "+shQuote(sh))
		default:
			err = spawn(cwd, t, "-e", "sh", "-c", sh)
		}
	}
	if err != nil {
		return false, "open: " + runeCut(err.Error(), 120)
	}
	return true, "started"
}

// openIn opens a known project folder in an app. Returns (http code, json).
func openIn(cwd, app, sid string) (int, map[string]any) {
	switch app {
	case "finder", "terminal", "vscode", "cursor", "zed", "reveal-session":
	default:
		return 400, map[string]any{"error": "bad app"}
	}
	if cwd == "" || strings.ContainsRune(cwd, 0) || !filepath.IsAbs(cwd) {
		return 400, map[string]any{"error": "bad path"}
	}
	if !knownCwds()[cwd] {
		return 403, map[string]any{"error": "unknown project"}
	}
	if !isDir(cwd) {
		return 404, map[string]any{"error": "folder missing"}
	}
	ed, target := "", ""
	switch app {
	case "vscode", "cursor", "zed":
		if ed = editorPath(app); ed == "" {
			return 404, map[string]any{"error": "app not installed"}
		}
	case "reveal-session":
		if !uuidStrictRx.MatchString(sid) {
			return 400, map[string]any{"error": "bad session"}
		}
		for _, p := range transcriptsFor(sid) {
			if rp, err := filepath.EvalSymlinks(p); err == nil && isFile(rp) && realUnder(rp, ProjectsDir) {
				target = rp
				break
			}
		}
		if target == "" {
			return 404, map[string]any{"error": "session file missing"}
		}
	}
	fail := func(err error) (int, map[string]any) {
		return 500, map[string]any{"error": "open: " + runeCut(err.Error(), 120)}
	}
	switch {
	case IsMac:
		var args []string
		switch {
		case app == "finder":
			args = []string{"open", cwd}
		case app == "reveal-session":
			args = []string{"open", "-R", target}
		case app != "terminal" && strings.HasSuffix(ed, ".app"):
			args = []string{"open", "-a", ed, cwd}
		case app != "terminal":
			args = []string{ed, cwd}
		}
		if args != nil {
			out, err := exec.Command(args[0], args[1:]...).CombinedOutput()
			if err != nil {
				msg := strings.TrimSpace(string(out))
				if msg == "" {
					msg = "failed"
				}
				return 500, map[string]any{"error": runeCut(msg, 200)}
			}
		} else {
			which := "terminal"
			if isDir(openAppsMac["iterm"]) {
				which = "iterm"
			}
			if _, er, err := osascript(openTermScript, 15*time.Second, which, cwd); err != nil {
				if er == "" {
					er = "failed"
				}
				return 500, map[string]any{"error": runeCut(er, 200)}
			}
		}
	case IsWin:
		var err error
		switch app {
		case "finder":
			err = spawn("", "explorer", cwd)
		case "reveal-session":
			err = spawn("", "explorer", "/select,", target)
		case "terminal":
			if wt := which("wt"); wt != "" {
				err = spawn(cwd, wt, "-d", cwd)
			} else {
				err = spawn(cwd, "cmd.exe", "/c", "start", "", "cmd.exe")
			}
		default:
			err = spawn("", ed, cwd)
		}
		if err != nil {
			return fail(err)
		}
	default:
		var err error
		switch app {
		case "finder", "reveal-session":
			opener := which("xdg-open", "gio")
			if opener == "" {
				return 404, map[string]any{"error": "app not installed"}
			}
			folder := cwd
			if app == "reveal-session" {
				folder = filepath.Dir(target) // no portable "select file" on Linux
			}
			if strings.HasSuffix(opener, "gio") {
				err = spawn("", opener, "open", folder)
			} else {
				err = spawn("", opener, folder)
			}
		case "terminal":
			t := linuxTerm()
			if t == "" {
				return 404, map[string]any{"error": "app not installed"}
			}
			err = spawn(cwd, t)
		default:
			err = spawn("", ed, cwd)
		}
		if err != nil {
			return fail(err)
		}
	}
	return 200, map[string]any{"ok": true}
}

// pickFolder shows the macOS "Choose a folder" dialog (for Add session). The answer is the
// folder's POSIX path; Cancel gives {"cancel": true}. Other systems type the path instead.
const pickFolderScript = `on run
  tell application "System Events"
    activate
    set f to choose folder with prompt "Choose the folder for the new Claude session"
  end tell
  return POSIX path of f
end run`

func pickFolder() (int, map[string]any) {
	if !IsMac {
		return 501, map[string]any{"error": "unsupported"}
	}
	out, er, err := osascript(pickFolderScript, 10*time.Minute)
	if err != nil {
		if strings.Contains(er, "-128") { // user pressed Cancel
			return 200, map[string]any{"cancel": true}
		}
		return 500, map[string]any{"error": runeCut(er, 160)}
	}
	path := strings.TrimRight(out, "/")
	if path == "" {
		path = "/"
	}
	if !isDir(path) {
		return 400, map[string]any{"error": "not a folder"}
	}
	return 200, map[string]any{"ok": true, "path": path}
}
