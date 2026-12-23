package product

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/gen/inventory_iface/v1/inventoryifacev1connect"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
)

// maxImportProducts bounds a single import request (one-shop migration fits well
// under this; the client can chunk if it ever needs more).
const maxImportProducts = 5000

// errDuplicateSKU marks a row whose SKU already exists — reported as SKIPPED, not
// an error (create-only import; re-running a fixed file is safe).
var errDuplicateSKU = errors.New("a product with this SKU already exists")

// errDryRun rolls back a row's transaction once it was judged (dry_run).
var errDryRun = errors.New("dry run")

// ImportProducts bulk-creates products from a parsed CSV (first-time offline data
// migration). Best-effort: each row is processed in its own transaction so one
// bad row never blocks the rest. Existing SKUs are SKIPPED (or, with
// update_existing, UPDATED / UNCHANGED), invalid rows ERROR, valid rows CREATED —
// all reported per-row in input order. A SKU repeated within one request is
// SKIPPED from its second row on (the first decides) without a lookup, so a
// check (dry_run) and the real import always report the same thing.
func (s *ProductService) ImportProducts(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.ImportProductsRequest],
) (*connect.Response[inventoryifacev1.ImportProductsResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	rows := req.Msg.Products
	if len(rows) == 0 {
		return nil, errs.Required("import.no_rows", "products")
	}
	if len(rows) > maxImportProducts {
		return nil, errs.Invalid("import.too_many_rows", &errorifacev1.InvalidFieldErr{
			Field: "products", Rule: "max", Max: maxImportProducts, Value: strconv.Itoa(len(rows)),
		})
	}
	dryRun := req.Msg.DryRun
	update := req.Msg.UpdateExisting

	out := &inventoryifacev1.ImportProductsResponse{Results: make([]*inventoryifacev1.ImportProductResult, 0, len(rows))}
	seen := map[string]bool{}

	for i, p := range rows {
		res := &inventoryifacev1.ImportProductResult{Row: int32(i), Sku: strings.TrimSpace(p.Sku)}
		fail := func(err error) {
			res.Status = inventoryifacev1.ImportProductStatus_IMPORT_PRODUCT_STATUS_ERROR
			setImportRowError(ctx, res, err)
			out.Errored++
			out.Results = append(out.Results, res)
		}

		if verr := validateCreate(p); verr != nil {
			fail(verr)
			continue
		}
		key := strings.ToLower(res.Sku)
		if seen[key] {
			res.Status = inventoryifacev1.ImportProductStatus_IMPORT_PRODUCT_STATUS_SKIPPED_DUPLICATE
			out.Skipped++
			out.Results = append(out.Results, res)
			continue
		}
		seen[key] = true

		var (
			status    inventoryifacev1.ImportProductStatus
			productID string
			changes   []string
		)
		txErr := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			// Existing SKU: skipped, or updated with update_existing
			// (engine-agnostic pre-check; the UNIQUE index backstops a race).
			var existing model.Product
			lookup := tx.Where("sku = ?", res.Sku).First(&existing).Error
			switch {
			case lookup == nil && !update:
				return errDuplicateSKU
			case lookup == nil:
				ch, uerr := updateFromImportTx(tx, &existing, p, req.Msg.PrescriptionColumn, caller.UserID)
				if uerr != nil {
					return uerr
				}
				productID, changes = existing.ID, ch
				status = inventoryifacev1.ImportProductStatus_IMPORT_PRODUCT_STATUS_UPDATED
				if len(ch) == 0 {
					status = inventoryifacev1.ImportProductStatus_IMPORT_PRODUCT_STATUS_UNCHANGED
				}
			case errors.Is(lookup, gorm.ErrRecordNotFound):
				m, cerr := createProductTx(tx, p, caller.UserID)
				if cerr != nil {
					return cerr
				}
				productID = m.ID
				status = inventoryifacev1.ImportProductStatus_IMPORT_PRODUCT_STATUS_CREATED
			default:
				return lookup
			}
			if dryRun {
				return errDryRun
			}
			return nil
		})
		if errors.Is(txErr, errDryRun) {
			txErr = nil
			if status == inventoryifacev1.ImportProductStatus_IMPORT_PRODUCT_STATUS_CREATED {
				productID = "" // rolled back: there is no product
			}
		}

		switch {
		case txErr == nil:
			res.Status = status
			res.ProductId = productID
			res.Changes = changes
			switch status {
			case inventoryifacev1.ImportProductStatus_IMPORT_PRODUCT_STATUS_CREATED:
				out.Created++
			case inventoryifacev1.ImportProductStatus_IMPORT_PRODUCT_STATUS_UPDATED:
				out.Updated++
			default:
				out.Unchanged++
			}
		case errors.Is(txErr, errDuplicateSKU):
			res.Status = inventoryifacev1.ImportProductStatus_IMPORT_PRODUCT_STATUS_SKIPPED_DUPLICATE
			out.Skipped++
		default:
			fail(txErr)
			continue
		}
		out.Results = append(out.Results, res)
	}

	return connect.NewResponse(out), nil
}

