package statement

import (
	"context"

	"connectrpc.com/connect"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/service/common"
)

// GetStatementSettings reads the PPh Final settings and the statement texts.
func (s *Service) GetStatementSettings(
	ctx context.Context,
	_ *connect.Request[financeifacev1.GetStatementSettingsRequest],
) (*connect.Response[financeifacev1.GetStatementSettingsResponse], error) {
	st, err := LoadSettings(ctx, s.db)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&financeifacev1.GetStatementSettingsResponse{Settings: st}), nil
}

// SetStatementSettings replaces them (Owner). Switching the tax on with no
// start month starts it this month.
func (s *Service) SetStatementSettings(
	ctx context.Context,
	req *connect.Request[financeifacev1.SetStatementSettingsRequest],
) (*connect.Response[financeifacev1.SetStatementSettingsResponse], error) {
	st, err := s.cleanSettings(req.Msg.Settings)
	if err != nil {
		return nil, err
	}
	if err := saveSettings(ctx, s.db, st); err != nil {
		return nil, common.AsConnectErr(err)
	}
	out, err := LoadSettings(ctx, s.db)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&financeifacev1.SetStatementSettingsResponse{Settings: out}), nil
}
