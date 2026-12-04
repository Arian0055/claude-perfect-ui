package app

import (
	"bytes"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log"
	"mime"
	"net"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// ---------- the local web server (127.0.0.1 only) ----------

const maxFileBytes = 5_000_000

var secretRx = regexp.MustCompile(`(?i)(/\.ssh/|/\.aws/|/\.gnupg/|/\.kube/|/\.docker/|/Keychains/|/\.netrc$|/\.npmrc$|/\.pypirc$` +
	`|/\.env(\.[^/]*)?$|sftp\.json$|\.pgpass$|/auth\.json$|\.htpasswd$|wp-config\.php$|\.pem$|\.key$|\.p12$|\.pfx$|id_rsa|id_ed25519|credentials|\.mysql-gate-creds|secrets?\.)`)

var textExt = map[string]bool{}

func init() {
	for _, e := range strings.Fields(`php blade py js mjs cjs ts tsx jsx vue svelte json md txt sh zsh bash yml yaml toml ini conf
		sql css scss less html xml csv tsv log go rs java kt swift rb c h cpp hpp lock plist`) {
		textExt[e] = true
	}
	for ext, t := range map[string]string{".md": "text/markdown; charset=utf-8", ".tsv": "text/tab-separated-values; charset=utf-8",
		".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml",
		".json": "application/json", ".html": "text/html; charset=utf-8", ".txt": "text/plain; charset=utf-8",
		".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".gif": "image/gif", ".log": "text/plain; charset=utf-8"} {
		_ = mime.AddExtensionType(ext, t)
	}
}

// Port: RTL_VIEWER_PORT or 8787.
func Port() int {
	if p, err := strconv.Atoi(os.Getenv("RTL_VIEWER_PORT")); err == nil && p > 0 && p < 65536 {
		return p
	}
	return 8787
}

// loadToken: secret for POST requests, kept in a 600 file so open pages keep working after a restart.
// Only a page served from this origin can read it (GET /token has no CORS headers), and the custom
// header forces a CORS preflight we never answer, so other websites cannot send prompts.
func loadToken() string {
	p := filepath.Join(Base, ".token")
	if b, err := os.ReadFile(p); err == nil {
		if t := strings.TrimSpace(string(b)); len(t) >= 24 {
			return t
		}
	}
	var r [24]byte
	_, _ = rand.Read(r[:])
	t := base64.RawURLEncoding.EncodeToString(r[:])
	_ = os.MkdirAll(Base, 0o755)
	_ = os.WriteFile(p, []byte(t), 0o600)
	return t
}

type server struct {
	token   string
	allowed map[string]bool
	web     fs.FS // built-in web files (index.html, js, css, assets, default config.json)
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	b := []byte(jsonText(v, false))
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Content-Length", strconv.Itoa(len(b)))
	w.WriteHeader(code)
	_, _ = w.Write(b)
}

func (s *server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if !s.allowed[r.Host] { // blocks DNS rebinding: only our own origin
		http.Error(w, "bad host", http.StatusForbidden)
		return
	}
	defer func() {
		if e := recover(); e != nil {
			log.Printf("panic on %s: %v", r.URL.Path, e)
			writeJSON(w, 500, map[string]any{"error": "internal error"})
		}
	}()
	switch r.Method {
	case http.MethodGet, http.MethodHead:
		s.get(w, r)
	case http.MethodPost:
		s.post(w, r)
	default:
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}

func (s *server) get(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	switch r.URL.Path {
	case "/file":
		serveFile(w, r, q.Get("path"))
	case "/linkinfo", "/linkinfo/":
		writeJSON(w, 200, linkInfo(q.Get("url")))
	case "/history":
		writeJSON(w, 200, map[string]any{"items": promptHistory(sessionCwdFromIndex(q.Get("sid")), 200)})
	case "/projects":
		writeJSON(w, 200, map[string]any{"items": listProjects()})
	case "/project-sessions":
		writeJSON(w, 200, map[string]any{"items": listProjectSessions(q.Get("slug"))})
	case "/search":
		qq := strings.TrimSpace(q.Get("q"))
		if n := runeLen(qq); n < 2 || n > 200 {
			writeJSON(w, 400, map[string]any{"error": "query must be 2-200 characters", "items": []any{}})
			return
		}
		slug := q.Get("slug")
		if slug != "" && !slugRx.MatchString(slug) {
			writeJSON(w, 400, map[string]any{"error": "bad project", "items": []any{}})
			return
		}
		start, _ := strconv.Atoi(q.Get("from"))
		writeJSON(w, 200, searchMessages(qq, slug, maxInt(0, start)))
	case "/search-context":
		writeJSON(w, 200, map[string]any{"items": messageContext(q.Get("slug"), q.Get("sid"), q.Get("uuid"), 4)})
	case "/commands":
		writeJSON(w, 200, map[string]any{"items": listCommands(q.Get("sid"))})
	case "/models":
		writeJSON(w, 200, listModels(q.Get("sid")))
	case "/mode":
		writeJSON(w, 200, sessionMode(q.Get("sid")))
	case "/files":
		writeJSON(w, 200, map[string]any{"items": listFiles(q.Get("sid"), q.Get("q"))})
	case "/queue":
		writeJSON(w, 200, map[string]any{"items": bgQueueList(q.Get("sid"))})
	case "/token":
		writeJSON(w, 200, map[string]any{"token": s.token})
	case "/open-apps":
		writeJSON(w, 200, openApps())
	case "/permission":
		writeJSON(w, 200, sessionPermission(q.Get("sid"), false))
	default:
		s.static(w, r)
	}
}

var postPaths = map[string]bool{"/prompt": true, "/launch": true, "/answer": true, "/delete-session": true,
	"/open": true, "/clone": true, "/reload": true, "/pick-folder": true}

func (s *server) post(w http.ResponseWriter, r *http.Request) {
	p := r.URL.Path
	if !postPaths[p] {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	if subtle.ConstantTimeCompare([]byte(r.Header.Get("X-Viewer-Token")), []byte(s.token)) != 1 {
		writeJSON(w, 403, map[string]any{"error": "bad token"})
		return
	}
	if r.ContentLength > 40_000_000 {
		writeJSON(w, 413, map[string]any{"error": "too long"})
		return
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, 40_000_001))
	if err != nil || len(raw) > 40_000_000 {
		writeJSON(w, 400, map[string]any{"error": "bad request"})
		return
	}
	body := map[string]any{}
	if len(bytes.TrimSpace(raw)) > 0 {
		dec := json.NewDecoder(bytes.NewReader(raw))
		dec.UseNumber()
		if dec.Decode(&body) != nil || body == nil {
			writeJSON(w, 400, map[string]any{"error": "bad request"})
			return
		}
	}
	sid := str(body["sid"])
	switch p {
	case "/pick-folder":
		code, res := pickFolder()
		writeJSON(w, code, res)
	case "/reload":
		code, res := reloadSession(sid)
		writeJSON(w, code, res)
	case "/clone":
		code, res := cloneSession(sid)
		writeJSON(w, code, res)
	case "/delete-session":
		code, res := deleteSession(sid)
		writeJSON(w, code, res)
	case "/open":
		code, res := openIn(str(body["cwd"]), str(body["app"]), sid)
		writeJSON(w, code, res)
	case "/launch":
		if ok, info := launch(str(body["cwd"]), sid, truthy(body["bg"]), truthy(body["fork"])); ok {
			writeJSON(w, 200, map[string]any{"ok": true, "how": info})
		} else {
			writeJSON(w, 400, map[string]any{"error": info})
		}
	case "/answer":
		keys := body["keys"]
		if !truthy(keys) {
			keys = body["key"]
		}
		ok, msg, code := answerPermission(sid, keys, str(body["sig"]), str(body["text"]), str(body["op"]), body["index"], str(body["note"]))
		if ok {
			writeJSON(w, code, map[string]any{"ok": true})
		} else {
			writeJSON(w, code, map[string]any{"error": msg})
		}
	default: // /prompt
		switch {
		case truthy(body["stop"]):
			if !sid36Rx.MatchString(sid) {
				writeJSON(w, 400, map[string]any{"error": "bad session"})
				return
			}
			writeJSON(w, 200, map[string]any{"ok": stopTurn(sid)})
		case truthy(body["new"]):
			code, res := newSession(str(body["cwd"]), str(body["text"]), arr(body["images"]))
			writeJSON(w, code, res)
		case truthy(body["mode"]):
			code, res := setMode(sid, str(body["mode"]))
			writeJSON(w, code, res)
		case truthy(body["takeback"]):
			res := map[string]any{"ok": false}
			if t := bgTakeback(sid); t != nil {
				res = t
				res["ok"] = true
			}
			res["items"] = bgQueueList(sid)
			writeJSON(w, 200, res)
		case body["sendnow"] != nil:
			n, _ := anyInt(body["sendnow"])
			ok := bgSendNow(sid, n)
			writeJSON(w, 200, map[string]any{"ok": ok, "items": bgQueueList(sid)})
		case body["unqueue"] != nil:
			n, _ := anyInt(body["unqueue"])
			ok := bgUnqueue(sid, n)
			writeJSON(w, 200, map[string]any{"ok": ok, "items": bgQueueList(sid)})
		default:
			imgs := arr(body["images"])
			if body["images"] != nil && imgs == nil && truthy(body["images"]) {
				writeJSON(w, 400, map[string]any{"error": "too many images (max 8)"})
				return
			}
			code, res := sendPrompt(sid, str(body["text"]), imgs)
			writeJSON(w, code, res)
		}
	}
}

var lineColRx = regexp.MustCompile(`:\d+(:\d+)?$`)

// serveFile shows a file under your home folder as plain text (never runs it). Secrets are refused.
func serveFile(w http.ResponseWriter, r *http.Request, raw string) {
	p := lineColRx.ReplaceAllString(strings.TrimSpace(raw), "")
	if p == "~" || strings.HasPrefix(p, "~/") || strings.HasPrefix(p, `~\`) {
		p = filepath.Join(Home, p[1:])
	}
	if a, err := filepath.Abs(p); err == nil {
		p = a
	}
	if rp, err := filepath.EvalSymlinks(p); err == nil {
		p = rp
	}
	home := Home
	if rh, err := filepath.EvalSymlinks(Home); err == nil {
		home = rh
	}
	under := strings.HasPrefix(p, home+string(os.PathSeparator))
	if IsWin { // case-insensitive paths
		under = strings.HasPrefix(strings.ToLower(p), strings.ToLower(home)+string(os.PathSeparator))
	}
	if !under || secretRx.MatchString(filepath.ToSlash(p)) {
		http.Error(w, "not allowed", http.StatusForbidden)
		return
	}
	fi, err := os.Stat(p)
	if err != nil || !fi.Mode().IsRegular() {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	if fi.Size() > maxFileBytes {
		http.Error(w, "file too large", http.StatusRequestEntityTooLarge)
		return
	}
	data, err := os.ReadFile(p)
	if err != nil {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	ext := ""
	if b := filepath.Base(p); strings.Contains(b, ".") {
		ext = strings.ToLower(b[strings.LastIndex(b, ".")+1:])
	}
	ctype := mime.TypeByExtension(filepath.Ext(p))
	base := strings.TrimSpace(strings.Split(ctype, ";")[0])
	if textExt[ext] || ctype == "" || strings.HasPrefix(base, "text/") || base == "application/json" || base == "application/javascript" {
		ctype = "text/plain; charset=utf-8" // show source, never run it
	}
	h := w.Header()
	h.Set("Content-Type", ctype)
	h.Set("Content-Length", strconv.Itoa(len(data)))
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Content-Security-Policy", "sandbox")
	w.WriteHeader(200)
	if r.Method != http.MethodHead {
		_, _ = w.Write(data)
	}
}

// static serves the runtime folder (sessions/, media/, config.json …) and the web files.
// A file in the runtime folder wins (your config.json; a dev checkout linked in), else the built-in copy.
func (s *server) static(w http.ResponseWriter, r *http.Request) {
	name := path.Clean("/" + r.URL.Path)
	if strings.HasSuffix(name, "/") || name == "/" {
		name += "index.html"
	}
	name = strings.TrimPrefix(name, "/")
	for _, seg := range strings.Split(name, "/") {
		if strings.HasPrefix(seg, ".") { // .token and other hidden files
			http.Error(w, "not found", http.StatusNotFound)
			return
		}
	}
	disk := filepath.Join(Base, filepath.FromSlash(name))
	if fi, err := os.Stat(disk); err == nil {
		if fi.IsDir() {
			if ix := filepath.Join(disk, "index.html"); isFile(ix) {
				disk, fi = ix, nil
				fi, err = os.Stat(disk)
			} else {
				http.Error(w, "not found", http.StatusNotFound)
				return
			}
		}
		if err == nil {
			f, err := os.Open(disk)
			if err == nil {
				defer f.Close()
				http.ServeContent(w, r, fi.Name(), fi.ModTime(), f)
				return
			}
		}
	}
	if s.web != nil {
		if b, err := fs.ReadFile(s.web, name); err == nil {
			http.ServeContent(w, r, path.Base(name), startTime, bytes.NewReader(b))
			return
		}
	}
	http.Error(w, "File not found", http.StatusNotFound)
}

var startTime = time.Now()

// Serve runs the web server until it fails. web: the built-in web files (may be nil).
func Serve(web fs.FS) error {
	port := Port()
	addr := "127.0.0.1:" + strconv.Itoa(port)
	s := &server{token: loadToken(), web: web,
		allowed: map[string]bool{addr: true, "localhost:" + strconv.Itoa(port): true}}
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		return err
	}
	log.Printf("serving %s on http://%s", Base, addr)
	go modelsSeen()       // warm the /models cache
	go warmProjects()     // warm the Projects modal
	go BuildSearchIndex() // message search index
	hs := &http.Server{Handler: s, ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 120 * time.Second}
	err = hs.Serve(ln)
	if errors.Is(err, http.ErrServerClosed) {
		return nil
	}
	return err
}
