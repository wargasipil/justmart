package finance_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
)

func TestRestoreAccount(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	acc := e.cash(t, "Kas", 0)
	_, err := e.svc.ArchiveAccount(e.ctx, connect.NewRequest(&pb.ArchiveAccountRequest{Id: acc.Id}))
	require.NoError(t, err)

	// Archived: no manual moves into it.
	_, err = e.svc.RecordCapital(e.ctx, connect.NewRequest(&pb.RecordCapitalRequest{
		AccountId: acc.Id, Direction: pb.CapitalDirection_CAPITAL_DIRECTION_IN, Amount: 1}))
	requireToken(t, err, connect.CodeFailedPrecondition, "finance.account_archived")

	resp, err := e.svc.RestoreAccount(e.ctx, connect.NewRequest(&pb.RestoreAccountRequest{Id: acc.Id}))
	require.NoError(t, err)
	require.Equal(t, pb.AccountStatus_ACCOUNT_STATUS_ACTIVE, resp.Msg.Account.Status)

	_, err = e.svc.RestoreAccount(e.ctx, connect.NewRequest(&pb.RestoreAccountRequest{Id: "00000000-0000-0000-0000-000000000999"}))
	requireToken(t, err, connect.CodeNotFound, "finance.account_not_found")
}
