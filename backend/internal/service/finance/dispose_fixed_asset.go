package finance

import (
	"context"
	"strings"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/service/common"
)

// DisposeFixedAsset takes an asset off the register (sold, scrapped, lost).
// Depreciation stops at the disposal date; the statements book the money
// received minus the book value as a gain or loss. Money received needs an
// active account: a FIXED_ASSET entry (+amount) dated at the disposal date.
// Disposed of once; the date may not be before the purchase, in the future or
// inside the closed period.
func (s *FinanceService) DisposeFixedAsset(
	ctx context.Context,
	req *connect.Request[financeifacev1.DisposeFixedAssetRequest],
) (*connect.Response[financeifacev1.DisposeFixedAssetResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	m := req.Msg
	if m.DisposalAmount < 0 {
		return nil, common.TokenError(connect.CodeInvalidArgument, "finance.amount_invalid")
	}
	if m.DisposalAmount > 0 && strings.TrimSpace(m.AccountId) == "" {
		return nil, common.TokenError(connect.CodeInvalidArgument, "finance.account_required")
	}
	when, date, err := s.assetDate(m.DisposedDate)
	if err != nil {
		return nil, err
	}
	var out *financeifacev1.FixedAsset
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		a, err := loadAsset(tx, m.Id)
		if err != nil {
			return err
		}
		if a.DisposedDate != "" {
			return common.TokenError(connect.CodeFailedPrecondition, "finance.asset_disposed")
		}
		if date < a.PurchaseDate {
			return common.TokenError(connect.CodeInvalidArgument, "finance.asset_date_invalid")
		}
		if err := common.RefuseClosedPeriod(tx, when); err != nil {
			return err
		}
		updates := map[string]any{
			"disposed_date": date, "disposal_amount": m.DisposalAmount, "updated_at": s.now(),
		}
		if note := strings.TrimSpace(m.Note); note != "" {
			if a.Note != "" {
				note = a.Note + "\n" + note
			}
			updates["note"] = note
			a.Note = note
		}
		if m.DisposalAmount > 0 {
			acc, err := lockAccount(tx, m.AccountId)
			if err != nil {
				return err
			}
			if acc.Status != statusActive {
				return errArchived()
			}
			e, err := post(tx, acc, entryArgs{Kind: kindFixedAsset, Amount: m.DisposalAmount, OccurredAt: when,
				Note: a.Name, ActorID: caller.UserID, FixedAssetID: a.ID})
			if err != nil {
				return err
			}
			updates["disposal_account_id"] = acc.ID
			updates["disposal_entry_id"] = e.ID
			a.DisposalAccountID = &acc.ID
			a.DisposalEntryID = &e.ID
		}
		if err := tx.Model(a).Updates(updates).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		a.DisposedDate, a.DisposalAmount = date, m.DisposalAmount
		out = fixedAssetToProto(a, s.now())
		return nil
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&financeifacev1.DisposeFixedAssetResponse{Asset: out}), nil
}
