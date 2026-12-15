package browser

import (
	"context"
	"regexp"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/glebarez/sqlite"
	"github.com/wargasipil/san_e2e"
	"gorm.io/gorm"
	gormlogger "gorm.io/gorm/logger"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	warehousev1 "github.com/justmart/backend/gen/warehouse_iface/v1"
)

// Pindah stok screens of frontend_v2: the transfer form (from a warehouse
// page or the list), /inventory/transfers, one transfer and one transfer
// request (/inventory/transfers/requests/:id).

// stkPickProduct searches the transfer form for p (by SKU) and adds it.
func stkPickProduct(dlg san_e2e.Locator, p *inventoryv1.Product) {
	dlg.Label("Cari / scan produk").Fill(p.GetSku())
	dlg.Role("button", "/^"+regexp.QuoteMeta(p.GetName())+"/").Click()
	san_e2e.Expect(dlg.TestID("line-" + p.GetSku())).ToBeVisible()
}

// stkPickWarehouse chooses w in the transfer form's Dari ("from") or Ke ("to").
func stkPickWarehouse(p *san_e2e.Page, dlg san_e2e.Locator, side string, w Warehouse) {
	dlg.TestID(side).Role("combobox", "").Click()
	p.TestID(side + "-" + w.Code).Click()
	san_e2e.Expect(dlg.TestID(side)).ToContainText(w.Name)
}

// stkStockCell is the stock shown for product on a warehouse's "Stok per
// produk" tab.
func stkStockCell(p *san_e2e.Page, warehouseID string, prod *inventoryv1.Product) san_e2e.Locator {
	p.Goto("/warehouses/" + warehouseID + "?tab=stock")
	return p.Role("row", "").Filter(prod.GetSku())
}

// stkTransfer moves qty of lot from one warehouse to another over the API.
func stkTransfer(t *testing.T, s *Shop, from, to string, batchID string, qty int32, note string) *warehousev1.StockTransfer {
	t.Helper()
	return rpc(s.As.Transfers.CreateTransfer(context.Background(), connect.NewRequest(&warehousev1.CreateTransferRequest{
		FromWarehouseId: from, ToWarehouseId: to, Note: note,
		Lines: []*warehousev1.CreateTransferLineInput{{BatchId: batchID, Qty: qty}},
	}))).Must(t, "CreateTransfer").GetTransfer()
}

// stkBackdate moves a transfer's created_at into the past. No RPC takes a
// date (a transfer is stamped now), so the test writes the shop's own SQLite
// file (Shop.DBPath).
func stkBackdate(t *testing.T, s *Shop, transferID string, when time.Time) {
	t.Helper()
	db, err := gorm.Open(sqlite.Open("file:"+s.DBPath+"?_pragma=busy_timeout(5000)"), &gorm.Config{Logger: gormlogger.Default.LogMode(gormlogger.Silent)})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, _ := db.DB()
	defer sqlDB.Close()
	res := db.Exec("UPDATE stock_transfers SET created_at = ? WHERE id = ?", when, transferID)
	if res.Error != nil || res.RowsAffected != 1 {
		t.Fatalf("backdate transfer %s: %v (%d rows)", transferID, res.Error, res.RowsAffected)
	}
}

