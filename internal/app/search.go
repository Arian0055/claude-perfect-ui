package app

import (
	"bufio"
	"bytes"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"
)

// ---------- search inside messages (all sessions, all projects) ----------
// A small in-memory index holds only your prompts and Claude's text blocks. It is built
// once in the background, then each search reads only the bytes appended since the last
// one. Until it is ready, searches scan the newest transcripts directly.

var (
	skipTextRx = regexp.MustCompile(`(?i)^\s*(<(command-|local-command|bash-|task-notification|system-reminder|user-prompt-submit-hook|agent-message)` +
		`|Another Claude session sent a message|Base directory for this skill:|This session is being continued|\[Request interrupted)`)
	stripTagsRx = regexp.MustCompile(`(?is)<system-reminder>.*?</system-reminder>|<user-prompt-submit-hook>.*?</user-prompt-submit-hook>`)
	notText     = [][]byte{[]byte(`"type":"tool_result"`), []byte(`"type":"tool_use"`), []byte(`"isMeta":true`), []byte(`"type":"thinking"`), []byte(`"type":"redacted_thinking"`)}
	b64Rx       = regexp.MustCompile(`"data":"[A-Za-z0-9+/=]{200,}"`)
	typeUser    = []byte(`"type":"user"`)
	typeAsst    = []byte(`"type":"assistant"`)
)

// eventTexts: (role, text) for one transcript line: only human prompts and assistant text.
func eventTexts(ev map[string]any) (string, string, bool) {
	t := str(ev["type"])
	if (t != "user" && t != "assistant") || truthy(ev["isMeta"]) || truthy(ev["isSidechain"]) || truthy(ev["isCompactSummary"]) {
		return "", "", false
	}
	c := mp(ev["message"])["content"]
	if t == "user" && hasBlock(c, "tool_result") {
		return "", "", false
	}
	var parts []string
	for _, p := range textsOf(c) {
		if p != "" && !(t == "user" && skipTextRx.MatchString(p)) {
			parts = append(parts, p)
		}
	}
	txt := strings.TrimSpace(stripTagsRx.ReplaceAllString(strings.Join(parts, "\n"), ""))
	if txt == "" {
		return "", "", false
	}
	if t == "user" {
		return "you", txt, true
	}
	return "claude", txt, true
}

type sEntry struct {
	role, ts, uuid, text, low string
}

type sRec struct {
	size    int64
	mtime   time.Time
	cwd     string
	entries []sEntry
	uuids   map[string]bool
}

var (
	sidxMu    sync.Mutex
	sidxFiles = map[string]*sRec{}
	sidxReady bool
	sCacheMu  sync.Mutex
	sCache    = map[string]sCached{}
)

type sCached struct {
	t   time.Time
	res map[string]any
}

// lowerSame lowercases rune by rune, so rune positions stay the same as in the original.
func lowerSame(s string) string {
	return strings.Map(unicode.ToLower, s)
}

func idxAdd(rec *sRec, line []byte) {
	for _, k := range notText {
		if bytes.Contains(line, k) {
			return
		}
	}
	if bytes.Contains(line, []byte(`"base64"`)) {
		line = b64Rx.ReplaceAll(line, []byte(`"data":""`)) // pasted images: never searched, slow to parse
	}
	ev, ok := decodeJSON(line)
	if !ok {
		return
	}
	role, txt, ok := eventTexts(ev)
	u := str(ev["uuid"])
	if !ok || rec.uuids[u] {
		return
	}
	rec.uuids[u] = true
	if c := str(ev["cwd"]); c != "" {
		rec.cwd = c
	}
	rec.entries = append(rec.entries, sEntry{role, str(ev["timestamp"]), u, txt, lowerSame(txt)})
}

type tFile struct {
	path string
	size int64
	mt   time.Time
}

func mainTranscripts(slug string) []tFile {
	var roots []string
	if slug != "" {
		roots = []string{filepath.Join(ProjectsDir, slug)}
	} else if ds, err := os.ReadDir(ProjectsDir); err == nil {
		for _, d := range ds {
			if d.IsDir() {
				roots = append(roots, filepath.Join(ProjectsDir, d.Name()))
			}
		}
	}
	var out []tFile
	for _, r := range roots {
		for _, e := range jsonlIn(r) {
			out = append(out, tFile{e.path, e.fi.Size(), e.fi.ModTime()})
		}
	}
	return out
}

