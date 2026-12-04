package app

import (
	"bufio"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

// ---------- clone / delete a session ----------

var uuidStrictRx = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

func newUUID() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	b[6] = b[6]&0x0f | 0x40
	b[8] = b[8]&0x3f | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:])
}

// sessionFiles: every real (not symlinked) <slug>/<sid>.jsonl under ~/.claude/projects.
func sessionFiles(sid string) []string {
	var out []string
	for _, p := range transcriptsFor(sid) {
		if fi, err := os.Lstat(p); err == nil && fi.Mode().IsRegular() && realUnder(p, ProjectsDir) {
			out = append(out, p)
		}
	}
	return out
}

// cloneSession copies a session under a new id (like --fork-session, but no terminal).
// Every line's sessionId is rewritten; the original is never touched.
func cloneSession(sid string) (int, map[string]any) {
	if !uuidStrictRx.MatchString(sid) {
		return 400, map[string]any{"error": "bad session"}
	}
	src := newest(sessionFiles(sid)) // same id in 2 folders (renamed project): the live copy
	if src == "" {
		return 404, map[string]any{"error": "not found"}
	}
	nid := newUUID()
	dst := filepath.Join(filepath.Dir(src), nid+".jsonl")
	tmp := dst + ".tmp"
	in, err := os.Open(src)
	if err != nil {
		return 500, map[string]any{"error": "read failed"}
	}
	defer in.Close()
	out, err := os.Create(tmp)
	if err != nil {
		return 500, map[string]any{"error": "write failed"}
	}
	w := bufio.NewWriterSize(out, 1<<20)
	r := bufio.NewReaderSize(in, 1<<20)
	for {
		line, rerr := r.ReadBytes('\n')
		if s := strings.TrimSpace(string(line)); s != "" {
			dec := json.NewDecoder(strings.NewReader(s))
			dec.UseNumber()                               // keep numbers exactly as written
			if j, err := decodeOrdered(dec); err == nil { // a half-written last line: skip it
				if m, ok := j.(*okv); ok && m.get("sessionId") == sid {
					m.vals["sessionId"] = nid
				}
				if b, err := marshalNoEscape(j); err == nil { // same compact form and key order as Claude
					w.Write(b)
					w.WriteByte('\n')
				}
			}
		}
		if rerr != nil {
			if rerr != io.EOF {
				out.Close()
				os.Remove(tmp)
				return 500, map[string]any{"error": "read failed"}
			}
			break
		}
	}
	if w.Flush() != nil || out.Close() != nil {
		os.Remove(tmp)
		return 500, map[string]any{"error": "write failed"}
	}
	if err := os.Rename(tmp, dst); err != nil {
		os.Remove(tmp)
		return 500, map[string]any{"error": "write failed"}
	}
	return 200, map[string]any{"ok": true, "sid": nid}
}

// moveAny renames, or copies + removes across disks.
func moveAny(src, dst string) error {
	if os.Rename(src, dst) == nil {
		return nil
	}
	fi, err := os.Lstat(src)
	if err != nil {
		return err
	}
	if fi.IsDir() {
		if err := os.MkdirAll(dst, 0o755); err != nil {
			return err
		}
		ents, err := os.ReadDir(src)
		if err != nil {
			return err
		}
		for _, e := range ents {
			if err := moveAny(filepath.Join(src, e.Name()), filepath.Join(dst, e.Name())); err != nil {
				return err
			}
		}
		return os.Remove(src)
	}
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(dst, os.O_WRONLY|os.O_CREATE|os.O_EXCL, fi.Mode().Perm())
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		os.Remove(dst)
		return err
	}
	if err := out.Close(); err != nil {
		return err
	}
	return os.Remove(src)
}

// deleteSession moves one transcript (+ its <sid>/ subagent folder) to ~/.Trash/claude-sessions/<date>/.
// Claude's files are never removed; only the viewer's own cache files are.
func deleteSession(sid string) (int, map[string]any) {
	if !uuidStrictRx.MatchString(sid) {
		return 400, map[string]any{"error": "bad session"}
	}
	if _, ok := liveSessions()[sid]; ok {
		return 409, map[string]any{"error": "open"}
	}
	found := sessionFiles(sid)
	if len(found) == 0 {
		return 404, map[string]any{"error": "not found"}
	}
	moved, dest := []string{}, ""
	for _, src := range found { // same id in 2 folders (renamed project): trash every copy
		dest = filepath.Join(Home, ".Trash", "claude-sessions", time.Now().Format("2006-01-02"), filepath.Base(filepath.Dir(src)))
		if err := os.MkdirAll(dest, 0o755); err != nil {
			return 500, map[string]any{"error": "trash: " + err.Error()}
		}
		for _, p := range []string{src, filepath.Join(filepath.Dir(src), sid)} {
			if _, err := os.Lstat(p); err != nil || !realUnder(p, ProjectsDir) {
				continue
			}
			to := filepath.Join(dest, filepath.Base(p))
			if _, err := os.Lstat(to); err == nil {
				to += "." + time.Now().Format("150405")
			}
			if err := moveAny(p, to); err != nil {
				return 500, map[string]any{"error": "move: " + err.Error()}
			}
			moved = append(moved, to)
		}
	}
	for _, dir := range []string{SessDir, OffDir, ArcDir} { // the viewer's own cache
		ms, _ := filepath.Glob(filepath.Join(dir, sid+"*"))
		for _, p := range ms {
			if fi, err := os.Lstat(p); err == nil && fi.Mode().IsRegular() {
				os.Remove(p)
			}
		}
	}
	searchForget(found)
	return 200, map[string]any{"ok": true, "trash": dest, "moved": moved}
}
