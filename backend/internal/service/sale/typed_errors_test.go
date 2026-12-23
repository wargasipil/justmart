package sale_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/service/servicetest"
)

// Typed errors (docs/errors.md, card E2): the sale service's refusals carry
// the data a till needs to say what happened (the product, what is left and
// in which unit, the prescription, the dates), next to the unchanged token.
// Engine-agnostic: passes on SQLite and Postgres.

func saleErrOf(t *testing.T, err error, token string) *posifacev1.SaleServiceErr {
	t.Helper()
	require.Error(t, err)
	require.Equal(t, token, errs.Token(err), err.Error())
	se, ok := errs.Detail[*posifacev1.SaleServiceErr](err)
	require.True(t, ok, "want a SaleServiceErr detail, got %v", err)
	return se
}

// seedStripUnit adds a sellable "strip" unit of factor base units.
func seedStripUnit(t *testing.T, db *gorm.DB, productID string, factor int64, price int64) string {
	t.Helper()
	u := model.ProductUnit{ProductID: productID, Name: "strip", Factor: factor, SellPrice: price, Sellable: true, Purchasable: true, Active: true}
	require.NoError(t, db.Create(&u).Error)
	return u.ID
}

// A short line names the product, what is left and the unit it was sold in.
// acceptance: ERR-12
func TestTypedErrors_InsufficientStockNamesProductLeftAndUnit(t *testing.T) {
	t.Parallel()
	svc, ctx, db, ownerID := newSaleSvc(t)
	pid := seedProduct(t, db, "PCT-500", "Paracetamol 500", 500)
	strip := seedStripUnit(t, db, pid, 10, 4500)
	seedLot(t, db, pid, ownerID, "L-1", dateIn(300), 30) // 3 strips

	saleID := startDraft(t, svc, ctx)
	_, err := svc.AddItem(ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: saleID, ProductId: pid, ProductUnitId: strip, Qty: 5}))
	require.NoError(t, err)
	_, err = checkout(svc, ctx, saleID)
	require.Equal(t, connect.CodeFailedPrecondition, connect.CodeOf(err))
	require.Equal(t, "sale.insufficient_stock", errs.Token(err))
	is := errs.CommonOf(err).GetInsufficientStock()
	require.NotNil(t, is, "want CommonErr.insufficient_stock, got %v", err)
	require.Equal(t, pid, is.GetProductId())
	require.Equal(t, "Paracetamol 500", is.GetProductName())
	require.Equal(t, "strip", is.GetUnitName())
	require.Equal(t, int64(3), is.GetAvailable())
	require.Equal(t, int64(5), is.GetRequested())

	// 25 tablets do not make whole strips: the quantities fall back to the base unit.
	svc2, ctx2, db2, owner2 := newSaleSvc(t)
	pid2 := seedProduct(t, db2, "PCT-500", "Paracetamol 500", 500)
	strip2 := seedStripUnit(t, db2, pid2, 10, 4500)
	seedLot(t, db2, pid2, owner2, "L-1", dateIn(300), 25)
	sale2 := startDraft(t, svc2, ctx2)
	_, err = svc2.AddItem(ctx2, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: sale2, ProductId: pid2, ProductUnitId: strip2, Qty: 5}))
	require.NoError(t, err)
	_, err = checkout(svc2, ctx2, sale2)
	is = errs.CommonOf(err).GetInsufficientStock()
	require.Equal(t, "tab", is.GetUnitName())
	require.Equal(t, int64(25), is.GetAvailable())
	require.Equal(t, int64(50), is.GetRequested())
}

