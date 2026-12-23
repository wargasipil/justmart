package browser

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	userv1 "github.com/justmart/backend/gen/user_iface/v1"
)

// frontend_v2's selects are ChoiceSelect (Chakra's Select), never the
// browser's native list box (card S1, San 2026-12-23). These rows prove the
// behaviour the native ones had: keyboard, a form posting the choice, the menu
// over a dialog, a long list scrolling inside the menu on a phone, filters.

// selMenuOnTop fails t unless the open menu's option text is what the browser
// hits at its centre (nothing covers it or cuts it off) and it lies inside the
// viewport.
func selMenuOnTop(t *testing.T, p *san_e2e.Page, option string) {
	t.Helper()
	var r struct {
		Hit    bool
		Inside bool
	}
	p.Evaluate(`(() => {
		const o = [...document.querySelectorAll('[role="option"]')].find((e) => e.offsetParent && e.textContent.includes(`+jsString(option)+`));
		if (!o) return {Hit: false, Inside: false};
		const b = o.getBoundingClientRect();
		const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
		return {Hit: !!hit && o.contains(hit), Inside: b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight};
	})()`, &r)
	if !r.Hit || !r.Inside {
		t.Fatalf("the open menu's option %q is covered or off screen (hit=%v inside=%v)", option, r.Hit, r.Inside)
	}
}

// jsString quotes s as a JavaScript string literal.
func jsString(s string) string {
	out := []rune{'"'}
	for _, c := range s {
		if c == '"' || c == '\\' {
			out = append(out, '\\')
		}
		out = append(out, c)
	}
	return string(append(out, '"'))
}

func selPause(p *san_e2e.Page) {
	var ok bool
	p.Evaluate(`new Promise((r) => setTimeout(() => r(true), 400))`, &ok)
}

// acceptance: CHOICE-2
func TestV2ChoiceSelect_FormInDialog(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	email := "pilih" + m + "@toko.local"

	p := s.OwnerPage(t)
	p.Goto("/users")
	p.Role("button", "Tambah pengguna").First().Click()
	dlg := p.Role("dialog", "Tambah pengguna")
	san_e2e.Expect(dlg).ToBeVisible()
	dlg.Label("Nama").Fill("Pilih " + m)
	dlg.Label("/^Email/").Fill(email)
	dlg.Label("/^Kata sandi/").Fill("rahasia-" + m)

	role := dlg.Role("combobox", "/^Peran/")
	san_e2e.Expect(role).ToContainText("Kasir")
	// Keyboard as on a native select: type a letter on the closed select.
	role.Type("A")
	san_e2e.Expect(role).ToContainText("Admin")
	// Enter opens the menu, Escape closes the menu only (the dialog stays).
	role.Press("Enter")
	san_e2e.Expect(dlg.Role("listbox", "")).ToBeVisible()
	p.Press("Escape")
	san_e2e.Expect(dlg.Role("listbox", "")).ToBeHidden()
	san_e2e.Expect(dlg).ToBeVisible()
	san_e2e.Expect(role).ToContainText("Admin")
	// Open by mouse: the menu sits over the dialog, nothing covers it.
	role.Click()
	san_e2e.Expect(dlg.Role("listbox", "")).ToBeVisible()
	selPause(p)
	selMenuOnTop(t, p, "Pemilik")
	stinShot(p, "choice-users-form-open-1280")
	// Arrow keys + Enter pick inside the open menu: Admin -> Kasir.
	p.Press("ArrowDown")
	p.Press("Enter")
	san_e2e.Expect(dlg.Role("listbox", "")).ToBeHidden()
	san_e2e.Expect(role).ToContainText("Kasir")
	// And a click on an option: back to Admin, which the form posts.
	role.Click()
	dlg.Role("option", "/^Admin/").Click()
	san_e2e.Expect(role).ToContainText("Admin")
	dlg.Role("button", "Simpan").Click()
	san_e2e.Expect(dlg).ToBeHidden()

	r := rpc(s.As.Users.ListUsers(context.Background(), connect.NewRequest(&userv1.ListUsersRequest{Limit: 100}))).Must(t, "ListUsers")
	for _, u := range r.GetUsers() {
		if u.GetEmail() == email {
			if u.GetRole() != authv1.Role_ROLE_PHARMACIST {
				t.Fatalf("the new user's role is %v, want the chosen Admin (PHARMACIST)", u.GetRole())
			}
			return
		}
	}
	t.Fatalf("user %s was not created", email)
}

