package main

import (
	"context"
	"fmt"
	"os"
	"strings"

	"github.com/urfave/cli/v3"

	"github.com/justmart/backend/internal/justdev/manualshots"
)

// manualShotsCmd takes the user manual's screenshots from the real app
// (docs/manual.md "Screenshots").
var manualShotsCmd = &cli.Command{
	Name:  "manual-shots",
	Usage: "Take the user manual's screenshots from demo pharmacy and retail shops (WebP, 1280 + 390 px)",
	Description: `For each type a throwaway demo shop is seeded (justdev seed --size small, in a
temp folder: never the dev database), served with frontend_v2's build
(frontend_v2/dist, build it first) on 127.0.0.1, and every named screen is opened
in headless Chrome (san_e2e's) at 1280 and 390 px. Animations are switched off
and the page settles before each shot. Files:
user_manual/public/shots/<pharmacy|retail>/<name>-<1280|390>.webp, the names the
MDX pages use (<Shot name="kasir-bayar" />).`,
	Flags: []cli.Flag{
		verboseFlag,
		&cli.StringFlag{Name: "type", Usage: "pharmacy, retail or both (comma separated; default both)"},
		&cli.StringFlag{Name: "only", Usage: "shot names, comma separated (default every shot)"},
		&cli.StringFlag{Name: "dist", Usage: "frontend_v2 build to serve (default <repo>/frontend_v2/dist)"},
	},
	Action: func(ctx context.Context, cmd *cli.Command) error {
		r := runner(cmd)
		root, err := repoRoot(ctx, r)
		if err != nil {
			return err
		}
		o := manualshots.Options{Repo: root, Dist: cmd.String("dist"), Out: os.Stdout}
		if v := cmd.String("type"); v != "" {
			o.Types = split(v)
		}
		if v := cmd.String("only"); v != "" {
			o.Only = split(v)
		}
		if err := manualshots.Run(ctx, o); err != nil {
			return err
		}
		fmt.Println("\nmanual-shots: done. Rebuild the manual (cd user_manual && npm run build) to see them.")
		return nil
	},
}

func split(v string) []string {
	var out []string
	for _, s := range strings.Split(v, ",") {
		if s = strings.TrimSpace(s); s != "" {
			out = append(out, s)
		}
	}
	return out
}
