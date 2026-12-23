package finance

import (
	"context"
	"strings"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// CreateFixedAsset adds an asset to the register. With an account it was paid
// from that account: a FIXED_ASSET entry of -cost dated at the purchase date
// (an active account; the balance may go below zero like any posting).
// Without one the owner paid for it, which the statements count as capital.
// A purchase date in the future or inside the closed period is refused.
func (s *FinanceService) CreateFixedAsset(
	ctx context.Context,
	req *connect.Request[financeifacev1.CreateFixedAssetRequest],
) (*connect.Response[financeifacev1.CreateFixedAssetResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	m := req.Msg
	name := strings.TrimSpace(m.Name)
	if err := assetTerms(name, m.Cost, m.UsefulLifeMonths, m.ResidualValue); err != nil {
		return nil, err
	}
	bought, date, err := s.assetDate(m.PurchaseDate)
	if err != nil {
		return nil, err
	}
	var out *financeifacev1.FixedAsset
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := common.RefuseClosedPeriod(tx, bought); err != nil {
			return err
		}
		a := model.FixedAsset{
			Name:             name,
			Category:         strings.TrimSpace(m.Category),
			PurchaseDate:     date,
			Cost:             m.Cost,
			UsefulLifeMonths: m.UsefulLifeMonths,
			ResidualValue:    m.ResidualValue,
			Note:             strings.TrimSpace(m.Note),
			CreatedBy:        caller.UserID,
		}
		var acc *model.FinancialAccount
		if strings.TrimSpace(m.AccountId) != "" {
			if acc, err = lockAccount(tx, m.AccountId); err != nil {
				return err
			}
			if acc.Status != statusActive {
				return errArchived(acc)
			}
			a.AccountID = &acc.ID
		}
		if err := tx.Create(&a).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if acc != nil {
			e, err := post(tx, acc, entryArgs{Kind: kindFixedAsset, Amount: -a.Cost, OccurredAt: bought,
				Note: a.Name, ActorID: caller.UserID, FixedAssetID: a.ID})
			if err != nil {
				return err
			}
			a.EntryID = &e.ID
			if err := tx.Model(&a).Update("entry_id", e.ID).Error; err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
		}
		out = fixedAssetToProto(&a, s.now())
		return nil
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&financeifacev1.CreateFixedAssetResponse{Asset: out}), nil
}
