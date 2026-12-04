package app

import (
	"fmt"
	"strings"
)

// A small line diff (Myers) with git-style unified output, like Python's
// difflib.unified_diff(..., n=2) without the ---/+++ file headers.

type opcode struct {
	tag            byte // 'e' equal, 'r' replace, 'd' delete, 'i' insert
	i1, i2, j1, j2 int
}

// lineOps returns the edit script between a and b as opcodes.
func lineOps(a, b []string) []opcode {
	// common prefix / suffix first: cheap and keeps the core small
	pre := 0
	for pre < len(a) && pre < len(b) && a[pre] == b[pre] {
		pre++
	}
	suf := 0
	for suf < len(a)-pre && suf < len(b)-pre && a[len(a)-1-suf] == b[len(b)-1-suf] {
		suf++
	}
	ma, mb := a[pre:len(a)-suf], b[pre:len(b)-suf]

	// per-line marks for the middle part: which lines are kept
	keepA := make([]bool, len(ma))
	keepB := make([]bool, len(mb))
	if len(ma)+len(mb) <= 6000 {
		myersKeep(ma, mb, keepA, keepB)
	} // bigger: treat the middle as one replace (still correct, just coarse)

	var ops []opcode
	add := func(tag byte, i1, i2, j1, j2 int) {
		if i1 == i2 && j1 == j2 {
			return
		}
		if n := len(ops); n > 0 && ops[n-1].tag == tag && ops[n-1].i2 == i1 && ops[n-1].j2 == j1 {
			ops[n-1].i2, ops[n-1].j2 = i2, j2
			return
		}
		ops = append(ops, opcode{tag, i1, i2, j1, j2})
	}
	add('e', 0, pre, 0, pre)
	i, j := 0, 0
	for i < len(ma) || j < len(mb) {
		// a run of changes up to the next kept pair
		di, dj := i, j
		for di < len(ma) && !keepA[di] {
			di++
		}
		for dj < len(mb) && !keepB[dj] {
			dj++
		}
		switch {
		case di > i && dj > j:
			add('r', pre+i, pre+di, pre+j, pre+dj)
		case di > i:
			add('d', pre+i, pre+di, pre+j, pre+j)
		case dj > j:
			add('i', pre+i, pre+i, pre+j, pre+dj)
		}
		i, j = di, dj
		if i < len(ma) && j < len(mb) { // kept pair
			add('e', pre+i, pre+i+1, pre+j, pre+j+1)
			i++
			j++
		}
	}
	add('e', len(a)-suf, len(a), len(b)-suf, len(b))
	return ops
}

// myersKeep marks the lines of a longest common subsequence (Myers O(ND)).
func myersKeep(a, b []string, keepA, keepB []bool) {
	n, m := len(a), len(b)
	if n == 0 || m == 0 {
		return
	}
	max := n + m
	off := max
	v := make([]int, 2*max+2)
	var trace [][]int
	for d := 0; d <= max; d++ {
		snap := make([]int, len(v))
		copy(snap, v)
		trace = append(trace, snap)
		for k := -d; k <= d; k += 2 {
			var x int
			if k == -d || (k != d && v[off+k-1] < v[off+k+1]) {
				x = v[off+k+1]
			} else {
				x = v[off+k-1] + 1
			}
			y := x - k
			for x < n && y < m && a[x] == b[y] {
				x++
				y++
			}
			v[off+k] = x
			if x >= n && y >= m {
				// walk back through the trace
				for dd := d; dd > 0; dd-- {
					pv := trace[dd]
					kk := x - y
					var pk int
					if kk == -dd || (kk != dd && pv[off+kk-1] < pv[off+kk+1]) {
						pk = kk + 1
					} else {
						pk = kk - 1
					}
					px := pv[off+pk]
					py := px - pk
					for x > px && y > py {
						x--
						y--
						keepA[x], keepB[y] = true, true
					}
					x, y = px, py
				}
				for x > 0 && y > 0 {
					x--
					y--
					keepA[x], keepB[y] = true, true
				}
				return
			}
		}
	}
}

func fmtRange(start, stop int) string {
	beginning := start + 1
	length := stop - start
	if length == 1 {
		return fmt.Sprint(beginning)
	}
	if length == 0 {
		beginning--
	}
	return fmt.Sprintf("%d,%d", beginning, length)
}

// unifiedDiff = difflib.unified_diff(a, b, lineterm="", n) minus the file headers.
func unifiedDiff(a, b []string, n int) []string {
	codes := lineOps(a, b)
	if len(codes) == 0 {
		codes = []opcode{{'e', 0, 1, 0, 1}}
	}
	if c := &codes[0]; c.tag == 'e' {
		c.i1, c.j1 = maxInt(c.i1, c.i2-n), maxInt(c.j1, c.j2-n)
	}
	if c := &codes[len(codes)-1]; c.tag == 'e' {
		c.i2, c.j2 = minInt(c.i2, c.i1+n), minInt(c.j2, c.j1+n)
	}
	var groups [][]opcode
	var group []opcode
	for _, c := range codes {
		if c.tag == 'e' && c.i2-c.i1 > 2*n {
			group = append(group, opcode{'e', c.i1, minInt(c.i2, c.i1+n), c.j1, minInt(c.j2, c.j1+n)})
			groups = append(groups, group)
			group = nil
			c.i1, c.j1 = maxInt(c.i1, c.i2-n), maxInt(c.j1, c.j2-n)
		}
		group = append(group, c)
	}
	if len(group) > 0 && !(len(group) == 1 && group[0].tag == 'e') {
		groups = append(groups, group)
	}
	var out []string
	for _, g := range groups {
		if len(g) == 1 && g[0].tag == 'e' {
			continue
		}
		first, last := g[0], g[len(g)-1]
		out = append(out, fmt.Sprintf("@@ -%s +%s @@", fmtRange(first.i1, last.i2), fmtRange(first.j1, last.j2)))
		for _, c := range g {
			if c.tag == 'e' {
				for _, l := range a[c.i1:c.i2] {
					out = append(out, " "+l)
				}
				continue
			}
			if c.tag == 'r' || c.tag == 'd' {
				for _, l := range a[c.i1:c.i2] {
					out = append(out, "-"+l)
				}
			}
			if c.tag == 'r' || c.tag == 'i' {
				for _, l := range b[c.j1:c.j2] {
					out = append(out, "+"+l)
				}
			}
		}
	}
	return out
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}

func minInt(a, b int) int {
	if a < b {
		return a
	}
	return b
}

func fence(lang, body string) string {
	body = strings.TrimRight(body, "\n")
	if body == "" {
		return ""
	}
	return "```" + lang + "\n" + body + "\n```"
}

// diffBlock: old -> new as one ```diff block (- red, + green in the viewer).
func diffBlock(old, nw string) string {
	o, n := splitLines(old), splitLines(nw)
	if len(o) == 0 && nw != "" {
		return fence("diff", prefixLines(n, "+ "))
	}
	if len(n) == 0 && old != "" {
		return fence("diff", prefixLines(o, "- "))
	}
	lines := unifiedDiff(o, n, 2)
	if len(lines) == 0 {
		return fence("diff", prefixLines(n, " "))
	}
	return fence("diff", strings.Join(lines, "\n"))
}

func prefixLines(ls []string, p string) string {
	out := make([]string, len(ls))
	for i, l := range ls {
		out[i] = p + l
	}
	return strings.Join(out, "\n")
}
