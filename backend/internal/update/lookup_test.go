package update

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

// fakeReleases is one httptest server playing both api.github.com (the /repos/
// path) and github.com (the /<repo>/releases/ paths). api decides the API's
// answer per call (1-based), web the redirect's; both count their calls.
type fakeReleases struct {
	srv      *httptest.Server
	apiCalls atomic.Int32
	webCalls atomic.Int32
	files    sync.Map // path -> []byte, served as is (release assets)
}

func newFakeReleases(t *testing.T, api func(n int32, w http.ResponseWriter), web func(w http.ResponseWriter)) *fakeReleases {
	t.Helper()
	f := &fakeReleases{}
	f.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if b, ok := f.files.Load(r.URL.Path); ok {
			_, _ = w.Write(b.([]byte))
			return
		}
		switch {
		case strings.HasPrefix(r.URL.Path, "/repos/"):
			api(f.apiCalls.Add(1), w)
		case strings.HasSuffix(r.URL.Path, "/releases/latest"):
			f.webCalls.Add(1)
			if web == nil {
				http.NotFound(w, r)
				return
			}
			web(w)
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(f.srv.Close)
	return f
}

func (f *fakeReleases) source() Source {
	return Source{APIBase: f.srv.URL, WebBase: f.srv.URL, Repo: "owner/name", RetryDelay: time.Millisecond}
}

func okRelease(tag string) func(int32, http.ResponseWriter) {
	return func(_ int32, w http.ResponseWriter) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"tag_name":"v` + tag + `","body":"notes","html_url":"https://gh/rel","assets":[` +
			`{"name":"justmart-portable-` + tag + `.zip","browser_download_url":"https://dl/z.zip"},` +
			`{"name":"justmart-portable-` + tag + `.zip.sha256","browser_download_url":"https://dl/z.zip.sha256"}]}`))
	}
}

func rateLimited(_ int32, w http.ResponseWriter) {
	w.Header().Set("X-RateLimit-Remaining", "0")
	http.Error(w, `{"message":"API rate limit exceeded"}`, http.StatusForbidden)
}

func redirectTo(tag string) func(http.ResponseWriter) {
	return func(w http.ResponseWriter) {
		w.Header().Set("Location", "/owner/name/releases/tag/v"+tag)
		w.WriteHeader(http.StatusFound)
	}
}

// acceptance: UPD-1
func TestLookup_OK(t *testing.T) {
	t.Parallel()
	f := newFakeReleases(t, okRelease("2.0.1"), nil)
	info, err := Lookup(context.Background(), f.srv.Client(), f.source(), "2.0.0")
	require.NoError(t, err)
	require.True(t, info.Checked)
	require.True(t, info.UpdateAvailable)
	require.Equal(t, "2.0.1", info.Latest)
	require.Equal(t, "notes", info.ReleaseNotes)
	require.Equal(t, "https://dl/z.zip", info.AssetURL)
	require.Equal(t, "https://dl/z.zip.sha256", info.ChecksumURL)
	require.EqualValues(t, 1, f.apiCalls.Load())
	require.EqualValues(t, 0, f.webCalls.Load())
}

// countingTransport fails every request the way a dead network does.
type countingTransport struct{ n atomic.Int32 }

func (c *countingTransport) RoundTrip(*http.Request) (*http.Response, error) {
	c.n.Add(1)
	return nil, errors.New("dial tcp: connection refused")
}

// acceptance: UPD-2
func TestLookup_OfflineAfterExactlyTwoTries(t *testing.T) {
	t.Parallel()
	tr := &countingTransport{}
	src := Source{APIBase: "http://api.invalid", WebBase: "http://web.invalid", Repo: "owner/name", RetryDelay: time.Millisecond}
	info, err := Lookup(context.Background(), &http.Client{Transport: tr}, src, "2.0.0")
	require.Error(t, err)
	require.Equal(t, ReasonOffline, ReasonOf(err))
	require.False(t, info.Checked)
	require.Equal(t, "2.0.0", info.Current)
	// Two API tries, and no fallback: github.com is just as unreachable.
	require.EqualValues(t, 2, tr.n.Load())
}

// The real network error (connection refused on a closed port) is OFFLINE too.
// acceptance: UPD-2
func TestCheck_ConnectionRefusedIsOffline(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.NotFoundHandler())
	url := srv.URL
	srv.Close()
	_, err := Check(context.Background(), http.DefaultClient, url, "owner/name", "2.0.0")
	require.Equal(t, ReasonOffline, ReasonOf(err))
}

// acceptance: UPD-3
func TestLookup_ServerErrorThenOKAfterRetry(t *testing.T) {
	t.Parallel()
	ok := okRelease("2.0.1")
	f := newFakeReleases(t, func(n int32, w http.ResponseWriter) {
		if n == 1 {
			http.Error(w, "boom", http.StatusBadGateway)
			return
		}
		ok(n, w)
	}, nil)
	info, err := Lookup(context.Background(), f.srv.Client(), f.source(), "2.0.0")
	require.NoError(t, err)
	require.True(t, info.Checked)
	require.Equal(t, "2.0.1", info.Latest)
	require.EqualValues(t, 2, f.apiCalls.Load())
	require.EqualValues(t, 0, f.webCalls.Load())
}

// acceptance: UPD-4
func TestLookup_RateLimitedUsesTheRedirect(t *testing.T) {
	t.Parallel()
	f := newFakeReleases(t, rateLimited, redirectTo("2.0.1"))
	info, err := Lookup(context.Background(), f.srv.Client(), f.source(), "2.0.0")
	require.NoError(t, err)
	require.True(t, info.Checked)
	require.True(t, info.UpdateAvailable)
	require.Equal(t, "2.0.1", info.Latest)
	require.Empty(t, info.ReleaseNotes)
	require.Equal(t, f.srv.URL+"/owner/name/releases/tag/v2.0.1", info.ReleaseURL)
	require.Equal(t, f.srv.URL+"/owner/name/releases/download/v2.0.1/justmart-portable-2.0.1.zip", info.AssetURL)
	require.Equal(t, f.srv.URL+"/owner/name/releases/download/v2.0.1/justmart-portable-2.0.1.zip.sha256", info.ChecksumURL)
	// A refusal is not retried against the API.
	require.EqualValues(t, 1, f.apiCalls.Load())
	require.EqualValues(t, 1, f.webCalls.Load())
}

// A 429, and a 403 carrying Retry-After, are rate limits too.
// acceptance: UPD-4
func TestCheck_RateLimitStatuses(t *testing.T) {
	t.Parallel()
	for name, h := range map[string]func(http.ResponseWriter){
		"429": func(w http.ResponseWriter) { w.WriteHeader(http.StatusTooManyRequests) },
		"403 retry-after": func(w http.ResponseWriter) {
			w.Header().Set("Retry-After", "60")
			w.WriteHeader(http.StatusForbidden)
		},
	} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { h(w) }))
		_, err := Check(context.Background(), srv.Client(), srv.URL, "owner/name", "2.0.0")
		srv.Close()
		require.Equal(t, ReasonRateLimited, ReasonOf(err), name)
	}
}

// acceptance: UPD-5
func TestLookup_NotFoundUsesTheRedirect(t *testing.T) {
	t.Parallel()
	f := newFakeReleases(t, func(_ int32, w http.ResponseWriter) {
		http.Error(w, `{"message":"Not Found"}`, http.StatusNotFound)
	}, redirectTo("2.0.1"))
	info, err := Lookup(context.Background(), f.srv.Client(), f.source(), "2.0.0")
	require.NoError(t, err)
	require.Equal(t, "2.0.1", info.Latest)
	require.NotEmpty(t, info.AssetURL)
	require.EqualValues(t, 1, f.apiCalls.Load())
}

// acceptance: UPD-6
func TestLookup_FallbackFailingReportsTheAPIReason(t *testing.T) {
	t.Parallel()
	// Rate-limited API, and the redirect points at /releases (no release).
	f := newFakeReleases(t, rateLimited, func(w http.ResponseWriter) {
		w.Header().Set("Location", "/owner/name/releases")
		w.WriteHeader(http.StatusFound)
	})
	info, err := Lookup(context.Background(), f.srv.Client(), f.source(), "2.0.0")
	require.Equal(t, ReasonRateLimited, ReasonOf(err))
	require.False(t, info.Checked)
	require.EqualValues(t, 1, f.webCalls.Load())

	// 404 from the API, 404 from github.com too.
	g := newFakeReleases(t, func(_ int32, w http.ResponseWriter) { w.WriteHeader(http.StatusNotFound) }, nil)
	_, err = Lookup(context.Background(), g.srv.Client(), g.source(), "2.0.0")
	require.Equal(t, ReasonNotFound, ReasonOf(err))
	require.EqualValues(t, 1, g.webCalls.Load())
}

// acceptance: UPD-7
func TestLookup_BadJSONIsServer(t *testing.T) {
	t.Parallel()
	f := newFakeReleases(t, func(_ int32, w http.ResponseWriter) { _, _ = w.Write([]byte("<html>not json")) }, nil)
	info, err := Lookup(context.Background(), f.srv.Client(), f.source(), "2.0.0")
	require.Equal(t, ReasonServer, ReasonOf(err))
	require.False(t, info.Checked)
	// Retried once, then the fallback was tried (and failed here).
	require.EqualValues(t, 2, f.apiCalls.Load())
	require.EqualValues(t, 1, f.webCalls.Load())
}

// fakeClock is a movable Now for Cache.
type fakeClock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *fakeClock) Now() time.Time { c.mu.Lock(); defer c.mu.Unlock(); return c.t }
func (c *fakeClock) Add(d time.Duration) {
	c.mu.Lock()
	c.t = c.t.Add(d)
	c.mu.Unlock()
}

// acceptance: UPD-8, UPD-9
func TestCache_SuccessKept30MinutesAndForceAsksAgain(t *testing.T) {
	t.Parallel()
	clock := &fakeClock{t: time.Unix(1_800_000_000, 0)}
	c := &Cache{Now: clock.Now}
	var calls atomic.Int32
	fetch := func(context.Context) (Info, error) {
		calls.Add(1)
		return Info{Checked: true, Latest: "2.0.1"}, nil
	}
	ctx := context.Background()
	_, _ = c.Get(ctx, false, fetch)
	clock.Add(29 * time.Minute)
	info, err := c.Get(ctx, false, fetch)
	require.NoError(t, err)
	require.Equal(t, "2.0.1", info.Latest)
	require.EqualValues(t, 1, calls.Load(), "two checks within 30 min = one upstream call")

	_, _ = c.Get(ctx, true, fetch)
	require.EqualValues(t, 2, calls.Load(), "force asks again")

	clock.Add(31 * time.Minute)
	_, _ = c.Get(ctx, false, fetch)
	require.EqualValues(t, 3, calls.Load(), "older than 30 min asks again")
}

// acceptance: UPD-10
func TestCache_FailureKeptTwoMinutes(t *testing.T) {
	t.Parallel()
	clock := &fakeClock{t: time.Unix(1_800_000_000, 0)}
	c := &Cache{Now: clock.Now}
	var calls atomic.Int32
	fetch := func(context.Context) (Info, error) {
		calls.Add(1)
		return Info{}, &CheckError{Reason: ReasonRateLimited}
	}
	ctx := context.Background()
	_, err := c.Get(ctx, false, fetch)
	require.Equal(t, ReasonRateLimited, ReasonOf(err))
	clock.Add(time.Minute + 50*time.Second)
	_, err = c.Get(ctx, false, fetch)
	require.Equal(t, ReasonRateLimited, ReasonOf(err))
	require.EqualValues(t, 1, calls.Load())
	clock.Add(20 * time.Second)
	_, _ = c.Get(ctx, false, fetch)
	require.EqualValues(t, 2, calls.Load())
}

// acceptance: UPD-11
func TestCache_ConcurrentCallsShareOneUpstreamCall(t *testing.T) {
	t.Parallel()
	release := make(chan struct{})
	f := newFakeReleases(t, func(n int32, w http.ResponseWriter) {
		<-release
		okRelease("2.0.1")(n, w)
	}, nil)
	c := &Cache{}
	src := f.source()
	fetch := func(ctx context.Context) (Info, error) { return Lookup(ctx, f.srv.Client(), src, "2.0.0") }

	const callers = 12
	var wg sync.WaitGroup
	results := make([]Info, callers)
	for i := 0; i < callers; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			results[i], _ = c.Get(context.Background(), i%3 == 0, fetch) // a few forced, too
		}(i)
	}
	time.Sleep(100 * time.Millisecond) // let every caller join the one call
	close(release)
	wg.Wait()
	require.EqualValues(t, 1, f.apiCalls.Load())
	for _, r := range results {
		require.Equal(t, "2.0.1", r.Latest)
	}
}

// acceptance: UPD-12
func TestLookupThenApply_ThroughTheFallbackVerifiesSHA256(t *testing.T) {
	t.Parallel()
	zipBytes := makePortableZip(t, []byte("NEW-EXE"))
	sum := sha256.Sum256(zipBytes)
	good := hex.EncodeToString(sum[:])
	for _, tc := range []struct {
		name     string
		checksum string
		wantErr  bool
	}{{"good checksum", good, false}, {"bad checksum", strings.Repeat("0", 64), true}} {
		f := newFakeReleases(t, rateLimited, redirectTo("2.0.1"))
		f.files.Store("/owner/name/releases/download/v2.0.1/justmart-portable-2.0.1.zip", zipBytes)
		f.files.Store("/owner/name/releases/download/v2.0.1/justmart-portable-2.0.1.zip.sha256",
			[]byte(tc.checksum+"  justmart-portable-2.0.1.zip\n"))

		info, err := Lookup(context.Background(), f.srv.Client(), f.source(), "2.0.0")
		require.NoError(t, err, tc.name)
		dir := t.TempDir()
		staged, err := Apply(context.Background(), f.srv.Client(), info, dir)
		if tc.wantErr {
			require.Error(t, err, tc.name)
			_, statErr := os.Stat(filepath.Join(dir, StagedName))
			require.True(t, os.IsNotExist(statErr), "nothing staged on a bad checksum")
			continue
		}
		require.NoError(t, err, tc.name)
		require.Equal(t, "2.0.1", staged)
		got, err := os.ReadFile(filepath.Join(dir, StagedName))
		require.NoError(t, err)
		require.Equal(t, "NEW-EXE", string(got))
	}
}
