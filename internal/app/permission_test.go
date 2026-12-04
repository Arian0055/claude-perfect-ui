package app

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

// The .json files next to each screen were made by the old Python parse_permission;
// the Go parser must give the same result (the sig hash is checked for shape only).
func TestParsePermissionMatchesPython(t *testing.T) {
	screens, _ := filepath.Glob("testdata/screens/*.txt")
	if len(screens) == 0 {
		t.Fatal("no test screens")
	}
	for _, p := range screens {
		raw, _ := os.ReadFile(p)
		want, _ := os.ReadFile(strings.TrimSuffix(p, ".txt") + ".json")
		got := parsePermission(string(raw))
		var w, g any
		_ = json.Unmarshal(want, &w)
		gb, _ := json.Marshal(got)
		_ = json.Unmarshal(gb, &g)
		if wm, ok := w.(map[string]any); ok {
			gm, _ := g.(map[string]any)
			if s, _ := gm["sig"].(string); len(s) != 16 {
				t.Errorf("%s: bad sig %q", p, s)
			}
			delete(wm, "sig")
			delete(gm, "sig")
		}
		if !reflect.DeepEqual(w, g) {
			t.Errorf("%s:\nwant %s\ngot  %s", filepath.Base(p), want, gb)
		}
	}
}

func TestUnifiedDiffMatchesDifflib(t *testing.T) {
	old := "a\nb\nc\nd\ne\nf\ng\nh\ni\nj"
	nw := "a\nb\nX\nd\ne\nf\ng\nh\nY\nj\nk"
	want := "```diff\n@@ -1,5 +1,5 @@\n a\n b\n-c\n+X\n d\n e\n@@ -7,4 +7,5 @@\n g\n h\n-i\n+Y\n j\n+k\n```"
	if got := diffBlock(old, nw); got != want {
		t.Errorf("diff:\nwant %q\ngot  %q", want, got)
	}
}

func TestTabSteps(t *testing.T) {
	got := tabSteps("←  ☐ Layout  ☒ Color theme  ✔ Submit  →")
	if len(got) != 2 || got[0]["label"] != "Layout" || got[1]["label"] != "Color theme" || got[1]["done"] != true {
		t.Errorf("tabSteps: %v", got)
	}
}
