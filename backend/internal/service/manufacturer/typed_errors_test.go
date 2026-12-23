package manufacturer_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/errs"
)

// A taken pabrik code or name names the pabrik that has it.
// acceptance: ERR-29
func TestTypedErrors_ManufacturerTakenNamesTheOther(t *testing.T) {
	t.Parallel()
	svc, _ := newEnv(t)
	first := seedManufacturer(t, svc, "KF", "Kimia Farma")

	_, err := svc.CreateManufacturer(context.Background(), connect.NewRequest(&inventoryifacev1.CreateManufacturerRequest{Code: "kf", Name: "Lain"}))
	requireToken(t, err, connect.CodeAlreadyExists, "manufacturer.code_taken")
	taken := errs.CommonOf(err).GetTaken()
	require.Equal(t, "code", taken.GetField())
	require.Equal(t, "KF", taken.GetValue())
	require.Equal(t, first.Id, taken.GetOtherId())
	require.Equal(t, "Kimia Farma", taken.GetOtherName())

	_, err = svc.CreateManufacturer(context.Background(), connect.NewRequest(&inventoryifacev1.CreateManufacturerRequest{Code: "KF2", Name: "Kimia Farma"}))
	requireToken(t, err, connect.CodeAlreadyExists, "manufacturer.name_taken")
	require.Equal(t, "name", errs.CommonOf(err).GetTaken().GetField())
	require.Equal(t, first.Id, errs.CommonOf(err).GetTaken().GetOtherId())

	_, err = svc.CreateManufacturer(context.Background(), connect.NewRequest(&inventoryifacev1.CreateManufacturerRequest{Name: "Tanpa kode"}))
	requireToken(t, err, connect.CodeInvalidArgument, "manufacturer.required")
	require.Equal(t, "code", errs.CommonOf(err).GetInvalidField().GetField())
}