// acceptance: TRANSFER-10
func TestV2Stock_OwnerMovesStockBetweenWarehouses(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	first := s.Warehouse(t, "GA"+m[len(m)-4:], "Gudang Atas "+m)
	mainName := stkWarehouseName(t, s, s.MainWarehouse)
	prod := s.Product(t, "TRF"+m, "Minyak Goreng "+m, "pcs", 18000)
	// The later lot first, so the FEFO order is not just the creation order.
	late, early := "LATE-"+m, "EARLY-"+m
	stkLot(t, s, first.ID, prod, late, stkDay(300), 10, 14000)
	stkLot(t, s, first.ID, prod, early, stkDay(60), 5, 14000)

	p := s.OwnerPage(t)
	p.Goto("/warehouses/" + first.ID)
	p.Role("button", "Pindahkan stok").First().Click()
	dlg := p.Role("dialog", "")
	san_e2e.Expect(dlg).ToBeVisible()
	san_e2e.Expect(dlg.TestID("from")).ToContainText(first.Name)
	san_e2e.Expect(dlg.TestID("to")).ToContainText(mainName)
	stkPickProduct(dlg, prod)
	dlg.Label("Jumlah " + prod.GetName()).Fill("8") // over the first lot's 5
	san_e2e.Expect(dlg.TestID("pick-" + prod.GetSku())).ToHaveCount(2)
	san_e2e.Expect(dlg.TestID("pick-" + prod.GetSku()).First()).ToContainText(early)
	dlg.Role("button", "/^Pindahkan 1 /").Click()

	// The transfer page: two batch lines, the earliest expiry first.
	p.ExpectURL(`/inventory/transfers/[0-9a-f-]{36}$`)
	san_e2e.Expect(p.Text("/^TRF-/").First()).ToBeVisible()
	lines := p.TestID("card-items").Role("row", "").Filter(prod.GetName())
	san_e2e.Expect(lines).ToHaveCount(2)
	san_e2e.Expect(lines.Nth(0)).ToContainText(early)
	san_e2e.Expect(lines.Nth(0)).ToContainText("5")
	san_e2e.Expect(lines.Nth(1)).ToContainText(late)
	san_e2e.Expect(lines.Nth(1)).ToContainText("3")
	trfNo := p.Role("heading", "/^TRF-/").First().InnerText()

	// Both warehouses' stock and Pindah stok tabs show the move.
	san_e2e.Expect(stkStockCell(p, first.ID, prod)).ToContainText("7 pcs")
	san_e2e.Expect(stkStockCell(p, s.MainWarehouse, prod)).ToContainText("8 pcs")
	for _, wh := range []string{first.ID, s.MainWarehouse} {
		p.Goto("/warehouses/" + wh + "?tab=moves")
		san_e2e.Expect(p.Role("row", "").Filter(trfNo)).ToBeVisible()
	}

	if got := stkOnHand(t, s, first.ID, prod); got != 7 {
		t.Fatalf("%s holds %d after the move, want 7", first.Name, got)
	}
	if got := stkOnHand(t, s, s.MainWarehouse, prod); got != 8 {
		t.Fatalf("the main warehouse holds %d after the move, want 8", got)
	}
}

// stkDMY is a date as the kit's date fields read it (dd/mm/yyyy).
func stkDMY(d time.Time) string { return d.Format("02/01/2006") }

// acceptance: TRANSFER-11
func TestV2Stock_FindTransferByNumberAndPeriod(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	w2 := s.Warehouse(t, "GC"+m[len(m)-4:], "Gudang Cabang "+m)
	prod := s.Product(t, "FND"+m, "Gula Pasir "+m, "pcs", 16000)
	lot := stkLot(t, s, s.MainWarehouse, prod, "FND-"+m, "2099-12-31", 30, 12000)
	today := stkTransfer(t, s, s.MainWarehouse, w2.ID, lot.GetId(), 1, "hari ini "+m)
	nineDays := stkTransfer(t, s, s.MainWarehouse, w2.ID, lot.GetId(), 2, "sembilan hari "+m)
	twenty := stkTransfer(t, s, s.MainWarehouse, w2.ID, lot.GetId(), 3, "dua puluh hari "+m)
	now := time.Now()
	stkBackdate(t, s, nineDays.GetId(), now.AddDate(0, 0, -9))
	stkBackdate(t, s, twenty.GetId(), now.AddDate(0, 0, -20))
	tok := stkAdmin(t, s, "Admin "+m, w2)
	all := []*warehousev1.StockTransfer{today, nineDays, twenty}

	p := s.Page(t, tok, s.MainWarehouse)
	p.Goto("/inventory/transfers")
	rowOf := func(x *warehousev1.StockTransfer) san_e2e.Locator { return p.Role("row", "").Filter(x.GetTransferNo()) }
	trfRows := p.Role("row", "").Filter("/TRF-/")
	for _, x := range all {
		san_e2e.Expect(rowOf(x)).ToBeVisible()
	}

	// Search a TRF number: only that transfer.
	search := p.Label("Cari no transfer / catatan")
	search.Fill(nineDays.GetTransferNo())
	san_e2e.Expect(trfRows).ToHaveCount(1)
	san_e2e.Expect(rowOf(today)).ToBeHidden()
	san_e2e.Expect(rowOf(twenty)).ToBeHidden()
	san_e2e.Expect(rowOf(nineDays)).ToBeVisible()
	search.Fill("")
	san_e2e.Expect(trfRows).ToHaveCount(3)
	for _, x := range all {
		san_e2e.Expect(rowOf(x)).ToBeVisible()
	}

	// A period around the transfer of nine days ago: only it.
	p.TestID("filter").Click()
	period := p.Role("combobox", "Periode")
	period.Fill(stkDMY(now.AddDate(0, 0, -10)) + " – " + stkDMY(now.AddDate(0, 0, -8)))
	period.Press("Enter")
	san_e2e.Expect(p.TestID("filter")).ToContainText("Filter · 1")
	p.Press("Escape")
	san_e2e.Expect(trfRows).ToHaveCount(1)
	san_e2e.Expect(rowOf(nineDays)).ToBeVisible()
	san_e2e.Expect(rowOf(today)).ToBeHidden()
	san_e2e.Expect(rowOf(twenty)).ToBeHidden()

	// Clearing the period chip shows them all again.
	p.Role("button", "/^Hapus filter /").Click()
	san_e2e.Expect(trfRows).ToHaveCount(3)
	for _, x := range all {
		san_e2e.Expect(rowOf(x)).ToBeVisible()
	}
}