// Expired stock is never sold: the refusal says how much is expired, since
// when, and what can still be sold.
// acceptance: ERR-13
func TestTypedErrors_StockExpiredSaysHowMuchAndSince(t *testing.T) {
	t.Parallel()
	svc, ctx, db, ownerID := newSaleSvc(t)
	setPharmacyMode(t, db)
	pid := seedProduct(t, db, "AMX-1", "Amoxicillin", 1000)
	seedLot(t, db, pid, ownerID, "OLD", daysAgo(3), 3)
	seedLot(t, db, pid, ownerID, "NEW", dateIn(200), 2)

	saleID := draftWith(t, svc, ctx, pid, 4)
	_, err := checkout(svc, ctx, saleID)
	requireRefused(t, svc, ctx, db, saleID, err, "sale.stock_expired")
	se := saleErrOf(t, err, "sale.stock_expired").GetStockExpired()
	require.Equal(t, "Amoxicillin", se.GetProductName())
	require.Equal(t, "tab", se.GetUnitName())
	require.Equal(t, int64(3), se.GetExpired())
	require.Equal(t, int64(2), se.GetAvailable())
	require.Equal(t, int64(4), se.GetRequested())
	exp, _ := time.Parse(common.DateLayout, daysAgo(3))
	require.Equal(t, exp.Format(common.DateLayout), time.Unix(se.GetExpiredOnUnix(), 0).UTC().Format(common.DateLayout))
}

// The pharmacy gate names the product and the prescription it checked.
// acceptance: ERR-14
func TestTypedErrors_PrescriptionGateCarriesData(t *testing.T) {
	t.Parallel()
	svc, ctx, db, ownerID := newSaleSvc(t)
	setPharmacyMode(t, db)
	amox := seedRxProduct(t, db, "AMX-RX", "Amoxicillin 500", 1200)
	other := seedRxProduct(t, db, "CIP-RX", "Ciprofloxacin", 2000)
	seedStock(t, db, amox, ownerID, 50)
	seedStock(t, db, other, ownerID, 50)
	budi := seedCustomer(t, db, "Budi")
	ani := seedCustomer(t, db, "Ani")
	rxID := seedPrescription(t, db, budi, ownerID, amox, 2)
	var rx model.Prescription
	require.NoError(t, db.First(&rx, "id = ?", rxID).Error)
	rxNo := "RX-T-0001"
	require.NoError(t, db.Model(&rx).Update("rx_no", rxNo).Error)

	// No prescription on the cart.
	saleID := startDraft(t, svc, ctx)
	_, err := svc.AddItem(ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: saleID, ProductId: amox, Qty: 1}))
	r := saleErrOf(t, err, "sale.rx_required").GetRxRequired()
	require.Equal(t, amox, r.GetProductId())
	require.Equal(t, "Amoxicillin 500", r.GetProductName())

	// Another patient's prescription.
	_, err = svc.SetSaleCustomer(ctx, connect.NewRequest(&posifacev1.SetSaleCustomerRequest{SaleId: saleID, CustomerId: ani}))
	require.NoError(t, err)
	_, err = svc.AttachPrescription(ctx, connect.NewRequest(&posifacev1.AttachPrescriptionRequest{SaleId: saleID, PrescriptionId: rxID}))
	pd := saleErrOf(t, err, "sale.rx_patient_differs").GetRxPatientDiffers()
	require.Equal(t, rxNo, pd.GetRxNo())
	require.Equal(t, "Budi", pd.GetPatientName())
	require.Equal(t, "Ani", pd.GetCustomerName())

	// The right patient: the prescription covers 2 of Amoxicillin, nothing else.
	sale2 := startDraft(t, svc, ctx)
	_, err = svc.AttachPrescription(ctx, connect.NewRequest(&posifacev1.AttachPrescriptionRequest{SaleId: sale2, PrescriptionId: rxID}))
	require.NoError(t, err)
	_, err = svc.AddItem(ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: sale2, ProductId: amox, Qty: 3}))
	cl := saleErrOf(t, err, "sale.rx_covers_less").GetRxCoversLess()
	require.Equal(t, "Amoxicillin 500", cl.GetProductName())
	require.Equal(t, rxNo, cl.GetRxNo())
	require.Equal(t, "tab", cl.GetUnitName())
	require.Equal(t, int64(2), cl.GetRemaining())
	require.Equal(t, int64(3), cl.GetRequested())
	_, err = svc.AddItem(ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: sale2, ProductId: other, Qty: 1}))
	nc := saleErrOf(t, err, "sale.rx_not_covering").GetRxNotCovering()
	require.Equal(t, "Ciprofloxacin", nc.GetProductName())
	require.Equal(t, rxNo, nc.GetRxNo())

	// Detaching while a prescription-only line is in the cart names it.
	_, err = svc.AddItem(ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: sale2, ProductId: amox, Qty: 1}))
	require.NoError(t, err)
	_, err = svc.DetachPrescription(ctx, connect.NewRequest(&posifacev1.DetachPrescriptionRequest{SaleId: sale2}))
	ic := saleErrOf(t, err, "sale.rx_items_in_cart").GetRxItemsInCart()
	require.Equal(t, int32(1), ic.GetCount())
	require.Equal(t, "Amoxicillin 500", ic.GetProductName())

	// An expired prescription names itself, its status and its last day.
	expired := seedPrescription(t, db, budi, ownerID, amox, 5)
	past := time.Now().AddDate(0, 0, -100)
	require.NoError(t, db.Model(&model.Prescription{}).Where("id = ?", expired).
		Updates(map[string]any{"issued_at": past, "expires_at": past.AddDate(0, 0, 10), "rx_no": "RX-T-0002"}).Error)
	sale3 := startDraft(t, svc, ctx)
	_, err = svc.AttachPrescription(ctx, connect.NewRequest(&posifacev1.AttachPrescriptionRequest{SaleId: sale3, PrescriptionId: expired}))
	na := saleErrOf(t, err, "sale.rx_not_active").GetRxNotActive()
	require.Equal(t, "RX-T-0002", na.GetRxNo())
	require.Equal(t, "EXPIRED", na.GetStatus())
	require.NotZero(t, na.GetExpiresUnix())

	// An unknown prescription is the shared not-found, with its id.
	missing := "00000000-0000-0000-0000-00000000dead"
	_, err = svc.AttachPrescription(ctx, connect.NewRequest(&posifacev1.AttachPrescriptionRequest{SaleId: sale3, PrescriptionId: missing}))
	require.Equal(t, connect.CodeNotFound, connect.CodeOf(err))
	nf := errs.CommonOf(err).GetNotFound()
	require.Equal(t, "prescription", nf.GetEntity())
	require.Equal(t, missing, nf.GetId())
}

