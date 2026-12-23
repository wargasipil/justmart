package browser

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/wargasipil/san_e2e"
)

// Pengaturan ▸ Pembaruan ▸ Perbarui sekarang against a fake GitHub whose zip
// arrives slowly (v2.0.2, card P5): the server downloads in the background,
// the page shows a progress bar with MB done / total, then "diunduh"; a bad
// file says why and Coba lagi starts again.

// slowGitHubRelease: the API is rate-limited, the github.com redirect names
// v2.0.2, and the portable zip is served in two halves: the second waits for
// the test (gate) so the page can be seen mid-download.
type slowGitHubRelease struct {
	srv      *httptest.Server
	zip      []byte
	gate     chan struct{}
	badSum   atomic.Bool
	zipCalls atomic.Int32
}

func newSlowGitHubRelease(t *testing.T) *slowGitHubRelease {
	t.Helper()
	f := &slowGitHubRelease{gate: make(chan struct{})}
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	w, err := zw.CreateHeader(&zip.FileHeader{Name: "justmart-portable-2.0.2/justmart.exe", Method: zip.Store})
	if err != nil {
		t.Fatal(err)
	}
	_, _ = w.Write(bytes.Repeat([]byte("JUSTMART-2.0.2-"), 3_000_000/15)) // ~3 MB
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	f.zip = buf.Bytes()
	sum := sha256.Sum256(f.zip)
	good := hex.EncodeToString(sum[:])
	const dl = "/owner/name/releases/download/v2.0.2/justmart-portable-2.0.2.zip"
	f.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch p := r.URL.Path; {
		case strings.HasPrefix(p, "/repos/"):
			w.Header().Set("X-RateLimit-Remaining", "0")
			http.Error(w, `{"message":"API rate limit exceeded"}`, http.StatusForbidden)
		case p == "/owner/name/releases/latest":
			w.Header().Set("Location", "/owner/name/releases/tag/v2.0.2")
			w.WriteHeader(http.StatusFound)
		case p == dl:
			f.zipCalls.Add(1)
			w.Header().Set("Content-Length", strconv.Itoa(len(f.zip)))
			w.WriteHeader(http.StatusOK)
			half := len(f.zip) * 2 / 5
			_, _ = w.Write(f.zip[:half])
			w.(http.Flusher).Flush()
			select {
			case <-f.gate:
			case <-r.Context().Done():
				return
			}
			_, _ = w.Write(f.zip[half:])
		case p == dl+".sha256":
			s := good
			if f.badSum.Load() {
				s = strings.Repeat("0", 64)
			}
			_, _ = w.Write([]byte(s + "  justmart-portable-2.0.2.zip\n"))
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(func() {
		select {
		case <-f.gate:
		default:
			close(f.gate)
		}
		f.srv.Close()
	})
	return f
}

func (f *slowGitHubRelease) open() { close(f.gate) }

// waitDownloadEnds: when the test ends (also on a failure), let the held zip
// through and wait for the shop's background download to leave its work
// folder, so the shop's temp dir can be removed (Windows keeps open files).
// Registered after NewShop, so it runs before the shop's own cleanup.
func waitDownloadEnds(t *testing.T, gh *slowGitHubRelease, s *Shop) {
	t.Cleanup(func() {
		select {
		case <-gh.gate:
		default:
			close(gh.gate)
		}
		work := filepath.Join(filepath.Dir(s.DBPath), "stage", ".update")
		for i := 0; i < 100; i++ {
			if _, err := os.Stat(work); os.IsNotExist(err) {
				return
			}
			time.Sleep(100 * time.Millisecond)
		}
	})
}

// updShot saves a screenshot once animations have settled.
func updShot(p *san_e2e.Page, name string) {
	p.Evaluate(`new Promise(r => setTimeout(r, 900))`, nil)
	dir := filepath.Join("e2e-artifacts", "shots")
	_ = os.MkdirAll(dir, 0o755)
	p.Screenshot(filepath.Join(dir, name+".png"))
}

// acceptance: UPD-28
func TestV2Updates_DownloadShowsProgressThenStaged(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("self-apply (Perbarui sekarang) is Windows-only")
	}
	t.Parallel()
	gh := newSlowGitHubRelease(t)
	s := NewShop(t, V2(), UpdateServer(gh.srv.URL), Version("2.0.1"))
	waitDownloadEnds(t, gh, s)

	p := s.OwnerPage(t)
	p.Goto("/settings?section=updates")
	san_e2e.Expect(p.Text("Ada pembaruan: v2.0.2").First()).ToBeVisible()
	p.Role("button", "Perbarui sekarang").Click()
	ask := p.Role("alertdialog", "")
	san_e2e.Expect(ask).ToContainText("Perbarui ke v2.0.2?")
	ask.Role("button", "Perbarui sekarang").Click()

	// Mid-download: the bar and the MB figures (the zip holds at 40%).
	text := p.TestID("update-download-text")
	san_e2e.Expect(text).ToContainText("Mengunduh v2.0.2: 1,2 MB dari 3,0 MB")
	san_e2e.Expect(p.Role("progressbar", "Unduhan pembaruan")).ToHaveAttr("aria-valuenow", "39.9")
	san_e2e.Expect(p.Text("Unduhan berjalan di server: halaman ini boleh ditutup.")).ToBeVisible()
	san_e2e.Expect(p.Role("button", "Perbarui sekarang")).ToBeHidden()
	updShot(p, "upd-downloading-1280")

	ph := s.OwnerPage(t, Phone())
	ph.Goto("/settings?section=updates")
	san_e2e.Expect(ph.TestID("update-download-text")).ToContainText("1,2 MB dari 3,0 MB")
	NoSideScroll(t, ph)
	updShot(ph, "upd-downloading-390")

	// Clicking again elsewhere joins the same download (one zip request).
	gh.open()
	san_e2e.Expect(p.TestID("update-staged")).ToHaveText("v2.0.2 diunduh: jalankan ulang Justmart untuk menyelesaikan")
	san_e2e.Expect(p.TestID("update-download")).ToBeHidden()
	san_e2e.Expect(ph.TestID("update-staged")).ToBeVisible()
	if got := gh.zipCalls.Load(); got != 1 {
		t.Fatalf("zip requests = %d, want 1", got)
	}
	updShot(p, "upd-staged-1280")
}

