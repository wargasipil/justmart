package model

import "time"

type PurchaseOrder struct {
	ID           string     `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	PoNo         *string    `gorm:"uniqueIndex;column:po_no"`
	SupplierID   string     `gorm:"not null;type:uuid;column:supplier_id"`
	Status       string     `gorm:"not null;default:'DRAFT'"`
	InvoiceNo    string     `gorm:"not null;default:'';column:invoice_no"`
	InvoiceDate  *time.Time `gorm:"type:date;column:invoice_date"`
	DueAt        *time.Time `gorm:"type:date;column:due_at"`
	Note         string     `gorm:"not null;default:''"`
	Subtotal     int64      `gorm:"not null;default:0;column:subtotal"`
	CartDiscount int64      `gorm:"not null;default:0;column:cart_discount"`
	PpnEnabled   bool       `gorm:"not null;default:false;column:ppn_enabled"`
	PpnRate      int32      `gorm:"not null;default:11;column:ppn_rate"` // percent (0-100); ignored when PpnEnabled=false
	PpnAmount    int64      `gorm:"not null;default:0;column:ppn_amount"`
	OrderedTotal int64      `gorm:"not null;default:0;column:ordered_total"` // = Subtotal − CartDiscount + PpnAmount
	PaidAmount   int64      `gorm:"not null;default:0;column:paid_amount"`
	// Accumulated value of purchase returns. Outstanding = OrderedTotal −
	// PaidAmount − ReturnedAmount (may go negative = a supplier credit).
	ReturnedAmount int64   `gorm:"not null;default:0;column:returned_amount"`
	CreatedBy      string  `gorm:"not null;type:uuid;column:created_by"`
	BranchID       *string `gorm:"type:uuid;column:branch_id"`
	WarehouseID    string  `gorm:"not null;type:uuid;column:warehouse_id"`
	CreatedAt      time.Time
	UpdatedAt      time.Time
	SentAt         *time.Time `gorm:"column:sent_at"`
	ClosedAt       *time.Time `gorm:"column:closed_at"`
	// Tutup PO (00087): the order was closed with what came in; the rest is
	// no longer expected (each line's short_qty). Nil = never closed short.
	ShortClosedAt    *time.Time `gorm:"column:short_closed_at"`
	ShortClosedBy    *string    `gorm:"type:uuid;column:short_closed_by"`
	ShortCloseReason string     `gorm:"not null;default:'';column:short_close_reason"`

	Items []PurchaseOrderItem `gorm:"foreignKey:PurchaseOrderID"`
}

func (PurchaseOrder) TableName() string { return "purchase_orders" }

type PurchaseOrderItem struct {
	ID              string `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	PurchaseOrderID string `gorm:"not null;type:uuid;column:purchase_order_id"`
	ProductID       string `gorm:"not null;type:uuid;column:product_id"`
	OrderedQty      int32  `gorm:"not null;column:ordered_qty"`            // BASE units
	ReceivedQty     int32  `gorm:"not null;default:0;column:received_qty"` // BASE units
	// ShortQty (00087): BASE units Tutup PO declared no longer expected.
	// OrderedQty stays what was ordered; still expected = OrderedQty - ShortQty.
	ShortQty      int32 `gorm:"not null;default:0;column:short_qty"`
	UnitCostPrice int64 `gorm:"not null;default:0;column:unit_cost_price"` // per BASE unit
	// GROSS cost of ONE purchase unit (UnitFactor base units), exactly as typed
	// (00064). When > 0 the line gross is chosen qty x PackCostPrice and
	// UnitCostPrice is only its rounded per-base derivative; 0 = a legacy line
	// whose gross was base qty x UnitCostPrice.
	PackCostPrice int64 `gorm:"not null;default:0;column:pack_cost_price"`
	Subtotal      int64 `gorm:"not null;default:0"`
	// Purchasable unit the line was ordered in (display/entry metadata).
	ProductUnitID *string `gorm:"type:uuid;column:product_unit_id"`
	UnitName      string  `gorm:"not null;default:'';column:unit_name"`
	UnitFactor    int64   `gorm:"not null;default:1;column:unit_factor"`
	// Per-line discount. DiscountValue is minor units when FIXED, basis points
	// (percent*100) when PERCENT. Subtotal above is the NET (gross − discount).
	DiscountType  string `gorm:"not null;default:'FIXED';column:discount_type"`
	DiscountValue int64  `gorm:"not null;default:0;column:discount_value"`
	// DiscountPerItem: when true the discount applies to each item's cost (× qty)
	// instead of the whole line. Combines with DiscountType for 4 effective modes.
	DiscountPerItem bool `gorm:"not null;default:false;column:discount_per_item"`
	// Which pabrik this line is sourced from. NOT derived from the product: a
	// product may have several approved makers and which one a delivery is has
	// to be read off the invoice. Flows to Batch.ManufacturerID at receive.
	ManufacturerID *string `gorm:"type:uuid;column:manufacturer_id"`
}

