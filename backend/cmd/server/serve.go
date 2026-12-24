package main

import (
	"context"
	"errors"
	"log/slog"
	"os"
	"os/exec"
	"os/signal"
	"syscall"

	"github.com/urfave/cli/v3"

	"github.com/justmart/backend/internal/server"
	"github.com/justmart/backend/internal/update"
	"github.com/justmart/backend/internal/upgrade"
	"github.com/justmart/backend/internal/web"
)

// serve is the default CLI action: boot and run the HTTP server (Connect API +
// embedded SPA). Construction is Wire's job (server.InitApp, generated in
// internal/server/wire_gen.go from the providers in providers.go); this only
// drives the lifecycle — one-off boot steps, then listen + drain.
//
// A boot stopped by the database upgrade exits with the upgrade's own code
// (upgrade.ExitNotApplied / ExitRestoreFailed). When the upgrade was not
// applied and the previous release is kept next to the binary (the portable
// layout), that release is put back and started in this one's place, so the
// shop keeps selling on its restored data.
func serve(ctx context.Context, cmd *cli.Command) error {
	app, cleanup, err := server.InitApp(
		server.ConfigPath(cmd.String("config")),
		server.BuildVersion(version),
		server.SPAHandler(web.Handler()),
		server.LegacySPAHandler(web.LegacyHandler()),
		server.ManualFS(web.ManualFS()),
	)
	if err != nil {
		if code := upgrade.ExitCodeOf(err); code != 1 {
			slog.Error("justmart stopped by the database upgrade", "error", err, "exit_code", code)
			if code == upgrade.ExitNotApplied {
				os.Exit(runPreviousRelease())
			}
			os.Exit(code)
		}
		return err
	}
	defer cleanup()

	if err := app.Boot(ctx); err != nil {
		return err
	}
	return app.Run(ctx)
}

// runPreviousRelease puts the previous release back (update.
// RollbackAfterFailedUpgrade) and runs it with this process's arguments,
// console and environment, returning its exit code. Without a previous
// release it returns upgrade.ExitNotApplied for the launcher to report.
func runPreviousRelease() int {
	exe, err := os.Executable()
	if err != nil {
		return upgrade.ExitNotApplied
	}
	prev, err := update.RollbackAfterFailedUpgrade(exe)
	if err != nil {
		if !errors.Is(err, update.ErrNoRollback) {
			slog.Error("could not put the previous release back", "error", err)
		}
		return upgrade.ExitNotApplied
	}
	slog.Warn("versi sebelumnya dipulihkan dan dijalankan; data tetap seperti sebelum pembaruan / "+
		"the previous release was put back and is starting; the data is as it was before the upgrade",
		"exe", prev, "failed_release", update.FailedName)
	child := exec.Command(prev, os.Args[1:]...)
	child.Stdin, child.Stdout, child.Stderr = os.Stdin, os.Stdout, os.Stderr
	child.Env = append(os.Environ(), update.RollbackEnv+"=1")
	// Ctrl+C reaches both processes on the console: this one only waits for
	// the child to shut down cleanly.
	signal.Ignore(os.Interrupt, syscall.SIGTERM)
	if err := child.Run(); err != nil {
		var ee *exec.ExitError
		if errors.As(err, &ee) {
			return ee.ExitCode()
		}
		slog.Error("could not start the previous release", "error", err)
		return upgrade.ExitNotApplied
	}
	return 0
}
