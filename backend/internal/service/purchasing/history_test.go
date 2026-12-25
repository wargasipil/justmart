package purchasing_test

import (
	"context"
	"encoding/json"
	"testing"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	authifacev1 "github.com/justmart/backend/gen/auth_iface/v1"
	historyifacev1 "github.com/justmart/backend/gen/history_iface/v1"
	pb "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/history"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/servicetest"
)

// Riwayat on restock orders and supplier returns (card HS1,
// docs/acceptances/app/history.md).

// staff adds a user with a name and role and returns a context acting as them.
func (e *poEnv) staff(t *testing.T, name, role string) (string, context.Context) {
	t.Helper()
	u := model.User{Email: uuid.NewString()[:8] + "@hist.test", Name: name, PasswordHash: "x", Role: role, Active: true}
	require.NoError(t, e.db.Create(&u).Error)
	return u.ID, servicetest.CtxAs(context.Background(), role, u.ID)
}

func (e *poEnv) poEvents(t *testing.T, poID string) []*historyifacev1.DocumentEvent {
	t.Helper()
	resp, err := e.pos.ListPurchaseOrderEvents(e.ctx, connect.NewRequest(&pb.ListPurchaseOrderEventsRequest{PurchaseOrderId: poID, Limit: 100}))
	require.NoError(t, err)
	require.EqualValues(t, len(resp.Msg.Events), resp.Msg.Total)
	return resp.Msg.Events
}

func (e *poEnv) rtnEvents(t *testing.T, id string) []*historyifacev1.DocumentEvent {
	t.Helper()
	resp, err := e.returns.ListPurchaseReturnEvents(e.ctx, connect.NewRequest(&pb.ListPurchaseReturnEventsRequest{PurchaseReturnId: id, Limit: 100}))
	require.NoError(t, err)
	return resp.Msg.Events
}

// actions lists the events' actions oldest first.
func actions(evs []*historyifacev1.DocumentEvent) []string {
	out := make([]string, len(evs))
	for i := range evs {
		out[len(evs)-1-i] = evs[i].Action
	}
	return out
}

func detail(t *testing.T, ev *historyifacev1.DocumentEvent) map[string]any {
	t.Helper()
	var d map[string]any
	require.NoError(t, json.Unmarshal([]byte(ev.DetailJson), &d))
	return d
}

func find(t *testing.T, evs []*historyifacev1.DocumentEvent, action string) *historyifacev1.DocumentEvent {
	t.Helper()
	for _, ev := range evs {
		if ev.Action == action {
			return ev
		}
	}
	t.Fatalf("no %s in %v", action, actions(evs))
	return nil
}

func ownerName(t *testing.T, e *poEnv) string {
	t.Helper()
	var u model.User
	require.NoError(t, e.db.Where("id = ?", e.ownerID).First(&u).Error)
	return u.Name
}

// acceptance: HIST-1
func TestHistory_POCreatedByWho(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup := e.seedSupplier(t, "S-H1", "PBF H1")
	prod := e.seedProduct(t, "P-H1", "Paracetamol", 2000)
	adminID, adminCtx := e.staff(t, "Bayu", "PHARMACIST")
	resp, err := e.pos.CreatePurchaseOrder(adminCtx, connect.NewRequest(&pb.CreatePurchaseOrderRequest{
		SupplierId: sup, Items: []*pb.PurchaseOrderItemInput{{ProductId: prod, OrderedQty: 3, UnitCostPrice: 1000}},
	}))
	require.NoError(t, err)
	evs := e.poEvents(t, resp.Msg.Order.Id)
	require.Len(t, evs, 1)
	ev := evs[0]
	require.Equal(t, history.POCreated, ev.Action)
	require.Equal(t, adminID, ev.ActorUserId)
	require.Equal(t, "Bayu", ev.ActorName)
	require.Equal(t, authifacev1.Role_ROLE_PHARMACIST, ev.ActorRole)
	require.False(t, ev.System)
	d := detail(t, ev)
	require.EqualValues(t, 1, d["lines"])
	require.EqualValues(t, 3000, d["total"])
}

