package app

import (
	"context"
	"io/fs"
	"os/exec"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

// ---------- @ file mention: project files for the composer popup ----------

var skipDirs = map[string]bool{".git": true, "node_modules": true, "vendor": true, "__pycache__": true, ".venv": true,
	"venv": true, "dist": true, "build": true, ".next": true, ".cache": true, ".idea": true}

type filesEntry struct {
	t     time.Time
	paths []string
}

var (
	filesMu    sync.Mutex
	filesCache = map[string]filesEntry{}
)

// projectFiles: git's file list (tracked + untracked, not ignored), else a folder walk.
// Folders are added with a trailing "/". Cached 30 s.
func projectFiles(cwd string) []string {
	filesMu.Lock()
	if c, ok := filesCache[cwd]; ok && time.Since(c.t) < 30*time.Second {
		filesMu.Unlock()
		return c.paths
	}
	filesMu.Unlock()
	var files []string
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	out, err := exec.CommandContext(ctx, "git", "-C", cwd, "ls-files", "-co", "--exclude-standard").Output()
	cancel()
	if err == nil {
		for _, l := range strings.Split(string(out), "\n") {
			if l != "" {
				files = append(files, l)
				if len(files) >= 20000 {
					break
				}
			}
		}
	}
	if len(files) == 0 {
		_ = filepath.WalkDir(cwd, func(p string, d fs.DirEntry, err error) error {
			if err != nil {
				return nil
			}
			if d.IsDir() {
				if p != cwd && (skipDirs[d.Name()] || strings.HasPrefix(d.Name(), ".")) {
					return filepath.SkipDir
				}
				return nil
			}
			if rel, err := filepath.Rel(cwd, p); err == nil {
				files = append(files, filepath.ToSlash(rel))
			}
			if len(files) > 20000 {
				return filepath.SkipAll
			}
			return nil
		})
	}
	dirSet := map[string]bool{}
	for _, f := range files {
		if d := path.Dir(f); d != "." {
			dirSet[d+"/"] = true
		}
	}
	all := append(sortedKeys(dirSet), files...)
	filesMu.Lock()
	if len(filesCache) > 20 {
		filesCache = map[string]filesEntry{}
	}
	filesCache[cwd] = filesEntry{time.Now(), all}
	filesMu.Unlock()
	return all
}

// listFiles: best 40 paths for `@q`: name starts with q, then name has q, then path has q,
// then the letters of q in order.
func listFiles(sid, q string) []string {
	out := []string{}
	if !sid36Rx.MatchString(sid) {
		return out
	}
	cwd := sessionCwd(sid)
	if cwd == "" || !isDir(cwd) {
		return out
	}
	q = runeCut(strings.ToLower(q), 200)
	paths := projectFiles(cwd)
	if q == "" {
		for _, p := range paths {
			if !strings.Contains(strings.TrimRight(p, "/"), "/") {
				out = append(out, p)
				if len(out) == 40 {
					break
				}
			}
		}
		return out
	}
	parts := make([]string, 0, len(q))
	for _, r := range q {
		parts = append(parts, regexp.QuoteMeta(string(r)))
	}
	rx := regexp.MustCompile(strings.Join(parts, ".*?"))
	type sc struct {
		s, n int
		p    string
	}
	var scored []sc
	for _, p := range paths {
		lp := strings.ToLower(p)
		name := strings.TrimRight(lp, "/")
		if i := strings.LastIndex(name, "/"); i >= 0 {
			name = name[i+1:]
		}
		s := 9
		switch {
		case strings.HasPrefix(name, q):
			s = 0
		case strings.Contains(name, q):
			s = 1
		case strings.Contains(lp, q):
			s = 2
		case rx.MatchString(lp):
			s = 3
		}
		if s < 9 {
			scored = append(scored, sc{s, runeLen(p), p})
		}
	}
	sort.Slice(scored, func(i, j int) bool {
		a, b := scored[i], scored[j]
		if a.s != b.s {
			return a.s < b.s
		}
		if a.n != b.n {
			return a.n < b.n
		}
		return a.p < b.p
	})
	for i := 0; i < len(scored) && i < 40; i++ {
		out = append(out, scored[i].p)
	}
	return out
}
