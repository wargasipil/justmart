package events

// Kasir resto (card R5): an order (or the dishes added to it since) sent to
// the kitchen. "Kirim ke dapur" (Bayar nanti) and "Bayar & kirim ke dapur"
// (Bayar dulu) publish it in the same transaction as the sale. The kitchen
// tickets and the kitchen screen (card R8) subscribe; until then no one does,
// and the relay marks each row done at once (a topic with no subscriber).
const TopicKitchenOrderFired = "kitchen_order_fired"

// KitchenOrderFired is one kitchen ticket: only the dishes not sent before
// (each line's qty - what an earlier ticket already carried).
type KitchenOrderFired struct {
	SaleID      string             `json:"sale_id"`
	WarehouseID string             `json:"warehouse_id"`
	QueueNo     int32              `json:"queue_no"`
	OrderName   string             `json:"order_name"`
	OrderType   string             `json:"order_type"` // DINE_IN | TAKEAWAY | OJOL
	TableName   string             `json:"table_name"` // Meja (card R7): the table and bill ("4", "4 B"); "" = counter
	First       bool               `json:"first"`      // the order's first ticket (false = dishes added later)
	Paid        bool               `json:"paid"`       // sent by "Bayar & kirim ke dapur"
	Lines       []KitchenFiredLine `json:"lines"`
	ActorID     string             `json:"actor_id"`
	OccurredAt  int64              `json:"occurred_at"`
}

// KitchenFiredLine is one dish on a ticket.
type KitchenFiredLine struct {
	SaleItemID  string   `json:"sale_item_id"`
	ProductID   string   `json:"product_id"`
	ProductName string   `json:"product_name"`
	CategoryID  string   `json:"category_id"` // stations route by menu category (R8)
	Qty         int32    `json:"qty"`         // this ticket's portions, in the selling unit
	UnitName    string   `json:"unit_name"`
	Options     []string `json:"options"` // "Level 3", "Telur ceplok"
	Note        string   `json:"note"`
}
