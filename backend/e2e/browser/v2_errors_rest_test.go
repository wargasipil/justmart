package browser

import (
	"context"
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	backupv1 "github.com/justmart/backend/gen/backup_iface/v1"
)

// Typed errors in sign-in and Pengaturan (card E5, docs/errors.md): the
// login form never tells whether an email has an account, a locked-out email
// says how long to wait, and a refused restore says why.

// A wrong password and an unknown email read the same; after five tries an
// email is locked and the form says for how many seconds (desktop and phone).
// acceptance: ERR-48
func TestV2Errors_LoginRefusalsDoNotLeakTheEmail(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	other := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir "+m)

	for _, phone := range []bool{false, true} {
		email := ownerEmail
		var p *san_e2e.Page
		if phone {
			email = other.Email
			p = s.Page(t, Tokens{}, "", Phone())
		} else {
			p = s.Page(t, Tokens{}, "")
		}
		p.Goto("/login")
		try := func(email, password string) {
			p.CSS(`input[name="email"]`).Fill(email)
			p.CSS(`input[name="password"]`).Fill(password)
			p.CSS(`button[type="submit"]`).Click()
		}

		// An email with an account and one without: the same sentence.
		try("nobody-"+m+"@e2e.local", "salah-sekali")
		wrong := p.Text("Email atau kata sandi salah.")
		san_e2e.Expect(wrong).ToBeVisible()
		try(email, "salah-sekali")
		san_e2e.Expect(wrong).ToBeVisible()
		san_e2e.Expect(p.Text("/dinonaktifkan|tidak terdaftar|tidak ditemukan/")).ToHaveCount(0)

		// Five failed tries lock the email (the limiter's bucket); the form
		// then says how long to wait instead of "wrong".
		locked := p.Text("/^Terlalu banyak percobaan masuk\\. Coba lagi dalam \\d+ detik\\.$/")
		for i := 0; i < 5; i++ {
			try(email, "salah-sekali")
			time.Sleep(150 * time.Millisecond)
		}
		san_e2e.Expect(locked).ToBeVisible()
		p.ExpectURL(`/login$`)
		time.Sleep(500 * time.Millisecond)
		if phone {
			NoSideScroll(t, p)
			errShot(p, "err-login-locked-390")
		} else {
			errShot(p, "err-login-locked-1280")
		}
	}
}

// A backup made by a newer Justmart is refused before anything changes, and
// the restore window says why: the backup's schema and this app's.
// acceptance: ERR-49
func TestV2Errors_RestoreRefusedSaysWhy(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	db := errDB(t, s)
	if err := db.Exec(`INSERT INTO goose_db_version (version_id, is_applied) VALUES (?, ?)`, 99999, true).Error; err != nil {
		t.Fatal(err)
	}
	newer := cfgBackup(t, s)
	if err := db.Exec(`DELETE FROM goose_db_version WHERE version_id = 99999`).Error; err != nil {
		t.Fatal(err)
	}
	list := rpc(s.As.Backups.ListBackups(context.Background(),
		connect.NewRequest(&backupv1.ListBackupsRequest{Limit: 50}))).Must(t, "ListBackups")
	idx := slices.IndexFunc(list.GetBackups(), func(b *backupv1.Backup) bool { return b.GetName() == newer.GetName() })
	if idx < 0 {
		t.Fatalf("backup %s not listed", newer.GetName())
	}

	for _, phone := range []bool{false, true} {
		var p *san_e2e.Page
		if phone {
			p = s.OwnerPage(t, Phone(), cfgAllowMaintenance())
		} else {
			p = s.OwnerPage(t, cfgAllowMaintenance())
		}
		p.Goto("/settings?section=backups")
		p.Role("button", "Pulihkan…").Click()
		pick := p.TestID("restore-pick")
		san_e2e.Expect(pick).ToBeVisible()
		item := pick.CSS(`[data-scope="radio-group"][data-part="item"]`).Nth(idx)
		item.Click()
		pick.Role("button", "Lanjut").Click()
		ask := p.Role("alertdialog", "/^Pulihkan cadangan/")
		san_e2e.Expect(ask).ToBeVisible()
		ask.Role("textbox", "").Fill(cfgShopName)
		ask.Role("button", "Pulihkan").Click()

		progress := p.TestID("restore-progress")
		san_e2e.Expect(progress.Text("/dibuat oleh versi Justmart yang lebih baru \\(skema 99\\.999, aplikasi ini \\d+\\)\\. Perbarui aplikasi dulu\\./")).ToBeVisible()
		p.ExpectURL(`/settings`)
		time.Sleep(500 * time.Millisecond)
		if phone {
			NoSideScroll(t, p)
			errShot(p, "err-restore-too-new-390")
		} else {
			errShot(p, "err-restore-too-new-1280")
		}
	}
}
