// Command claude-perfect-ui shows your Claude Code sessions in a browser tab, with RTL text,
// live updates and a composer. One small program, no Python or other runtime needed.
//
//	claude-perfect-ui            run the watcher and the web server (what the service runs)
//	claude-perfect-ui serve      web server only
//	claude-perfect-ui watch      watcher only
//	claude-perfect-ui unhook     remove the old extract.py hook from ~/.claude/settings.json
//	claude-perfect-ui version
package main

import (
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"

	claudeperfectui "github.com/pakdamanit/claude-perfect-ui"
	"github.com/pakdamanit/claude-perfect-ui/internal/app"
)

const usage = `claude-perfect-ui %s — Claude Code sessions in your browser (http://127.0.0.1:%d)

Usage:
  claude-perfect-ui [run]      watcher + web server (default)
  claude-perfect-ui serve      web server only
  claude-perfect-ui watch      watcher only
  claude-perfect-ui unhook [settings.json]
                               remove the old extract.py hook from Claude Code settings
  claude-perfect-ui version    print the version

  --log <file>                 append the log to a file instead of the console

Runtime folder: %s  (set CLAUDE_PERFECT_UI_HOME to use another one)
Port: set RTL_VIEWER_PORT to change it.
`

func web() fs.FS { return claudeperfectui.Web }

// firstRun puts an editable config.json into the runtime folder (never overwrites yours).
func firstRun() {
	if err := os.MkdirAll(app.Base, 0o755); err != nil {
		log.Fatalf("cannot create %s: %v", app.Base, err)
	}
	p := filepath.Join(app.Base, "config.json")
	if _, err := os.Lstat(p); err == nil {
		if _, err := os.Stat(p); err == nil {
			return
		}
		os.Remove(p) // a broken link from an old install
	}
	if b, err := fs.ReadFile(web(), "config.json"); err == nil {
		_ = os.WriteFile(p, b, 0o644)
	}
}

// args: the subcommand and its arguments, with "--log <file>" taken out (the log then goes
// to that file; used on Windows, where the service has no console).
func args() (string, []string) {
	var rest []string
	for i := 1; i < len(os.Args); i++ {
		if os.Args[i] == "--log" && i+1 < len(os.Args) {
			f, err := os.OpenFile(os.Args[i+1], os.O_WRONLY|os.O_CREATE|os.O_APPEND, 0o644)
			if err == nil {
				log.SetOutput(f)
			}
			i++
			continue
		}
		rest = append(rest, os.Args[i])
	}
	if len(rest) == 0 {
		return "run", nil
	}
	return rest[0], rest[1:]
}

func main() {
	attachConsole()
	log.SetFlags(log.LstdFlags)
	cmd, rest := args()
	switch cmd {
	case "run":
		firstRun()
		go app.Watch(nil)
		if err := app.Serve(web()); err != nil {
			log.Fatalf("server: %v (is another copy already running on port %d?)", err, app.Port())
		}
	case "serve":
		firstRun()
		if err := app.Serve(web()); err != nil {
			log.Fatalf("server: %v (is another copy already running on port %d?)", err, app.Port())
		}
	case "watch":
		firstRun()
		app.Watch(nil)
	case "unhook":
		path := ""
		if len(rest) > 0 {
			path = rest[0]
		}
		res, err := app.Unhook(path)
		if err != nil {
			fmt.Fprintln(os.Stderr, "error:", err)
			os.Exit(1)
		}
		fmt.Println(res)
	case "version", "-v", "--version":
		fmt.Println(app.Version)
	case "help", "-h", "--help":
		fmt.Printf(usage, app.Version, app.Port(), app.Base)
	default:
		fmt.Fprintf(os.Stderr, usage, app.Version, app.Port(), app.Base)
		os.Exit(2)
	}
}
