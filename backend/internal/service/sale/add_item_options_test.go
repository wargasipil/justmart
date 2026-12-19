package sale_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
	salesvc "github.com/justmart/backend/internal/service/sale"
)

// Menu options at the till (card R6, mockup resto_mod_1).

// dishOptions is a Nasi Goreng Kampung with the mockup's groups: Level pedas
// (required, pick 1), Tambahan (optional, up to 3; Sosis sold out), Nasi
// (optional pick 1, Normal by default).
type dishOptions struct {
	dish                             string
	level, tambahan, nasi            string
	lvl0, lvl3, telur, kerupuk, ayam string
	sosis, normal, besar             string
}

func group(t *testing.T, db *gorm.DB, product, name string, required bool, max int32, sort int32) string {
	t.Helper()
	g := model.MenuOptionGroup{ProductID: product, Name: name, Required: required, MaxSelect: max, SortOrder: sort}
	require.NoError(t, db.Create(&g).Error)
	return g.ID
}

func option(t *testing.T, db *gorm.DB, groupID, name string, price int64, sort int32, mods ...func(*model.MenuOption)) string {
	t.Helper()
	o := model.MenuOption{GroupID: groupID, Name: name, PriceDelta: price, SortOrder: sort}
	for _, m := range mods {
		m(&o)
	}
	require.NoError(t, db.Create(&o).Error)
	return o.ID
}

func isDefault(o *model.MenuOption) { o.IsDefault = true }
func soldOut(o *model.MenuOption)   { o.SoldOut = true }

func seedDishOptions(t *testing.T, db *gorm.DB) dishOptions {
	t.Helper()
	restaurantShop(t, db, 0, common.CounterFlowPayFirst)
	d := dishOptions{dish: seedProduct(t, db, "MN-014", "Nasi Goreng Kampung", 32000)}
	d.level = group(t, db, d.dish, "Level pedas", true, 1, 1)
	d.lvl0 = option(t, db, d.level, "Level 0", 0, 1)
	d.lvl3 = option(t, db, d.level, "Level 3", 0, 2)
	d.tambahan = group(t, db, d.dish, "Tambahan", false, 3, 2)
	d.telur = option(t, db, d.tambahan, "Telur ceplok", 4000, 1)
	d.kerupuk = option(t, db, d.tambahan, "Kerupuk", 2000, 2)
	d.ayam = option(t, db, d.tambahan, "Ayam suwir", 6000, 3)
	d.sosis = option(t, db, d.tambahan, "Sosis", 3000, 4, soldOut)
	d.nasi = group(t, db, d.dish, "Nasi", false, 1, 3)
	d.normal = option(t, db, d.nasi, "Normal", 0, 1, isDefault)
	d.besar = option(t, db, d.nasi, "Porsi besar", 5000, 2)
	return d
}

func addPicks(svc *salesvc.SaleService, ctx context.Context, saleID, product string, qty int32, note string, ids ...string) (*posifacev1.Sale, error) {
	r, err := svc.AddItem(ctx, connect.NewRequest(&posifacev1.AddItemRequest{
		SaleId: saleID, ProductId: product, Qty: qty, OptionIds: ids, Note: note, OptionsChosen: true,
	}))
	if err != nil {
		return nil, err
	}
	return r.Msg.Sale, nil
}

// acceptance: RESTO-51
func TestAddItem_OptionsPriceTheLineAndSplitIt(t *testing.T) {
	t.Parallel()
	svc, ctx, db, _ := newSaleSvc(t)
	d := seedDishOptions(t, db)
	id := startDraft(t, svc, ctx)

	// Level 3 + Telur ceplok, 2 portions: (32.000 + 4.000) x 2.
	s, err := addPicks(svc, ctx, id, d.dish, 2, " tanpa  bawang ", d.lvl3, d.telur)
	require.NoError(t, err)
	require.Len(t, s.Items, 1)
	it := s.Items[0]
	require.Equal(t, int64(36000), it.UnitPriceSnapshot)
	require.Equal(t, int64(4000), it.OptionsPrice)
	require.Equal(t, int64(72000), it.LineTotal)
	require.Equal(t, "tanpa bawang", it.Note)
	require.Len(t, it.Options, 2)
	require.Equal(t, "Level pedas", it.Options[0].GroupName)
	require.Equal(t, "Level 3", it.Options[0].Name)
	require.Equal(t, "Telur ceplok", it.Options[1].Name)
	require.Equal(t, int64(4000), it.Options[1].PriceDelta)

	// The same picks (in another order) and note add to that line.
	s, err = addPicks(svc, ctx, id, d.dish, 1, "tanpa bawang", d.telur, d.lvl3)
	require.NoError(t, err)
	require.Len(t, s.Items, 1)
	require.Equal(t, int32(3), s.Items[0].Qty)

	// Other picks, or the same picks with another note, are lines of their own.
	s, err = addPicks(svc, ctx, id, d.dish, 1, "", d.lvl0)
	require.NoError(t, err)
	require.Len(t, s.Items, 2)
	s, err = addPicks(svc, ctx, id, d.dish, 1, "pisah saus", d.lvl0)
	require.NoError(t, err)
	require.Len(t, s.Items, 3)
	require.Equal(t, int64(3*36000+32000+32000), s.Subtotal)
}

