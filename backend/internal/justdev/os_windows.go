//go:build windows

package justdev

import (
	"fmt"
	"os"
	"os/exec"
	"strconv"
)

// killTree makes cancelling a child stop its whole process tree: npm.cmd starts
// node, which starts esbuild/vite, and killing only the cmd.exe at the top
// leaves the rest holding files in the worktree we are about to delete.
func killTree(c *exec.Cmd) {
	c.Cancel = func() error {
		if c.Process == nil {
			return nil
		}
		k := exec.Command("taskkill", "/T", "/F", "/PID", strconv.Itoa(c.Process.Pid))
		if err := k.Run(); err != nil {
			return c.Process.Kill()
		}
		return nil
	}
}

// Link makes link point at the target folder. A directory junction, not a
// symlink: junctions need no admin rights or Developer Mode on Windows.
func Link(target, link string) error {
	out, err := exec.Command("cmd", "/c", "mklink", "/J", link, target).CombinedOutput()
	if err != nil {
		return fmt.Errorf("mklink /J %s %s: %v: %s", link, target, err, out)
	}
	return nil
}

// Unlink removes a junction without touching what it points at
// (RemoveDirectory on a reparse point deletes the link only).
func Unlink(link string) error {
	if _, err := os.Lstat(link); err != nil {
		return err
	}
	return os.Remove(link)
}
