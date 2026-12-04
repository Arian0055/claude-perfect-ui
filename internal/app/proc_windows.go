//go:build windows

package app

import (
	"os"
	"os/exec"
	"syscall"
)

// pidAlive on Windows: os.Kill(pid, 0) would stop the process, so ask the kernel instead.
func pidAlive(pid int) bool {
	if pid <= 0 {
		return false
	}
	const queryLimited = 0x1000 // PROCESS_QUERY_LIMITED_INFORMATION
	h, err := syscall.OpenProcess(queryLimited, false, uint32(pid))
	if err != nil {
		return false
	}
	defer syscall.CloseHandle(h)
	var code uint32
	if syscall.GetExitCodeProcess(h, &code) != nil {
		return false
	}
	return code == 259 // STILL_ACTIVE
}

// detach: no console window, own process group.
func detach(c *exec.Cmd) {
	c.SysProcAttr = &syscall.SysProcAttr{CreationFlags: 0x08000000 | 0x00000200, HideWindow: true} // CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP
}

func terminate(pid int) error {
	p, err := os.FindProcess(pid)
	if err != nil {
		return err
	}
	return p.Kill()
}
func kill(pid int) error { return terminate(pid) }

func birthTime(p string) float64 {
	st, err := os.Stat(p)
	if err != nil {
		return 0
	}
	if d, ok := st.Sys().(*syscall.Win32FileAttributeData); ok {
		return float64(d.CreationTime.Nanoseconds()) / 1e9
	}
	return float64(st.ModTime().UnixNano()) / 1e9
}

// interrupt: Windows has no SIGINT for a hidden child, so stop it.
func interrupt(pid int) error { return terminate(pid) }

// sigint: no Ctrl-C for another hidden process on Windows, so stop it.
func sigint(pid int) error { return terminate(pid) }
