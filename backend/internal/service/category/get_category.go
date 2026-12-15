package category

import (
	"context"

	"connectrpc.com/connect"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
)

// GetCategory returns one category (archived ones too: a product may point at
// one, and its page still has to print the name).
func (s *CategoryService) GetCategory(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.GetCategoryRequest],
) (*connect.Response[inventoryifacev1.GetCategoryResponse], error) {
	c, err := s.load(ctx, req.Msg.Id)
	if err != nil {
		return nil, err
	}
	out, err := s.toProto(ctx, c)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&inventoryifacev1.GetCategoryResponse{Category: out}), nil
}
