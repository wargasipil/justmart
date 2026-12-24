package browser

import (
	"testing"

	"github.com/wargasipil/san_e2e"
)

// The FAQ tutorial videos play in the manual (card UM4): the refund video sits
// under Riwayat pesanan's Refund section with its poster and title, its file
// is served, and the browser really plays it.
//
// acceptance: MAN-17
func TestManual_PagePlaysItsFaqVideo(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), WithManual())
	p := s.OwnerPage(t)
	p.Goto("/manual/toko/pesanan")
	san_e2e.Expect(p.Role("heading", "Refund (pengembalian barang)").First()).ToBeVisible()

	fig := p.CSS(`figure[data-video="can-an-order-be-cancelled"]`)
	san_e2e.Expect(fig).ToBeVisible()
	san_e2e.Expect(fig).ToContainText("Video: Pesanan yang sudah selesai, bisa dibatalkan?")

	// The figure is in the Refund section: the nearest h2 above it.
	var section string
	p.Evaluate(`(() => {
	  const fig = document.querySelector('figure[data-video="can-an-order-be-cancelled"]');
	  const hs = [...document.querySelectorAll("h2")].filter((h) => h.compareDocumentPosition(fig) & Node.DOCUMENT_POSITION_FOLLOWING);
	  return hs.length ? hs[hs.length - 1].textContent.trim() : "";
	})()`, &section)
	if section != "Refund (pengembalian barang)" {
		t.Fatalf("the video sits under %q, want the Refund section", section)
	}

	// Poster and video are served, and the video plays (muted: a headless
	// browser blocks unmuted autoplay).
	var res string
	p.Evaluate(`(async () => {
	  const v = document.querySelector('figure[data-video="can-an-order-be-cancelled"] video');
	  const poster = await fetch(v.poster);
	  if (!poster.ok) return "poster " + poster.status;
	  v.scrollIntoView();
	  v.muted = true;
	  v.preload = "auto";
	  try { await v.play(); } catch (e) { return "play: " + e; }
	  const t0 = v.currentTime;
	  await new Promise((r) => setTimeout(r, 1500));
	  if (!(v.currentTime > t0)) return "time did not advance: " + v.currentTime + " error " + (v.error && v.error.code);
	  v.pause();
	  return "ok " + v.videoWidth + "x" + v.videoHeight;
	})()`, &res)
	if res != "ok 1280x720" {
		t.Fatalf("video: %s", res)
	}
}
