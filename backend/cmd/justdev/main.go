// Command justdev is the Justmart developer CLI. Built on urfave/cli/v3 like
// cmd/server. Each subcommand lives in its own file; the logic sits in
// internal/justdev so it is unit-tested.
//
//	justdev build --commit v1.7.0          # the full release set of a tag
//	justdev build --commit HEAD --only server
//	justdev build --commit accounting --licensed
//
// Future commands (up, seed, reset, gen, test, check) are added to commands().
package main

import (
	"context"
	"fmt"
	"os"
	"os/signal"
	"syscall"

	"github.com/urfave/cli/v3"
)

func commands() []*cli.Command {
	return []*cli.Command{buildCmd}
}

func main() {
	// Ctrl+C cancels the context: running children are killed and the build's
	// deferred cleanup removes its temporary worktree before we exit.
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	cmd := &cli.Command{
		Name:     "justdev",
		Usage:    "Justmart developer CLI",
		Commands: commands(),
	}
	if err := cmd.Run(ctx, os.Args); err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		stop()
		os.Exit(1)
	}
}
