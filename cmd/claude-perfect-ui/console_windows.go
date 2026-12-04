//go:build windows

package main

import (
	"os"
	"syscall"
)

// The Windows build is a GUI program (-H windowsgui), so the background service shows
// no console window. When you run it by hand in a console, print there anyway.
func attachConsole() {
	if fi, err := os.Stdout.Stat(); err == nil && fi != nil {
		return // output already goes somewhere (a pipe or a file)
	}
	k := syscall.NewLazyDLL("kernel32.dll")
	if r, _, _ := k.NewProc("AttachConsole").Call(uintptr(^uint32(0))); r == 0 { // ATTACH_PARENT_PROCESS
		return
	}
	if f, err := os.OpenFile("CONOUT$", os.O_WRONLY, 0); err == nil {
		os.Stdout, os.Stderr = f, f
	}
}
