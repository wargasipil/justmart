package sale

import (
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// enqueueSaleCompleted writes the sale_completed event for Keuangan inside the
// completing transaction. Amount is the sale total (what stays in the till:
// for cash, paid_amount also holds the change handed back).
func enqueueSaleCompleted(tx *gorm.DB, sale *model.Sale, paymentSource string, completedAt time.Time) error {
	var total int64
	if err := tx.Model(&model.Sale{}).Where("id = ?", sale.ID).Select("total").Scan(&total).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	warehouseID := common.Deref(sale.WarehouseID)
	accountID, err := common.TakingsAccount(tx, warehouseID, paymentSource)
	if err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	if _, err := events.Enqueue(tx, events.TopicSaleCompleted, events.SaleCompleted{
		SaleID:        sale.ID,
		WarehouseID:   warehouseID,
		PaymentSource: paymentSource,
		AccountID:     accountID,
		Amount:        total,
		OccurredAt:    completedAt.Unix(),
	}); err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	return nil
}

// enqueueSaleRefunded writes the sale_refunded event (full-order refund of
// sale.Total) inside the refunding transaction.
func enqueueSaleRefunded(tx *gorm.DB, sale *model.Sale, refundedAt time.Time) error {
	warehouseID := common.Deref(sale.WarehouseID)
	source := common.Deref(sale.PaymentSource)
	accountID, err := common.TakingsAccount(tx, warehouseID, source)
	if err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	if _, err := events.Enqueue(tx, events.TopicSaleRefunded, events.SaleRefunded{
		SaleID:        sale.ID,
		WarehouseID:   warehouseID,
		PaymentSource: source,
		AccountID:     accountID,
		Amount:        sale.Total,
		OccurredAt:    refundedAt.Unix(),
	}); err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	return nil
}
