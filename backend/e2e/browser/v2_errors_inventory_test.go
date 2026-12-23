package browser

import (
	"context"
	"net/http"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/gen/inventory_iface/v1/inventoryifacev1connect"
	unitv1 "github.com/justmart/backend/gen/unit_iface/v1"
	"github.com/justmart/backend/gen/unit_iface/v1/unitifacev1connect"
)

// Typed errors in the inventory screens (card E3, docs/errors.md): a refusal
// names the lot, the warehouse and what is left, or the record that already
// has a name, in the shop's words.

// invUnits is the unit catalog client, as the owner.
func invUnits(s *Shop) unitifacev1connect.UnitServiceClient {
	return unitifacev1connect.NewUnitServiceClient(http.DefaultClient, s.URL+"/api", connect.WithInterceptors(bearer(s.Owner.Access)))
}

// A transfer the source can no longer cover (the lot was written down while
// the form was open) is refused naming the product, the lot, the warehouse
// and what the lot holds; nothing moves (desktop and phone).
// acceptance: ERR-32
func TestV2Errors_TransferShortNamesTheLot(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	src := s.Warehouse(t, "GS"+m[len(m)-4:], "Gudang Samping "+m)

	for _, phone := range []bool{false, true} {
		sku := "MG" + m
		if phone {
			sku = "MP" + m
		}
		prod := s.Product(t, sku, "Minyak Goreng "+sku, "pcs", 18000)
		lot := stkLot(t, s, src.ID, prod, "LOT-"+sku, stkDay(200), 10, 14000)
		var p *san_e2e.Page
		if phone {
			p = s.OwnerPage(t, Phone())
		} else {
			p = s.OwnerPage(t)
		}
		p.Goto("/warehouses/" + src.ID)
		p.Role("button", "Pindahkan stok").First().Click()
		dlg := p.Role("dialog", "")
		san_e2e.Expect(dlg).ToBeVisible()
		san_e2e.Expect(dlg.TestID("from")).ToContainText(src.Name)
		stkPickProduct(dlg, prod)
		dlg.Label("Jumlah " + prod.GetName()).Fill("8")
		san_e2e.Expect(dlg.TestID("pick-" + prod.GetSku()).First()).ToContainText(lot.GetBatchNumber())

		// Meanwhile 5 of the lot are written off (someone else's correction).
		rpc(s.As.Movements.RecordMovement(context.Background(), stkIn(src.ID, &inventoryv1.RecordMovementRequest{
			BatchId: lot.GetId(), Qty: -5, Type: inventoryv1.MovementType_MOVEMENT_TYPE_WRITE_OFF, Reason: "rusak",
		}))).Must(t, "RecordMovement")

		dlg.Role("button", "/^Pindahkan 1 /").Click()
		want := "Stok " + prod.GetName() + " lot " + lot.GetBatchNumber() + " di " + src.Name + " tinggal 5 pcs, diminta 8 pcs"
		san_e2e.Expect(p.Text(want).First()).ToBeVisible()
		if got := stkOnHand(t, s, src.ID, prod); got != 5 {
			t.Fatalf("the lot holds %d after the refused transfer, want 5", got)
		}
		time.Sleep(time.Second) // the toast's slide-in, for the screenshot
		if phone {
			NoSideScroll(t, p)
			errShot(p, "err-transfer-short-390")
		} else {
			errShot(p, "err-transfer-short-1280")
		}
	}
}

// A taken category name is refused on the name field, naming the category
// that has it (desktop and phone).
// acceptance: ERR-33
func TestV2Errors_TakenCategoryNameOnTheField(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	cats := retCategories(s)
	other := rpc(cats.CreateCategory(context.Background(), connect.NewRequest(&inventoryv1.CreateCategoryRequest{
		Name: "Minuman " + m,
	}))).Must(t, "CreateCategory").GetCategory()

	for _, phone := range []bool{false, true} {
		var p *san_e2e.Page
		if phone {
			p = s.OwnerPage(t, Phone())
		} else {
			p = s.OwnerPage(t)
		}
		p.Goto("/inventory/categories")
		p.Role("button", "Tambah kategori").First().Click()
		add := p.Role("dialog", "Tambah kategori")
		san_e2e.Expect(add).ToBeVisible()
		add.CSS(`input[name="name"]`).Fill("minuman " + m)
		add.Role("button", "Simpan").Click()
		want := "Nama minuman " + m + " sudah dipakai " + other.GetName()
		san_e2e.Expect(add.Text(want).First()).ToBeVisible()
		san_e2e.Expect(add).ToBeVisible() // the dialog stays open on the field error
		time.Sleep(500 * time.Millisecond)
		if phone {
			NoSideScroll(t, p)
			errShot(p, "err-category-taken-390")
		} else {
			errShot(p, "err-category-taken-1280")
		}
		p.Press("Escape")
	}
}

// A taken unit name in Pengaturan > Satuan is refused on the field, naming
// the unit that has it (desktop and phone).
// acceptance: ERR-34
func TestV2Errors_TakenUnitNameOnTheField(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	other := rpc(invUnits(s).CreateUnitBase(context.Background(), connect.NewRequest(&unitv1.CreateUnitBaseRequest{
		Name: "kapsul" + m,
	}))).Must(t, "CreateUnitBase").GetBase()

	for _, phone := range []bool{false, true} {
		var p *san_e2e.Page
		if phone {
			p = s.OwnerPage(t, Phone())
		} else {
			p = s.OwnerPage(t)
		}
		p.Goto("/settings?section=units")
		in := p.CSS(`#set-unit-new`)
		in.Fill(other.GetName())
		in.Press("Enter")
		want := "Nama " + other.GetName() + " sudah dipakai " + other.GetName()
		san_e2e.Expect(p.Text(want).First()).ToBeVisible()
		san_e2e.Expect(p.CSS(`#set-unit-new[aria-invalid="true"]`)).ToBeVisible()
		if phone {
			NoSideScroll(t, p)
			errShot(p, "err-unit-taken-390")
		} else {
			errShot(p, "err-unit-taken-1280")
		}
	}
}

var _ inventoryifacev1connect.CategoryServiceClient // the category client comes from retCategories
