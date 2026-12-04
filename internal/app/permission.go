package app

import (
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"
)

// ---------- permission prompts: read the iTerm2 screen, answer with one key ----------
// The transcript can't tell "tool is running" from "waiting for permission" (both are a
// tool_use with no tool_result yet), so we read the bottom of the terminal screen and
// look for Claude Code's dialog: "Do you want to …?" + "1. Yes / 2. … / 3. No" + "Esc to cancel".

const screenScript = `
on run argv
  set theTty to item 1 of argv
  if application "iTerm2" is not running then return "notfound"
  tell application "iTerm2"
    repeat with w in windows
      repeat with t in tabs of w
        repeat with s in sessions of t
          if tty of s is theTty then return "SCREEN:" & (text of s)
        end repeat
      end repeat
    end repeat
  end tell
  return "notfound"
end run
`

// keyScript sends keys as one write. Codes come from answerKeys (a fixed whitelist), never from the request.
const keyScript = `
on run argv
  set theTty to item 1 of argv
  set AppleScript's text item delimiters to ","
  set codes to text items of (item 2 of argv)
  set AppleScript's text item delimiters to ""
  if application "iTerm2" is not running then return "notfound"
  tell application "iTerm2"
    repeat with w in windows
      repeat with t in tabs of w
        repeat with s in sessions of t
          if tty of s is theTty then
            set str to ""
            repeat with c in codes
              set str to str & (ASCII character (c as integer))
            end repeat
            tell s to write text str newline NO
            return "ok"
          end if
        end repeat
      end repeat
    end repeat
  end tell
  return "notfound"
end run
`

const pasteScript = `
on run argv
  set theTty to item 1 of argv
  set esc to ASCII character 27
  if application "iTerm2" is not running then return "notfound"
  tell application "iTerm2"
    repeat with w in windows
      repeat with t in tabs of w
        repeat with s in sessions of t
          if tty of s is theTty then
            tell s to write text (esc & "[200~" & (item 2 of argv) & esc & "[201~") newline NO
            return "ok"
          end if
        end repeat
      end repeat
    end repeat
  end tell
  return "notfound"
end run
`

// answerKeys: keys the viewer may press. Names map to fixed byte codes; nothing else is ever typed
// except free text for a "Type something" / "Tell Claude what to change" option (a bracketed paste).
var answerKeys = func() map[string][]int {
	m := map[string][]int{"Enter": {13}, "Escape": {27}, "Tab": {9}, "Space": {32},
		"Up": {27, 91, 65}, "Down": {27, 91, 66}, "Right": {27, 91, 67}, "Left": {27, 91, 68}}
	for d := 1; d <= 9; d++ {
		m[strconv.Itoa(d)] = []int{48 + d}
	}
	return m
}()

var (
	optionRx   = regexp.MustCompile(`^\s*(❯\s*)?([1-9])\.\s+(.*\S)\s*$`)
	dialogFoot = regexp.MustCompile(`(?i)Esc to (cancel|exit|reject|go back)|Enter to (select|confirm|continue)|Space to select|` +
		`↑/↓ to navigate|Tab/Arrow keys|ctrl\+g to edit`)
	inputOpt   = regexp.MustCompile(`(?i)^(\[.\]\s*)?(Type something|Tell Claude what to change)`)
	solidRx    = regexp.MustCompile(`^\s*[─▔]{8,}\s*$`)
	anySepRx   = regexp.MustCompile(`^\s*[─╌▔━]{8,}(\s.*)?$`) // also "──── session-name ─"
	fullRuleRx = regexp.MustCompile(`^[─━]{20,}$`)
	emptyBoxRx = regexp.MustCompile(`^\s*[❯>]\s*$`)
	wide3Rx    = regexp.MustCompile(`\s{3,}`)
	boxRx      = regexp.MustCompile(`^\[(.)\]\s*(.*)$`)
	boxPrefRx  = regexp.MustCompile(`^\[.\]\s*`)
	tabMarkRx  = regexp.MustCompile(`[☐☒✔]\s`)
	askLabelRx = regexp.MustCompile(`^(Chat about this|Type something|Submit answers)`)
	planQRx    = regexp.MustCompile(`(?i)plan`)
	planLblRx  = regexp.MustCompile(`(?i)approve edits|keep planning`)
	previewRx  = regexp.MustCompile(`[│┌└├┐┘]|^Notes:`)
	denyRx     = regexp.MustCompile(`(?i)^(no\b|cancel\b)`)
	alwaysRx   = regexp.MustCompile(`(?i)^yes,`)
	planFileRx = regexp.MustCompile(`(~/\.claude/plans/[\p{L}\p{N}_.\-]+\.md)`)
)

