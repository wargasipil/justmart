package model

import "time"

// FinancialAccount is money the shop holds: a cash box, a bank account or an
// e-wallet (Keuangan). Balance only moves together with a
// FinancialAccountEntry, through finance.post.
type FinancialAccount struct {
	ID            string `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	Type          string `gorm:"not null"` // CASH | BANK | EWALLET
	Name          string `gorm:"not null"`
	Provider      string `gorm:"not null;default:''"`
	AccountNumber string `gorm:"not null;default:'';column:account_number"`
	HolderName    string `gorm:"not null;default:'';column:holder_name"`
	Description   string `gorm:"not null;default:''"`
	Status        string `gorm:"not null;default:'ACTIVE'"` // ACTIVE | ARCHIVED
	Balance       int64  `gorm:"not null;default:0"`
	EntrySeq      int64  `gorm:"not null;default:0;column:entry_seq"`
	ReconciledAt  *time.Time `gorm:"column:reconciled_at"`
	CreatedBy     string     `gorm:"not null;type:uuid;column:created_by"`
	CreatedAt     time.Time
	UpdatedAt     time.Time
}

func (FinancialAccount) TableName() string { return "financial_accounts" }

// FinancialAccountEntry is one line of an account statement. Append-only.
type FinancialAccountEntry struct {
	ID                string    `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	AccountID         string    `gorm:"not null;type:uuid;column:account_id"`
	Seq               int64     `gorm:"not null"`
	Kind              string    `gorm:"not null"`
	Amount            int64     `gorm:"not null"` // signed: + in, - out
	BalanceAfter      int64     `gorm:"not null;column:balance_after"`
	OccurredAt        time.Time `gorm:"not null;column:occurred_at"`
	Note              string    `gorm:"not null;default:''"`
	ActorID           *string   `gorm:"type:uuid;column:actor_id"`
	GroupID           *string   `gorm:"type:uuid;column:group_id"`
	CounterAccountID  *string   `gorm:"type:uuid;column:counter_account_id"`
	SaleID            *string   `gorm:"type:uuid;column:sale_id"`
	SupplierPaymentID *string   `gorm:"type:uuid;column:supplier_payment_id"`
	WarehouseID       *string   `gorm:"type:uuid;column:warehouse_id"`
	CreatedAt         time.Time
}

func (FinancialAccountEntry) TableName() string { return "financial_account_entries" }

// SupplierPayment is one recorded PayPurchase (payment history). AccountID nil
// = paid outside the Keuangan accounts.
type SupplierPayment struct {
	ID              string    `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	PurchaseOrderID string    `gorm:"not null;type:uuid;column:purchase_order_id"`
	Amount          int64     `gorm:"not null"`
	AccountID       *string   `gorm:"type:uuid;column:account_id"`
	PaidAt          time.Time `gorm:"not null;column:paid_at"`
	Note            string    `gorm:"not null;default:''"`
	UserID          string    `gorm:"not null;type:uuid;column:user_id"`
	CreatedAt       time.Time
}

func (SupplierPayment) TableName() string { return "supplier_payments" }
