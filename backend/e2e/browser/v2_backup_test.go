package browser

import (
	"context"
	"fmt"
	"io"
	"net"
	"slices"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	backupv1 "github.com/justmart/backend/gen/backup_iface/v1"
	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
)

// Pengaturan ▸ Cadangan of frontend_v2: backups and the in-app restore.
//
// The restore runs for real in the test shop: on SQLite it copies the backup
// into the live database in place (restore_sqlite.go), so the server keeps its
// pool and no restart is needed.

// cfgShopName is what the owner types to confirm a restore (no app title set).
const cfgShopName = "Justmart"

// cfgAllowMaintenance lets a page log the 503s its requests get while the
// maintenance gate is closed (the app shows its own screen for them).
func cfgAllowMaintenance() PageOption {
	return func(o *san_e2e.PageOptions) {
		o.AllowConsole = append(o.AllowConsole, "503 (Service Unavailable)")
	}
}

// cfgHeld is one /api request held open, so a restore that closes the
// maintenance gate waits on it (step "Menunggu transaksi yang sedang berjalan")
// for as long as the test needs to look at the gate being closed.
type cfgHeld struct {
	conn net.Conn
	done bool
}

// cfgHold opens a request whose body is not fully sent yet: the gate counts it
// as running until cfgHeld.Release sends the rest.
func cfgHold(t *testing.T, s *Shop) *cfgHeld {
	t.Helper()
	addr := strings.TrimPrefix(s.URL, "http://")
	c, err := net.Dial("tcp", addr)
	if err != nil {
		t.Fatal(err)
	}
	_, err = fmt.Fprintf(c, "POST /api/settings_iface.v1.SettingsService/GetBranding HTTP/1.1\r\nHost: %s\r\n"+
		"Content-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{", addr)
	if err != nil {
		t.Fatal(err)
	}
	time.Sleep(300 * time.Millisecond) // the server dispatches it into the gate
	h := &cfgHeld{conn: c}
	t.Cleanup(func() { h.Release(t) })
	return h
}

// Release finishes the held request (the restore then goes on).
func (h *cfgHeld) Release(t *testing.T) {
	t.Helper()
	if h.done {
		return
	}
	h.done = true
	defer h.conn.Close()
	_, _ = h.conn.Write([]byte("}"))
	_ = h.conn.SetReadDeadline(time.Now().Add(10 * time.Second))
	b, _ := io.ReadAll(h.conn)
	if !strings.HasPrefix(string(b), "HTTP/1.1 200") {
		t.Errorf("held request answered %q", strings.SplitN(string(b), "\r\n", 2)[0])
	}
}

// cfgWaitRestoring waits until the public restore status says a restore runs.
func cfgWaitRestoring(t *testing.T, s *Shop) {
	t.Helper()
	pub := s.Clients(Tokens{})
	deadline := time.Now().Add(15 * time.Second)
	for time.Now().Before(deadline) {
		r, err := pub.Backups.GetRestoreStatus(context.Background(), connect.NewRequest(&backupv1.GetRestoreStatusRequest{}))
		if err == nil && r.Msg.GetActive() {
			return
		}
		time.Sleep(100 * time.Millisecond)
	}
	t.Fatal("the restore never started")
}

func cfgBackup(t *testing.T, s *Shop) *backupv1.Backup {
	t.Helper()
	return rpc(s.As.Backups.CreateBackup(context.Background(),
		connect.NewRequest(&backupv1.CreateBackupRequest{}))).Must(t, "CreateBackup").GetBackup()
}

// cfgHasProduct reports whether a product with sku exists, asked as tok.
func cfgHasProduct(t *testing.T, s *Shop, tok Tokens, sku string) bool {
	t.Helper()
	r := rpc(s.Clients(tok).Products.ListProducts(context.Background(),
		connect.NewRequest(&inventoryv1.ListProductsRequest{Query: sku, Limit: 50, IncludeInactive: true}))).Must(t, "ListProducts")
	return slices.ContainsFunc(r.GetProducts(), func(p *inventoryv1.Product) bool { return p.GetSku() == sku })
}