func (PurchaseOrderItem) TableName() string { return "purchase_order_items" }

type PurchaseReceipt struct {
	ID              string    `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	ReceiptNo       *string   `gorm:"uniqueIndex;column:receipt_no"`
	PurchaseOrderID string    `gorm:"not null;type:uuid;column:purchase_order_id"`
	ReceivedAt      time.Time `gorm:"not null;type:date;column:received_at"`
	ReceivedBy      string    `gorm:"not null;type:uuid;column:received_by"`
	Note            string    `gorm:"not null;default:''"`
	InvoiceNo       string    `gorm:"not null;default:'';column:invoice_no"`
	CreatedAt       time.Time
	// Cancelled ("batal terima") — the receipt was entered in error. The row and
	// its RCV number survive as a voided document, but its lots and their stock
	// movements are deleted and received_qty is reversed. Only ever set while
	// every lot was still untouched; see CancelReceipt.
	VoidedAt   *time.Time `gorm:"column:voided_at"`
	VoidedBy   *string    `gorm:"type:uuid;column:voided_by"`
	VoidReason string     `gorm:"not null;default:'';column:void_reason"`
	// Set on a receipt voided by ReplaceReceipt ("ubah penerimaan"): the
	// receipt that superseded it. Nil on a live receipt and on one cancelled
	// outright.
	ReplacedByID *string `gorm:"type:uuid;column:replaced_by_id"`

	Items []PurchaseReceiptItem `gorm:"foreignKey:PurchaseReceiptID"`
}

func (PurchaseReceipt) TableName() string { return "purchase_receipts" }

type PurchaseReceiptItem struct {
	ID                  string    `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	PurchaseReceiptID   string    `gorm:"not null;type:uuid;column:purchase_receipt_id"`
	PurchaseOrderItemID string    `gorm:"not null;type:uuid;column:purchase_order_item_id"`
	ProductID           string    `gorm:"not null;type:uuid;column:product_id"`
	Qty                 int32     `gorm:"not null"`                                  // BASE units
	UnitCostPrice       int64     `gorm:"not null;default:0;column:unit_cost_price"` // per BASE unit
	BatchNumber         string    `gorm:"not null;default:'';column:batch_number"`
	ExpiryDate          time.Time `gorm:"not null;type:date;column:expiry_date"`
	BatchID             *string   `gorm:"type:uuid;column:batch_id"`
	CreatedAt           time.Time
	// Purchasable unit the line was received in (display/entry metadata).
	ProductUnitID *string `gorm:"type:uuid;column:product_unit_id"`
	UnitName      string  `gorm:"not null;default:'';column:unit_name"`
	UnitFactor    int64   `gorm:"not null;default:1;column:unit_factor"`
}

func (PurchaseReceiptItem) TableName() string { return "purchase_receipt_items" }

type POCounter struct {
	Year    int `gorm:"primaryKey"`
	LastSeq int `gorm:"not null;default:0;column:last_seq"`
}

func (POCounter) TableName() string { return "po_no_counters" }

type RcvCounter struct {
	Year    int `gorm:"primaryKey"`
	LastSeq int `gorm:"not null;default:0;column:last_seq"`
}

