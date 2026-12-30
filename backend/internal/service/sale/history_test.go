package sale_test

import (
	"context"
	"encoding/json"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	authifacev1 "github.com/justmart/backend/gen/auth_iface/v1"
	historyifacev1 "github.com/justmart/backend/gen/history_iface/v1"
	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/history"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
	salesvc "github.com/justmart/backend/internal/service/sale"
	"github.com/justmart/backend/internal/service/servicetest"
)

// Riwayat on orders (card HS1, docs/acceptances/app/history.md).

func person(t *testing.T, db *gorm.DB, email, name, role string) (string, context.Context) {
	t.Helper()
	u := model.User{Email: email, Name: name, PasswordHash: "x", Role: role, Active: true}
	require.NoError(t, db.Create(&u).Error)
	return u.ID, servicetest.CtxAs(context.Background(), role, u.ID)
}

func saleEvents(t *testing.T, svc *salesvc.SaleService, ctx context.Context, saleID string) []*historyifacev1.DocumentEvent {
	t.Helper()
	resp, err := svc.ListSaleEvents(ctx, connect.NewRequest(&posifacev1.ListSaleEventsRequest{SaleId: saleID, Limit: 100}))
	require.NoError(t, err)
	return resp.Msg.Events
}

// oldestFirst lists the actions in the order they happened.
func oldestFirst(evs []*historyifacev1.DocumentEvent) []string {
	out := make([]string, len(evs))
	for i := range evs {
		out[len(evs)-1-i] = evs[i].Action
	}
	return out
}

func evDetail(t *testing.T, ev *historyifacev1.DocumentEvent) map[string]any {
	t.Helper()
	var d map[string]any
	require.NoError(t, json.Unmarshal([]byte(ev.DetailJson), &d))
	return d
}

func eventOf(t *testing.T, evs []*historyifacev1.DocumentEvent, action string) *historyifacev1.DocumentEvent {
	t.Helper()
	for _, ev := range evs {
		if ev.Action == action {
			return ev
		}
	}
	t.Fatalf("no %s in %v", action, oldestFirst(evs))
	return nil
}

// acceptance: HIST-12
func TestHistory_SaleCreatedByWhoPressedBayar(t *testing.T) {
	t.Parallel()
	f := newCreditFixture(t)
	dewiID, dewiCtx := person(t, f.db, "dewi@hist.test", "Dewi", "CASHIER")
	id := startDraft(t, f.svc, dewiCtx)
	_, err := f.svc.AddItem(dewiCtx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: id, ProductId: f.product, Qty: 2}))
	require.NoError(t, err)
	_, err = f.svc.CompleteSale(dewiCtx, connect.NewRequest(&posifacev1.CompleteSaleRequest{SaleId: id, PaymentSource: cash, PaidAmount: 50_000}))
	require.NoError(t, err)
	evs := saleEvents(t, f.svc, f.ctx, id)
	require.Equal(t, []string{history.SaleCreated}, oldestFirst(evs))
	ev := evs[0]
	require.Equal(t, dewiID, ev.ActorUserId)
	require.Equal(t, "Dewi", ev.ActorName)
	require.Equal(t, authifacev1.Role_ROLE_CASHIER, ev.ActorRole)
	d := evDetail(t, ev)
	require.EqualValues(t, 20_000, d["total"])
	require.Equal(t, "CASH", d["source"])
	require.Equal(t, "Kas", d["account"])
	require.EqualValues(t, 30_000, d["change"])
}

