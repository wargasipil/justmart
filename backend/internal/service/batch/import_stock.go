package batch

import (
	"context"
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"
	"time"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/gen/inventory_iface/v1/inventoryifacev1connect"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// maxImportStockRows bounds a single import request (one-shop migration fits well
// under this; the client can chunk if it ever needs more).
const maxImportStockRows = 5000

// errBatchExists marks a row an earlier import (or this file) already put in
// the target warehouse, reported as SKIPPED so re-importing a file is a no-op:
//   - with a batch number: the product has a lot with that number that holds
//     (or held) stock in the target warehouse;
//   - without one: the product has a lot without a number with the same
//     expiry (date + source) and unit cost that an import put into the target
//     warehouse with the same base quantity (its "Opening stock (import)"
//     movement). A hand-added lot never matches.
var errBatchExists = errors.New("this row was already imported into the warehouse")

// importReason is the PURCHASE movement's reason an imported lot carries; the
// duplicate check of a row without a batch number looks for it.
const importReason = "Opening stock (import)"

// errDryRun rolls back a row's transaction once it was judged (dry_run).
var errDryRun = errors.New("dry run")

// ImportStock bulk-creates opening-stock batches from a parsed CSV (first-time
// offline inventory migration). SKU-keyed, best-effort: each row is its own
// transaction so one bad row never blocks the rest. Each created row makes one
// batch + a PURCHASE movement of the (base-unit) quantity into the active
// warehouse. Per-row outcomes: CREATED / SKIPPED_EXISTS / ERROR. dry_run
// judges every row the same way and rolls it back (the import dialog's check
// step). The same (SKU, batch number) twice in one request: the second row is
// SKIPPED_EXISTS, so a check agrees with the real import.
func (s *BatchService) ImportStock(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.ImportStockRequest],
) (*connect.Response[inventoryifacev1.ImportStockResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	rows := req.Msg.Rows
	if len(rows) == 0 {
		return nil, errs.Required("batch.import_rows_required", "rows")
	}
	if len(rows) > maxImportStockRows {
		return nil, errs.Invalid("batch.import_too_many_rows", &errorifacev1.InvalidFieldErr{
			Field: "rows", Rule: "max", Max: maxImportStockRows, Value: strconv.Itoa(len(rows)),
		})
	}
	warehouseID, err := common.ResolveWarehouse(ctx, s.db, caller)
	if err != nil {
		return nil, err
	}

	results := make([]*inventoryifacev1.ImportStockResult, 0, len(rows))
	var created, skipped, errored int32
	seenBatch := map[string]bool{}

	for i, row := range rows {
		res := &inventoryifacev1.ImportStockResult{Row: int32(i), Sku: strings.TrimSpace(row.Sku)}

		if vErr := validateStockRow(row); vErr != nil {
			res.Status = inventoryifacev1.ImportStockStatus_IMPORT_STOCK_STATUS_ERROR
			setStockRowError(ctx, res, vErr)
			errored++
			results = append(results, res)
			continue
		}

		// Expiry: blank => the goods do not expire. Recorded as source NONE so the
		// lot reads "does not expire" rather than as a real 2099 date.
		expiry := common.NoExpiryDate
		expirySource := common.ExpirySourceNone
		if ed := strings.TrimSpace(row.ExpiryDate); ed != "" {
			expirySource = common.ExpirySourceEntered
			expiry, err = time.Parse(common.DateLayout, ed)
			if err != nil {
				res.Status = inventoryifacev1.ImportStockStatus_IMPORT_STOCK_STATUS_ERROR
				setStockRowError(ctx, res, errDate("batch.expiry_invalid", "expiry_date", ed))
				errored++
				results = append(results, res)
				continue
			}
		}

		// The same row twice in one file is a duplicate too (so the dialog's
		// check agrees with the import). With a batch number the number is
		// the key; without one, everything that would make the lot.
		key := strings.ToLower(res.Sku) + "|" + strings.TrimSpace(row.BatchNumber)
		if strings.TrimSpace(row.BatchNumber) == "" {
			key += fmt.Sprintf("|%s|%s|%d|%s|%d", expiry.Format(common.DateLayout), expirySource,
				row.CostPrice, strings.ToLower(strings.TrimSpace(row.Unit)), row.Quantity)
		}
		if seenBatch[key] {
			res.Status = inventoryifacev1.ImportStockStatus_IMPORT_STOCK_STATUS_SKIPPED_EXISTS
			skipped++
			results = append(results, res)
			continue
		}
		seenBatch[key] = true

		var batchID string
		txErr := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			var product model.Product
			pErr := tx.Where("sku = ?", res.Sku).First(&product).Error
			if errors.Is(pErr, gorm.ErrRecordNotFound) {
				return errImportSkuNotFound(res.Sku)
			}
			if pErr != nil {
				return pErr
			}
			// A blank expiry means "does not expire": refused for a product
			// that must carry a real date (a prescription medicine in a
			// pharmacy), exactly as Tambah batch refuses it.
			if expirySource == common.ExpirySourceNone {
				if e := s.assertMayHaveNoExpiry(ctx, tx, product.ID); e != nil {
					return e
				}
			}

			// Resolve the entry unit → base-unit quantity.
			baseQty := row.Quantity
			if u := strings.TrimSpace(row.Unit); u != "" {
				var pu model.ProductUnit
				uErr := tx.Where("product_id = ? AND name = ? AND active", product.ID, u).First(&pu).Error
				if errors.Is(uErr, gorm.ErrRecordNotFound) {
					return errImportUnitNotFound(res.Sku, &product, u)
				}
				if uErr != nil {
					return uErr
				}
				factor := pu.Factor
				if factor < 1 {
					factor = 1
				}
				baseQty = row.Quantity * factor
			}
			if baseQty <= 0 || baseQty > math.MaxInt32 {
				return errs.Invalid("batch.import_qty_out_of_range", &errorifacev1.InvalidFieldErr{
					Field: "quantity", Rule: "range", Min: 1, Max: math.MaxInt32, Value: strconv.FormatInt(baseQty, 10),
				})
			}

			batchNo := strings.TrimSpace(row.BatchNumber)
			dup, dErr := importedBefore(tx, product.ID, batchNo, expiry, expirySource, row.CostPrice, baseQty, warehouseID)
			if dErr != nil {
				return dErr
			}
			if dup {
				return errBatchExists
			}

			// Who MADE the lot, resolved by CODE like the product is by SKU and
			// the pack by unit name — a hand-authored CSV cannot carry UUIDs.
			//
			// ARCHIVED is accepted, the same asymmetry CreateBatch follows: an
			// approved-source list is intent and refuses a retired factory,
			// while a lot records what happened — and opening stock is by
			// definition goods that arrived before today.
			var makerID *string
			if code := strings.TrimSpace(row.ManufacturerCode); code != "" {
				var maker model.Manufacturer
				mErr := tx.Where("code = ?", code).First(&maker).Error
				if errors.Is(mErr, gorm.ErrRecordNotFound) {
					return errImportManufacturerNotFound(code)
				}
				if mErr != nil {
					return mErr
				}
				makerID = &maker.ID
			}

			b := model.Batch{
				ProductID:      product.ID,
				BatchNumber:    batchNo,
				ExpiryDate:     expiry,
				ExpirySource:   expirySource,
				CostPrice:      row.CostPrice,
				ReceivedAt:     time.Now(),
				ManufacturerID: makerID,
			}
			if err := tx.Create(&b).Error; err != nil {
				return fmt.Errorf("create batch: %w", err)
			}
			mv := model.StockMovement{
				BatchID:     b.ID,
				Qty:         int32(baseQty),
				Type:        "PURCHASE",
				Reason:      importReason,
				UserID:      caller.UserID,
				WarehouseID: warehouseID,
			}
			if err := tx.Create(&mv).Error; err != nil {
				return fmt.Errorf("create movement: %w", err)
			}
			batchID = b.ID
			if req.Msg.DryRun {
				batchID = "" // rolled back: there is no lot
				return errDryRun
			}
			return nil
		})
		if errors.Is(txErr, errDryRun) {
			txErr = nil
		}

		switch {
		case txErr == nil:
			res.Status = inventoryifacev1.ImportStockStatus_IMPORT_STOCK_STATUS_CREATED
			res.BatchId = batchID
			created++
		case errors.Is(txErr, errBatchExists):
			res.Status = inventoryifacev1.ImportStockStatus_IMPORT_STOCK_STATUS_SKIPPED_EXISTS
			skipped++
		default:
			res.Status = inventoryifacev1.ImportStockStatus_IMPORT_STOCK_STATUS_ERROR
			setStockRowError(ctx, res, txErr)
			errored++
		}
		results = append(results, res)
	}

	return connect.NewResponse(&inventoryifacev1.ImportStockResponse{
		Results: results,
		Created: created,
		Skipped: skipped,
		Errored: errored,
	}), nil
}

