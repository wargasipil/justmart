package finance

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// CreateAccount opens an account and posts its OPENING_BALANCE entry in the
// same transaction, even at 0, so every statement starts with where it began.
func (s *FinanceService) CreateAccount(
	ctx context.Context,
	req *connect.Request[financeifacev1.CreateAccountRequest],
) (*connect.Response[financeifacev1.CreateAccountResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	typ := typeToString(req.Msg.Type)
	if typ == "" {
		return nil, errs.Required("finance.type_required", "type")
	}
	if req.Msg.OpeningBalance < 0 {
		return nil, errs.Min("finance.opening_negative", "opening_balance", 0)
	}
	f := cleanFields(req.Msg.Name, req.Msg.Provider, req.Msg.AccountNumber, req.Msg.HolderName, req.Msg.Description)

	var acc model.FinancialAccount
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		openedAt, err := s.postableAt(tx, req.Msg.OpeningOn)
		if err != nil {
			return err
		}
		if err := f.validate(tx, typ, ""); err != nil {
			return err
		}
		acc = model.FinancialAccount{
			Type:          typ,
			Name:          f.name,
			Provider:      f.provider,
			AccountNumber: f.number,
			HolderName:    f.holder,
			Description:   f.description,
			Status:        statusActive,
			CreatedBy:     caller.UserID,
		}
		if err := tx.Create(&acc).Error; err != nil {
			// Lost a race on the name: re-check rather than guess.
			if e := f.validate(tx, typ, ""); e != nil {
				return e
			}
			return connect.NewError(connect.CodeInternal, err)
		}
		_, err = post(tx, &acc, entryArgs{
			Kind:       kindOpening,
			Amount:     req.Msg.OpeningBalance,
			OccurredAt: openedAt,
			ActorID:    caller.UserID,
		})
		return err
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&financeifacev1.CreateAccountResponse{
		Account: accountToProto(&acc, 0),
	}), nil
}
