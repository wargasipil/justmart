package customer_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	customerifacev1 "github.com/justmart/backend/gen/customer_iface/v1"
	"github.com/justmart/backend/internal/errs"
	customersvc "github.com/justmart/backend/internal/service/customer"
	"github.com/justmart/backend/internal/service/servicetest"
)

// Typed errors (docs/errors.md, card E2): a missing name is put on the name
// field; an unknown customer is the shared not-found with its id.
// acceptance: ERR-20
func TestTypedErrors_CustomerRefusalsCarryData(t *testing.T) {
	t.Parallel()
	svc := customersvc.NewCustomerService(servicetest.NewDB(t, servicetest.NewConfig(t)))
	ctx := context.Background()

	_, err := svc.CreateCustomer(ctx, connect.NewRequest(&customerifacev1.CreateCustomerRequest{Name: "  "}))
	require.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(err))
	require.Equal(t, "customer.name_required", errs.Token(err))
	inv := errs.CommonOf(err).GetInvalidField()
	require.Equal(t, "name", inv.GetField())
	require.Equal(t, "required", inv.GetRule())

	missing := "00000000-0000-0000-0000-00000000dead"
	_, err = svc.UpdateCustomer(ctx, connect.NewRequest(&customerifacev1.UpdateCustomerRequest{Id: missing, Name: "Budi"}))
	require.Equal(t, connect.CodeNotFound, connect.CodeOf(err))
	require.Equal(t, "customer.not_found", errs.Token(err))
	nf := errs.CommonOf(err).GetNotFound()
	require.Equal(t, "customer", nf.GetEntity())
	require.Equal(t, missing, nf.GetId())

	_, err = svc.GetCustomer(ctx, connect.NewRequest(&customerifacev1.GetCustomerRequest{}))
	require.Equal(t, "customer.id_required", errs.Token(err))
	require.Equal(t, "id", errs.CommonOf(err).GetInvalidField().GetField())
}
