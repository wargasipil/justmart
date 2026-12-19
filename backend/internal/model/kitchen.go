package model

import "time"

// Dapur (card R8): kitchen stations, routing and tickets (migration 00082).

// KitchenStation is a station of an outlet (Dapur, Bar) with its optional
// ticket printer. PrinterKind: "" | RECEIPT | DEVICE | LAN.
type KitchenStation struct {
	ID              string `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	WarehouseID     string `gorm:"not null;type:uuid;column:warehouse_id"`
	Name            string `gorm:"not null"`
	SortOrder       int32  `gorm:"not null;default:0;column:sort_order"`
	PrinterKind     string `gorm:"not null;default:'';column:printer_kind"`
	PrinterDeviceID string `gorm:"not null;default:'';column:printer_device_id"`
	PrinterName     string `gorm:"not null;default:'';column:printer_name"`
	PrinterAddress  string `gorm:"not null;default:'';column:printer_address"`
	ShowOnScreen    bool   `gorm:"not null;column:show_on_screen"` // no default tag: GORM must write false
	Active          bool   `gorm:"not null;default:true"`
	CreatedAt       time.Time
	UpdatedAt       time.Time
}

func (KitchenStation) TableName() string { return "kitchen_stations" }

// KitchenStationCategory routes a menu category to a station of an outlet.
type KitchenStationCategory struct {
	WarehouseID string `gorm:"primaryKey;type:uuid;column:warehouse_id"`
	CategoryID  string `gorm:"primaryKey;type:uuid;column:category_id"`
	StationID   string `gorm:"not null;type:uuid;column:station_id"`
}

func (KitchenStationCategory) TableName() string { return "kitchen_station_categories" }

// KitchenStationProduct routes one dish elsewhere than its category.
type KitchenStationProduct struct {
	WarehouseID string `gorm:"primaryKey;type:uuid;column:warehouse_id"`
	ProductID   string `gorm:"primaryKey;type:uuid;column:product_id"`
	StationID   string `gorm:"not null;type:uuid;column:station_id"`
}

func (KitchenStationProduct) TableName() string { return "kitchen_station_products" }

// KitchenTicket is one station's ticket of one send (Kind ORDER) or a BATAL
// ticket (Kind VOID). The order's words are frozen on it.
type KitchenTicket struct {
	ID           string     `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	WarehouseID  string     `gorm:"not null;type:uuid;column:warehouse_id"`
	SaleID       string     `gorm:"not null;type:uuid;column:sale_id"`
	StationID    *string    `gorm:"type:uuid;column:station_id"`
	StationName  string     `gorm:"not null;default:'';column:station_name"`
	Kind         string     `gorm:"not null;default:'ORDER'"`
	Round        int32      `gorm:"not null;default:1"`
	QueueNo      int32      `gorm:"not null;default:0;column:queue_no"`
	OrderName    string     `gorm:"not null;default:'';column:order_name"`
	OrderType    string     `gorm:"not null;default:'';column:order_type"`
	TableLabel   string     `gorm:"not null;default:'';column:table_name"`
	WaiterName   string     `gorm:"not null;default:'';column:waiter_name"`
	ActorUserID  *string    `gorm:"type:uuid;column:actor_user_id"`
	ActorName    string     `gorm:"not null;default:'';column:actor_name"`
	Reason       string     `gorm:"not null;default:''"`
	OnScreen     bool       `gorm:"not null;column:on_screen"` // no default tag: GORM must write false
	Status       string     `gorm:"not null;default:'OPEN'"`
	DoneAt       *time.Time `gorm:"column:done_at"`
	DoneByUserID *string    `gorm:"type:uuid;column:done_by_user_id"`
	PrintState   string     `gorm:"not null;default:'NONE';column:print_state"`
	PrintError   string     `gorm:"not null;default:'';column:print_error"`
	PrintedAt    *time.Time `gorm:"column:printed_at"`
	PrintCount   int32      `gorm:"not null;default:0;column:print_count"`
	CreatedAt    time.Time
	UpdatedAt    time.Time

	Lines []KitchenTicketLine `gorm:"foreignKey:TicketID"`
}

func (KitchenTicket) TableName() string { return "kitchen_tickets" }

// KitchenTicketLine is one dish on a ticket. Options are joined by "\n".
type KitchenTicketLine struct {
	ID          string  `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	TicketID    string  `gorm:"not null;type:uuid;column:ticket_id"`
	SaleItemID  *string `gorm:"type:uuid;column:sale_item_id"`
	ProductID   *string `gorm:"type:uuid;column:product_id"`
	ProductName string  `gorm:"not null;default:'';column:product_name"`
	Qty         int32   `gorm:"not null;default:0"`
	UnitName    string  `gorm:"not null;default:'';column:unit_name"`
	Options     string  `gorm:"not null;default:''"`
	Note        string  `gorm:"not null;default:''"`
	Struck      bool    `gorm:"not null;default:false"`
	Amount      int64   `gorm:"not null;default:0"` // BATAL: the cancelled portions' value
	Cooked      bool    `gorm:"not null;default:false"` // BATAL: its order ticket was done
	SortOrder   int32   `gorm:"not null;default:0;column:sort_order"`
}

func (KitchenTicketLine) TableName() string { return "kitchen_ticket_lines" }