// scanFile reads whole lines from off and feeds the ones that may hold text to fn.
// Returns the offset after the last whole line.
func scanFile(path string, off int64, fn func(line []byte)) int64 {
	f, err := os.Open(path)
	if err != nil {
		return off
	}
	defer f.Close()
	if _, err := f.Seek(off, 0); err != nil {
		return off
	}
	r := bufio.NewReaderSize(f, 1<<20)
	pos := off
	for {
		line, err := r.ReadSlice('\n')
		if err == bufio.ErrBufferFull { // a long line: collect it whole
			buf := append([]byte{}, line...)
			for err == bufio.ErrBufferFull {
				line, err = r.ReadSlice('\n')
				buf = append(buf, line...)
			}
			line = buf
		}
		if err != nil { // no newline: a line still being written (or EOF)
			return pos
		}
		pos += int64(len(line))
		if bytes.Contains(line, typeUser) || bytes.Contains(line, typeAsst) {
			fn(line)
		}
	}
}

func newRec(f tFile) *sRec {
	return &sRec{mtime: f.mt, uuids: map[string]bool{}}
}

// BuildSearchIndex reads every transcript once (in the background at start).
func BuildSearchIndex() {
	t0 := time.Now()
	recs := map[string]*sRec{}
	n := 0
	for _, f := range mainTranscripts("") {
		rec := newRec(f)
		rec.size = scanFile(f.path, 0, func(line []byte) { idxAdd(rec, line) })
		recs[f.path] = rec
		n += len(rec.entries)
	}
	sidxMu.Lock()
	// keep anything a search added meanwhile only if it got further
	for p, r := range sidxFiles {
		if nr, ok := recs[p]; !ok || r.size > nr.size {
			recs[p] = r
		}
	}
	sidxFiles, sidxReady = recs, true
	sidxMu.Unlock()
	log.Printf("search index: %d files, %d messages, %.1fs", len(recs), n, time.Since(t0).Seconds())
}

// idxRefresh reads what was appended to each transcript since the last search. Call with sidxMu held.
func idxRefresh() {
	live := map[string]bool{}
	for _, f := range mainTranscripts("") {
		live[f.path] = true
		rec := sidxFiles[f.path]
		if rec != nil && rec.size == f.size {
			continue
		}
		if rec == nil || f.size < rec.size {
			rec = newRec(f)
			sidxFiles[f.path] = rec
		}
		rec.size = scanFile(f.path, rec.size, func(line []byte) { idxAdd(rec, line) })
		rec.mtime = f.mt
	}
	for p := range sidxFiles {
		if !live[p] {
			delete(sidxFiles, p)
		}
	}
}

func searchForget(paths []string) {
	sidxMu.Lock()
	for _, p := range paths {
		delete(sidxFiles, p)
	}
	sidxMu.Unlock()
	sCacheMu.Lock()
	sCache = map[string]sCached{}
	sCacheMu.Unlock()
}

var mdNoiseRx = regexp.MustCompile(`(?m)\*\*|` + "`{1,3}" + `|^#+ `)
var spacesRx = regexp.MustCompile(`\s+`)

// snippet around rune positions a..b of txt.
func snippet(txt string, a, b, pad int) string {
	r := []rune(txt)
	s, e := maxInt(0, a-pad), minInt(len(r), b+pad)
	out := strings.TrimSpace(spacesRx.ReplaceAllString(mdNoiseRx.ReplaceAllString(string(r[s:e]), ""), " "))
	if s > 0 {
		out = "…" + out
	}
	if e < len(r) {
		out += "…"
	}
	return out
}

// findRunes: rune position of q (already lowercase) in the lowercase text, or -1.
func findRunes(low, ql string) (int, int) {
	i := strings.Index(low, ql)
	if i < 0 {
		return -1, -1
	}
	a := utf8.RuneCountInString(low[:i])
	return a, a + utf8.RuneCountInString(ql)
}

func hit(path, sid, cwd string, e sEntry, snip string) map[string]any {
	slug := filepath.Base(filepath.Dir(path))
	proj := filepath.Base(strings.TrimRight(cwd, "/"))
	if cwd == "" || proj == "" || proj == "." || proj == "/" {
		proj = slug
	}
	title := transcriptTitle(path)
	if title == "" {
		first, _ := historyPrompts()
		title = runeCut(first[sid], 120)
	}
	return map[string]any{"sid": sid, "slug": slug, "cwd": cwd, "project": proj, "title": title,
		"ts": e.ts, "role": e.role, "snippet": snip, "uuid": e.uuid}
}

