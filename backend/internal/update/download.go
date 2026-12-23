package update

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
)

// Downloading the release zip (v2.0.2, card P5). Up to v2.0.1 the 17.8 MB zip
// was fetched with the 12 s http.Client made for the small GitHub API check,
// and http.Client.Timeout covers reading the body too, so the update needed
// ~12 Mbit/s and failed on most shop connections ("context deadline exceeded
// ... while reading body"). The download now has a client of its own with
// per-phase transport timeouts, a stall watchdog instead of an overall
// deadline, retries that continue with Range, and a typed reason.

// Defaults for a real download; DownloadOptions overrides them (tests).
const (
	DefaultStallTimeout     = 60 * time.Second // abort when no byte arrives this long
	DefaultMaxDownload      = 30 * time.Minute // a generous cap on the whole update
	DefaultDownloadRetries  = 2                // extra attempts after the first
	DefaultDownloadRetryGap = 2 * time.Second  // wait before an extra attempt
)

// NewDownloadClient is the http.Client for release assets: no overall
// Timeout (a slow but moving download must finish), bounded phases instead.
// The body itself is watched by the stall watchdog in fetchOnce.
func NewDownloadClient() *http.Client {
	return &http.Client{Transport: &http.Transport{
		Proxy:                 http.ProxyFromEnvironment,
		DialContext:           (&net.Dialer{Timeout: 15 * time.Second, KeepAlive: 30 * time.Second}).DialContext,
		TLSHandshakeTimeout:   15 * time.Second,
		ResponseHeaderTimeout: 30 * time.Second,
		ExpectContinueTimeout: time.Second,
		IdleConnTimeout:       90 * time.Second,
		ForceAttemptHTTP2:     true,
	}}
}

// DownloadReason says why a download failed; it reaches the owner's screen
// (UpdateDownload.failure).
type DownloadReason int

const (
	DownloadOK       DownloadReason = iota
	DownloadOffline                 // no connection, or it dropped and the retries ran out
	DownloadStalled                 // nothing arrived for the stall timeout (or the whole cap ran out)
	DownloadChecksum                // the sha256 does not match: nothing is staged
	DownloadDisk                    // the folder next to justmart.exe cannot be written
	DownloadServer                  // GitHub answered an error, or the zip is unusable
)

func (r DownloadReason) String() string {
	switch r {
	case DownloadOK:
		return "ok"
	case DownloadOffline:
		return "offline"
	case DownloadStalled:
		return "stalled"
	case DownloadChecksum:
		return "checksum"
	case DownloadDisk:
		return "disk"
	default:
		return "server"
	}
}

// DownloadError is the typed failure of ApplyWith.
type DownloadError struct {
	Reason DownloadReason
	Err    error
}

func (e *DownloadError) Error() string {
	if e.Err == nil {
		return e.Reason.String()
	}
	return e.Reason.String() + ": " + e.Err.Error()
}

func (e *DownloadError) Unwrap() error { return e.Err }

// DownloadReasonOf reads the reason off an ApplyWith error (untyped = server).
func DownloadReasonOf(err error) DownloadReason {
	if err == nil {
		return DownloadOK
	}
	var de *DownloadError
	if errors.As(err, &de) {
		return de.Reason
	}
	return DownloadServer
}

func dlErr(r DownloadReason, err error) error { return &DownloadError{Reason: r, Err: err} }

// retryable: a connection that dropped, stalled or a passing server error
// may work on the next attempt; a disk, checksum or 4xx failure will not.
type retryErr struct{ error }

func (e retryErr) Unwrap() error { return e.error }

func isRetryable(err error) bool {
	var r retryErr
	return errors.As(err, &r)
}

