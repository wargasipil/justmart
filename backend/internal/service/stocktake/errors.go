package stocktake

import (
	"connectrpc.com/connect"
	"gorm.io/gorm"

	stocktakeifacev1 "github.com/justmart/backend/gen/stocktake_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// The stocktake service's typed errors (docs/errors.md, card E3).

func stocktakeErr(code connect.Code, token string, e *stocktakeifacev1.StocktakeServiceErr) *connect.Error {
	return errs.New(code, token, e)
}

func errSessionRequired() *connect.Error {
	return errs.Required("stocktake.session_required", "session_id")
}

func errStocktakeNotFound(id string) *connect.Error {
	return errs.NotFound("stocktake.not_found", "stocktake", id, "")
}

func errLineNotFound(id string) *connect.Error {
	return errs.NotFound("stocktake.line_not_found", "stocktake_line", id, "")
}

func errNotDraft(s *model.StocktakeSession) *connect.Error {
	return stocktakeErr(connect.CodeFailedPrecondition, "stocktake.not_draft", &stocktakeifacev1.StocktakeServiceErr{
		Error: &stocktakeifacev1.StocktakeServiceErr_NotDraft{NotDraft: &stocktakeifacev1.StocktakeNotDraftErr{
			StocktakeId: s.ID, StocktakeName: s.Name, Status: s.Status,
		}},
	})
}

func errDraftOpen(db *gorm.DB, s *model.StocktakeSession, warehouseID string) *connect.Error {
	return stocktakeErr(connect.CodeFailedPrecondition, "stocktake.draft_open", &stocktakeifacev1.StocktakeServiceErr{
		Error: &stocktakeifacev1.StocktakeServiceErr_DraftOpen{DraftOpen: &stocktakeifacev1.DraftOpenErr{
			StocktakeId: s.ID, StocktakeName: s.Name, WarehouseName: common.WarehouseNameOf(db, warehouseID),
		}},
	})
}

// lotNames reads a line's product name and batch number for an error.
func lotNames(db *gorm.DB, batchID string) (productID, productName, batchNumber string) {
	var b model.Batch
	_ = db.Select("id", "product_id", "batch_number").Where("id = ?", batchID).Limit(1).Find(&b).Error
	return b.ProductID, common.ProductNameOf(db, b.ProductID), b.BatchNumber
}

func errWriteOffKindMissing(db *gorm.DB, l *model.StocktakeLine) *connect.Error {
	_, name, no := lotNames(db, l.BatchID)
	return stocktakeErr(connect.CodeFailedPrecondition, "stocktake.line_write_off_kind_missing", &stocktakeifacev1.StocktakeServiceErr{
		Error: &stocktakeifacev1.StocktakeServiceErr_WriteOffKindMissing{WriteOffKindMissing: &stocktakeifacev1.WriteOffKindMissingErr{
			LineId: l.ID, ProductName: name, BatchNumber: no,
		}},
	})
}

func errWriteOffPositive(db *gorm.DB, l *model.StocktakeLine, variance int32) *connect.Error {
	pid, name, no := lotNames(db, l.BatchID)
	return stocktakeErr(connect.CodeFailedPrecondition, "stocktake.line_write_off_positive", &stocktakeifacev1.StocktakeServiceErr{
		Error: &stocktakeifacev1.StocktakeServiceErr_WriteOffPositive{WriteOffPositive: &stocktakeifacev1.WriteOffPositiveErr{
			LineId: l.ID, ProductName: name, BatchNumber: no, UnitName: common.BaseUnitNameOf(db, pid), Variance: int64(variance),
		}},
	})
}