// acceptance: HIST-2
func TestHistory_PODraftEditDiff(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup := e.seedSupplier(t, "S-H2", "PBF H2")
	para, box := e.seedProductWithBox(t, "P-H2a", "Paracetamol 500 mg", 100, 10)
	ome := e.seedProduct(t, "P-H2b", "Omeprazole 20 mg", 500)
	ibu := e.seedProduct(t, "P-H2c", "Ibuprofen", 300)
	resp, err := e.pos.CreatePurchaseOrder(e.ctx, connect.NewRequest(&pb.CreatePurchaseOrderRequest{
		SupplierId: sup, InvoiceNo: "F-1",
		Items: []*pb.PurchaseOrderItemInput{
			{ProductId: para, ProductUnitId: box, OrderedQty: 3, PackCostPrice: 50000},
			{ProductId: ibu, OrderedQty: 4, UnitCostPrice: 300},
		},
	}))
	require.NoError(t, err)
	po := resp.Msg.Order
	_, err = e.pos.UpdatePurchaseOrder(e.ctx, connect.NewRequest(&pb.UpdatePurchaseOrderRequest{
		Id: po.Id, InvoiceNo: "F-2", DueAt: "2027-01-31",
		Items: []*pb.PurchaseOrderItemInput{
			{ProductId: para, ProductUnitId: box, OrderedQty: 5, PackCostPrice: 52000},
			{ProductId: ome, OrderedQty: 10, UnitCostPrice: 500},
		},
	}))
	require.NoError(t, err)
	evs := e.poEvents(t, po.Id)
	require.Equal(t, []string{history.POCreated, history.POEdited}, actions(evs))
	d := detail(t, evs[0])
	require.EqualValues(t, 3*50000+4*300, d["total_from"])
	require.EqualValues(t, 5*52000+10*500, d["total_to"])
	var kinds []string
	for _, c := range d["changes"].([]any) {
		m := c.(map[string]any)
		kinds = append(kinds, m["kind"].(string))
		switch m["kind"] {
		case "qty":
			require.Equal(t, "Paracetamol 500 mg", m["product"])
			require.EqualValues(t, 3, m["from"])
			require.EqualValues(t, 5, m["to"])
			require.Equal(t, "box", m["unit"])
		case "price":
			require.EqualValues(t, 50000, m["from"])
			require.EqualValues(t, 52000, m["to"])
		case "added":
			require.Equal(t, "Omeprazole 20 mg", m["product"])
			require.EqualValues(t, 10, m["qty"])
		case "removed":
			require.Equal(t, "Ibuprofen", m["product"])
		case "field":
			require.Contains(t, []string{"invoice_no", "due_at"}, m["field"])
		}
	}
	require.ElementsMatch(t, []string{"qty", "price", "added", "removed", "field", "field"}, kinds)

	// Saving with nothing changed writes no line.
	_, err = e.pos.UpdatePurchaseOrder(e.ctx, connect.NewRequest(&pb.UpdatePurchaseOrderRequest{Id: po.Id, InvoiceNo: "F-2", DueAt: "2027-01-31"}))
	require.NoError(t, err)
	require.Len(t, e.poEvents(t, po.Id), 2)
}

