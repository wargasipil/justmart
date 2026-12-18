package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"
	"text/tabwriter"

	"github.com/urfave/cli/v3"

	"github.com/justmart/backend/internal/justdev"
	"github.com/justmart/backend/internal/justdev/devshop"
)

// The daily commands: up, seed, reset, gen, test, check. They all work on the
// DEV environment (<repo>/.justdev, or --home / JUSTDEV_HOME): its own config,
// SQLite file and Postgres database (justmart_dev), never the repo's
// config.yaml, justmart.db or the `justmart` database.

var homeFlag = &cli.StringFlag{Name: "home", Usage: "dev environment folder (default <repo>/.justdev, or $JUSTDEV_HOME)"}
var verboseFlag = &cli.BoolFlag{Name: "verbose", Aliases: []string{"v"}, Usage: "show every command and its output"}

func runner(cmd *cli.Command) *justdev.Runner {
	return &justdev.Runner{Out: os.Stdout, Verbose: cmd.Bool("verbose")}
}

func repoRoot(ctx context.Context, r *justdev.Runner) (string, error) {
	wd, err := os.Getwd()
	if err != nil {
		return "", err
	}
	root, err := justdev.Toplevel(ctx, r, wd)
	if err != nil {
		return "", fmt.Errorf("run justdev inside the Justmart checkout: %w", err)
	}
	return root, nil
}

func devEnv(ctx context.Context, cmd *cli.Command) (*justdev.DevEnv, *justdev.Runner, error) {
	r := runner(cmd)
	root, err := repoRoot(ctx, r)
	if err != nil {
		return nil, nil, err
	}
	e, err := justdev.OpenDevEnv(root, cmd.String("home"))
	return e, r, err
}

var upCmd = &cli.Command{
	Name:  "up",
	Usage: "Run the dev stack: Postgres (docker compose), the backend and the frontend_v2 dev server",
	Description: `Everything on 127.0.0.1, logs prefixed [api] / [web] (docker's own lines are
plain). Ctrl+C stops all of it and runs ` + "`docker compose down`" + ` (never -v: the
volume holds dev data), then checks no justmart container is left.

The backend runs on the dev config (<home>/config.yaml): database justmart_dev on
the compose cluster, or with --sqlite <home>/data/justmart.db and no Docker.
Seed it with ` + "`justdev seed`" + `.`,
	Flags: []cli.Flag{
		homeFlag, verboseFlag,
		&cli.BoolFlag{Name: "sqlite", Usage: "run on the dev SQLite file, no Docker"},
		&cli.IntFlag{Name: "api-port", Usage: "backend port (default 8091)"},
		&cli.IntFlag{Name: "web-port", Value: justdev.DefaultWebPort, Usage: "frontend_v2 vite port"},
		&cli.BoolFlag{Name: "no-web", Usage: "backend only"},
		&cli.BoolFlag{Name: "install", Usage: "run `npm ci` where node_modules is missing"},
	},
	Action: func(ctx context.Context, cmd *cli.Command) error {
		e, r, err := devEnv(ctx, cmd)
		if err != nil {
			return err
		}
		if p := cmd.Int("api-port"); p != 0 {
			e.State.APIPort = int(p)
		}
		return justdev.Up(ctx, justdev.UpOptions{
			Env: e, SQLite: cmd.Bool("sqlite"), WebPort: int(cmd.Int("web-port")), NoWeb: cmd.Bool("no-web"),
			R: r, Download: cmd.Bool("install"),
		})
	},
}

var seedFlags = []cli.Flag{
	homeFlag, verboseFlag,
	&cli.StringFlag{Name: "type", Value: "pharmacy", Usage: "pharmacy | retail | restaurant (restaurant: Kedai Senja, an empty first-run shop)"},
	&cli.StringFlag{Name: "size", Value: devshop.SizeSmall, Usage: "small | demo"},
	&cli.StringFlag{Name: "db", Usage: "sqlite | pg (default: what the dev env last used, sqlite at first)"},
}

