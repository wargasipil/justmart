package finance_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
)

func TestCreateAccount_PostsOpeningEntry(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	acc := e.bank(t, "BCA Toko", 1_500_000)
	require.Equal(t, int64(1_500_000), acc.Balance)
	require.Equal(t, pb.AccountStatus_ACCOUNT_STATUS_ACTIVE, acc.Status)

	es := e.entries(t, acc.Id)
	require.Len(t, es, 1)
	require.Equal(t, pb.EntryKind_ENTRY_KIND_OPENING_BALANCE, es[0].Kind)
	require.Equal(t, int64(1), es[0].Seq)
	require.Equal(t, int64(1_500_000), es[0].Amount)
	require.Equal(t, e.ownerID, es[0].ActorId)
	e.requireBalanced(t, acc.Id)
}

func TestCreateAccount_ZeroOpeningStillHasAnEntry(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	acc := e.cash(t, "Laci kasir", 0)
	es := e.entries(t, acc.Id)
	require.Len(t, es, 1)
	require.Equal(t, int64(0), es[0].Amount)
}

func TestCreateAccount_BackDatedOpening(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	on := daysAgo(10)
	acc := e.create(t, &pb.CreateAccountRequest{Type: pb.AccountType_ACCOUNT_TYPE_CASH, Name: "Kas", OpeningBalance: 5000, OpeningOn: on})
	require.Equal(t, on, e.entries(t, acc.Id)[0].OccurredAt)
}

func TestCreateAccount_CashDropsAccountNumber(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	acc := e.create(t, &pb.CreateAccountRequest{Type: pb.AccountType_ACCOUNT_TYPE_CASH, Name: "Kas", AccountNumber: "999"})
	require.Empty(t, acc.AccountNumber)
}

func TestCreateAccount_Rejections(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.cash(t, "Kas Utama", 0)
	future := time.Now().Add(48 * time.Hour).Unix()
	cases := []struct {
		name  string
		req   *pb.CreateAccountRequest
		code  connect.Code
		token string
	}{
		{"no type", &pb.CreateAccountRequest{Name: "X"}, connect.CodeInvalidArgument, "finance.type_required"},
		{"no name", &pb.CreateAccountRequest{Type: pb.AccountType_ACCOUNT_TYPE_CASH, Name: "  "}, connect.CodeInvalidArgument, "finance.name_required"},
		{"name taken, other case", &pb.CreateAccountRequest{Type: pb.AccountType_ACCOUNT_TYPE_CASH, Name: "kas utama"}, connect.CodeAlreadyExists, "finance.name_taken"},
		{"bank without number", &pb.CreateAccountRequest{Type: pb.AccountType_ACCOUNT_TYPE_BANK, Name: "BCA"}, connect.CodeInvalidArgument, "finance.account_number_required"},
		{"negative opening", &pb.CreateAccountRequest{Type: pb.AccountType_ACCOUNT_TYPE_CASH, Name: "Y", OpeningBalance: -1}, connect.CodeInvalidArgument, "finance.opening_negative"},
		{"opening in the future", &pb.CreateAccountRequest{Type: pb.AccountType_ACCOUNT_TYPE_CASH, Name: "Z", OpeningOn: future}, connect.CodeInvalidArgument, "finance.date_in_future"},
	}
	for _, c := range cases {
		_, err := e.svc.CreateAccount(e.ctx, connect.NewRequest(c.req))
		requireToken(t, err, c.code, c.token)
	}
}
