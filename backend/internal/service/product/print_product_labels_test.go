package product_test

import (
	"bytes"
	"context"
	"errors"
	"strings"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/gen/inventory_iface/v1/inventoryifacev1connect"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/printer"
	"github.com/justmart/backend/internal/service/servicetest"
)

func tokenOf(t *testing.T, err error) string {
	t.Helper()
	var ce *connect.Error
	require.True(t, errors.As(err, &ce), "want a connect error, got %v", err)
	return ce.Message()
}

// Many products, mixed units, one job: every item's copies reach the printer
// in ONE push, each label with its own name and its chosen unit's price.
// acceptance: LABEL-6
func TestPrintProductLabels_MixedProductsAndUnitsOneJob(t *testing.T) {
	t.Parallel()
	svc, db, ctx, fake := labelEnv(t)
	a := seedProduct(t, svc, ctx, "SKU-BLK-1", "Paracetamol", 2500)
	b := seedProduct(t, svc, ctx, "SKU-BLK-2", "Amoxicillin", 1000)
	box := addUnit(t, db, b, "box", 100, 90000, true)
	c := seedProduct(t, svc, ctx, "SKU-BLK-3", "Vitamin C", 700)

	resp, err := svc.PrintProductLabels(ctx, connect.NewRequest(&inventoryifacev1.PrintProductLabelsRequest{
		Items: []*inventoryifacev1.PrintProductLabelsItem{
			{ProductId: a, Copies: 2},
			{ProductId: b, ProductUnitId: box, Copies: 3},
			{ProductId: c}, // 0 = 1
		},
	}))
	require.NoError(t, err)
	require.Equal(t, 1, fake.pushes, "one printer job for the whole selection")
	require.EqualValues(t, 6, resp.Msg.Labels)
	require.EqualValues(t, 3, resp.Msg.Products)
	require.EqualValues(t, len(fake.payload), resp.Msg.BytesSent)

	out := string(fake.payload)
	require.Equal(t, 6, bytes.Count(fake.payload, []byte{0x1D, 'V', 1}), "one cut per label")
	require.Equal(t, 6, bytes.Count(fake.payload, []byte{0x1D, 'k', 73}), "barcode mode by default")
	require.Equal(t, 2, strings.Count(out, "Rp 2.500 / tablet"))
	require.Equal(t, 3, strings.Count(out, "Rp 90.000 / box"))
	require.Equal(t, 1, strings.Count(out, "Rp 700 / tablet"))
	require.NotContains(t, out, "Rp 1.000", "the box label carries the box price")
}

// QR mode: the labels carry a raster QR of the SKU and no CODE128.
// acceptance: LABEL-6
func TestPrintProductLabels_QRMode(t *testing.T) {
	t.Parallel()
	svc, _, ctx, fake := labelEnv(t)
	a := seedProduct(t, svc, ctx, "SKU-QR-1", "Antasida", 1500)
	b := seedProduct(t, svc, ctx, "SKU-QR-2", "Ibuprofen", 3000)

	_, err := svc.PrintProductLabels(ctx, connect.NewRequest(&inventoryifacev1.PrintProductLabelsRequest{
		Items: []*inventoryifacev1.PrintProductLabelsItem{{ProductId: a, Copies: 2}, {ProductId: b}},
		Mode:  inventoryifacev1.LabelMode_LABEL_MODE_QR,
	}))
	require.NoError(t, err)
	require.Equal(t, 0, bytes.Count(fake.payload, []byte{0x1D, 'k', 73}))
	require.GreaterOrEqual(t, bytes.Count(fake.payload, []byte{0x1D, 'v', '0', 0}), 3, "a raster per label")
	require.Equal(t, 3, bytes.Count(fake.payload, []byte{0x1D, 'V', 1}))
	require.Equal(t, 2, strings.Count(string(fake.payload), "SKU-QR-1"), "the SKU printed under each QR")
}

// The job is capped: exactly the cap prints, one more is refused whole and
// nothing reaches the printer.
// acceptance: LABEL-7
func TestPrintProductLabels_CapIsRefusedNotTrimmed(t *testing.T) {
	t.Parallel()
	svc, _, ctx, fake := labelEnv(t)
	a := seedProduct(t, svc, ctx, "SKU-CAP-1", "Paracetamol", 2500)
	b := seedProduct(t, svc, ctx, "SKU-CAP-2", "Amoxicillin", 1000)

	_, err := svc.PrintProductLabels(ctx, connect.NewRequest(&inventoryifacev1.PrintProductLabelsRequest{
		Items: []*inventoryifacev1.PrintProductLabelsItem{
			{ProductId: a, Copies: printer.MaxLabelsPerJob - 100},
			{ProductId: b, Copies: 101},
		},
	}))
	require.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(err))
	require.Equal(t, "product.labels_over_limit", tokenOf(t, err))
	require.False(t, fake.called, "nothing printed")

	resp, err := svc.PrintProductLabels(ctx, connect.NewRequest(&inventoryifacev1.PrintProductLabelsRequest{
		Items: []*inventoryifacev1.PrintProductLabelsItem{
			{ProductId: a, Copies: printer.MaxLabelsPerJob - 100},
			{ProductId: b, Copies: 100},
		},
	}))
	require.NoError(t, err)
	require.EqualValues(t, printer.MaxLabelsPerJob, resp.Msg.Labels)
}