// acceptance: BACKUP-14
func TestV2Settings_RestoreFromCadangan(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	before := s.Product(t, "SB"+m, "Sebelum Cadangan "+m, "pcs", 5000)
	older := cfgBackup(t, s)
	after := s.Product(t, "SS"+m, "Sesudah Cadangan "+m, "pcs", 5000)
	cfgBackup(t, s)

	// Where the older backup sits in the list (the picker shows the same order).
	list := rpc(s.As.Backups.ListBackups(context.Background(),
		connect.NewRequest(&backupv1.ListBackupsRequest{Limit: 50}))).Must(t, "ListBackups")
	idx := slices.IndexFunc(list.GetBackups(), func(b *backupv1.Backup) bool { return b.GetName() == older.GetName() })
	if idx < 0 {
		t.Fatalf("backup %s not listed", older.GetName())
	}

	p := s.OwnerPage(t, cfgAllowMaintenance())
	p.Goto("/settings?section=backups")
	p.Role("button", "Pulihkan…").Click()
	pick := p.TestID("restore-pick")
	san_e2e.Expect(pick).ToBeVisible()
	item := pick.CSS(`[data-scope="radio-group"][data-part="item"]`).Nth(idx)
	item.Click()
	san_e2e.Expect(item).ToHaveAttr("data-state", "checked")
	pick.Role("button", "Lanjut").Click()

	ask := p.Role("alertdialog", "/^Pulihkan cadangan/")
	san_e2e.Expect(ask).ToBeVisible()
	ask.Role("textbox", "").Fill(cfgShopName)

	held := cfgHold(t, s)
	ask.Role("button", "Pulihkan").Click()
	progress := p.TestID("restore-progress")
	san_e2e.Expect(progress.Text("Memulihkan data")).ToBeVisible()
	san_e2e.Expect(progress.Text("Menunggu transaksi yang sedang berjalan")).ToBeVisible()
	held.Release(t)

	san_e2e.Expect(progress.Text("Pemulihan selesai")).ToBeVisible()
	san_e2e.Expect(progress.Text("Mengeluarkan semua pengguna")).ToBeVisible()
	// Every step ticked (a check icon per step, no spinner left).
	san_e2e.Expect(progress.CSS("li svg.lucide-circle-check-big, li svg.lucide-check-circle-2, li svg.lucide-circle-check")).ToHaveCount(5)

	// The app goes to sign-in; sign in again.
	p.ExpectURL(`/login$`)
	p.CSS(`input[name="email"]`).Fill(ownerEmail)
	p.CSS(`input[name="password"]`).Fill(ownerPassword)
	p.CSS(`button[type="submit"]`).Click()
	p.ExpectURL(`^[^?]*/(\?.*)?$`)

	// The data is the backup's.
	p.Goto("/products")
	san_e2e.Expect(p.Text(before.GetName()).First()).ToBeVisible()
	san_e2e.Expect(p.Text(after.GetName())).ToHaveCount(0)
	tok := s.Login(t, ownerEmail, ownerPassword)
	if !cfgHasProduct(t, s, tok, before.GetSku()) || cfgHasProduct(t, s, tok, after.GetSku()) {
		t.Fatalf("after the restore: %s present=%v (want true), %s present=%v (want false)",
			before.GetSku(), cfgHasProduct(t, s, tok, before.GetSku()), after.GetSku(), cfgHasProduct(t, s, tok, after.GetSku()))
	}

	// A "Sebelum pulihkan" backup is listed.
	p.Goto("/settings?section=backups")
	san_e2e.Expect(p.Role("table", "Daftar cadangan").Text("/^Sebelum pulihkan/").First()).ToBeVisible()
}

// acceptance: BACKUP-15
func TestV2Settings_OtherSessionSeesRestoring(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	cashier := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir "+marker())
	tok := s.Login(t, cashier.Email, cashier.Password)
	b := cfgBackup(t, s)

	pc := s.Page(t, tok, s.MainWarehouse, cfgAllowMaintenance())
	pc.Goto("/orders")
	san_e2e.Expect(pc.Role("heading", "/./").First()).ToBeVisible()

	// The owner restores (over the API: BACKUP-14 drives the owner's screen);
	// a held request keeps the gate closed while the cashier looks.
	held := cfgHold(t, s)
	errc := make(chan error, 1)
	go func() {
		_, err := s.As.Backups.RestoreBackup(context.Background(),
			connect.NewRequest(&backupv1.RestoreBackupRequest{Name: b.GetName(), Confirm: cfgShopName}))
		errc <- err
	}()
	cfgWaitRestoring(t, s)

	pc.Goto("/")
	screen := pc.TestID("maintenance-screen")
	san_e2e.Expect(screen).ToBeVisible()
	san_e2e.Expect(screen.Text("Sedang memulihkan data")).ToBeVisible()

	held.Release(t)
	select {
	case err := <-errc:
		if err != nil {
			t.Fatalf("RestoreBackup: %v", err)
		}
	case <-time.After(30 * time.Second):
		t.Fatal("the restore did not finish")
	}
	// Done: the page reloads by itself and lands on sign-in.
	pc.ExpectURL(`/login$`)
	san_e2e.Expect(pc.CSS(`input[name="email"]`)).ToBeVisible()
	san_e2e.Expect(screen).ToBeHidden()
}

// acceptance: BACKUP-16
func TestV2Settings_CadanganOnPhone(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	b1 := cfgBackup(t, s)
	b2 := cfgBackup(t, s)

	p := s.OwnerPage(t, Phone())
	p.Goto("/settings")
	p.TestID("settings-open-backups").Click()
	p.ExpectURL(`[?&]section=backups`)

	for _, b := range []*backupv1.Backup{b1, b2} {
		san_e2e.Expect(p.Role("button", "Unduh "+b.GetName())).ToBeVisible()
	}
	// Cards on a phone, not a table.
	san_e2e.Expect(p.Role("table", "Daftar cadangan")).ToBeHidden()
	san_e2e.Expect(p.Text("Jadwal").First()).ToBeVisible()
	san_e2e.Expect(p.Label("Jam cadangan otomatis")).ToBeVisible()
	san_e2e.Expect(p.Text("Pulihkan dari cadangan").First()).ToBeVisible()
	san_e2e.Expect(p.Role("button", "Pulihkan…")).ToBeVisible()
	NoSideScroll(t, p)
}
