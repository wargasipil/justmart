package supplier_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/service/servicetest"
	suppliersvc "github.com/justmart/backend/internal/service/supplier"
)

// Typed errors (docs/errors.md, card E4): a taken supplier code or name names
// the supplier that has it; an empty one is a field rule; an unknown supplier
// is the shared not-found.
// acceptance: ERR-37
func TestTypedErrors_SupplierRefusalsCarryData(t *testing.T) {
	t.Parallel()
	svc := suppliersvc.NewSupplierService(servicetest.NewDB(t, servicetest.NewConfig(t)))
	ctx := context.Background()
	first, err := svc.CreateSupplier(ctx, connect.NewRequest(&inventoryifacev1.CreateSupplierRequest{Code: "PBF1", Name: "PBF Sehat"}))
	require.NoError(t, err)
	other := first.Msg.Supplier

	_, err = svc.CreateSupplier(ctx, connect.NewRequest(&inventoryifacev1.CreateSupplierRequest{Code: "pbf1", Name: "Lain"}))
	require.Equal(t, connect.CodeAlreadyExists, connect.CodeOf(err))
	require.Equal(t, "supplier.code_taken", errs.Token(err))
	tk := errs.CommonOf(err).GetTaken()
	require.Equal(t, "code", tk.GetField())
	require.Equal(t, "PBF1", tk.GetValue())
	require.Equal(t, other.Id, tk.GetOtherId())
	require.Equal(t, "PBF Sehat", tk.GetOtherName())

	second, err := svc.CreateSupplier(ctx, connect.NewRequest(&inventoryifacev1.CreateSupplierRequest{Code: "PBF2", Name: "PBF Maju"}))
	require.NoError(t, err)
	_, err = svc.UpdateSupplier(ctx, connect.NewRequest(&inventoryifacev1.UpdateSupplierRequest{Id: second.Msg.Supplier.Id, Code: "PBF2", Name: "PBF Sehat"}))
	require.Equal(t, "supplier.name_taken", errs.Token(err))
	tk = errs.CommonOf(err).GetTaken()
	require.Equal(t, "name", tk.GetField())
	require.Equal(t, other.Id, tk.GetOtherId())

	_, err = svc.CreateSupplier(ctx, connect.NewRequest(&inventoryifacev1.CreateSupplierRequest{Code: "X"}))
	require.Equal(t, "supplier.required", errs.Token(err))
	require.Equal(t, "name", errs.CommonOf(err).GetInvalidField().GetField())
	require.Equal(t, "required", errs.CommonOf(err).GetInvalidField().GetRule())

	missing := "00000000-0000-0000-0000-00000000dead"
	_, err = svc.GetSupplier(ctx, connect.NewRequest(&inventoryifacev1.GetSupplierRequest{Id: missing}))
	require.Equal(t, connect.CodeNotFound, connect.CodeOf(err))
	nf := errs.CommonOf(err).GetNotFound()
	require.Equal(t, "supplier", nf.GetEntity())
	require.Equal(t, missing, nf.GetId())
}
