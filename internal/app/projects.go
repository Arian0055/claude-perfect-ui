package app

import (
	"bufio"
	"bytes"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
)

// ---------- projects & sessions (the Projects modal) ----------

var (
	histMu    sync.Mutex
	histT     float64 = -1
	histFirst         = map[string]string{}
	histLast          = map[string]string{}
)

// historyPrompts: sessionId -> first / last prompt you typed (history.jsonl, cached by mtime).
func historyPrompts() (map[string]string, map[string]string) {
	mt, ok := mtime(HistoryFile)
	if !ok {
		return map[string]string{}, map[string]string{}
	}
	histMu.Lock()
	defer histMu.Unlock()
	if histT == mt {
		return histFirst, histLast
	}
	f, err := os.Open(HistoryFile)
	if err != nil {
		return histFirst, histLast
	}
	defer f.Close()
	first, last := map[string]string{}, map[string]string{}
	r := bufio.NewReaderSize(f, 1<<20)
	for {
		line, err := r.ReadBytes('\n')
		if len(line) > 0 {
			if e, ok := decodeJSON(bytes.ToValidUTF8(line, []byte("�"))); ok {
				sid, d := str(e["sessionId"]), strings.TrimSpace(str(e["display"]))
				if sid != "" && d != "" && !imgOnlyRx.MatchString(d) {
					d = runeCut(d, 300)
					if _, ok := first[sid]; !ok {
						first[sid] = d
					}
					last[sid] = d
				}
			}
		}
		if err != nil {
			break
		}
	}
	histT, histFirst, histLast = mt, first, last
	return first, last
}

var (
	metaMu    sync.Mutex
	metaCache = map[string]metaEntry{}
	titleRx   = regexp.MustCompile(`"(?:aiTitle|customTitle)":"((?:[^"\\]|\\.)*)"`)
	cwdRx     = regexp.MustCompile(`"cwd":\s*"((?:[^"\\]|\\.)*)"`)
)

type metaEntry struct {
	mt    int64
	size  int64
	title string
}

// transcriptTitle: newest ai-title of one transcript (cached until the file changes).
// Titles repeat through the file, so the last 256 KB nearly always has the newest one.
func transcriptTitle(path string) string {
	st, err := os.Stat(path)
	if err != nil {
		return ""
	}
	metaMu.Lock()
	c, ok := metaCache[path]
	metaMu.Unlock()
	if ok && c.mt == st.ModTime().UnixNano() && c.size == st.Size() {
		return c.title
	}
	title := ""
	find := func(b []byte) bool {
		all := titleRx.FindAllSubmatch(b, -1)
		if len(all) == 0 {
			return false
		}
		if s, ok := unquoteJSON(all[len(all)-1][1]); ok {
			title = s
		}
		return true
	}
	if tail, err := readTail(path, 262144); err == nil && !find(tail) && st.Size() > 262144 {
		if whole, err := os.ReadFile(path); err == nil {
			find(whole)
		}
	}
	title = runeCut(title, 200)
	metaMu.Lock()
	metaCache[path] = metaEntry{st.ModTime().UnixNano(), st.Size(), title}
	metaMu.Unlock()
	return title
}

// liveSessions: sessionId -> pid for Claude Code processes that run now.
func liveSessions() map[string]int {
	live := map[string]int{}
	for _, p := range claudeProcs() {
		live[p.sid] = p.pid
	}
	return live
}

type jsonlFile struct {
	path string
	name string
	fi   os.FileInfo
}

func jsonlIn(dir string) []jsonlFile {
	ents, err := os.ReadDir(dir)
	if err != nil {
		return nil
	}
	var out []jsonlFile
	for _, e := range ents {
		if !strings.HasSuffix(e.Name(), ".jsonl") {
			continue
		}
		if fi, err := e.Info(); err == nil {
			out = append(out, jsonlFile{filepath.Join(dir, e.Name()), e.Name(), fi})
		}
	}
	return out
}

func byMtimeDesc(fs []jsonlFile) {
	sort.SliceStable(fs, func(i, j int) bool { return fs[i].fi.ModTime().After(fs[j].fi.ModTime()) })
}

// projectCwd: real path of a ~/.claude/projects/<slug> folder (from its newest transcripts).
func projectCwd(folder string) string {
	fs := jsonlIn(folder)
	byMtimeDesc(fs)
	if len(fs) > 3 {
		fs = fs[:3]
	}
	for _, e := range fs {
		f, err := os.Open(e.path)
		if err != nil {
			continue
		}
		r := bufio.NewReaderSize(f, 1<<16)
		for i := 0; i <= 200; i++ {
			line, err := r.ReadBytes('\n')
			if m := cwdRx.FindSubmatch(line); m != nil {
				f.Close()
				s, _ := unquoteJSON(m[1])
				return s
			}
			if err != nil {
				break
			}
		}
		f.Close()
	}
	return ""
}

