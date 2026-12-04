package app

import (
	"crypto/sha1"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

// One transcript line -> viewer events. Each event is a header line
// <<<FAVIEW:role|ts|{json attrs}>>> followed by a markdown body.

const format = 4 // bump -> every live session .md is rebuilt from its transcript

var langByExt = map[string]string{
	"py": "python", "js": "javascript", "ts": "typescript", "jsx": "jsx", "tsx": "tsx",
	"json": "json", "html": "html", "css": "css", "md": "markdown", "sh": "bash",
	"php": "php", "sql": "sql", "go": "go", "rs": "rust", "java": "java", "yml": "yaml", "yaml": "yaml",
}

func langFor(path string) string {
	i := strings.LastIndex(path, ".")
	if i < 0 {
		return ""
	}
	return langByExt[strings.ToLower(path[i+1:])]
}

// The model sometimes writes tool-call syntax as plain text. Rewrite such leaked
// blocks into a readable markdown block.
var (
	invokeRx = regexp.MustCompile(`(?is)(?:\bcall\s+)?<\s*(?:antml:)?invoke\s+name="([^"]+)"\s*>(.*?)</\s*(?:antml:)?invoke\s*>`)
	paramRx  = regexp.MustCompile(`(?is)<\s*(?:antml:)?parameter\s+name="([^"]+)"\s*>(.*?)</\s*(?:antml:)?parameter\s*>`)
)

func cleanLeakedInvokes(text string) string {
	if !strings.Contains(strings.ToLower(text), "invoke") || !strings.Contains(text, "<") {
		return text
	}
	return invokeRx.ReplaceAllStringFunc(text, func(m string) string {
		sm := invokeRx.FindStringSubmatch(m)
		name := sm[1]
		params := map[string]string{}
		var order []string
		for _, p := range paramRx.FindAllStringSubmatch(sm[2], -1) {
			if _, ok := params[p[1]]; !ok {
				order = append(order, p[1])
			}
			params[p[1]] = p[2]
		}
		if cmd, ok := params["command"]; ok && name == "Bash" {
			return "**💻 Bash**\n\n" + fence("bash", strings.TrimSpace(cmd))
		}
		var parts []string
		for _, k := range order {
			parts = append(parts, "  "+jsonText(k, false)+": "+jsonText(strings.TrimSpace(params[k]), false))
		}
		body := "{}"
		if len(parts) > 0 {
			body = "{\n" + strings.Join(parts, ",\n") + "\n}"
		}
		return "*" + name + "*\n\n" + fence("json", body)
	})
}

func marker(role, ts string, a attrs) string {
	js := strings.ReplaceAll(a.json(), ">", `\u003e`)
	return "<<<FAVIEW:" + role + "|" + ts + "|" + js + ">>>"
}

func event(role, ts, body string, a attrs) string {
	body = strings.Trim(body, "\n")
	body = strings.ReplaceAll(body, "\n<<<FAVIEW:", "\n <<<FAVIEW:")
	if strings.HasPrefix(body, "<<<FAVIEW:") {
		body = " " + body
	}
	return marker(role, ts, a) + "\n" + body
}

var salient = []string{"url", "query", "q", "selector", "uid", "text", "description", "prompt",
	"path", "file_path", "name", "function", "script", "code", "command", "reason"}

// toolEvent: a tool_use block -> one 'tool' event (short title in the header, details in the body).
func toolEvent(block map[string]any, ts string, extra attrs) string {
	name := str(block["name"])
	if name == "" {
		name = "tool"
	}
	inp := mp(block["input"])
	if inp == nil {
		inp = map[string]any{}
	}
	a := append(attrs{}, extra...)
	a.set("name", name)
	a.set("tid", str(block["id"]))
	body := ""
	switch name {
	case "Edit", "Update":
		a.set("title", str(inp["file_path"]))
		body = diffBlock(str(inp["old_string"]), str(inp["new_string"]))
		add, del := 0, 0
		for _, l := range splitLines(body) {
			if strings.HasPrefix(l, "+") {
				add++
			}
			if strings.HasPrefix(l, "-") {
				del++
			}
		}
		a.set("add", add)
		a.set("del", del)
	case "Write":
		path, content := str(inp["file_path"]), str(inp["content"])
		a.set("title", path)
		lines := 0
		if content != "" {
			lines = strings.Count(content, "\n") + 1
		}
		a.set("lines", lines)
		body = fence(langFor(path), content)
	case "Bash":
		cmd := str(inp["command"])
		t := str(inp["description"])
		if t == "" {
			t = firstLine(cmd, 120)
		}
		a.set("title", t)
		if truthy(inp["run_in_background"]) {
			a.set("bg", 1)
		}
		body = fence("bash", cmd)
	case "Read", "Glob", "Grep":
		q := str(inp["file_path"])
		if q == "" {
			q = str(inp["pattern"])
		}
		if q == "" {
			q = str(inp["path"])
		}
		if name == "Grep" && truthy(inp["path"]) {
			q += "  in " + str(inp["path"])
		}
		a.set("title", q)
	case "Agent", "Task":
		a.set("title", str(inp["description"]))
		a.set("sub", str(inp["subagent_type"]))
		body = str(inp["prompt"])
	case "SendMessage":
		t := "to " + str(inp["to"])
		if truthy(inp["summary"]) {
			t += " · " + str(inp["summary"])
		}
		a.set("title", t)
		body = str(inp["message"])
	case "Skill":
		a.set("title", strings.TrimSpace(str(inp["skill"])+" "+firstLine(str(inp["args"]), 80)))
	case "AskUserQuestion":
		var heads, out []string
		for _, q := range arr(inp["questions"]) {
			qm := mp(q)
			if qm == nil {
				continue
			}
			h := str(qm["header"])
			if h == "" {
				h = firstLine(str(qm["question"]), 40)
			}
			heads = append(heads, h)
			out = append(out, "**"+str(qm["question"])+"**")
			for _, o := range arr(qm["options"]) {
				om := mp(o)
				if om == nil {
					continue
				}
				line := "- **" + str(om["label"]) + "**"
				if truthy(om["description"]) {
					line += " — " + str(om["description"])
				}
				out = append(out, line)
			}
			out = append(out, "")
		}
		a.set("title", strings.Join(heads, " · "))
		body = strings.Join(out, "\n")
	case "TodoWrite":
		todos := arr(inp["todos"])
		a.set("title", fmt.Sprintf("%d items", len(todos)))
		var out []string
		for _, t := range todos {
			tm := mp(t)
			if tm == nil {
				continue
			}
			mark := "[ ]"
			switch str(tm["status"]) {
			case "completed":
				mark = "[x]"
			case "in_progress":
				mark = "[~]"
			}
			out = append(out, "- "+mark+" "+str(tm["content"]))
		}
		body = strings.Join(out, "\n")
	case "TaskCreate":
		a.set("title", str(inp["subject"]))
		body = str(inp["description"])
	case "TaskUpdate":
		t := "#" + str(inp["taskId"])
		if truthy(inp["status"]) {
			t += " → " + str(inp["status"])
		}
		a.set("title", t)
	case "Workflow":
		t := str(inp["name"])
		if t == "" {
			t = "inline script"
		}
		a.set("title", t)
		s := str(inp["script"])
		cut := runeCut(s, 6000)
		if cut != s {
			cut += "\n// …"
		}
		body = fence("javascript", cut)
	default:
		for _, k := range salient {
			if v, ok := inp[k].(string); ok && strings.TrimSpace(v) != "" {
				a.set("title", firstLine(v, 120))
				break
			}
		}
		if len(inp) > 0 {
			var src any = inp
			if o, ok := block[orderedInputKey]; ok { // same key order as the transcript (like Python)
				src = o
			}
			pretty := jsonText(src, true)
			if runeLen(pretty) > 2000 {
				pretty = runeCut(pretty, 2000) + "\n…"
			}
			body = fence("json", pretty)
		}
	}
	if t, ok := a.get("title").(string); ok {
		a.set("title", runeCut(t, 200))
	}
	return event("tool", ts, body, a)
}

func resultText(b map[string]any) string {
	switch c := b["content"].(type) {
	case string:
		return c
	case []any:
		var out []string
		for _, x := range c {
			if xm := mp(x); xm != nil && str(xm["type"]) == "text" {
				out = append(out, str(xm["text"]))
			}
		}
		return strings.Join(out, "\n")
	}
	return ""
}

var imgExt = map[string]string{"image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp"}

func sha16(b []byte) string {
	h := sha1.Sum(b)
	return hex.EncodeToString(h[:])[:16]
}

// saveB64: base64 image block -> media/<hash>.<ext> (served by the viewer). Returns url.
func saveB64(src map[string]any) string {
	data := str(src["data"])
	ext := imgExt[str(src["media_type"])]
	if ext == "" {
		ext = "png"
	}
	name := sha16([]byte(data)) + "." + ext
	fp := filepath.Join(MediaDir, name)
	if !isFile(fp) {
		raw, err := decodeB64(data)
		if err != nil {
			return ""
		}
		if os.WriteFile(fp, raw, 0o644) != nil {
			return ""
		}
	}
	return "media/" + name
}

func decodeB64(s string) ([]byte, error) {
	s = strings.Map(func(r rune) rune {
		if r == ' ' || r == '\n' || r == '\r' || r == '\t' {
			return -1
		}
		return r
	}, s)
	if b, err := base64.StdEncoding.DecodeString(s); err == nil {
		return b, nil
	}
	return base64.RawStdEncoding.DecodeString(strings.TrimRight(s, "="))
}

var imgPathRx = regexp.MustCompile(`(?i)\.(png|jpe?g|gif|webp)$`)

// copyImage: [Image: source: /path] with no inline data -> copy the file into media/.
func copyImage(path string) string {
	path = strings.TrimSpace(path)
	st, err := os.Stat(path)
	if !imgPathRx.MatchString(path) || err != nil || st.Size() > 25_000_000 {
		return ""
	}
	ext := strings.ToLower(path[strings.LastIndex(path, ".")+1:])
	name := sha16([]byte(path)) + "." + ext
	fp := filepath.Join(MediaDir, name)
	if !isFile(fp) {
		in, err := os.Open(path)
		if err != nil {
			return ""
		}
		defer in.Close()
		out, err := os.Create(fp)
		if err != nil {
			return ""
		}
		_, err = io.Copy(out, in)
		out.Close()
		if err != nil {
			os.Remove(fp)
			return ""
		}
	}
	return "media/" + name
}

var imgSrcRx = regexp.MustCompile(`(?i)\[Image:\s*source:\s*([^\]]+?)\s*\]`)

func imgMD(url, label string) string {
	if url == "" {
		return ""
	}
	return "![" + label + "](" + url + ")"
}

// eventsFrom: one transcript line -> list of viewer events.
func eventsFrom(ev map[string]any) []string {
	t := str(ev["type"])
	ts := str(ev["timestamp"])
	msg := mp(ev["message"])
	content := any(nil)
	if msg != nil {
		content = msg["content"]
	}
	var out []string
	if t == "assistant" {
		mid := str(msg["id"])
		tok := num(mp(msg["usage"])["output_tokens"])
		blocks := arr(content)
		if s, ok := content.(string); ok {
			blocks = []any{map[string]any{"type": "text", "text": s}}
		}
		for _, c := range blocks {
			cm := mp(c)
			if cm == nil {
				continue
			}
			switch str(cm["type"]) {
			case "text":
				if strings.TrimSpace(str(cm["text"])) != "" {
					out = append(out, event("assistant", ts, cleanLeakedInvokes(str(cm["text"])), attrs{{"id", mid}, {"out", tok}}))
				}
			case "tool_use":
				out = append(out, toolEvent(cm, ts, attrs{{"id", mid}, {"out", tok}}))
			}
		}
		return out
	}
	if t == "attachment" {
		// a message the user typed while Claude was still working
		at := mp(ev["attachment"])
		mode := str(at["commandMode"])
		if mode == "" {
			mode = "prompt"
		}
		if str(at["type"]) == "queued_command" && mode == "prompt" {
			var txt string
			switch p := at["prompt"].(type) {
			case string:
				txt = p
			case []any:
				var parts []string
				for _, x := range p {
					if xm := mp(x); xm != nil {
						parts = append(parts, str(xm["text"]))
					}
				}
				txt = strings.Join(parts, "\n")
			}
			if strings.TrimSpace(txt) != "" {
				ats := str(at["timestamp"])
				if ats == "" {
					ats = ts
				}
				out = append(out, event("user", ats, txt, attrs{{"kind", "queued"}}))
			}
		}
		return out
	}
	if t != "user" {
		return out
	}
	// who really sent this "user" line? (agent reports, task notifications, skill docs
	// and compaction summaries also arrive as user lines)
	origin := mp(ev["origin"])
	var a attrs
	switch {
	case str(origin["kind"]) == "peer":
		a = attrs{{"kind", "agent"}, {"from", str(origin["from"])}, {"name", str(origin["name"])}}
	case str(origin["kind"]) == "task-notification":
		a = attrs{{"kind", "task"}}
	case truthy(ev["isCompactSummary"]):
		a = attrs{{"kind", "compact"}}
	case truthy(ev["isMeta"]):
		a = attrs{{"kind", "meta"}}
	}
	if s, ok := content.(string); ok {
		if strings.TrimSpace(s) != "" {
			out = append(out, event("user", ts, s, a))
		}
		return out
	}
	var texts, imgs []string
	for _, c := range arr(content) {
		cm := mp(c)
		if cm == nil {
			continue
		}
		switch str(cm["type"]) {
		case "text":
			if strings.TrimSpace(str(cm["text"])) != "" {
				texts = append(texts, str(cm["text"]))
			}
		case "image":
			if src := mp(cm["source"]); src != nil {
				if u := saveB64(src); u != "" {
					imgs = append(imgs, u)
				}
			}
		case "tool_result":
			// screenshots returned by tools -> thumbnail row
			var urls []string
			for _, x := range arr(cm["content"]) {
				xm := mp(x)
				if xm != nil && str(xm["type"]) == "image" && mp(xm["source"]) != nil {
					if u := saveB64(mp(xm["source"])); u != "" {
						urls = append(urls, u)
					}
				}
			}
			if len(urls) > 0 {
				var md []string
				for _, u := range urls {
					md = append(md, imgMD(u, "screenshot"))
				}
				out = append(out, event("result", ts, strings.Join(md, "\n"), attrs{{"for", str(cm["tool_use_id"])}, {"img", len(urls)}}))
			}
			// results are mostly file dumps -> skipped. Kept: failures + question answers.
			tur := mp(ev["toolUseResult"])
			if truthy(cm["is_error"]) {
				txt := strings.TrimSpace(resultText(cm))
				if runeLen(txt) > 1500 {
					txt = runeCut(txt, 1500) + "\n…"
				}
				out = append(out, event("result", ts, fence("", txt), attrs{{"for", str(cm["tool_use_id"])}, {"err", 1}}))
			} else if tur != nil && truthy(tur["answers"]) {
				var lines []string
				switch ans := tur["answers"].(type) {
				case map[string]any:
					for _, k := range answerOrder(ans, tur) {
						lines = append(lines, "- "+k+": **"+str(ans[k])+"**")
					}
				case []any:
					for i, v := range ans {
						lines = append(lines, fmt.Sprintf("- %d: **%s**", i, str(v)))
					}
				}
				out = append(out, event("result", ts, "**Answer**\n\n"+strings.Join(lines, "\n"), attrs{{"for", str(cm["tool_use_id"])}, {"ans", 1}}))
			}
		}
	}
	if len(texts) > 0 || len(imgs) > 0 {
		body := strings.Join(texts, "\n\n")
		var names []string
		for _, m := range imgSrcRx.FindAllStringSubmatch(body, -1) {
			names = append(names, m[1])
		}
		if len(imgs) > 0 { // inline data wins; the "[Image: source: …]" line only names it
			body = strings.TrimSpace(imgSrcRx.ReplaceAllString(body, ""))
			var md []string
			for i, u := range imgs {
				label := "image"
				if i < len(names) {
					label = filepath.Base(strings.TrimSpace(names[i]))
				}
				md = append(md, imgMD(u, label))
			}
			if body != "" {
				body += "\n\n"
			}
			body += strings.Join(md, "\n")
		} else {
			body = imgSrcRx.ReplaceAllStringFunc(body, func(m string) string {
				p := imgSrcRx.FindStringSubmatch(m)[1]
				if r := imgMD(copyImage(p), filepath.Base(strings.TrimSpace(p))); r != "" {
					return r
				}
				return m
			})
		}
		out = append(out, event("user", ts, body, a))
	}
	return out
}

// answerOrder: answers in the order the questions were asked (Go maps have no order).
func answerOrder(ans map[string]any, tur map[string]any) []string {
	var out []string
	seen := map[string]bool{}
	for _, q := range arr(tur["questions"]) {
		k := str(mp(q)["question"])
		if _, ok := ans[k]; ok && !seen[k] {
			out = append(out, k)
			seen[k] = true
		}
	}
	for _, k := range sortedKeys(ans) {
		if !seen[k] {
			out = append(out, k)
		}
	}
	return out
}