// acceptance: RESTO-52
func TestAddItem_OptionRulesAreChecked(t *testing.T) {
	t.Parallel()
	svc, ctx, db, _ := newSaleSvc(t)
	d := seedDishOptions(t, db)
	other := seedProduct(t, db, "MN-2", "Es Teh", 8000)
	otherGroup := group(t, db, other, "Gula", false, 1, 1)
	foreign := option(t, db, otherGroup, "Less sugar", 0, 1)
	id := startDraft(t, svc, ctx)

	_, err := addPicks(svc, ctx, id, d.dish, 1, "", d.telur) // no Level pedas
	requireToken(t, err, connect.CodeFailedPrecondition, salesvc.OptionRequiredToken)
	_, err = addPicks(svc, ctx, id, d.dish, 1, "", d.lvl0, d.lvl3) // pick-one group, two picks
	requireToken(t, err, connect.CodeInvalidArgument, salesvc.OptionTooManyToken)
	_, err = addPicks(svc, ctx, id, d.dish, 1, "", d.lvl0, d.sosis)
	requireToken(t, err, connect.CodeFailedPrecondition, salesvc.OptionSoldOutToken)
	_, err = addPicks(svc, ctx, id, d.dish, 1, "", d.lvl0, foreign)
	requireToken(t, err, connect.CodeInvalidArgument, salesvc.OptionInvalidToken)
	_, err = addPicks(svc, ctx, id, d.dish, 1, "", d.lvl0, d.lvl0)
	requireToken(t, err, connect.CodeInvalidArgument, salesvc.OptionInvalidToken)
	long := make([]rune, common.MaxNoteLen+1)
	for i := range long {
		long[i] = 'a'
	}
	_, err = addPicks(svc, ctx, id, d.dish, 1, string(long), d.lvl0)
	requireToken(t, err, connect.CodeInvalidArgument, salesvc.NoteTooLongToken)

	// Tambahan takes up to 3.
	s, err := addPicks(svc, ctx, id, d.dish, 1, "", d.lvl0, d.telur, d.kerupuk, d.ayam)
	require.NoError(t, err)
	require.Equal(t, int64(32000+4000+2000+6000), s.Items[0].UnitPriceSnapshot)
	require.NoError(t, db.Model(&model.MenuOptionGroup{}).Where("id = ?", d.tambahan).Update("max_select", 2).Error)
	_, err = addPicks(svc, ctx, id, d.dish, 1, "", d.lvl3, d.telur, d.kerupuk, d.ayam)
	requireToken(t, err, connect.CodeInvalidArgument, salesvc.OptionTooManyToken)
}

// acceptance: RESTO-53
func TestAddItem_AScanPicksTheDefaults(t *testing.T) {
	t.Parallel()
	svc, ctx, db, _ := newSaleSvc(t)
	d := seedDishOptions(t, db)
	id := startDraft(t, svc, ctx)

	// Level pedas has no default: a plain add (a scan) cannot fill it.
	_, err := svc.AddItem(ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: id, ProductId: d.dish, Qty: 1}))
	requireToken(t, err, connect.CodeFailedPrecondition, salesvc.OptionRequiredToken)

	require.NoError(t, db.Model(&model.MenuOption{}).Where("id = ?", d.lvl0).Update("is_default", true).Error)
	r, err := svc.AddItem(ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: id, ProductId: d.dish, Qty: 1}))
	require.NoError(t, err)
	names := []string{}
	for _, o := range r.Msg.Sale.Items[0].Options {
		names = append(names, o.Name)
	}
	require.Equal(t, []string{"Level 0", "Normal"}, names)

	// The dialog's own choice is kept as sent: Nasi left empty stays empty.
	s, err := addPicks(svc, ctx, id, d.dish, 1, "", d.lvl0)
	require.NoError(t, err)
	require.Len(t, s.Items, 2)
	require.Len(t, s.Items[1].Options, 1)
}

// acceptance: RESTO-57
func TestAddItem_OptionsOutsideARestaurant(t *testing.T) {
	t.Parallel()
	svc, ctx, db, _ := newSaleSvc(t)
	d := seedDishOptions(t, db)
	// The shop is a retail shop now: the groups stay, dormant.
	require.NoError(t, common.SetBussinessType(context.Background(), db, common.BussinessTypeRetail))
	id := startDraft(t, svc, ctx)

	_, err := addPicks(svc, ctx, id, d.dish, 1, "", d.lvl3)
	requireToken(t, err, connect.CodeFailedPrecondition, salesvc.OptionsNotAvailableToken)
	r, err := svc.AddItem(ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: id, ProductId: d.dish, Qty: 1}))
	require.NoError(t, err, "the required group is not read outside a restaurant")
	require.Empty(t, r.Msg.Sale.Items[0].Options)
	require.Equal(t, int64(32000), r.Msg.Sale.Items[0].UnitPriceSnapshot)
}