// importedBefore reports whether the row is already in the target warehouse
// (errBatchExists has the key). Lots carry no warehouse, so "in the warehouse"
// means a movement of the lot into it.
func importedBefore(tx *gorm.DB, productID, batchNo string, expiry time.Time, source string,
	cost, baseQty int64, warehouseID string) (bool, error) {
	if batchNo != "" {
		var n int64
		err := tx.Model(&model.Batch{}).
			Where("product_id = ? AND batch_number = ?", productID, batchNo).
			Where("EXISTS (SELECT 1 FROM stock_movements m WHERE m.batch_id = batches.id AND m.warehouse_id = ?)", warehouseID).
			Count(&n).Error
		return n > 0, err
	}
	var lots []model.Batch
	err := tx.Where("product_id = ? AND batch_number = '' AND cost_price = ? AND expiry_source = ?", productID, cost, source).
		Where("EXISTS (SELECT 1 FROM stock_movements m WHERE m.batch_id = batches.id AND m.warehouse_id = ?"+
			" AND m.type = 'PURCHASE' AND m.reason = ? AND m.qty = ?)", warehouseID, importReason, baseQty).
		Find(&lots).Error
	if err != nil {
		return false, err
	}
	// Compared as calendar dates in Go: the DATE column's stored form
	// differs per engine.
	for i := range lots {
		if lots[i].ExpiryDate.Format(common.DateLayout) == expiry.Format(common.DateLayout) {
			return true, nil
		}
	}
	return false, nil
}

