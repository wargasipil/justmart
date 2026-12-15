package transfer_test

import (
	"context"
	"fmt"
	"sync/atomic"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	warehouseifacev1 "github.com/justmart/backend/gen/warehouse_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/service/servicetest"
	transfersvc "github.com/justmart/backend/internal/service/transfer"
)

// Shared fixtures for the transfer-request tests: a shop with the MAIN
// warehouse (source) and a second one (target), an owner, and helpers to
// make staff that are members of chosen warehouses.

type reqEnv struct {
	db      *gorm.DB
	svc     *transfersvc.RequestService
	ownerID string
	from    string // MAIN
	to      string // second warehouse
	ctx     context.Context
}

func newReqEnv(t *testing.T) *reqEnv {
	t.Helper()
	db, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, db, cfg)
	return &reqEnv{
		db:      db,
		svc:     transfersvc.NewRequestService(db),
		ownerID: ownerID,
		from:    defaultWarehouseID(t, db),
		to:      seedWarehouse(t, db, "TOKO", "Toko Depan"),
		ctx:     context.Background(),
	}
}

var userSeq atomic.Int64

// staff makes a user with the role who is a member of the given warehouses,
// and returns a context acting as them (active warehouse = the first).
func (e *reqEnv) staff(t *testing.T, role string, warehouses ...string) (string, context.Context) {
	t.Helper()
	n := userSeq.Add(1)
	u := model.User{
		Email:        fmt.Sprintf("u%d-%d@shop.test", n, time.Now().UnixNano()),
		Name:         fmt.Sprintf("Staff %d", n),
		PasswordHash: "x",
		Role:         role,
		Active:       true,
	}
	require.NoError(t, e.db.Create(&u).Error)
	for i, w := range warehouses {
		require.NoError(t, e.db.Create(&model.UserWarehouse{UserID: u.ID, WarehouseID: w, IsDefault: i == 0}).Error)
	}
	active := ""
	if len(warehouses) > 0 {
		active = warehouses[0]
	}
	return u.ID, servicetest.CtxInWarehouse(e.ctx, role, u.ID, active)
}

func (e *reqEnv) owner() context.Context { return servicetest.OwnerCtx(e.ctx, e.ownerID) }

// product makes an active product.
func (e *reqEnv) product(t *testing.T, name string) string {
	t.Helper()
	p := model.Product{SKU: fmt.Sprintf("SKU-%d-%d", userSeq.Add(1), time.Now().UnixNano()), Name: name, Unit: "strip", UnitPrice: 1000, Active: true}
	require.NoError(t, e.db.Create(&p).Error)
	return p.ID
}

// lot puts qty of a new lot of the product (expiring `expiry`) into warehouse.
func (e *reqEnv) lot(t *testing.T, productID, number string, expiry time.Time, qty int32, warehouse string) string {
	t.Helper()
	b := model.Batch{ProductID: productID, BatchNumber: number, ExpiryDate: expiry, CostPrice: 500, ReceivedAt: time.Now()}
	require.NoError(t, e.db.Create(&b).Error)
	require.NoError(t, e.db.Create(&model.StockMovement{
		BatchID: b.ID, Qty: qty, Type: "PURCHASE", Reason: "seed", UserID: e.ownerID, WarehouseID: warehouse,
	}).Error)
	return b.ID
}

func (e *reqEnv) qtyIn(t *testing.T, batchID, warehouse string) int64 {
	t.Helper()
	n, err := common.BatchQtyInWarehouse(e.ctx, e.db, batchID, warehouse)
	require.NoError(t, err)
	return n
}

// request saves a request from -> to of the given (product, qty) pairs.
func (e *reqEnv) request(t *testing.T, ctx context.Context, from, to string, lines ...any) *warehouseifacev1.TransferRequest {
	t.Helper()
	r, err := e.tryRequest(ctx, from, to, lines...)
	require.NoError(t, err)
	return r
}

