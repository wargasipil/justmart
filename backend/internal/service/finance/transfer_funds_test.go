package finance_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
)

func TestTransferFunds_TwoLinkedLegs(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.cash(t, "Kas", 100_000)
	bca := e.bank(t, "BCA", 0)

	resp, err := e.svc.TransferFunds(e.ctx, connect.NewRequest(&pb.TransferFundsRequest{
		FromAccountId: kas.Id, ToAccountId: bca.Id, Amount: 60_000, Note: "setor bank",
	}))
	require.NoError(t, err)
	out, in := resp.Msg.FromEntry, resp.Msg.ToEntry
	require.Equal(t, int64(-60_000), out.Amount)
	require.Equal(t, int64(60_000), in.Amount)
	require.NotEmpty(t, out.GroupId)
	require.Equal(t, out.GroupId, in.GroupId)
	require.Equal(t, bca.Id, out.CounterAccountId)
	require.Equal(t, kas.Id, in.CounterAccountId)
	require.Equal(t, "setor bank", in.Note)

	require.Equal(t, int64(40_000), e.get(t, kas.Id).Balance)
	require.Equal(t, int64(60_000), e.get(t, bca.Id).Balance)
	e.requireBalanced(t, kas.Id)
	e.requireBalanced(t, bca.Id)
}

func TestTransferFunds_MayGoBelowZero(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.cash(t, "Kas", 1_000)
	bca := e.bank(t, "BCA", 0)
	_, err := e.svc.TransferFunds(e.ctx, connect.NewRequest(&pb.TransferFundsRequest{FromAccountId: kas.Id, ToAccountId: bca.Id, Amount: 5_000}))
	require.NoError(t, err)
	require.Equal(t, int64(-4_000), e.get(t, kas.Id).Balance)
}

func TestTransferFunds_Rejections(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.cash(t, "Kas", 1_000)
	old := e.cash(t, "Kas lama", 0)
	_, err := e.svc.ArchiveAccount(e.ctx, connect.NewRequest(&pb.ArchiveAccountRequest{Id: old.Id}))
	require.NoError(t, err)

	_, err = e.svc.TransferFunds(e.ctx, connect.NewRequest(&pb.TransferFundsRequest{FromAccountId: kas.Id, ToAccountId: kas.Id, Amount: 1}))
	requireToken(t, err, connect.CodeInvalidArgument, "finance.same_account")
	_, err = e.svc.TransferFunds(e.ctx, connect.NewRequest(&pb.TransferFundsRequest{FromAccountId: kas.Id, ToAccountId: old.Id, Amount: 0}))
	requireToken(t, err, connect.CodeInvalidArgument, "finance.amount_invalid")
	_, err = e.svc.TransferFunds(e.ctx, connect.NewRequest(&pb.TransferFundsRequest{FromAccountId: kas.Id, ToAccountId: old.Id, Amount: 1}))
	requireToken(t, err, connect.CodeFailedPrecondition, "finance.account_archived")
	require.Equal(t, int64(1_000), e.get(t, kas.Id).Balance, "a refused transfer moves nothing")
}

// acceptance: FIN-1
func TestTransferFunds_FeeIsAThirdEntryFromTheSource(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.cash(t, "Kas", 100_000)
	bca := e.bank(t, "BCA", 0)
	resp, err := e.svc.TransferFunds(e.ctx, connect.NewRequest(&pb.TransferFundsRequest{
		FromAccountId: kas.Id, ToAccountId: bca.Id, Amount: 60_000, Fee: 2_500}))
	require.NoError(t, err)
	fee := resp.Msg.FeeEntry
	require.NotNil(t, fee)
	require.Equal(t, pb.EntryKind_ENTRY_KIND_TRANSFER_FEE, fee.Kind)
	require.Equal(t, int64(-2_500), fee.Amount)
	require.Equal(t, kas.Id, fee.AccountId)
	require.Equal(t, resp.Msg.FromEntry.GroupId, fee.GroupId)
	require.Equal(t, int64(37_500), e.get(t, kas.Id).Balance)
	require.Equal(t, int64(60_000), e.get(t, bca.Id).Balance)
	e.requireBalanced(t, kas.Id)

	_, err = e.svc.TransferFunds(e.ctx, connect.NewRequest(&pb.TransferFundsRequest{
		FromAccountId: kas.Id, ToAccountId: bca.Id, Amount: 1, Fee: -1}))
	requireToken(t, err, connect.CodeInvalidArgument, "finance.fee_invalid")
}
