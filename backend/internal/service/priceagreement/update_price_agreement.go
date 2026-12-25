package priceagreement

import (
	"context"
	"strings"

	"connectrpc.com/connect"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/errs"
)

// UpdatePriceAgreement edits an existing agreement. supplier_id/product_id are
// immutable (re-create for a different pair); the unit, price, dates, and note
// can change. Changing the unit re-snapshots unit_name/unit_factor and re-checks
// the active (supplier, product, unit) uniqueness.
func (s *PriceAgreementService) UpdatePriceAgreement(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.UpdatePriceAgreementRequest],
) (*connect.Response[inventoryifacev1.UpdatePriceAgreementResponse], error) {
	pa, err := s.load(ctx, req.Msg.Id)
	if err != nil {
		return nil, err
	}
	unitID := strings.TrimSpace(req.Msg.ProductUnitId)
	if unitID == "" {
		return nil, errs.Required("price_agreement.required", "product_unit_id")
	}
	if req.Msg.Price < 0 {
		return nil, errs.Min("price_agreement.price_invalid", "price", 0)
	}
	validFrom, err := parseDate(req.Msg.ValidFrom, "valid_from")
	if err != nil {
		return nil, err
	}
	validUntil, err := parseDate(req.Msg.ValidUntil, "valid_until")
	if err != nil {
		return nil, err
	}
	if validFrom != nil && validUntil != nil && validUntil.Before(*validFrom) {
		return nil, errDatesInvalid(validFrom, validUntil)
	}

	db := s.db.WithContext(ctx)
	unit, err := resolveUnit(ctx, db, pa.ProductID, unitID)
	if err != nil {
		return nil, err
	}
	if pa.Active {
		if holder, e := activeHolder(db, pa.SupplierID, pa.ProductID, unitID, pa.ID, validFrom, validUntil); e != nil {
			return nil, connect.NewError(connect.CodeInternal, e)
		} else if holder != "" {
			return nil, errExists(db, pa.SupplierID, pa.ProductID, unitID, holder)
		}
	}

	updates := map[string]any{
		"product_unit_id": unitID,
		"unit_name":       unit.Name,
		"unit_factor":     unit.Factor,
		"price":           req.Msg.Price,
		"valid_from":      validFrom,
		"valid_until":     validUntil,
		"note":            strings.TrimSpace(req.Msg.Note),
	}
	if err := db.Model(pa).Updates(updates).Error; err != nil {
		return nil, errExists(db, pa.SupplierID, pa.ProductID, unitID, "")
	}
	// Reload for the fresh snapshot/values in the response.
	pa, err = s.load(ctx, pa.ID)
	if err != nil {
		return nil, err
	}
	one, err := s.withLastPurchase(ctx, pa)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&inventoryifacev1.UpdatePriceAgreementResponse{Agreement: one}), nil
}
