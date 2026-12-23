package update

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

// The release download (v2.0.2, card P5): no overall deadline, a stall
// watchdog, retries that continue with Range, one background job. Timeouts
// are injected so these run in seconds.

// bigZip is a portable zip of ~size bytes (the exe entry is stored random-ish
// bytes so it does not compress away).
func bigZip(t *testing.T, size int) (zipBytes, exe []byte) {
	t.Helper()
	exe = make([]byte, size)
	x := uint32(2463534242)
	for i := range exe {
		x ^= x << 13
		x ^= x >> 17
		x ^= x << 5
		exe[i] = byte(x)
	}
	return makePortableZip(t, exe), exe
}

func sumOf(b []byte) string {
	s := sha256.Sum256(b)
	return hex.EncodeToString(s[:])
}

// assetServer serves /a.zip through handler and /a.zip.sha256 = checksum.
type assetServer struct {
	*httptest.Server
	zipGets    atomic.Int32
	rangeAsked atomic.Int32
}

func newAssetServer(t *testing.T, checksum string, zipHandler func(w http.ResponseWriter, r *http.Request, n int32)) *assetServer {
	t.Helper()
	a := &assetServer{}
	a.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/a.zip":
			n := a.zipGets.Add(1)
			if r.Header.Get("Range") != "" {
				a.rangeAsked.Add(1)
			}
			zipHandler(w, r, n)
		case "/a.zip.sha256":
			_, _ = w.Write([]byte(checksum + "  justmart-portable-2.0.2.zip\n"))
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(a.Close)
	return a
}

func (a *assetServer) info() Info {
	return Info{Latest: "2.0.2", AssetURL: a.URL + "/a.zip", ChecksumURL: a.URL + "/a.zip.sha256"}
}

// trickle writes body in chunk-sized pieces with gap between them.
func trickle(w http.ResponseWriter, body []byte, chunk int, gap time.Duration) {
	w.Header().Set("Content-Length", strconv.Itoa(len(body)))
	w.WriteHeader(http.StatusOK)
	fl, _ := w.(http.Flusher)
	for off := 0; off < len(body); off += chunk {
		end := min(off+chunk, len(body))
		if _, err := w.Write(body[off:end]); err != nil {
			return
		}
		if fl != nil {
			fl.Flush()
		}
		time.Sleep(gap)
	}
}

func fastOpts() DownloadOptions {
	return DownloadOptions{StallTimeout: 700 * time.Millisecond, RetryDelay: 50 * time.Millisecond, MaxDuration: time.Minute}
}

func requireStaged(t *testing.T, dir string, exe []byte) {
	t.Helper()
	got, err := os.ReadFile(filepath.Join(dir, StagedName))
	require.NoError(t, err)
	require.True(t, bytes.Equal(exe, got), "staged exe differs")
	_, err = os.Stat(filepath.Join(dir, ".update"))
	require.True(t, os.IsNotExist(err), "work dir left behind")
}

func requireNothingStaged(t *testing.T, dir string) {
	t.Helper()
	_, err := os.Stat(filepath.Join(dir, StagedName))
	require.True(t, os.IsNotExist(err), "something was staged")
}

// The download client has no overall Timeout (that is what broke v2.0.1),
// only bounded phases.
// acceptance: UPD-19
func TestNewDownloadClient_NoOverallTimeout(t *testing.T) {
	t.Parallel()
	c := NewDownloadClient()
	require.Zero(t, c.Timeout)
	tr, ok := c.Transport.(*http.Transport)
	require.True(t, ok)
	require.Equal(t, 15*time.Second, tr.TLSHandshakeTimeout)
	require.Equal(t, 30*time.Second, tr.ResponseHeaderTimeout)
}