// acceptance: UPD-29
func TestV2Updates_BadFileSaysWhyAndRetries(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("self-apply (Perbarui sekarang) is Windows-only")
	}
	t.Parallel()
	gh := newSlowGitHubRelease(t)
	gh.open() // no hold: straight through
	gh.badSum.Store(true)
	s := NewShop(t, V2(), UpdateServer(gh.srv.URL), Version("2.0.1"))
	waitDownloadEnds(t, gh, s)

	p := s.OwnerPage(t)
	p.Goto("/settings?section=updates")
	p.Role("button", "Perbarui sekarang").Click()
	p.Role("alertdialog", "").Role("button", "Perbarui sekarang").Click()
	failed := p.TestID("update-download-failed")
	san_e2e.Expect(failed).ToContainText("File unduhan rusak (tidak cocok dengan checksum), jadi tidak dipasang. Coba lagi.")
	san_e2e.Expect(p.TestID("update-staged")).ToBeHidden()
	updShot(p, "upd-failed-1280")
	ph := s.OwnerPage(t, Phone())
	ph.Goto("/settings?section=updates")
	san_e2e.Expect(ph.TestID("update-download-failed")).ToBeVisible()
	NoSideScroll(t, ph)
	updShot(ph, "upd-failed-390")

	// The release is fixed: Coba lagi downloads again and stages it.
	gh.badSum.Store(false)
	failed.Role("button", "Coba lagi").Click()
	san_e2e.Expect(p.TestID("update-staged")).ToHaveText("v2.0.2 diunduh: jalankan ulang Justmart untuk menyelesaikan")
	if got := gh.zipCalls.Load(); got != 2 {
		t.Fatalf("zip requests = %d, want 2", got)
	}
}
