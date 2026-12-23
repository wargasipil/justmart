package browser

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	financev1 "github.com/justmart/backend/gen/finance_iface/v1"
	purchasingv1 "github.com/justmart/backend/gen/purchasing_iface/v1"
)

// Typed errors in the purchasing and money screens (card E4, docs/errors.md):
// a refusal names the restock line with its unit and what remains, or the
// day the books are closed through, in the shop's words.

// Receiving more than is still to come (another delivery was entered while
// the form was open) is refused naming the product, the unit and what remains;
// nothing arrives (desktop and phone).
// acceptance: ERR-39
func TestV2Errors_ReceiveMoreThanRemainsNamesTheLine(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	ctx := context.Background()
	m := marker()
	prod := unitProduct(t, s, m)
	box := unitID(t, prod, "box")
	sup := s.Supplier(t, "ER"+m, "Pemasok Sisa "+m)
	tok := stkAdmin(t, s, "Admin "+m)
	name := prod.GetName()

	for i, phone := range []bool{false, true} {
		// 3 box ordered and sent.
		o := rpc(s.As.POs.CreatePurchaseOrder(ctx, connect.NewRequest(&purchasingv1.CreatePurchaseOrderRequest{
			SupplierId: sup.GetId(),
			Items:      []*purchasingv1.PurchaseOrderItemInput{{ProductId: prod.GetId(), ProductUnitId: box, OrderedQty: 3, PackCostPrice: 65000}},
		}))).Must(t, "CreatePurchaseOrder").GetOrder()
		rpc(s.As.POs.SendPurchaseOrder(ctx, connect.NewRequest(&purchasingv1.SendPurchaseOrderRequest{Id: o.GetId()}))).Must(t, "SendPurchaseOrder")
		itemID := o.GetItems()[0].GetId()

		var p *san_e2e.Page
		if phone {
			p = s.Page(t, tok, s.MainWarehouse, Phone())
		} else {
			p = s.Page(t, tok, s.MainWarehouse)
		}
		p.Goto("/purchasing/" + o.GetId())
		p.Role("button", "/^Terima (barang|sisa)$/").First().Click()
		dlg := p.TestID("receive-dialog")
		san_e2e.Expect(dlg).ToBeVisible()
		san_e2e.Expect(dlg.TestID("recv-" + itemID + "-left")).ToContainText("sisa 3 box")
		dashReceiveLine(dlg, name, "3", "ER-"+m+string(rune('A'+i)))

		// Meanwhile 1 box is received by someone else.
		rpc(s.As.Receipts.CreateReceipt(ctx, connect.NewRequest(&purchasingv1.CreateReceiptRequest{
			PurchaseOrderId: o.GetId(),
			Lines: []*purchasingv1.ReceiveLineInput{{
				PurchaseOrderItemId: itemID, ProductUnitId: box, Qty: 1, ExpiryDate: "2099-12-31", BatchNumber: "OTHER-" + m + string(rune('A'+i)),
			}},
		}))).Must(t, "CreateReceipt")

		dlg.Role("button", "/^Terima 3 box/").Click()
		want := name + ": diterima 3 box, padahal sisa yang belum datang tinggal 2 box."
		san_e2e.Expect(p.Text(want).First()).ToBeVisible()
		got := rpc(s.As.POs.GetPurchaseOrder(ctx, connect.NewRequest(&purchasingv1.GetPurchaseOrderRequest{Id: o.GetId()}))).
			Must(t, "GetPurchaseOrder").GetOrder().GetItems()[0].GetReceivedQty()
		if got != 100 {
			t.Fatalf("after the refused delivery %d tablets received, want 100 (the other 1 box only)", got)
		}
		time.Sleep(time.Second) // the toast's slide-in, for the screenshot
		if phone {
			NoSideScroll(t, p)
			errShot(p, "err-receive-exceeds-390")
		} else {
			errShot(p, "err-receive-exceeds-1280")
		}
	}
}

// A hand posting dated inside the closed period (Tutup buku) is refused on
// the date field, naming the day the books are closed through and the date
// refused; the balance does not move (desktop and phone).
// acceptance: ERR-40
func TestV2Errors_ClosedPeriodNamesTheClosingDay(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	ctx := context.Background()
	m := marker()
	acc := finAccount(t, s, financev1.AccountType_ACCOUNT_TYPE_CASH, "Kas Tutup "+m, 1_000_000, 30*24*time.Hour)
	cat := rpc(s.As.Finance.CreateFinanceCategory(ctx, connect.NewRequest(&financev1.CreateFinanceCategoryRequest{
		Kind: financev1.CategoryKind_CATEGORY_KIND_EXPENSE, Name: "Sewa " + m,
	}))).Must(t, "CreateFinanceCategory").GetCategory()
	now := time.Now()
	closed := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.Local).AddDate(0, 0, -3)
	rpc(s.As.Finance.CloseBooks(ctx, connect.NewRequest(&financev1.CloseBooksRequest{ClosedThrough: closed.Format(time.DateOnly)}))).
		Must(t, "CloseBooks")
	day := closed.AddDate(0, 0, -2)

	for _, phone := range []bool{false, true} {
		var p *san_e2e.Page
		if phone {
			p = s.OwnerPage(t, Phone())
		} else {
			p = s.OwnerPage(t)
		}
		p.Goto("/cash-bank/" + acc.GetId())
		p.Role("button", "Catat transaksi").First().Click()
		dlg := p.Role("dialog", "Catat transaksi")
		san_e2e.Expect(dlg).ToBeVisible()
		dlg.Label("/^Jumlah/").Fill("250000")
		chooseNamed(dlg, "Kategori", cat.GetName())
		date := dlg.Role("combobox", "Tanggal")
		date.Fill(finDayText(day))
		date.Press("Enter")
		dlg.Role("button", "Simpan").Click()
		want := "Buku sudah ditutup sampai " + idDate(closed) + ". Tanggal " + idDate(day) +
			" tidak bisa dicatat; pilih tanggal sesudahnya atau buka buku dulu."
		san_e2e.Expect(dlg.Text(want).First()).ToBeVisible()
		san_e2e.Expect(dlg).ToBeVisible() // the dialog stays open on the field error
		if b := finBalance(t, s, acc.GetId()); b != 1_000_000 {
			t.Fatalf("balance after the refused expense = %d, want 1000000", b)
		}
		time.Sleep(500 * time.Millisecond)
		if phone {
			NoSideScroll(t, p)
			errShot(p, "err-period-closed-390")
		} else {
			errShot(p, "err-period-closed-1280")
		}
		p.Press("Escape")
	}
}