// acceptance: HIST-3
// acceptance: HIST-4
// acceptance: HIST-6
func TestHistory_POSendReceivePayWho(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup := e.seedSupplier(t, "S-H3", "Sumber Jaya Farma")
	prod := e.seedProduct(t, "P-H3", "Amoxicillin", 2000)
	po := e.createPO(t, sup, prod, 10, 1000)
	sariID, sariCtx := e.staff(t, "Sari", "PHARMACIST")
	_, err := e.pos.SendPurchaseOrder(sariCtx, connect.NewRequest(&pb.SendPurchaseOrderRequest{Id: po.Id}))
	require.NoError(t, err)
	acc, _ := e.account(t, "Kas toko")
	_, err = e.payments.PayPurchase(sariCtx, connect.NewRequest(&pb.PayPurchaseRequest{PurchaseOrderId: po.Id, Amount: 4000, AccountId: acc}))
	require.NoError(t, err)
	_, err = e.payments.PayPurchase(e.ctx, connect.NewRequest(&pb.PayPurchaseRequest{PurchaseOrderId: po.Id, Amount: 1000}))
	require.NoError(t, err)
	rc, err := e.receipts.CreateReceipt(sariCtx, connect.NewRequest(&pb.CreateReceiptRequest{
		PurchaseOrderId: po.Id, InvoiceNo: "F-88231",
		Lines: []*pb.ReceiveLineInput{{PurchaseOrderItemId: po.Items[0].Id, Qty: 10, ExpiryDate: "2099-12-31", BatchNumber: "L1"}},
	}))
	require.NoError(t, err)

	evs := e.poEvents(t, po.Id)
	require.Equal(t, []string{history.POCreated, history.POSent, history.POPaid, history.POPaid, history.POReceived}, actions(evs))
	sent := find(t, evs, history.POSent)
	require.Equal(t, sariID, sent.ActorUserId)
	require.Equal(t, "Sumber Jaya Farma", detail(t, sent)["supplier"])
	paid := evs[1] // newest first: received, paid 1000, paid 4000, sent, created
	require.EqualValues(t, 1000, detail(t, paid)["amount"])
	require.Equal(t, true, detail(t, paid)["outside"])
	first := evs[2]
	require.Equal(t, sariID, first.ActorUserId)
	require.EqualValues(t, 4000, detail(t, first)["amount"])
	require.Equal(t, "Kas toko", detail(t, first)["account"])
	got := find(t, evs, history.POReceived)
	require.Equal(t, sariID, got.ActorUserId)
	d := detail(t, got)
	require.Equal(t, rc.Msg.Receipt.ReceiptNo, d["receipt_no"])
	require.Equal(t, "F-88231", d["invoice_no"])
	ln := d["lines"].([]any)[0].(map[string]any)
	require.Equal(t, "Amoxicillin", ln["product"])
	require.EqualValues(t, 10, ln["qty"])
}

// acceptance: HIST-5
func TestHistory_ReceiptCancelledAndReplaced(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup := e.seedSupplier(t, "S-H5", "PBF H5")
	prod := e.seedProduct(t, "P-H5", "Cetirizine", 2000)
	po := e.createPO(t, sup, prod, 10, 1000)
	e.sendPO(t, po.Id)
	rc := e.receiveFull(t, po.Id, po.Items[0].Id, 10, "L1")
	_, adminCtx := e.staff(t, "Rina", "PHARMACIST")
	rep, err := e.receipts.ReplaceReceipt(adminCtx, connect.NewRequest(&pb.ReplaceReceiptRequest{
		Id: rc, Reason: "salah jumlah",
		Lines: []*pb.ReceiveLineInput{{PurchaseOrderItemId: po.Items[0].Id, Qty: 8, ExpiryDate: "2099-12-31", BatchNumber: "L2"}},
	}))
	require.NoError(t, err)
	_, err = e.receipts.CancelReceipt(adminCtx, connect.NewRequest(&pb.CancelReceiptRequest{Id: rep.Msg.Receipt.Id, Reason: "barang kembali"}))
	require.NoError(t, err)

	evs := e.poEvents(t, po.Id)
	require.Equal(t, []string{history.POCreated, history.POSent, history.POReceived, history.POReceiptReplaced, history.POReceiptCancelled}, actions(evs))
	r := detail(t, find(t, evs, history.POReceiptReplaced))
	require.Equal(t, "salah jumlah", r["reason"])
	require.NotEmpty(t, r["old_receipt_no"])
	require.Equal(t, rep.Msg.Receipt.ReceiptNo, r["receipt_no"])
	c := find(t, evs, history.POReceiptCancelled)
	require.Equal(t, "Rina", c.ActorName)
	require.Equal(t, "barang kembali", detail(t, c)["reason"])
	require.Equal(t, rep.Msg.Receipt.ReceiptNo, detail(t, c)["receipt_no"])
}