// DownloadOptions tunes ApplyWith. Zero values mean the defaults above.
type DownloadOptions struct {
	Client       *http.Client  // nil = NewDownloadClient()
	StallTimeout time.Duration // 0 = DefaultStallTimeout
	MaxDuration  time.Duration // 0 = DefaultMaxDownload
	Retries      int           // extra attempts; 0 = DefaultDownloadRetries, <0 = none
	RetryDelay   time.Duration // 0 = DefaultDownloadRetryGap

	// Progress is called as bytes of the zip arrive (total 0 = unknown).
	Progress func(done, total int64)
	// OnAttempt is called before every attempt at the zip (1-based).
	OnAttempt func(attempt int)
	// Verifying is called when the zip is in and its checksum is being read.
	Verifying func()
}

func (o DownloadOptions) withDefaults() DownloadOptions {
	if o.Client == nil {
		o.Client = NewDownloadClient()
	}
	if o.StallTimeout <= 0 {
		o.StallTimeout = DefaultStallTimeout
	}
	if o.MaxDuration <= 0 {
		o.MaxDuration = DefaultMaxDownload
	}
	switch {
	case o.Retries == 0:
		o.Retries = DefaultDownloadRetries
	case o.Retries < 0:
		o.Retries = 0
	}
	if o.RetryDelay <= 0 {
		o.RetryDelay = DefaultDownloadRetryGap
	}
	return o
}

// fetchResumable downloads url into dest (via dest.part), retrying a dropped
// or stalled transfer up to opts.Retries more times. A retry asks for the
// rest with Range; a server that answers 200 instead starts over.
func fetchResumable(ctx context.Context, opts DownloadOptions, url, dest string, progress func(done, total int64), onAttempt func(int)) error {
	part := dest + ".part"
	_ = os.Remove(part)
	attempts := 1 + opts.Retries
	var lastErr error
	for a := 1; a <= attempts; a++ {
		if a > 1 {
			have := fileSize(part)
			slog.Warn("update: download retry", "attempt", a, "of", attempts, "resume_from", have, "error", lastErr)
			t := time.NewTimer(opts.RetryDelay)
			select {
			case <-ctx.Done():
				t.Stop()
				_ = os.Remove(part)
				return ctxErr(ctx, lastErr)
			case <-t.C:
			}
		}
		if onAttempt != nil {
			onAttempt(a)
		}
		err := fetchOnce(ctx, opts, url, part, progress)
		if err == nil {
			if err := os.Rename(part, dest); err != nil {
				return dlErr(DownloadDisk, err)
			}
			return nil
		}
		lastErr = err
		if ctx.Err() != nil {
			_ = os.Remove(part)
			return ctxErr(ctx, err)
		}
		if !isRetryable(err) {
			break
		}
	}
	_ = os.Remove(part)
	var de *DownloadError
	if errors.As(lastErr, &de) {
		return de
	}
	return dlErr(DownloadServer, lastErr)
}

// ctxErr: the whole download ran past its cap (too slow) or was cancelled.
func ctxErr(ctx context.Context, last error) error {
	if errors.Is(ctx.Err(), context.DeadlineExceeded) {
		return dlErr(DownloadStalled, fmt.Errorf("download did not finish in time: %w", errors.Join(ctx.Err(), last)))
	}
	return dlErr(DownloadOffline, errors.Join(ctx.Err(), last))
}

func fileSize(p string) int64 {
	if st, err := os.Stat(p); err == nil {
		return st.Size()
	}
	return 0
}

