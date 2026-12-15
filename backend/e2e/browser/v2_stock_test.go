package browser

import (
	"context"
	"regexp"
	"strconv"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	stocktakev1 "github.com/justmart/backend/gen/stocktake_iface/v1"
	warehousev1 "github.com/justmart/backend/gen/warehouse_iface/v1"
)

// Stock screens of frontend_v2: Batch (/inventory/batches), Mutasi stok
// (/inventory/movements) and Stok opname (/inventory/stocktake + its counting
// sheet). The helpers below (prefix stk) are shared with v2_transfer_test.go
// and v2_agreement_test.go.

// stkIn is a request that names the warehouse it acts in (X-Warehouse-Id), the
// way the SPA sends its active warehouse.
func stkIn[T any](warehouseID string, msg *T) *connect.Request[T] {
	r := connect.NewRequest(msg)
	if warehouseID != "" {
		r.Header().Set("X-Warehouse-Id", warehouseID)
	}
	return r
}

// stkDay is today shifted by days, as YYYY-MM-DD (expiry dates relative to now).
func stkDay(days int) string { return time.Now().AddDate(0, 0, days).Format("2006-01-02") }

// stkLot puts qty base units of p into warehouseID as one lot.
func stkLot(t *testing.T, s *Shop, warehouseID string, p *inventoryv1.Product, batchNo, expiry string, qty, cost int64) *inventoryv1.Batch {
	t.Helper()
	r := rpc(s.As.Batches.CreateBatch(context.Background(), stkIn(warehouseID, &inventoryv1.CreateBatchRequest{
		ProductId: p.GetId(), BatchNumber: batchNo, ExpiryDate: expiry, CostPrice: cost, InitialQuantity: qty,
	}))).Must(t, "CreateBatch "+batchNo)
	return r.GetBatch()
}

// stkLots is p's lots in warehouseID by batch number, with what is left of each there.
func stkLots(t *testing.T, s *Shop, warehouseID string, p *inventoryv1.Product) map[string]int64 {
	t.Helper()
	r := rpc(s.As.Batches.ListBatches(context.Background(), stkIn(warehouseID, &inventoryv1.ListBatchesRequest{
		ProductId: p.GetId(), Limit: 100,
	}))).Must(t, "ListBatches")
	out := map[string]int64{}
	for _, b := range r.GetBatches() {
		out[b.GetBatchNumber()] = b.GetCurrentQuantity()
	}
	return out
}

// stkOnHand is the total of p in warehouseID.
func stkOnHand(t *testing.T, s *Shop, warehouseID string, p *inventoryv1.Product) int64 {
	t.Helper()
	var n int64
	for _, q := range stkLots(t, s, warehouseID, p) {
		n += q
	}
	return n
}

// stkMovements is warehouseID's ledger rows of type kind (UNSPECIFIED = all) for p.
func stkMovements(t *testing.T, s *Shop, warehouseID string, p *inventoryv1.Product, kind inventoryv1.MovementType) []*inventoryv1.StockMovement {
	t.Helper()
	r := rpc(s.As.Movements.ListMovements(context.Background(), connect.NewRequest(&inventoryv1.ListMovementsRequest{
		ProductId: p.GetId(), Type: kind, Limit: 100, WarehouseId: warehouseID,
	}))).Must(t, "ListMovements")
	return r.GetMovements()
}

// stkWarehouseName is the name of warehouse id.
func stkWarehouseName(t *testing.T, s *Shop, id string) string {
	t.Helper()
	r := rpc(s.As.Warehouses.ListWarehouses(context.Background(),
		connect.NewRequest(&warehousev1.ListWarehousesRequest{Limit: 100}))).Must(t, "ListWarehouses")
	for _, w := range r.GetWarehouses() {
		if w.GetId() == id {
			return w.GetName()
		}
	}
	t.Fatalf("warehouse %s not found", id)
	return ""
}

// stkAdmin signs in a new Admin (PHARMACIST) with access to the given warehouses
// (and MAIN, its default).
func stkAdmin(t *testing.T, s *Shop, name string, warehouses ...Warehouse) Tokens {
	t.Helper()
	u := s.User(t, authv1.Role_ROLE_PHARMACIST, name, warehouses...)
	return s.Login(t, u.Email, u.Password)
}