func (RcvCounter) TableName() string { return "rcv_no_counters" }

// PurchaseReturn is a partial "retur pembelian": received goods sent back to the
// supplier. Append-only ledger mirroring PurchaseReceipt. Each item reverses a
// receipt line (one batch) via a negative PURCHASE_RETURN stock movement.
type PurchaseReturn struct {
	ID              string    `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	ReturnNo        *string   `gorm:"uniqueIndex;column:return_no"`       // RTN-YYYY-NNNN
	PurchaseOrderID *string   `gorm:"type:uuid;column:purchase_order_id"` // nil = started from a lot, no order
	WarehouseID     string    `gorm:"not null;type:uuid;column:warehouse_id"`
	ReturnedAt      time.Time `gorm:"not null;type:date;column:returned_at"`
	ReturnedBy      string    `gorm:"not null;type:uuid;column:returned_by"`
	Reason          string    `gorm:"not null;default:''"`
	Note            string    `gorm:"not null;default:''"`
	RefundAmount    int64     `gorm:"not null;default:0;column:refund_amount"` // Σ line value (Nilai barang)
	CreatedAt       time.Time

	// Supplier return (card RT1, 00085).
	SupplierID   *string    `gorm:"type:uuid;column:supplier_id"`
	Status       string     `gorm:"not null;default:'PREPARED'"`             // PREPARED | SENT | DONE | CANCELLED
	IsLegacy     bool       `gorm:"not null;default:false;column:is_legacy"` // made before 00085 / by the old CreatePurchaseReturn
	SentAt       *time.Time `gorm:"column:sent_at"`
	SentBy       *string    `gorm:"type:uuid;column:sent_by"`
	DoneAt       *time.Time `gorm:"column:done_at"`
	CancelledAt  *time.Time `gorm:"column:cancelled_at"`
	CancelledBy  *string    `gorm:"type:uuid;column:cancelled_by"`
	CancelReason string     `gorm:"not null;default:'';column:cancel_reason"`
	UpdatedAt    time.Time

	Items []PurchaseReturnItem `gorm:"foreignKey:PurchaseReturnID"`
}

func (PurchaseReturn) TableName() string { return "purchase_returns" }

type PurchaseReturnItem struct {
	ID                    string  `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	PurchaseReturnID      string  `gorm:"not null;type:uuid;column:purchase_return_id"`
	PurchaseReceiptItemID *string `gorm:"type:uuid;column:purchase_receipt_item_id"`
	PurchaseOrderItemID   *string `gorm:"type:uuid;column:purchase_order_item_id"`
	ProductID             string  `gorm:"not null;type:uuid;column:product_id"`
	BatchID               string  `gorm:"not null;type:uuid;column:batch_id"`
	Qty                   int32   `gorm:"not null"`                                  // BASE units returned
	UnitCostPrice         int64   `gorm:"not null;default:0;column:unit_cost_price"` // per BASE unit
	UnitName              string  `gorm:"not null;default:'';column:unit_name"`
	UnitFactor            int64   `gorm:"not null;default:1;column:unit_factor"`

	// Supplier return line (card RT1, 00085).
	Reason               string  `gorm:"not null;default:''"` // RUSAK | KEDALUWARSA | TIDAK_LAKU | LAINNYA (old returns: free text)
	Note                 string  `gorm:"not null;default:''"`
	Value                int64   `gorm:"not null;default:0"`                       // Nilai barang at the lot's cost
	SettlementID         *string `gorm:"type:uuid;column:settlement_id"`           // nil = still open
	SettleKind           string  `gorm:"not null;default:'';column:settle_kind"`   // REPLACE | MONEY
	SettledAmount        int64   `gorm:"not null;default:0;column:settled_amount"` // replacement value or agreed money
	LossAmount           int64   `gorm:"not null;default:0;column:loss_amount"`    // Kerugian retur = value - settled
	ReplacementProductID *string `gorm:"type:uuid;column:replacement_product_id"`
	ReplacementBatchID   *string `gorm:"type:uuid;column:replacement_batch_id"`
	ReplacementQty       int32   `gorm:"not null;default:0;column:replacement_qty"` // BASE units
}