// acceptance: HIST-7
func TestHistory_POReturnWhoAndValue(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup := e.seedSupplier(t, "S-H7", "PBF H7")
	prod := e.seedProduct(t, "P-H7", "Vitamin C", 2000)
	po := e.createPO(t, sup, prod, 10, 1000)
	e.sendPO(t, po.Id)
	rc := e.receiveFull(t, po.Id, po.Items[0].Id, 10, "L1")
	riID, _ := e.receiptItem(t, rc)
	bayuID, bayuCtx := e.staff(t, "Bayu", "PHARMACIST")
	_, err := e.returns.CreatePurchaseReturn(bayuCtx, connect.NewRequest(&pb.CreatePurchaseReturnRequest{
		PurchaseOrderId: po.Id, Reason: "rusak", Lines: []*pb.ReturnLineInput{{PurchaseReceiptItemId: riID, Qty: 2}},
	}))
	require.NoError(t, err)
	ret := find(t, e.poEvents(t, po.Id), history.POReturned)
	require.Equal(t, bayuID, ret.ActorUserId)
	d := detail(t, ret)
	require.EqualValues(t, 2000, d["value"])
	require.NotEmpty(t, d["return_no"])
	require.Equal(t, "rusak", d["reason"])
}

// acceptance: HIST-8
func TestHistory_AutoSelesaiIsSistem(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup := e.seedSupplier(t, "S-H8", "PBF H8")
	prod := e.seedProduct(t, "P-H8", "Antasida", 2000)

	// Paid first, then received: Selesai comes after the receipt.
	a := e.createPO(t, sup, prod, 5, 1000)
	e.sendPO(t, a.Id)
	e.pay(t, a.Id, 5000)
	e.receiveFull(t, a.Id, a.Items[0].Id, 5, "LA")
	evs := e.poEvents(t, a.Id)
	require.Equal(t, []string{history.POCreated, history.POSent, history.POPaid, history.POReceived, history.POClosed}, actions(evs))
	closed := evs[0]
	require.True(t, closed.System)
	require.Empty(t, closed.ActorUserId)
	require.Empty(t, closed.ActorName)

	// Received, then paid: Selesai comes after the payment.
	b := e.createPO(t, sup, prod, 5, 1000)
	e.sendPO(t, b.Id)
	e.receiveFull(t, b.Id, b.Items[0].Id, 5, "LB")
	e.pay(t, b.Id, 5000)
	require.Equal(t, []string{history.POCreated, history.POSent, history.POReceived, history.POPaid, history.POClosed}, actions(e.poEvents(t, b.Id)))
}

// acceptance: HIST-9
func TestHistory_POVoidedWhoAndReason(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup := e.seedSupplier(t, "S-H9", "PBF H9")
	prod := e.seedProduct(t, "P-H9", "Salep", 2000)
	po := e.createPO(t, sup, prod, 5, 1000)
	heriID, heriCtx := e.staff(t, "Heri", "OWNER")
	_, err := e.pos.VoidPurchaseOrder(heriCtx, connect.NewRequest(&pb.VoidPurchaseOrderRequest{Id: po.Id, Reason: "pemasok tutup"}))
	require.NoError(t, err)
	v := find(t, e.poEvents(t, po.Id), history.POVoided)
	require.Equal(t, heriID, v.ActorUserId)
	require.Equal(t, authifacev1.Role_ROLE_OWNER, v.ActorRole)
	require.Equal(t, "pemasok tutup", detail(t, v)["reason"])
}

// acceptance: HIST-10
func TestHistory_PODuplicatedFrom(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup := e.seedSupplier(t, "S-H10", "PBF H10")
	prod := e.seedProduct(t, "P-H10", "Kasa", 2000)
	src := e.createPO(t, sup, prod, 5, 1000)
	resp, err := e.pos.CreatePurchaseOrder(e.ctx, connect.NewRequest(&pb.CreatePurchaseOrderRequest{
		SupplierId: sup, CopiedFromId: src.Id,
		Items: []*pb.PurchaseOrderItemInput{{ProductId: prod, OrderedQty: 5, UnitCostPrice: 1000}},
	}))
	require.NoError(t, err)
	d := detail(t, find(t, e.poEvents(t, resp.Msg.Order.Id), history.POCreated))
	require.Equal(t, src.PoNo, d["copied_from"])
	// The source order is untouched.
	require.Equal(t, []string{history.POCreated}, actions(e.poEvents(t, src.Id)))
}

