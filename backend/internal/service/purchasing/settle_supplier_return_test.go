package purchasing_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
)

// acceptance: RET-12
func TestSettleSupplierReturn_ReplacedBySameProductAtTheSameCost(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup, prod, _, _, lot := e.poLot(t, "RS", 10, 500)
	r := e.send(t, e.prepare(t, line(lot, 4)).Id)

	got, err := e.settle(&pb.SettleSupplierReturnRequest{Id: r.Id, Lines: []*pb.SettleLineInput{{
		ItemId: r.Items[0].Id, Kind: pb.ReturnSettleKind_RETURN_SETTLE_KIND_REPLACE, Qty: 4,
		BatchNumber: "NEW-1", ExpiryDate: "2099-06-30"}}})
	require.NoError(t, err)
	require.Equal(t, pb.SupplierReturnStatus_SUPPLIER_RETURN_STATUS_DONE, got.Status)
	it := got.Items[0]
	require.Equal(t, pb.ReturnSettleKind_RETURN_SETTLE_KIND_REPLACE, it.SettleKind)
	require.Equal(t, int64(2000), it.SettledAmount)
	require.Zero(t, it.LossAmount)
	require.Equal(t, prod, it.ReplacementProductId)
	require.Equal(t, int64(2000), got.ReplacedAmount)
	require.Zero(t, got.OpenAmount)

	var nl model.Batch
	require.NoError(t, e.db.Where("id = ?", it.ReplacementBatchId).First(&nl).Error)
	require.Equal(t, "NEW-1", nl.BatchNumber)
	require.Equal(t, int64(500), nl.CostPrice)
	require.Equal(t, sup, *nl.SupplierID)
	require.Equal(t, int64(4), e.batchOnHand(t, nl.ID))
	require.Equal(t, int64(4), e.free(t, nl.ID))
}

// acceptance: RET-13
func TestSettleSupplierReturn_ReplacedByAnotherProductAtAnAgreedValue(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	_, _, _, _, lot := e.poLot(t, "RA", 10, 500)
	other, box := e.seedProductWithBox(t, "P-OTHER", "Vitamin C", 100, 10)
	r := e.send(t, e.prepare(t, line(lot, 4)).Id) // worth 2000

	// More than the line is worth is refused.
	_, err := e.settle(&pb.SettleSupplierReturnRequest{Id: r.Id, Lines: []*pb.SettleLineInput{{
		ItemId: r.Items[0].Id, Kind: pb.ReturnSettleKind_RETURN_SETTLE_KIND_REPLACE, ReplacementProductId: other,
		Qty: 1, ProductUnitId: box, BatchNumber: "VC-1", ExpiryDate: "2099-01-31", ValueAmount: 2500}}})
	requireRetToken(t, err, connect.CodeInvalidArgument, "purchasing.return_settle_over")
	d, _ := errs.Detail[*pb.PurchaseReturnServiceErr](err)
	require.Equal(t, int64(2000), d.GetSettleOver().ValueAmount)

	got, err := e.settle(&pb.SettleSupplierReturnRequest{Id: r.Id, Lines: []*pb.SettleLineInput{{
		ItemId: r.Items[0].Id, Kind: pb.ReturnSettleKind_RETURN_SETTLE_KIND_REPLACE, ReplacementProductId: other,
		Qty: 1, ProductUnitId: box, BatchNumber: "VC-1", ExpiryDate: "2099-01-31", ValueAmount: 1500}}})
	require.NoError(t, err)
	it := got.Items[0]
	require.Equal(t, other, it.ReplacementProductId)
	require.Equal(t, "Vitamin C", it.ReplacementProductName)
	require.Equal(t, int32(10), it.ReplacementQty)
	require.Equal(t, int64(1500), it.SettledAmount)
	require.Equal(t, int64(500), it.LossAmount) // Kerugian retur
	require.Equal(t, int64(500), got.LossAmount)

	var nl model.Batch
	require.NoError(t, e.db.Where("id = ?", it.ReplacementBatchId).First(&nl).Error)
	require.Equal(t, int64(150), nl.CostPrice) // 1500 / 10 tablet
	require.Equal(t, int64(1500), nl.CostPackPrice)
	require.Equal(t, int64(10), nl.CostPackFactor)
	require.Equal(t, int64(10), e.batchOnHand(t, nl.ID))
}

