package model

import "time"

// ReceiptLogo is one stored rendition of the shop's receipt logo (card CF1):
// the 1-bit image for one paper width, already converted on upload. See
// migration 00084 for the bit layout.
type ReceiptLogo struct {
	PaperDots int    `gorm:"primaryKey;column:paper_dots;autoIncrement:false"`
	Width     int    `gorm:"not null"`
	Height    int    `gorm:"not null"`
	Bits      []byte `gorm:"not null"`
	UpdatedAt time.Time
}

func (ReceiptLogo) TableName() string { return "receipt_logos" }
