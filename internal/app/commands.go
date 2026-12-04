package app

import (
	"bufio"
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
)

// ---------- slash menu: built-in commands, skills, custom commands, plugins ----------

var builtins = [][2]string{
	{"clear", "Start a new conversation (clears the context)"}, {"compact", "Summarize the conversation to free context"},
	{"model", "Pick the model"}, {"effort", "Set how hard Claude thinks"}, {"context", "Show what fills the context window"},
	{"cost", "Show token use and cost"}, {"resume", "Resume an older session"}, {"init", "Create a CLAUDE.md for this project"},
	{"memory", "Edit memory files"}, {"agents", "Manage subagents"}, {"mcp", "Manage MCP servers"},
	{"permissions", "Allow / deny tool rules"}, {"status", "Version, model, account"}, {"config", "Open settings"},
	{"help", "List commands"}, {"fast", "Toggle fast mode"}, {"review", "Review a pull request"}, {"exit", "Quit Claude Code"},
}

var fmRx = regexp.MustCompile(`(?s)^---\s*\n(.*?)\n---`)

// frontmatter: name/description from a SKILL.md or command .md header.
func frontmatter(path string) map[string]string {
	meta := map[string]string{}
	f, err := os.Open(path)
	if err != nil {
		return meta
	}
	buf := make([]byte, 4000)
	n, _ := readFull(f, buf)
	f.Close()
	head := string(bytes.ToValidUTF8(buf[:n], []byte("�")))
	body := head
	if m := fmRx.FindStringSubmatchIndex(head); m != nil {
		for _, line := range strings.Split(head[m[2]:m[3]], "\n") {
			k, v, _ := strings.Cut(line, ":")
			k, v = strings.TrimSpace(k), strings.Trim(strings.TrimSpace(v), `"'`)
			if (k == "name" || k == "description") && v != "" {
				meta[k] = v
			}
		}
		body = head[m[1]:]
	}
	if _, ok := meta["description"]; !ok { // first real text line
		for _, line := range strings.Split(body, "\n") {
			line = strings.TrimSpace(strings.TrimLeft(strings.TrimSpace(line), "#"))
			if line != "" {
				meta["description"] = runeCut(line, 200)
				break
			}
		}
	}
	return meta
}

var (
	usageMu     sync.Mutex
	usageT      float64
	usageCounts = map[string]int{}
	usageRx     = regexp.MustCompile(`"display":"/([A-Za-z0-9:_-]+)`)
)

// usageCountsNow: how often each /command was typed (from history.jsonl, cached by mtime).
func usageCountsNow() map[string]int {
	mt, ok := mtime(HistoryFile)
	if !ok {
		return map[string]int{}
	}
	usageMu.Lock()
	defer usageMu.Unlock()
	if usageT == mt {
		return usageCounts
	}
	b, err := os.ReadFile(HistoryFile)
	if err != nil {
		return usageCounts
	}
	counts := map[string]int{}
	for _, m := range usageRx.FindAllSubmatch(b, -1) {
		counts[string(m[1])]++
	}
	usageT, usageCounts = mt, counts
	return counts
}

var imgOnlyRx = regexp.MustCompile(`^\[Image #\d+\]$`)

// promptHistory: earlier prompts in this project, newest first (for ↑ in the prompt box).
func promptHistory(cwd string, limit int) []string {
	out := []string{}
	data, err := readTail(HistoryFile, 4_000_000)
	if err != nil {
		return out
	}
	lines := strings.Split(string(bytes.ToValidUTF8(data, []byte("�"))), "\n")
	seen := map[string]bool{}
	for i := len(lines) - 1; i >= 0; i-- {
		e, ok := decodeJSON([]byte(lines[i]))
		if !ok {
			continue
		}
		d := strings.TrimSpace(str(e["display"]))
		if d == "" || (cwd != "" && str(e["project"]) != cwd) || seen[d] || imgOnlyRx.MatchString(d) {
			continue
		}
		seen[d] = true
		out = append(out, d)
		if len(out) >= limit {
			break
		}
	}
	return out
}

// indexRow: the watcher's index.tsv row of a session (nil when missing).
func indexRow(sid string) []string {
	f, err := os.Open(filepath.Join(SessDir, "index.tsv"))
	if err != nil {
		return nil
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 64*1024), 4*1024*1024)
	for sc.Scan() {
		c := strings.Split(sc.Text(), "\t")
		if c[0] == sid {
			return c
		}
	}
	return nil
}

func indexRows() map[string][]string {
	rows := map[string][]string{}
	b, err := os.ReadFile(filepath.Join(SessDir, "index.tsv"))
	if err != nil {
		return rows
	}
	for _, line := range strings.Split(string(b), "\n") {
		c := strings.Split(line, "\t")
		if len(c) > 11 {
			rows[c[0]] = c
		}
	}
	return rows
}

