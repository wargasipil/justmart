package browser

import (
	"context"
	"regexp"
	"testing"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	purchasingv1 "github.com/justmart/backend/gen/purchasing_iface/v1"
)

// Choosing the unit when goods come in (card CF2): Terima barang lets a line
// ordered in box come in as strips, and Tambah batch takes the price per box
// the invoice prints. Helpers: prefix unit.

// unitProduct seeds a product sold in tablet with a strip of 10 and a box of
// 100, both bought.
func unitProduct(t *testing.T, s *Shop, m string) *inventoryv1.Product {
	t.Helper()
	return s.Product(t, "UP-"+m, "Parasetamol Unit "+m, "tablet", 1000, Unit("strip", 10, 9000), Unit("box", 100, 85000))
}

// unitID is the id of p's unit called name.
func unitID(t *testing.T, p *inventoryv1.Product, name string) string {
	t.Helper()
	for _, u := range p.GetUnits() {
		if u.GetName() == name {
			return u.GetId()
		}
	}
	t.Fatalf("product %s has no unit %q", p.GetSku(), name)
	return ""
}

// unitLot reads p's lot with batch number no in the main warehouse.
func unitLot(t *testing.T, s *Shop, p *inventoryv1.Product, no string) *inventoryv1.Batch {
	t.Helper()
	r := rpc(s.As.Batches.ListBatches(context.Background(), stkIn(s.MainWarehouse, &inventoryv1.ListBatchesRequest{
		ProductId: p.GetId(), Limit: 100,
	}))).Must(t, "ListBatches")
	for _, b := range r.GetBatches() {
		if b.GetBatchNumber() == no {
			return b
		}
	}
	t.Fatalf("lot %s of %s not found", no, p.GetSku())
	return nil
}

// unitOpenPicker shows a native unit <select> with its options listed (a
// native drop-down is drawn by the OS and never lands in a screenshot), takes
// the shot, then puts it back.
func unitOpenPicker(p *san_e2e.Page, testID, shot string) {
	sel := `document.querySelector('[data-testid="` + testID + `"]')`
	var ok bool
	p.Evaluate(`(() => { const s = `+sel+`; if (!s) return false; s.size = s.options.length; s.style.height = "auto"; s.style.position = "relative"; s.style.zIndex = "5"; s.style.background = "var(--chakra-colors-bg-panel, white)"; s.focus(); return true; })()`, &ok)
	if !ok {
		p.T().Fatalf("no unit picker %s", testID)
	}
	p.Evaluate(`new Promise((r) => setTimeout(() => r(true), 400))`, &ok)
	stinShot(p, shot)
	p.Evaluate(`(() => { const s = `+sel+`; s.removeAttribute("size"); s.style.height = ""; s.style.position = ""; s.style.zIndex = ""; s.style.background = ""; return true; })()`, &ok)
}

// acceptance: RESTOCK-36
func TestV2Restock_ReceiveInAnotherUnit(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	ctx := context.Background()
	prod := unitProduct(t, s, m)
	sup := s.Supplier(t, "US"+m, "Pemasok Unit "+m)
	// 2 box at Rp 65.000 per box: 200 tablets at Rp 650.
	o := rpc(s.As.POs.CreatePurchaseOrder(ctx, connect.NewRequest(&purchasingv1.CreatePurchaseOrderRequest{
		SupplierId: sup.GetId(),
		Items: []*purchasingv1.PurchaseOrderItemInput{{
			ProductId: prod.GetId(), ProductUnitId: unitID(t, prod, "box"), OrderedQty: 2, PackCostPrice: 65000,
		}},
	}))).Must(t, "CreatePurchaseOrder").GetOrder()
	o = rpc(s.As.POs.SendPurchaseOrder(ctx, connect.NewRequest(&purchasingv1.SendPurchaseOrderRequest{Id: o.GetId()}))).
		Must(t, "SendPurchaseOrder").GetOrder()
	itemID := o.GetItems()[0].GetId()
	name := prod.GetName()
	tok := stkAdmin(t, s, "Admin "+m)

	// Desktop: the line starts in box; 5 strip come instead.
	p := s.Page(t, tok, s.MainWarehouse)
	p.Goto("/purchasing/" + o.GetId())
	p.Role("button", "Terima barang").First().Click()
	dlg := p.TestID("receive-dialog")
	san_e2e.Expect(dlg).ToBeVisible()
	picker := dlg.TestID("recv-" + itemID + "-unit")
	san_e2e.Expect(picker).ToHaveValue(unitID(t, prod, "box"))
	san_e2e.Expect(dlg.TestID("recv-" + itemID + "-left")).ToContainText("sisa 2 box")
	picker.SelectOption("strip (10)")
	// 2 box = 20 strip: the amount follows the unit.
	san_e2e.Expect(dlg.Role("textbox", "Datang "+name)).ToHaveValue("20")
	san_e2e.Expect(dlg.TestID("recv-" + itemID + "-left")).ToContainText("sisa 20 strip")
	// More than is left is refused in the form.
	dlg.Role("textbox", "Datang "+name).Fill("21")
	dashReceiveLine(dlg, name, "21", "UR1-"+m)
	dlg.Role("button", "/^Terima 21 strip/").Click()
	san_e2e.Expect(dlg.Text("0 sampai 20 strip")).ToBeVisible()
	dlg.Role("textbox", "Datang "+name).Fill("5")
	san_e2e.Expect(dlg.Text("= 50 tablet")).ToBeVisible()
	unitOpenPicker(p, "recv-"+itemID+"-unit", "receive-unit-1280")
	dlg.Role("button", "/^Terima 5 strip/").Click()
	san_e2e.Expect(dlg).ToBeHidden()

	lot := unitLot(t, s, prod, "UR1-"+m)
	if lot.GetCurrentQuantity() != 50 {
		t.Fatalf("received lot holds %d, want 50 (5 strip x 10)", lot.GetCurrentQuantity())
	}
	if lot.GetCostPrice() != 650 {
		t.Fatalf("lot cost per tablet %d, want 650 (65 000 / 100)", lot.GetCostPrice())
	}
	if lot.GetCostPackPrice() != 65000 || lot.GetCostPackFactor() != 100 {
		t.Fatalf("lot pack cost %d/%d, want 65000/100", lot.GetCostPackPrice(), lot.GetCostPackFactor())
	}

	// Phone: the rest (150 tablets) starts in strip, the unit fits the line.
	ph := s.Page(t, tok, s.MainWarehouse, Phone())
	ph.Goto("/purchasing/" + o.GetId())
	ph.Role("button", "Terima sisa").First().Click()
	pd := ph.TestID("receive-dialog")
	san_e2e.Expect(pd).ToBeVisible()
	san_e2e.Expect(pd.TestID("recv-" + itemID + "-unit")).ToHaveValue(unitID(t, prod, "strip"))
	san_e2e.Expect(pd.Role("textbox", "Datang "+name)).ToHaveValue("15")
	pd.TestID("recv-" + itemID + "-unit").SelectOption("box (100)")
	san_e2e.Expect(pd.TestID("recv-" + itemID + "-left")).ToContainText("sisa 1 box + 5 strip")
	pd.TestID("recv-" + itemID + "-unit").SelectOption("strip (10)")
	dashReceiveLine(pd, name, "15", "UR2-"+m)
	NoSideScroll(t, ph)
	unitOpenPicker(ph, "recv-"+itemID+"-unit", "receive-unit-390")
	pd.Role("button", "/^Terima 15 strip/").Click()
	san_e2e.Expect(pd).ToBeHidden()
	if got := stkOnHand(t, s, s.MainWarehouse, prod); got != 200 {
		t.Fatalf("after both deliveries %d tablets on hand, want 200", got)
	}
}

