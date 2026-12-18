package browser

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	userv1 "github.com/justmart/backend/gen/user_iface/v1"
)

// Atur ulang kata sandi (/reset) of frontend_v2: someone who cannot sign in
// makes a new password with the one-time token the owner made for them.

// signedOutPage opens the SPA with no session, in the shop's language.
func signedOutPage(t *testing.T, s *Shop, opts ...PageOption) *san_e2e.Page {
	t.Helper()
	po := san_e2e.PageOptions{
		BaseURL:            s.URL,
		LocalStorage:       map[string]string{"justmart_lang": s.Lang},
		FailOnConsoleError: true,
		AllowConsole:       allowConsole,
	}
	for _, o := range opts {
		o(&po)
	}
	return san_e2e.NewPage(t, po)
}

// issueReset makes a reset token for userID as the owner, over the API.
func issueReset(t *testing.T, s *Shop, userID string) string {
	t.Helper()
	return rpc(s.As.Users.IssuePasswordResetToken(context.Background(),
		connect.NewRequest(&userv1.IssuePasswordResetTokenRequest{UserId: userID}))).Must(t, "IssuePasswordResetToken").GetToken()
}

// canLogin reports whether email + password sign in.
func canLogin(s *Shop, email, password string) bool {
	_, err := s.Clients(Tokens{}).Auth.Login(context.Background(),
		connect.NewRequest(&userv1.LoginRequest{Email: email, Password: password}))
	return err == nil
}

// acceptance: RESET-4
func TestV2Reset_OwnerTokenToNewPassword(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	u := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir Lupa "+m)

	// The owner makes the token on the person's Kata sandi tab.
	owner := s.OwnerPage(t)
	owner.Goto("/users/" + u.ID + "?tab=password")
	owner.Role("button", "Buat token").Click()
	ask := owner.Role("alertdialog", "")
	san_e2e.Expect(ask).ToBeVisible()
	ask.Role("button", "Buat token").Click()
	dlg := owner.Role("dialog", "Token untuk Kasir Lupa "+m)
	san_e2e.Expect(dlg).ToBeVisible()
	san_e2e.Expect(dlg.Role("button", "Salin tautan")).ToBeVisible()
	san_e2e.Expect(dlg.Role("button", "Salin token")).ToBeVisible()
	var token, link string
	owner.Evaluate(`document.querySelector('[data-testid="reset-token"]').textContent.trim()`, &token)
	owner.Evaluate(`document.querySelector('[data-testid="reset-link"]').textContent.trim()`, &link)
	if token == "" || link != s.URL+"/reset?token="+token {
		t.Fatalf("the dialog shows token %q and link %q, want the link %s/reset?token=<token>", token, link, s.URL)
	}
	owner.Evaluate(`new Promise(r => setTimeout(r, 400))`, nil) // the dialog's fade-in
	stinShot(owner, "reset-owner-token-1280")

	// The same dialog fits a phone.
	ph := s.OwnerPage(t, Phone())
	ph.Goto("/users/" + u.ID + "?tab=password")
	ph.Role("button", "Buat token").Click()
	ph.Role("alertdialog", "").Role("button", "Buat token").Click()
	pdlg := ph.Role("dialog", "Token untuk Kasir Lupa "+m)
	san_e2e.Expect(pdlg.Role("button", "Salin tautan")).ToBeVisible()
	ph.Evaluate(`new Promise(r => setTimeout(r, 400))`, nil)
	NoSideScroll(t, ph)
	stinShot(ph, "reset-owner-token-390")

	// The person, signed out: Lupa kata sandi? on the sign-in page.
	p := signedOutPage(t, s)
	p.Goto("/login")
	p.Role("link", "Lupa kata sandi?").Click()
	p.ExpectURL(`/reset$`)
	san_e2e.Expect(p.Role("heading", "Atur ulang kata sandi")).ToBeVisible()
	p.TestID("reset-token-input").Fill(token)
	p.TestID("reset-new").Fill("Baru12345")
	p.Label("Ulangi kata sandi baru").Fill("Baru12345")
	stinShot(p, "reset-form-1280")
	p.Role("button", "Simpan kata sandi").Click()
	san_e2e.Expect(p.Text("Kata sandi diganti")).ToBeVisible()
	stinShot(p, "reset-done-1280")

	// Masuk leads to the sign-in page, where the new password works.
	p.TestID("reset-to-login").Click()
	p.ExpectURL(`/login$`)
	p.Label("/email/i").Fill(u.Email)
	p.Label("/^kata sandi$/i").Fill("Baru12345")
	p.Role("button", "/^masuk$/i").Click()
	p.ExpectURL(`/$`)
	if canLogin(s, u.Email, u.Password) {
		t.Fatal("the old password still signs in after the reset")
	}
}