func validateStockRow(row *inventoryifacev1.ImportStockRow) error {
	if strings.TrimSpace(row.Sku) == "" {
		return errs.Required("batch.import_sku_required", "sku")
	}
	if row.Quantity <= 0 {
		return errs.Min("batch.import_qty_invalid", "quantity", 1)
	}
	if row.CostPrice < 0 {
		return errs.Min("batch.cost_negative", "cost_price", 0)
	}
	return nil
}

// setStockRowError puts a row's refusal on its result the way a single-lot
// RPC would send it (docs/errors.md): message = the stable token, plus the
// typed error. Anything that is not one of ours (a database error) is hidden
// like the error gate hides it: logged with a reference, and the row carries
// only internal.error + InternalErr{reference}.
func setStockRowError(ctx context.Context, res *inventoryifacev1.ImportStockResult, err error) {
	if errs.HasDetail(err) {
		res.Message = errs.Token(err)
		if c, ok := errs.Detail[*errorifacev1.CommonErr](err); ok {
			res.CommonError = c
		}
		if b, ok := errs.Detail[*inventoryifacev1.BatchServiceErr](err); ok {
			res.BatchError = b
		}
		return
	}
	hidden := errs.Sanitize(ctx, inventoryifacev1connect.BatchServiceImportStockProcedure, err)
	res.Message = errs.Token(hidden)
	res.CommonError = errs.CommonOf(hidden)
}