// acceptance: ADDBATCH-6
func TestV2StockIn_AddBatchInPack(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	prod := s.Product(t, "AP-"+m, "Vitamin Pak "+m, "tablet", 3000, Unit("box", 30, 85000))
	tok := stkAdmin(t, s, "Admin "+m)
	perBase := regexp.QuoteMeta("2.167") + " per tablet"

	// Desktop: 2 box at Rp 65.000 per box.
	p := s.Page(t, tok, s.MainWarehouse)
	p.Goto("/inventory/batches")
	p.Role("button", "Tambah batch").First().Click()
	dlg := p.TestID("add-batch-dialog")
	san_e2e.Expect(dlg).ToBeVisible()
	dlg.TestID("add-batch-product").Fill(prod.GetSku())
	dlg.Role("button", "/^"+prod.GetName()+"/").Click()
	dlg.TestID("add-batch-qty").Fill("2")
	dlg.TestID("add-batch-unit").SelectOption("box (30)")
	san_e2e.Expect(dlg.Text("= 60 tablet")).ToBeVisible()
	dlg.TestID("add-batch-number").Fill("AP1-" + m)
	dlg.TestID("add-batch-expiry").Fill("0330")
	san_e2e.Expect(dlg.Text("Harga modal per box")).ToBeVisible()
	dlg.TestID("add-batch-cost").Fill("65000")
	san_e2e.Expect(dlg.Text("/" + perBase + "/")).ToBeVisible()
	unitOpenPicker(p, "add-batch-unit", "add-batch-unit-1280")
	dlg.Role("button", "Simpan batch").Click()
	san_e2e.Expect(p.Text("Batch " + prod.GetName() + " ditambahkan")).ToBeVisible()

	lot := unitLot(t, s, prod, "AP1-"+m)
	if lot.GetCurrentQuantity() != 60 {
		t.Fatalf("lot holds %d, want 60 (2 box x 30)", lot.GetCurrentQuantity())
	}
	if lot.GetCostPrice() != 2167 || lot.GetCostPackPrice() != 65000 || lot.GetCostPackFactor() != 30 {
		t.Fatalf("lot cost %d per tablet, pack %d/%d; want 2167, 65000/30", lot.GetCostPrice(), lot.GetCostPackPrice(), lot.GetCostPackFactor())
	}

	// Phone: the unit picker and the per-base hint fit.
	ph := s.Page(t, tok, s.MainWarehouse, Phone())
	ph.Goto("/inventory/batches")
	ph.Role("button", "Tambah batch").First().Click()
	pd := ph.TestID("add-batch-dialog")
	san_e2e.Expect(pd).ToBeVisible()
	pd.TestID("add-batch-product").Fill(prod.GetSku())
	pd.Role("button", "/^"+prod.GetName()+"/").Click()
	pd.TestID("add-batch-qty").Fill("1")
	pd.TestID("add-batch-unit").SelectOption("box (30)")
	pd.TestID("add-batch-number").Fill("AP2-" + m)
	pd.TestID("add-batch-expiry").Fill("0330")
	pd.TestID("add-batch-cost").Fill("65000")
	san_e2e.Expect(pd.Text("/" + perBase + "/")).ToBeVisible()
	NoSideScroll(t, ph)
	unitOpenPicker(ph, "add-batch-unit", "add-batch-unit-390")
	pd.Role("button", "Simpan batch").Click()
	san_e2e.Expect(ph.Text("Batch " + prod.GetName() + " ditambahkan")).ToBeVisible()
	if got := stkOnHand(t, s, s.MainWarehouse, prod); got != 90 {
		t.Fatalf("after both lots %d tablets on hand, want 90", got)
	}
}