func rstrip(s string) string { return strings.TrimRightFunc(s, unicode.IsSpace) }

// indent: leading whitespace width in characters.
func indent(s string) int { return runeLen(s) - runeLen(strings.TrimLeftFunc(s, unicode.IsSpace)) }

// normSpaces turns every Unicode space (NBSP, thin space, …) into " ", so the ASCII \s in
// the patterns behaves like Python's Unicode \s. Character counts stay the same.
func normSpaces(s string) string {
	return strings.Map(func(r rune) rune {
		if r != '\n' && r != '\t' && r != ' ' && unicode.IsSpace(r) {
			return ' '
		}
		return r
	}, s)
}

type piece struct {
	txt string
	ln  int
}

type optRow struct {
	n     int
	first piece
	more  []piece
	sel   bool
}

// planText: plan file named in the plan-approval footer (~/.claude/plans/<name>.md) -> its text.
func planText(lines []string) string {
	from := maxInt(0, len(lines)-6)
	for i := len(lines) - 1; i >= from; i-- {
		m := planFileRx.FindStringSubmatch(lines[i])
		if m == nil {
			continue
		}
		p := filepath.Join(Home, strings.TrimPrefix(m[1], "~/"))
		if !isFile(p) || !realUnder(p, PlansDir) {
			continue
		}
		f, err := os.Open(p)
		if err != nil {
			continue
		}
		buf := make([]byte, 24000)
		n, _ := readFull(f, buf)
		f.Close()
		return runeCut(strings.ToValidUTF8(string(buf[:n]), "�"), 6000)
	}
	return ""
}

