package purchasing_test

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	pb "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/service/finance"
)

// Supplier returns (card RT1): shared fixtures.

func (e *poEnv) mainWH(t *testing.T) string {
	t.Helper()
	var wh model.Warehouse
	require.NoError(t, e.db.Where("is_default").First(&wh).Error)
	return wh.ID
}

// poLot restocks qty of a fresh product from a fresh supplier at cost and
// returns (supplier, product, order, receipt line, lot).
func (e *poEnv) poLot(t *testing.T, tag string, qty int32, cost int64) (sup, prod, poID, riID, lotID string) {
	t.Helper()
	sup = e.seedSupplier(t, "S-"+tag, "PBF "+tag)
	prod = e.seedProduct(t, "P-"+tag, "Produk "+tag, cost*2)
	po := e.createPO(t, sup, prod, qty, cost)
	e.sendPO(t, po.Id)
	rc := e.receiveFull(t, po.Id, po.Items[0].Id, qty, "LOT-"+tag)
	riID, lotID = e.receiptItem(t, rc)
	return sup, prod, po.Id, riID, lotID
}

// handLot puts qty of productID on a lot entered by hand (no order), with
// an optional supplier, in the main warehouse.
func (e *poEnv) handLot(t *testing.T, productID string, supplierID *string, qty int32, cost int64) string {
	t.Helper()
	lot := model.Batch{ProductID: productID, SupplierID: supplierID, BatchNumber: "H-" + productID[:6],
		ExpiryDate: time.Now().AddDate(1, 0, 0), ExpirySource: common.ExpirySourceEntered, CostPrice: cost, ReceivedAt: time.Now()}
	require.NoError(t, e.db.Create(&lot).Error)
	require.NoError(t, e.db.Create(&model.StockMovement{BatchID: lot.ID, Qty: qty, Type: "PURCHASE",
		UserID: e.ownerID, WarehouseID: e.mainWH(t)}).Error)
	return lot.ID
}

func (e *poEnv) prepare(t *testing.T, lines ...*pb.SupplierReturnLineInput) *pb.PurchaseReturn {
	t.Helper()
	resp, err := e.returns.CreateSupplierReturn(e.ctx, connect.NewRequest(&pb.CreateSupplierReturnRequest{Lines: lines}))
	require.NoError(t, err)
	return resp.Msg.PurchaseReturn
}

func line(lotID string, qty int32) *pb.SupplierReturnLineInput {
	return &pb.SupplierReturnLineInput{BatchId: lotID, Qty: qty, Reason: pb.ReturnReason_RETURN_REASON_DAMAGED}
}

func (e *poEnv) send(t *testing.T, id string) *pb.PurchaseReturn {
	t.Helper()
	resp, err := e.returns.SendSupplierReturn(e.ctx, connect.NewRequest(&pb.SendSupplierReturnRequest{Id: id}))
	require.NoError(t, err)
	return resp.Msg.PurchaseReturn
}

func (e *poEnv) settle(req *pb.SettleSupplierReturnRequest) (*pb.PurchaseReturn, error) {
	resp, err := e.returns.SettleSupplierReturn(e.ctx, connect.NewRequest(req))
	if err != nil {
		return nil, err
	}
	return resp.Msg.PurchaseReturn, nil
}

func money(itemID string, amount int64) *pb.SettleLineInput {
	return &pb.SettleLineInput{ItemId: itemID, Kind: pb.ReturnSettleKind_RETURN_SETTLE_KIND_MONEY, ValueAmount: amount}
}

// free is what a lot has free in the main warehouse.
func (e *poEnv) free(t *testing.T, lotID string) int64 {
	t.Helper()
	q, err := common.FreeQtyInWarehouse(e.db, lotID, e.mainWH(t))
	require.NoError(t, err)
	return q
}

// account opens a Kas & bank cash account.
func (e *poEnv) account(t *testing.T, name string) (string, *finance.FinanceService) {
	t.Helper()
	fin := finance.NewFinanceService(e.db)
	resp, err := fin.CreateAccount(e.ctx, connect.NewRequest(&financeifacev1.CreateAccountRequest{
		Type: financeifacev1.AccountType_ACCOUNT_TYPE_CASH, Name: name}))
	require.NoError(t, err)
	return resp.Msg.Account.Id, fin
}

// applyMoney runs Keuangan over the money events, as the bus would.
func (e *poEnv) applyMoney(t *testing.T, fin *finance.FinanceService) {
	t.Helper()
	reg := events.NewRegistry()
	fin.RegisterEventHandlers(reg)
	var rows []events.Outbox
	require.NoError(t, e.db.Where("topic IN ?", []string{events.TopicSupplierRefundRecorded, events.TopicSupplierPaymentRecorded}).
		Order("id").Find(&rows).Error)
	for _, r := range rows {
		_, err := reg.Apply(context.Background(), e.db, finance.SubscriberName, r.ID)
		require.NoError(t, err)
	}
}

func (e *poEnv) balance(t *testing.T, accountID string) int64 {
	t.Helper()
	var a model.FinancialAccount
	require.NoError(t, e.db.Where("id = ?", accountID).First(&a).Error)
	return a.Balance
}

func (e *poEnv) credit(t *testing.T, supplierID string) *pb.GetSupplierCreditResponse {
	t.Helper()
	resp, err := e.returns.GetSupplierCredit(e.ctx, connect.NewRequest(&pb.GetSupplierCreditRequest{SupplierId: supplierID}))
	require.NoError(t, err)
	return resp.Msg
}
