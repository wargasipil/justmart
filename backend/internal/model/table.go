package model

import "time"

// TableArea is one area of an outlet's floor (Dalam, Teras, Lantai 2), card
// R7. An outlet is a warehouse (decision 13).
type TableArea struct {
	ID          string `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	WarehouseID string `gorm:"not null;type:uuid;column:warehouse_id"`
	Name        string `gorm:"not null"`
	SortOrder   int32  `gorm:"not null;default:0;column:sort_order"`
	Active      bool   `gorm:"not null;default:true"`
	CreatedAt   time.Time
	UpdatedAt   time.Time
}

func (TableArea) TableName() string { return "table_areas" }

// DiningTable is one table of an area. It holds no order state: it is taken
// while a DRAFT sale carries its id (one or more bills), free otherwise.
type DiningTable struct {
	ID          string `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	WarehouseID string `gorm:"not null;type:uuid;column:warehouse_id"`
	AreaID      string `gorm:"not null;type:uuid;column:area_id"`
	Name        string `gorm:"not null"`
	Seats       int32  `gorm:"not null;default:0"`
	SortOrder   int32  `gorm:"not null;default:0;column:sort_order"`
	Active      bool   `gorm:"not null;default:true"`
	CreatedAt   time.Time
	UpdatedAt   time.Time
}

func (DiningTable) TableName() string { return "dining_tables" }