// acceptance: TRANSFER-27
func TestV2Stock_TokoAsksGudangApproves(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	toko := s.Warehouse(t, "TD"+m[len(m)-4:], "Toko Depan "+m)
	gudang := s.Warehouse(t, "GB"+m[len(m)-4:], "Gudang Belakang "+m)
	a := s.Product(t, "RQA"+m, "Beras Wangi "+m, "pcs", 70000)
	b := s.Product(t, "RQB"+m, "Tepung Terigu "+m, "pcs", 12000)
	stkLot(t, s, gudang.ID, a, "RQA-"+m, "2099-12-31", 20, 60000)
	stkLot(t, s, gudang.ID, b, "RQB-"+m, "2099-12-31", 30, 9000)
	cashier := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir Toko "+m, toko)
	ctok := s.Login(t, cashier.Email, cashier.Password)
	atok := stkAdmin(t, s, "Admin "+m)

	// The cashier asks for two products.
	cp := s.Page(t, ctok, toko.ID)
	cp.Goto("/inventory/transfers")
	cp.Role("button", "Minta stok").First().Click()
	dlg := cp.Role("dialog", "")
	san_e2e.Expect(dlg).ToBeVisible()
	stkPickWarehouse(cp, dlg, "from", gudang)
	stkPickWarehouse(cp, dlg, "to", toko)
	stkPickProduct(dlg, a)
	dlg.Label("Jumlah " + a.GetName()).Fill("4")
	stkPickProduct(dlg, b)
	dlg.Label("Jumlah " + b.GetName()).Fill("6")
	// A cashier's only save is the request ("Kirim permintaan"; owner/admin
	// get it as "Simpan sebagai permintaan" beside the direct move).
	dlg.Role("button", "/^(Kirim permintaan|Simpan sebagai permintaan)$/").Click()
	cp.ExpectURL(`/inventory/transfers/requests/[0-9a-f-]{36}$`)
	reqURL := cp.URL()
	san_e2e.Expect(cp.TestID("card-info")).ToContainText("Menunggu")
	reqNo := cp.Role("heading", "/^TRQ-/").First().InnerText()

	// The admin approves it from Perlu persetujuan.
	ap := s.Page(t, atok, s.MainWarehouse)
	ap.Goto("/inventory/transfers")
	ap.TestID("quick-approve").Click()
	ap.Role("row", "").Filter(reqNo).Click()
	ap.ExpectURL(`/inventory/transfers/requests/[0-9a-f-]{36}$`)
	ap.Role("button", "Setujui").First().Click()
	ask := ap.Role("alertdialog", "")
	san_e2e.Expect(ask).ToContainText("Setujui " + reqNo + "?")
	ask.Role("button", "Setujui").Click()
	san_e2e.Expect(ap.Text("/^" + regexp.QuoteMeta(reqNo) + " disetujui: stok dipindahkan \\(TRF-/")).ToBeVisible()
	info := ap.TestID("card-info")
	san_e2e.Expect(info).ToContainText("Disetujui")
	san_e2e.Expect(info.Role("link", "/^TRF-/")).ToBeVisible()

	// The cashier sees it approved with its transfer too.
	cp.Goto(reqURL)
	san_e2e.Expect(cp.TestID("card-info")).ToContainText("Disetujui")
	san_e2e.Expect(cp.TestID("card-info").Role("link", "/^TRF-/")).ToBeVisible()

	// Both warehouses' stock show the move.
	op := s.OwnerPage(t)
	san_e2e.Expect(stkStockCell(op, gudang.ID, a)).ToContainText("16 pcs")
	san_e2e.Expect(stkStockCell(op, gudang.ID, b)).ToContainText("24 pcs")
	san_e2e.Expect(stkStockCell(op, toko.ID, a)).ToContainText("4 pcs")
	san_e2e.Expect(stkStockCell(op, toko.ID, b)).ToContainText("6 pcs")
}

