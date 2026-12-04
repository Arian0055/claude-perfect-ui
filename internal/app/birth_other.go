//go:build !darwin && !windows

package app

import "os"

// Linux has no cheap birth time in os.Stat: mtime is close enough for ordering agents.
func birthTime(p string) float64 {
	st, err := os.Stat(p)
	if err != nil {
		return 0
	}
	return float64(st.ModTime().UnixNano()) / 1e9
}
