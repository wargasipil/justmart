package sale

import (
	"context"
	"errors"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/history"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
	prescriptionsvc "github.com/justmart/backend/internal/service/prescription"
)

func (s *SaleService) AttachPrescription(
	ctx context.Context,
	req *connect.Request[posifacev1.AttachPrescriptionRequest],
) (*connect.Response[posifacev1.AttachPrescriptionResponse], error) {
	if req.Msg.PrescriptionId == "" {
		return nil, errs.Required("sale.prescription_id_required", "prescription_id")
	}
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		sale, err := s.draftForUpdate(tx, req.Msg.SaleId)
		if err != nil {
			return err
		}

		var rx model.Prescription
		if err := tx.Preload("Items").Where("id = ?", req.Msg.PrescriptionId).First(&rx).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return errs.NotFound("prescription.not_found", "prescription", req.Msg.PrescriptionId, "")
			}
			return connect.NewError(connect.CodeInternal, err)
		}
		if prescriptionsvc.ComputeStatus(&rx, time.Now()) != prescriptionsvc.StatusActive {
			return errRxNotActive(&rx, time.Now())
		}

		// Customer consistency: the sale's customer (if any) must be the Rx
		// patient; an unset sale customer is auto-filled from the Rx.
		// Snapshot the resep's biaya jasa (service fee) onto the sale — survives
		// later resep edits, same spirit as unit_price_snapshot; editable at POS.
		updates := map[string]any{"prescription_id": rx.ID, "biaya_jasa": rx.BiayaJasa}
		if sale.CustomerID != nil && *sale.CustomerID != "" {
			if *sale.CustomerID != rx.CustomerID {
				return errRxPatientDiffers(tx, &rx, *sale.CustomerID)
			}
		} else {
			updates["customer_id"] = rx.CustomerID
		}
		if err := tx.Model(sale).Updates(updates).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		// Recompute so the persisted total reflects the fee immediately (the
		// CompleteSale cash guard reads sale.Total).
		if err := recomputeSaleTotals(tx, sale.ID); err != nil {
			return err
		}
		// Riwayat: "Resep dilampirkan" (card HS1).
		return recordSale(ctx, tx, sale.ID, history.SaleRxAttached, history.D{"rx_no": common.Deref(rx.RxNo), "rx_id": rx.ID})
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}

	sale, err := s.loadFull(ctx, req.Msg.SaleId)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&posifacev1.AttachPrescriptionResponse{Sale: saleToProto(sale)}), nil
}