// updateFromImportTx applies one re-imported row to an existing product and
// returns what changed ("name", "price", "units", "prescription"; empty = the
// row already matches). Deliberately narrower than UpdateProduct, which is a
// full replace: a file holds a few columns, so everything it cannot express
// (pabrik, category, expiry default, packs it does not list) is left alone. A
// pack unit is matched by name: a new one is added, a known one repriced, none
// is ever removed. A different BASE unit is refused — it would change what
// every stock quantity of the product means.
func updateFromImportTx(tx *gorm.DB, med *model.Product, row *inventoryifacev1.CreateProductRequest, rxColumn bool, userID string) ([]string, error) {
	var changes []string
	name := strings.TrimSpace(row.Name)
	if !strings.EqualFold(strings.TrimSpace(row.Unit), med.Unit) {
		return nil, productErr(connect.CodeFailedPrecondition, "import.base_unit_differs", &inventoryifacev1.ProductServiceErr{
			Error: &inventoryifacev1.ProductServiceErr_BaseUnitDiffers{BaseUnitDiffers: &inventoryifacev1.BaseUnitDiffersErr{
				Sku: med.SKU, CurrentUnit: med.Unit, FileUnit: strings.TrimSpace(row.Unit),
			}},
		})
	}

	updates := map[string]any{}
	if name != med.Name {
		updates["name"] = name
		changes = append(changes, "name")
	}
	if rxColumn && row.PrescriptionRequired != med.PrescriptionRequired {
		updates["prescription_required"] = row.PrescriptionRequired
		changes = append(changes, "prescription")
	}
	priceChanged := row.UnitPrice != med.UnitPrice
	if priceChanged {
		updates["unit_price"] = row.UnitPrice
		changes = append(changes, "price")
	}
	if len(updates) > 0 {
		if err := tx.Model(&model.Product{}).Where("id = ?", med.ID).Updates(updates).Error; err != nil {
			return nil, err
		}
	}
	if priceChanged {
		// The same price versioning UpdateProduct writes.
		now := time.Now()
		if err := tx.Model(&model.ProductPrice{}).
			Where("product_id = ? AND effective_to IS NULL", med.ID).
			Update("effective_to", now).Error; err != nil {
			return nil, fmt.Errorf("close current price: %w", err)
		}
		if err := tx.Create(&model.ProductPrice{ProductID: med.ID, UnitPrice: row.UnitPrice, EffectiveFrom: now, ChangedBy: userID}).Error; err != nil {
			return nil, fmt.Errorf("insert new price: %w", err)
		}
		var base model.ProductUnit
		err := tx.Where("product_id = ? AND is_base", med.ID).First(&base).Error
		switch {
		case err == nil:
			if err := tx.Model(&model.ProductUnit{}).Where("id = ?", base.ID).Update("sell_price", row.UnitPrice).Error; err != nil {
				return nil, err
			}
			if err := recordUnitPrice(tx, base.ID, row.UnitPrice, userID); err != nil {
				return nil, err
			}
		case !errors.Is(err, gorm.ErrRecordNotFound):
			return nil, err
		}
	}

	var units []model.ProductUnit
	if err := tx.Where("product_id = ? AND is_base = ?", med.ID, false).Find(&units).Error; err != nil {
		return nil, err
	}
	unitsChanged := false
	for _, in := range row.Units {
		uname := strings.TrimSpace(in.Name)
		switch {
		case uname == "":
			return nil, errs.Required("import.unit_invalid", "unit_name")
		case in.Factor <= 1:
			return nil, errs.Invalid("import.unit_invalid", &errorifacev1.InvalidFieldErr{Field: "unit_factor", Rule: "min", Min: 2, Value: uname})
		case in.SellPrice < 0:
			return nil, errs.Invalid("import.unit_invalid", &errorifacev1.InvalidFieldErr{Field: "unit_sell_price", Rule: "min", Min: 0, Value: uname})
		}
		var match *model.ProductUnit
		for i := range units {
			if strings.EqualFold(units[i].Name, uname) && (match == nil || units[i].Active) {
				match = &units[i]
			}
		}
		switch {
		case match == nil:
			nu := model.ProductUnit{
				ProductID: med.ID, Name: uname, Factor: in.Factor, SellPrice: in.SellPrice,
				Sellable: true, Purchasable: true, Active: true, SortOrder: len(units) + 1,
			}
			if err := tx.Create(&nu).Error; err != nil {
				return nil, err
			}
			if err := recordUnitPrice(tx, nu.ID, in.SellPrice, userID); err != nil {
				return nil, err
			}
			units = append(units, nu)
			unitsChanged = true
		case match.Factor != in.Factor:
			return nil, productErr(connect.CodeFailedPrecondition, "import.unit_factor_differs", &inventoryifacev1.ProductServiceErr{
				Error: &inventoryifacev1.ProductServiceErr_UnitFactorDiffers{UnitFactorDiffers: &inventoryifacev1.UnitFactorDiffersErr{
					UnitName: match.Name, CurrentFactor: int64(match.Factor), FileFactor: int64(in.Factor),
				}},
			})
		case match.SellPrice != in.SellPrice || !match.Active:
			if err := tx.Model(&model.ProductUnit{}).Where("id = ?", match.ID).
				Updates(map[string]any{"sell_price": in.SellPrice, "active": true}).Error; err != nil {
				return nil, err
			}
			if match.SellPrice != in.SellPrice {
				if err := recordUnitPrice(tx, match.ID, in.SellPrice, userID); err != nil {
					return nil, err
				}
			}
			match.SellPrice, match.Active = in.SellPrice, true
			unitsChanged = true
		}
	}
	if unitsChanged {
		changes = append(changes, "units")
	}
	return changes, nil
}

// setImportRowError puts a row's refusal on its result the way a single-product
// RPC would send it (docs/errors.md): message = the stable token, plus the
// typed error. Anything that is not one of ours (a database error) is hidden
// like the error gate hides it: logged with a reference, and the row carries
// only internal.error + InternalErr{reference}.
func setImportRowError(ctx context.Context, res *inventoryifacev1.ImportProductResult, err error) {
	if errs.HasDetail(err) {
		res.Message = errs.Token(err)
		if c, ok := errs.Detail[*errorifacev1.CommonErr](err); ok {
			res.CommonError = c
		}
		if p, ok := errs.Detail[*inventoryifacev1.ProductServiceErr](err); ok {
			res.ProductError = p
		}
		return
	}
	hidden := errs.Sanitize(ctx, inventoryifacev1connect.ProductServiceImportProductsProcedure, err)
	res.Message = errs.Token(hidden)
	res.CommonError = errs.CommonOf(hidden)
}
