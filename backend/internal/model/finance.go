package model

import "time"

// FinancialAccount is money the shop holds: a cash box, a bank account or an
// e-wallet (Keuangan). Balance only moves together with a
// FinancialAccountEntry, through finance.post.
type FinancialAccount struct {
	ID            string     `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	Type          string     `gorm:"not null"` // CASH | BANK | EWALLET
	Name          string     `gorm:"not null"`
	Provider      string     `gorm:"not null;default:''"`
	AccountNumber string     `gorm:"not null;default:'';column:account_number"`
	HolderName    string     `gorm:"not null;default:'';column:holder_name"`
	Description   string     `gorm:"not null;default:''"`
	Status        string     `gorm:"not null;default:'ACTIVE'"` // ACTIVE | ARCHIVED
	Balance       int64      `gorm:"not null;default:0"`
	EntrySeq      int64      `gorm:"not null;default:0;column:entry_seq"`
	ReconciledAt  *time.Time `gorm:"column:reconciled_at"`
	CreatedBy     string     `gorm:"not null;type:uuid;column:created_by"`
	CreatedAt     time.Time
	UpdatedAt     time.Time
}

func (FinancialAccount) TableName() string { return "financial_accounts" }

// FinancialAccountEntry is one line of an account statement. Append-only.
type FinancialAccountEntry struct {
	ID                 string     `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	AccountID          string     `gorm:"not null;type:uuid;column:account_id"`
	Seq                int64      `gorm:"not null"`
	Kind               string     `gorm:"not null"`
	Amount             int64      `gorm:"not null"` // signed: + in, - out
	BalanceAfter       int64      `gorm:"not null;column:balance_after"`
	OccurredAt         time.Time  `gorm:"not null;column:occurred_at"`
	Note               string     `gorm:"not null;default:''"`
	ActorID            *string    `gorm:"type:uuid;column:actor_id"`
	GroupID            *string    `gorm:"type:uuid;column:group_id"`
	CounterAccountID   *string    `gorm:"type:uuid;column:counter_account_id"`
	SaleID             *string    `gorm:"type:uuid;column:sale_id"`
	SupplierPaymentID  *string    `gorm:"type:uuid;column:supplier_payment_id"`
	SalePaymentID      *string    `gorm:"type:uuid;column:sale_payment_id"` // RECEIVABLE, and the refund of one
	WarehouseID        *string    `gorm:"type:uuid;column:warehouse_id"`
	CategoryID         *string    `gorm:"type:uuid;column:category_id"` // INCOME / EXPENSE
	Counterparty       string     `gorm:"not null;default:''"`
	ReversalOf         *string    `gorm:"type:uuid;column:reversal_of"`        // the entry this one undoes
	OriginalOccurredAt *time.Time `gorm:"column:original_occurred_at"`         // event-fed, moved out of a closed period
	FixedAssetID       *string    `gorm:"type:uuid;column:fixed_asset_id"`     // FIXED_ASSET
	TaxPaymentID       *string    `gorm:"type:uuid;column:tax_payment_id"`     // TAX_PAYMENT
	ShiftID            *string    `gorm:"type:uuid;column:shift_id"`           // Selisih kas of a closed shift (card R4)
	ShiftMoveID        *string    `gorm:"type:uuid;column:shift_move_id"`      // kas masuk / keluar of a shift
	SupplierRefundID   *string    `gorm:"type:uuid;column:supplier_refund_id"` // SUPPLIER_REFUND (card RT1)
	CreatedAt          time.Time
}

func (FinancialAccountEntry) TableName() string { return "financial_account_entries" }