// acceptance: RESET-5
func TestV2Reset_LinkOnPhoneAndRefusedTokens(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	u := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir HP "+m)

	used := issueReset(t, s, u.ID)
	rpc(s.Clients(Tokens{}).Users.RedeemPasswordResetToken(context.Background(),
		connect.NewRequest(&userv1.RedeemPasswordResetTokenRequest{Token: used, NewPassword: "Pertama123"}))).Must(t, "RedeemPasswordResetToken")
	late := issueReset(t, s, u.ID)
	dateExec(t, s, "UPDATE password_reset_tokens SET expires_at = ? WHERE used_at IS NULL", time.Now().Add(-time.Hour))
	fresh := issueReset(t, s, u.ID)

	// The owner's link opens the page with the token filled in.
	p := signedOutPage(t, s, Phone())
	p.Goto("/reset?token=" + used)
	san_e2e.Expect(p.Role("heading", "Atur ulang kata sandi")).ToBeVisible()
	san_e2e.Expect(p.TestID("reset-token-input")).ToHaveValue(used)
	NoSideScroll(t, p)

	// Checked before sending: the rules and the repeat.
	p.TestID("reset-new").Fill("pendek")
	p.Label("Ulangi kata sandi baru").Fill("lain")
	p.Role("button", "Simpan kata sandi").Click()
	san_e2e.Expect(p.Text("Kata sandi baru belum memenuhi semua syarat")).ToBeVisible()
	san_e2e.Expect(p.Text("Tidak sama dengan kata sandi baru")).ToBeVisible()

	// A used token.
	p.TestID("reset-new").Fill("Kedua1234")
	p.Label("Ulangi kata sandi baru").Fill("Kedua1234")
	p.Role("button", "Simpan kata sandi").Click()
	san_e2e.Expect(p.TestID("reset-problem")).ToContainText("sudah dipakai")
	san_e2e.Expect(p.Text("Token sudah dipakai")).ToBeVisible()
	NoSideScroll(t, p)
	stinShot(p, "reset-used-390")

	// An expired one.
	p.TestID("reset-token-input").Fill(late)
	p.Role("button", "Simpan kata sandi").Click()
	san_e2e.Expect(p.TestID("reset-problem")).ToContainText("lewat 24 jam")
	san_e2e.Expect(p.Text("Token sudah kedaluwarsa")).ToBeVisible()

	// One the shop never made.
	p.TestID("reset-token-input").Fill("bukan-token-" + m)
	p.Role("button", "Simpan kata sandi").Click()
	san_e2e.Expect(p.TestID("reset-problem")).ToContainText("tidak dikenal")
	if !canLogin(s, u.Email, "Pertama123") {
		t.Fatal("a refused token changed the password")
	}

	// A fresh token, pasted with spaces around it, works.
	p.TestID("reset-token-input").Fill("  " + fresh + " ")
	p.Role("button", "Simpan kata sandi").Click()
	san_e2e.Expect(p.Text("Kata sandi diganti")).ToBeVisible()
	san_e2e.Expect(p.TestID("reset-problem")).ToHaveCount(0)
	NoSideScroll(t, p)
	stinShot(p, "reset-done-390")
	if !canLogin(s, u.Email, "Kedua1234") || canLogin(s, u.Email, "Pertama123") {
		t.Fatal("after the reset the new password does not sign in, or the old one still does")
	}
}
