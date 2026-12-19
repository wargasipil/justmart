package table

import (
	"context"

	"connectrpc.com/connect"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/service/common"
)

// GetTable reads a table of the outlet with its open bills (A first, with
// their lines, options and paid parts). A free table has none.
func (s *TableService) GetTable(
	ctx context.Context,
	req *connect.Request[posifacev1.GetTableRequest],
) (*connect.Response[posifacev1.GetTableResponse], error) {
	_, wh, err := s.scope(ctx)
	if err != nil {
		return nil, err
	}
	if _, err := findTable(s.db.WithContext(ctx), wh, req.Msg.TableId); err != nil {
		return nil, common.AsConnectErr(err)
	}
	view, bills, err := s.tableAndBills(ctx, wh, req.Msg.TableId)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&posifacev1.GetTableResponse{Table: view, Bills: bills}), nil
}