// parsePermission: Claude Code dialog at the bottom of an iTerm2 screen dump, or nil when there is none.
// kind: permission (tool approval), plan (ExitPlanMode), ask (AskUserQuestion, incl. its review step),
// blocked (some other dialog we can see but not safely answer -> "Go to terminal").
func parsePermission(screen string) map[string]any {
	raw := strings.Split(strings.ReplaceAll(normSpaces(screen), "\r", ""), "\n")
	lines := make([]string, 0, len(raw))
	for _, l := range raw {
		lines = append(lines, rstrip(l))
	}
	for len(lines) > 0 && strings.TrimSpace(lines[len(lines)-1]) == "" {
		lines = lines[:len(lines)-1]
	}
	if len(lines) > 90 {
		lines = lines[len(lines)-90:]
	}
	if len(lines) == 0 {
		return nil
	}
	width := 0
	for _, l := range lines {
		if fullRuleRx.MatchString(l) && runeLen(l) > width {
			width = runeLen(l)
		}
	}
	if width == 0 {
		for _, l := range lines {
			width = maxInt(width, runeLen(l))
		}
	}
	blank := func(i int) bool { return strings.TrimSpace(lines[i]) == "" }
	var nonblank []int
	for i := range lines {
		if !blank(i) {
			nonblank = append(nonblank, i)
		}
	}
	lastN := func(n int) []int { return nonblank[maxInt(0, len(nonblank)-n):] }
	// the empty prompt box near the bottom = Claude is not showing a dialog (idle or working)
	for _, i := range lastN(8) {
		if emptyBoxRx.MatchString(lines[i]) {
			return nil
		}
	}
	var tailTxt []string
	for _, i := range lastN(12) {
		tailTxt = append(tailTxt, strings.TrimSpace(lines[i]))
	}
	looksDialog := false
	for _, i := range lastN(4) {
		if dialogFoot.MatchString(lines[i]) {
			looksDialog = true
		}
	}
	blocked := func() map[string]any {
		if !looksDialog {
			return nil
		}
		return withSig(map[string]any{"pending": true, "kind": "blocked", "tool": "", "question": "",
			"detail": runeCut(strings.Join(tailTxt, "\n"), 1500), "options": []map[string]any{}, "hint": ""})
	}
	join := func(parts []piece) string { // a line cut at the screen edge continues mid-word
		var b strings.Builder
		for k, p := range parts {
			if k > 0 && parts[k-1].ln < width-1 {
				b.WriteByte(' ')
			}
			b.WriteString(p.txt)
		}
		return b.String()
	}
	strip := func(i int) piece { return piece{strings.TrimSpace(lines[i]), runeLen(lines[i])} }

	var optLines []int
	for _, i := range nonblank {
		if optionRx.MatchString(lines[i]) {
			optLines = append(optLines, i)
		}
	}
	if len(optLines) == 0 {
		return blocked()
	}
	last := optLines[len(optLines)-1]
	lm := optionRx.FindStringSubmatchIndex(lines[last])
	col := utf8.RuneCountInString(lines[last][:lm[4]])
	var after, foot []int
	inFoot := map[int]bool{}
	for _, i := range nonblank {
		if i > last && !anySepRx.MatchString(lines[i]) {
			after = append(after, i)
			if indent(lines[i]) <= col {
				foot = append(foot, i)
				inFoot[i] = true
			}
		}
	}
	if len(foot) > 3 {
		return blocked()
	}
	if len(after) > 0 && len(foot) > 0 {
		for _, i := range after {
			if i > foot[0] && indent(lines[i]) > col {
				return blocked()
			}
		}
	}
	// walk up from the last option: options count down to 1, wrapped/description lines sit deeper than col
	var opts []optRow
	var cont []piece
	for _, i := range after {
		if !inFoot[i] {
			cont = append(cont, strip(i))
		}
	}
	expect, _ := strconv.Atoi(lines[last][lm[4]:lm[5]])
	qEnd := -1
	for i := last; i >= 0; i-- {
		l := lines[i]
		if m := optionRx.FindStringSubmatchIndex(l); m != nil {
			n, _ := strconv.Atoi(l[m[4]:m[5]])
			if n == expect && utf8.RuneCountInString(l[:m[4]]) == col {
				g3 := l[m[6]:m[7]]
				lab := wide3Rx.Split(g3, 2)[0] // preview layout: the preview box starts after the label
				ln := 0
				if lab == g3 {
					ln = runeLen(l)
				}
				opts = append([]optRow{{expect, piece{lab, ln}, cont, m[2] >= 0}}, opts...)
				cont, expect = nil, expect-1
				if expect == 0 {
					qEnd = i
					break
				}
				continue
			}
		}
		if blank(i) || anySepRx.MatchString(l) {
			continue
		}
		if indent(l) > col {
			cont = append([]piece{strip(i)}, cont...)
			if len(cont) > 8 {
				break
			}
			continue
		}
		break
	}
	if qEnd < 0 {
		return blocked()
	}
	// question: the text lines right above option 1
	var qs []piece
	qFirst := qEnd
	for i := qEnd - 1; i > maxInt(-1, qEnd-8); i-- {
		if blank(i) && len(qs) == 0 {
			continue // blank line(s) between question and options
		}
		if blank(i) || anySepRx.MatchString(lines[i]) {
			break
		}
		qs = append([]piece{strip(i)}, qs...)
		qFirst = i
	}
	question := join(qs)
	if !strings.Contains(question, "?") {
		return blocked()
	}
	qTop := qEnd
	if len(qs) > 0 {
		qTop = qFirst
	}
	labels := make([]string, len(opts))
	for k, o := range opts {
		labels[k] = o.first.txt
	}
	tabsLine := ""
	for i := qTop - 1; i > maxInt(-1, qTop-4); i-- {
		if tabMarkRx.MatchString(lines[i]) {
			tabsLine = strings.TrimSpace(lines[i])
			break
		}
	}
	isAsk := tabsLine != ""
	isPlan, multi := planQRx.MatchString(question), false
	for _, x := range labels {
		isAsk = isAsk || askLabelRx.MatchString(x)
		isPlan = isPlan || planLblRx.MatchString(x)
		multi = multi || boxPrefRx.MatchString(x)
	}
	kind := "permission"
	if isAsk {
		kind = "ask"
	} else if isPlan {
		kind = "plan"
	}
	outOpts := []map[string]any{}
	for k, o := range opts {
		lab := labels[k]
		var checked *bool
		if mm := boxRx.FindStringSubmatch(lab); mm != nil {
			c := mm[1] != " "
			checked, lab = &c, mm[2]
		}
		desc := ""
		if kind == "ask" || kind == "plan" {
			var ds []string
			for _, p := range o.more {
				if p.txt != "Submit" && !previewRx.MatchString(p.txt) { // skip preview box
					ds = append(ds, p.txt)
				}
			}
			desc = strings.Join(ds, " ")
		} else {
			lab = join(append([]piece{o.first}, o.more...)) // permission: wrapped label
		}
		lab = boxPrefRx.ReplaceAllString(lab, "")
		ok := "allow"
		switch {
		case inputOpt.MatchString(lab):
			ok = "input"
		case strings.HasPrefix(lab, "Chat about this"):
			ok = "chat"
		case denyRx.MatchString(lab):
			ok = "deny"
		case alwaysRx.MatchString(lab):
			ok = "always"
		}
		e := map[string]any{"n": o.n, "label": runeCut(lab, 300), "desc": runeCut(desc, 300), "sel": o.sel, "kind": ok}
		if checked != nil {
			e["checked"] = *checked
		}
		outOpts = append(outOpts, e)
	}
	tool, detail := "", []string{}
	if kind == "ask" { // review step: "● question / → answer" lines above the question
		for i := qTop - 1; i > maxInt(-1, qTop-40); i-- {
			if tabMarkRx.MatchString(lines[i]) {
				for j := i + 1; j < qTop; j++ {
					if s := strings.TrimSpace(lines[j]); s != "" && s != "Review your answers" {
						detail = append(detail, s)
					}
				}
				break
			}
		}
	}
	if kind == "permission" { // tool header + detail between the top border and the question
		for i := qTop - 1; i > maxInt(-1, qTop-50); i-- {
			if !solidRx.MatchString(lines[i]) {
				continue
			}
			var body []string
			for _, l := range lines[i+1 : qTop] {
				if strings.TrimSpace(l) != "" {
					body = append(body, l)
				}
			}
			if len(body) > 0 {
				tool = strings.TrimSpace(body[0])
				skip := false
				for _, l := range body[1:] {
					s := strings.TrimSpace(l)
					if anySepRx.MatchString(l) {
						continue
					}
					if strings.HasPrefix(s, "Tip:") {
						skip = true // a wrapped tip goes on with lower-case lines
						continue
					}
					if r, _ := utf8.DecodeRuneInString(s); skip && unicode.IsLower(r) {
						continue
					}
					skip = false
					detail = append(detail, strings.TrimPrefix(l, " "))
				}
			}
			break
		}
	}
	var hint []string
	for _, i := range foot {
		hint = append(hint, strings.TrimSpace(lines[i]))
	}
	out := map[string]any{"pending": true, "kind": kind, "tool": runeCut(tool, 80), "question": runeCut(question, 400),
		"detail": runeCut(strings.Join(detail, "\n"), 3000), "options": outOpts, "multi": multi,
		"tabs": runeCut(tabsLine, 200), "hint": runeCut(strings.Join(hint, " "), 300)}
	if kind == "plan" {
		out["plan"] = planText(lines)
	}
	if kind == "ask" {
		review := false
		for _, o := range outOpts {
			review = review || o["label"] == "Submit answers"
		}
		out["notes"] = strings.Contains(out["hint"].(string), "n to add notes") // preview layout: notes per question
		out["review"] = review
		out["hasSubmit"] = strings.Contains(tabsLine, "Submit")
		out["steps"] = tabSteps(tabsLine)
	}
	return withSig(out)
}

