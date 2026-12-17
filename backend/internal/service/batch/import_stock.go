package batch

import (
	"context"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// maxImportStockRows bounds a single import request (one-shop migration fits well
// under this; the client can chunk if it ever needs more).
const maxImportStockRows = 5000

// errBatchExists marks a row whose (product, batch_number) already exists —
// reported as SKIPPED (so re-importing a file with batch numbers is safe).
var errBatchExists = errors.New("a batch with this number already exists for the product")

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
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("no rows to import"))
	}
	if len(rows) > maxImportStockRows {
		return nil, connect.NewError(connect.CodeInvalidArgument,
			fmt.Errorf("too many rows: %d (max %d)", len(rows), maxImportStockRows))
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
			res.Message = stockErrMessage(vErr)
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
				res.Message = "expiry_date must be YYYY-MM-DD"
				errored++
				results = append(results, res)
				continue
			}
		}

		if bn := strings.TrimSpace(row.BatchNumber); bn != "" {
			key := strings.ToLower(res.Sku) + "|" + bn
			if seenBatch[key] {
				res.Status = inventoryifacev1.ImportStockStatus_IMPORT_STOCK_STATUS_SKIPPED_EXISTS
				skipped++
				results = append(results, res)
				continue
			}
			seenBatch[key] = true
		}

		var batchID string
		txErr := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			var product model.Product
			pErr := tx.Where("sku = ?", res.Sku).First(&product).Error
			if errors.Is(pErr, gorm.ErrRecordNotFound) {
				return errProductNotFound
			}
			if pErr != nil {
				return pErr
			}

			// Resolve the entry unit → base-unit quantity.
			baseQty := row.Quantity
			if u := strings.TrimSpace(row.Unit); u != "" {
				var pu model.ProductUnit
				uErr := tx.Where("product_id = ? AND name = ? AND active", product.ID, u).First(&pu).Error
				if errors.Is(uErr, gorm.ErrRecordNotFound) {
					return fmt.Errorf("unit %q not found for this product", u)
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
				return fmt.Errorf("resulting quantity %d out of range", baseQty)
			}

			batchNo := strings.TrimSpace(row.BatchNumber)
			if batchNo != "" {
				var existing model.Batch
				bErr := tx.Where("product_id = ? AND batch_number = ?", product.ID, batchNo).First(&existing).Error
				if bErr == nil {
					return errBatchExists
				}
				if !errors.Is(bErr, gorm.ErrRecordNotFound) {
					return bErr
				}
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
					return fmt.Errorf("manufacturer code %q not found", code)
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
				Reason:      "Opening stock (import)",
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
			res.Message = stockErrMessage(txErr)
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

var errProductNotFound = errors.New("product not found for this SKU")

func validateStockRow(row *inventoryifacev1.ImportStockRow) error {
	if strings.TrimSpace(row.Sku) == "" {
		return errors.New("sku required")
	}
	if row.Quantity <= 0 {
		return errors.New("quantity must be > 0")
	}
	if row.CostPrice < 0 {
		return errors.New("cost must be >= 0")
	}
	return nil
}

func stockErrMessage(err error) string {
	var ce *connect.Error
	if errors.As(err, &ce) {
		return ce.Message()
	}
	return err.Error()
}
