package app

import (
	"os"
	"syscall"
)

func birthTime(p string) float64 {
	st, err := os.Stat(p)
	if err != nil {
		return 0
	}
	if s, ok := st.Sys().(*syscall.Stat_t); ok {
		return float64(s.Birthtimespec.Sec) + float64(s.Birthtimespec.Nsec)/1e9
	}
	return float64(st.ModTime().UnixNano()) / 1e9
}
