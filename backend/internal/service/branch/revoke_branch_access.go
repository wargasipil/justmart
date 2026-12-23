package branch

import (
	"context"
	"github.com/justmart/backend/internal/errs"

	"connectrpc.com/connect"

	branchifacev1 "github.com/justmart/backend/gen/branch_iface/v1"
	"github.com/justmart/backend/internal/model"
)

func (s *BranchService) RevokeBranchAccess(
	ctx context.Context,
	req *connect.Request[branchifacev1.RevokeBranchAccessRequest],
) (*connect.Response[branchifacev1.RevokeBranchAccessResponse], error) {
	res := s.db.WithContext(ctx).Where("user_id = ? AND branch_id = ?",
		req.Msg.UserId, req.Msg.BranchId).Delete(&model.UserBranch{})
	if res.Error != nil {
		return nil, connect.NewError(connect.CodeInternal, res.Error)
	}
	if res.RowsAffected == 0 {
		return nil, errs.NotFound("branch.access_not_found", "branch_access", req.Msg.BranchId, "")
	}
	return connect.NewResponse(&branchifacev1.RevokeBranchAccessResponse{}), nil
}
