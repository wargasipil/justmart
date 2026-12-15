package model

import "time"

type Sale struct {
	ID             string     `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	SaleNo         *string    `gorm:"uniqueIndex;column:sale_no"`
	CustomerID     *string    `gorm:"type:uuid;column:customer_id"`
	CashierUserID  string     `gorm:"not null;type:uuid;column:cashier_user_id"`
	PaymentSource  *string    `gorm:"column:payment_source"`
	Subtotal       int64      `gorm:"not null;default:0"`
	CartDiscount   int64      `gorm:"not null;default:0;column:cart_discount"` // RESOLVED amount (minor units)
	CartDiscountType  string  `gorm:"not null;default:'FIXED';column:cart_discount_type"`  // FIXED | PERCENT
	CartDiscountValue int64   `gorm:"not null;default:0;column:cart_discount_value"`       // FIXED=minor units; PERCENT=basis points
	Total          int64      `gorm:"not null;default:0"`
	PaidAmount     int64      `gorm:"not null;default:0;column:paid_amount"`
	Status         string     `gorm:"not null;default:'DRAFT'"`
	BranchID       *string    `gorm:"type:uuid;column:branch_id"` // deprecated; superseded by warehouse_id
	WarehouseID    *string    `gorm:"type:uuid;column:warehouse_id"`
	PrescriptionID *string    `gorm:"type:uuid;column:prescription_id"` // pharmacy mode: attached resep
	BiayaJasa      int64      `gorm:"not null;default:0;column:biaya_jasa"` // service fee (snapshot from resep, editable at POS)
	CreatedAt      time.Time
	UpdatedAt      time.Time
	CompletedAt    *time.Time `gorm:"column:completed_at"`
	// Full-order refund (status REFUNDED). RefundedAt set at refund time;
	// RefundAmount = the sale's total at refund; RefundRestocked records whether
	// the goods were returned to stock (a RETURN movement) vs money-only.
	RefundedAt      *time.Time `gorm:"column:refunded_at"`
	RefundAmount    int64      `gorm:"not null;default:0;column:refund_amount"`
	RefundReason    string     `gorm:"not null;default:'';column:refund_reason"`
	RefundRestocked bool       `gorm:"not null;default:false;column:refund_restocked"`
	// Credit sale ("Tempo"). DueDate is a shop-local "YYYY-MM-DD" ("" = not a
	// credit sale). SettledAmount is the money received for the sale so far: the
	// total for a sale paid at the till, the down payment plus every
	// SalePayment for a credit sale.
	IsCredit      bool   `gorm:"not null;default:false;column:is_credit"`
	DueDate       string `gorm:"not null;default:'';column:due_date"`
	DownPayment   int64  `gorm:"not null;default:0;column:down_payment"`
	SettledAmount int64  `gorm:"not null;default:0;column:settled_amount"`

	Items []SaleItem `gorm:"foreignKey:SaleID"`
}

func (Sale) TableName() string { return "sales" }

// SalePayment is one payment received on a credit sale after it completed
// ("Terima pembayaran"). AccountID nil = recorded, not posted to an account.
type SalePayment struct {
	ID            string    `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	SaleID        string    `gorm:"not null;type:uuid;column:sale_id"`
	Amount        int64     `gorm:"not null"`
	AccountID     *string   `gorm:"type:uuid;column:account_id"`
	PaymentSource string    `gorm:"not null;default:'';column:payment_source"`
	PaidAt        time.Time `gorm:"not null;column:paid_at"`
	Note          string    `gorm:"not null;default:''"`
	UserID        string    `gorm:"not null;type:uuid;column:user_id"`
	CreatedAt     time.Time
}

func (SalePayment) TableName() string { return "sale_payments" }

type SaleItem struct {
	ID                string  `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	SaleID            string  `gorm:"not null;type:uuid;column:sale_id"`
	ProductID        string  `gorm:"not null;type:uuid;column:product_id"`
	BatchID           *string `gorm:"type:uuid;column:batch_id"`
	Qty               int32   `gorm:"not null"` // qty in the selling unit
	UnitPriceSnapshot int64   `gorm:"not null;default:0;column:unit_price_snapshot"`
	LineDiscount      int64   `gorm:"not null;default:0;column:line_discount"` // RESOLVED amount (minor units)
	DiscountType      string  `gorm:"not null;default:'FIXED';column:discount_type"`  // FIXED | PERCENT
	DiscountValue     int64   `gorm:"not null;default:0;column:discount_value"`       // FIXED=minor units; PERCENT=basis points
	DiscountPerItem   bool    `gorm:"not null;default:false;column:discount_per_item"` // discount applies per item (×qty)
	DiscountManual    bool    `gorm:"not null;default:false;column:discount_manual"`   // cashier overrode the auto product discount
	LineTotal         int64   `gorm:"not null;default:0;column:line_total"`
	BranchID          *string `gorm:"type:uuid;column:branch_id"`
	ProductUnitID    *string `gorm:"type:uuid;column:product_unit_id"`
	UnitName          string  `gorm:"not null;default:'';column:unit_name"`
	UnitFactor        int64   `gorm:"not null;default:1;column:unit_factor"`
	BaseQty           int32   `gorm:"not null;default:0;column:base_qty"`
	// Grosir (wholesale tier) pricing. ListPriceSnapshot is the unit's NORMAL
	// catalog price frozen at add time; UnitPriceSnapshot is the EFFECTIVE price
	// and equals it unless a tier applied. Keeping the list price makes tier
	// resolution a pure function of (ListPriceSnapshot, Qty), so lowering the qty
	// back below a threshold restores the normal price instead of ratcheting.
	// TierMinQty is the applied tier's threshold; 0 = no grosir (also the flag).
	ListPriceSnapshot int64 `gorm:"not null;default:0;column:list_price_snapshot"`
	TierMinQty        int32 `gorm:"not null;default:0;column:tier_min_qty"`
	CreatedAt         time.Time
}

func (SaleItem) TableName() string { return "sale_items" }

type SaleNoCounter struct {
	Year    int `gorm:"primaryKey"`
	LastSeq int `gorm:"not null;default:0;column:last_seq"`
}

func (SaleNoCounter) TableName() string { return "sale_no_counters" }
