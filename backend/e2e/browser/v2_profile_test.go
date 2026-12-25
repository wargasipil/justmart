package browser

import (
	"context"
	"fmt"
	"testing"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	userv1 "github.com/justmart/backend/gen/user_iface/v1"
)

// Profil saya (/profile) of frontend_v2.

// acceptance: PROF-7
func TestV2Dash_CashierProfileOnPhone(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	u := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir Profil "+m)
	phone := s.Login(t, u.Email, u.Password)
	other := s.Login(t, u.Email, u.Password) // the second device

	p := s.Page(t, phone, s.MainWarehouse, Phone())
	p.Goto("/")
	p.TestID("bottom-account").Click()
	p.ExpectURL(`/profile$`)
	san_e2e.Expect(p.Role("heading", "Profil saya").First()).ToBeVisible()
	NoSideScroll(t, p)

	// Name, email and role read-only, with the lock note.
	acct := p.TestID("prof-account")
	san_e2e.Expect(acct).ToContainText("Kasir Profil " + m)
	san_e2e.Expect(acct).ToContainText(u.Email)
	san_e2e.Expect(acct).ToContainText("Kasir")
	san_e2e.Expect(acct.Role("textbox", "")).ToHaveCount(0)
	san_e2e.Expect(p.TestID("prof-lock")).ToContainText("Nama, email dan peran dikelola oleh pemilik. Hubungi pemilik untuk mengubahnya.")
	san_e2e.Expect(acct.CSS("img")).ToHaveCount(0) // the initials, no photo yet

	// The photo: a picture picked in the (hidden) file input shows at once.
	san_e2e.Expect(acct.Role("button", "Foto")).ToBeVisible()
	p.Evaluate(`(async () => {
		const c = document.createElement("canvas");
		c.width = 64; c.height = 64;
		const g = c.getContext("2d"); g.fillStyle = "#c33"; g.fillRect(0, 0, 64, 64);
		const blob = await new Promise((r) => c.toBlob(r, "image/png"));
		const dt = new DataTransfer();
		dt.items.add(new File([blob], "me.png", { type: "image/png" }));
		const input = document.querySelector('[data-testid="prof-account"] input[type=file]');
		input.files = dt.files;
		input.dispatchEvent(new Event("change", { bubbles: true }));
		return true;
	})()`, nil)
	san_e2e.Expect(p.Text("Foto diganti")).ToBeVisible()
	san_e2e.Expect(acct.CSS("img")).ToHaveCount(1)
	me := rpc(s.Clients(phone).Auth.Me(context.Background(), connect.NewRequest(&userv1.MeRequest{}))).Must(t, "Me").GetUser()
	if me.GetAvatarUpdatedAt() == 0 {
		t.Fatal("the photo was not saved: avatar_updated_at is 0")
	}

	// Gelap: the theme changes at once.
	p.Text("Gelap").Click()
	var theme string
	for i := 0; i < 50 && theme != "dark"; i++ {
		p.Evaluate(`document.documentElement.dataset.theme || ""`, &theme)
		if theme != "dark" {
			p.Evaluate(`new Promise(r => setTimeout(r, 100))`, nil)
		}
	}
	if theme != "dark" {
		t.Fatalf("after Gelap the page theme is %q, want dark", theme)
	}

	// Keluar dari semua: the other devices are signed out, this one stays.
	// (Before the password change: since v2.1.1 a new password itself signs
	// the other devices out, BF2.)
	san_e2e.Expect(p.TestID("prof-devices")).ToHaveText("2 perangkat")
	// (The fixed bottom bar would cover it at the viewport's edge.)
	p.Evaluate(`[...document.querySelectorAll("button")].find(b => b.textContent.trim() === "Keluar dari semua").scrollIntoView({block: "center"})`, nil)
	p.Role("button", "Keluar dari semua").Click()
	ask := p.Role("alertdialog", "")
	san_e2e.Expect(ask).ToBeVisible()
	san_e2e.Expect(ask).ToContainText("1 perangkat lain harus masuk lagi")
	ask.Role("button", "Keluarkan").Click()
	san_e2e.Expect(p.Text("Keluar dari 1 perangkat")).ToBeVisible()
	san_e2e.Expect(p.TestID("prof-devices")).ToHaveText("1 perangkat")
	if _, err := s.Clients(Tokens{}).Auth.Refresh(context.Background(),
		connect.NewRequest(&userv1.RefreshRequest{RefreshToken: other.Refresh})); err == nil {
		t.Fatal("the other device can still refresh its session after Keluar dari semua")
	}

	// Ganti kata sandi: this device stays signed in.
	const newPassword = "Baru12345"
	p.TestID("prof-password").Click()
	dlg := p.Role("dialog", "Ganti kata sandi")
	san_e2e.Expect(dlg).ToBeVisible()
	dlg.TestID("prof-current").Fill(u.Password)
	dlg.TestID("prof-new").Fill(newPassword)
	dlg.Label("Ulangi kata sandi baru").Fill(newPassword)
	dlg.Role("button", "Ganti kata sandi").Click()
	san_e2e.Expect(p.Text("/^Kata sandi diganti/").First()).ToBeVisible()
	san_e2e.Expect(dlg).ToBeHidden()
	san_e2e.Expect(p.TestID("prof-devices")).ToHaveText("1 perangkat")
	if _, err := s.Clients(Tokens{}).Auth.Refresh(context.Background(),
		connect.NewRequest(&userv1.RefreshRequest{RefreshToken: phone.Refresh})); err != nil {
		t.Fatalf("this device was signed out too: %v", err)
	}
	s.Login(t, u.Email, newPassword) // the new password signs in

	// The red Keluar sits at the bottom, under every card.
	out := p.Role("button", "Keluar")
	san_e2e.Expect(out).ToBeVisible()
	var last struct {
		IsLast bool
		Color  string
	}
	p.Evaluate(`(() => {
		const b = [...document.querySelectorAll("button")].find(x => x.textContent.trim() === "Keluar" && x.offsetParent);
		const stack = b.parentElement;
		return {IsLast: stack.lastElementChild === b && b.getBoundingClientRect().top > Math.max(...[...stack.children].filter(c => c !== b).map(c => c.getBoundingClientRect().bottom)) - 1,
			Color: getComputedStyle(b).color};
	})()`, &last)
	if !last.IsLast {
		t.Fatal("Keluar is not the last thing on the page")
	}
	if !dashReddish(last.Color) {
		t.Fatalf("Keluar is not red: color %s", last.Color)
	}
}

// dashReddish tells whether a CSS rgb() color is mostly red.
func dashReddish(css string) bool {
	var r, g, b int
	if n, _ := fmt.Sscanf(css, "rgb(%d, %d, %d)", &r, &g, &b); n != 3 {
		return false
	}
	return r > 150 && r > g+60 && r > b+60
}