var stkRGB = regexp.MustCompile(`rgba?\((\d+),\s*(\d+),\s*(\d+)`)

// stkIsRed fails t unless the CSS colour css is a red (red clearly above green and blue).
func stkIsRed(t *testing.T, what, css string) {
	t.Helper()
	m := stkRGB.FindStringSubmatch(css)
	if m == nil {
		t.Fatalf("%s: no colour (%q)", what, css)
	}
	r, _ := strconv.Atoi(m[1])
	g, _ := strconv.Atoi(m[2])
	b, _ := strconv.Atoi(m[3])
	if r < 120 || r < g+60 || r < b+60 {
		t.Fatalf("%s is not red: %s", what, css)
	}
}

// stkTextColor is the computed colour of the innermost element under root whose
// text starts with prefix ("" when none).
func stkTextColor(p *san_e2e.Page, rootSelector, prefix string) string {
	var c string
	p.Evaluate(`(() => {
		const root = document.querySelector(`+strconv.Quote(rootSelector)+`);
		if (!root) return "";
		const el = [...root.querySelectorAll("span")].find((e) => e.children.length === 0 && e.textContent.trim().startsWith(`+strconv.Quote(prefix)+`));
		return el ? getComputedStyle(el).color : "";
	})()`, &c)
	return c
}

// acceptance: STOCK-21
func TestV2Stock_DisposeExpiredLot(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	prod := s.Product(t, "EXP"+m, "Sirup Lama "+m, "botol", 15000)
	lot := "EXP-" + m
	stkLot(t, s, s.MainWarehouse, prod, lot, stkDay(-10), 6, 9000)
	tok := stkAdmin(t, s, "Admin "+m)

	p := s.Page(t, tok, s.MainWarehouse)
	p.Goto("/inventory/batches")
	p.TestID("quick-expired").Click()
	dispose := p.Role("button", "Musnahkan batch "+lot)
	san_e2e.Expect(dispose).ToBeVisible()
	dispose.Click()
	dlg := p.Role("dialog", "")
	san_e2e.Expect(dlg).ToBeVisible()
	san_e2e.Expect(dlg).ToContainText("Musnahkan batch " + lot)
	dlg.Role("button", "Musnahkan").Click()
	san_e2e.Expect(p.Text("Batch " + lot + " dimusnahkan")).ToBeVisible()

	// The lot leaves the list.
	san_e2e.Expect(p.CSS("[data-testid=batch-list]").Text(lot)).ToBeHidden()
	san_e2e.Expect(p.Role("button", "Musnahkan batch "+lot)).ToBeHidden()

	// Mutasi stok: a Musnah row, its quantity in red.
	p.Goto("/inventory/movements")
	row := p.Role("row", "").Filter(prod.GetName()).Filter("Musnah")
	san_e2e.Expect(row).ToBeVisible()
	san_e2e.Expect(row).ToContainText("−6")
	stkIsRed(t, "the Musnah quantity", stkTextColor(p, "[data-testid=movement-list]", "−6"))

	// API: the lot is empty and the ledger holds the write-off.
	if left := stkLots(t, s, s.MainWarehouse, prod)[lot]; left != 0 {
		t.Fatalf("lot %s still holds %d after Musnahkan", lot, left)
	}
	wo := stkMovements(t, s, s.MainWarehouse, prod, inventoryv1.MovementType_MOVEMENT_TYPE_WRITE_OFF)
	if len(wo) != 1 || wo[0].GetQty() != -6 {
		t.Fatalf("want one WRITE_OFF of -6, got %v", wo)
	}
}

