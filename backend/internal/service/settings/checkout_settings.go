package settings

import (
	"context"
	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	"github.com/justmart/backend/internal/errs"

	"connectrpc.com/connect"

	settingsifacev1 "github.com/justmart/backend/gen/settings_iface/v1"
	"github.com/justmart/backend/internal/service/common"
)

// GetCheckoutSettings reads the restaurant's "Servis & pembayaran" (card R3):
// the service charge rate and the counter flow (Bayar dulu / Bayar nanti).
// Every till role reads it (the Kasir shows the Servis line and picks its
// pay button from it). Restaurant only (the business gate).
func (s *SettingsService) GetCheckoutSettings(
	ctx context.Context,
	_ *connect.Request[settingsifacev1.GetCheckoutSettingsRequest],
) (*connect.Response[settingsifacev1.GetCheckoutSettingsResponse], error) {
	cs, err := s.checkoutSettings(ctx)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&settingsifacev1.GetCheckoutSettingsResponse{Settings: cs}), nil
}

// SetCheckoutSettings stores them. OWNER only. The rate is basis points of
// the bill after discounts, 0 (none) to 10000; an UNSPECIFIED counter flow
// is Bayar dulu. A new rate applies to every open DRAFT the next time it is
// recomputed and to every sale completed from now on; a completed sale keeps
// the rate it was paid at.
func (s *SettingsService) SetCheckoutSettings(
	ctx context.Context,
	req *connect.Request[settingsifacev1.SetCheckoutSettingsRequest],
) (*connect.Response[settingsifacev1.SetCheckoutSettingsResponse], error) {
	in := req.Msg.GetSettings()
	if in == nil {
		in = &settingsifacev1.CheckoutSettings{}
	}
	if in.ServiceChargeBp < 0 || in.ServiceChargeBp > common.MaxServiceChargeBP {
		return nil, errs.Invalid("settings.service_charge_invalid", &errorifacev1.InvalidFieldErr{Field: "service_charge", Rule: "range", Min: 0, Max: int64(common.MaxServiceChargeBP / 100)})
	}
	flow := common.CounterFlowPayFirst
	switch in.CounterFlow {
	case settingsifacev1.CounterFlow_COUNTER_FLOW_UNSPECIFIED, settingsifacev1.CounterFlow_COUNTER_FLOW_PAY_FIRST:
	case settingsifacev1.CounterFlow_COUNTER_FLOW_PAY_LATER:
		flow = common.CounterFlowPayLater
	default:
		return nil, errs.Invalid("settings.counter_flow_invalid", &errorifacev1.InvalidFieldErr{Field: "counter_flow", Rule: "allowed", Value: in.CounterFlow.String()})
	}
	if err := common.SetCheckoutSettings(ctx, s.db, in.ServiceChargeBp, flow); err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	cs, err := s.checkoutSettings(ctx)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&settingsifacev1.SetCheckoutSettingsResponse{Settings: cs}), nil
}

func (s *SettingsService) checkoutSettings(ctx context.Context) (*settingsifacev1.CheckoutSettings, error) {
	bp, err := common.GetServiceChargeBP(ctx, s.db)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	flow, err := common.GetCounterFlow(ctx, s.db)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	cf := settingsifacev1.CounterFlow_COUNTER_FLOW_PAY_FIRST
	if flow == common.CounterFlowPayLater {
		cf = settingsifacev1.CounterFlow_COUNTER_FLOW_PAY_LATER
	}
	return &settingsifacev1.CheckoutSettings{ServiceChargeBp: bp, CounterFlow: cf}, nil
}
