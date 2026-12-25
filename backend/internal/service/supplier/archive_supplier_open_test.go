package supplier_test

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/servicetest"
	suppliersvc "github.com/justmart/backend/internal/service/supplier"
)

// Archiving a supplier with something still open is refused (card BF2,
// v2.1.1): an unpaid bill, an unfinished supplier return, supplier credit.
// acceptance: RESTOCK-46
func TestArchiveSupplier_RefusedWhileSomethingIsOpen(t *testing.T) {
	t.Parallel()
	db, cfg := servicetest.New(t)
	owner := servicetest.EnsureOwner(t, db, cfg)
	var wh model.Warehouse
	require.NoError(t, db.Where("is_default").First(&wh).Error)
	svc := suppliersvc.NewSupplierService(db)
	sup := seedSupplier(t, svc, "OPEN-1", "PBF Terbuka")
	ctx := context.Background()
	archive := func() error {
		_, err := svc.ArchiveSupplier(ctx, connect.NewRequest(&inventoryifacev1.ArchiveSupplierRequest{Id: sup.Id}))
		return err
	}
	detail := func(err error) *inventoryifacev1.SupplierServiceErr {
		t.Helper()
		require.Equal(t, connect.CodeFailedPrecondition, connect.CodeOf(err))
		d, ok := errs.Detail[*inventoryifacev1.SupplierServiceErr](err)
		require.True(t, ok, "typed detail")
		return d
	}

	// 1. A sent order of Rp 5 000, Rp 2 000 paid: an unpaid bill. A draft and
	// a cancelled order never count.
	po := model.PurchaseOrder{SupplierID: sup.Id, Status: "SENT", OrderedTotal: 5000, PaidAmount: 2000, CreatedBy: owner, WarehouseID: wh.ID}
	require.NoError(t, db.Create(&po).Error)
	for _, st := range []string{"DRAFT", "VOIDED"} {
		require.NoError(t, db.Create(&model.PurchaseOrder{SupplierID: sup.Id, Status: st, OrderedTotal: 9000, CreatedBy: owner, WarehouseID: wh.ID}).Error)
	}
	err := archive()
	require.Equal(t, "supplier.has_unpaid_bills", errs.Token(err))
	d := detail(err).GetUnpaidBills()
	require.NotNil(t, d)
	require.Equal(t, "PBF Terbuka", d.SupplierName)
	require.Equal(t, int32(1), d.OrderCount)
	require.Equal(t, int64(3000), d.OutstandingAmount)

	// 2. Paid off; a Disiapkan supplier return is still open.
	require.NoError(t, db.Model(&po).Update("paid_amount", 5000).Error)
	no := "RTN-2026-0007"
	ret := model.PurchaseReturn{ReturnNo: &no, SupplierID: &sup.Id, Status: "PREPARED", WarehouseID: wh.ID, ReturnedAt: time.Now(), ReturnedBy: owner}
	require.NoError(t, db.Create(&ret).Error)
	err = archive()
	require.Equal(t, "supplier.has_open_returns", errs.Token(err))
	r := detail(err).GetOpenReturns()
	require.Equal(t, int32(1), r.ReturnCount)
	require.Equal(t, "RTN-2026-0007", r.ReturnNo)

	// 3. The return done; supplier credit is left.
	require.NoError(t, db.Model(&ret).Update("status", "DONE").Error)
	require.NoError(t, db.Create(&model.SupplierCreditEntry{SupplierID: sup.Id, Seq: 1, Kind: "RETURN", Amount: 1500, BalanceAfter: 1500, OccurredAt: time.Now(), UserID: owner}).Error)
	err = archive()
	require.Equal(t, "supplier.has_credit", errs.Token(err))
	require.Equal(t, int64(1500), detail(err).GetCreditLeft().CreditAmount)

	// 4. Credit used up: archived.
	require.NoError(t, db.Create(&model.SupplierCreditEntry{SupplierID: sup.Id, Seq: 2, Kind: "PAYMENT", Amount: -1500, BalanceAfter: 0, OccurredAt: time.Now(), UserID: owner}).Error)
	require.NoError(t, archive())
	var row model.Supplier
	require.NoError(t, db.Session(&gorm.Session{}).Where("id = ?", sup.Id).First(&row).Error)
	require.False(t, row.Active)
}
