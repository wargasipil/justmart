package finance

import (
	"context"
	"fmt"
	"strings"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// ListFixedAssets pages the register (purchase date newest first), with the
// filtered set's total cost and book value.
func (s *FinanceService) ListFixedAssets(
	ctx context.Context,
	req *connect.Request[financeifacev1.ListFixedAssetsRequest],
) (*connect.Response[financeifacev1.ListFixedAssetsResponse], error) {
	limit, offset := common.NormPage(req.Msg.Limit, req.Msg.Offset)
	at := s.asOf(req.Msg.AsOfUnix)
	db := s.db.WithContext(ctx)
	op := common.LikeOp(db)
	query := strings.TrimSpace(req.Msg.Query)
	filter := func(q *gorm.DB) *gorm.DB {
		q = q.Model(&model.FixedAsset{})
		if !req.Msg.IncludeDisposed {
			q = q.Where("disposed_date = ''")
		}
		if query != "" {
			like := "%" + query + "%"
			q = q.Where(fmt.Sprintf("(name %[1]s ? OR category %[1]s ?)", op), like, like)
		}
		return q
	}
	// The whole filtered set is small (a shop's register), so the totals are
	// summed over it in Go with the same depreciation math as the rows.
	var all []model.FixedAsset
	if err := filter(db).Find(&all).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	resp := &financeifacev1.ListFixedAssetsResponse{Total: int32(len(all))}
	for i := range all {
		p := fixedAssetToProto(&all[i], at)
		resp.TotalCost += all[i].Cost
		resp.TotalBookValue += p.BookValue
	}
	var page []model.FixedAsset
	if err := filter(db).Order("purchase_date DESC, id DESC").Limit(limit).Offset(offset).
		Find(&page).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	for i := range page {
		resp.Assets = append(resp.Assets, fixedAssetToProto(&page[i], at))
	}
	return connect.NewResponse(resp), nil
}