// acceptance: CHOICE-3
func TestV2ChoiceSelect_Phone(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	ph := s.OwnerPage(t, Phone())

	// A form select in a full-screen dialog: the menu fits the phone.
	ph.Goto("/users")
	ph.Role("button", "Tambah pengguna").First().Click()
	dlg := ph.Role("dialog", "Tambah pengguna")
	san_e2e.Expect(dlg).ToBeVisible()
	role := dlg.Role("combobox", "/^Peran/")
	role.ScrollIntoView()
	role.Click()
	san_e2e.Expect(dlg.Role("listbox", "")).ToBeVisible()
	selPause(ph)
	selMenuOnTop(t, ph, "Pemilik")
	NoSideScroll(t, ph)
	stinShot(ph, "choice-users-form-open-390")
	ph.Press("Escape")
	ph.Press("Escape")
	san_e2e.Expect(dlg).ToBeHidden()

	// A long list (13 months) scrolls inside its menu, never off screen.
	ph.Goto("/reports/tax")
	ph.Role("button", "Pengaturan pajak").First().Click()
	tax := ph.Role("dialog", "Pengaturan pajak")
	san_e2e.Expect(tax).ToBeVisible()
	tax.Text("Terapkan PPh Final UMKM").Click()
	month := tax.Role("combobox", "Bulan")
	san_e2e.Expect(month).ToBeEnabled()
	month.ScrollIntoView()
	month.Click()
	list := tax.Role("listbox", "")
	san_e2e.Expect(list).ToBeVisible()
	selPause(ph)
	var r struct {
		Scrolls bool
		Inside  bool
	}
	ph.Evaluate(`(() => {
		const l = [...document.querySelectorAll('[role="listbox"]')].find((e) => e.offsetParent);
		const b = l.getBoundingClientRect();
		return {Scrolls: l.scrollHeight > l.clientHeight, Inside: b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight};
	})()`, &r)
	if !r.Scrolls || !r.Inside {
		t.Fatalf("the month menu must scroll inside the screen (scrolls=%v inside=%v)", r.Scrolls, r.Inside)
	}
	NoSideScroll(t, ph)
	stinShot(ph, "choice-tax-month-open-390")
	desember := tax.Role("option", "Desember")
	desember.ScrollIntoView()
	desember.Click()
	san_e2e.Expect(month).ToHaveText("Desember")
}

// acceptance: CHOICE-4
func TestV2ChoiceSelect_FilterMenu(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	u := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir Pilih "+m)

	// Desktop: the filter popover's cashier menu opens over the popover and
	// the pick goes into the URL (and the chip).
	p := s.OwnerPage(t)
	p.Goto("/analytics")
	p.TestID("ana-filter").Click()
	p.TestID("filter-user-trigger").Click()
	san_e2e.Expect(p.TestID("filter-user").Role("listbox", "")).ToBeVisible()
	selPause(p)
	selMenuOnTop(t, p, "Kasir Pilih "+m)
	stinShot(p, "choice-analytics-filter-open-1280")
	p.TestID("filter-user").Role("option", "Kasir Pilih "+m).Click()
	p.ExpectURL(`[?&]user=` + u.ID)
	san_e2e.Expect(p.TestID("chip-user")).ToContainText("Kasir Pilih " + m)

	// Phone: the same menu in the filter sheet.
	ph := s.OwnerPage(t, Phone())
	ph.Goto("/analytics")
	ph.TestID("phone-filter").Click()
	sheet := ph.TestID("filter-sheet")
	san_e2e.Expect(sheet).ToBeVisible()
	sheet.TestID("filter-user-trigger").Click()
	san_e2e.Expect(sheet.TestID("filter-user").Role("listbox", "")).ToBeVisible()
	selPause(ph)
	selMenuOnTop(t, ph, "Kasir Pilih "+m)
	NoSideScroll(t, ph)
	stinShot(ph, "choice-analytics-filter-open-390")
	sheet.TestID("filter-user").Role("option", "Kasir Pilih "+m).Click()
	ph.ExpectURL(`[?&]user=` + u.ID)
}
