package finance_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
)

func TestUpdateAccount_EditsFieldsNotTypeOrBalance(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	acc := e.bank(t, "BCA", 70_000)
	resp, err := e.svc.UpdateAccount(e.ctx, connect.NewRequest(&pb.UpdateAccountRequest{
		Id: acc.Id, Name: "BCA Operasional", Provider: "BCA", AccountNumber: "555", HolderName: "Heri", Description: "rekening toko",
	}))
	require.NoError(t, err)
	got := resp.Msg.Account
	require.Equal(t, "BCA Operasional", got.Name)
	require.Equal(t, "555", got.AccountNumber)
	require.Equal(t, "Heri", got.HolderName)
	require.Equal(t, pb.AccountType_ACCOUNT_TYPE_BANK, got.Type)
	require.Equal(t, int64(70_000), got.Balance)
}

func TestUpdateAccount_Rejections(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.cash(t, "Kas A", 0)
	e.cash(t, "Kas B", 0)
	_, err := e.svc.UpdateAccount(e.ctx, connect.NewRequest(&pb.UpdateAccountRequest{Id: a.Id, Name: "KAS B"}))
	requireToken(t, err, connect.CodeAlreadyExists, "finance.name_taken")

	// Keeping its own name is not a clash.
	_, err = e.svc.UpdateAccount(e.ctx, connect.NewRequest(&pb.UpdateAccountRequest{Id: a.Id, Name: "Kas A", Description: "x"}))
	require.NoError(t, err)

	_, err = e.svc.UpdateAccount(e.ctx, connect.NewRequest(&pb.UpdateAccountRequest{Id: "00000000-0000-0000-0000-000000000999", Name: "N"}))
	requireToken(t, err, connect.CodeNotFound, "finance.account_not_found")
}