// acceptance: HIST-13
func TestHistory_TempoDownPaymentAndPaymentsWho(t *testing.T) {
	t.Parallel()
	f := newCreditFixture(t)
	s := f.credit(t, 5, f.customer, 14, 10_000)
	d := evDetail(t, eventOf(t, saleEvents(t, f.svc, f.ctx, s.Id), history.SaleCreated))
	require.Equal(t, true, d["credit"])
	require.EqualValues(t, 10_000, d["down_payment"])
	require.EqualValues(t, 40_000, d["remaining"])
	require.Equal(t, dateIn(14), d["due_date"])

	rinaID, rinaCtx := person(t, f.db, "rina@hist.test", "Rina", "PHARMACIST")
	_, err := f.svc.ReceiveSalePayment(rinaCtx, connect.NewRequest(&posifacev1.ReceiveSalePaymentRequest{SaleId: s.Id, Amount: 15_000, PaymentSource: cash}))
	require.NoError(t, err)
	_, err = f.svc.ReceiveSalePayment(f.ctx, connect.NewRequest(&posifacev1.ReceiveSalePaymentRequest{SaleId: s.Id, Amount: 25_000, PaymentSource: cash}))
	require.NoError(t, err)
	evs := saleEvents(t, f.svc, f.ctx, s.Id)
	require.Equal(t, []string{history.SaleCreated, history.SalePaymentReceived, history.SalePaymentReceived}, oldestFirst(evs))
	last, first := evs[0], evs[1]
	require.Equal(t, rinaID, first.ActorUserId)
	require.EqualValues(t, 15_000, evDetail(t, first)["amount"])
	require.EqualValues(t, 25_000, evDetail(t, first)["remaining"])
	require.Equal(t, f.ownerID, last.ActorUserId)
	require.Equal(t, true, evDetail(t, last)["settled"])
	require.Equal(t, "Kas", evDetail(t, last)["account"])
}

// acceptance: HIST-14
func TestHistory_RefundWhoAndRefundedBy(t *testing.T) {
	t.Parallel()
	f := newCreditFixture(t)
	s := f.cashSale(t, 2, "")
	heriID, heriCtx := person(t, f.db, "heri@hist.test", "Heri", "OWNER")
	resp, err := f.svc.RefundSale(heriCtx, connect.NewRequest(&posifacev1.RefundSaleRequest{SaleId: s.Id, Reason: "salah resep", Restock: true}))
	require.NoError(t, err)
	require.Equal(t, heriID, resp.Msg.Sale.RefundedBy)
	var row model.Sale
	require.NoError(t, f.db.Where("id = ?", s.Id).First(&row).Error)
	require.Equal(t, heriID, common.Deref(row.RefundedBy))

	ev := eventOf(t, saleEvents(t, f.svc, f.ctx, s.Id), history.SaleRefunded)
	require.Equal(t, heriID, ev.ActorUserId)
	d := evDetail(t, ev)
	require.Equal(t, "salah resep", d["reason"])
	require.Equal(t, true, d["restocked"])
	require.EqualValues(t, 20_000, d["amount"])
	require.EqualValues(t, 20_000, d["paid_back"])
	require.Equal(t, "Kas", d["account"])
	item := d["items"].([]any)[0].(map[string]any)
	require.Equal(t, "Vitamin", item["product"])
	require.EqualValues(t, 2, item["qty"])
}

// acceptance: HIST-15
func TestHistory_DraftVoidedWho(t *testing.T) {
	t.Parallel()
	f := newCreditFixture(t)
	id := f.draft(t, 1, "")
	_, err := f.svc.VoidSale(f.ctx, connect.NewRequest(&posifacev1.VoidSaleRequest{SaleId: id, Reason: "pelanggan batal"}))
	require.NoError(t, err)
	ev := eventOf(t, saleEvents(t, f.svc, f.ctx, id), history.SaleVoided)
	require.Equal(t, f.ownerID, ev.ActorUserId)
	require.Equal(t, "pelanggan batal", evDetail(t, ev)["reason"])
}

