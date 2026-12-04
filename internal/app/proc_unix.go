//go:build !windows

package app

import (
	"os/exec"
	"syscall"
)

// pidAlive: is the process still running? (EPERM = alive, owned by someone else)
func pidAlive(pid int) bool {
	if pid <= 0 {
		return false
	}
	err := syscall.Kill(pid, 0)
	return err == nil || err == syscall.EPERM
}

// detach starts a child in its own session, so it outlives us and gets no terminal signals.
func detach(c *exec.Cmd) { c.SysProcAttr = &syscall.SysProcAttr{Setsid: true} }

func terminate(pid int) error { return syscall.Kill(pid, syscall.SIGTERM) }
func kill(pid int) error      { return syscall.Kill(pid, syscall.SIGKILL) }

// interrupt sends Ctrl-C (SIGINT) to a detached child's whole process group.
func interrupt(pid int) error { return syscall.Kill(-pid, syscall.SIGINT) }

// sigint sends Ctrl-C to one process.
func sigint(pid int) error { return syscall.Kill(pid, syscall.SIGINT) }
