//go:build unix

package justdev

import (
	"os"
	"os/exec"
	"syscall"
)

// killTree starts the child in its own process group and kills the group on
// cancel, so npm's node/esbuild children stop with it.
func killTree(c *exec.Cmd) {
	c.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	c.Cancel = func() error {
		if c.Process == nil {
			return nil
		}
		return syscall.Kill(-c.Process.Pid, syscall.SIGKILL)
	}
}

// Link makes link point at the target folder.
func Link(target, link string) error { return os.Symlink(target, link) }

// Unlink removes the symlink, never what it points at.
func Unlink(link string) error {
	if _, err := os.Lstat(link); err != nil {
		return err
	}
	return os.Remove(link)
}
