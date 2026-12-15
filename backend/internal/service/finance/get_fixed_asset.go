package finance

import (
	"context"

	"connectrpc.com/connect"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
)

// GetFixedAsset reads one register row with its depreciation as of as_of.
func (s *FinanceService) GetFixedAsset(
	ctx context.Context,
	req *connect.Request[financeifacev1.GetFixedAssetRequest],
) (*connect.Response[financeifacev1.GetFixedAssetResponse], error) {
	a, err := loadAsset(s.db.WithContext(ctx), req.Msg.Id)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&financeifacev1.GetFixedAssetResponse{Asset: fixedAssetToProto(a, s.asOf(req.Msg.AsOfUnix))}), nil
}