func searchIndex(q, slug string, start, limit, perSession int, t0 time.Time, budget time.Duration) ([]map[string]any, int, int) {
	type item struct {
		path string
		rec  *sRec
	}
	sidxMu.Lock()
	idxRefresh()
	items := make([]item, 0, len(sidxFiles))
	for p, r := range sidxFiles {
		if slug == "" || filepath.Base(filepath.Dir(p)) == slug {
			items = append(items, item{p, r})
		}
	}
	sidxMu.Unlock()
	sort.Slice(items, func(i, j int) bool { return items[i].rec.mtime.After(items[j].rec.mtime) })
	ql := lowerSame(q)
	out := []map[string]any{}
	per := map[string]int{}
	i := start
	for i < len(items) && len(out) < limit && time.Since(t0) < budget {
		it := items[i]
		i++
		sid := strings.TrimSuffix(filepath.Base(it.path), ".jsonl")
		ents := it.rec.entries
		for k := len(ents) - 1; k >= 0; k-- {
			e := ents[k]
			a, b := findRunes(e.low, ql)
			if a < 0 {
				continue
			}
			out = append(out, hit(it.path, sid, it.rec.cwd, e, snippet(e.text, a, b, 80)))
			per[sid]++
			if per[sid] >= perSession || len(out) >= limit {
				break
			}
		}
	}
	return out, i, len(items)
}

// searchScan: before the index is ready, scan the newest transcripts directly.
func searchScan(q, slug string, start, limit, perSession int, t0 time.Time, budget time.Duration) ([]map[string]any, int, int) {
	files := mainTranscripts(slug)
	sort.Slice(files, func(i, j int) bool { return files[i].mt.After(files[j].mt) })
	ql := lowerSame(q)
	pat := []byte(lowerSame(strings.Trim(jsonText(q, false), `"`))) // same escaping as the .jsonl text
	out := []map[string]any{}
	per := map[string]int{}
	i := start
	for i < len(files) && len(out) < limit && time.Since(t0) < budget {
		f := files[i]
		i++
		rec := newRec(f)
		scanFile(f.path, 0, func(line []byte) {
			if bytes.Contains(bytes.ToLower(line), pat) {
				idxAdd(rec, line)
			}
		})
		sid := strings.TrimSuffix(filepath.Base(f.path), ".jsonl")
		for k := len(rec.entries) - 1; k >= 0; k-- {
			e := rec.entries[k]
			a, b := findRunes(e.low, ql)
			if a < 0 || per[sid] >= perSession || len(out) >= limit {
				continue
			}
			per[sid]++
			out = append(out, hit(f.path, sid, rec.cwd, e, snippet(e.text, a, b, 80)))
		}
	}
	return out, i, len(files)
}

func searchMessages(q, slug string, start int) map[string]any {
	t0 := time.Now()
	q = strings.TrimSpace(q)
	key := lowerSame(q) + "\x00" + slug + "\x00" + strconv.Itoa(start)
	sCacheMu.Lock()
	if c, ok := sCache[key]; ok && time.Since(c.t) < 5*time.Second {
		sCacheMu.Unlock()
		return c.res
	}
	sCacheMu.Unlock()
	sidxMu.Lock()
	ready := sidxReady
	sidxMu.Unlock()
	fn := searchScan
	if ready {
		fn = searchIndex
	}
	out, next, total := fn(q, slug, start, 60, 6, t0, 1500*time.Millisecond)
	res := map[string]any{"items": out, "more": next < total, "next": next, "files": total, "indexed": ready,
		"ms": time.Since(t0).Milliseconds()}
	sCacheMu.Lock()
	if len(sCache) > 50 {
		sCache = map[string]sCached{}
	}
	sCache[key] = sCached{time.Now(), res}
	sCacheMu.Unlock()
	return res
}

// messageContext: a few prompts / replies around one message (read-only preview in the Projects modal).
func messageContext(slug, sid, uuid string, around int) []map[string]any {
	out := []map[string]any{}
	if !slugRx.MatchString(slug) || !sid36Rx.MatchString(sid) {
		return out
	}
	p := filepath.Join(ProjectsDir, slug, sid+".jsonl")
	if !isFile(p) {
		return out
	}
	at := -1
	scanFile(p, 0, func(line []byte) {
		ev, ok := decodeJSON(line)
		if !ok {
			return
		}
		role, txt, ok := eventTexts(ev)
		if !ok {
			return
		}
		u := str(ev["uuid"])
		if u == uuid {
			at = len(out)
		}
		out = append(out, map[string]any{"role": role, "ts": str(ev["timestamp"]), "text": runeCut(txt, 6000), "hit": u == uuid})
	})
	if at < 0 {
		return out[maxInt(0, len(out)-around*2):]
	}
	return out[maxInt(0, at-around):minInt(len(out), at+around+1)]
}