// A refund past the window names the sale, the window and its last day; a
// draft cannot be refunded or printed (not_completed, with its status).
// acceptance: ERR-15
func TestTypedErrors_RefundWindowAndNotCompleted(t *testing.T) {
	t.Parallel()
	svc, ctx, saleID := completedSaleAged(t, "rf-typed", 8*24*time.Hour)
	_, err := svc.RefundSale(ctx, connect.NewRequest(&posifacev1.RefundSaleRequest{SaleId: saleID, Restock: true}))
	require.Equal(t, connect.CodeFailedPrecondition, connect.CodeOf(err))
	rw := saleErrOf(t, err, "sale.refund_window_passed").GetRefundWindowPassed()
	require.Equal(t, saleID, rw.GetSaleId())
	require.NotEmpty(t, rw.GetSaleNo())
	require.Equal(t, int32(7), rw.GetWindowDays())
	require.Equal(t, int64(7*24*3600), rw.GetDeadlineUnix()-rw.GetCompletedUnix())
	require.Less(t, rw.GetDeadlineUnix(), time.Now().Unix())

	draft := startDraft(t, svc, ctx)
	_, err = svc.RefundSale(ctx, connect.NewRequest(&posifacev1.RefundSaleRequest{SaleId: draft}))
	nc := saleErrOf(t, err, "sale.not_completed").GetNotCompleted()
	require.Equal(t, draft, nc.GetSaleId())
	require.Equal(t, "DRAFT", nc.GetStatus())

	// A completed sale is frozen: changing it names its number and status.
	_, err = svc.AddItem(ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: saleID, ProductId: "x", Qty: 1}))
	nd := saleErrOf(t, err, "sale.not_draft").GetNotDraft()
	require.Equal(t, "COMPLETED", nd.GetStatus())
	require.Equal(t, rw.GetSaleNo(), nd.GetSaleNo())
}