// An empty selection and a negative count are caller errors.
// acceptance: LABEL-7
func TestPrintProductLabels_RejectsEmptyAndNegative(t *testing.T) {
	t.Parallel()
	svc, _, ctx, fake := labelEnv(t)
	a := seedProduct(t, svc, ctx, "SKU-NEG-1", "Paracetamol", 2500)

	_, err := svc.PrintProductLabels(ctx, connect.NewRequest(&inventoryifacev1.PrintProductLabelsRequest{}))
	require.Equal(t, "product.labels_none", tokenOf(t, err))

	_, err = svc.PrintProductLabels(ctx, connect.NewRequest(&inventoryifacev1.PrintProductLabelsRequest{
		Items: []*inventoryifacev1.PrintProductLabelsItem{{ProductId: a, Copies: -1}},
	}))
	require.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(err))
	require.Equal(t, "product.label_copies_negative", tokenOf(t, err))
	require.False(t, fake.called)
}

// One bad item (another product's unit, an unknown product) refuses the whole
// job: the shelf never gets half a run.
// acceptance: LABEL-7
func TestPrintProductLabels_OneBadItemRefusesTheJob(t *testing.T) {
	t.Parallel()
	svc, db, ctx, fake := labelEnv(t)
	a := seedProduct(t, svc, ctx, "SKU-BAD-1", "Product A", 1000)
	b := seedProduct(t, svc, ctx, "SKU-BAD-2", "Product B", 2000)
	bBox := addUnit(t, db, b, "box", 10, 19000, true)

	_, err := svc.PrintProductLabels(ctx, connect.NewRequest(&inventoryifacev1.PrintProductLabelsRequest{
		Items: []*inventoryifacev1.PrintProductLabelsItem{{ProductId: b}, {ProductId: a, ProductUnitId: bBox}},
	}))
	require.Equal(t, connect.CodeNotFound, connect.CodeOf(err))

	_, err = svc.PrintProductLabels(ctx, connect.NewRequest(&inventoryifacev1.PrintProductLabelsRequest{
		Items: []*inventoryifacev1.PrintProductLabelsItem{{ProductId: a}, {ProductId: "00000000-0000-0000-0000-00000000dead"}},
	}))
	require.Equal(t, connect.CodeNotFound, connect.CodeOf(err))
	require.False(t, fake.called)
}

// A cashier prints labels too (as PrintProductLabel); the restaurant's
// Pelayan / Dapur do not.
// acceptance: LABEL-8
func TestPrintProductLabels_SameRolesAsSingleLabel(t *testing.T) {
	t.Parallel()
	pol := auth.BuildPolicy()
	bulk := pol[inventoryifacev1connect.ProductServicePrintProductLabelsProcedure]
	single := pol[inventoryifacev1connect.ProductServicePrintProductLabelProcedure]
	require.False(t, bulk.Public)
	require.Equal(t, single.AllowedRoles, bulk.AllowedRoles)
	for _, r := range []string{"OWNER", "PHARMACIST", "CASHIER", "APOTEKER"} {
		require.Contains(t, bulk.AllowedRoles, r)
	}
	require.NotContains(t, bulk.AllowedRoles, "WAITER")
	require.NotContains(t, bulk.AllowedRoles, "KITCHEN")

	// and the handler itself runs for a cashier caller
	svc, _, ctx, fake := labelEnv(t)
	id := seedProduct(t, svc, ctx, "SKU-KSR-1", "Antasida", 1500)
	cashierCtx := servicetest.CtxAs(context.Background(), "CASHIER", "")
	_, err := svc.PrintProductLabels(cashierCtx, connect.NewRequest(&inventoryifacev1.PrintProductLabelsRequest{
		Items: []*inventoryifacev1.PrintProductLabelsItem{{ProductId: id, Copies: 2}},
	}))
	require.NoError(t, err)
	require.Equal(t, 1, fake.pushes)
}

// The single label prints as a QR too.
// acceptance: LABEL-4
func TestPrintProductLabel_QRMode(t *testing.T) {
	t.Parallel()
	svc, _, ctx, fake := labelEnv(t)
	id := seedProduct(t, svc, ctx, "SKU-LBL-QR", "Paracetamol", 2500)
	_, err := svc.PrintProductLabel(ctx, connect.NewRequest(&inventoryifacev1.PrintProductLabelRequest{
		ProductId: id, Mode: inventoryifacev1.LabelMode_LABEL_MODE_QR,
	}))
	require.NoError(t, err)
	require.Equal(t, 0, bytes.Count(fake.payload, []byte{0x1D, 'k', 73}))
	require.Greater(t, bytes.Count(fake.payload, []byte{0x1D, 'v', '0', 0}), 0, "the QR raster")
	require.Contains(t, string(fake.payload), "SKU-LBL-QR")
	require.Contains(t, string(fake.payload), "Rp 2.500 / tablet")
}
