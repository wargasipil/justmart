package product

import (
	"context"
	"fmt"

	"connectrpc.com/connect"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/printer"
	"github.com/justmart/backend/internal/service/common"
)

// PrintProductLabels prints labels for many products as ONE printer job (the
// products list's "Cetak label (n)"): every item's copies, barcode or QR,
// each label cut on its own. Same checks per product as PrintProductLabel
// (a printable SKU that fits the paper, a live unit of that product), and a
// single bad item refuses the whole job, so the shelf never gets half a run.
//
// The job is capped at printer.MaxLabelsPerJob labels; more is refused
// (product.labels_over_limit), never trimmed: the dialog says the cap and
// stops at it too.
func (s *ProductService) PrintProductLabels(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.PrintProductLabelsRequest],
) (*connect.Response[inventoryifacev1.PrintProductLabelsResponse], error) {
	if s.print == nil {
		return nil, errPrintingNotWired()
	}
	items := req.Msg.Items
	if len(items) == 0 {
		return nil, errs.Required("product.labels_none", "items")
	}
	total := 0
	for _, it := range items {
		if it.Copies < 0 {
			return nil, errs.Min("product.label_copies_negative", "copies", 0)
		}
		total += max(1, int(it.Copies))
	}
	if total > printer.MaxLabelsPerJob {
		return nil, errs.New(connect.CodeInvalidArgument, "product.labels_over_limit", &inventoryifacev1.ProductServiceErr{
			Error: &inventoryifacev1.ProductServiceErr_LabelsOverLimit{
				LabelsOverLimit: &inventoryifacev1.LabelsOverLimitErr{Requested: int64(total), Max: printer.MaxLabelsPerJob},
			},
		})
	}
	if err := s.print.EnsureConfigured(); err != nil {
		return nil, err
	}

	width := s.print.PrinterWidth()
	if w, werr := common.GetReceiptWidth(ctx, s.db); werr == nil {
		width = int(w)
	}
	mode := labelMode(req.Msg.Mode)

	runs := make([]printer.LabelRun, 0, len(items))
	for _, it := range items {
		prod, err := s.load(ctx, it.ProductId)
		if err != nil {
			return nil, err
		}
		if !printer.Code128Encodable(prod.SKU) {
			return nil, errSkuNotPrintable(prod)
		}
		unitName, price, err := s.labelUnit(ctx, prod, it.ProductUnitId)
		if err != nil {
			return nil, err
		}
		run, err := labelRun(prod, unitName, price, mode, width)
		if err != nil {
			return nil, err
		}
		run.Copies = max(1, int(it.Copies))
		runs = append(runs, run)
	}

	payload := printer.RenderLabels(runs, printer.LabelSettings{Width: width, Mode: mode})
	if err := s.print.Dispatch(
		ctx, s.db,
		req.Msg.ConnectorDeviceId, req.Msg.PrinterName,
		payload, fmt.Sprintf("labels-%d", len(runs)),
	); err != nil {
		return nil, err
	}

	return connect.NewResponse(&inventoryifacev1.PrintProductLabelsResponse{
		BytesSent: int32(len(payload)),
		Labels:    int32(total),
		Products:  int32(len(runs)),
	}), nil
}