// Payment and Tempo refusals carry the amounts and dates.
// acceptance: ERR-16
func TestTypedErrors_PaymentAndTempoCarryAmounts(t *testing.T) {
	t.Parallel()
	f := newCreditFixture(t)

	// Cash short of the total.
	id := f.draft(t, 2, "")
	_, err := f.svc.CompleteSale(f.ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{SaleId: id, PaymentSource: cash, PaidAmount: 15_000}))
	pl := saleErrOf(t, err, "sale.paid_too_low").GetPaidTooLow()
	require.Equal(t, int64(15_000), pl.GetPaidAmount())
	require.Equal(t, int64(20_000), pl.GetDueAmount())

	// Tempo needs a customer, a due date from today, a down payment below the total.
	_, err = f.svc.CompleteSale(f.ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{SaleId: id, IsCredit: true, DueDate: dateIn(7)}))
	require.NotNil(t, saleErrOf(t, err, "sale.credit_customer_required").GetCreditCustomerRequired())
	id2 := f.draft(t, 2, f.customer)
	_, err = f.svc.CompleteSale(f.ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{SaleId: id2, IsCredit: true, DueDate: daysAgo(2)}))
	dp := saleErrOf(t, err, "sale.credit_due_date_past").GetCreditDueDatePast()
	require.Equal(t, daysAgo(2), time.Unix(dp.GetDueUnix(), 0).Format(common.DateLayout))
	require.Equal(t, daysAgo(0), time.Unix(dp.GetTodayUnix(), 0).Format(common.DateLayout))
	_, err = f.svc.CompleteSale(f.ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{SaleId: id2, IsCredit: true, DueDate: "31-12-2099"}))
	require.Equal(t, "sale.credit_due_date_invalid", errs.Token(err))
	inv := errs.CommonOf(err).GetInvalidField()
	require.Equal(t, "due_date", inv.GetField())
	require.Equal(t, "date", inv.GetRule())
	_, err = f.svc.CompleteSale(f.ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{SaleId: id2, IsCredit: true, DueDate: dateIn(7), DownPayment: 20_000, PaymentSource: cash, PaidAmount: 20_000}))
	dpi := saleErrOf(t, err, "sale.credit_down_payment_invalid").GetCreditDownPaymentInvalid()
	require.Equal(t, int64(20_000), dpi.GetDownPaymentAmount())
	require.Equal(t, int64(20_000), dpi.GetTotalAmount())

	// Receiving a Tempo payment: more than owed names both amounts.
	sale := f.credit(t, 3, f.customer, 14, 0)
	_, err = f.receive(t, &posifacev1.ReceiveSalePaymentRequest{SaleId: sale.Id, Amount: 50_000, PaymentSource: cash})
	op := saleErrOf(t, err, "sale.overpay").GetOverpay()
	require.Equal(t, int64(50_000), op.GetPaymentAmount())
	require.Equal(t, int64(30_000), op.GetOutstandingAmount())
	_, err = f.receive(t, &posifacev1.ReceiveSalePaymentRequest{SaleId: sale.Id, Amount: 30_000, PaymentSource: cash})
	require.NoError(t, err)
	_, err = f.receive(t, &posifacev1.ReceiveSalePaymentRequest{SaleId: sale.Id, Amount: 1, PaymentSource: cash})
	as := saleErrOf(t, err, "sale.already_settled").GetAlreadySettled()
	require.Equal(t, sale.SaleNo, as.GetSaleNo())
	future := time.Now().Add(48 * time.Hour).Unix()
	_, err = f.receive(t, &posifacev1.ReceiveSalePaymentRequest{SaleId: sale.Id, Amount: 1, PaymentSource: cash, PaidOn: future})
	require.Equal(t, future, saleErrOf(t, err, "sale.paid_on_future").GetPaidOnFuture().GetPaidOnUnix())
	_, err = f.receive(t, &posifacev1.ReceiveSalePaymentRequest{SaleId: sale.Id, Amount: 0, PaymentSource: cash})
	require.Equal(t, "amount", errs.CommonOf(err).GetInvalidField().GetField())
}

