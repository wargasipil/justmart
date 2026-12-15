package model

import "time"

// TransferRequest is a stock transfer asked for but not yet made (permintaan
// pindah stok): per-product lines, nothing moves until a user with access to
// the source approves it. Approval creates the StockTransfer (TransferID).
// Status: REQUESTED | APPROVED | REJECTED | CANCELLED (service-validated).
type TransferRequest struct {
	ID              string     `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	RequestNo       string     `gorm:"uniqueIndex;not null;column:request_no"` // TRQ-YYYY-NNNN
	FromWarehouseID string     `gorm:"not null;type:uuid;column:from_warehouse_id"`
	ToWarehouseID   string     `gorm:"not null;type:uuid;column:to_warehouse_id"`
	Note            string     `gorm:"not null;default:''"`
	Status          string     `gorm:"not null;default:REQUESTED"`
	RequestedBy     string     `gorm:"not null;type:uuid;column:requested_by"`
	DecidedBy       *string    `gorm:"type:uuid;column:decided_by"`
	DecidedAt       *time.Time `gorm:"column:decided_at"`
	RejectReason    string     `gorm:"not null;default:'';column:reject_reason"`
	TransferID      *string    `gorm:"type:uuid;column:transfer_id"`
	CreatedAt       time.Time
	UpdatedAt       time.Time
}

func (TransferRequest) TableName() string { return "transfer_requests" }

// TransferRequestLine is one product of a request, in base units.
type TransferRequestLine struct {
	ID        string `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	RequestID string `gorm:"not null;type:uuid;column:request_id"`
	ProductID string `gorm:"not null;type:uuid;column:product_id"`
	Qty       int32  `gorm:"not null"`
	Position  int32  `gorm:"not null;default:0"`
}

func (TransferRequestLine) TableName() string { return "transfer_request_lines" }

// TransferRequestCounter assigns per-year sequential request numbers.
type TransferRequestCounter struct {
	Year    int `gorm:"primaryKey"`
	LastSeq int `gorm:"not null;default:0;column:last_seq"`
}

func (TransferRequestCounter) TableName() string { return "transfer_request_counters" }
