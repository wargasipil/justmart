package model

import "time"

type Sale struct {
	ID                string  `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	SaleNo            *string `gorm:"uniqueIndex;column:sale_no"`
	CustomerID        *string `gorm:"type:uuid;column:customer_id"`
	CashierUserID     string  `gorm:"not null;type:uuid;column:cashier_user_id"`
	PaymentSource     *string `gorm:"column:payment_source"`
	Subtotal          int64   `gorm:"not null;default:0"`
	CartDiscount      int64   `gorm:"not null;default:0;column:cart_discount"`            // RESOLVED amount (minor units)
	CartDiscountType  string  `gorm:"not null;default:'FIXED';column:cart_discount_type"` // FIXED | PERCENT
	CartDiscountValue int64   `gorm:"not null;default:0;column:cart_discount_value"`      // FIXED=minor units; PERCENT=basis points
	Total             int64   `gorm:"not null;default:0"`
	PaidAmount        int64   `gorm:"not null;default:0;column:paid_amount"`
	Status            string  `gorm:"not null;default:'DRAFT'"`
	BranchID          *string `gorm:"type:uuid;column:branch_id"` // deprecated; superseded by warehouse_id
	WarehouseID       *string `gorm:"type:uuid;column:warehouse_id"`
	PrescriptionID    *string `gorm:"type:uuid;column:prescription_id"`     // pharmacy mode: attached resep
	BiayaJasa         int64   `gorm:"not null;default:0;column:biaya_jasa"` // service fee (snapshot from resep, editable at POS)
	CreatedAt         time.Time
	UpdatedAt         time.Time
	CompletedAt       *time.Time `gorm:"column:completed_at"`
	// Full-order refund (status REFUNDED). RefundedAt set at refund time;
	// RefundAmount = the sale's total at refund; RefundRestocked records whether
	// the goods were returned to stock (a RETURN movement) vs money-only.
	RefundedAt *time.Time `gorm:"column:refunded_at"`
	// Who refunded it (card HS1, migration 00086; nil before v2.1.0).
	RefundedBy      *string `gorm:"type:uuid;column:refunded_by"`
	RefundAmount    int64   `gorm:"not null;default:0;column:refund_amount"`
	RefundReason    string  `gorm:"not null;default:'';column:refund_reason"`
	RefundRestocked bool    `gorm:"not null;default:false;column:refund_restocked"`
	// Credit sale ("Tempo"). DueDate is a shop-local "YYYY-MM-DD" ("" = not a
	// credit sale). SettledAmount is the money received for the sale so far: the
	// total for a sale paid at the till, the down payment plus every
	// SalePayment for a credit sale.
	IsCredit      bool   `gorm:"not null;default:false;column:is_credit"`
	DueDate       string `gorm:"not null;default:'';column:due_date"`
	DownPayment   int64  `gorm:"not null;default:0;column:down_payment"`
	SettledAmount int64  `gorm:"not null;default:0;column:settled_amount"`
	// Service charge (restaurant "Servis", card R3): the rate a sale is
	// charged at (basis points of the bill after discounts) and the resolved
	// amount, included in Total. Follows the setting while DRAFT.
	ServiceChargeBP int32 `gorm:"not null;default:0;column:service_charge_bp"`
	ServiceCharge   int64 `gorm:"not null;default:0;column:service_charge"`
	// Open order ("Bayar nanti"): a DRAFT sent to the kitchen unpaid. SentAt
	// nil = an ordinary cart. QueueNo = the day's number (A-027), OrderName =
	// the name it is called by.
	SentAt    *time.Time `gorm:"column:sent_at"`
	QueueNo   int32      `gorm:"not null;default:0;column:queue_no"`
	OrderName string     `gorm:"not null;default:'';column:order_name"`
	// Kasir resto (card R5): how the order is taken, DINE_IN | TAKEAWAY |
	// OJOL ("" = not a restaurant order).
	OrderType string `gorm:"not null;default:'';column:order_type"`
	// Buka / Tutup kasir (card R4): the shift whose drawer took the money and
	// the shift whose drawer paid a refund back (nil = none).
	ShiftID       *string `gorm:"type:uuid;column:shift_id"`
	RefundShiftID *string `gorm:"type:uuid;column:refund_shift_id"`
	// Meja (card R7): the table an open bill sits on (kept after it is
	// paid), the covers, the bill's letter on its table ("A", "B" after a
	// Pisah bill), who opened the table (the Pelayan), when the guests asked
	// for the bill, and Bagi rata's number of parts (0 = not split equally).
	TableID         *string    `gorm:"type:uuid;column:table_id"`
	GuestCount      int32      `gorm:"not null;default:0;column:guest_count"`
	BillLabel       string     `gorm:"not null;default:'';column:bill_label"`
	WaiterUserID    *string    `gorm:"type:uuid;column:waiter_user_id"`
	BillRequestedAt *time.Time `gorm:"column:bill_requested_at"`
	SplitParts      int32      `gorm:"not null;default:0;column:split_parts"`
	// Dapur (card R8): when a Siap order was taken to the guest ("Diantar").
	ServedAt *time.Time `gorm:"column:served_at"`
	// Saluran penjualan (card R9): an ojol order's channel (GoFood ...) and
	// the platform's order number. Paying it freezes the channel's name, the
	// commission and the account the money went to.
	ChannelID         *string `gorm:"type:uuid;column:channel_id"`
	ChannelName       string  `gorm:"not null;default:'';column:channel_name"`
	ChannelRef        string  `gorm:"not null;default:'';column:channel_ref"`
	ChannelCommission int64   `gorm:"not null;default:0;column:channel_commission"`
	ChannelAccountID  *string `gorm:"type:uuid;column:channel_account_id"`

	Items   []SaleItem   `gorm:"foreignKey:SaleID"`
	Tenders []SaleTender `gorm:"foreignKey:SaleID"`
}

// SaleTender is one tender of a bill paid with several methods (split
// payment, restaurant only). Amounts sum to the sale's total.
type SaleTender struct {
	ID            string  `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	SaleID        string  `gorm:"not null;type:uuid;column:sale_id"`
	Method        string  `gorm:"not null"`                       // CASH | QRIS | CARD
	PaymentSource string  `gorm:"not null;column:payment_source"` // CASH | NON_CASH
	Amount        int64   `gorm:"not null"`
	Received      int64   `gorm:"not null;default:0"`
	AccountID     *string `gorm:"type:uuid;column:account_id"`
	SortOrder     int32   `gorm:"not null;default:0;column:sort_order"`
	// Bagi rata (card R7): the part of an equally split bill this tender
	// paid (1..N; 0 = an ordinary tender).
	PartNo    int32 `gorm:"not null;default:0;column:part_no"`
	CreatedAt time.Time
}