// acceptance: RET-14
func TestSettleSupplierReturn_MoneyBackIntoAnAccountBelowTheValueIsALoss(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	_, _, _, _, lot := e.poLot(t, "MB", 10, 500)
	acc, fin := e.account(t, "Kas toko")
	r := e.send(t, e.prepare(t, line(lot, 4)).Id) // 2000

	// A money line needs the round's money form; REFUND needs the account.
	_, err := e.settle(&pb.SettleSupplierReturnRequest{Id: r.Id, Lines: []*pb.SettleLineInput{money(r.Items[0].Id, 1800)}})
	requireRetToken(t, err, connect.CodeInvalidArgument, "purchasing.money_form_required")
	_, err = e.settle(&pb.SettleSupplierReturnRequest{Id: r.Id, MoneyForm: pb.ReturnMoneyForm_RETURN_MONEY_FORM_REFUND,
		Lines: []*pb.SettleLineInput{money(r.Items[0].Id, 1800)}})
	requireRetToken(t, err, connect.CodeInvalidArgument, "purchasing.account_required")

	got, err := e.settle(&pb.SettleSupplierReturnRequest{Id: r.Id, MoneyForm: pb.ReturnMoneyForm_RETURN_MONEY_FORM_REFUND,
		AccountId: acc, Note: "transfer", Lines: []*pb.SettleLineInput{money(r.Items[0].Id, 1800)}})
	require.NoError(t, err)
	require.Equal(t, int64(1800), got.RefundedAmount)
	require.Equal(t, int64(200), got.LossAmount)
	require.Equal(t, pb.SupplierReturnStatus_SUPPLIER_RETURN_STATUS_DONE, got.Status)
	require.Len(t, got.Settlements, 1)
	require.Equal(t, pb.ReturnMoneyForm_RETURN_MONEY_FORM_REFUND, got.Settlements[0].MoneyForm)

	// Keuangan books the money in from the event, once.
	e.applyMoney(t, fin)
	e.applyMoney(t, fin)
	require.Equal(t, int64(1800), e.balance(t, acc))
	var entry model.FinancialAccountEntry
	require.NoError(t, e.db.Where("account_id = ? AND kind = ?", acc, "SUPPLIER_REFUND").First(&entry).Error)
	require.Equal(t, int64(1800), entry.Amount)
	require.NotNil(t, entry.SupplierRefundID)
}

// acceptance: RET-15
func TestSettleSupplierReturn_SupplierCredit(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup, _, _, _, lot := e.poLot(t, "SC", 10, 500)
	r := e.send(t, e.prepare(t, line(lot, 4)).Id)

	got, err := e.settle(&pb.SettleSupplierReturnRequest{Id: r.Id, MoneyForm: pb.ReturnMoneyForm_RETURN_MONEY_FORM_CREDIT,
		Lines: []*pb.SettleLineInput{money(r.Items[0].Id, 2000)}})
	require.NoError(t, err)
	require.Equal(t, int64(2000), got.CreditAmount)
	c := e.credit(t, sup)
	require.Equal(t, int64(2000), c.Balance)
	require.Zero(t, c.OpenReturns)

	hist, err := e.returns.ListSupplierCreditEntries(e.ctx, connect.NewRequest(&pb.ListSupplierCreditEntriesRequest{SupplierId: sup}))
	require.NoError(t, err)
	require.Equal(t, int32(1), hist.Msg.Total)
	h := hist.Msg.Entries[0]
	require.Equal(t, pb.SupplierCreditKind_SUPPLIER_CREDIT_KIND_RETURN, h.Kind)
	require.Equal(t, int64(2000), h.Amount)
	require.Equal(t, int64(2000), h.BalanceAfter)
	require.Equal(t, r.ReturnNo, h.ReturnNo)
}