// tabSteps: "☐ Topic  ☒ Other  ✔ Submit →" -> [{label, done}] for the ☐ / ☒ items.
func tabSteps(s string) []map[string]any {
	steps := []map[string]any{}
	rs := []rune(s)
	for i := 0; i < len(rs); i++ {
		if rs[i] != '☐' && rs[i] != '☒' {
			continue
		}
		j := i + 1
		for j < len(rs) && unicode.IsSpace(rs[j]) {
			j++
		}
		if j == i+1 || j >= len(rs) {
			continue
		}
		k := j + 1
		for k < len(rs) && !strings.ContainsRune("☐☒✔→", rs[k]) {
			k++
		}
		lab := rstrip(string(rs[j:k]))
		if lab != "" {
			steps = append(steps, map[string]any{"label": lab, "done": rs[i] == '☒'})
		}
		i = k - 1
	}
	return steps
}

// withSig adds a short hash of what the dialog shows, so an answer only goes to the same dialog.
func withSig(d map[string]any) map[string]any {
	var opts [][2]any
	if os, ok := d["options"].([]map[string]any); ok {
		for _, o := range os {
			opts = append(opts, [2]any{o["label"], o["checked"]})
		}
	}
	b, _ := json.Marshal([]any{d["kind"], d["tool"], d["question"], d["detail"], opts})
	h := sha1.Sum(b)
	d["sig"] = hex.EncodeToString(h[:])[:16]
	return d
}

