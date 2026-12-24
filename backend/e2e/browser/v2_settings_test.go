package browser

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	backupv1 "github.com/justmart/backend/gen/backup_iface/v1"
	settingsv1 "github.com/justmart/backend/gen/settings_iface/v1"
	warehousev1 "github.com/justmart/backend/gen/warehouse_iface/v1"
)

// Pengaturan of frontend_v2 (/settings, owner only).

// acceptance: SET-10
func TestV2Settings_UnsavedBarSaves(t *testing.T) {
	t.Parallel()
	// "Wajib scan resep" is a pharmacy setting: a retail shop has no such row.
	s := NewShop(t, V2(), Business("pharmacy"))
	name := "Toko Uji " + marker()

	p := s.OwnerPage(t)
	p.Goto("/settings")
	nameInput := p.CSS("#set-name")
	san_e2e.Expect(nameInput).ToBeVisible()
	nameInput.Fill(name)
	// "Wajib scan resep" is on by default: switch it off.
	p.CSS(`[data-scope="switch"][data-part="control"]`).First().Click()

	bar := p.TestID("settings-unsaved-bar")
	san_e2e.Expect(bar).ToBeVisible()
	san_e2e.Expect(bar).ToContainText("2 perubahan")

	// Opening another section with unsaved changes asks first; stay.
	p.TestID("settings-menu-units").Click()
	ask := p.Role("alertdialog", "Tinggalkan tanpa menyimpan?")
	san_e2e.Expect(ask).ToBeVisible()
	ask.Role("button", "Tetap di sini").Click()
	san_e2e.Expect(ask).ToBeHidden()
	san_e2e.Expect(bar).ToContainText("2 perubahan")

	p.TestID("settings-save").Click()
	san_e2e.Expect(p.Text("Pengaturan disimpan").First()).ToBeVisible()
	san_e2e.Expect(bar).ToBeHidden()
	// The menu (top bar brand) shows the new name.
	san_e2e.Expect(p.Text(name).First()).ToBeVisible()

	r := rpc(s.As.Settings.GetBussinessSettings(context.Background(),
		connect.NewRequest(&settingsv1.GetBussinessSettingsRequest{}))).Must(t, "GetBussinessSettings")
	if r.GetAppTitle() != name || r.GetRequirePrescription() {
		t.Fatalf("saved app_title=%q require_prescription=%v, want %q false", r.GetAppTitle(), r.GetRequirePrescription(), name)
	}
}

// acceptance: SET-11
func TestV2Settings_PhoneListShowsValues(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	s.Warehouse(t, "CB"+m[len(m)-4:], "Cabang Bekasi "+m)
	rpc(s.As.Backups.CreateBackup(context.Background(), connect.NewRequest(&backupv1.CreateBackupRequest{}))).Must(t, "CreateBackup")

	p := s.OwnerPage(t, Phone())
	p.Goto("/settings")
	san_e2e.Expect(p.TestID("settings-list")).ToBeVisible()
	san_e2e.Expect(p.TestID("settings-summary-general")).ToHaveText("Justmart")
	san_e2e.Expect(p.TestID("settings-summary-branches")).ToHaveText("2")
	san_e2e.Expect(p.TestID("settings-summary-backups")).ToContainText("/^tadi \\d{2}[.:]\\d{2}$/")
	san_e2e.Expect(p.TestID("settings-summary-remote")).ToHaveText("mati")
	san_e2e.Expect(p.TestID("settings-summary-updates")).ToHaveText("/^(dev|v.+)$/")
	NoSideScroll(t, p)

	p.TestID("settings-open-backups").Click()
	p.ExpectURL(`[?&]section=backups`)
	san_e2e.Expect(p.TestID("settings-list")).ToBeHidden()
	san_e2e.Expect(p.TestID("settings-back")).ToBeVisible()
	san_e2e.Expect(p.Role("button", "Cadangkan sekarang")).ToBeVisible()
	NoSideScroll(t, p)
}

// acceptance: SET-12
func TestV2Settings_BranchesListAndAdd(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	other := s.Warehouse(t, "CT"+m[len(m)-4:], "Cabang Tangerang "+m)
	mainName := ""
	r := rpc(s.As.Warehouses.ListWarehouses(context.Background(),
		connect.NewRequest(&warehousev1.ListWarehousesRequest{Limit: 100}))).Must(t, "ListWarehouses")
	for _, w := range r.GetWarehouses() {
		if w.GetIsDefault() {
			mainName = w.GetName()
		}
	}
	if mainName == "" {
		t.Fatal("no main warehouse")
	}

	p := s.OwnerPage(t)
	p.Goto("/settings?section=branches")
	table := p.Role("table", "Daftar cabang")
	san_e2e.Expect(table).ToBeVisible()
	san_e2e.Expect(table.Role("row", "").Filter(mainName).Text("Utama")).ToBeVisible()
	san_e2e.Expect(table.Role("row", "").Filter(other.Name).Text("Utama")).ToHaveCount(0)

	// Tambah cabang: saved at once, the row appears.
	added := "Cabang Bekasi " + m
	p.Role("button", "Tambah cabang").Click()
	dlg := p.Role("dialog", "")
	san_e2e.Expect(dlg).ToBeVisible()
	dlg.Label("/^Kode/").Fill("CB" + m[len(m)-4:])
	dlg.Label("/^Nama/").Fill(added)
	dlg.Role("button", "/^(Simpan|Tambah gudang)$/").Last().Click()
	san_e2e.Expect(p.Text("Cabang " + added + " ditambahkan")).ToBeVisible()
	san_e2e.Expect(table.Role("row", "").Filter(added)).ToBeVisible()

	// A row opens that warehouse's page.
	table.Role("row", "").Filter(other.Name).Click()
	p.ExpectURL(`/warehouses/` + other.ID + `$`)
	san_e2e.Expect(p.Role("heading", other.Name).First()).ToBeVisible()
}

// acceptance: SET-22
func TestV2Settings_SavedTunnelTokenLeavesNoUnsavedChange(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	p := s.OwnerPage(t)
	p.Goto("/settings?section=remote")
	field := p.CSS("#set-token")
	san_e2e.Expect(field).ToBeVisible()

	// The whole cloudflared command is refused on the field; nothing is saved.
	field.Fill("cloudflared.exe service install eyJhIjoiY29udG9oLXRva2VuLXBhbHN1In0")
	p.TestID("settings-save").Click()
	san_e2e.Expect(p.Text("/^Isi tokennya saja/").First()).ToBeVisible()

	// The token alone is saved, and the page is clean again: the token is
	// write-only (never read back), so the field empties and no "1 perubahan
	// belum disimpan" bar is left behind.
	field.Fill("eyJhIjoiY29udG9oLXRva2VuLXBhbHN1IiwidCI6IjEyMzQifQ")
	bar := p.TestID("settings-unsaved-bar")
	san_e2e.Expect(bar).ToContainText("1 perubahan")
	p.TestID("settings-save").Click()
	san_e2e.Expect(p.Text("Pengaturan disimpan").First()).ToBeVisible()
	san_e2e.Expect(bar).ToBeHidden()
	san_e2e.Expect(field).ToHaveValue("")
	san_e2e.Expect(p.Text("/^Tersimpan: /").First()).ToBeVisible()
	san_e2e.Expect(p.Role("button", "Hapus token")).ToBeVisible()

	r := rpc(s.As.Settings.GetTunnelSettings(context.Background(),
		connect.NewRequest(&settingsv1.GetTunnelSettingsRequest{}))).Must(t, "GetTunnelSettings")
	if !r.GetConfigured() {
		t.Fatal("the token was not saved")
	}
}