func (PurchaseReturnItem) TableName() string { return "purchase_return_items" }

type RtnCounter struct {
	Year    int `gorm:"primaryKey"`
	LastSeq int `gorm:"not null;default:0;column:last_seq"`
}

func (RtnCounter) TableName() string { return "rtn_no_counters" }

// PurchaseReturnSettlement is one "Selesaikan" round of a supplier return
// (card RT1). MoneyForm: "" (goods only) | REFUND (Uang kembali into
// AccountID) | CREDIT (Saldo di pemasok) | BILL (Potong tagihan on
// PurchaseOrderID).
type PurchaseReturnSettlement struct {
	ID               string    `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	PurchaseReturnID string    `gorm:"not null;type:uuid;column:purchase_return_id"`
	MoneyForm        string    `gorm:"not null;default:'';column:money_form"`
	AccountID        *string   `gorm:"type:uuid;column:account_id"`
	PurchaseOrderID  *string   `gorm:"type:uuid;column:purchase_order_id"`
	MoneyAmount      int64     `gorm:"not null;default:0;column:money_amount"`
	ReplacedValue    int64     `gorm:"not null;default:0;column:replaced_value"`
	LossAmount       int64     `gorm:"not null;default:0;column:loss_amount"`
	SettledAt        time.Time `gorm:"not null;column:settled_at"`
	Note             string    `gorm:"not null;default:''"`
	UserID           string    `gorm:"not null;type:uuid;column:user_id"`
	CreatedAt        time.Time
}

func (PurchaseReturnSettlement) TableName() string { return "purchase_return_settlements" }

// SupplierRefund is money a supplier paid the shop (card RT1): Uang kembali
// on a return (Source RETURN) or Cairkan saldo out of the supplier credit
// (Source CREDIT). Keuangan posts it from the supplier_refund_recorded event.
type SupplierRefund struct {
	ID                         string    `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	SupplierID                 string    `gorm:"not null;type:uuid;column:supplier_id"`
	Source                     string    `gorm:"not null"`
	Amount                     int64     `gorm:"not null"`
	AccountID                  string    `gorm:"not null;type:uuid;column:account_id"`
	PurchaseReturnSettlementID *string   `gorm:"type:uuid;column:purchase_return_settlement_id"`
	ReceivedAt                 time.Time `gorm:"not null;column:received_at"`
	Note                       string    `gorm:"not null;default:''"`
	UserID                     string    `gorm:"not null;type:uuid;column:user_id"`
	CreatedAt                  time.Time
}

func (SupplierRefund) TableName() string { return "supplier_refunds" }

// SupplierCreditEntry is one line of a supplier's credit history (Saldo di
// pemasok, card RT1). Append-only; BalanceAfter in Seq order per supplier.
// Kind RETURN (+) | PAYMENT (-) | CASHOUT (-).
type SupplierCreditEntry struct {
	ID                         string    `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	SupplierID                 string    `gorm:"not null;type:uuid;column:supplier_id"`
	Seq                        int64     `gorm:"not null"`
	Kind                       string    `gorm:"not null"`
	Amount                     int64     `gorm:"not null"`
	BalanceAfter               int64     `gorm:"not null;column:balance_after"`
	OccurredAt                 time.Time `gorm:"not null;column:occurred_at"`
	PurchaseReturnID           *string   `gorm:"type:uuid;column:purchase_return_id"`
	PurchaseReturnSettlementID *string   `gorm:"type:uuid;column:purchase_return_settlement_id"`
	SupplierPaymentID          *string   `gorm:"type:uuid;column:supplier_payment_id"`
	SupplierRefundID           *string   `gorm:"type:uuid;column:supplier_refund_id"`
	PurchaseOrderID            *string   `gorm:"type:uuid;column:purchase_order_id"`
	Note                       string    `gorm:"not null;default:''"`
	UserID                     string    `gorm:"not null;type:uuid;column:user_id"`
	CreatedAt                  time.Time
}

func (SupplierCreditEntry) TableName() string { return "supplier_credit_entries" }
