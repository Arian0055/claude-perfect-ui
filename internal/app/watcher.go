package app

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"log"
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

// The watcher keeps each open session's sessions/<sid>.md in sync with its Claude Code
// transcript: append-only, by byte offset, so it is cheap even on very big transcripts.

// readNew: parsed JSON events past byte offset off. Stops at the last full line, so a
// line that is still being written is picked up next time, never lost.
func readNew(path string, off int64) ([]map[string]any, int64, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, off, err
	}
	defer f.Close()
	if _, err := f.Seek(off, io.SeekStart); err != nil {
		return nil, off, err
	}
	data, err := io.ReadAll(f)
	if err != nil {
		return nil, off, err
	}
	end := bytes.LastIndexByte(data, '\n')
	if end < 0 {
		return nil, off, nil
	}
	var evs []map[string]any
	for _, line := range bytes.Split(data[:end], []byte{'\n'}) {
		line = bytes.TrimSpace(line)
		if len(line) == 0 {
			continue
		}
		line = bytes.ToValidUTF8(line, []byte("�"))
		if ev, ok := decodeJSON(line); ok {
			keepInputOrder(ev, line)
			evs = append(evs, ev)
		}
	}
	return evs, off + int64(end) + 1, nil
}

// ---------- token stats: incremental, in memory ----------
// The transcript repeats the same assistant message (same id, same usage) once per
// content block, so tokens are counted per message id, not per line.

type sessStats struct {
	off               int64
	out, resp         map[string]int64
	tok, last, ctx    int64
	tools             int64
	title, cwd, phase string
	model             string
	busy              int
	since             int64
}

var (
	statsMu  sync.Mutex
	allStats = map[string]*sessStats{}
)

func epochOf(ev map[string]any) int64 {
	if t, err := time.Parse(time.RFC3339Nano, str(ev["timestamp"])); err == nil {
		return t.Unix()
	}
	return time.Now().Unix()
}

func textsOf(content any) []string {
	if s, ok := content.(string); ok {
		return []string{s}
	}
	var out []string
	for _, c := range arr(content) {
		if cm := mp(c); cm != nil && str(cm["type"]) == "text" {
			out = append(out, str(cm["text"]))
		}
	}
	return out
}

func hasBlock(content any, typ string) bool {
	for _, c := range arr(content) {
		if cm := mp(c); cm != nil && str(cm["type"]) == typ {
			return true
		}
	}
	return false
}