// acceptance: HIST-11
func TestHistory_SupplierReturnActions(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	_, _, _, _, lot := e.poLot(t, "H11", 10, 1000)
	ret := e.prepare(t, line(lot, 4))
	e.send(t, ret.Id)
	full := ret
	_, err := e.settle(&pb.SettleSupplierReturnRequest{Id: ret.Id, MoneyForm: pb.ReturnMoneyForm_RETURN_MONEY_FORM_CREDIT,
		Lines: []*pb.SettleLineInput{money(full.Items[0].Id, 4000)}})
	require.NoError(t, err)
	evs := e.rtnEvents(t, ret.Id)
	require.Equal(t, []string{history.RTNCreated, history.RTNSent, history.RTNSettled, history.RTNDone}, actions(evs))
	s := detail(t, find(t, evs, history.RTNSettled))
	require.EqualValues(t, 1, s["round"])
	require.EqualValues(t, 4000, s["money"])
	for _, ev := range evs {
		require.Equal(t, e.ownerID, ev.ActorUserId)
	}

	// Cancelled while Disiapkan.
	other := e.prepare(t, line(lot, 1))
	_, err = e.returns.CancelSupplierReturn(e.ctx, connect.NewRequest(&pb.CancelSupplierReturnRequest{Id: other.Id, Reason: "tidak jadi"}))
	require.NoError(t, err)
	c := find(t, e.rtnEvents(t, other.Id), history.RTNCancelled)
	require.Equal(t, "tidak jadi", detail(t, c)["reason"])
}

// acceptance: HIST-19
func TestHistory_FailedActionWritesNothing(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup := e.seedSupplier(t, "S-H19", "PBF H19")
	prod := e.seedProduct(t, "P-H19", "Kapas", 2000)
	po := e.createPO(t, sup, prod, 5, 1000)
	// Paying more than owed is refused: no "Dibayar" line.
	_, err := e.payments.PayPurchase(e.ctx, connect.NewRequest(&pb.PayPurchaseRequest{PurchaseOrderId: po.Id, Amount: 999999}))
	require.Error(t, err)
	// Sending twice: the second is refused.
	e.sendPO(t, po.Id)
	_, err = e.pos.SendPurchaseOrder(e.ctx, connect.NewRequest(&pb.SendPurchaseOrderRequest{Id: po.Id}))
	require.Error(t, err)
	// An edit that fails half-way (a bad line after the delete) rolls back
	// its line too.
	_, err = e.pos.UpdatePurchaseOrder(e.ctx, connect.NewRequest(&pb.UpdatePurchaseOrderRequest{
		Id: po.Id, Items: []*pb.PurchaseOrderItemInput{{ProductId: prod, OrderedQty: 0, UnitCostPrice: 1000}},
	}))
	require.Error(t, err)
	require.Equal(t, []string{history.POCreated, history.POSent}, actions(e.poEvents(t, po.Id)))
}

// acceptance: HIST-20
func TestHistory_ActorSnapshotSurvivesRenameAndDelete(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup := e.seedSupplier(t, "S-H20", "PBF H20")
	prod := e.seedProduct(t, "P-H20", "Plester", 2000)
	bayuID, bayuCtx := e.staff(t, "Bayu", "PHARMACIST")
	resp, err := e.pos.CreatePurchaseOrder(bayuCtx, connect.NewRequest(&pb.CreatePurchaseOrderRequest{
		SupplierId: sup, Items: []*pb.PurchaseOrderItemInput{{ProductId: prod, OrderedQty: 2, UnitCostPrice: 1000}},
	}))
	require.NoError(t, err)
	poID := resp.Msg.Order.Id
	// Renamed and moved to another role later: the line keeps what was true.
	require.NoError(t, e.db.Model(&model.User{}).Where("id = ?", bayuID).Updates(map[string]any{"name": "Bayu Baru", "role": "CASHIER"}).Error)
	ev := e.poEvents(t, poID)[0]
	require.Equal(t, "Bayu", ev.ActorName)
	require.Equal(t, authifacev1.Role_ROLE_PHARMACIST, ev.ActorRole)

	// A line by someone whose user row is gone keeps the name too.
	ghostID, ghostCtx := e.staff(t, "Dewi", "CASHIER")
	require.NoError(t, e.db.Transaction(func(tx *gorm.DB) error {
		return history.Record(ghostCtx, tx, history.DocPurchaseOrder, poID, history.POSent, nil)
	}))
	require.NoError(t, e.db.Exec("DELETE FROM users WHERE id = ?", ghostID).Error)
	ev = e.poEvents(t, poID)[0]
	require.Equal(t, ghostID, ev.ActorUserId)
	require.Equal(t, "Dewi", ev.ActorName)
	require.Equal(t, authifacev1.Role_ROLE_CASHIER, ev.ActorRole)
}