// acceptance: RET-16
func TestSettleSupplierReturn_PotongTagihanOnAnOpenOrderOfThisSupplier(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup, prod, _, _, lot := e.poLot(t, "PT", 10, 500)
	r := e.send(t, e.prepare(t, line(lot, 4)).Id) // 2000

	// An unpaid order of this supplier, and one of another supplier.
	open := e.createPO(t, sup, prod, 3, 500) // owes 1500
	e.sendPO(t, open.Id)
	otherSup := e.seedSupplier(t, "S-OTH", "PBF Lain")
	otherPO := e.createPO(t, otherSup, prod, 10, 500)
	e.sendPO(t, otherPO.Id)

	_, err := e.settle(&pb.SettleSupplierReturnRequest{Id: r.Id, MoneyForm: pb.ReturnMoneyForm_RETURN_MONEY_FORM_BILL,
		PurchaseOrderId: otherPO.Id, Lines: []*pb.SettleLineInput{money(r.Items[0].Id, 1000)}})
	requireRetToken(t, err, connect.CodeFailedPrecondition, "purchasing.return_bill_order")
	_, err = e.settle(&pb.SettleSupplierReturnRequest{Id: r.Id, MoneyForm: pb.ReturnMoneyForm_RETURN_MONEY_FORM_BILL,
		PurchaseOrderId: open.Id, Lines: []*pb.SettleLineInput{money(r.Items[0].Id, 2000)}})
	requireRetToken(t, err, connect.CodeFailedPrecondition, "purchasing.return_bill_over")

	got, err := e.settle(&pb.SettleSupplierReturnRequest{Id: r.Id, MoneyForm: pb.ReturnMoneyForm_RETURN_MONEY_FORM_BILL,
		PurchaseOrderId: open.Id, Lines: []*pb.SettleLineInput{money(r.Items[0].Id, 1500)}})
	require.NoError(t, err)
	require.Equal(t, int64(1500), got.BillAmount)
	require.Equal(t, int64(500), got.LossAmount)
	require.Equal(t, open.Id, got.Settlements[0].PurchaseOrderId)
	po := e.getPO(t, open.Id)
	require.Equal(t, int64(1500), po.ReturnedAmount)
	require.Zero(t, po.Outstanding)

	// The order lists the return settled on it.
	lst, err := e.returns.ListPurchaseReturns(e.ctx, connect.NewRequest(&pb.ListPurchaseReturnsRequest{PurchaseOrderId: open.Id}))
	require.NoError(t, err)
	require.Equal(t, int32(1), lst.Msg.Total)
}

// acceptance: RET-17
func TestSettleSupplierReturn_InRoundsUntilNothingIsOpen(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup, prod, _, _, lot := e.poLot(t, "RD", 10, 500)
	lot2 := e.handLot(t, prod, &sup, 10, 300)
	prepared := e.prepare(t, line(lot, 2), line(lot2, 5))

	// Only a sent return is settled.
	_, err := e.settle(&pb.SettleSupplierReturnRequest{Id: prepared.Id, MoneyForm: pb.ReturnMoneyForm_RETURN_MONEY_FORM_CREDIT,
		Lines: []*pb.SettleLineInput{money(prepared.Items[0].Id, 1)}})
	requireRetToken(t, err, connect.CodeFailedPrecondition, "purchasing.return_not_settleable")

	r := e.send(t, prepared.Id)
	first, second := r.Items[0], r.Items[1]
	got, err := e.settle(&pb.SettleSupplierReturnRequest{Id: r.Id, MoneyForm: pb.ReturnMoneyForm_RETURN_MONEY_FORM_CREDIT,
		Lines: []*pb.SettleLineInput{money(first.Id, first.ValueAmount)}})
	require.NoError(t, err)
	require.Equal(t, pb.SupplierReturnStatus_SUPPLIER_RETURN_STATUS_SENT, got.Status) // one line still open
	require.Equal(t, int32(1), got.OpenLineCount)
	require.Equal(t, second.ValueAmount, got.OpenAmount)

	// A settled line is not settled again; a line of another return is refused.
	_, err = e.settle(&pb.SettleSupplierReturnRequest{Id: r.Id, MoneyForm: pb.ReturnMoneyForm_RETURN_MONEY_FORM_CREDIT,
		Lines: []*pb.SettleLineInput{money(first.Id, 1)}})
	requireRetToken(t, err, connect.CodeFailedPrecondition, "purchasing.return_item_settled")
	_, err = e.settle(&pb.SettleSupplierReturnRequest{Id: r.Id, MoneyForm: pb.ReturnMoneyForm_RETURN_MONEY_FORM_CREDIT,
		Lines: []*pb.SettleLineInput{money("00000000-0000-4000-8000-0000000000ff", 1)}})
	requireRetToken(t, err, connect.CodeInvalidArgument, "purchasing.return_item_not_found")

	// Agreed nothing for the second line: it closes as a loss.
	got, err = e.settle(&pb.SettleSupplierReturnRequest{Id: r.Id, MoneyForm: pb.ReturnMoneyForm_RETURN_MONEY_FORM_CREDIT,
		Lines: []*pb.SettleLineInput{money(second.Id, 0)}})
	require.NoError(t, err)
	require.Equal(t, pb.SupplierReturnStatus_SUPPLIER_RETURN_STATUS_DONE, got.Status)
	require.Equal(t, second.ValueAmount, got.LossAmount)
	require.Len(t, got.Settlements, 2)
	require.Equal(t, first.ValueAmount, e.credit(t, sup).Balance)
	require.Equal(t, second.ValueAmount, e.credit(t, sup).LossThisYear)
}
