package justdev

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"
	"time"
)

// Runner executes the build's child processes. Each call carries a step name so
// a failure reads "step \"npm run build\" failed" with the tail of its output,
// instead of a bare exit status. Verbose streams every child's output live.
type Runner struct {
	Out     io.Writer // progress + verbose output
	Verbose bool
}

// StepError is a failed child process.
type StepError struct {
	Step string
	Err  error
	Tail string
}

func (e *StepError) Error() string {
	msg := fmt.Sprintf("step %q failed: %v", e.Step, e.Err)
	if e.Tail != "" {
		msg += "\n--- last output of " + e.Step + " ---\n" + e.Tail
	}
	return msg
}

func (e *StepError) Unwrap() error { return e.Err }

func (r *Runner) Logf(format string, a ...any) {
	if r.Out != nil {
		fmt.Fprintf(r.Out, format+"\n", a...)
	}
}

func (r *Runner) Debugf(format string, a ...any) {
	if r.Verbose {
		r.Logf(format, a...)
	}
}

func (r *Runner) cmd(ctx context.Context, dir string, env []string, name string, args ...string) *exec.Cmd {
	c := exec.CommandContext(ctx, name, args...)
	c.Dir = dir
	c.Env = append(os.Environ(), env...)
	killTree(c)
	c.WaitDelay = 10 * time.Second
	return c
}

// Run runs a command, streaming its output when verbose.
func (r *Runner) Run(ctx context.Context, step, dir string, env []string, name string, args ...string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	r.Debugf("$ (%s) %s %s", dir, name, strings.Join(args, " "))
	c := r.cmd(ctx, dir, env, name, args...)
	var buf tailBuffer
	if r.Verbose && r.Out != nil {
		c.Stdout = io.MultiWriter(r.Out, &buf)
		c.Stderr = io.MultiWriter(r.Out, &buf)
	} else {
		c.Stdout, c.Stderr = &buf, &buf
	}
	if err := c.Run(); err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return &StepError{Step: step, Err: err, Tail: buf.Tail(40)}
	}
	return nil
}

// Output runs a command and returns its stdout (stderr goes to the error).
func (r *Runner) Output(ctx context.Context, step, dir string, env []string, name string, args ...string) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}
	r.Debugf("$ (%s) %s %s", dir, name, strings.Join(args, " "))
	c := r.cmd(ctx, dir, env, name, args...)
	var out, errb bytes.Buffer
	c.Stdout, c.Stderr = &out, &errb
	if err := c.Run(); err != nil {
		if ctx.Err() != nil {
			return "", ctx.Err()
		}
		return out.String(), &StepError{Step: step, Err: err, Tail: strings.TrimSpace(errb.String())}
	}
	return out.String(), nil
}

// tailBuffer keeps everything a child printed (builds are not chatty enough to
// matter) and hands back the last lines for an error message.
type tailBuffer struct{ b bytes.Buffer }

func (t *tailBuffer) Write(p []byte) (int, error) { return t.b.Write(p) }

func (t *tailBuffer) Tail(n int) string {
	lines := strings.Split(strings.TrimRight(strings.ReplaceAll(t.b.String(), "\r\n", "\n"), "\n"), "\n")
	if len(lines) > n {
		lines = lines[len(lines)-n:]
	}
	return strings.Join(lines, "\n")
}

var errMissingTool = errors.New("tool not found")

// lookTool finds an executable on PATH.
func lookTool(name string) (string, error) {
	p, err := exec.LookPath(name)
	if err != nil {
		return "", fmt.Errorf("%s: %w", name, errMissingTool)
	}
	return p, nil
}
