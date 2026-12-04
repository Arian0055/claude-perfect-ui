package app

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// ---------- remove the old extract.py hook from Claude Code's settings.json ----------
// The Go program reads transcripts directly, so no hook is needed any more. Older installs
// added one (PostToolUse + Stop); Unhook takes it out and never touches other keys.
// Key order is kept, so the file stays the way you wrote it.

// okv: a JSON object that keeps its key order.
type okv struct {
	keys []string
	vals map[string]any
}

func (o *okv) get(k string) any { return o.vals[k] }

func (o *okv) del(k string) {
	if _, ok := o.vals[k]; !ok {
		return
	}
	delete(o.vals, k)
	for i, x := range o.keys {
		if x == k {
			o.keys = append(o.keys[:i], o.keys[i+1:]...)
			break
		}
	}
}

func (o *okv) MarshalJSON() ([]byte, error) {
	var b bytes.Buffer
	b.WriteByte('{')
	for i, k := range o.keys {
		if i > 0 {
			b.WriteByte(',')
		}
		kb, _ := marshalNoEscape(k)
		b.Write(kb)
		b.WriteByte(':')
		vb, err := marshalNoEscape(o.vals[k])
		if err != nil {
			return nil, err
		}
		b.Write(vb)
	}
	b.WriteByte('}')
	return b.Bytes(), nil
}

func marshalNoEscape(v any) ([]byte, error) {
	var b bytes.Buffer
	e := json.NewEncoder(&b)
	e.SetEscapeHTML(false)
	if err := e.Encode(v); err != nil {
		return nil, err
	}
	return bytes.TrimRight(b.Bytes(), "\n"), nil
}

func decodeOrdered(d *json.Decoder) (any, error) {
	t, err := d.Token()
	if err != nil {
		return nil, err
	}
	switch t := t.(type) {
	case json.Delim:
		switch t {
		case '{':
			o := &okv{vals: map[string]any{}}
			for d.More() {
				kt, err := d.Token()
				if err != nil {
					return nil, err
				}
				k, _ := kt.(string)
				v, err := decodeOrdered(d)
				if err != nil {
					return nil, err
				}
				if _, dup := o.vals[k]; !dup {
					o.keys = append(o.keys, k)
				}
				o.vals[k] = v
			}
			_, err := d.Token()
			return o, err
		case '[':
			a := []any{}
			for d.More() {
				v, err := decodeOrdered(d)
				if err != nil {
					return nil, err
				}
				a = append(a, v)
			}
			_, err := d.Token()
			return a, err
		}
		return nil, errors.New("bad json")
	default:
		return t, nil
	}
}

func isOurHook(h any) bool {
	o, ok := h.(*okv)
	if !ok {
		return false
	}
	cmd, _ := o.get("command").(string)
	return strings.Contains(cmd, "extract.py") && (strings.Contains(cmd, "claude-perfect-ui") || strings.Contains(cmd, "claude-rtl"))
}

// Unhook removes our old hooks from settings.json. Returns "removed" or "none".
// A backup (settings.json.bak-claude-perfect-ui-<time>) is written before any change.
func Unhook(path string) (string, error) {
	if path == "" {
		path = SettingsFile
	}
	raw, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return "none", nil
	} else if err != nil {
		return "", err
	}
	raw = bytes.TrimPrefix(raw, []byte("\xef\xbb\xbf"))
	if len(bytes.TrimSpace(raw)) == 0 {
		return "none", nil
	}
	d := json.NewDecoder(bytes.NewReader(raw))
	d.UseNumber()
	v, err := decodeOrdered(d)
	if err != nil {
		return "", fmt.Errorf("settings.json: %w", err)
	}
	if _, err := d.Token(); err != io.EOF {
		return "", errors.New("settings.json: extra data after the JSON object")
	}
	data, ok := v.(*okv)
	if !ok {
		return "", errors.New("settings.json is not a JSON object")
	}
	hooks, ok := data.get("hooks").(*okv)
	if !ok {
		return "none", nil
	}
	changed := false
	for _, ev := range append([]string{}, hooks.keys...) {
		groups, ok := hooks.get(ev).([]any)
		if !ok {
			continue
		}
		keep, hit := []any{}, false
		for _, g := range groups {
			go_, ok := g.(*okv)
			hs, ok2 := []any(nil), false
			if ok {
				hs, ok2 = go_.get("hooks").([]any)
			}
			if !ok || !ok2 {
				keep = append(keep, g)
				continue
			}
			rest := []any{}
			for _, h := range hs {
				if isOurHook(h) {
					hit = true
				} else {
					rest = append(rest, h)
				}
			}
			if len(rest) == 0 {
				continue
			}
			go_.vals["hooks"] = rest
			keep = append(keep, g)
		}
		if !hit {
			continue
		}
		changed = true
		if len(keep) > 0 {
			hooks.vals[ev] = keep
		} else {
			hooks.del(ev)
		}
	}
	if !changed {
		return "none", nil
	}
	if len(hooks.keys) == 0 {
		data.del("hooks")
	}
	out, err := marshalNoEscape(data)
	if err != nil {
		return "", err
	}
	var pretty bytes.Buffer
	if err := json.Indent(&pretty, out, "", "  "); err != nil {
		return "", err
	}
	pretty.WriteByte('\n')
	bak := path + ".bak-claude-perfect-ui-" + time.Now().Format("20060102-150405")
	if err := os.WriteFile(bak, raw, 0o600); err != nil {
		return "", err
	}
	tmp := filepath.Join(filepath.Dir(path), ".settings.json.tmp-claude-perfect-ui")
	if err := os.WriteFile(tmp, pretty.Bytes(), 0o644); err != nil {
		return "", err
	}
	if fi, err := os.Stat(path); err == nil {
		_ = os.Chmod(tmp, fi.Mode().Perm())
	}
	if err := os.Rename(tmp, path); err != nil {
		os.Remove(tmp)
		return "", err
	}
	return "removed", nil
}

// orderedInputKey holds a tool_use input with its original key order (only used to print it).
const orderedInputKey = "\x00input"

// keepInputOrder: Go maps sort keys when printed; tool inputs shown as JSON should keep
// the order Claude wrote them in. Adds block[orderedInputKey] for each tool_use block.
func keepInputOrder(ev map[string]any, line []byte) {
	if !bytes.Contains(line, []byte(`"tool_use"`)) {
		return
	}
	blocks := arr(mp(ev["message"])["content"])
	if len(blocks) == 0 {
		return
	}
	d := json.NewDecoder(bytes.NewReader(line))
	d.UseNumber()
	v, err := decodeOrdered(d)
	if err != nil {
		return
	}
	o, _ := v.(*okv)
	if o == nil {
		return
	}
	msg, _ := o.get("message").(*okv)
	if msg == nil {
		return
	}
	ob, _ := msg.get("content").([]any)
	for i, b := range ob {
		bo, _ := b.(*okv)
		if bo == nil || i >= len(blocks) || bo.get("type") != "tool_use" {
			continue
		}
		if m := mp(blocks[i]); m != nil {
			if in, ok := bo.get("input").(*okv); ok {
				m[orderedInputKey] = in
			}
		}
	}
}
