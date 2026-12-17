package browser

import (
	"context"
	"errors"
	"strings"
	"testing"

	"connectrpc.com/connect"
	"github.com/glebarez/sqlite"
	"github.com/wargasipil/san_e2e"
	"gorm.io/gorm"
	gormlogger "gorm.io/gorm/logger"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	posv1 "github.com/justmart/backend/gen/pos_iface/v1"
	prescriptionv1 "github.com/justmart/backend/gen/prescription_iface/v1"
	userv1 "github.com/justmart/backend/gen/user_iface/v1"
)

// Business packs (config business.type): the app is core + ONLY the shop's
// pack. Another pack's pages are not in the router, its code is never
// downloaded, and the server refuses its APIs. Helpers carry the prefix pack.

// packScripts lists the script files the page has downloaded so far.
func packScripts(t *testing.T, p *san_e2e.Page) string {
	t.Helper()
	var out string
	p.Evaluate(`performance.getEntriesByType("resource").map((e) => e.name).filter((n) => n.endsWith(".js")).join(" ")`, &out)
	return out
}

// packNotFound opens path and expects the app's "page not found" screen.
func packNotFound(p *san_e2e.Page, path string) {
	p.Goto(path)
	san_e2e.Expect(p.Text("Halaman tidak ditemukan").First()).ToBeVisible()
}

// packSQL runs one statement on the shop's SQLite file (a state no RPC can
// write any more, e.g. a role or flag left from an earlier business type).
func packSQL(t *testing.T, s *Shop, sql string, args ...any) {
	t.Helper()
	db, err := gorm.Open(sqlite.Open("file:"+s.DBPath+"?_pragma=busy_timeout(5000)"), &gorm.Config{Logger: gormlogger.Default.LogMode(gormlogger.Silent)})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, _ := db.DB()
	defer sqlDB.Close()
	res := db.Exec(sql, args...)
	if res.Error != nil || res.RowsAffected != 1 {
		t.Fatalf("%s: %v (%d rows)", sql, res.Error, res.RowsAffected)
	}
}

// acceptance: PACK-9
func TestV2Pack_RetailHasNoPharmacyPages(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("retail"))
	p := s.OwnerPage(t)
	p.Goto("/")
	// The catalog is "Produk" and there is no Resep in the menu.
	san_e2e.Expect(p.Text("Produk").First()).ToBeVisible()
	san_e2e.Expect(p.Text("Obat")).ToHaveCount(0)
	san_e2e.Expect(p.Text("Resep")).ToHaveCount(0)

	// The pharmacy's URLs are not in a shop's router.
	packNotFound(p, "/prescriptions")
	packNotFound(p, "/prescriptions/new")
	packNotFound(p, "/prescriptions/00000000-0000-0000-0000-000000000001")

	// Only the retail pack was downloaded, never the pharmacy's code.
	js := packScripts(t, p)
	if !strings.Contains(js, "retailPack") || strings.Contains(js, "pharmacyPack") {
		t.Fatalf("scripts downloaded in a retail shop: %s", js)
	}
}

// acceptance: PACK-10
func TestV2Pack_PharmacyHasItsPages(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("pharmacy"))
	p := s.OwnerPage(t)
	p.Goto("/")
	san_e2e.Expect(p.Text("Obat").First()).ToBeVisible()
	san_e2e.Expect(p.Text("Resep").First()).ToBeVisible()

	p.Goto("/prescriptions")
	san_e2e.Expect(p.Text("Halaman tidak ditemukan")).ToHaveCount(0)
	san_e2e.Expect(p.Role("heading", "Resep").First()).ToBeVisible()

	js := packScripts(t, p)
	if !strings.Contains(js, "pharmacyPack") || strings.Contains(js, "retailPack") {
		t.Fatalf("scripts downloaded in a pharmacy: %s", js)
	}
}

// acceptance: PACK-11
func TestV2Pack_SettingsHaveNoBusinessTypeSwitch(t *testing.T) {
	t.Parallel()
	for _, bt := range []string{"retail", "pharmacy"} {
		t.Run(bt, func(t *testing.T) {
			t.Parallel()
			s := NewShop(t, V2(), Business(bt))
			p := s.OwnerPage(t)
			p.Goto("/settings?section=general")
			san_e2e.Expect(p.CSS("#set-name")).ToBeVisible()
			// No business type choice, not even a read-only row.
			for _, word := range []string{"/jenis usaha|mode usaha|tipe usaha/i", "/business (type|mode)/i"} {
				san_e2e.Expect(p.Text(word)).ToHaveCount(0)
			}
			// "Wajib scan resep" is a pharmacy setting.
			if bt == "pharmacy" {
				san_e2e.Expect(p.Text("Wajib scan resep").First()).ToBeVisible()
			} else {
				san_e2e.Expect(p.Text("Wajib scan resep")).ToHaveCount(0)
			}
		})
	}
}

