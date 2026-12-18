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

func (s *ProductService) CreateProduct(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.CreateProductRequest],
) (*connect.Response[inventoryifacev1.CreateProductResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	if err := validateCreate(req.Msg); err != nil {
		return nil, err
	}

	var med *model.Product
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// Pre-check uniqueness so we can emit a specific field token instead of
		// decoding a raw, engine-specific constraint error.
		if taken, e := common.ExistsBy(tx, &model.Product{}, "sku = ?", strings.TrimSpace(req.Msg.Sku)); e != nil {
			return connect.NewError(connect.CodeInternal, e)
		} else if taken {
			return common.TokenError(connect.CodeAlreadyExists, "product.sku_taken")
		}
		m, err := createProductTx(tx, req.Msg, caller.UserID)
		if err != nil {
			return err
		}
		med = m
		return nil
	})
	if err != nil {
		var ce *connect.Error
		if errors.As(err, &ce) {
			return nil, err // unit validation / sku_taken — keep its code/token
		}
		// Backstop: a rare race lost the pre-check; never leak the raw constraint.
		return nil, common.TokenError(connect.CodeAlreadyExists, "product.sku_taken")
	}
	out := productToProto(med)
	if err := s.attachUnits(ctx, []*inventoryifacev1.Product{out}); err != nil {
		return nil, err
	}
	return connect.NewResponse(&inventoryifacev1.CreateProductResponse{Product: out}), nil
}

// validateCreate checks the shared CreateProduct field rules (sku/name/unit
// required, unit_price >= 0). Used by both CreateProduct and ImportProducts so
// validation is identical. Returns InvalidArgument with a clear message.
func validateCreate(msg *inventoryifacev1.CreateProductRequest) error {
	if strings.TrimSpace(msg.Sku) == "" || strings.TrimSpace(msg.Name) == "" || strings.TrimSpace(msg.Unit) == "" {
		return common.TokenError(connect.CodeInvalidArgument, "product.required")
	}
	if msg.UnitPrice < 0 {
		return common.TokenError(connect.CodeInvalidArgument, "product.unit_price_negative")
	}
	if _, _, err := expiryDefaultFromProto(msg.ExpiryDefault, msg.ExpiryDefaultMonths); err != nil {
		return err
	}
	return nil
}

// createProductTx creates the product row + initial price-version + units inside
// tx. Assumes validateCreate already passed. Returns the created product. Shared
// by CreateProduct (one tx) and ImportProducts (one tx per row).
func createProductTx(tx *gorm.DB, msg *inventoryifacev1.CreateProductRequest, userID string) (*model.Product, error) {
	// Already validated by validateCreate; re-derived here for the stored form.
	expiryDefault, expiryMonths, err := expiryDefaultFromProto(msg.ExpiryDefault, msg.ExpiryDefaultMonths)
	if err != nil {
		return nil, err
	}
	med := &model.Product{
		SKU:                  strings.TrimSpace(msg.Sku),
		Name:                 strings.TrimSpace(msg.Name),
		Unit:                 strings.TrimSpace(msg.Unit),
		UnitPrice:            msg.UnitPrice,
		PrescriptionRequired: msg.PrescriptionRequired,
		ManufacturerID:       manufacturerRef(msg.ManufacturerId),
		CategoryID:           categoryRef(msg.CategoryId),
		ExpiryDefault:        expiryDefault,
		ExpiryDefaultMonths:  expiryMonths,
		ProductKind:          kindFromProto(msg.Kind),
		Active:               true,
	}
	if med.CategoryID != nil {
		if err := assertCategoryAssignable(tx, *med.CategoryID); err != nil {
			return nil, err
		}
	}
	if err := tx.Create(med).Error; err != nil {
		return nil, fmt.Errorf("create product: %w", err)
	}
	// A product created WITH a pabrik is approved for it — otherwise it would
	// point at a maker its own approved-source list does not contain, and the
	// pabrik's product page (which lists by that table) would never show it.
	if err := listPrimary(tx, med.ID, derefString(med.ManufacturerID)); err != nil {
		return nil, fmt.Errorf("approve product manufacturer: %w", err)
	}
	price := model.ProductPrice{
		ProductID:     med.ID,
		UnitPrice:     med.UnitPrice,
		EffectiveFrom: time.Now(),
		ChangedBy:     userID,
	}
	if err := tx.Create(&price).Error; err != nil {
		return nil, fmt.Errorf("create initial price: %w", err)
	}
	// Base unit (factor 1) + any additional units supplied.
	if err := syncProductUnits(tx, med, msg.Units, userID); err != nil {
		return nil, err
	}
	return med, nil
}
