package product

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

func (s *ProductService) UpdateProduct(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.UpdateProductRequest],
) (*connect.Response[inventoryifacev1.UpdateProductResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}

	med, err := s.load(ctx, req.Msg.Id)
	if err != nil {
		return nil, err
	}

	name := strings.TrimSpace(req.Msg.Name)
	unit := strings.TrimSpace(req.Msg.Unit)
	sku := strings.TrimSpace(req.Msg.Sku)
	if name == "" || unit == "" {
		return nil, common.TokenError(connect.CodeInvalidArgument, "product.required")
	}
	if req.Msg.UnitPrice < 0 {
		return nil, common.TokenError(connect.CodeInvalidArgument, "product.unit_price_negative")
	}
	expiryDefault, expiryMonths, err := expiryDefaultFromProto(req.Msg.ExpiryDefault, req.Msg.ExpiryDefaultMonths)
	if err != nil {
		return nil, err
	}

	priceChanged := req.Msg.UnitPrice != med.UnitPrice

	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// Lock the product row so concurrent price edits serialize — otherwise the
		// close-open-row + insert-new-open-row price-version sequence can collide
		// on the *_open_idx partial unique index and fail spuriously.
		if err := common.RowLock(tx).
			Where("id = ?", med.ID).First(&model.Product{}).Error; err != nil {
			return err
		}
		// Captured BEFORE the write: GORM's Updates() copies the map back into
		// `med`, so a comparison made afterwards always sees the new value and
		// the change below would never fire.
		prevMaker := derefString(med.ManufacturerID)
		prevCategory := derefString(med.CategoryID)
		updates := map[string]any{
			"name":                  name,
			"unit":                  unit,
			"prescription_required": req.Msg.PrescriptionRequired,
			// Always written, so an empty id CLEARS the link (NULL) rather than
			// being indistinguishable from "field omitted" — the form always
			// sends the current value.
			"manufacturer_id": manufacturerRef(req.Msg.ManufacturerId),
			// Always written, like the rest of this full replace: an omitted
			// setting means MANUAL, the behaviour before the setting existed.
			"expiry_default":        expiryDefault,
			"expiry_default_months": expiryMonths,
		}
		// SKU is an editable unique business code. Apply only when a (changed)
		// value is provided — empty keeps the current SKU (partial-update safe).
		// Pre-check uniqueness excluding this row (products.sku unique index
		// backstops the race).
		if sku != "" && sku != med.SKU {
			if taken, e := common.ExistsBy(tx, &model.Product{}, "sku = ? AND id <> ?", sku, med.ID); e != nil {
				return connect.NewError(connect.CodeInternal, e)
			} else if taken {
				return common.TokenError(connect.CodeAlreadyExists, "product.sku_taken")
			}
			updates["sku"] = sku
		}
		if priceChanged {
			updates["unit_price"] = req.Msg.UnitPrice
		}
		// category_id is OPTIONAL on the wire: a client that predates
		// categories never sends it, and that must leave the category alone
		// rather than clear it. Only a change is checked and written.
		if req.Msg.CategoryId != nil {
			if newCat := strings.TrimSpace(*req.Msg.CategoryId); newCat != prevCategory {
				if newCat != "" {
					if err := assertCategoryAssignable(tx, newCat); err != nil {
						return err
					}
				}
				updates["category_id"] = categoryRef(newCat)
			}
		}
		// kind is OPTIONAL on the wire for the same reason: absent = unchanged.
		if req.Msg.Kind != nil {
			if k := kindFromProto(*req.Msg.Kind); k != common.NormalizeProductKind(med.ProductKind) {
				updates["product_kind"] = k
			}
		}
		if err := tx.Model(med).Updates(updates).Error; err != nil {
			return err
		}
		// Naming a NEW usual maker also approves it. Only a change is checked:
		// a product already pointing at a factory that has since been archived
		// must stay editable in every other field, so a re-save of the same id
		// is left alone (the same rule SetProductManufacturers follows).
		if newMaker := strings.TrimSpace(req.Msg.ManufacturerId); newMaker != prevMaker {
			if newMaker != "" {
				if err := assertAssignable(tx, newMaker); err != nil {
					return err
				}
			}
			if err := listPrimary(tx, med.ID, newMaker); err != nil {
				return err
			}
		}

		if priceChanged {
			now := time.Now()
			// Close the current open price row.
			if err := tx.Model(&model.ProductPrice{}).
				Where("product_id = ? AND effective_to IS NULL", med.ID).
				Update("effective_to", now).Error; err != nil {
				return fmt.Errorf("close current price: %w", err)
			}
			// Insert the new open row.
			newPrice := model.ProductPrice{
				ProductID:     med.ID,
				UnitPrice:     req.Msg.UnitPrice,
				EffectiveFrom: now,
				ChangedBy:     caller.UserID,
			}
			if err := tx.Create(&newPrice).Error; err != nil {
				return fmt.Errorf("insert new price: %w", err)
			}
		}

		// Sync units against the new base name/price.
		med.Unit = unit
		med.UnitPrice = req.Msg.UnitPrice
		if err := syncProductUnits(tx, med, req.Msg.Units, caller.UserID); err != nil {
			return err
		}
		return nil
	})
	if err != nil {
		var ce *connect.Error
		if errors.As(err, &ce) {
			return nil, err
		}
		return nil, connect.NewError(connect.CodeAborted, err)
	}

	// Refresh from DB so response reflects the new state.
	med, err = s.load(ctx, req.Msg.Id)
	if err != nil {
		return nil, err
	}
	out := productToProto(med)
	if err := s.attachUnits(ctx, []*inventoryifacev1.Product{out}); err != nil {
		return nil, err
	}
	return connect.NewResponse(&inventoryifacev1.UpdateProductResponse{Product: out}), nil
}
