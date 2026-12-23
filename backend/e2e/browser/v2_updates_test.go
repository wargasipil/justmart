package browser

import (
	"net/http"
	"net/http/httptest"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/wargasipil/san_e2e"
)

// Pengaturan ▸ Pembaruan against a fake GitHub (v2.0.1, card P4): the check
// says why it failed, uses the github.com redirect when the API refuses, and
// the server cache keeps the bell + the page to one GitHub call.

// fakeGitHubRelease plays api.github.com (/repos/...) and github.com
// (/owner/name/releases/latest) for a shop's update check.
type fakeGitHubRelease struct {
	srv      *httptest.Server
	apiCalls atomic.Int32
}

// newFakeGitHubRelease: the API always answers 403 rate-limited; webTag ""
// makes the github.com redirect fail too (404), else it names that tag.
func newFakeGitHubRelease(t *testing.T, webTag string) *fakeGitHubRelease {
	t.Helper()
	f := &fakeGitHubRelease{}
	f.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasPrefix(r.URL.Path, "/repos/"):
			f.apiCalls.Add(1)
			w.Header().Set("X-RateLimit-Remaining", "0")
			http.Error(w, `{"message":"API rate limit exceeded"}`, http.StatusForbidden)
		case r.URL.Path == "/owner/name/releases/latest" && webTag != "":
			w.Header().Set("Location", "/owner/name/releases/tag/"+webTag)
			w.WriteHeader(http.StatusFound)
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(f.srv.Close)
	return f
}

func (f *fakeGitHubRelease) waitAPICalls(t *testing.T, want int32) {
	t.Helper()
	deadline := time.Now().Add(15 * time.Second)
	for f.apiCalls.Load() < want && time.Now().Before(deadline) {
		time.Sleep(100 * time.Millisecond)
	}
	if got := f.apiCalls.Load(); got != want {
		t.Fatalf("GitHub API calls = %d, want %d", got, want)
	}
}

// acceptance: UPD-15, UPD-18
func TestV2Updates_RateLimitedSaysBusyAndCheckAgainForces(t *testing.T) {
	t.Parallel()
	gh := newFakeGitHubRelease(t, "")
	s := NewShop(t, V2(), UpdateServer(gh.srv.URL), Version("2.0.0"))

	p := s.OwnerPage(t)
	p.Goto("/settings?section=updates")
	msg := p.TestID("update-check-failed")
	san_e2e.Expect(msg).ToHaveText("Server pembaruan sedang sibuk. Coba lagi beberapa menit lagi.")
	// The bell and the page asked the shop; the shop asked GitHub once.
	time.Sleep(500 * time.Millisecond)
	gh.waitAPICalls(t, 1)

	// Opening the page again reads the shop's cached answer: still one call.
	p.Goto("/settings?section=updates")
	san_e2e.Expect(msg).ToBeVisible()
	time.Sleep(500 * time.Millisecond)
	gh.waitAPICalls(t, 1)

	// Periksa lagi skips the cache.
	p.Role("button", "Periksa lagi").Click()
	gh.waitAPICalls(t, 2)
	san_e2e.Expect(msg).ToHaveText("Server pembaruan sedang sibuk. Coba lagi beberapa menit lagi.")
}

// acceptance: UPD-16
func TestV2Updates_FallbackShowsTheNewVersion(t *testing.T) {
	t.Parallel()
	gh := newFakeGitHubRelease(t, "v2.0.1")
	s := NewShop(t, V2(), UpdateServer(gh.srv.URL), Version("2.0.0"))

	p := s.OwnerPage(t)
	p.Goto("/settings?section=updates")
	san_e2e.Expect(p.Text("Ada pembaruan: v2.0.1").First()).ToBeVisible()
	san_e2e.Expect(p.TestID("update-check-failed")).ToBeHidden()
	notes := p.Role("link", "Lihat catatan rilis")
	san_e2e.Expect(notes).ToBeVisible()
	san_e2e.Expect(notes).ToHaveAttr("href", gh.srv.URL+"/owner/name/releases/tag/v2.0.1")
	if runtime.GOOS == "windows" {
		// The download URLs come from the release convention, so the
		// portable build can still update itself.
		san_e2e.Expect(p.Role("button", "Perbarui sekarang")).ToBeVisible()
	}
}
