package modifier

import (
	"context"

	"connectrpc.com/connect"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
)

// GetOptions returns a dish's groups and options in order (the Pilihan tab,
// the Kasir's options dialog). A product with none answers an empty list.
func (s *ModifierService) GetOptions(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.GetOptionsRequest],
) (*connect.Response[inventoryifacev1.GetOptionsResponse], error) {
	p, err := loadProduct(s.db.WithContext(ctx), req.Msg.ProductId)
	if err != nil {
		return nil, err
	}
	out, err := view(ctx, s.db, p.ID)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&inventoryifacev1.GetOptionsResponse{Options: out}), nil
}
