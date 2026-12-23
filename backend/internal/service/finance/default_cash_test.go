package finance_test

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/service/finance"
	"github.com/justmart/backend/internal/service/servicetest"
)

// The default cash account per warehouse (v2.0.1, default_cash.go).

func (e *env) ensureDefaults(t *testing.T) []string {
	t.Helper()
	made, err := finance.EnsureDefaultCashAccounts(context.Background(), e.db)
	require.NoError(t, err)
	return made
}

func (e *env) warehouse(t *testing.T, id string) model.Warehouse {
	t.Helper()
	var w model.Warehouse
	require.NoError(t, e.db.Where("id = ?", id).First(&w).Error)
	return w
}

func (e *env) addWarehouse(t *testing.T, code, name string, active bool) string {
	t.Helper()
	w := model.Warehouse{Code: code, Name: name, Active: true}
	require.NoError(t, e.db.Create(&w).Error)
	if !active {
		require.NoError(t, e.db.Model(&model.Warehouse{}).Where("id = ?", w.ID).Update("active", false).Error)
	}
	return w.ID
}

func (e *env) warehouseAccounts(t *testing.T) map[string]*pb.WarehouseAccounts {
	t.Helper()
	resp, err := e.svc.ListWarehouseAccounts(e.ctx, connect.NewRequest(&pb.ListWarehouseAccountsRequest{Limit: 100}))
	require.NoError(t, err)
	out := map[string]*pb.WarehouseAccounts{}
	for _, w := range resp.Msg.Warehouses {
		out[w.WarehouseId] = w
	}
	return out
}

func accountCount(t *testing.T, db *gorm.DB) int64 {
	t.Helper()
	var n int64
	require.NoError(t, db.Model(&model.FinancialAccount{}).Count(&n).Error)
	return n
}

// acceptance: FIN-36
// Every active warehouse without a cash account gets "Kas <warehouse>" once:
// a cash account at 0 (its only entry the opening of 0), set as the
// warehouse's cash takings account, recorded as made by the owner; the
// non-cash account stays unset, an inactive warehouse gets none, and a second
// boot makes nothing.
func TestDefaultCash_CreatedOncePerWarehouse(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	main := e.defaultWarehouse(t)
	branch := e.addWarehouse(t, "CBG", "Cabang Timur", true)
	closed := e.addWarehouse(t, "OLD", "Gudang Lama", false)

	made := e.ensureDefaults(t)
	require.Len(t, made, 2)

	ws := e.warehouseAccounts(t)
	for id, name := range map[string]string{main: "Kas Gudang Utama", branch: "Kas Cabang Timur"} {
		w := e.warehouse(t, id)
		accID := common.Deref(w.CashAccountID)
		require.NotEmpty(t, accID, "warehouse %s has a cash takings account", name)
		require.Nil(t, w.NonCashAccountID, "the non-cash account is the owner's pick")
		acc := e.get(t, accID)
		require.Equal(t, name, acc.Name)
		require.Equal(t, pb.AccountType_ACCOUNT_TYPE_CASH, acc.Type)
		require.Equal(t, pb.AccountStatus_ACCOUNT_STATUS_ACTIVE, acc.Status)
		require.Zero(t, acc.Balance)
		es := e.entries(t, accID)
		require.Len(t, es, 1)
		require.Equal(t, pb.EntryKind_ENTRY_KIND_OPENING_BALANCE, es[0].Kind)
		require.Zero(t, es[0].Amount)
		var row model.FinancialAccount
		require.NoError(t, e.db.Where("id = ?", accID).First(&row).Error)
		require.Equal(t, e.ownerID, row.CreatedBy)

		// Kas & bank > Akun untuk penjualan names it as made by Justmart.
		require.Equal(t, accID, ws[id].CashAccountId)
		require.Equal(t, accID, ws[id].DefaultCashAccountId)
		require.Equal(t, name, ws[id].DefaultCashAccountName)
		require.InDelta(t, time.Now().Unix(), ws[id].DefaultCashAccountCreatedAt, 60)
		marker, err := finance.DefaultCashMarker(context.Background(), e.db, id)
		require.NoError(t, err)
		require.Equal(t, accID, marker)
	}
	require.Nil(t, e.warehouse(t, closed).CashAccountID, "an inactive warehouse gets none")
	require.Empty(t, ws[closed].DefaultCashAccountId)

	// A second boot does nothing.
	before := accountCount(t, e.db)
	require.Empty(t, e.ensureDefaults(t))
	require.Equal(t, before, accountCount(t, e.db))
}

// acceptance: FIN-37
// An owner who takes the account off the warehouse (and archives it), or
// swaps in another account, never gets it back on a later boot.
func TestDefaultCash_RemovedOrChangedIsNotRecreated(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	main := e.defaultWarehouse(t)
	branch := e.addWarehouse(t, "CBG", "Cabang", true)
	e.ensureDefaults(t)
	kasMain := common.Deref(e.warehouse(t, main).CashAccountID)

	// Main: cleared and archived.
	_, err := e.svc.SetWarehouseAccounts(e.ctx, connect.NewRequest(&pb.SetWarehouseAccountsRequest{WarehouseId: main}))
	require.NoError(t, err)
	_, err = e.svc.ArchiveAccount(e.ctx, connect.NewRequest(&pb.ArchiveAccountRequest{Id: kasMain}))
	require.NoError(t, err)
	// Branch: another account instead.
	laci := e.cash(t, "Laci depan", 0)
	_, err = e.svc.SetWarehouseAccounts(e.ctx, connect.NewRequest(&pb.SetWarehouseAccountsRequest{WarehouseId: branch, CashAccountId: laci.Id}))
	require.NoError(t, err)

	before := accountCount(t, e.db)
	require.Empty(t, e.ensureDefaults(t))
	require.Equal(t, before, accountCount(t, e.db))
	require.Nil(t, e.warehouse(t, main).CashAccountID)
	require.Equal(t, laci.Id, common.Deref(e.warehouse(t, branch).CashAccountID))
	// Still named as the one Justmart made (the screen compares it with the
	// account in use).
	require.Equal(t, kasMain, e.warehouseAccounts(t)[main].DefaultCashAccountId)
}

