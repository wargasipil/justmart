package main

import (
	"context"
	"fmt"
	"net/url"

	"github.com/urfave/cli/v3"

	"github.com/justmart/backend/internal/config"
	"github.com/justmart/backend/internal/db"
	"github.com/justmart/backend/internal/service/user"
)

// resetPasswordCmd is `justmart reset-password --email <email>` (v2.0.3): the
// way back for a Pemilik who forgot the password when no other Pemilik can
// make a reset token in the app. It runs on the server PC only (it opens the
// database from config.yaml directly, no network call), prints a one-time
// /reset link valid for 24 hours, turns a deactivated account on again, and
// logs that it did. The portable folder ships "justmart-reset-password.bat"
// around it.
var resetPasswordCmd = &cli.Command{
	Name:  "reset-password",
	Usage: "Print a one-time password reset link for a user (run on the server PC)",
	Flags: []cli.Flag{
		&cli.StringFlag{
			Name:    "config",
			Aliases: []string{"c"},
			Usage:   "path to config.yaml (else $JUSTMART_CONFIG / ./config.yaml)",
		},
		&cli.StringFlag{
			Name:     "email",
			Aliases:  []string{"e"},
			Usage:    "the user's email (the Pemilik's sign-in email)",
			Required: true,
		},
	},
	Action: runResetPassword,
}

func runResetPassword(ctx context.Context, cmd *cli.Command) error {
	cfg, err := config.Load(cmd.String("config"))
	if err != nil {
		return err
	}
	gdb, err := db.Open(cfg)
	if err != nil {
		return fmt.Errorf("open db: %w", err)
	}
	if sqlDB, err := gdb.DB(); err == nil {
		defer sqlDB.Close()
	}
	r, err := user.IssueConsoleResetToken(ctx, gdb, cmd.String("email"))
	if err != nil {
		return err
	}
	port := cfg.Server.Port
	if port == 0 {
		port = 8080
	}
	link := fmt.Sprintf("http://localhost:%d/reset?token=%s", port, url.QueryEscape(r.Token))
	name := r.UserName
	if name == "" {
		name = r.Email
	}
	fmt.Println()
	fmt.Printf("Link atur ulang kata sandi untuk %s (%s):\n\n  %s\n\n", name, r.Email, link)
	fmt.Printf("Buka link ini di browser PC ini (Justmart harus berjalan). Berlaku sampai %s, sekali pakai.\n",
		r.ExpiresAt.Format("2006-01-02 15:04"))
	if r.Reactivated {
		fmt.Println("Akun ini tadinya nonaktif dan sekarang aktif lagi.")
	}
	fmt.Println()
	return nil
}
