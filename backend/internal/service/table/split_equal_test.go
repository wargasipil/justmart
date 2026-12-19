package table_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/service/common"
)

// acceptance: RESTO-76
func TestSplitEqual_PartsPaidOneByOne(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	tbl := e.table(t, e.area(t, "Dalam"), "4", 4)
	bill := e.open(t, tbl, 3).Bills[0]

	_, err := e.svc.SplitEqual(e.ctx, connect.NewRequest(&posifacev1.SplitEqualRequest{SaleId: bill.Id, Parts: 3}))
	require.Equal(t, "sale.cart_empty", tokenOf(err))
	e.add(t, e.ctx, bill.Id, e.dish(t, "nasi", 10_000), 1) // 10.000 in 3 parts

	r, err := e.svc.SplitEqual(e.ctx, connect.NewRequest(&posifacev1.SplitEqualRequest{SaleId: bill.Id, Parts: 3}))
	require.NoError(t, err)
	require.Equal(t, int32(3), r.Msg.Bill.SplitParts)
	require.Equal(t, int64(3_334), r.Msg.Bill.NextPartAmount, "the odd rupiah on the earlier parts")
	_, err = e.svc.SplitEqual(e.ctx, connect.NewRequest(&posifacev1.SplitEqualRequest{SaleId: bill.Id, Parts: 21}))
	require.Equal(t, "table.parts_invalid", tokenOf(err))

	// First part in cash, 5.000 handed over.
	p1, err := e.sales.PayBillPart(e.ctx, connect.NewRequest(&posifacev1.PayBillPartRequest{SaleId: bill.Id, Method: posifacev1.TenderMethod_TENDER_METHOD_CASH, Received: 5_000}))
	require.NoError(t, err)
	require.Equal(t, int32(1), p1.Msg.PartNo)
	require.Equal(t, int64(3_334), p1.Msg.Amount)
	require.Equal(t, int64(1_666), p1.Msg.Change)
	require.False(t, p1.Msg.Completed)
	require.Equal(t, int32(1), p1.Msg.Sale.PartsPaid)
	require.Equal(t, int64(3_333), p1.Msg.Sale.NextPartAmount)
	require.Equal(t, int64(6_666), e.get(t, tbl).Table.Total, "the card shows what is still owed")

	// The bill is frozen now; the number of parts too.
	_, err = e.sales.AddItem(e.ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: bill.Id, ProductId: e.dish(t, "teh", 5_000), Qty: 1}))
	require.Equal(t, "sale.bill_part_paid", tokenOf(err))
	_, err = e.svc.SplitEqual(e.ctx, connect.NewRequest(&posifacev1.SplitEqualRequest{SaleId: bill.Id, Parts: 2}))
	require.Equal(t, "sale.bill_part_paid", tokenOf(err))
	_, err = e.sales.CompleteSale(e.ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{SaleId: bill.Id, PaymentSource: posifacev1.PaymentSource_PAYMENT_SOURCE_NON_CASH}))
	require.Equal(t, "sale.bill_part_paid", tokenOf(err))

	// Two more parts, by QRIS and card: the last completes the sale.
	p2, err := e.sales.PayBillPart(e.ctx, connect.NewRequest(&posifacev1.PayBillPartRequest{SaleId: bill.Id, Method: posifacev1.TenderMethod_TENDER_METHOD_QRIS}))
	require.NoError(t, err)
	require.Equal(t, int64(3_333), p2.Msg.Amount)
	p3, err := e.sales.PayBillPart(e.ctx, connect.NewRequest(&posifacev1.PayBillPartRequest{SaleId: bill.Id, Method: posifacev1.TenderMethod_TENDER_METHOD_CARD}))
	require.NoError(t, err)
	require.True(t, p3.Msg.Completed)
	s := p3.Msg.Sale
	require.Equal(t, posifacev1.SaleStatus_SALE_STATUS_COMPLETED, s.Status)
	require.Equal(t, posifacev1.PaymentSource_PAYMENT_SOURCE_SPLIT, s.PaymentSource)
	require.Len(t, s.Tenders, 3)
	require.Equal(t, int64(10_000), s.Tenders[0].Amount+s.Tenders[1].Amount+s.Tenders[2].Amount)
	require.Equal(t, int64(5_000+3_333+3_333), s.PaidAmount, "what was handed over")
	require.Equal(t, tbl, s.TableId, "the paid sale keeps its table")
	require.Empty(t, e.get(t, tbl).Bills, "the table is free once its last bill is paid")

	require.Equal(t, int64(0), common.NextPartAmount(10_000, 10_000, 3, 3))
}