// FixedAsset is one row of the aset tetap register (00073). Dates are
// shop-local "YYYY-MM-DD"; DisposedDate "" = still in use. AccountID nil = the
// owner paid for it (capital).
type FixedAsset struct {
	ID                string  `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	Name              string  `gorm:"not null"`
	Category          string  `gorm:"not null;default:''"`
	PurchaseDate      string  `gorm:"not null;column:purchase_date"`
	Cost              int64   `gorm:"not null"`
	UsefulLifeMonths  int32   `gorm:"not null;column:useful_life_months"`
	ResidualValue     int64   `gorm:"not null;default:0;column:residual_value"`
	DisposedDate      string  `gorm:"not null;default:'';column:disposed_date"`
	DisposalAmount    int64   `gorm:"not null;default:0;column:disposal_amount"`
	AccountID         *string `gorm:"type:uuid;column:account_id"`
	EntryID           *string `gorm:"type:uuid;column:entry_id"`
	DisposalAccountID *string `gorm:"type:uuid;column:disposal_account_id"`
	DisposalEntryID   *string `gorm:"type:uuid;column:disposal_entry_id"`
	Note              string  `gorm:"not null;default:''"`
	CreatedBy         string  `gorm:"not null;type:uuid;column:created_by"`
	CreatedAt         time.Time
	UpdatedAt         time.Time
}

func (FixedAsset) TableName() string { return "fixed_assets" }

// TaxPayment is one PPh Final payment (setoran) for a tax month "YYYY-MM".
type TaxPayment struct {
	ID        string    `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	Period    string    `gorm:"not null"`
	Amount    int64     `gorm:"not null"`
	AccountID string    `gorm:"not null;type:uuid;column:account_id"`
	EntryID   *string   `gorm:"type:uuid;column:entry_id"`
	PaidAt    time.Time `gorm:"not null;column:paid_at"`
	Ntpn      string    `gorm:"not null;default:''"`
	Note      string    `gorm:"not null;default:''"`
	ActorID   string    `gorm:"not null;type:uuid;column:actor_id"`
	CreatedAt time.Time
}

func (TaxPayment) TableName() string { return "tax_payments" }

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
	// CreditAmount is the part of Amount taken from the supplier credit
	// (Saldo di pemasok, card RT1); the rest left AccountID (or outside).
	CreditAmount int64 `gorm:"not null;default:0;column:credit_amount"`
	CreatedAt    time.Time
}

func (SupplierPayment) TableName() string { return "supplier_payments" }

// FinanceCategory is one entry of the income or expense category list.
type FinanceCategory struct {
	ID        string `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	Kind      string `gorm:"not null"` // INCOME | EXPENSE
	Name      string `gorm:"not null"`
	Active    bool   `gorm:"not null;default:true"`
	CreatedAt time.Time
	UpdatedAt time.Time
}

func (FinanceCategory) TableName() string { return "finance_categories" }

// FinancialAccountReconciliation is one reconcile (booked or only recorded).
// CashCount is JSON ([{"denomination":..,"count":..}]), "" = no count.
type FinancialAccountReconciliation struct {
	ID            string    `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	AccountID     string    `gorm:"not null;type:uuid;column:account_id"`
	StatementAt   time.Time `gorm:"not null;column:statement_at"`
	BookBalance   int64     `gorm:"not null;column:book_balance"`
	ActualBalance int64     `gorm:"not null;column:actual_balance"`
	Difference    int64     `gorm:"not null"`
	Booked        bool      `gorm:"not null;default:false"`
	EntryID       *string   `gorm:"type:uuid;column:entry_id"`
	Note          string    `gorm:"not null;default:''"`
	CashCount     string    `gorm:"not null;default:'';column:cash_count"`
	ActorID       string    `gorm:"not null;type:uuid;column:actor_id"`
	CreatedAt     time.Time
}

func (FinancialAccountReconciliation) TableName() string { return "financial_account_reconciliations" }

// FinanceBooks is the single row (id 1) holding Tutup buku's closed_through
// (a shop-local "YYYY-MM-DD", "" = nothing closed).
type FinanceBooks struct {
	ID            int        `gorm:"primaryKey"`
	ClosedThrough string     `gorm:"not null;default:'';column:closed_through"`
	UpdatedAt     *time.Time `gorm:"column:updated_at"`
}

func (FinanceBooks) TableName() string { return "finance_books" }

// FinanceBookClosing logs one close / reopen of the books.
type FinanceBookClosing struct {
	ID                    string `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	Reopen                bool   `gorm:"not null;default:false"`
	ClosedThrough         string `gorm:"not null;default:'';column:closed_through"`
	PreviousClosedThrough string `gorm:"not null;default:'';column:previous_closed_through"`
	Reason                string `gorm:"not null;default:''"`
	ActorID               string `gorm:"not null;type:uuid;column:actor_id"`
	CreatedAt             time.Time
}

func (FinanceBookClosing) TableName() string { return "finance_book_closings" }
