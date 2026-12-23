package sale

import (
	"context"
	"errors"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"

	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
	prescriptionsvc "github.com/justmart/backend/internal/service/prescription"
)

// rxGateOn reports whether the till's prescription gate applies: pharmacy mode
// with "Wajib scan resep" on. Off (retail, or the owner switched it off), a
// prescription-only medicine sells like any other product (San, 2026-12-15);
// a prescription may still be attached, and then records what it covered.
func rxGateOn(ctx context.Context, tx *gorm.DB) (bool, error) {
	pharmacy, err := common.IsPharmacyMode(ctx, tx)
	if err != nil {
		return false, connect.NewError(connect.CodeInternal, err)
	}
	if !pharmacy {
		return false, nil // retail mode — no Rx gate
	}
	// The owner may switch the gate off (Settings ▸ General, "Wajib scan resep").
	required, err := common.GetRequirePrescription(ctx, tx)
	if err != nil {
		return false, connect.NewError(connect.CodeInternal, err)
	}
	return required, nil
}

// assertRxCovers enforces the prescription gate for a single product in a DRAFT
// cart. For a product whose `prescription_required` is false it is a no-op. For
// an Rx-required product it requires the sale to have an ACTIVE prescription
// attached that includes the product with enough remaining qty (base units) to
// cover the cart's CURRENT total for that product.
//
// Callers invoke this AFTER persisting the line change inside the tx, so the
// cart SUM reflects the new state; a violation returns FailedPrecondition and
// the surrounding tx rolls the change back.
//
// Prescription enforcement is a PHARMACY-mode concept: in retail mode it is a
// no-op (a product's prescription_required flag is meaningless there), so a
// retail POS is never blocked even if a product carries the flag.
func (s *SaleService) assertRxCovers(ctx context.Context, tx *gorm.DB, sale *model.Sale, productID string) error {
	gate, err := rxGateOn(ctx, tx)
	if err != nil {
		return err
	}
	if !gate {
		return nil
	}

	var prod model.Product
	if err := tx.Select("id", "name", "prescription_required").
		Where("id = ?", productID).First(&prod).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	if !prod.PrescriptionRequired {
		return nil // not an Rx product — no constraint
	}

	if sale.PrescriptionID == nil || *sale.PrescriptionID == "" {
		return saleErr(connect.CodeFailedPrecondition, "sale.rx_required", &posifacev1.SaleServiceErr{
			Error: &posifacev1.SaleServiceErr_RxRequired{RxRequired: &posifacev1.RxRequiredErr{ProductId: prod.ID, ProductName: prod.Name}},
		})
	}

	var rx model.Prescription
	if err := tx.Preload("Items").Where("id = ?", *sale.PrescriptionID).First(&rx).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return errRxGone(*sale.PrescriptionID)
		}
		return connect.NewError(connect.CodeInternal, err)
	}
	if prescriptionsvc.ComputeStatus(&rx, time.Now()) != prescriptionsvc.StatusActive {
		return errRxNotActive(&rx, time.Now())
	}

	remaining := int32(-1)
	for i := range rx.Items {
		if rx.Items[i].ProductID == productID {
			remaining = rx.Items[i].PrescribedQty - rx.Items[i].DispensedQty
			break
		}
	}
	if remaining < 0 {
		return saleErr(connect.CodeFailedPrecondition, "sale.rx_not_covering", &posifacev1.SaleServiceErr{
			Error: &posifacev1.SaleServiceErr_RxNotCovering{RxNotCovering: &posifacev1.RxNotCoveringErr{
				ProductId: prod.ID, ProductName: prod.Name, RxNo: common.Deref(rx.RxNo),
			}},
		})
	}

	// Cart total for this product (base units) after the in-tx change.
	var cartBase int64
	if err := tx.Model(&model.SaleItem{}).
		Where("sale_id = ? AND product_id = ?", sale.ID, productID).
		Select("COALESCE(SUM(base_qty), 0)").Scan(&cartBase).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	if cartBase > int64(remaining) {
		return errRxCoversLess(tx, &rx, prod.ID, prod.Name, int64(remaining), cartBase)
	}
	return nil
}

// incrementRxDispensed bumps prescription_items.dispensed_qty for every cart
// product that appears on the sale's attached prescription, by the cart's base
// qty for that product. Runs inside CompleteSale's tx after FEFO succeeds.
//
// It locks the prescription row FOR UPDATE first and re-validates remaining qty
// (the cart was last checked at add-time; a concurrent sale could have dispensed
// against the same Rx in between) — a shortfall fails the whole CompleteSale.
//
// With the gate off (strict = false) the medicine sells without a prescription
// anyway, so a cart larger than what the attached Rx still covers is not an
// error: the Rx is filled up to what it prescribed and the rest is a plain sale.
func (s *SaleService) incrementRxDispensed(tx *gorm.DB, sale *model.Sale, items []model.SaleItem, strict bool) error {
	if sale.PrescriptionID == nil || *sale.PrescriptionID == "" {
		return nil
	}

	// Sum base qty per product across the cart.
	perProduct := map[string]int32{}
	for i := range items {
		base := items[i].BaseQty
		if base <= 0 {
			base = items[i].Qty // back-compat for pre-UOM rows
		}
		perProduct[items[i].ProductID] += base
	}

	// Lock the Rx so concurrent completes against the same script serialize.
	var rx model.Prescription
	if err := common.RowLock(tx).Preload("Items").
		Where("id = ?", *sale.PrescriptionID).First(&rx).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}

	for i := range rx.Items {
		it := &rx.Items[i]
		want, ok := perProduct[it.ProductID]
		if !ok || want == 0 {
			continue
		}
		if !strict && it.DispensedQty+want > it.PrescribedQty {
			want = it.PrescribedQty - it.DispensedQty
			if want <= 0 {
				continue
			}
		}
		if it.DispensedQty+want > it.PrescribedQty {
			return errRxCoversLess(tx, &rx, it.ProductID, productName(tx, it.ProductID),
				int64(it.PrescribedQty-it.DispensedQty), int64(want))
		}
		if err := tx.Model(&model.PrescriptionItem{}).
			Where("id = ?", it.ID).
			Update("dispensed_qty", gorm.Expr("dispensed_qty + ?", want)).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
	}
	return nil
}