// A slow but steady download that takes far longer than the stall timeout
// (here ~3 s against 0.7 s; in a shop 17.8 MB over minutes against 60 s)
// finishes, with progress reported up to the full size.
// acceptance: UPD-19
func TestApplyWith_SlowSteadyDownloadSucceeds(t *testing.T) {
	t.Parallel()
	zipBytes, exe := bigZip(t, 3<<20)
	srv := newAssetServer(t, sumOf(zipBytes), func(w http.ResponseWriter, _ *http.Request, _ int32) {
		trickle(w, zipBytes, len(zipBytes)/30+1, 100*time.Millisecond)
	})
	dir := t.TempDir()
	var last, total atomic.Int64
	var calls atomic.Int32
	opts := fastOpts()
	opts.Progress = func(d, tot int64) { last.Store(d); total.Store(tot); calls.Add(1) }
	began := time.Now()
	v, err := ApplyWith(context.Background(), srv.info(), dir, opts)
	require.NoError(t, err)
	require.Equal(t, "2.0.2", v)
	require.Greater(t, time.Since(began), 2*time.Second, "the trickle should outlast the stall timeout several times")
	requireStaged(t, dir, exe)
	require.EqualValues(t, len(zipBytes), last.Load())
	require.EqualValues(t, len(zipBytes), total.Load())
	require.Greater(t, calls.Load(), int32(10))
	require.EqualValues(t, 1, srv.zipGets.Load())
}

// A download where nothing arrives for longer than the stall timeout fails
// as STALLED after the retries, and nothing is staged.
// acceptance: UPD-20
func TestApplyWith_StallFails(t *testing.T) {
	t.Parallel()
	zipBytes, _ := bigZip(t, 256<<10)
	release := make(chan struct{})
	t.Cleanup(func() { close(release) })
	srv := newAssetServer(t, sumOf(zipBytes), func(w http.ResponseWriter, r *http.Request, _ int32) {
		w.Header().Set("Content-Length", strconv.Itoa(len(zipBytes)))
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(zipBytes[:1000])
		w.(http.Flusher).Flush()
		select { // then silence
		case <-release:
		case <-r.Context().Done():
		}
	})
	dir := t.TempDir()
	opts := fastOpts()
	opts.StallTimeout = 300 * time.Millisecond
	_, err := ApplyWith(context.Background(), srv.info(), dir, opts)
	require.Error(t, err)
	require.Equal(t, DownloadStalled, DownloadReasonOf(err), err.Error())
	require.EqualValues(t, 3, srv.zipGets.Load(), "first try + 2 retries")
	requireNothingStaged(t, dir)
}

// A connection that drops mid-body is continued with Range on the next
// attempt (the server answers 206) and the checksum still passes.
// acceptance: UPD-21
func TestApplyWith_DropResumesWithRange(t *testing.T) {
	t.Parallel()
	zipBytes, exe := bigZip(t, 2<<20)
	half := len(zipBytes) / 2
	var gotRange atomic.Value
	srv := newAssetServer(t, sumOf(zipBytes), func(w http.ResponseWriter, r *http.Request, n int32) {
		if n == 1 {
			w.Header().Set("Content-Length", strconv.Itoa(len(zipBytes)))
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write(zipBytes[:half])
			w.(http.Flusher).Flush()
			panic(http.ErrAbortHandler) // the connection drops
		}
		gotRange.Store(r.Header.Get("Range"))
		http.ServeContent(w, r, "a.zip", time.Time{}, bytes.NewReader(zipBytes)) // honours Range: 206
	})
	dir := t.TempDir()
	var resumedAt atomic.Int64
	opts := fastOpts()
	var attempts atomic.Int32
	opts.OnAttempt = func(a int) { attempts.Store(int32(a)) }
	opts.Progress = func(d, _ int64) {
		if attempts.Load() == 2 && resumedAt.Load() == 0 {
			resumedAt.Store(d)
		}
	}
	_, err := ApplyWith(context.Background(), srv.info(), dir, opts)
	require.NoError(t, err)
	requireStaged(t, dir, exe)
	require.EqualValues(t, 2, srv.zipGets.Load())
	require.EqualValues(t, 1, srv.rangeAsked.Load())
	r, _ := gotRange.Load().(string)
	require.True(t, strings.HasPrefix(r, "bytes="), r)
	from, err := strconv.ParseInt(strings.TrimSuffix(strings.TrimPrefix(r, "bytes="), "-"), 10, 64)
	require.NoError(t, err)
	require.Greater(t, from, int64(0))
	require.EqualValues(t, from, resumedAt.Load(), "progress continues from the bytes already in")
}

