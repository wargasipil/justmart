package statement_test

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/model"
)

// The statements of a shop whose supplier returns were settled every way,
// as the server answers them, are frontend_v2's fixture for the screen
// models (card RF1): reports/models/statements.guard.test.ts builds Laba
// rugi, Posisi keuangan, Arus kas and the CaLK from this file and checks they
// add up to the server's own totals. This test keeps the file honest: the
// server must still answer the same figures. JUSTMART_UPDATE_FIXTURES=1
// rewrites it (ids and names change; the figures must not).
var returnsFixture = filepath.Join("..", "..", "..", "..", "frontend_v2", "src", "core", "routes", "reports",
	"models", "testdata", "statements-supplier-returns.json")

// returnsShop: one lot of 20 at 500, a cash sale of 2, then five returns off
// that lot settled each way, plus one still on its way to the supplier.
func returnsShop(t *testing.T) *pb.GetFinancialStatementsResponse {
	t.Helper()
	s := newShop(t)
	acc := s.cash(t, "Kas", 100000)
	s.takings(t, acc)
	sup := s.supplier(t, "RT")
	prod := s.product(t, "RT-1", 1000)
	poID, riID := s.restock(t, sup, prod, 20, 500) // 10,000
	var ri model.PurchaseReceiptItem
	require.NoError(t, s.db.Where("id = ?", riID).First(&ri).Error)
	lot := *ri.BatchID
	s.pay(t, poID, acc, 10000)
	s.cashSale(t, prod, 2, 2000)

	money := func(r *purchasingifacev1.PurchaseReturn, form purchasingifacev1.ReturnMoneyForm, value int64, po string) {
		req := &purchasingifacev1.SettleSupplierReturnRequest{Id: r.Id, MoneyForm: form,
			Lines: []*purchasingifacev1.SettleLineInput{{ItemId: r.Items[0].Id, Kind: purchasingifacev1.ReturnSettleKind_RETURN_SETTLE_KIND_MONEY, ValueAmount: value}}}
		if form == purchasingifacev1.ReturnMoneyForm_RETURN_MONEY_FORM_REFUND {
			req.AccountId = acc
		}
		req.PurchaseOrderId = po
		s.settleReturn(t, req)
	}
	// Uang kembali: 4 units (2000) for 1500 -> Kerugian retur 500.
	money(s.supplierReturn(t, lot, 4), purchasingifacev1.ReturnMoneyForm_RETURN_MONEY_FORM_REFUND, 1500, "")
	// Saldo di pemasok: 3 units (1500) in full.
	money(s.supplierReturn(t, lot, 3), purchasingifacev1.ReturnMoneyForm_RETURN_MONEY_FORM_CREDIT, 1500, "")
	// Ganti barang: 1 unit (500) replaced by goods worth 300 -> Kerugian retur 200.
	other, err := s.products.CreateProduct(s.ctx, connect.NewRequest(&inventoryifacev1.CreateProductRequest{
		Sku: "RT-2", Name: "Pengganti", Unit: "tablet", UnitPrice: 800}))
	require.NoError(t, err)
	c := s.supplierReturn(t, lot, 1)
	s.settleReturn(t, &purchasingifacev1.SettleSupplierReturnRequest{Id: c.Id, Lines: []*purchasingifacev1.SettleLineInput{{
		ItemId: c.Items[0].Id, Kind: purchasingifacev1.ReturnSettleKind_RETURN_SETTLE_KIND_REPLACE,
		ReplacementProductId: other.Msg.Product.Id, Qty: 3, BatchNumber: "PG-1", ExpiryDate: "2099-12-31", ValueAmount: 300}}})
	// Potong tagihan: 2 units (1000) off a new unpaid order of 2000.
	bill, _ := s.restock(t, sup, prod, 4, 500)
	money(s.supplierReturn(t, lot, 2), purchasingifacev1.ReturnMoneyForm_RETURN_MONEY_FORM_BILL, 1000, bill)
	// Still on its way: 2 units (1000) sent, not settled.
	s.supplierReturn(t, lot, 2)
	// Cairkan saldo: 500 of the 1500 credit paid out.
	_, err = s.returns.CashOutSupplierCredit(s.ctx, connect.NewRequest(&purchasingifacev1.CashOutSupplierCreditRequest{
		SupplierId: sup, AccountId: acc, Amount: 500}))
	require.NoError(t, err)
	s.applyEvents(t)

	from := midnight(time.Now())
	r := s.statements(t, from, from.AddDate(0, 0, 1))
	requireBalanced(t, r)
	require.Equal(t, int64(700), r.Income.ReturnLosses)
	require.Equal(t, int64(1000), r.Balance.ReturnsInTransit)
	require.Equal(t, int64(1000), r.Balance.SupplierCredit)
	require.Equal(t, int64(2000), r.Balance.SupplierReceivables)
	require.Equal(t, int64(2000), r.CashFlow.RefundsFromSuppliers)
	require.Equal(t, int64(1000), r.Balance.Payables)
	return r
}

// figures lists every number of the three statements (field name -> value),
// the part of the answer that must not change when the fixture is rebuilt.
func figures(r *pb.GetFinancialStatementsResponse) map[string]int64 {
	out := map[string]int64{}
	for prefix, m := range map[string]proto.Message{"income.": r.Income, "balance.": r.Balance, "cashFlow.": r.CashFlow} {
		m.ProtoReflect().Range(func(fd protoreflect.FieldDescriptor, v protoreflect.Value) bool {
			if fd.Kind() == protoreflect.Int64Kind && !fd.IsList() {
				out[prefix+string(fd.Name())] = v.Int()
			}
			return true
		})
	}
	return out
}

// acceptance: RPT-29
func TestStatements_SupplierReturnsFixture(t *testing.T) {
	r := returnsShop(t)
	if os.Getenv("JUSTMART_UPDATE_FIXTURES") == "1" {
		b, err := protojson.Marshal(r)
		require.NoError(t, err)
		var out bytes.Buffer // protojson spaces its output at random: indent it
		require.NoError(t, json.Indent(&out, b, "", "  "))
		out.WriteByte('\n')
		require.NoError(t, os.MkdirAll(filepath.Dir(returnsFixture), 0o755))
		require.NoError(t, os.WriteFile(returnsFixture, out.Bytes(), 0o644))
		t.Logf("wrote %s", returnsFixture)
	}
	b, err := os.ReadFile(returnsFixture)
	require.NoError(t, err, "missing fixture: run with JUSTMART_UPDATE_FIXTURES=1")
	var stored pb.GetFinancialStatementsResponse
	require.NoError(t, protojson.Unmarshal(b, &stored))
	require.Equal(t, figures(r), figures(&stored), "the server's figures changed: check the screen models, then rebuild the fixture")
}
