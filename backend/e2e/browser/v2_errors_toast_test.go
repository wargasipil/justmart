package browser

import (
	"regexp"
	"testing"
	"time"

	"github.com/wargasipil/san_e2e"
)

// The failed toast's second line (card E6, San 2026-12-23 "1a"): a refusal
// the shop can read shows only the time; a hidden server error shows its
// reference and the time, the code the owner reads out over the phone. Never
// a Connect code word ("FAILED_PRECONDITION"), a number or "HTTP 500".

var toastCodeLeak = regexp.MustCompile(`[A-Z]{2,}_[A-Z]+|INTERNAL|UNAVAILABLE|HTTP|NETWORK`)

// A typed refusal (paying for more than the shelf holds) toasts its sentence
// with only the time under it.
// acceptance: ERR-51
func TestV2Errors_TypedToastShowsOnlyTheTime(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	pct := s.Product(t, "PC"+m, "Paracetamol 500 "+m, "strip", 4500)
	s.Stock(t, pct, "LP"+m, 3, 3000)

	p := s.OwnerPage(t)
	p.Goto("/pos")
	errAddToCart(p, pct.GetSku(), "strip", 5)
	errPayCash(p, "50000")
	san_e2e.Expect(p.Text("Stok Paracetamol 500 " + m + " tinggal 3 strip, diminta 5 strip").First()).ToBeVisible()
	code := p.TestID("toast-code").First()
	san_e2e.Expect(code).ToHaveText(`/^\d{2}:\d{2}$/`)
	if got := code.InnerText(); toastCodeLeak.MatchString(got) {
		t.Fatalf("toast code line leaks a code word: %q", got)
	}
	time.Sleep(time.Second) // the toast's slide-in, for the screenshot
	errShot(p, "err-toast-typed-1280")
}

// A hidden server error toasts "Terjadi kesalahan (kode X)." with "X · HH:MM"
// under it: the same reference, never INTERNAL.
// acceptance: ERR-52
func TestV2Errors_HiddenToastShowsTheReference(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	db := errDB(t, s)
	if err := db.Exec(`CREATE TRIGGER err_e2e_toast BEFORE INSERT ON products
		BEGIN SELECT RAISE(ABORT, 'forced failure for the ERR-52 test'); END`).Error; err != nil {
		t.Fatal(err)
	}

	p := s.OwnerPage(t)
	p.Goto("/products/new")
	p.CSS(`input[name="name"]`).Fill("Vitamin C " + m)
	p.CSS(`input[name="sku"]`).Fill("VC" + m)
	p.CSS(`input[name="unit"]`).Fill("tablet")
	p.Label("Harga jual, baris 1").Fill("1500")
	p.Role("button", "Simpan").Last().Click()

	msg := p.Text(`/^Terjadi kesalahan \(kode [A-Z0-9]{6}\)\.$/`).First()
	san_e2e.Expect(msg).ToBeVisible()
	ref := refRe.FindStringSubmatch(msg.InnerText())
	if ref == nil {
		t.Fatalf("no reference in %q", msg.InnerText())
	}
	code := p.TestID("toast-code").First()
	san_e2e.Expect(code).ToHaveText(`/^` + ref[1] + ` · \d{2}:\d{2}$/`)
	time.Sleep(time.Second) // the toast's slide-in, for the screenshot
	errShot(p, "err-toast-hidden-1280")
}
