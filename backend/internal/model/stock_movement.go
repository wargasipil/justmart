package model

import (
	"time"

	"gorm.io/gorm"

	"github.com/justmart/backend/internal/events"
)

type StockMovement struct {
	ID              string  `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	BatchID         string  `gorm:"not null;type:uuid;column:batch_id"`
	Qty             int32   `gorm:"not null"`
	Type            string  `gorm:"not null"`
	Reason          string  `gorm:"not null;default:''"`
	UserID          string  `gorm:"not null;type:uuid;column:user_id"`
	SaleItemID      *string `gorm:"type:uuid;column:sale_item_id"`
	BranchID        *string `gorm:"type:uuid;column:branch_id"` // deprecated; superseded by warehouse_id
	WarehouseID     string  `gorm:"not null;type:uuid;column:warehouse_id"`
	TransferID      *string `gorm:"type:uuid;column:transfer_id"`
	StocktakeLineID *string `gorm:"type:uuid;column:stocktake_line_id"`
	WriteOffKind    *string `gorm:"column:write_off_kind"`
	// The supplier-return line this movement belongs to (card RT1): the
	// goods sent back (PURCHASE_RETURN) or the replacement received
	// (PURCHASE). NULL on every other movement, and on the returns made
	// before 00085 (they lowered their order's debt directly).
	PurchaseReturnItemID *string `gorm:"type:uuid;column:purchase_return_item_id"`
	CreatedAt            time.Time
}

func (StockMovement) TableName() string { return "stock_movements" }

// AfterCreate announces the movement to the analytic stock report (events.StockMoved) in the same transaction, so no
// writer of the ledger, present or future, can move stock without the report hearing of it.
func (m *StockMovement) AfterCreate(tx *gorm.DB) error {
	_, err := events.Enqueue(tx, events.TopicStockMoved, events.StockMoved{
		WarehouseID: m.WarehouseID,
		BatchID:     m.BatchID,
		OccurredAt:  m.CreatedAt.Unix(),
	})
	return err
}
