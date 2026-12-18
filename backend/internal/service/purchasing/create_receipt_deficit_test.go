package purchasing_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// acceptance: RESTO-16
func TestCreateReceipt_SettlesADeficitLot(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	var wh model.Warehouse
	require.NoError(t, e.db.Where("is_default = ?", true).First(&wh).Error)
	supID := e.seedSupplier(t, "SUP-DEF", "Pasar")
	prodID := e.seedProduct(t, "def-sku", "Kerupuk", 300)

	// A recipe drew 4 the books did not have: the deficit lot is at -4.
	var deficit *model.Batch
	require.NoError(t, e.db.Transaction(func(tx *gorm.DB) error {
		var err error
		deficit, err = common.DeficitLot(tx, prodID, time.Now())
		return err
	}))
	require.NoError(t, e.db.Create(&model.StockMovement{BatchID: deficit.ID, Qty: -4, Type: "SALE", UserID: e.ownerID, WarehouseID: wh.ID}).Error)

	po := e.createPO(t, supID, prodID, 50, 300)
	e.sendPO(t, po.Id)
	rcv := e.receiveFull(t, po.Id, po.Items[0].Id, 50, "KR-1")
	_, batchID := e.receiptItem(t, rcv)

	// The delivery closes the minus first: the new lot holds 46, the deficit
	// lot 0, and the product's stock is 46 as before the settlement.
	require.Equal(t, int64(46), e.batchOnHand(t, batchID))
	q, err := common.BatchQtyInWarehouse(e.ctx, e.db, deficit.ID, wh.ID)
	require.NoError(t, err)
	require.Zero(t, q)
	var adj []model.StockMovement
	require.NoError(t, e.db.Where("type = ? AND reason = ?", "ADJUSTMENT", common.DeficitSettleReason).Find(&adj).Error)
	require.Len(t, adj, 2)
}
