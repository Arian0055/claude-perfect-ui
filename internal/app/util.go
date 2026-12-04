// Package app is claude-perfect-ui: a watcher that turns Claude Code transcripts into
// viewer files, and a small local web server for the viewer. No Python, no other runtime.
package app

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

// Version is set at build time: -ldflags "-X github.com/pakdamanit/claude-perfect-ui/internal/app.Version=1.2.0"
var Version = "dev"

var (
	Home         = homeDir()
	Base         = baseDir() // runtime folder: sessions/, media/, config.json
	SessDir      = filepath.Join(Base, "sessions")
	ArcDir       = filepath.Join(Base, "archive")
	OffDir       = filepath.Join(Base, "offsets")
	MediaDir     = filepath.Join(Base, "media")
	UploadsDir   = filepath.Join(Base, "media", "uploads")
	ProjectsDir  = filepath.Join(Home, ".claude", "projects")
	ClaudeSess   = filepath.Join(Home, ".claude", "sessions") // <pid>.json of running Claude Code processes
	HistoryFile  = filepath.Join(Home, ".claude", "history.jsonl")
	SettingsFile = filepath.Join(Home, ".claude", "settings.json")
	PlansDir     = filepath.Join(Home, ".claude", "plans")

	IsMac = runtime.GOOS == "darwin"
	IsWin = runtime.GOOS == "windows"
)

// baseDir: CLAUDE_PERFECT_UI_HOME (tests, a second copy) or ~/.claude/claude-perfect-ui.
func baseDir() string {
	if b := os.Getenv("CLAUDE_PERFECT_UI_HOME"); b != "" {
		if a, err := filepath.Abs(b); err == nil {
			return a
		}
	}
	return filepath.Join(Home, ".claude", "claude-perfect-ui")
}

func homeDir() string {
	h, err := os.UserHomeDir()
	if err != nil || h == "" {
		return "."
	}
	return h
}

// ---------- config.json (read fresh each time: edits apply without a restart) ----------

func cfgMap() map[string]any {
	b, err := os.ReadFile(filepath.Join(Base, "config.json"))
	if err != nil {
		return nil
	}
	var m map[string]any
	if json.Unmarshal(b, &m) != nil {
		return nil
	}
	return m
}

func cfgFloat(key string, def float64) float64 {
	if v, ok := cfgMap()[key]; ok {
		if f, ok := toFloat(v); ok {
			return f
		}
	}
	return def
}

func cfgString(key, def string) string {
	if v, ok := cfgMap()[key].(string); ok {
		return v
	}
	return def
}

// ---------- loose JSON access (transcripts are decoded with UseNumber) ----------

func decodeJSON(b []byte) (map[string]any, bool) {
	d := json.NewDecoder(bytes.NewReader(b))
	d.UseNumber()
	var m map[string]any
	if d.Decode(&m) != nil || m == nil {
		return nil, false
	}
	return m, true
}

func toFloat(v any) (float64, bool) {
	switch x := v.(type) {
	case json.Number:
		f, err := x.Float64()
		return f, err == nil
	case float64:
		return x, true
	case int:
		return float64(x), true
	case int64:
		return float64(x), true
	case bool:
		if x {
			return 1, true
		}
		return 0, true
	case string:
		f, err := strconv.ParseFloat(strings.TrimSpace(x), 64)
		return f, err == nil
	}
	return 0, false
}

func num(v any) int64 {
	f, _ := toFloat(v)
	return int64(f)
}

func mp(v any) map[string]any {
	m, _ := v.(map[string]any)
	return m
}

func arr(v any) []any {
	a, _ := v.([]any)
	return a
}

// str is Python's str() for values that are usually strings.
func str(v any) string {
	switch x := v.(type) {
	case nil:
		return ""
	case string:
		return x
	case json.Number:
		return x.String()
	case bool:
		if x {
			return "True"
		}
		return "False"
	}
	b, _ := json.Marshal(v)
	return string(b)
}

// truthy is Python truthiness.
func truthy(v any) bool {
	switch x := v.(type) {
	case nil:
		return false
	case string:
		return x != ""
	case bool:
		return x
	case json.Number:
		f, _ := x.Float64()
		return f != 0
	case float64:
		return x != 0
	case int:
		return x != 0
	case int64:
		return x != 0
	case []any:
		return len(x) > 0
	case map[string]any:
		return len(x) > 0
	}
	return true
}

// jsonText is json.dumps(v, ensure_ascii=False): no HTML escaping.
func jsonText(v any, indent bool) string {
	var buf bytes.Buffer
	e := json.NewEncoder(&buf)
	e.SetEscapeHTML(false)
	if indent {
		e.SetIndent("", "  ")
	}
	if e.Encode(v) != nil {
		return ""
	}
	return strings.TrimRight(buf.String(), "\n")
}

