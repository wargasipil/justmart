package modifier

import (
	"context"
	"strings"
	"time"

	"connectrpc.com/connect"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
)

// MaxNoteChips: how many quick notes the options dialog offers.
const MaxNoteChips = 6

// noteChipWindow: how far back the shop's notes are counted.
const noteChipWindow = 90 * 24 * time.Hour

// ListNoteChips returns the kitchen notes typed most often in the last 90
// days: first for this dish, then for any dish, without repeats. The dialog
// fills the rest with its built-in examples.
func (s *ModifierService) ListNoteChips(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.ListNoteChipsRequest],
) (*connect.Response[inventoryifacev1.ListNoteChipsResponse], error) {
	db := s.db.WithContext(ctx)
	since := time.Now().Add(-noteChipWindow)
	type row struct {
		Note string
		N    int64
	}
	top := func(productID string) ([]row, error) {
		var rows []row
		q := db.Table("sale_items").Select("note, COUNT(*) AS n").
			Where("note <> '' AND created_at >= ?", since)
		if productID != "" {
			q = q.Where("product_id = ?", productID)
		}
		err := q.Group("note").Order("n DESC, note").Limit(MaxNoteChips).Scan(&rows).Error
		return rows, err
	}
	out := make([]string, 0, MaxNoteChips)
	seen := map[string]bool{}
	for _, pid := range []string{strings.TrimSpace(req.Msg.ProductId), ""} {
		if pid == "" && len(out) >= MaxNoteChips {
			break
		}
		rows, err := top(pid)
		if err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		for _, r := range rows {
			k := strings.ToLower(r.Note)
			if seen[k] || len(out) >= MaxNoteChips {
				continue
			}
			seen[k] = true
			out = append(out, r.Note)
		}
	}
	return connect.NewResponse(&inventoryifacev1.ListNoteChipsResponse{Notes: out}), nil
}
