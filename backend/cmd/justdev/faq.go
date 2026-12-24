package main

import (
	"context"
	"os"

	"github.com/urfave/cli/v3"

	"github.com/justmart/backend/internal/justdev/faqshop"
)

// faqShopCmd serves the throwaway shop the FAQ tutorial videos are recorded
// against (docs/videos.md "FAQ tutorial videos"); `make faq-video` starts it
// through frontend_v2/playwright.faq.config.ts.
var faqShopCmd = &cli.Command{
	Name:  "faq-shop",
	Usage: "Serve a throwaway demo shop with frontend_v2 on 127.0.0.1 for the FAQ video recorders",
	Description: `Seeds a small demo shop (justdev seed --size small) in a fresh folder (never the
dev database), serves it with frontend_v2's build (frontend_v2/dist, build it
first) on 127.0.0.1:<port> and runs until stopped (Ctrl+C). Sign in over the
API as owner@dev.local / dev12345. No Cloudflare tunnel is configured and none
is switched off by environment, so Pengaturan > Akses jarak jauh reads as on a
fresh shop PC. --home must be empty or missing (the recorder config removes
its own folder first).`,
	Flags: []cli.Flag{
		verboseFlag,
		&cli.StringFlag{Name: "type", Value: "retail", Usage: "pharmacy or retail"},
		&cli.IntFlag{Name: "port", Value: faqshop.DefaultPort, Usage: "port on 127.0.0.1"},
		&cli.StringFlag{Name: "home", Usage: "folder for the shop (default a temp folder, removed on exit)"},
		&cli.StringFlag{Name: "dist", Usage: "frontend_v2 build to serve (default <repo>/frontend_v2/dist)"},
	},
	Action: func(ctx context.Context, cmd *cli.Command) error {
		root, err := repoRoot(ctx, runner(cmd))
		if err != nil {
			return err
		}
		return faqshop.Serve(ctx, faqshop.Options{
			Repo: root, Dist: cmd.String("dist"), Type: cmd.String("type"),
			Port: int(cmd.Int("port")), Home: cmd.String("home"), Out: os.Stdout,
		})
	},
}