// ---------- ordered attributes (the event header keeps the insertion order) ----------

type kv struct {
	k string
	v any
}

type attrs []kv

func (a *attrs) set(k string, v any) {
	for i := range *a {
		if (*a)[i].k == k {
			(*a)[i].v = v
			return
		}
	}
	*a = append(*a, kv{k, v})
}

func (a attrs) get(k string) any {
	for _, x := range a {
		if x.k == k {
			return x.v
		}
	}
	return nil
}

// json of the attributes that are not None / "" / 0 / False, keys in order.
func (a attrs) json() string {
	var parts []string
	for _, x := range a {
		if !truthy(x.v) {
			continue
		}
		parts = append(parts, jsonText(x.k, false)+":"+jsonText(x.v, false))
	}
	if len(parts) == 0 {
		return ""
	}
	return "{" + strings.Join(parts, ",") + "}"
}

// ---------- strings ----------

// runeCut keeps the first n characters (never splits a UTF-8 character).
func runeCut(s string, n int) string {
	if n <= 0 {
		return ""
	}
	if len(s) <= n {
		return s
	}
	i := 0
	for j := range s {
		if i == n {
			return s[:j]
		}
		i++
	}
	return s
}

func runeLen(s string) int { return utf8.RuneCountInString(s) }

var tabsNL = regexp.MustCompile(`[\t\r\n]+`)

// clean makes a value safe for one TSV cell.
func clean(v any) string { return strings.TrimSpace(tabsNL.ReplaceAllString(str(v), " ")) }

// splitLines is str.splitlines() for \n, \r\n and \r.
func splitLines(s string) []string {
	if s == "" {
		return nil
	}
	s = strings.ReplaceAll(s, "\r\n", "\n")
	s = strings.ReplaceAll(s, "\r", "\n")
	s = strings.TrimSuffix(s, "\n")
	return strings.Split(s, "\n")
}

func firstLine(s string, n int) string {
	s = strings.TrimSpace(s)
	if s == "" {
		return ""
	}
	s = strings.TrimSpace(splitLines(s)[0])
	if runeLen(s) > n {
		return runeCut(s, n) + "…"
	}
	return s
}

var uuidRx = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)
var sid36Rx = regexp.MustCompile(`^[0-9a-f-]{36}$`)
var slugRx = regexp.MustCompile(`^[A-Za-z0-9._-]+$`)

// ---------- files ----------

func writeAtomic(path, text string) error {
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, []byte(text), 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func isFile(p string) bool {
	st, err := os.Stat(p)
	return err == nil && st.Mode().IsRegular()
}

func isDir(p string) bool {
	st, err := os.Stat(p)
	return err == nil && st.IsDir()
}

func mtime(p string) (float64, bool) {
	st, err := os.Stat(p)
	if err != nil {
		return 0, false
	}
	return float64(st.ModTime().UnixNano()) / 1e9, true
}

func now() float64 { return float64(time.Now().UnixNano()) / 1e9 }

// readTail returns the last n bytes of a file.
func readTail(p string, n int64) ([]byte, error) {
	f, err := os.Open(p)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return nil, err
	}
	start := st.Size() - n
	if start < 0 {
		start = 0
	}
	if _, err := f.Seek(start, 0); err != nil {
		return nil, err
	}
	buf := make([]byte, st.Size()-start)
	k, _ := readFull(f, buf)
	return buf[:k], nil
}

func readFull(f *os.File, buf []byte) (int, error) {
	n := 0
	for n < len(buf) {
		k, err := f.Read(buf[n:])
		n += k
		if err != nil {
			return n, err
		}
	}
	return n, nil
}

// realUnder reports whether real path p sits inside root (after resolving links).
func realUnder(p, root string) bool {
	rp, err := filepath.EvalSymlinks(p)
	if err != nil {
		return false
	}
	rr, err := filepath.EvalSymlinks(root)
	if err != nil {
		rr = root
	}
	return strings.HasPrefix(rp, rr+string(os.PathSeparator))
}

// transcriptsFor finds <sid>.jsonl in every project folder.
func transcriptsFor(sid string) []string {
	hits, _ := filepath.Glob(filepath.Join(ProjectsDir, "*", sid+".jsonl"))
	return hits
}

// newest of a list of paths by mtime.
func newest(paths []string) string {
	best, bt := "", -1.0
	for _, p := range paths {
		if t, ok := mtime(p); ok && t > bt {
			best, bt = p, t
		}
	}
	return best
}

func sortedKeys[V any](m map[string]V) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

// unquoteJSON turns the inside of a JSON string literal back into text.
func unquoteJSON(raw []byte) (string, bool) {
	var s string
	if json.Unmarshal(append(append([]byte{'"'}, raw...), '"'), &s) != nil {
		return "", false
	}
	return s, true
}