// acceptance: HIST-21
func TestHistory_POHistoryAccessMatchesTheOrder(t *testing.T) {
	t.Parallel()
	policy := auth.BuildPolicy()
	same := func(open, hist string) {
		t.Helper()
		require.Equal(t, policy[open].AllowedRoles, policy[hist].AllowedRoles, hist)
		require.NotEmpty(t, policy[hist].AllowedRoles, hist)
	}
	same("/purchasing_iface.v1.PurchaseOrderService/GetPurchaseOrder", "/purchasing_iface.v1.PurchaseOrderService/ListPurchaseOrderEvents")
	same("/purchasing_iface.v1.PurchaseReturnService/GetPurchaseReturn", "/purchasing_iface.v1.PurchaseReturnService/ListPurchaseReturnEvents")
	same("/pos_iface.v1.SaleService/GetSale", "/pos_iface.v1.SaleService/ListSaleEvents")

	e := newPOEnv(t)
	_, err := e.pos.ListPurchaseOrderEvents(e.ctx, connect.NewRequest(&pb.ListPurchaseOrderEventsRequest{PurchaseOrderId: uuid.NewString()}))
	require.Equal(t, connect.CodeNotFound, connect.CodeOf(err))
}

// acceptance: HIST-22
func TestHistory_NewestFirstAndPaged(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup := e.seedSupplier(t, "S-H22", "PBF H22")
	prod := e.seedProduct(t, "P-H22", "Masker", 1000)
	po := e.createPO(t, sup, prod, 10, 1000)
	e.sendPO(t, po.Id)
	for i := 0; i < 5; i++ {
		e.pay(t, po.Id, 1000)
	}
	page := func(limit, offset int32) *pb.ListPurchaseOrderEventsResponse {
		resp, err := e.pos.ListPurchaseOrderEvents(e.ctx, connect.NewRequest(&pb.ListPurchaseOrderEventsRequest{PurchaseOrderId: po.Id, Limit: limit, Offset: offset}))
		require.NoError(t, err)
		return resp.Msg
	}
	p1, p2, p3 := page(3, 0), page(3, 3), page(3, 6)
	require.EqualValues(t, 7, p1.Total)
	require.Len(t, p1.Events, 3)
	require.Len(t, p2.Events, 3)
	require.Len(t, p3.Events, 1)
	require.Equal(t, history.POCreated, p3.Events[0].Action)
	require.Equal(t, history.POPaid, p1.Events[0].Action)
	require.GreaterOrEqual(t, p1.Events[0].AtUnix, p3.Events[0].AtUnix)
	seen := map[string]bool{}
	for _, p := range []*pb.ListPurchaseOrderEventsResponse{p1, p2, p3} {
		for _, ev := range p.Events {
			require.False(t, seen[ev.Id], "an event on two pages")
			seen[ev.Id] = true
		}
	}
}

// A restock payment reaches Kas & bank with who paid it (card HS1, Oleh).
// acceptance: FIN-50
func TestOleh_SupplierPaymentCarriesWho(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup := e.seedSupplier(t, "S-O1", "PBF O1")
	prod := e.seedProduct(t, "P-O1", "Kapsul", 2000)
	po := e.createPO(t, sup, prod, 5, 1000)
	e.sendPO(t, po.Id) // a draft cannot be paid (card BF2)
	acc, fin := e.account(t, "Kas toko")
	sariID, sariCtx := e.staff(t, "Sari", "PHARMACIST")
	_, err := e.payments.PayPurchase(sariCtx, connect.NewRequest(&pb.PayPurchaseRequest{PurchaseOrderId: po.Id, Amount: 2000, AccountId: acc}))
	require.NoError(t, err)
	e.applyMoney(t, fin)
	var es []model.FinancialAccountEntry
	require.NoError(t, e.db.Where("account_id = ? AND kind = ?", acc, "SUPPLIER_PAYMENT").Find(&es).Error)
	require.Len(t, es, 1)
	require.NotNil(t, es[0].ActorID)
	require.Equal(t, sariID, *es[0].ActorID)
}