func sessionCwdFromIndex(sid string) string {
	if c := indexRow(sid); len(c) > 9 {
		return c[9]
	}
	return ""
}

type cmdItem struct {
	Name string `json:"name"`
	Desc string `json:"desc"`
	Kind string `json:"kind"`
	Src  string `json:"src"`
	Uses int    `json:"uses"`
}

func listCommands(sid string) []cmdItem {
	items := map[string]*cmdItem{}
	add := func(name, desc, kind, src string) {
		if name != "" && items[name] == nil {
			items[name] = &cmdItem{Name: name, Desc: runeCut(desc, 220), Kind: kind, Src: src}
		}
	}
	scan := func(root, kind, prefix, src string) {
		if !isDir(root) {
			return
		}
		sk := filepath.Join(root, "skills")
		if ents, err := os.ReadDir(sk); err == nil {
			names := make([]string, 0, len(ents))
			for _, e := range ents {
				names = append(names, e.Name())
			}
			sort.Strings(names)
			for _, d := range names {
				f := filepath.Join(sk, d, "SKILL.md")
				if isFile(f) {
					fm := frontmatter(f)
					n := fm["name"]
					if n == "" {
						n = d
					}
					add(prefix+n, fm["description"], kind, src)
				}
			}
		}
		cm := filepath.Join(root, "commands")
		if isDir(cm) {
			var files []string
			filepath.WalkDir(cm, func(p string, e os.DirEntry, err error) error {
				if err == nil && !e.IsDir() && strings.HasSuffix(e.Name(), ".md") {
					files = append(files, p)
				}
				return nil
			})
			sort.Strings(files)
			for _, p := range files {
				rel, _ := filepath.Rel(cm, p)
				rel = strings.ReplaceAll(strings.TrimSuffix(rel, ".md"), string(filepath.Separator), ":")
				add(prefix+rel, frontmatter(p)["description"], "command", src)
			}
		}
	}
	if cwd := sessionCwdFromIndex(sid); cwd != "" {
		scan(filepath.Join(cwd, ".claude"), "project", "", "project")
	}
	scan(filepath.Join(Home, ".claude"), "skill", "", "you")
	func() {
		var conf, inst map[string]any
		b, err := os.ReadFile(SettingsFile)
		if err != nil || json.Unmarshal(b, &conf) != nil {
			return
		}
		enabled := map[string]bool{}
		for k, v := range mp(conf["enabledPlugins"]) {
			if truthy(v) {
				enabled[k] = true
			}
		}
		b, err = os.ReadFile(filepath.Join(Home, ".claude", "plugins", "installed_plugins.json"))
		if err != nil || json.Unmarshal(b, &inst) != nil {
			return
		}
		plugins := mp(inst["plugins"])
		if plugins == nil {
			plugins = inst
		}
		for _, key := range sortedKeys(plugins) {
			recs := arr(plugins[key])
			if enabled[key] && len(recs) > 0 {
				plug, _, _ := strings.Cut(key, "@")
				scan(str(mp(recs[0])["installPath"]), "plugin", plug+":", plug)
			}
		}
	}()
	for _, b := range builtins {
		add(b[0], b[1], "builtin", "")
	}
	counts := usageCountsNow()
	out := make([]cmdItem, 0, len(items))
	for _, it := range items {
		it.Uses = counts[it.Name]
		out = append(out, *it)
	}
	sort.Slice(out, func(i, j int) bool {
		a, b := out[i], out[j]
		if a.Uses != b.Uses {
			return a.Uses > b.Uses
		}
		if (a.Kind != "builtin") != (b.Kind != "builtin") {
			return a.Kind == "builtin"
		}
		return a.Name < b.Name
	})
	return out
}

// ---------- model menu: built-in lineup + models you used / configured ----------