type projectInfo struct {
	Slug   string `json:"slug"`
	Cwd    string `json:"cwd"`
	Name   string `json:"name"`
	Count  int    `json:"count"`
	Mtime  int64  `json:"mtime"`
	Live   int    `json:"live"`
	Exists bool   `json:"exists"`
}

var (
	cwdMu    sync.Mutex
	cwdCache = map[string][2]any{} // folder -> {newest mtime, cwd}
)

func listProjects() []projectInfo {
	live := liveSessions()
	out := []projectInfo{}
	ents, err := os.ReadDir(ProjectsDir)
	if err != nil {
		return out
	}
	for _, d := range ents {
		if !d.IsDir() {
			continue
		}
		dir := filepath.Join(ProjectsDir, d.Name())
		fs := jsonlIn(dir)
		if len(fs) == 0 {
			continue
		}
		var newestMt int64
		nlive := 0
		for _, e := range fs {
			if t := e.fi.ModTime().Unix(); t > newestMt {
				newestMt = t
			}
			if _, ok := live[strings.TrimSuffix(e.name, ".jsonl")]; ok {
				nlive++
			}
		}
		// the cwd scan reads files: reuse it until the folder changes
		cwdMu.Lock()
		c, ok := cwdCache[dir]
		cwdMu.Unlock()
		cwd := ""
		if ok && c[0].(int64) == newestMt {
			cwd = c[1].(string)
		} else {
			cwd = projectCwd(dir)
			cwdMu.Lock()
			cwdCache[dir] = [2]any{newestMt, cwd}
			cwdMu.Unlock()
		}
		if cwd == "" {
			continue
		}
		name := filepath.Base(strings.TrimRight(cwd, `/\`))
		if name == "" || name == "." || name == string(filepath.Separator) {
			name = cwd
		}
		out = append(out, projectInfo{d.Name(), cwd, name, len(fs), newestMt, nlive, isDir(cwd)})
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].Mtime > out[j].Mtime })
	return out
}

type projSession struct {
	Sid   string `json:"sid"`
	Title string `json:"title"`
	First string `json:"first"`
	Last  string `json:"last"`
	Mtime int64  `json:"mtime"`
	Size  int64  `json:"size"`
	State string `json:"state"`
}

func listProjectSessions(slug string) []projSession {
	out := []projSession{}
	if !slugRx.MatchString(slug) {
		return out
	}
	folder := filepath.Join(ProjectsDir, slug)
	if !isDir(folder) {
		return out
	}
	first, last := historyPrompts()
	live, idx := liveSessions(), indexRows()
	fs := jsonlIn(folder)
	byMtimeDesc(fs)
	if len(fs) > 200 {
		fs = fs[:200]
	}
	for _, e := range fs {
		sid := strings.TrimSuffix(e.name, ".jsonl")
		title := transcriptTitle(e.path)
		if _, ok := first[sid]; title == "" && !ok && e.fi.Size() < 4000 {
			continue // empty session (opened and closed with no prompt)
		}
		state := "idle"
		if _, ok := live[sid]; ok {
			row := idx[sid]
			phase, busy := "", false
			if len(row) > 11 {
				phase, busy = row[11], row[10] == "1"
			}
			switch {
			case phase == "tool:AskUserQuestion" || phase == "tool:ExitPlanMode":
				state = "needs"
			case busy:
				state = "working"
			default:
				state = "open"
			}
		}
		out = append(out, projSession{sid, title, first[sid], last[sid], e.fi.ModTime().Unix(), e.fi.Size(), state})
	}
	return out
}

func warmProjects() {
	ps := listProjects()
	if len(ps) > 15 {
		ps = ps[:15]
	}
	for _, p := range ps {
		listProjectSessions(p.Slug)
	}
}

// sessionCwd: folder the session last ran in (newest "cwd" in its transcript that still exists).
func sessionCwd(sid string) string {
	for _, p := range transcriptsFor(sid) {
		tail, err := readTail(p, 262144)
		if err != nil {
			continue
		}
		all := cwdRx.FindAllSubmatch(tail, -1)
		for i := len(all) - 1; i >= 0; i-- {
			if cwd, ok := unquoteJSON(all[i][1]); ok && isDir(cwd) {
				return cwd
			}
		}
	}
	return ""
}

func knownCwds() map[string]bool {
	known := map[string]bool{}
	for _, p := range listProjects() {
		known[p.Cwd] = true
		known[realCwd(p.Cwd)] = true // the page groups by the real folder
	}
	for _, p := range claudeProcs() {
		if p.cwd != "" {
			known[p.cwd] = true
		}
	}
	return known
}
