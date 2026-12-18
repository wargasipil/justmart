package batch_test

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
	batchsvc "github.com/justmart/backend/internal/service/batch"
	"github.com/justmart/backend/internal/service/servicetest"
)

// The Batch page narrows lots by the day they came in WHILE its expiry chips
// hold the request's from/to on the expiry date: received_from/to_unix is a
// second range, always on received_at, applied together with the first.
//
// acceptance: DATE-8
func TestListBatches_ReceivedRangeWithExpiryRange(t *testing.T) {
	t.Parallel()
	gormDB, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, gormDB, cfg)
	svc := batchsvc.NewBatchService(gormDB)
	ctx := servicetest.OwnerCtx(context.Background(), ownerID)

	prodID := seedProduct(t, gormDB, "LBR-SKU-1", "Amoxicillin 500")
	now := time.Now()
	seedLot := func(no, expiry string, receivedDaysAgo int) {
		t.Helper()
		_, err := svc.CreateBatch(ctx, connect.NewRequest(&inventoryifacev1.CreateBatchRequest{
			ProductId:       prodID,
			BatchNumber:     no,
			ExpiryDate:      expiry,
			CostPrice:       1000,
			InitialQuantity: 10,
		}))
		require.NoError(t, err)
		require.NoError(t, gormDB.Model(&model.Batch{}).
			Where("batch_number = ?", no).Update("received_at", now.AddDate(0, 0, -receivedDaysAgo)).Error)
	}
	seedLot("LBR-OLD-SOON", now.AddDate(0, 2, 0).Format("2006-01-02"), 40)
	seedLot("LBR-NEW-SOON", now.AddDate(0, 2, 0).Format("2006-01-02"), 3)
	seedLot("LBR-NEW-LATE", now.AddDate(3, 0, 0).Format("2006-01-02"), 3)

	week := now.AddDate(0, 0, -7).Unix()
	got, err := svc.ListBatches(ctx, connect.NewRequest(&inventoryifacev1.ListBatchesRequest{
		ProductId:        prodID,
		ReceivedFromUnix: week,
	}))
	require.NoError(t, err)
	require.Equal(t, int32(2), got.Msg.Total, "received in the last week: the two new lots")

	// Both ranges at once: received this week AND expiring within a year.
	both, err := svc.ListBatches(ctx, connect.NewRequest(&inventoryifacev1.ListBatchesRequest{
		ProductId:        prodID,
		DateField:        "expiry",
		ToUnix:           now.AddDate(1, 0, 0).Unix(),
		ReceivedFromUnix: week,
		ReceivedToUnix:   now.AddDate(0, 0, 1).Unix(),
	}))
	require.NoError(t, err)
	require.Equal(t, int32(1), both.Msg.Total, "total must reflect both ranges, not the page")
	require.Len(t, both.Msg.Batches, 1)
	require.Equal(t, "LBR-NEW-SOON", both.Msg.Batches[0].BatchNumber)
}
