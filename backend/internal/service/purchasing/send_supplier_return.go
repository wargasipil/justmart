package purchasing

import (
	"context"
	"fmt"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/history"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// SendSupplierReturn marks a Disiapkan return Dikirim (card RT1): the held
// goods leave with the supplier, one PURCHASE_RETURN movement per line tagged
// with the line (purchase_return_item_id), dated when they were sent. The
// stock value leaves Persediaan and becomes what the supplier owes the shop
// until the line is settled. Refused inside closed books (Tutup buku).
func (p *PurchaseReturns) SendSupplierReturn(
	ctx context.Context,
	req *connect.Request[purchasingifacev1.SendSupplierReturnRequest],
) (*connect.Response[purchasingifacev1.SendSupplierReturnResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	now := time.Now()
	sentAt, err := moneyMoment(req.Msg.SentOn, "sent_on", now)
	if err != nil {
		return nil, err
	}
	err = p.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		ret, err := lockReturn(tx, req.Msg.Id)
		if err != nil {
			return err
		}
		if ret.Status != returnPrepared {
			return errReturnNotSendable(ret)
		}
		if err := common.RefuseClosedPeriod(tx, sentAt); err != nil {
			return err
		}
		lotIDs := make([]string, 0, len(ret.Items))
		for _, it := range ret.Items {
			lotIDs = append(lotIDs, it.BatchID)
		}
		if err := common.LockBatchesByID(tx, common.DedupeIDs(lotIDs)); err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		for _, it := range ret.Items {
			// The hold kept the qty free of every other taker; the ledger
			// must still have it (a hand edit or an older build could not).
			onHand, err := common.BatchQtyInWarehouse(ctx, tx, it.BatchID, ret.WarehouseID)
			if err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
			if int64(it.Qty) > onHand {
				return errs.LotInsufficientStock("purchasing.return_exceeds_on_hand",
					common.LotShort(tx, it.BatchID, ret.WarehouseID, onHand, int64(it.Qty)))
			}
			itemID := it.ID
			if err := tx.Create(&model.StockMovement{
				BatchID:              it.BatchID,
				Qty:                  -it.Qty,
				Type:                 movementTypePurchaseReturn,
				Reason:               fmt.Sprintf("Retur %s", common.Deref(ret.ReturnNo)),
				UserID:               caller.UserID,
				WarehouseID:          ret.WarehouseID,
				PurchaseReturnItemID: &itemID,
				CreatedAt:            sentAt,
			}).Error; err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
		}
		if err := tx.Model(ret).Updates(map[string]any{
			"status": returnSent, "sent_at": sentAt, "sent_by": caller.UserID, "updated_at": now,
		}).Error; err != nil {
			return err
		}
		return recordRTN(ctx, tx, ret.ID, history.RTNSent, history.D{"return_no": common.Deref(ret.ReturnNo), "value": ret.RefundAmount})
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	out, err := p.fullProto(ctx, req.Msg.Id)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&purchasingifacev1.SendSupplierReturnResponse{PurchaseReturn: out}), nil
}