var seedCmd = &cli.Command{
	Name:  "seed",
	Usage: "Build a throwaway dev shop with two months of history into a FRESH dev database",
	Description: `Products (multi-unit, grosir, no-expiry; Rx items in a pharmacy), two
warehouses, suppliers, restock orders in every status, sales over 60 days with
Tempo and refunds, Kas & bank, and a user for every role of the type (all
printed with their dev password). Writes business.type into the DEV config and
sets the shop's business mode. Refuses a database that already has products:
` + "`justdev reset`" + ` wipes and reseeds.`,
	Flags:  seedFlags,
	Action: func(ctx context.Context, cmd *cli.Command) error { return seedOrReset(ctx, cmd, false) },
}

var resetCmd = &cli.Command{
	Name:  "reset",
	Usage: "Wipe the DEV database and seed it again",
	Description: `Only ever the dev database: <home>/data/justmart.db, or the justmart_dev
database on the compose Postgres. A config that is not the justdev dev config is
refused. Same flags as seed.`,
	Flags:  append(append([]cli.Flag{}, seedFlags...), &cli.BoolFlag{Name: "no-seed", Usage: "wipe only"}),
	Action: func(ctx context.Context, cmd *cli.Command) error { return seedOrReset(ctx, cmd, true) },
}

func seedOrReset(ctx context.Context, cmd *cli.Command, wipe bool) (err error) {
	e, r, err := devEnv(ctx, cmd)
	if err != nil {
		return err
	}
	if v := cmd.String("db"); v != "" {
		d, err := justdev.ValidDriver(v)
		if err != nil {
			return err
		}
		e.State.Driver = d
	}
	typ, err := justdev.ValidType(cmd.String("type"))
	if err != nil {
		return err
	}
	if err := e.Save(); err != nil {
		return err
	}
	stop, err := devshop.PrepareDB(ctx, e, r)
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, stop()) }()
	if wipe {
		fmt.Printf("reset: wiping the dev database (%s)\n", describeDB(e))
		if err := devshop.Wipe(ctx, e); err != nil {
			return err
		}
		if cmd.Bool("no-seed") {
			return nil
		}
	}
	fmt.Printf("seed: a %s %s shop into %s\n", cmd.String("size"), typ, describeDB(e))
	sum, err := devshop.Seed(ctx, devshop.Options{Env: e, Type: typ, Size: cmd.String("size"), Out: os.Stdout})
	if err != nil {
		return err
	}
	printSummary(e, sum)
	return nil
}

func describeDB(e *justdev.DevEnv) string {
	if e.State.Driver == justdev.DriverPostgres {
		return "postgres " + justdev.DevPGName + " on 127.0.0.1:5432"
	}
	return e.SQLitePath()
}

func printSummary(e *justdev.DevEnv, s *devshop.Summary) {
	fmt.Printf("\ndev shop ready: %s, %s, history from %s\n", s.Type, s.Size, s.FirstDay.Format("2006-01-02"))
	fmt.Printf("  %d products, %d suppliers, %d customers, %d Kas & bank accounts\n", s.Products, s.Suppliers, s.Customers, s.Accounts)
	fmt.Printf("  %d sales (%d Tempo, %d refunded; %d carts the shelf could not cover)\n", s.Sales, s.CreditSales, s.Refunds, s.SkippedBaskets)
	var po []string
	for _, k := range []string{"DRAFT", "SENT", "PARTIALLY_RECEIVED", "RECEIVED", "CLOSED", "VOIDED"} {
		po = append(po, fmt.Sprintf("%s %d", k, s.PurchaseOrders[k]))
	}
	fmt.Printf("  restock orders: %s\n", strings.Join(po, ", "))
	fmt.Printf("  config: %s (business.type: %s)\n\nlogins (dev only):\n", e.ConfigPath(), s.Type)
	tw := tabwriter.NewWriter(os.Stdout, 2, 4, 2, ' ', 0)
	fmt.Fprintln(tw, "  role\temail\tpassword\twarehouses")
	for _, u := range s.Users {
		fmt.Fprintf(tw, "  %s\t%s\t%s\t%s\n", u.Role, u.Email, u.Password, u.Warehouses)
	}
	tw.Flush()
	fmt.Println("\nnext: justdev up" + map[bool]string{true: " --sqlite", false: ""}[e.State.Driver == justdev.DriverSQLite])
}

