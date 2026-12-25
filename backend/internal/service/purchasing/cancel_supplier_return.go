package purchasing

import (
	"context"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/history"
	"github.com/justmart/backend/internal/service/common"
)

// CancelSupplierReturn (Batal) ends a Disiapkan return: the hold is released,
// the goods are sellable again. Nothing moved, so nothing is undone.
func (p *PurchaseReturns) CancelSupplierReturn(
	ctx context.Context,
	req *connect.Request[purchasingifacev1.CancelSupplierReturnRequest],
) (*connect.Response[purchasingifacev1.CancelSupplierReturnResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	// Batal needs a reason (docs/purchasing.md): it is the return's Riwayat.
	if strings.TrimSpace(req.Msg.Reason) == "" {
		return nil, errs.Required("purchasing.reason_required", "reason")
	}
	now := time.Now()
	err = p.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		ret, err := lockReturn(tx, req.Msg.Id)
		if err != nil {
			return err
		}
		if ret.Status != returnPrepared {
			return errReturnNotCancellable(ret)
		}
		if err := tx.Model(ret).Updates(map[string]any{
			"status": returnCancelled, "cancelled_at": now, "cancelled_by": caller.UserID,
			"cancel_reason": strings.TrimSpace(req.Msg.Reason), "updated_at": now,
		}).Error; err != nil {
			return err
		}
		return recordRTN(ctx, tx, ret.ID, history.RTNCancelled, history.D{"return_no": common.Deref(ret.ReturnNo), "reason": strings.TrimSpace(req.Msg.Reason)})
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	out, err := p.fullProto(ctx, req.Msg.Id)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&purchasingifacev1.CancelSupplierReturnResponse{PurchaseReturn: out}), nil
}
