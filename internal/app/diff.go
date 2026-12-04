package app

import (
	"fmt"
	"sort"
	"strings"
)

// A line diff with git-style unified output, like Python's
// difflib.unified_diff(..., n=2) without the ---/+++ file headers.

type opcode struct {
	tag            byte // 'e' equal, 'r' replace, 'd' delete, 'i' insert
	i1, i2, j1, j2 int
}

// lineOps returns the edit script between a and b as opcodes. It is a port of Python's
// difflib.SequenceMatcher (isjunk=None, autojunk=True), so diffs look exactly the same.
func lineOps(a, b []string) []opcode {
	// b2j: line -> positions in b. autojunk: in long inputs, very common lines are "popular"
	// and never start a match (they can still extend one).
	b2j := map[string][]int{}
	for j, l := range b {
		b2j[l] = append(b2j[l], j)
	}
	if n := len(b); n >= 200 {
		ntest := n/100 + 1
		for l, idx := range b2j {
			if len(idx) > ntest {
				delete(b2j, l)
			}
		}
	}
	longest := func(alo, ahi, blo, bhi int) (int, int, int) {
		bi, bj, bs := alo, blo, 0
		j2len := map[int]int{}
		for i := alo; i < ahi; i++ {
			nj := map[int]int{}
			for _, j := range b2j[a[i]] {
				if j < blo {
					continue
				}
				if j >= bhi {
					break
				}
				k := j2len[j-1] + 1
				nj[j] = k
				if k > bs {
					bi, bj, bs = i-k+1, j-k+1, k
				}
			}
			j2len = nj
		}
		for bi > alo && bj > blo && a[bi-1] == b[bj-1] {
			bi, bj, bs = bi-1, bj-1, bs+1
		}
		for bi+bs < ahi && bj+bs < bhi && a[bi+bs] == b[bj+bs] {
			bs++
		}
		return bi, bj, bs
	}
	type blk struct{ i, j, k int }
	var blocks []blk
	queue := [][4]int{{0, len(a), 0, len(b)}}
	for len(queue) > 0 {
		q := queue[len(queue)-1]
		queue = queue[:len(queue)-1]
		i, j, k := longest(q[0], q[1], q[2], q[3])
		if k == 0 {
			continue
		}
		blocks = append(blocks, blk{i, j, k})
		if q[0] < i && q[2] < j {
			queue = append(queue, [4]int{q[0], i, q[2], j})
		}
		if i+k < q[1] && j+k < q[3] {
			queue = append(queue, [4]int{i + k, q[1], j + k, q[3]})
		}
	}
	sort.Slice(blocks, func(x, y int) bool {
		if blocks[x].i != blocks[y].i {
			return blocks[x].i < blocks[y].i
		}
		if blocks[x].j != blocks[y].j {
			return blocks[x].j < blocks[y].j
		}
		return blocks[x].k < blocks[y].k
	})
	var merged []blk
	c := blk{}
	for _, m := range blocks {
		if c.i+c.k == m.i && c.j+c.k == m.j {
			c.k += m.k
			continue
		}
		if c.k > 0 {
			merged = append(merged, c)
		}
		c = m
	}
	if c.k > 0 {
		merged = append(merged, c)
	}
	merged = append(merged, blk{len(a), len(b), 0})
	var ops []opcode
	i, j := 0, 0
	for _, m := range merged {
		switch {
		case i < m.i && j < m.j:
			ops = append(ops, opcode{'r', i, m.i, j, m.j})
		case i < m.i:
			ops = append(ops, opcode{'d', i, m.i, j, m.j})
		case j < m.j:
			ops = append(ops, opcode{'i', i, m.i, j, m.j})
		}
		i, j = m.i+m.k, m.j+m.k
		if m.k > 0 {
			ops = append(ops, opcode{'e', m.i, i, m.j, j})
		}
	}
	return ops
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