// acceptance: PACK-12
func TestV2Pack_ServerRefusesAnotherPacksAPI(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	retail := NewShop(t, V2(), Business("retail"))
	_, err := retail.As.Prescriptions.ListPrescriptions(ctx, connect.NewRequest(&prescriptionv1.ListPrescriptionsRequest{Limit: 10}))
	var ce *connect.Error
	if !errors.As(err, &ce) || ce.Code() != connect.CodeUnimplemented || ce.Message() != "business.not_in_pack" {
		t.Fatalf("ListPrescriptions in a retail shop: %v, want Unimplemented business.not_in_pack", err)
	}
	_, err = retail.As.Sales.AttachPrescription(ctx, connect.NewRequest(&posv1.AttachPrescriptionRequest{}))
	if connect.CodeOf(err) != connect.CodeUnimplemented {
		t.Fatalf("AttachPrescription in a retail shop: %v, want Unimplemented", err)
	}
	// A core API works as before.
	rpc(retail.As.Sales.ListSales(ctx, connect.NewRequest(&posv1.ListSalesRequest{Limit: 1}))).Must(t, "ListSales (retail)")

	pharmacy := NewShop(t, V2(), Business("pharmacy"))
	rpc(pharmacy.As.Prescriptions.ListPrescriptions(ctx, connect.NewRequest(&prescriptionv1.ListPrescriptionsRequest{Limit: 10}))).
		Must(t, "ListPrescriptions (pharmacy)")
}

// acceptance: PACK-13
func TestV2Pack_RetailLeftoverApotekerWorksAsKasir(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("retail"))
	u := s.User(t, authv1.Role_ROLE_CASHIER, "Ani Santoso")
	// Left from when the shop was a pharmacy: a retail shop cannot make one.
	packSQL(t, s, "UPDATE users SET role = 'APOTEKER' WHERE id = ?", u.ID)

	// The owner is told, on Pengguna.
	owner := s.OwnerPage(t)
	owner.Goto("/users")
	san_e2e.Expect(owner.Text("/1 pengguna masih Apoteker/").First()).ToBeVisible()

	// The user works as a Kasir: the cashier's dashboard, no Resep.
	tok := s.Login(t, u.Email, u.Password)
	p := s.Page(t, tok, s.MainWarehouse)
	p.Goto("/")
	san_e2e.Expect(p.Text("/^Kasir · /").First()).ToBeVisible()
	san_e2e.Expect(p.Text("Apoteker")).ToHaveCount(0)
	san_e2e.Expect(p.Text("Resep")).ToHaveCount(0)
	packNotFound(p, "/prescriptions")
	// And the server treats the user as a Kasir too: a manager-only page's API is refused.
	_, err := s.Clients(tok).Users.ListUsers(context.Background(), connect.NewRequest(&userv1.ListUsersRequest{Limit: 1}))
	if connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("ListUsers as a leftover apoteker: %v, want PermissionDenied", err)
	}
}

// acceptance: PACK-14
func TestV2Pack_RetailShowsNoRxBadge(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("retail"))
	m := marker()
	// A product still flagged prescription-only (from an earlier pharmacy).
	amox := sellRxProduct(t, s, "AX"+m, "Amoxicillin "+m, "strip", 12000)
	s.Stock(t, amox, "LA"+m, 10, 8000)

	p := s.OwnerPage(t)
	p.Goto("/pos")
	search := p.TestID("pos-search")
	search.Fill(amox.GetName())
	row := p.TestID("result-" + amox.GetSku() + "-strip")
	san_e2e.Expect(row).ToBeVisible()
	san_e2e.Expect(row.Text("Resep")).ToHaveCount(0)
	san_e2e.Expect(row.Text("perlu resep")).ToHaveCount(0)
	// It sells like any product: straight into the cart, no prescription asked.
	row.Click()
	san_e2e.Expect(p.TestID("line-" + amox.GetSku())).ToBeVisible()
	san_e2e.Expect(p.TestID("pos-rx-dialog")).ToHaveCount(0)
}