// fetchOnce is one attempt: GET (with Range when part already holds bytes),
// write to part, watch for a stall. Errors worth another attempt are wrapped
// in retryErr.
func fetchOnce(ctx context.Context, opts DownloadOptions, url, part string, progress func(done, total int64)) error {
	have := fileSize(part)
	actx, cancel := context.WithCancel(ctx)
	defer cancel()
	var stalled atomic.Bool
	// The watchdog covers the wait for the headers as well as the body.
	watchdog := time.AfterFunc(opts.StallTimeout, func() { stalled.Store(true); cancel() })
	defer watchdog.Stop()

	req, err := http.NewRequestWithContext(actx, http.MethodGet, url, nil)
	if err != nil {
		return dlErr(DownloadServer, err)
	}
	req.Header.Set("User-Agent", "justmart-updater")
	if have > 0 {
		req.Header.Set("Range", "bytes="+strconv.FormatInt(have, 10)+"-")
	}
	resp, err := opts.Client.Do(req)
	if err != nil {
		return netErr(err, stalled.Load(), opts.StallTimeout)
	}
	defer resp.Body.Close()

	flags := os.O_CREATE | os.O_WRONLY
	var total int64
	switch {
	case resp.StatusCode == http.StatusPartialContent && have > 0:
		start, size, ok := parseContentRange(resp.Header.Get("Content-Range"))
		if !ok || start != have {
			// Not the rest we asked for: throw the part away and start over.
			_ = os.Remove(part)
			return retryErr{dlErr(DownloadServer, fmt.Errorf("unexpected Content-Range %q for byte %d", resp.Header.Get("Content-Range"), have))}
		}
		flags |= os.O_APPEND
		total = size
	case resp.StatusCode == http.StatusOK:
		if have > 0 {
			slog.Info("update: server sent the whole file again, starting over", "had", have)
		}
		flags |= os.O_TRUNC
		have = 0
		total = resp.ContentLength
		if total < 0 {
			total = 0
		}
	case resp.StatusCode == http.StatusRequestedRangeNotSatisfiable:
		_ = os.Remove(part)
		return retryErr{dlErr(DownloadServer, fmt.Errorf("GET %s: %s", url, resp.Status))}
	case resp.StatusCode >= 500 || resp.StatusCode == http.StatusTooManyRequests:
		return retryErr{dlErr(DownloadServer, fmt.Errorf("GET %s: %s", url, resp.Status))}
	default:
		return dlErr(DownloadServer, fmt.Errorf("GET %s: %s", url, resp.Status))
	}

	f, err := os.OpenFile(part, flags, 0o644)
	if err != nil {
		return dlErr(DownloadDisk, err)
	}
	done := have
	if progress != nil {
		progress(done, total)
	}
	buf := make([]byte, 64*1024)
	for {
		n, rerr := resp.Body.Read(buf)
		if n > 0 {
			watchdog.Reset(opts.StallTimeout)
			if _, werr := f.Write(buf[:n]); werr != nil {
				f.Close()
				return dlErr(DownloadDisk, werr)
			}
			done += int64(n)
			if progress != nil {
				progress(done, total)
			}
		}
		if rerr == io.EOF {
			break
		}
		if rerr != nil {
			f.Close()
			return netErr(rerr, stalled.Load(), opts.StallTimeout)
		}
	}
	if err := f.Close(); err != nil {
		return dlErr(DownloadDisk, err)
	}
	if total > 0 && done != total {
		return retryErr{dlErr(DownloadOffline, fmt.Errorf("short download: %d of %d bytes", done, total))}
	}
	return nil
}

// netErr classifies a transport/body error: stalled when the watchdog fired,
// else the connection itself failed. Both are worth another attempt.
func netErr(err error, stalled bool, stall time.Duration) error {
	if stalled {
		return retryErr{dlErr(DownloadStalled, fmt.Errorf("no data for %s: %w", stall, err))}
	}
	return retryErr{dlErr(DownloadOffline, err)}
}

// parseContentRange reads "bytes <start>-<end>/<size>" (size may be "*" = 0).
func parseContentRange(v string) (start, size int64, ok bool) {
	v = strings.TrimSpace(v)
	if !strings.HasPrefix(v, "bytes ") {
		return 0, 0, false
	}
	rng, sz, found := strings.Cut(strings.TrimPrefix(v, "bytes "), "/")
	if !found {
		return 0, 0, false
	}
	s, _, found := strings.Cut(rng, "-")
	if !found {
		return 0, 0, false
	}
	start, err := strconv.ParseInt(s, 10, 64)
	if err != nil {
		return 0, 0, false
	}
	if sz != "*" {
		if size, err = strconv.ParseInt(sz, 10, 64); err != nil {
			return 0, 0, false
		}
	}
	return start, size, true
}
