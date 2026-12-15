package finance

import (
	"context"
	"strings"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/service/statement"
)

// UpdateFixedAsset edits the name, category, note and the depreciation terms
// (useful life, residual). Cost, purchase date and the paying account are
// money already booked and never change here. Changing the terms reshapes the
// schedule, so it is refused once the books are closed over any month the
// asset has depreciated in (the closed statements would move).
func (s *FinanceService) UpdateFixedAsset(
	ctx context.Context,
	req *connect.Request[financeifacev1.UpdateFixedAssetRequest],
) (*connect.Response[financeifacev1.UpdateFixedAssetResponse], error) {
	m := req.Msg
	name := strings.TrimSpace(m.Name)
	var out *financeifacev1.FixedAsset
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		a, err := loadAsset(tx, m.Id)
		if err != nil {
			return err
		}
		if err := assetTerms(name, a.Cost, m.UsefulLifeMonths, m.ResidualValue); err != nil {
			return err
		}
		if a.DisposedDate != "" && (m.UsefulLifeMonths != a.UsefulLifeMonths || m.ResidualValue != a.ResidualValue) {
			return common.TokenError(connect.CodeFailedPrecondition, "finance.asset_disposed")
		}
		if m.UsefulLifeMonths != a.UsefulLifeMonths || m.ResidualValue != a.ResidualValue {
			// The first month's charge falls at the end of the purchase month;
			// a closed period reaching it would change.
			first := statement.ScheduleOf(a).ChargeAt(0)
			if err := common.RefuseClosedPeriod(tx, first); err != nil {
				return err
			}
		}
		a.Name = name
		a.Category = strings.TrimSpace(m.Category)
		a.Note = strings.TrimSpace(m.Note)
		a.UsefulLifeMonths = m.UsefulLifeMonths
		a.ResidualValue = m.ResidualValue
		a.UpdatedAt = s.now()
		if err := tx.Model(a).Updates(map[string]any{
			"name": a.Name, "category": a.Category, "note": a.Note,
			"useful_life_months": a.UsefulLifeMonths, "residual_value": a.ResidualValue, "updated_at": a.UpdatedAt,
		}).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		out = fixedAssetToProto(a, s.now())
		return nil
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&financeifacev1.UpdateFixedAssetResponse{Asset: out}), nil
}