func stats(path, key string) *sessStats {
	statsMu.Lock()
	defer statsMu.Unlock()
	st := allStats[key]
	fi, err := os.Stat(path)
	if err != nil {
		if st == nil {
			return &sessStats{}
		}
		return st
	}
	size := fi.Size()
	if st == nil || size < st.off {
		st = &sessStats{out: map[string]int64{}, resp: map[string]int64{}}
		allStats[key] = st
	}
	if size == st.off {
		return st
	}
	evs, noff, _ := readNew(path, st.off)
	st.off = noff
	for _, ev := range evs {
		t := str(ev["type"])
		if t == "ai-title" {
			if s := str(ev["aiTitle"]); s != "" {
				st.title = s
			}
			continue
		}
		if t == "queue-operation" {
			// /compact writes nothing until it is done: mark it from the queued command
			if str(ev["operation"]) == "enqueue" && strings.HasPrefix(strings.TrimSpace(str(ev["content"])), "/compact") {
				st.busy, st.phase, st.since = 1, "compacting", epochOf(ev)
			}
			continue
		}
		if st.cwd == "" && truthy(ev["cwd"]) {
			st.cwd = str(ev["cwd"])
		}
		msg := mp(ev["message"])
		content := any(nil)
		if msg != nil {
			content = msg["content"]
		}
		switch {
		case t == "user":
			// only a REAL human prompt starts a new response
			kind := str(mp(ev["origin"])["kind"])
			if kind == "" {
				kind = "human"
			}
			human := kind == "human" && !truthy(ev["isMeta"]) && !truthy(ev["isCompactSummary"])
			_, isStr := content.(string)
			isPrompt := isStr || hasBlock(content, "text")
			loc := textsOf(content)
			if st.phase == "compacting" {
				echo, done := false, false
				for _, x := range loc {
					lx := strings.TrimLeft(x, " \t\r\n")
					if strings.HasPrefix(lx, "<command-name>") || strings.HasPrefix(lx, "<local-command-caveat>") {
						echo = true
					}
					if strings.HasPrefix(x, "<local-command-stdout>") {
						done = true
					}
				}
				if echo {
					continue // the /compact echo lines: still compacting
				}
				if done {
					st.busy, st.phase = 0, "" // /compact finished
					continue
				}
			}
			if human && isPrompt {
				st.resp = map[string]int64{} // a new response starts here
				st.busy, st.phase, st.since = 1, "thinking", epochOf(ev)
			}
			interrupted := false
			for _, x := range loc {
				if strings.HasPrefix(x, "[Request interrupted by user") {
					interrupted = true
				}
			}
			if interrupted {
				st.busy, st.phase = 0, "" // Esc ends the turn without turn_duration
			} else if st.busy == 1 && !isStr && hasBlock(content, "tool_result") {
				st.phase = "thinking" // tool finished, model reads the result
			}
		case t == "system" && (str(ev["subtype"]) == "turn_duration" || str(ev["subtype"]) == "stop_hook_summary"):
			st.busy, st.phase = 0, "" // the turn is over
		case t == "assistant":
			u := mp(msg["usage"])
			mid := str(msg["id"])
			if mid == "" {
				mid = str(ev["uuid"])
			}
			if m := str(msg["model"]); m != "" && !strings.HasPrefix(m, "<") {
				st.model = m
			}
			o := num(u["output_tokens"])
			st.out[mid] = o
			st.resp[mid] = o
			if c := num(u["input_tokens"]) + num(u["cache_read_input_tokens"]) + num(u["cache_creation_input_tokens"]); c != 0 {
				st.ctx = c
			}
			if blocks := arr(content); blocks != nil {
				for _, c := range blocks {
					if str(mp(c)["type"]) == "tool_use" {
						st.tools++
					}
				}
				if st.busy == 1 && len(blocks) > 0 {
					last := mp(blocks[len(blocks)-1])
					switch str(last["type"]) {
					case "tool_use":
						st.phase = "tool:" + clean(last["name"])
					case "text":
						st.phase = "writing"
					default:
						st.phase = "thinking"
					}
				}
			}
		}
	}
	st.tok, st.last = 0, 0
	for _, v := range st.out {
		st.tok += v
	}
	for _, v := range st.resp {
		st.last += v
	}
	return st
}

