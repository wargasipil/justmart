package main

import (
	"context"

	"github.com/urfave/cli/v3"

	"github.com/justmart/backend/internal/server"
	"github.com/justmart/backend/internal/web"
)

// serve is the default CLI action: boot and run the HTTP server (Connect API +
// embedded SPA). Construction is Wire's job (server.InitApp, generated in
// internal/server/wire_gen.go from the providers in providers.go); this only
// drives the lifecycle — one-off boot steps, then listen + drain.
func serve(ctx context.Context, cmd *cli.Command) error {
	app, cleanup, err := server.InitApp(
		server.ConfigPath(cmd.String("config")),
		server.BuildVersion(version),
		server.SPAHandler(web.Handler()),
	)
	if err != nil {
		return err
	}
	defer cleanup()

	if err := app.Boot(ctx); err != nil {
		return err
	}
	return app.Run(ctx)
}