var (
	knownModels = []string{"claude-fable-5-2", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"}
	// ids the installed Claude Code knows as "<id>[1m]" (1M-token context variant)
	oneM      = map[string]bool{"claude-opus-5-5": true, "claude-sonnet-5-5": true, "claude-opus-4-8": true, "claude-opus-4-6": true, "claude-sonnet-4-6": true, "claude-sonnet-4-5": true, "claude-fable-5-1": true}
	families  = []string{"fable", "opus", "sonnet", "haiku"}
	modelRx   = regexp.MustCompile(`^claude-(fable|opus|sonnet|haiku)-(\d)(?:-(\d{1,2}))?(?:-\d{8})?(?:\[1m\])?$`)
	modelInRx = regexp.MustCompile(`"model":"(claude-[a-z0-9-]+)`)
)

type parsedModel struct {
	id, family, version string
	major, minor        int
}

func parseModel(mid string) *parsedModel {
	m := modelRx.FindStringSubmatch(mid)
	if m == nil {
		return nil
	}
	p := &parsedModel{family: m[1], version: m[2]}
	p.major, _ = strconv.Atoi(m[2])
	p.id = "claude-" + m[1] + "-" + m[2]
	if m[3] != "" {
		p.id += "-" + m[3]
		p.version += "." + m[3]
		p.minor, _ = strconv.Atoi(m[3])
	}
	return p
}

var (
	seenMu    sync.Mutex
	seenT     float64
	seenFiles = map[string]seenFile{}
	seenIDs   = map[string]int{}
)

type seenFile struct {
	mt    float64
	found map[string]int
}

// modelsSeen: model ids in the tail (64 KB) of your 200 newest transcripts (20 s cache).
func modelsSeen() map[string]int {
	seenMu.Lock()
	defer seenMu.Unlock()
	if now()-seenT < 20 {
		return seenIDs
	}
	type fm struct {
		mt float64
		p  string
	}
	var files []fm
	all, _ := filepath.Glob(filepath.Join(ProjectsDir, "*", "*.jsonl"))
	for _, p := range all {
		if mt, ok := mtime(p); ok {
			files = append(files, fm{mt, p})
		}
	}
	sort.Slice(files, func(i, j int) bool { return files[i].mt > files[j].mt })
	if len(files) > 200 {
		files = files[:200]
	}
	cache, ids := map[string]seenFile{}, map[string]int{}
	for _, f := range files {
		old, ok := seenFiles[f.p]
		found := old.found
		if !ok || old.mt != f.mt {
			found = map[string]int{}
			if tail, err := readTail(f.p, 65536); err == nil {
				for _, m := range modelInRx.FindAllSubmatch(tail, -1) {
					found[string(m[1])]++
				}
			}
		}
		cache[f.p] = seenFile{f.mt, found}
		for k, n := range found {
			ids[k] += n
		}
	}
	seenFiles, seenIDs, seenT = cache, ids, now()
	return ids
}

func listModels(sid string) map[string]any {
	var conf map[string]any
	if b, err := os.ReadFile(SettingsFile); err == nil {
		json.Unmarshal(b, &conf)
	}
	def := str(conf["model"])
	src := map[string]map[string]bool{}
	add := func(mid, how string) {
		if p := parseModel(mid); p != nil {
			if src[p.id] == nil {
				src[p.id] = map[string]bool{}
			}
			src[p.id][how] = true
		}
	}
	for _, k := range knownModels {
		add(k, "known")
	}
	add(def, "settings")
	for k := range mp(conf["modelSettings"]) {
		add(k, "settings")
	}
	seen := modelsSeen()
	for k := range seen {
		add(k, "used")
	}
	cur := ""
	if sid != "" {
		if c := indexRow(sid); len(c) > 13 {
			if p := parseModel(c[13]); p != nil {
				cur = p.id
			}
		}
	}
	type item struct {
		p *parsedModel
		m map[string]any
	}
	var items []item
	for mid, how := range src {
		p := parseModel(mid)
		uses := 0
		for k, n := range seen {
			if q := parseModel(k); q != nil && q.id == mid {
				uses += n
			}
		}
		items = append(items, item{p, map[string]any{"id": mid, "family": p.family, "version": p.version,
			"label": strings.ToUpper(p.family[:1]) + p.family[1:] + " " + p.version, "oneM": oneM[mid],
			"uses": uses, "sources": sortedKeys(how), "current": mid == cur}})
	}
	famIdx := func(f string) int {
		for i, x := range families {
			if x == f {
				return i
			}
		}
		return len(families)
	}
	sort.Slice(items, func(i, j int) bool {
		a, b := items[i].p, items[j].p
		if famIdx(a.family) != famIdx(b.family) {
			return famIdx(a.family) < famIdx(b.family)
		}
		if a.major != b.major {
			return a.major > b.major
		}
		return a.minor > b.minor
	})
	dp := parseModel(def)
	defBase, _, _ := strings.Cut(def, "[")
	out := make([]map[string]any, 0, len(items))
	for i, it := range items {
		newest := i == 0 || items[i-1].p.family != it.p.family
		if newest {
			it.m["alias"] = it.p.family
		}
		it.m["older"] = !newest
		alias, _ := it.m["alias"].(string)
		it.m["isDefault"] = def != "" && ((alias != "" && defBase == alias) || (dp != nil && dp.id == it.p.id))
		out = append(out, it.m)
	}
	return map[string]any{"items": out, "default": def}
}