// acceptance: STOCK-22
func TestV2Stock_MovementsOfAnotherWarehouse(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	w2 := s.Warehouse(t, "GB"+m[len(m)-4:], "Gudang Belakang "+m)
	mainProd := s.Product(t, "MA"+m, "Teh Utama "+m, "pcs", 5000)
	backProd := s.Product(t, "BK"+m, "Kopi Belakang "+m, "pcs", 7000)
	stkLot(t, s, s.MainWarehouse, mainProd, "MA-"+m, "2099-12-31", 10, 3000)
	stkLot(t, s, w2.ID, backProd, "BK-"+m, "2099-12-31", 20, 4000)
	mainName := stkWarehouseName(t, s, s.MainWarehouse)

	p := s.OwnerPage(t)
	p.Goto("/inventory/movements")
	list := p.CSS("[data-testid=movement-list]")
	san_e2e.Expect(list.Text(mainProd.GetName()).First()).ToBeVisible()
	san_e2e.Expect(list.Text(backProd.GetName())).ToHaveCount(0)

	picker := p.TestID("warehouse-picker")
	san_e2e.Expect(picker).ToContainText(mainName)
	picker.Click()
	p.Role("menuitemradio", w2.Name).Click()

	san_e2e.Expect(picker).ToContainText(w2.Name)
	san_e2e.Expect(list.Text(backProd.GetName()).First()).ToBeVisible()
	san_e2e.Expect(list.Text(mainProd.GetName())).ToHaveCount(0)

	// The active warehouse is still the main one: the SPA's stored choice did
	// not change (frontend_v2's top bar has no warehouse switcher; this is
	// the value it would show), and a fresh page opens on the main one again.
	var active string
	p.Evaluate(`localStorage.getItem("justmart_warehouse_id") || ""`, &active)
	if active != s.MainWarehouse {
		t.Fatalf("the active warehouse changed to %q (main is %q)", active, s.MainWarehouse)
	}
	p.Goto("/inventory/movements")
	san_e2e.Expect(p.TestID("warehouse-picker")).ToContainText(mainName)
	san_e2e.Expect(list.Text(mainProd.GetName()).First()).ToBeVisible()
}

// stkCount scans lot on the counting sheet and types the number counted.
func stkCount(p *san_e2e.Page, productName, lot string, counted int) {
	p.Label("Scan SKU atau batch").Fill(lot)
	p.Label("Scan SKU atau batch").Press("Enter")
	in := p.Label("Jumlah dihitung " + productName + ", batch " + lot)
	in.Fill(strconv.Itoa(counted))
	in.Press("Enter")
	san_e2e.Expect(p.TestID("diff-" + lot)).ToBeVisible()
}

// acceptance: OPNAME-12
func TestV2Stock_OpnameToCompletion(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	right := s.Product(t, "OPA"+m, "Sabun Cair "+m, "pcs", 12000)
	short := s.Product(t, "OPB"+m, "Sampo Botol "+m, "pcs", 25000)
	lotRight, lotShort := "OPA-"+m, "OPB-"+m
	stkLot(t, s, s.MainWarehouse, right, lotRight, "2099-12-31", 12, 8000)
	stkLot(t, s, s.MainWarehouse, short, lotShort, "2099-12-31", 10, 15000)
	tok := stkAdmin(t, s, "Admin "+m)
	name := "Opname rak " + m

	p := s.Page(t, tok, s.MainWarehouse)
	p.Goto("/inventory/stocktake")
	p.Role("button", "Mulai opname").Click()
	dlg := p.Role("dialog", "")
	san_e2e.Expect(dlg).ToBeVisible()
	dlg.Label("/^Nama/").Fill(name)
	dlg.Role("button", "Mulai opname").Click()
	p.ExpectURL(`/inventory/stocktake/[0-9a-f-]{36}$`)
	san_e2e.Expect(p.TestID("count-progress")).ToContainText("0 / 2 dihitung")

	// Scan both lots: one counted right, one 2 short.
	stkCount(p, right.GetName(), lotRight, 12)
	san_e2e.Expect(p.TestID("diff-" + lotRight)).ToHaveText("Cocok")
	stkCount(p, short.GetName(), lotShort, 8)
	san_e2e.Expect(p.TestID("diff-" + lotShort)).ToHaveText("-2")

	// The shortage is written off as Rusak.
	p.TestID("disposition-" + lotShort).Click()
	disp := p.Role("dialog", "")
	san_e2e.Expect(disp).ToContainText("Tindakan selisih " + lotShort)
	disp.Text(`/^Musnahkan \(write-off\)/`).Click()
	disp.TestID("write-off-kind").SelectOption("DAMAGED")
	disp.Role("button", "Simpan").Click()
	san_e2e.Expect(disp).ToBeHidden()
	san_e2e.Expect(p.TestID("disposition-" + lotShort)).ToHaveText("Musnah · Rusak")

	// Selesaikan opname, then Sesuaikan stok.
	p.Role("button", "Selesaikan opname").Click()
	fin := p.Role("dialog", "")
	san_e2e.Expect(fin).ToContainText("Selesaikan opname “" + name + "”?")
	fin.Role("button", "Sesuaikan stok").Click()
	san_e2e.Expect(p.Text("Opname “" + name + "” selesai")).ToBeVisible()
	p.ExpectURL(`/inventory/stocktake$`)

	// Selesai in the list.
	row := p.Role("row", "").Filter(name)
	san_e2e.Expect(row).ToContainText("Selesai")

	// Mutasi stok: Musnah -2.
	p.Goto("/inventory/movements")
	mv := p.Role("row", "").Filter(short.GetName()).Filter("Musnah")
	san_e2e.Expect(mv).ToBeVisible()
	san_e2e.Expect(mv).ToContainText("−2")

	// API: the short lot dropped by 2, the other one did not move.
	if got := stkLots(t, s, s.MainWarehouse, short)[lotShort]; got != 8 {
		t.Fatalf("short lot %s holds %d after the opname, want 8", lotShort, got)
	}
	if got := stkLots(t, s, s.MainWarehouse, right)[lotRight]; got != 12 {
		t.Fatalf("counted-right lot %s holds %d after the opname, want 12", lotRight, got)
	}
	wo := stkMovements(t, s, s.MainWarehouse, short, inventoryv1.MovementType_MOVEMENT_TYPE_WRITE_OFF)
	if len(wo) != 1 || wo[0].GetQty() != -2 {
		t.Fatalf("want one WRITE_OFF of -2 for %s, got %v", lotShort, wo)
	}
}