// acceptance: FIN-38
// A warehouse whose owner had already set a cash account is left exactly as
// it was, and stays so after the owner clears it later.
func TestDefaultCash_ExistingAccountUntouched(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	main := e.defaultWarehouse(t)
	laci := e.cash(t, "Laci", 0)
	bca := e.bank(t, "BCA", 0)
	_, err := e.svc.SetWarehouseAccounts(e.ctx, connect.NewRequest(&pb.SetWarehouseAccountsRequest{
		WarehouseId: main, CashAccountId: laci.Id, NonCashAccountId: bca.Id}))
	require.NoError(t, err)

	require.Empty(t, e.ensureDefaults(t))
	w := e.warehouse(t, main)
	require.Equal(t, laci.Id, common.Deref(w.CashAccountID))
	require.Equal(t, bca.Id, common.Deref(w.NonCashAccountID))
	require.EqualValues(t, 2, accountCount(t, e.db))
	marker, err := finance.DefaultCashMarker(context.Background(), e.db, main)
	require.NoError(t, err)
	require.Equal(t, finance.DefaultCashKept, marker)
	require.Empty(t, e.warehouseAccounts(t)[main].DefaultCashAccountId)

	_, err = e.svc.SetWarehouseAccounts(e.ctx, connect.NewRequest(&pb.SetWarehouseAccountsRequest{WarehouseId: main}))
	require.NoError(t, err)
	require.Empty(t, e.ensureDefaults(t), "marked: never made later either")
}

// acceptance: FIN-39
// A name already taken (any case, archived accounts too) gets the first free
// number.
func TestDefaultCash_NameClashIsNumbered(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	main := e.defaultWarehouse(t)
	e.cash(t, "kas gudang utama", 0)
	old := e.cash(t, "Kas Gudang Utama 2", 0)
	_, err := e.svc.ArchiveAccount(e.ctx, connect.NewRequest(&pb.ArchiveAccountRequest{Id: old.Id}))
	require.NoError(t, err)

	require.Len(t, e.ensureDefaults(t), 1)
	acc := e.get(t, common.Deref(e.warehouse(t, main).CashAccountID))
	require.Equal(t, "Kas Gudang Utama 3", acc.Name)
}

// acceptance: FIN-42
// A cash sale completed after the account exists posts into it; a non-cash
// sale still posts nothing (no account picked).
func TestDefaultCash_CashSalePostsNonCashDoesNot(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	reg := e.registry()
	main := e.defaultWarehouse(t)
	e.ensureDefaults(t)
	kas := common.Deref(e.warehouse(t, main).CashAccountID)

	for i, source := range []string{common.PaymentCash, common.PaymentNonCash} {
		saleID := seedSale(t, e.db, e.ownerID, main, int64(10_000*(i+1)), i)
		var acc string
		require.NoError(t, e.db.Transaction(func(tx *gorm.DB) error {
			var err error
			acc, err = common.TakingsAccount(tx, main, source)
			return err
		}))
		id := enqueue(t, e.db, events.TopicSaleCompleted, events.SaleCompleted{
			SaleID: saleID, WarehouseID: main, PaymentSource: source, AccountID: acc,
			Amount: int64(10_000 * (i + 1)), OccurredAt: time.Now().Unix()})
		_, err := reg.Apply(context.Background(), e.db, finance.SubscriberName, id)
		require.NoError(t, err)
	}
	require.Equal(t, int64(10_000), e.get(t, kas).Balance)
	es := e.entries(t, kas)
	require.Len(t, es, 2)
	require.Equal(t, pb.EntryKind_ENTRY_KIND_SALE, es[0].Kind)
	e.requireBalanced(t, kas)
	var n int64
	require.NoError(t, e.db.Model(&model.FinancialAccountEntry{}).Where("kind = ?", "SALE").Count(&n).Error)
	require.EqualValues(t, 1, n, "the non-cash sale posted nowhere")
}

// With no owner yet nothing is made, and nothing is marked: a later boot
// (once the owner exists) makes them.
func TestDefaultCash_NoOwnerYet(t *testing.T) {
	t.Parallel()
	db, cfg := servicetest.New(t)
	made, err := finance.EnsureDefaultCashAccounts(context.Background(), db)
	require.NoError(t, err)
	require.Empty(t, made)
	require.Zero(t, accountCount(t, db))

	servicetest.EnsureOwner(t, db, cfg)
	made, err = finance.EnsureDefaultCashAccounts(context.Background(), db)
	require.NoError(t, err)
	require.Len(t, made, 1)
}

// seedSale inserts one completed sale with its own number.
func seedSale(t *testing.T, db *gorm.DB, cashierID, warehouseID string, total int64, n int) string {
	t.Helper()
	no := "INV-DEF-" + string(rune('A'+n))
	now := time.Now()
	s := model.Sale{SaleNo: &no, CashierUserID: cashierID, Total: total, PaidAmount: total,
		Status: "COMPLETED", WarehouseID: &warehouseID, CompletedAt: &now}
	require.NoError(t, db.Create(&s).Error)
	return s.ID
}
