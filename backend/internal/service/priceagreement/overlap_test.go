package priceagreement_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
)

// day is today + n days as YYYY-MM-DD (dates relative to today, never a
// literal: "current" depends on today).
func day(n int) string { return time.Now().AddDate(0, 0, n).Format("2006-01-02") }

// Several active agreements for one supplier, product and unit, as long as
// their dates do not overlap (card BF2, v2.1.1): next year's price can be
// entered early. An overlap is refused, on create, update and unarchive.
// acceptance: AGREE-26
func TestPriceAgreements_NonOverlappingDatesAllowed(t *testing.T) {
	t.Parallel()
	svc, db := newSvc(t)
	sup := seedSupplier(t, db, "OVL")
	prod, _, box := seedProductWithUnits(t, db, "OVL-1")
	create := func(from, until string, price int64) (*inventoryifacev1.PriceAgreement, error) {
		r, err := svc.CreatePriceAgreement(ctx(), connect.NewRequest(&inventoryifacev1.CreatePriceAgreementRequest{
			SupplierId: sup, ProductId: prod, ProductUnitId: box, Price: price, ValidFrom: from, ValidUntil: until,
		}))
		if err != nil {
			return nil, err
		}
		return r.Msg.Agreement, nil
	}

	now, err := create(day(-30), day(30), 100000) // in force today
	require.NoError(t, err)
	next, err := create(day(31), "", 110000) // from the day after, open-ended
	require.NoError(t, err)

	// Overlaps are refused: inside the current range, an open start, the
	// very last day of the current one.
	for _, c := range [][2]string{{day(10), day(20)}, {"", day(-20)}, {day(30), day(35)}, {"", ""}} {
		_, err := create(c[0], c[1], 99000)
		requireToken(t, err, connect.CodeAlreadyExists, "price_agreement.exists")
	}
	// Before the current one starts is fine.
	old, err := create(day(-90), day(-31), 95000)
	require.NoError(t, err)

	// Only the one in force today is "current" (what a restock line takes).
	cur, err := svc.ListPriceAgreements(ctx(), connect.NewRequest(&inventoryifacev1.ListPriceAgreementsRequest{
		SupplierId: sup, Validity: inventoryifacev1.PriceAgreementValidity_PRICE_AGREEMENT_VALIDITY_CURRENT,
	}))
	require.NoError(t, err)
	require.Len(t, cur.Msg.Agreements, 1)
	require.Equal(t, now.Id, cur.Msg.Agreements[0].Id)

	// Moving next year's start into the current range is refused.
	_, err = svc.UpdatePriceAgreement(ctx(), connect.NewRequest(&inventoryifacev1.UpdatePriceAgreementRequest{
		Id: next.Id, ProductUnitId: box, Price: 110000, ValidFrom: day(15),
	}))
	requireToken(t, err, connect.CodeAlreadyExists, "price_agreement.exists")

	// Archive the old one, overlap it with the current one, then restoring it
	// is refused; fixing its dates lets it back.
	_, err = svc.ArchivePriceAgreement(ctx(), connect.NewRequest(&inventoryifacev1.ArchivePriceAgreementRequest{Id: old.Id}))
	require.NoError(t, err)
	_, err = svc.UpdatePriceAgreement(ctx(), connect.NewRequest(&inventoryifacev1.UpdatePriceAgreementRequest{
		Id: old.Id, ProductUnitId: box, Price: 95000, ValidFrom: day(-60), ValidUntil: day(0),
	}))
	require.NoError(t, err, "an archived agreement may overlap")
	_, err = svc.UnarchivePriceAgreement(ctx(), connect.NewRequest(&inventoryifacev1.UnarchivePriceAgreementRequest{Id: old.Id}))
	requireToken(t, err, connect.CodeAlreadyExists, "price_agreement.exists")
}
