package unit_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	unitifacev1 "github.com/justmart/backend/gen/unit_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/service/servicetest"
	unitsvc "github.com/justmart/backend/internal/service/unit"
)

// A taken unit name names the unit that has it (base units: any; packs: the
// base's active packs); it used to answer AlreadyExists for ANY database error.
// acceptance: ERR-29
func TestTypedErrors_UnitNameTakenNamesTheOther(t *testing.T) {
	t.Parallel()
	svc := unitsvc.NewUnitService(servicetest.NewDB(t, servicetest.NewConfig(t)))
	ctx := context.Background()
	base := newBaseUnit(t, svc, "tablet")

	_, err := svc.CreateUnitBase(ctx, connect.NewRequest(&unitifacev1.CreateUnitBaseRequest{Name: "tablet"}))
	require.Equal(t, connect.CodeAlreadyExists, connect.CodeOf(err))
	require.Equal(t, "unit.name_taken", errs.Token(err))
	taken := errs.CommonOf(err).GetTaken()
	require.Equal(t, "unit", taken.GetEntity())
	require.Equal(t, "name", taken.GetField())
	require.Equal(t, base, taken.GetOtherId())
	require.Equal(t, "tablet", taken.GetOtherName())

	strip, err := svc.CreateUnitDerivative(ctx, connect.NewRequest(&unitifacev1.CreateUnitDerivativeRequest{BaseUnitId: base, Name: "strip", Factor: 10}))
	require.NoError(t, err)
	_, err = svc.CreateUnitDerivative(ctx, connect.NewRequest(&unitifacev1.CreateUnitDerivativeRequest{BaseUnitId: base, Name: "strip", Factor: 12}))
	require.Equal(t, "unit.name_taken", errs.Token(err))
	require.Equal(t, strip.Msg.Derivative.Id, errs.CommonOf(err).GetTaken().GetOtherId())

	_, err = svc.CreateUnitDerivative(ctx, connect.NewRequest(&unitifacev1.CreateUnitDerivativeRequest{BaseUnitId: base, Name: "box", Factor: 1}))
	require.Equal(t, "unit.factor_invalid", errs.Token(err))
	require.Equal(t, "factor", errs.CommonOf(err).GetInvalidField().GetField())
	require.Equal(t, int64(2), errs.CommonOf(err).GetInvalidField().GetMin())

	missing := "00000000-0000-0000-0000-00000000dead"
	_, err = svc.UpdateUnitBase(ctx, connect.NewRequest(&unitifacev1.UpdateUnitBaseRequest{Id: missing, Name: "x"}))
	require.Equal(t, connect.CodeNotFound, connect.CodeOf(err))
	require.Equal(t, "unit.not_found", errs.Token(err))
}
