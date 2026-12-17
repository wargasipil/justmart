// Package business decides which business pack this server runs (pharmacy,
// retail, later restaurant) and keeps the other packs' APIs closed.
//
// The type is set ONLY in config.yaml (business.type) or $JUSTMART_BUSINESS_TYPE:
// Pengaturan has no switch. An install that predates the key gets the type its
// database stored (the old Pengaturan switch) copied into config.yaml once, at
// start; from then on the file is the only source.
package business

import (
	"context"
	"errors"
	"fmt"
	"log/slog"

	"gorm.io/gorm"

	"github.com/justmart/backend/internal/config"
	"github.com/justmart/backend/internal/service/common"
)

// Type is a business pack: "pharmacy", "retail" or "restaurant".
type Type string

const (
	Pharmacy   Type = config.BusinessPharmacy
	Retail     Type = config.BusinessRetail
	Restaurant Type = config.BusinessRestaurant
)

// ErrRestaurantNotAvailable stops the start of a shop configured as a
// restaurant until the restaurant pack (card R1) ships.
var ErrRestaurantNotAvailable = errors.New(
	"business.type is \"restaurant\", but the restaurant pack is not available in this build yet: " +
		"set business.type to pharmacy or retail in config.yaml")

// Code is the settings_iface.BussinessType value of the type (int32 to keep
// this package free of a gen import).
func (t Type) Code() int32 {
	switch t {
	case Pharmacy:
		return common.BussinessTypePharmacyShop
	case Restaurant:
		return common.BussinessTypeRestaurant
	default:
		return common.BussinessTypeRetail
	}
}

// fromCode maps a stored BussinessType value back to a type. UNSPECIFIED (an
// install that never picked one) and anything unknown are retail, the mode an
// unset shop always ran in.
func fromCode(n int32) Type {
	switch n {
	case common.BussinessTypePharmacyShop:
		return Pharmacy
	case common.BussinessTypeRestaurant:
		return Restaurant
	default:
		return Retail
	}
}

// Resolve decides the shop's type and binds it to the DB, so every handler's
// common.GetBussinessType answers with it. With business.type set it is used
// as is. Without it the type the database stored is taken and written into the
// config file (a warning when that is impossible: the type is still used, and
// the next start tries again). A restaurant type is refused until its pack
// exists.
func Resolve(ctx context.Context, db *gorm.DB, cfg *config.Config) (Type, error) {
	t := Type(cfg.Business.Type)
	if t == "" {
		stored := int32(0)
		// A database never migrated has no settings table: nothing stored.
		if db.Migrator().HasTable("app_settings") {
			n, err := common.LegacyStoredBusinessType(ctx, db)
			if err != nil {
				return "", fmt.Errorf("read the stored business type: %w", err)
			}
			stored = n
		}
		t = fromCode(stored)
		switch {
		case cfg.SourcePath == "":
			slog.Warn("business.type is not set and there is no config file to write it into; using the stored type",
				"type", string(t))
		default:
			if err := WriteConfigType(cfg.SourcePath, string(t)); err != nil {
				slog.Warn("business.type is not set in the config file and could not be written there; "+
					"using the type the database stored. Add `business: { type: "+string(t)+" }` to the config file",
					"type", string(t), "config", cfg.SourcePath, "error", err)
			} else {
				slog.Info("business.type was not set: wrote the shop's stored type into the config file",
					"type", string(t), "config", cfg.SourcePath)
			}
		}
		cfg.Business.Type = string(t)
	}
	if t == Restaurant {
		return "", ErrRestaurantNotAvailable
	}
	common.BindBusinessType(db, t.Code())
	slog.Info("business pack", "type", string(t))
	return t, nil
}
