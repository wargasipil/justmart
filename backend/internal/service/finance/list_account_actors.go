package finance

import (
	"context"

	"connectrpc.com/connect"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/history"
	"github.com/justmart/backend/internal/model"
)

// ListAccountActors is who appears as "Oleh" on an account's statement (card
// HS1): the choices of the Mutasi "Oleh" filter, by name. Entries with no
// actor (automatic ones from before v2.1.0) add no one.
func (s *FinanceService) ListAccountActors(
	ctx context.Context,
	req *connect.Request[financeifacev1.ListAccountActorsRequest],
) (*connect.Response[financeifacev1.ListAccountActorsResponse], error) {
	db := s.db.WithContext(ctx)
	if _, err := loadAccount(db, req.Msg.AccountId); err != nil {
		return nil, err
	}
	var users []actorRef
	if err := db.Table("users").Select("id, name, role").
		Where("id IN (?)", db.Model(&model.FinancialAccountEntry{}).Select("actor_id").
			Where("account_id = ? AND actor_id IS NOT NULL", req.Msg.AccountId)).
		Order("name, id").Scan(&users).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out := make([]*financeifacev1.AccountActor, len(users))
	for i, u := range users {
		out[i] = &financeifacev1.AccountActor{UserId: u.ID, Name: u.Name, Role: history.RoleToProto(u.Role)}
	}
	return connect.NewResponse(&financeifacev1.ListAccountActorsResponse{Actors: out}), nil
}