func (SaleTender) TableName() string { return "sale_tenders" }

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
	ShiftID       *string   `gorm:"type:uuid;column:shift_id"` // the drawer's shift that took it (card R4)
	CreatedAt     time.Time
}

func (SalePayment) TableName() string { return "sale_payments" }

type SaleItem struct {
	ID                string  `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	SaleID            string  `gorm:"not null;type:uuid;column:sale_id"`
	ProductID         string  `gorm:"not null;type:uuid;column:product_id"`
	BatchID           *string `gorm:"type:uuid;column:batch_id"`
	Qty               int32   `gorm:"not null"` // qty in the selling unit
	UnitPriceSnapshot int64   `gorm:"not null;default:0;column:unit_price_snapshot"`
	LineDiscount      int64   `gorm:"not null;default:0;column:line_discount"`         // RESOLVED amount (minor units)
	DiscountType      string  `gorm:"not null;default:'FIXED';column:discount_type"`   // FIXED | PERCENT
	DiscountValue     int64   `gorm:"not null;default:0;column:discount_value"`        // FIXED=minor units; PERCENT=basis points
	DiscountPerItem   bool    `gorm:"not null;default:false;column:discount_per_item"` // discount applies per item (×qty)
	DiscountManual    bool    `gorm:"not null;default:false;column:discount_manual"`   // cashier overrode the auto product discount
	LineTotal         int64   `gorm:"not null;default:0;column:line_total"`
	BranchID          *string `gorm:"type:uuid;column:branch_id"`
	ProductUnitID     *string `gorm:"type:uuid;column:product_unit_id"`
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
	// Menu options (card R6): the kitchen note, the picks' key (sorted option
	// ids + note: the same dish with other picks is another line) and their
	// price per selling unit, added on top of the unit's price.
	Note         string           `gorm:"not null;default:''"`
	OptionsKey   string           `gorm:"not null;default:'';column:options_key"`
	OptionsPrice int64            `gorm:"not null;default:0;column:options_price"`
	Options      []SaleItemOption `gorm:"foreignKey:SaleItemID"`
	// Kasir resto (card R5): how many of the line the kitchen has been sent;
	// the next send tickets only Qty - FiredQty.
	FiredQty int32 `gorm:"not null;default:0;column:fired_qty"`
	// Saluran penjualan (card R9): priced for the order's channel (no grosir
	// tier, no automatic product discount).
	ChannelPriced bool `gorm:"not null;default:false;column:channel_priced"`
	CreatedAt     time.Time
}

func (SaleItem) TableName() string { return "sale_items" }

type SaleNoCounter struct {
	Year    int `gorm:"primaryKey"`
	LastSeq int `gorm:"not null;default:0;column:last_seq"`
}

func (SaleNoCounter) TableName() string { return "sale_no_counters" }