// pendingTool: the AskUserQuestion / ExitPlanMode call still waiting (tool_use with no
// tool_result yet), from the tail of the session transcript -> {"name", "input"} or nil.
func pendingTool(sid string) map[string]any {
	p := transcriptFor(sid)
	if p == "" {
		return nil
	}
	tail, err := readTail(p, 600_000)
	if err != nil {
		return nil
	}
	var uses []map[string]any
	done := map[string]bool{}
	for _, line := range strings.Split(strings.ToValidUTF8(string(tail), "�"), "\n") {
		if !strings.Contains(line, `"tool_use`) && !strings.Contains(line, `"tool_result`) {
			continue
		}
		e, ok := decodeJSON([]byte(line))
		if !ok {
			continue
		}
		for _, c := range arr(mp(e["message"])["content"]) {
			b := mp(c)
			switch str(b["type"]) {
			case "tool_use":
				uses = append(uses, b)
			case "tool_result":
				done[str(b["tool_use_id"])] = true
			}
		}
	}
	for i := len(uses) - 1; i >= 0; i-- {
		c := uses[i]
		if n := str(c["name"]); !done[str(c["id"])] && (n == "AskUserQuestion" || n == "ExitPlanMode") {
			in := mp(c["input"])
			if in == nil {
				in = map[string]any{}
			}
			return map[string]any{"name": n, "input": in}
		}
	}
	return nil
}

type permEntry struct {
	t   time.Time
	res map[string]any
}

var (
	permMu    sync.Mutex // one osascript at a time
	permCache = map[string]permEntry{}
	permCMu   sync.Mutex
)