// The till's everyday refusals use the shared forms: the field and its rule,
// the record and its id, who may not.
// acceptance: ERR-17
func TestTypedErrors_TillRefusalsUseSharedForms(t *testing.T) {
	t.Parallel()
	svc, ctx, db, ownerID := newSaleSvc(t)
	pid := seedProduct(t, db, "VIT-C", "Vitamin C", 5000)
	seedStock(t, db, pid, ownerID, 10)
	saleID := startDraft(t, svc, ctx)

	_, err := svc.AddItem(ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: saleID, ProductId: pid, Qty: 0}))
	inv := errs.CommonOf(err).GetInvalidField()
	require.Equal(t, "sale.qty_invalid", errs.Token(err))
	require.Equal(t, "qty", inv.GetField())
	require.Equal(t, int64(1), inv.GetMin())

	missing := "00000000-0000-0000-0000-00000000dead"
	_, err = svc.AddItem(ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: saleID, ProductId: missing, Qty: 1}))
	nf := errs.CommonOf(err).GetNotFound()
	require.Equal(t, connect.CodeNotFound, connect.CodeOf(err))
	require.Equal(t, "product", nf.GetEntity())
	require.Equal(t, missing, nf.GetId())

	require.NoError(t, db.Model(&model.Product{}).Where("id = ?", pid).Update("active", false).Error)
	_, err = svc.AddItem(ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: saleID, ProductId: pid, Qty: 1}))
	ar := errs.CommonOf(err).GetArchived()
	require.Equal(t, "product.archived", errs.Token(err))
	require.Equal(t, "Vitamin C", ar.GetName())
	require.NoError(t, db.Model(&model.Product{}).Where("id = ?", pid).Update("active", true).Error)

	_, err = svc.AddItem(ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: saleID, ProductId: pid, ProductUnitId: missing, Qty: 1}))
	un := saleErrOf(t, err, "sale.unit_not_sellable").GetUnitNotSellable()
	require.Equal(t, "Vitamin C", un.GetProductName())
	require.Equal(t, missing, un.GetUnitId())

	_, err = svc.SetItemQuantity(ctx, connect.NewRequest(&posifacev1.SetItemQuantityRequest{SaleId: saleID, ItemId: missing, Qty: 2}))
	require.Equal(t, "sale.item_not_found", errs.Token(err))
	require.Equal(t, "sale_item", errs.CommonOf(err).GetNotFound().GetEntity())

	_, err = svc.CompleteSale(ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{SaleId: saleID, PaymentSource: cash, PaidAmount: 1}))
	require.NotNil(t, saleErrOf(t, err, "sale.cart_empty").GetCartEmpty())

	_, err = svc.SetLineDiscount(ctx, connect.NewRequest(&posifacev1.SetLineDiscountRequest{SaleId: saleID, ItemId: missing, DiscountType: "PERCENT", DiscountValue: 20000}))
	require.Error(t, err)

	// Another cashier's sale is not theirs to open.
	other := seedCashier(t, db, "kasir2@test.local")
	otherCtx := servicetest.CtxAs(ctx, "CASHIER", other)
	_, err = svc.GetSale(otherCtx, connect.NewRequest(&posifacev1.GetSaleRequest{Id: saleID}))
	require.Equal(t, connect.CodePermissionDenied, connect.CodeOf(err))
	require.Equal(t, "sale.not_own", errs.Token(err))
	require.Equal(t, "view_sale", errs.CommonOf(err).GetNotAllowed().GetAction())

	_, err = svc.GetSale(ctx, connect.NewRequest(&posifacev1.GetSaleRequest{Id: missing}))
	require.Equal(t, "sale", errs.CommonOf(err).GetNotFound().GetEntity())
}
