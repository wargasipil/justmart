package justdev

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"os"
	"os/exec"
	"sync"
	"time"
)

// PrefixWriter writes every line it is given as "[name] line" to Out. Several
// writers may share one Out (the mutex is shared through Lock) so lines of two
// processes never interleave mid-line.
type PrefixWriter struct {
	Prefix string
	Out    io.Writer
	Lock   *sync.Mutex
	buf    []byte
}

func (w *PrefixWriter) Write(p []byte) (int, error) {
	w.buf = append(w.buf, p...)
	for {
		i := bytes.IndexByte(w.buf, '\n')
		if i < 0 {
			break
		}
		w.emit(bytes.TrimRight(w.buf[:i], "\r"))
		w.buf = w.buf[i+1:]
	}
	return len(p), nil
}

// Flush writes a trailing partial line.
func (w *PrefixWriter) Flush() {
	if len(w.buf) > 0 {
		w.emit(w.buf)
		w.buf = nil
	}
}

func (w *PrefixWriter) emit(line []byte) {
	if w.Lock != nil {
		w.Lock.Lock()
		defer w.Lock.Unlock()
	}
	fmt.Fprintf(w.Out, "[%s] %s\n", w.Prefix, line)
}

// Proc is one long-running child of `justdev up`.
type Proc struct {
	Name string
	Dir  string
	Env  []string // full environment (nil = inherit)
	Cmd  string
	Args []string

	cmd  *exec.Cmd
	out  *PrefixWriter
	done chan struct{}
	err  error
}

// Start runs the process with its output prefixed by its name.
func (p *Proc) Start(ctx context.Context, out io.Writer, lock *sync.Mutex) error {
	c := exec.CommandContext(ctx, p.Cmd, p.Args...)
	c.Dir = p.Dir
	if p.Env != nil {
		c.Env = p.Env
	}
	killTree(c)
	c.WaitDelay = 10 * time.Second
	p.out = &PrefixWriter{Prefix: p.Name, Out: out, Lock: lock}
	c.Stdout, c.Stderr = p.out, p.out
	if err := c.Start(); err != nil {
		return fmt.Errorf("start %s: %w", p.Name, err)
	}
	p.cmd = c
	p.done = make(chan struct{})
	go func() {
		p.err = c.Wait()
		p.out.Flush()
		close(p.done)
	}()
	return nil
}

// Done is closed when the process has exited; Err is its exit error then.
func (p *Proc) Done() <-chan struct{} { return p.done }

// Err is the exit error (valid once Done is closed).
func (p *Proc) Err() error { return p.err }

// Stop kills the process tree (when still running) and waits for it.
func (p *Proc) Stop() {
	if p.cmd == nil || p.cmd.Process == nil {
		return
	}
	select {
	case <-p.done:
		return
	default:
	}
	if p.cmd.Cancel != nil {
		_ = p.cmd.Cancel()
	} else {
		_ = p.cmd.Process.Kill()
	}
	select {
	case <-p.done:
	case <-time.After(15 * time.Second):
	}
}

// Stdout is where `up` writes; a var so tests can capture it.
var Stdout io.Writer = os.Stdout