// stkRunning starts an opname in warehouseID over the API.
func stkRunning(t *testing.T, s *Shop, warehouseID, name string) *stocktakev1.StocktakeSession {
	t.Helper()
	return rpc(s.As.Stocktakes.StartStocktake(context.Background(),
		stkIn(warehouseID, &stocktakev1.StartStocktakeRequest{Name: name}))).Must(t, "StartStocktake").GetSession()
}

// stkStartRefused presses the start dialog's Mulai opname and expects the
// "still running" answer, then opens the running opname from it.
func stkStartRefused(t *testing.T, p *san_e2e.Page, warehouseName string, running *stocktakev1.StocktakeSession) {
	t.Helper()
	dlg := p.Role("dialog", "")
	san_e2e.Expect(dlg).ToContainText("Opname baru di " + warehouseName)
	dlg.Role("button", "Mulai opname").Click()
	ask := p.Role("alertdialog", "")
	san_e2e.Expect(ask).ToBeVisible()
	san_e2e.Expect(ask).ToContainText("Masih ada opname berjalan")
	san_e2e.Expect(ask).ToContainText(warehouseName + " sudah punya opname yang belum selesai (" + running.GetName() + ")")
	ask.Role("button", "Buka opname itu").Click()
	p.ExpectURL(`/inventory/stocktake/` + running.GetId() + `$`)
	san_e2e.Expect(p.Role("heading", "/"+regexp.QuoteMeta(running.GetName())+"/").First()).ToBeVisible()
}

// acceptance: OPNAME-13
func TestV2Stock_OneRunningOpnamePerWarehouse(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	w2 := s.Warehouse(t, "GD"+m[len(m)-4:], "Gudang Dua "+m)
	mainName := stkWarehouseName(t, s, s.MainWarehouse)
	runMain := stkRunning(t, s, s.MainWarehouse, "Opname utama "+m)
	runW2 := stkRunning(t, s, w2.ID, "Opname gudang dua "+m)

	// From Stok opname (the main warehouse).
	p := s.OwnerPage(t)
	p.Goto("/inventory/stocktake")
	p.Role("button", "Mulai opname").Click()
	stkStartRefused(t, p, mainName, runMain)

	// From the warehouse page.
	p.Goto("/warehouses/" + w2.ID)
	p.Role("button", "Mulai opname").First().Click()
	stkStartRefused(t, p, w2.Name, runW2)

	// Still one running opname per warehouse.
	for _, wh := range []string{s.MainWarehouse, w2.ID} {
		r := rpc(s.As.Stocktakes.ListStocktakes(context.Background(),
			stkIn(wh, &stocktakev1.ListStocktakesRequest{Status: "DRAFT", Limit: 10}))).Must(t, "ListStocktakes")
		if r.GetTotal() != 1 {
			t.Fatalf("warehouse %s has %d running opnames, want 1", wh, r.GetTotal())
		}
	}
}
