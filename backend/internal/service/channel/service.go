// Package channel implements pos_iface.v1.ChannelService (Saluran penjualan,
// card R9; mockups resto_settings_1 + resto_menu_1): the outlet's ojol
// channels (GoFood, GrabFood, ShopeeFood, the shop's own) typed in by hand,
// their price rule (markup over the Kasir price, or a menu item's own price),
// commission and the Keuangan account the platform pays into. The sale side
// (pricing a DRAFT for its channel, paying it) is SaleService's
// (sale/channel.go). Restaurant only (business/gate.go).
//
// One RPC per file; helpers.go holds the shared rules and the read model.
package channel

import (
	"gorm.io/gorm"
)

type ChannelService struct {
	db *gorm.DB
}

func NewChannelService(db *gorm.DB) *ChannelService {
	return &ChannelService{db: db}
}