// acceptance: HIST-16
func TestHistory_ReceiptReprintAndWhatsAppWho(t *testing.T) {
	t.Parallel()
	f := newCreditFixture(t)
	s := f.cashSale(t, 1, "")
	bayuID, bayuCtx := person(t, f.db, "bayu@hist.test", "Bayu", "PHARMACIST")
	for _, ch := range []posifacev1.ReceiptShareChannel{
		posifacev1.ReceiptShareChannel_RECEIPT_SHARE_CHANNEL_BROWSER_PRINT,
		posifacev1.ReceiptShareChannel_RECEIPT_SHARE_CHANNEL_BROWSER_PRINT,
		posifacev1.ReceiptShareChannel_RECEIPT_SHARE_CHANNEL_WHATSAPP,
	} {
		_, err := f.svc.RecordReceiptShared(bayuCtx, connect.NewRequest(&posifacev1.RecordReceiptSharedRequest{SaleId: s.Id, Channel: ch}))
		require.NoError(t, err)
	}
	evs := saleEvents(t, f.svc, f.ctx, s.Id)
	require.Equal(t, []string{history.SaleCreated, history.SaleReceiptPrinted, history.SaleReceiptPrinted, history.SaleReceiptShared}, oldestFirst(evs))
	require.Equal(t, bayuID, evs[0].ActorUserId)
	require.Equal(t, "WHATSAPP", evDetail(t, evs[0])["channel"])
	require.Equal(t, false, evDetail(t, evs[1])["first"], "the second print reads \"dicetak ulang\"")
	require.Equal(t, true, evDetail(t, evs[2])["first"])

	// No channel: refused, nothing written.
	_, err := f.svc.RecordReceiptShared(bayuCtx, connect.NewRequest(&posifacev1.RecordReceiptSharedRequest{SaleId: s.Id}))
	require.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(err))
	require.Len(t, saleEvents(t, f.svc, f.ctx, s.Id), 4)
}

// acceptance: HIST-29
func TestHistory_ReceiptPrintedOverBluetooth(t *testing.T) {
	t.Parallel()
	f := newCreditFixture(t)
	s := f.cashSale(t, 1, "")
	kasirID, kasirCtx := person(t, f.db, "bt@hist.test", "Rina", "CASHIER")
	// The Kasir's own sale: the phone app prints it on the device's printer.
	require.NoError(t, f.db.Exec("UPDATE sales SET cashier_user_id = ? WHERE id = ?", kasirID, s.Id).Error)
	for range 2 {
		_, err := f.svc.RecordReceiptShared(kasirCtx, connect.NewRequest(&posifacev1.RecordReceiptSharedRequest{
			SaleId: s.Id, Channel: posifacev1.ReceiptShareChannel_RECEIPT_SHARE_CHANNEL_BLUETOOTH,
		}))
		require.NoError(t, err)
	}
	evs := saleEvents(t, f.svc, f.ctx, s.Id)
	require.Equal(t, []string{history.SaleCreated, history.SaleReceiptPrinted, history.SaleReceiptPrinted}, oldestFirst(evs))
	require.Equal(t, kasirID, evs[0].ActorUserId)
	require.Equal(t, "BLUETOOTH", evDetail(t, evs[0])["channel"])
	require.Equal(t, false, evDetail(t, evs[0])["first"], "the second Bluetooth print reads \"dicetak ulang\"")
	require.Equal(t, true, evDetail(t, evs[1])["first"])
}

// acceptance: HIST-17
func TestHistory_PrescriptionAttachedWho(t *testing.T) {
	t.Parallel()
	svc, ctx, db, ownerID := newSaleSvc(t)
	setPharmacyMode(t, db)
	prod := seedRxProduct(t, db, "rx-h", "Amoxicillin", 5_000)
	seedStock(t, db, prod, ownerID, 50)
	cust := seedCustomer(t, db, "Pak Budi")
	rx := seedPrescription(t, db, cust, ownerID, prod, 10)
	apoID, apoCtx := person(t, db, "apo@hist.test", "Sari", "APOTEKER")
	id := startDraft(t, svc, apoCtx)
	_, err := svc.AttachPrescription(apoCtx, connect.NewRequest(&posifacev1.AttachPrescriptionRequest{SaleId: id, PrescriptionId: rx}))
	require.NoError(t, err)
	ev := eventOf(t, saleEvents(t, svc, ctx, id), history.SaleRxAttached)
	require.Equal(t, apoID, ev.ActorUserId)
	require.Equal(t, authifacev1.Role_ROLE_APOTEKER, ev.ActorRole)
	require.Equal(t, rx, evDetail(t, ev)["rx_id"])
}