func (e *reqEnv) tryRequest(ctx context.Context, from, to string, lines ...any) (*warehouseifacev1.TransferRequest, error) {
	in := []*warehouseifacev1.CreateTransferRequestLineInput{}
	for i := 0; i+1 < len(lines); i += 2 {
		in = append(in, &warehouseifacev1.CreateTransferRequestLineInput{ProductId: lines[i].(string), Qty: int32(lines[i+1].(int))})
	}
	res, err := e.svc.CreateTransferRequest(ctx, connect.NewRequest(&warehouseifacev1.CreateTransferRequestRequest{
		FromWarehouseId: from, ToWarehouseId: to, Note: " restock toko ", Lines: in,
	}))
	if err != nil {
		return nil, err
	}
	return res.Msg.Request, nil
}

func (e *reqEnv) approve(ctx context.Context, id string) (*warehouseifacev1.ApproveTransferRequestResponse, error) {
	res, err := e.svc.ApproveTransferRequest(ctx, connect.NewRequest(&warehouseifacev1.ApproveTransferRequestRequest{Id: id}))
	if err != nil {
		return nil, err
	}
	return res.Msg, nil
}

func (e *reqEnv) reject(ctx context.Context, id, reason string) (*warehouseifacev1.TransferRequest, error) {
	res, err := e.svc.RejectTransferRequest(ctx, connect.NewRequest(&warehouseifacev1.RejectTransferRequestRequest{Id: id, Reason: reason}))
	if err != nil {
		return nil, err
	}
	return res.Msg.Request, nil
}

func (e *reqEnv) cancel(ctx context.Context, id string) (*warehouseifacev1.TransferRequest, error) {
	res, err := e.svc.CancelTransferRequest(ctx, connect.NewRequest(&warehouseifacev1.CancelTransferRequestRequest{Id: id}))
	if err != nil {
		return nil, err
	}
	return res.Msg.Request, nil
}

func (e *reqEnv) get(ctx context.Context, id string) (*warehouseifacev1.TransferRequest, error) {
	res, err := e.svc.GetTransferRequest(ctx, connect.NewRequest(&warehouseifacev1.GetTransferRequestRequest{Id: id}))
	if err != nil {
		return nil, err
	}
	return res.Msg.Request, nil
}

// requireToken asserts a Connect error's code and stable token.
func requireToken(t *testing.T, err error, code connect.Code, token string) {
	t.Helper()
	require.Error(t, err)
	require.Equal(t, code, connect.CodeOf(err), err.Error())
	var ce *connect.Error
	require.ErrorAs(t, err, &ce)
	require.Equal(t, token, ce.Message())
}

func (e *reqEnv) transferCount(t *testing.T) int64 {
	t.Helper()
	var n int64
	require.NoError(t, e.db.Model(&model.StockTransfer{}).Count(&n).Error)
	return n
}

const (
	cashier  = common.RoleCashier
	apoteker = common.RoleApoteker
	admin    = common.RolePharmacist
)

var (
	statusRequested = warehouseifacev1.TransferRequestStatus_TRANSFER_REQUEST_STATUS_REQUESTED
	statusApproved  = warehouseifacev1.TransferRequestStatus_TRANSFER_REQUEST_STATUS_APPROVED
	statusRejected  = warehouseifacev1.TransferRequestStatus_TRANSFER_REQUEST_STATUS_REJECTED
	statusCancelled = warehouseifacev1.TransferRequestStatus_TRANSFER_REQUEST_STATUS_CANCELLED
)

// inDays is a lot expiry n shop-local days from today, at noon UTC so the
// date key reads the same day on both engines.
func inDays(n int) time.Time {
	d := time.Now().AddDate(0, 0, n)
	return time.Date(d.Year(), d.Month(), d.Day(), 12, 0, 0, 0, time.UTC)
}

func transferSvc(e *reqEnv) *transfersvc.TransferService { return transfersvc.NewTransferService(e.db) }