// A server that ignores Range (answers 200 again) makes the download start
// over, and it still ends staged with the right bytes.
// acceptance: UPD-22
func TestApplyWith_NoRangeStartsOver(t *testing.T) {
	t.Parallel()
	zipBytes, exe := bigZip(t, 1<<20)
	srv := newAssetServer(t, sumOf(zipBytes), func(w http.ResponseWriter, _ *http.Request, n int32) {
		w.Header().Set("Content-Length", strconv.Itoa(len(zipBytes)))
		w.WriteHeader(http.StatusOK)
		if n == 1 {
			_, _ = w.Write(zipBytes[:len(zipBytes)/3])
			w.(http.Flusher).Flush()
			panic(http.ErrAbortHandler)
		}
		_, _ = w.Write(zipBytes) // Range ignored: the whole file
	})
	dir := t.TempDir()
	_, err := ApplyWith(context.Background(), srv.info(), dir, fastOpts())
	require.NoError(t, err)
	requireStaged(t, dir, exe)
	require.EqualValues(t, 2, srv.zipGets.Load())
	require.EqualValues(t, 1, srv.rangeAsked.Load(), "the retry asked for the rest")
}

// A wrong sha256 is CHECKSUM and nothing is staged (no retry: the bytes
// arrived, they are just not the release).
// acceptance: UPD-23
func TestApplyWith_ChecksumMismatchStagesNothing(t *testing.T) {
	t.Parallel()
	zipBytes, _ := bigZip(t, 64<<10)
	srv := newAssetServer(t, strings.Repeat("a", 64), func(w http.ResponseWriter, _ *http.Request, _ int32) {
		_, _ = w.Write(zipBytes)
	})
	dir := t.TempDir()
	_, err := ApplyWith(context.Background(), srv.info(), dir, fastOpts())
	require.Error(t, err)
	require.Equal(t, DownloadChecksum, DownloadReasonOf(err))
	require.EqualValues(t, 1, srv.zipGets.Load())
	requireNothingStaged(t, dir)
}

// No server at all is OFFLINE; a 404 is SERVER and not retried.
// acceptance: UPD-23
func TestApplyWith_OfflineAndServerReasons(t *testing.T) {
	t.Parallel()
	dead := httptest.NewServer(http.NotFoundHandler())
	url := dead.URL
	dead.Close()
	_, err := ApplyWith(context.Background(), Info{Latest: "2.0.2", AssetURL: url + "/a.zip", ChecksumURL: url + "/a.zip.sha256"}, t.TempDir(), fastOpts())
	require.Equal(t, DownloadOffline, DownloadReasonOf(err), "%v", err)

	srv := newAssetServer(t, "x", func(w http.ResponseWriter, r *http.Request, _ int32) { http.NotFound(w, r) })
	_, err = ApplyWith(context.Background(), srv.info(), t.TempDir(), fastOpts())
	require.Equal(t, DownloadServer, DownloadReasonOf(err))
	require.EqualValues(t, 1, srv.zipGets.Load(), "a 404 is not retried")
}

// A folder that cannot be written is DISK.
// acceptance: UPD-23
func TestApplyWith_UnwritableFolderIsDisk(t *testing.T) {
	t.Parallel()
	zipBytes, _ := bigZip(t, 1024)
	srv := newAssetServer(t, sumOf(zipBytes), func(w http.ResponseWriter, _ *http.Request, _ int32) { _, _ = w.Write(zipBytes) })
	file := filepath.Join(t.TempDir(), "not-a-dir")
	require.NoError(t, os.WriteFile(file, []byte("x"), 0o644))
	_, err := ApplyWith(context.Background(), srv.info(), file, fastOpts()) // exeDir is a FILE
	require.Equal(t, DownloadDisk, DownloadReasonOf(err), "%v", err)
}

