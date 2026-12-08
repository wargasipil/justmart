package finance_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
)

func TestRecordCapital_DirectionGivesTheSign(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.cash(t, "Kas", 0)
	in, err := e.svc.RecordCapital(e.ctx, connect.NewRequest(&pb.RecordCapitalRequest{
		AccountId: kas.Id, Direction: pb.CapitalDirection_CAPITAL_DIRECTION_IN, Amount: 500_000, Note: "modal awal"}))
	require.NoError(t, err)
	require.Equal(t, int64(500_000), in.Msg.Entry.Amount)
	out, err := e.svc.RecordCapital(e.ctx, connect.NewRequest(&pb.RecordCapitalRequest{
		AccountId: kas.Id, Direction: pb.CapitalDirection_CAPITAL_DIRECTION_OUT, Amount: 200_000, OccurredOn: daysAgo(1)}))
	require.NoError(t, err)
	require.Equal(t, int64(-200_000), out.Msg.Entry.Amount)
	require.Equal(t, daysAgo(1), out.Msg.Entry.OccurredAt)
	require.Equal(t, int64(300_000), e.get(t, kas.Id).Balance)
	e.requireBalanced(t, kas.Id)
}

func TestRecordCapital_Rejections(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.cash(t, "Kas", 0)
	_, err := e.svc.RecordCapital(e.ctx, connect.NewRequest(&pb.RecordCapitalRequest{AccountId: kas.Id, Amount: 1}))
	requireToken(t, err, connect.CodeInvalidArgument, "finance.direction_required")
	_, err = e.svc.RecordCapital(e.ctx, connect.NewRequest(&pb.RecordCapitalRequest{
		AccountId: kas.Id, Direction: pb.CapitalDirection_CAPITAL_DIRECTION_IN, Amount: -5}))
	requireToken(t, err, connect.CodeInvalidArgument, "finance.amount_invalid")
}