// acceptance: HIST-18
func TestHistory_RestaurantEachPersonsAction(t *testing.T) {
	t.Parallel()
	svc, ctx, db, ownerID := newSaleSvc(t)
	restaurantShop(t, db, 0, common.CounterFlowPayLater)
	saleID := cartOf(t, svc, ctx, db, ownerID, "rh-1", 20_000, 2)
	andiID, andiCtx := person(t, db, "andi@hist.test", "Andi", "CASHIER")
	_, err := svc.SendSale(andiCtx, connect.NewRequest(&posifacev1.SendSaleRequest{SaleId: saleID}))
	require.NoError(t, err)
	full, err := svc.GetSale(ctx, connect.NewRequest(&posifacev1.GetSaleRequest{Id: saleID}))
	require.NoError(t, err)
	_, err = svc.SetItemQuantity(ctx, connect.NewRequest(&posifacev1.SetItemQuantityRequest{
		SaleId: saleID, ItemId: full.Msg.Sale.Items[0].Id, Qty: 1, Reason: "kelamaan"}))
	require.NoError(t, err)
	_, err = svc.CompleteSale(andiCtx, connect.NewRequest(&posifacev1.CompleteSaleRequest{SaleId: saleID, PaymentSource: cash, PaidAmount: 20_000}))
	require.NoError(t, err)
	evs := saleEvents(t, svc, ctx, saleID)
	require.Equal(t, []string{history.SaleSent, history.SaleItemVoided, history.SaleCreated}, oldestFirst(evs))
	sent := eventOf(t, evs, history.SaleSent)
	require.Equal(t, andiID, sent.ActorUserId)
	require.Equal(t, "Andi", sent.ActorName)
	voided := eventOf(t, evs, history.SaleItemVoided)
	require.Equal(t, ownerID, voided.ActorUserId)
	require.Equal(t, "kelamaan", evDetail(t, voided)["reason"])
	require.Equal(t, andiID, eventOf(t, evs, history.SaleCreated).ActorUserId)
}

// acceptance: HIST-21
func TestHistory_SaleHistoryUnderGetSalesRule(t *testing.T) {
	t.Parallel()
	f := newCreditFixture(t)
	s := f.cashSale(t, 1, "") // the owner's sale
	_, kasirCtx := person(t, f.db, "kasir@hist.test", "Kasir Lain", "CASHIER")
	_, err := f.svc.ListSaleEvents(kasirCtx, connect.NewRequest(&posifacev1.ListSaleEventsRequest{SaleId: s.Id}))
	require.Equal(t, connect.CodePermissionDenied, connect.CodeOf(err), "a Kasir reads only their own order's history")
	_, err = f.svc.GetSale(kasirCtx, connect.NewRequest(&posifacev1.GetSaleRequest{Id: s.Id}))
	require.Equal(t, connect.CodePermissionDenied, connect.CodeOf(err), "same as opening it")
	// An Admin reads every order's full history.
	_, adminCtx := person(t, f.db, "admin@hist.test", "Admin", "PHARMACIST")
	require.Len(t, saleEvents(t, f.svc, adminCtx, s.Id), 1)
}

// A Tempo payment reaches Kas & bank with who received it (card HS1, Oleh).
// acceptance: FIN-50
func TestOleh_TempoPaymentCarriesWho(t *testing.T) {
	t.Parallel()
	f := newCreditFixture(t)
	s := f.credit(t, 3, f.customer, 7, 0)
	rinaID, rinaCtx := person(t, f.db, "rina2@hist.test", "Rina", "PHARMACIST")
	_, err := f.svc.ReceiveSalePayment(rinaCtx, connect.NewRequest(&posifacev1.ReceiveSalePaymentRequest{SaleId: s.Id, Amount: 30_000, PaymentSource: cash}))
	require.NoError(t, err)
	f.applyFinance(t)
	var es []model.FinancialAccountEntry
	require.NoError(t, f.db.Where("account_id = ? AND kind = ?", f.kas, "RECEIVABLE").Find(&es).Error)
	require.Len(t, es, 1)
	require.Equal(t, rinaID, common.Deref(es[0].ActorID))
}
