// Command justdev is the Justmart developer CLI. Built on urfave/cli/v3 like
// cmd/server. Each subcommand lives in its own file; the logic sits in
// internal/justdev so it is unit-tested.
//
//	justdev build --commit v1.7.0          # the full release set of a tag
//	justdev build --commit HEAD --only server
//	justdev build --commit accounting --licensed
//	justdev up [--sqlite]                  # Postgres + backend + frontend_v2 on 127.0.0.1
//	justdev seed --type pharmacy|retail|restaurant [--size small|demo] [--db sqlite|pg]
//	justdev reset                          # wipe the DEV database and seed again
//	justdev gen                            # buf generate + wire, autocrlf churn put back
//	justdev test unit|pg|e2e|acceptance|all
//	justdev check                          # every gate a card must pass, one table
//	justdev down                           # stop the dev Postgres (compose down, never -v)
//	justdev manual-shots [--type pharmacy] # the user manual's screenshots, from demo shops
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
	return []*cli.Command{buildCmd, upCmd, seedCmd, resetCmd, genCmd, testCmd, checkCmd, downCmd, manualShotsCmd, faqShopCmd}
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
