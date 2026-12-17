package main

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"sort"

	"github.com/urfave/cli/v3"

	"github.com/justmart/backend/internal/justdev"
)

// buildCmd is `justdev build`: the release set of one commit, built in a
// temporary git worktree so the working tree, index and branch are untouched.
var buildCmd = &cli.Command{
	Name:  "build",
	Usage: "Build everything a release ships for one commit (server exe, connector, portable zip, installer)",
	Description: `Checks the commit out into a temporary worktree (removed afterwards, also on
error or Ctrl+C), builds the SPA that commit embeds and the release pieces the
way that commit's own Makefile and packaging scripts do, and writes them to
dist/justdev/<shortsha>[-licensed]/ with SHA256SUMS and build.json.

The version is the commit's release tag without the v (v1.7.0 -> 1.7.0), or
dev-<shortsha> for an untagged commit.`,
	Flags: []cli.Flag{
		&cli.StringFlag{Name: "commit", Usage: "sha, tag, branch or origin/branch to build", Required: true},
		&cli.StringFlag{Name: "out", Usage: "output folder (default <repo>/dist/justdev/<shortsha>[-licensed])"},
		&cli.StringSliceFlag{Name: "only", Usage: "build only these pieces: server|connector|installer|portable (repeatable)"},
		&cli.BoolFlag{Name: "licensed", Usage: "the licence-gated flavor (-tags license; needs the private getresolved_license module)"},
		&cli.BoolFlag{Name: "strict", Usage: "fail instead of skipping a piece whose tool is missing (e.g. Inno Setup)"},
		&cli.StringFlag{Name: "frontend", Usage: "embed this frontend folder instead of the one the commit embeds (e.g. frontend_v2)"},
		&cli.BoolFlag{Name: "keep-worktree", Usage: "leave the temporary worktree on disk (debugging)"},
		&cli.BoolFlag{Name: "no-fetch", Usage: "do not git fetch origin first"},
		&cli.BoolFlag{Name: "verbose", Aliases: []string{"v"}, Usage: "show every command and its output"},
	},
	Action: runBuild,
}

func runBuild(ctx context.Context, cmd *cli.Command) error {
	res, err := justdev.Build(ctx, justdev.Options{
		Commit:       cmd.String("commit"),
		Out:          cmd.String("out"),
		Only:         cmd.StringSlice("only"),
		Licensed:     cmd.Bool("licensed"),
		Strict:       cmd.Bool("strict"),
		Frontend:     cmd.String("frontend"),
		KeepWorktree: cmd.Bool("keep-worktree"),
		NoFetch:      cmd.Bool("no-fetch"),
		Verbose:      cmd.Bool("verbose"),
		Log:          os.Stdout,
	})
	if err != nil {
		if ctx.Err() != nil {
			return fmt.Errorf("interrupted (the temporary worktree was removed): %w", err)
		}
		return err
	}
	fmt.Println()
	fmt.Printf("built %s  version %s  (%s)\n", res.Manifest.SHA, res.Manifest.Version, res.Manifest.Flavor)
	for _, p := range res.Manifest.Pieces {
		if p.Status == "skipped" {
			fmt.Printf("  skipped %-10s %s\n", p.Name, p.Note)
		}
	}
	fmt.Println(res.OutDir)
	entries, _ := os.ReadDir(res.OutDir)
	sort.Slice(entries, func(i, j int) bool { return entries[i].Name() < entries[j].Name() })
	var total int64
	for _, e := range entries {
		info, err := os.Stat(filepath.Join(res.OutDir, e.Name()))
		if err != nil || info.IsDir() {
			continue
		}
		total += info.Size()
		fmt.Printf("  %10s  %s\n", human(info.Size()), e.Name())
	}
	fmt.Printf("  %10s  total\n", human(total))
	return nil
}

func human(n int64) string {
	switch {
	case n >= 1<<20:
		return fmt.Sprintf("%.1f MB", float64(n)/(1<<20))
	case n >= 1<<10:
		return fmt.Sprintf("%.1f KB", float64(n)/(1<<10))
	}
	return fmt.Sprintf("%d B", n)
}
