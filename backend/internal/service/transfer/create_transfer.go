package transfer

import (
	"context"
	"errors"
	"fmt"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	warehouseifacev1 "github.com/justmart/backend/gen/warehouse_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

func (s *TransferService) CreateTransfer(
	ctx context.Context,
	req *connect.Request[warehouseifacev1.CreateTransferRequest],
) (*connect.Response[warehouseifacev1.CreateTransferResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	from := req.Msg.FromWarehouseId
	to := req.Msg.ToWarehouseId
	if from == "" || to == "" {
		return nil, errWarehouseRequired(from)
	}
	if from == to {
		return nil, errSameWarehouse(s.db.WithContext(ctx), from)
	}
	if len(req.Msg.Lines) == 0 {
		return nil, errLinesRequired()
	}
	lines := make([]batchLine, 0, len(req.Msg.Lines))
	for _, l := range req.Msg.Lines {
		lines = append(lines, batchLine{BatchID: l.BatchId, Qty: l.Qty})
	}

	var transferID string
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		id, _, e := writeTransfer(ctx, tx, caller.UserID, from, to, req.Msg.Note, lines)
		transferID = id
		return e
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	out, err := s.loadTransfer(ctx, transferID)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&warehouseifacev1.CreateTransferResponse{Transfer: out}), nil
}

// batchLine is one (lot, qty) line of a transfer, in base units.
type batchLine struct {
	BatchID string
	Qty     int32
}

// writeTransfer makes a transfer inside tx: both warehouses active, a TRF
// number, the header, and per line a TRANSFER_OUT (source) + TRANSFER_IN
// (target) pair after checking the lot holds that much in the source. Shared
// by CreateTransfer and ApproveTransferRequest, so an approved request is
// exactly the transfer the form would have made. Returns the id and number.
func writeTransfer(
	ctx context.Context,
	tx *gorm.DB,
	userID, from, to, note string,
	lines []batchLine,
) (string, string, error) {
	// Both warehouses must exist + be active.
	for _, id := range []string{from, to} {
		var wh model.Warehouse
		if e := tx.Where("id = ? AND active", id).First(&wh).Error; e != nil {
			if errors.Is(e, gorm.ErrRecordNotFound) {
				return "", "", errWarehouseUnusable(tx, "transfer.warehouse_inactive", id)
			}
			return "", "", connect.NewError(connect.CodeInternal, e)
		}
	}

	no, e := assignTransferNo(tx, time.Now())
	if e != nil {
		return "", "", connect.NewError(connect.CodeInternal, e)
	}
	header := model.StockTransfer{
		TransferNo:      &no,
		FromWarehouseID: from,
		ToWarehouseID:   to,
		Note:            note,
		CreatedBy:       userID,
	}
	if e := tx.Create(&header).Error; e != nil {
		return "", "", connect.NewError(connect.CodeInternal, e)
	}
	transferID := header.ID

	// Lock the line batches FOR UPDATE (deterministic id order) so concurrent
	// drains of the same source lot serialize and can't both pass the
	// availability check and oversell the source warehouse.
	batchIDs := make([]string, 0, len(lines))
	for _, line := range lines {
		batchIDs = append(batchIDs, line.BatchID)
	}
	if e := common.LockBatchesByID(tx, batchIDs); e != nil {
		return "", "", connect.NewError(connect.CodeInternal, e)
	}

	for _, line := range lines {
		if line.Qty <= 0 {
			return "", "", errQtyInvalid()
		}
		// An expired lot never moves (v2.1.1): the browser's FEFO pick
		// already skips it, and a request built by hand must not get round
		// that. It is destroyed or returned where it is.
		var lot model.Batch
		if e := tx.Select("id", "batch_number", "product_id", "expiry_date").
			Where("id = ?", line.BatchID).Limit(1).Find(&lot).Error; e != nil {
			return "", "", connect.NewError(connect.CodeInternal, e)
		}
		if lot.ID != "" && common.ExpiryPassed(lot.ExpiryDate, time.Now()) {
			return "", "", errLotExpired(tx, &lot)
		}
		// Free qty: goods set aside on a Disiapkan supplier return do not move.
		avail, e := common.FreeQtyInWarehouse(tx.WithContext(ctx), line.BatchID, from)
		if e != nil {
			return "", "", connect.NewError(connect.CodeInternal, e)
		}
		if int64(line.Qty) > avail {
			return "", "", errs.LotInsufficientStock("transfer.insufficient_stock",
				common.LotShort(tx, line.BatchID, from, avail, int64(line.Qty)))
		}
		out := model.StockMovement{
			BatchID:     line.BatchID,
			Qty:         -line.Qty,
			Type:        movementTransferOut,
			Reason:      fmt.Sprintf("Transfer %s", no),
			UserID:      userID,
			WarehouseID: from,
			TransferID:  &transferID,
		}
		in := model.StockMovement{
			BatchID:     line.BatchID,
			Qty:         line.Qty,
			Type:        movementTransferIn,
			Reason:      fmt.Sprintf("Transfer %s", no),
			UserID:      userID,
			WarehouseID: to,
			TransferID:  &transferID,
		}
		if e := tx.Create(&out).Error; e != nil {
			return "", "", connect.NewError(connect.CodeInternal, e)
		}
		if e := tx.Create(&in).Error; e != nil {
			return "", "", connect.NewError(connect.CodeInternal, e)
		}
	}
	return transferID, no, nil
}
