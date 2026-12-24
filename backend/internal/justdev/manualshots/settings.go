package manualshots

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"time"

	"connectrpc.com/connect"
	"github.com/chromedp/chromedp"

	backupifacev1 "github.com/justmart/backend/gen/backup_iface/v1"
	"github.com/justmart/backend/gen/backup_iface/v1/backupifacev1connect"
	userv1 "github.com/justmart/backend/gen/user_iface/v1"
	"github.com/justmart/backend/gen/user_iface/v1/userifacev1connect"
)

// settingsShots are the screens of the settings and account pages (card UM3): Pengaturan, Pengguna, Profil saya, Tampilan lama.
// Tampilan lama (/lama) has no shot: the shots tool serves frontend_v2 only.
var settingsShots = []Shot{
	{Name: "pengaturan-umum", Path: "/settings?section=general", Ready: `#set-name`},
	{Name: "pengaturan-pencetakan", Path: "/settings?section=printing", Ready: `#set-header`},
	{
		Name: "pengaturan-cadangan", Path: "/settings?section=backups", Ready: `[data-testid="set-backup-now"]`,
		Prepare: cfgBackup,
		Steps: func(*Shop, bool) []chromedp.Action[chromedp.Void] {
			return []chromedp.Action[chromedp.Void]{waitJS(`document.querySelector('main').innerText.includes('Manual')`)}
		},
	},
	{Name: "pengguna-daftar", Path: "/users", Ready: `main`, Steps: waitRows(`[aria-label^="Aksi untuk "]`, `@dev\.local`)},
	{Name: "pengguna-tambah", Path: "/users", Ready: `main`, Steps: cfgAddUserSteps},
	{
		Name: "pengguna-gudang", Ready: `main`,
		Prepare: func(s *Shop, ctx context.Context) (map[string]string, error) {
			id, err := cfgUserID(s, ctx, "kasir2@dev.local")
			if err != nil {
				return nil, err
			}
			s.Open("/users/" + id + "?tab=warehouses")
			return nil, nil
		},
		Steps: func(*Shop, bool) []chromedp.Action[chromedp.Void] {
			return []chromedp.Action[chromedp.Void]{
				waitJS(`document.querySelector('main').innerText.includes('Beri akses gudang') && document.querySelector('main').innerText.includes('Default untuk pengguna ini')`),
			}
		},
	},
	{
		Name: "profil", Path: "/profile", Ready: `[data-testid="prof-account"]`,
		Steps: func(*Shop, bool) []chromedp.Action[chromedp.Void] {
			return []chromedp.Action[chromedp.Void]{
				waitJS(`/\d+ perangkat/.test(document.querySelector('[data-testid="prof-devices"]').innerText)`),
			}
		},
	},
	{
		Name: "profil-kata-sandi", Path: "/profile", Ready: `[data-testid="prof-password"]`,
		Steps: func(*Shop, bool) []chromedp.Action[chromedp.Void] {
			return []chromedp.Action[chromedp.Void]{
				clickJS(`document.querySelector('[data-testid="prof-password"]')`),
				chromedp.WaitVisible(chromedp.CSS(`[data-testid="prof-current"]`)),
			}
		},
	},
}

// cfgBackedUp says a shop already has the manual backup the Cadangan shot
// lists (Prepare runs once per width).
var cfgBackedUp = map[*Shop]bool{}

// cfgBackup makes one manual backup (Cadangkan sekarang) once per shop, so
// the list shows a "Manual" row beside any automatic one.
func cfgBackup(s *Shop, ctx context.Context) (map[string]string, error) {
	if cfgBackedUp[s] {
		return nil, nil
	}
	c := backupifacev1connect.NewBackupServiceClient(http.DefaultClient, s.URL+"/api", connect.WithInterceptors(s.headers()))
	if _, err := c.CreateBackup(ctx, connect.NewRequest(&backupifacev1.CreateBackupRequest{})); err != nil {
		return nil, fmt.Errorf("CreateBackup: %w", err)
	}
	cfgBackedUp[s] = true
	return nil, nil
}

// cfgUserID finds a dev user's id by email.
func cfgUserID(s *Shop, ctx context.Context, email string) (string, error) {
	c := userifacev1connect.NewUserServiceClient(http.DefaultClient, s.URL+"/api", connect.WithInterceptors(s.headers()))
	res, err := c.ListUsers(ctx, connect.NewRequest(&userv1.ListUsersRequest{Limit: 100}))
	if err != nil {
		return "", fmt.Errorf("ListUsers: %w", err)
	}
	for _, u := range res.Msg.GetUsers() {
		if u.GetEmail() == email {
			return u.GetId(), nil
		}
	}
	return "", errors.New("the demo shop has no user " + email)
}

// cfgAddUserSteps open Tambah pengguna (the header button on a desktop, the
// page action on a phone) and fill the name and email.
func cfgAddUserSteps(_ *Shop, _ bool) []chromedp.Action[chromedp.Void] {
	return []chromedp.Action[chromedp.Void]{
		waitJS(`/@dev\.local/.test(document.querySelector('main').innerText)`),
		clickJS(`[...document.querySelectorAll('button, a')].find(b => b.getClientRects().length && (b.innerText.trim() === 'Tambah pengguna' || b.getAttribute('aria-label') === 'Tambah pengguna'))`),
		waitJS(`[...document.querySelectorAll('[role=dialog]')].some(d => d.querySelector('input[name="email"]'))`),
		chromedp.SendKeys(chromedp.CSS(`[role=dialog] input[name="name"]`), "Tika Maharani"),
		chromedp.SendKeys(chromedp.CSS(`[role=dialog] input[name="email"]`), "tika@contoh.com"),
		pause(300 * time.Millisecond),
	}
}