func permCached(sid string) map[string]any {
	permCMu.Lock()
	defer permCMu.Unlock()
	if c, ok := permCache[sid]; ok && time.Since(c.t) < 800*time.Millisecond {
		return c.res
	}
	return nil
}

func permForget(sid string) {
	permCMu.Lock()
	delete(permCache, sid)
	permCMu.Unlock()
}

// sessionPermission: pending dialog of a live session (cached ~0.8 s; one osascript at a time).
func sessionPermission(sid string, fresh bool) map[string]any {
	if !sid36Rx.MatchString(sid) {
		return map[string]any{"pending": false, "error": "bad session"}
	}
	if !fresh {
		if c := permCached(sid); c != nil {
			return c
		}
	}
	permMu.Lock()
	defer permMu.Unlock()
	if !fresh {
		if c := permCached(sid); c != nil {
			return c
		}
	}
	tty := ""
	if IsMac {
		tty = sessionTty(sid)
	}
	res := map[string]any{"pending": false, "terminal": tty != ""}
	if tty != "" {
		out, _, err := osascript(screenScript, 15*time.Second, tty)
		switch {
		case strings.HasPrefix(out, "SCREEN:"):
			if p := parsePermission(out[7:]); p != nil {
				res = p
			}
			res["terminal"] = true
			if res["pending"] == true {
				if k := res["kind"]; k == "ask" || k == "plan" || k == "blocked" {
					if pt := pendingTool(sid); pt != nil {
						res["toolCall"] = pt
					}
				}
			}
		case err != nil && out == "":
			res["error"] = "osascript: " + runeCut(err.Error(), 120)
		default:
			res["iterm"] = false
		}
	}
	permCMu.Lock()
	if len(permCache) > 200 {
		permCache = map[string]permEntry{}
	}
	permCache[sid] = permEntry{time.Now(), res}
	permCMu.Unlock()
	return res
}

func sendKeys(tty string, codes []int) (string, string) {
	s := make([]string, len(codes))
	for i, c := range codes {
		s[i] = strconv.Itoa(c)
	}
	out, er, _ := osascript(keyScript, 8*time.Second, tty, strings.Join(s, ","))
	return out, er
}

func pasteText(tty, text string) (string, string) {
	out, er, _ := osascript(pasteScript, 10*time.Second, tty, text)
	return out, er
}

func keyResult(res, er string) (bool, string, int) {
	if res == "ok" {
		return true, "", 200
	}
	if res == "notfound" {
		return false, "not_iterm", 409
	}
	msg := er
	if msg == "" {
		msg = res
	}
	if msg == "" {
		msg = "failed"
	}
	return false, runeCut(msg, 200), 500
}

func anyInt(v any) (int, bool) {
	switch x := v.(type) {
	case nil:
		return 0, true
	case string:
		n, err := strconv.Atoi(strings.TrimSpace(x))
		return n, err == nil
	case bool:
		if x {
			return 1, true
		}
		return 0, true
	}
	if f, ok := toFloat(v); ok {
		return int(f), true
	}
	return 0, false
}