func projectLabel(path string, st *sessStats) string {
	if st.cwd != "" {
		if b := filepath.Base(strings.TrimRight(st.cwd, `/\`)); b != "" && b != "." && b != string(filepath.Separator) {
			return b
		}
		return st.cwd
	}
	slug := filepath.Base(filepath.Dir(path))
	var parts []string
	for _, p := range strings.Split(slug, "-") {
		if p != "" {
			parts = append(parts, p)
		}
	}
	if len(parts) > 0 {
		return parts[len(parts)-1]
	}
	return slug
}

// process appends the new events of transcript path to sessions/<key>.md.
func process(path, key string, maxLines int) (bool, error) {
	mdFile := filepath.Join(SessDir, key+".md")
	offFile := filepath.Join(OffDir, key+".offset")
	prev := int64(-1)
	if b, err := os.ReadFile(offFile); err == nil {
		ver, n, _ := strings.Cut(strings.TrimSpace(string(b)), ":")
		if ver == strconv.Itoa(format) {
			if v, err := strconv.ParseInt(n, 10, 64); err == nil {
				prev = v
			} else if n == "" {
				prev = 0
			}
		}
	}
	fi, err := os.Stat(path)
	if err != nil {
		return false, err
	}
	size := fi.Size()
	if prev < 0 || size < prev || !isFile(mdFile) {
		prev = 0
		if err := os.WriteFile(mdFile, nil, 0o644); err != nil {
			return false, err
		}
		os.Remove(filepath.Join(ArcDir, key+".md")) // rebuilt from scratch
	}
	if size == prev {
		return false, nil
	}
	evs, newOff, err := readNew(path, prev)
	if err != nil {
		return false, err
	}
	var chunks []string
	for _, ev := range evs {
		switch str(ev["type"]) {
		case "user", "assistant", "attachment":
			chunks = append(chunks, eventsFrom(ev)...)
		}
	}
	if err := os.WriteFile(offFile, []byte(fmt.Sprintf("%d:%d", format, newOff)), 0o644); err != nil {
		return false, err
	}
	if len(chunks) == 0 {
		return false, nil
	}
	f, err := os.OpenFile(mdFile, os.O_APPEND|os.O_WRONLY|os.O_CREATE, 0o644)
	if err != nil {
		return false, err
	}
	var sb strings.Builder
	for _, c := range chunks {
		sb.WriteString(c)
		sb.WriteString("\n\n")
	}
	_, err = f.WriteString(sb.String())
	f.Close()
	if err != nil {
		return false, err
	}
	return true, archiveOverflow(mdFile, key, maxLines)
}

// archiveOverflow keeps the newest maxLines lines live and moves the rest to archive/.
func archiveOverflow(mdFile, key string, maxLines int) error {
	b, err := os.ReadFile(mdFile)
	if err != nil {
		return err
	}
	lines := bytes.SplitAfter(b, []byte{'\n'})
	if n := len(lines); n > 0 && len(lines[n-1]) == 0 {
		lines = lines[:n-1]
	}
	if len(lines) <= maxLines {
		return nil
	}
	over := len(lines) - maxLines
	a, err := os.OpenFile(filepath.Join(ArcDir, key+".md"), os.O_APPEND|os.O_WRONLY|os.O_CREATE, 0o644)
	if err != nil {
		return err
	}
	a.Write(bytes.Join(lines[:over], nil))
	a.Close()
	return os.WriteFile(mdFile, bytes.Join(lines[over:], nil), 0o644)
}

// ---------- subagents: each one has its own transcript ----------

func agentFiles(path string) []string {
	d := strings.TrimSuffix(path, ".jsonl")
	if !isDir(d) {
		return nil
	}
	var files []string
	filepath.WalkDir(d, func(p string, e os.DirEntry, err error) error {
		if err == nil && !e.IsDir() && strings.HasPrefix(e.Name(), "agent-") && strings.HasSuffix(e.Name(), ".jsonl") {
			files = append(files, p)
		}
		return nil
	})
	born := map[string]float64{}
	for _, f := range files {
		born[f] = birthTime(f)
	}
	sort.SliceStable(files, func(i, j int) bool { return born[files[i]] < born[files[j]] })
	return files
}

var (
	agentsMu      sync.Mutex
	agentsWritten = map[string]string{}
)

// syncAgents processes each subagent transcript and writes sessions/<sid>.agents.tsv.
// Returns agent count, running count, newest agent mtime, any changed.
func syncAgents(path, sid string, maxLines int) (int, int, int64, bool) {
	var rows []string
	running, newestMt, changed := 0, int64(0), false
	t0 := now()
	for _, ap := range agentFiles(path) {
		base := filepath.Base(ap)
		aid := strings.TrimSuffix(strings.TrimPrefix(base, "agent-"), ".jsonl")
		key := sid + ".agent-" + aid
		ch, err := process(ap, key, maxLines)
		if err != nil {
			continue
		}
		if ch {
			changed = true
		}
		mtf, ok := mtime(ap)
		if !ok {
			continue
		}
		mt := int64(mtf)
		st := stats(ap, key)
		meta := map[string]any{}
		if b, err := os.ReadFile(strings.TrimSuffix(ap, ".jsonl") + ".meta.json"); err == nil {
			if m, ok := decodeJSON(b); ok {
				meta = m
			}
		}
		fin := 0
		if truthy(meta["finished"]) {
			fin = 1
		}
		if fin == 0 && t0-float64(mt) < 60 {
			running++
		}
		if mt > newestMt {
			newestMt = mt
		}
		desc := clean(meta["description"])
		if desc == "" {
			desc = runeCut(aid, 8)
		}
		phase := ""
		if fin == 0 {
			phase = clean(st.phase)
		}
		// what the agent is doing now (thinking / writing / tool:<name>) and since when
		rows = append(rows, strings.Join([]string{aid, desc, clean(meta["agentType"]),
			clean(meta["pickedEffortModel"]), strconv.FormatInt(mt, 10), strconv.Itoa(fin),
			strconv.FormatInt(st.tok, 10), strconv.FormatInt(st.tools, 10), clean(meta["toolUseId"]),
			phase, strconv.FormatInt(st.since, 10)}, "\t"))
	}
	text := strings.Join(rows, "\n")
	if len(rows) > 0 {
		text += "\n"
	}
	agentsMu.Lock()
	if len(rows) > 0 && agentsWritten[sid] != text {
		if writeAtomic(filepath.Join(SessDir, sid+".agents.tsv"), text) == nil {
			agentsWritten[sid] = text
		}
	}
	agentsMu.Unlock()
	return len(rows), running, newestMt, changed
}

// ---------- which sessions are open ----------

var uuidAnyRx = regexp.MustCompile(`(?i)([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})`)
var claudeCmdRx = regexp.MustCompile(`(^|/|\s)claude(\s|$)`)

// psLines runs ps (macOS/Linux) and returns its lines; nil when ps is missing.
func psLines(args ...string) []string {
	if IsWin {
		return nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, "ps", args...).Output()
	if err != nil && len(out) == 0 {
		return nil
	}
	return strings.Split(string(out), "\n")
}

// liveSessionIDs: session ids of `claude --resume <uuid>` processes running now.
func liveSessionIDs() map[string]bool {
	ids := map[string]bool{}
	var lines []string
	if IsMac {
		lines = psLines("-axo", "pid=,command=")
	} else {
		lines = psLines("-eo", "pid=,args=")
	}
	for _, ln := range lines {
		if claudeCmdRx.MatchString(ln) && !strings.Contains(ln, "claude.exe") && !strings.Contains(ln, "fa-view") && !strings.Contains(ln, "Chrome") {
			if m := uuidAnyRx.FindString(ln); m != "" {
				ids[strings.ToLower(m)] = true
			}
		}
	}
	return ids
}

type liveProc struct {
	pid  int
	sid  string
	kind string
	cwd  string
}

// claudeProcs: ~/.claude/sessions/<pid>.json of every Claude Code process still running.
func claudeProcs() []liveProc {
	var out []liveProc
	ents, err := os.ReadDir(ClaudeSess)
	if err != nil {
		return nil
	}
	for _, e := range ents {
		if !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		b, err := os.ReadFile(filepath.Join(ClaudeSess, e.Name()))
		if err != nil {
			continue
		}
		j, ok := decodeJSON(b)
		if !ok {
			continue
		}
		pid := int(num(j["pid"]))
		sid := str(j["sessionId"])
		if pid <= 0 || sid == "" || !pidAlive(pid) {
			continue
		}
		out = append(out, liveProc{pid, sid, str(j["kind"]), str(j["cwd"])})
	}
	return out
}

func registeredSessionIDs() map[string]bool {
	ids := map[string]bool{}
	for _, p := range claudeProcs() {
		ids[strings.ToLower(p.sid)] = true
	}
	return ids
}

func transcriptFor(sid string) string { return newest(transcriptsFor(sid)) }

// recentTranscripts: transcripts changed within window seconds.
func recentTranscripts(window float64) []string {
	var out []string
	t := now()
	projs, err := os.ReadDir(ProjectsDir)
	if err != nil {
		return nil
	}
	for _, p := range projs {
		if !p.IsDir() {
			continue
		}
		dir := filepath.Join(ProjectsDir, p.Name())
		ents, err := os.ReadDir(dir)
		if err != nil {
			continue
		}
		for _, e := range ents {
			if !strings.HasSuffix(e.Name(), ".jsonl") {
				continue
			}
			if fi, err := e.Info(); err == nil && t-float64(fi.ModTime().UnixNano())/1e9 <= window {
				out = append(out, filepath.Join(dir, e.Name()))
			}
		}
	}
	return out
}

// readWindow: how long after its last change a closed session is still re-read each pass.
// It only limits the work per pass: the session keeps its row in the list after that.
const readWindow = 7200.0

// liveTranscripts: sessions to re-read this pass (open in a terminal, or changed recently),
// plus the set of ones open in a terminal now.
func liveTranscripts() ([]string, map[string]bool) {
	open := liveSessionIDs()
	for k := range registeredSessionIDs() {
		open[k] = true
	}
	paths := map[string]bool{}
	for sid := range open {
		if tp := transcriptFor(sid); tp != "" {
			paths[tp] = true
		}
	}
	for _, tp := range recentTranscripts(readWindow) {
		paths[tp] = true
	}
	// one transcript per session id (a renamed project folder can hold a copy): newest wins
	type best struct {
		mt float64
		tp string
	}
	bySid := map[string]best{}
	for tp := range paths {
		sid := strings.ToLower(strings.TrimSuffix(filepath.Base(tp), ".jsonl"))
		mt, ok := mtime(tp)
		if !ok {
			continue
		}
		if b, ok := bySid[sid]; !ok || mt > b.mt {
			bySid[sid] = best{mt, tp}
		}
	}
	var out []string
	for _, b := range bySid {
		out = append(out, b.tp)
	}
	sort.Strings(out)
	return out, open
}

// Watch runs forever: one pass every watch_ms (default 500 ms).
func Watch(stop <-chan struct{}) {
	for _, d := range []string{SessDir, ArcDir, OffDir, MediaDir} {
		os.MkdirAll(d, 0o755)
	}
	for {
		watchOnce()
		wait := time.Duration(cfgFloat("watch_ms", 500)) * time.Millisecond
		if wait < 100*time.Millisecond {
			wait = 100 * time.Millisecond
		}
		select {
		case <-stop:
			return
		case <-time.After(wait):
		}
	}
}

func watchOnce() {
	defer func() {
		if r := recover(); r != nil {
			log.Printf("watcher: %v", r)
		}
	}()
	maxLines := int(cfgFloat("max_lines", 10000))
	if maxLines < 100 {
		maxLines = 100
	}
	changedSid, changedMt := "", int64(0)
	var rows []string
	live, open := liveTranscripts()
	live = newestPerSession(live)
	for _, tp := range live {
		sid := strings.TrimSuffix(filepath.Base(tp), ".jsonl")
		changed, err := process(tp, sid, maxLines)
		if err != nil {
			continue
		}
		nag, nrun, amt, achanged := syncAgents(tp, sid, maxLines)
		mtf, ok := mtime(tp)
		if !ok {
			continue
		}
		mt := int64(mtf)
		if amt > mt {
			mt = amt
		}
		if (changed || achanged) && mt > changedMt {
			changedSid, changedMt = sid, mt
		}
		if !isFile(filepath.Join(SessDir, sid+".md")) {
			continue
		}
		st := stats(tp, sid)
		isOpen := open[strings.ToLower(sid)]
		busy, phase, openFlag := "0", "", "0"
		if isOpen {
			busy, phase, openFlag = strconv.Itoa(st.busy), clean(st.phase), "1"
		}
		// sid, label, mtime, total out tokens, last response tokens, context size, agents,
		// running agents, title, cwd, busy, phase, busy since, model, open
		rows = append(rows, indexRowFor(tp, sid, st, nag, nrun, mt, busy, phase, openFlag))
	}
	rows = keepRows(rows)
	text := strings.Join(rows, "\n")
	if len(rows) > 0 {
		text += "\n"
	}
	// index = live sessions only, rewritten each pass (no ghosts)
	writeAtomic(filepath.Join(SessDir, "index.tsv"), text)
	if changedSid != "" {
		writeAtomic(filepath.Join(SessDir, "active.txt"), changedSid+"\n")
	}
}

// indexRowFor: one index.tsv row.
func indexRowFor(tp, sid string, st *sessStats, nag, nrun int, mt int64, busy, phase, openFlag string) string {
	return strings.Join([]string{sid, clean(projectLabel(tp, st)), strconv.FormatInt(mt, 10),
		strconv.FormatInt(st.tok, 10), strconv.FormatInt(st.last, 10), strconv.FormatInt(st.ctx, 10),
		strconv.Itoa(nag), strconv.Itoa(nrun), clean(st.title), clean(realCwd(st.cwd)),
		busy, phase, strconv.FormatInt(st.since, 10), clean(st.model), openFlag}, "\t")
}

// ---------- the session list keeps every session (no time limit) ----------
// Only recent sessions are re-read each pass (readWindow). Every other session keeps the last row
// we built for it, shown as closed, until you delete it. Saved sessions that are not in the list
// yet (older ones) are added a few per pass, so the first start never reads everything at once.

var (
	rowCache  map[string]string // sid -> last index row
	seedQueue []string          // saved sessions still to add to the list
)

const seedPerPass = 3

var sidMdRx = regexp.MustCompile(`(?i)^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.md$`)

func keepRows(live []string) []string {
	if rowCache == nil {
		rowCache = map[string]string{}
		if b, err := os.ReadFile(filepath.Join(SessDir, "index.tsv")); err == nil {
			for _, ln := range strings.Split(string(b), "\n") {
				if sid, _, ok := strings.Cut(ln, "\t"); ok && sid != "" {
					rowCache[sid] = ln
				}
			}
		}
		if ents, err := os.ReadDir(SessDir); err == nil {
			for _, e := range ents {
				if m := sidMdRx.FindStringSubmatch(e.Name()); m != nil {
					seedQueue = append(seedQueue, m[1])
				}
			}
		}
	}
	liveSet := map[string]bool{}
	for _, r := range live {
		sid, _, _ := strings.Cut(r, "\t")
		rowCache[sid], liveSet[sid] = r, true
	}
	for n := 0; n < seedPerPass && len(seedQueue) > 0; {
		sid := seedQueue[0]
		seedQueue = seedQueue[1:]
		if _, have := rowCache[sid]; have {
			continue
		}
		if r := seedRow(sid); r != "" {
			rowCache[sid] = r
		}
		n++
	}
	// sessions not re-read this pass: free their stats (rebuilt if they come back)
	statsMu.Lock()
	for k := range allStats {
		if base, _, _ := strings.Cut(k, "."); !liveSet[base] {
			delete(allStats, k)
		}
	}
	statsMu.Unlock()
	var old []string
	for sid, r := range rowCache {
		if liveSet[sid] {
			continue
		}
		if !isFile(filepath.Join(SessDir, sid+".md")) { // deleted
			delete(rowCache, sid)
			continue
		}
		old = append(old, closedRow(r))
	}
	sort.Slice(old, func(i, j int) bool { // stable order: newest first
		a, b := strings.Split(old[i], "\t"), strings.Split(old[j], "\t")
		if a[2] != b[2] {
			return len(a[2]) > len(b[2]) || (len(a[2]) == len(b[2]) && a[2] > b[2])
		}
		return a[0] < b[0]
	})
	return append(live, old...)
}

// closedRow: a cached row shown as a closed, idle session.
func closedRow(r string) string {
	f := strings.Split(r, "\t")
	for len(f) < 15 {
		f = append(f, "")
	}
	f[7], f[10], f[11], f[12], f[14] = "0", "0", "", "0", "0"
	return strings.Join(f, "\t")
}

// seedRow builds the row of a saved session that is not in the list yet ("" = no transcript).
func seedRow(sid string) string {
	tp := transcriptFor(sid)
	if tp == "" {
		return ""
	}
	mtf, ok := mtime(tp)
	if !ok {
		return ""
	}
	st := stats(tp, sid)
	nag := 0
	if b, err := os.ReadFile(filepath.Join(SessDir, sid+".agents.tsv")); err == nil {
		nag = strings.Count(strings.TrimSpace(string(b)), "\n") + 1
		if len(strings.TrimSpace(string(b))) == 0 {
			nag = 0
		}
	}
	return indexRowFor(tp, sid, st, nag, 0, int64(mtf), "0", "", "0")
}

// newestPerSession keeps one transcript per session id. A renamed project folder leaves the
// same <sid>.jsonl in two folders; reading both would mix their offsets and state.
func newestPerSession(paths []string) []string {
	best := map[string]string{}
	bt := map[string]float64{}
	var order []string
	for _, p := range paths {
		sid := strings.ToLower(strings.TrimSuffix(filepath.Base(p), ".jsonl"))
		t, _ := mtime(p)
		if _, ok := best[sid]; !ok {
			order = append(order, sid)
		} else if t <= bt[sid] {
			continue
		}
		best[sid], bt[sid] = p, t
	}
	out := make([]string, 0, len(order))
	for _, sid := range order {
		out = append(out, best[sid])
	}
	return out
}

// realCwd: the folder with symlinks resolved, so a session started through a symlinked
// path and one started in the real folder land in the same project group.
var realCwdCache sync.Map

func realCwd(p string) string {
	if p == "" {
		return p
	}
	if v, ok := realCwdCache.Load(p); ok {
		return v.(string)
	}
	r := p
	if rp, err := filepath.EvalSymlinks(p); err == nil && rp != "" {
		r = rp
	}
	realCwdCache.Store(p, r)
	return r
}
