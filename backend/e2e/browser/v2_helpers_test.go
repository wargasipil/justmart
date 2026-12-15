package browser

import (
	"fmt"
	"testing"

	"github.com/wargasipil/san_e2e"
)

// Helpers for the frontend_v2 screens (NewShop(t, V2())). Its pages open in
// Indonesian, so the literals in those tests are the shop's own words (the
// same words the acceptance rows use).

// NoSideScroll fails t when the page scrolls sideways (the phone rule: at 390 px
// the document is never wider than the viewport).
func NoSideScroll(t *testing.T, p *san_e2e.Page) {
	t.Helper()
	var r struct{ Scroll, Inner int }
	p.Evaluate(`(() => ({Scroll: document.documentElement.scrollWidth, Inner: window.innerWidth}))()`, &r)
	if r.Scroll > r.Inner {
		t.Fatalf("the page scrolls sideways at %d px: document is %d px wide (%s)", r.Inner, r.Scroll, p.URL())
	}
}

// rp formats whole rupiah the way the id locale prints them ("1.250.000"), as
// a regular expression that also accepts the en grouping ("1,250,000").
func rp(n int64) string {
	s := fmt.Sprintf("%d", n)
	if n < 0 {
		s = s[1:]
	}
	out := ""
	for i, c := range s {
		if i > 0 && (len(s)-i)%3 == 0 {
			out += "[.,]"
		}
		out += string(c)
	}
	return out
}