// acceptance: TRANSFER-28
func TestV2Stock_RejectRequestOnPhone(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	toko := s.Warehouse(t, "TD"+m[len(m)-4:], "Toko Depan "+m)
	gudang := s.Warehouse(t, "GB"+m[len(m)-4:], "Gudang Belakang "+m)
	prod := s.Product(t, "RJ"+m, "Kecap Manis "+m, "pcs", 9000)
	stkLot(t, s, gudang.ID, prod, "RJ-"+m, "2099-12-31", 15, 6000)
	req := rpc(s.As.TransferReqs.CreateTransferRequest(context.Background(), connect.NewRequest(&warehousev1.CreateTransferRequestRequest{
		FromWarehouseId: gudang.ID, ToWarehouseId: toko.ID,
		Lines: []*warehousev1.CreateTransferRequestLineInput{{ProductId: prod.GetId(), Qty: 5}},
	}))).Must(t, "CreateTransferRequest").GetRequest()
	tok := stkAdmin(t, s, "Admin "+m)
	reason := "Stok disimpan untuk promo " + m

	p := s.Page(t, tok, s.MainWarehouse, Phone())
	p.Goto("/inventory/transfers/requests/" + req.GetId())
	san_e2e.Expect(p.Text(req.GetRequestNo()).First()).ToBeVisible()
	p.Role("button", "Tolak").First().Click()
	dlg := p.Role("dialog", "")
	san_e2e.Expect(dlg).ToBeVisible()
	dlg.Label("/^Alasan/").Fill(reason)
	dlg.Role("button", "Tolak permintaan").Last().Click()
	san_e2e.Expect(p.Text(req.GetRequestNo() + " ditolak")).ToBeVisible()

	info := p.TestID("card-info")
	san_e2e.Expect(info).ToContainText("Ditolak")
	san_e2e.Expect(info).ToContainText(reason)
	NoSideScroll(t, p)

	// Nothing moved.
	if got := stkOnHand(t, s, gudang.ID, prod); got != 15 {
		t.Fatalf("%s holds %d after the rejection, want 15", gudang.Name, got)
	}
	if got := stkOnHand(t, s, toko.ID, prod); got != 0 {
		t.Fatalf("%s holds %d after the rejection, want 0", toko.Name, got)
	}
	got := rpc(s.As.TransferReqs.GetTransferRequest(context.Background(), connect.NewRequest(&warehousev1.GetTransferRequestRequest{Id: req.GetId()}))).Must(t, "GetTransferRequest").GetRequest()
	if got.GetStatus() != warehousev1.TransferRequestStatus_TRANSFER_REQUEST_STATUS_REJECTED || got.GetRejectReason() != reason || got.GetTransferId() != "" {
		t.Fatalf("request after Tolak: status %v reason %q transfer %q", got.GetStatus(), got.GetRejectReason(), got.GetTransferId())
	}
}