// answerPermission presses whitelisted keys in the session's terminal, only while the same dialog
// is still open. keys: answerKeys names (max 12). text: only with one digit key that picks an input option.
func answerPermission(sid string, keysAny any, sig, text, op string, index any, note string) (bool, string, int) {
	if !sid36Rx.MatchString(sid) {
		return false, "bad session", 400
	}
	if op == "choose" { // AskUserQuestion: pick option index (+ optional note)
		return chooseOption(sid, sig, index, note)
	}
	var keys []string
	switch k := keysAny.(type) {
	case string:
		keys = []string{k}
	case []any:
		for _, x := range k {
			s, ok := x.(string)
			if !ok {
				return false, "key not allowed", 400
			}
			keys = append(keys, s)
		}
	}
	if len(keys) < 1 || len(keys) > 12 {
		return false, "key not allowed", 400
	}
	for _, k := range keys {
		if _, ok := answerKeys[k]; !ok {
			return false, "key not allowed", 400
		}
	}
	cur := sessionPermission(sid, true)
	if cur["pending"] != true {
		return false, "no_prompt", 409
	}
	if sig == "" || cur["sig"] != sig {
		return false, "prompt_changed", 409
	}
	opts, _ := cur["options"].([]map[string]any)
	for _, k := range keys {
		if n, err := strconv.Atoi(k); err == nil && n > len(opts) {
			return false, "no such option", 400
		}
	}
	text = runeCut(cleanPrompt(text), 4000)
	if text != "" {
		var opt map[string]any
		for _, o := range opts {
			if len(keys) == 1 && keys[0] == strconv.Itoa(o["n"].(int)) {
				opt = o
				break
			}
		}
		if opt == nil || opt["kind"] != "input" {
			return false, "text only for a type-your-own option", 400
		}
	}
	tty := sessionTty(sid)
	if tty == "" {
		return false, "no_terminal", 409
	}
	var codes []int
	for _, k := range keys {
		codes = append(codes, answerKeys[k]...)
	}
	res, er := sendKeys(tty, codes)
	if res == "ok" && text != "" {
		time.Sleep(500 * time.Millisecond) // the option turns into a text field
		if res, er = pasteText(tty, text); res == "ok" {
			time.Sleep(300 * time.Millisecond)
			res, er = sendKeys(tty, answerKeys["Enter"])
		}
	}
	permForget(sid)
	return keyResult(res, er)
}

// chooseOption moves the terminal highlight from the current ❯ row to option index and presses
// Enter. With a note (preview-style questions only): then ← back to that question, n, paste the
// note, Enter. A note typed before the option is picked is saved as "(no option selected)".
func chooseOption(sid, sig string, indexAny any, note string) (bool, string, int) {
	cur := sessionPermission(sid, true)
	if cur["pending"] != true || cur["kind"] != "ask" {
		return false, "no_prompt", 409
	}
	if sig == "" || cur["sig"] != sig {
		return false, "prompt_changed", 409
	}
	opts, _ := cur["options"].([]map[string]any)
	index, ok := anyInt(indexAny)
	if !ok {
		return false, "no such option", 400
	}
	found, sel := false, 0
	for _, o := range opts {
		n := o["n"].(int)
		found = found || n == index
		if sel == 0 && o["sel"] == true {
			sel = n
		}
	}
	if sel == 0 {
		sel = 1
	}
	if !found {
		return false, "no such option", 400
	}
	note = runeCut(strings.ReplaceAll(cleanPrompt(note), "\n", " "), 2000)
	if note != "" && !(cur["notes"] == true && cur["hasSubmit"] == true) {
		return false, "notes not available here", 400
	}
	tty := sessionTty(sid)
	if tty == "" {
		return false, "no_terminal", 409
	}
	step := answerKeys["Up"]
	if index > sel {
		step = answerKeys["Down"]
	}
	var move []int
	for i := 0; i < absInt(index-sel); i++ {
		move = append(move, step...)
	}
	res, er := sendKeys(tty, append(move, answerKeys["Enter"]...))
	if res == "ok" && note != "" {
		time.Sleep(800 * time.Millisecond)
		res, er = sendKeys(tty, answerKeys["Left"])
		time.Sleep(600 * time.Millisecond)
		if res == "ok" {
			res, er = sendKeys(tty, []int{110}) // "n" = add notes
			time.Sleep(500 * time.Millisecond)
		}
		if res == "ok" {
			res, er = pasteText(tty, note)
			time.Sleep(400 * time.Millisecond)
		}
		if res == "ok" {
			res, er = sendKeys(tty, answerKeys["Enter"])
		}
	}
	permForget(sid)
	return keyResult(res, er)
}

func absInt(n int) int {
	if n < 0 {
		return -n
	}
	return n
}