// Two Starts while one download runs share it: the zip is fetched once and
// both see the job end staged; progress is readable meanwhile.
// acceptance: UPD-24
func TestDownloader_OneJobJoined(t *testing.T) {
	t.Parallel()
	zipBytes, exe := bigZip(t, 1<<20)
	srv := newAssetServer(t, sumOf(zipBytes), func(w http.ResponseWriter, _ *http.Request, _ int32) {
		trickle(w, zipBytes, len(zipBytes)/10+1, 80*time.Millisecond)
	})
	dir := t.TempDir()
	d := &Downloader{Options: fastOpts()}
	var staged atomic.Int32
	onStaged := func() { staged.Add(1) }

	var wg sync.WaitGroup
	chans := make([]<-chan struct{}, 2)
	for i := range 2 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			p, ch := d.Start(srv.info(), dir, onStaged)
			require.Equal(t, StateDownloading, p.State)
			chans[i] = ch
		}()
	}
	wg.Wait()
	require.Eventually(t, func() bool { return d.Snapshot().Done > 0 }, 5*time.Second, 20*time.Millisecond)
	mid := d.Snapshot()
	require.Equal(t, StateDownloading, mid.State)
	require.EqualValues(t, len(zipBytes), mid.Total)
	<-chans[0]
	<-chans[1]
	end := d.Snapshot()
	require.Equal(t, StateStaged, end.State)
	require.Equal(t, "2.0.2", end.Version)
	require.EqualValues(t, end.Total, end.Done)
	require.EqualValues(t, 1, srv.zipGets.Load())
	require.EqualValues(t, 1, staged.Load())
	requireStaged(t, dir, exe)

	// Asking again for the version already staged does not download again.
	p, ch := d.Start(srv.info(), dir, onStaged)
	<-ch
	require.Equal(t, StateStaged, p.State)
	require.EqualValues(t, 1, srv.zipGets.Load())
}

// A failed job is reported with its reason, and Start runs a new one
// (Coba lagi).
// acceptance: UPD-24
func TestDownloader_FailedThenRetry(t *testing.T) {
	t.Parallel()
	zipBytes, exe := bigZip(t, 64<<10)
	var broken atomic.Bool
	broken.Store(true)
	srv := newAssetServer(t, sumOf(zipBytes), func(w http.ResponseWriter, r *http.Request, _ int32) {
		if broken.Load() {
			http.Error(w, "gone", http.StatusForbidden)
			return
		}
		_, _ = w.Write(zipBytes)
	})
	dir := t.TempDir()
	d := &Downloader{Options: fastOpts()}
	_, ch := d.Start(srv.info(), dir, nil)
	<-ch
	p := d.Snapshot()
	require.Equal(t, StateFailed, p.State)
	require.Equal(t, DownloadServer, p.Reason)
	require.Contains(t, p.Err, "403")

	broken.Store(false)
	_, ch = d.Start(srv.info(), dir, nil)
	<-ch
	require.Equal(t, StateStaged, d.Snapshot().State)
	requireStaged(t, dir, exe)
}

func TestParseContentRange(t *testing.T) {
	t.Parallel()
	s, n, ok := parseContentRange("bytes 100-199/1000")
	require.True(t, ok)
	require.EqualValues(t, 100, s)
	require.EqualValues(t, 1000, n)
	s, n, ok = parseContentRange("bytes 5-9/*")
	require.True(t, ok)
	require.EqualValues(t, 5, s)
	require.Zero(t, n)
	_, _, ok = parseContentRange("items 1-2/3")
	require.False(t, ok)
}