var genCmd = &cli.Command{
	Name:  "gen",
	Usage: "Regenerate code: buf generate (Go + TS) then wire; report what really changed",
	Description: `Order: frontend/node_modules (buf's TS plugin is a local devDependency) ->
buf generate -> go tool wire ./internal/server. A generated file whose only change
is line endings (core.autocrlf) is put back with git checkout; the files whose
content changed are listed.`,
	Flags: []cli.Flag{verboseFlag, &cli.BoolFlag{Name: "install", Usage: "run `npm ci` in frontend/ when node_modules is missing"}},
	Action: func(ctx context.Context, cmd *cli.Command) error {
		r := runner(cmd)
		root, err := repoRoot(ctx, r)
		if err != nil {
			return err
		}
		res, err := justdev.Gen(ctx, r, root, cmd.Bool("install"))
		if err != nil {
			return err
		}
		fmt.Print(res.Report())
		return nil
	},
}

func gates(ctx context.Context, cmd *cli.Command) (*justdev.Gates, error) {
	r := runner(cmd)
	root, err := repoRoot(ctx, r)
	if err != nil {
		return nil, err
	}
	return &justdev.Gates{Repo: root, R: r, Docker: justdev.Docker{Repo: root, R: r}}, nil
}

var testCmd = &cli.Command{
	Name:      "test",
	Usage:     "Run a test gate: unit | pg | e2e | acceptance | all",
	ArgsUsage: "<suite>",
	Description: `unit        make test-unit (migration guards + Go unit packages on SQLite)
pg          wake Docker, compose up, make test-unit-postgres, then ALWAYS compose down
            and check no justmart container is left
e2e         rebuild a stale frontend/ or frontend_v2/ dist, then go test ./e2e/browser
acceptance  make acceptance (rewrites docs/acceptances; --only passes ARGS)
all         unit, pg, e2e`,
	Flags: []cli.Flag{verboseFlag, &cli.StringSliceFlag{Name: "only", Usage: "acceptance: only these Ids / prefixes"}},
	Action: func(ctx context.Context, cmd *cli.Command) error {
		g, err := gates(ctx, cmd)
		if err != nil {
			return err
		}
		suite := cmd.Args().First()
		if suite == "" {
			return fmt.Errorf("which suite? unit | pg | e2e | acceptance | all")
		}
		if ids := cmd.StringSlice("only"); len(ids) > 0 {
			g.AcceptanceArgs = []string{"--only", strings.Join(ids, ",")}
		}
		steps, err := g.TestPlan(suite)
		if err != nil {
			return err
		}
		_, err = justdev.RunSteps(ctx, os.Stdout, steps)
		return err
	},
}

var downCmd = &cli.Command{
	Name:  "down",
	Usage: "Stop the dev Postgres (docker compose down, never -v) and confirm no justmart container is left",
	Flags: []cli.Flag{verboseFlag},
	Action: func(ctx context.Context, cmd *cli.Command) error {
		r := runner(cmd)
		root, err := repoRoot(ctx, r)
		if err != nil {
			return err
		}
		return justdev.Docker{Repo: root, R: r}.Down()
	},
}

var checkCmd = &cli.Command{
	Name:  "check",
	Usage: "Everything a card must pass, one after another, with one summary table",
	Description: `go build, go vet, Go unit (SQLite), frontend_v2 typecheck, lint, unit and
build, then make acceptance. Every step runs even after a failure; the exit
code is non-zero when any failed (for CI). A frontend_v2 script that does not
exist yet (lint, until the business-pack rule lands) is reported as skipped.`,
	Flags: []cli.Flag{verboseFlag,
		&cli.BoolFlag{Name: "skip-acceptance", Usage: "leave out make acceptance"},
		&cli.StringSliceFlag{Name: "only", Usage: "acceptance: only these Ids / prefixes"}},
	Action: func(ctx context.Context, cmd *cli.Command) error {
		g, err := gates(ctx, cmd)
		if err != nil {
			return err
		}
		if ids := cmd.StringSlice("only"); len(ids) > 0 {
			g.AcceptanceArgs = []string{"--only", strings.Join(ids, ",")}
		}
		_, err = justdev.RunSteps(ctx, os.Stdout, g.CheckPlan(cmd.Bool("skip-acceptance")))
		return err
	},
}
