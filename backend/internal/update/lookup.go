package update

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

// Reason says why a release check failed. It reaches the owner's screen
// (CheckUpdateResponse.failure) so "periksa internet" is said only when the
// network really is the problem (v2.0.1, card P4).
type Reason int

const (
	ReasonNone        Reason = iota // the check worked
	ReasonOffline                   // DNS / connect / TLS / timeout: no answer at all
	ReasonRateLimited               // 429, or 403 with X-RateLimit-Remaining: 0 / Retry-After
	ReasonNotFound                  // 404: the repo has no (public) release
	ReasonServer                    // 5xx, another status, or a body we cannot read
)

func (r Reason) String() string {
	switch r {
	case ReasonNone:
		return "ok"
	case ReasonOffline:
		return "offline"
	case ReasonRateLimited:
		return "rate_limited"
	case ReasonNotFound:
		return "not_found"
	default:
		return "server"
	}
}

// CheckError is the typed failure of Check / Lookup.
type CheckError struct {
	Reason Reason
	Status int    // HTTP status, 0 when there was no response
	Body   string // first bytes of the response body, for the log
	Err    error
}

func (e *CheckError) Error() string {
	msg := e.Reason.String()
	if e.Err != nil {
		msg += ": " + e.Err.Error()
	}
	if e.Body != "" {
		msg += ": " + e.Body
	}
	return msg
}

func (e *CheckError) Unwrap() error { return e.Err }

// ReasonOf reads the Reason off an error from Check / Lookup / Cache. An
// untyped error (a cancelled request) counts as ReasonServer.
func ReasonOf(err error) Reason {
	if err == nil {
		return ReasonNone
	}
	var ce *CheckError
	if errors.As(err, &ce) {
		return ce.Reason
	}
	return ReasonServer
}

func reasonForStatus(resp *http.Response) Reason {
	switch {
	case resp.StatusCode == http.StatusTooManyRequests:
		return ReasonRateLimited
	case resp.StatusCode == http.StatusForbidden &&
		(resp.Header.Get("X-RateLimit-Remaining") == "0" || resp.Header.Get("Retry-After") != ""):
		return ReasonRateLimited
	case resp.StatusCode == http.StatusNotFound:
		return ReasonNotFound
	default:
		return ReasonServer
	}
}

// DefaultRetryDelay is the pause before the one retry of an OFFLINE / SERVER
// failure.
const DefaultRetryDelay = time.Second

// Source is where releases are looked up: the GitHub API (APIBase, e.g.
// https://api.github.com) and, when the API refuses or breaks, the plain web
// redirect <WebBase>/<Repo>/releases/latest (WebBase e.g. https://github.com;
// "" = no fallback). Both are overridable so tests point them at httptest.
type Source struct {
	APIBase    string
	WebBase    string
	Repo       string
	RetryDelay time.Duration // 0 = DefaultRetryDelay
	// WebAssetNames names the files a release holds by convention, for the
	// github.com fallback, which sees only the tag (card JMF17: the phone
	// app's APKs). nil = the server's portable zip only.
	WebAssetNames func(version string) []string
}

// Lookup is the robust check every caller uses: the API once, once more after
// ~1 s on OFFLINE / SERVER, and when the API is refused or broken
// (RATE_LIMITED / NOT_FOUND / SERVER) the github.com redirect, which is not
// counted against the API's 60 calls per hour. A failure is logged at warn
// with its status and the start of the body; the returned error is the API's
// (so the screen says why GitHub refused, even when the fallback failed too).
func Lookup(ctx context.Context, client *http.Client, src Source, current string) (Info, error) {
	info, err := Check(ctx, client, src.APIBase, src.Repo, current)
	if r := ReasonOf(err); r == ReasonOffline || r == ReasonServer {
		logCheckFailure("api (will retry)", err)
		delay := src.RetryDelay
		if delay <= 0 {
			delay = DefaultRetryDelay
		}
		select {
		case <-time.After(delay):
		case <-ctx.Done():
			return info, err
		}
		info, err = Check(ctx, client, src.APIBase, src.Repo, current)
	}
	if err == nil {
		return info, nil
	}
	logCheckFailure("api", err)
	if ReasonOf(err) == ReasonOffline || src.WebBase == "" {
		return info, err
	}
	web, werr := checkWeb(ctx, client, src, current)
	if werr != nil {
		logCheckFailure("github.com fallback", werr)
		return info, err
	}
	slog.Info("update: latest release read from the github.com redirect", "latest", web.Latest, "api_reason", ReasonOf(err).String())
	return web, nil
}

func logCheckFailure(step string, err error) {
	var ce *CheckError
	if errors.As(err, &ce) {
		body := ce.Body
		if len(body) > 200 {
			body = body[:200]
		}
		slog.Warn("update: check failed", "step", step, "reason", ce.Reason.String(), "status", ce.Status, "body", body, "error", ce.Err)
		return
	}
	slog.Warn("update: check failed", "step", step, "error", err)
}

// checkWeb reads the latest tag from <WebBase>/<Repo>/releases/latest without
// following it (Location: .../releases/tag/vX.Y.Z) and builds the asset URLs
// by the release convention of .github/workflows/portable.yml:
// releases/download/vX.Y.Z/justmart-portable-X.Y.Z.zip (+ .sha256). Notes are
// empty; ReleaseURL is the tag page.
func checkWeb(ctx context.Context, client *http.Client, src Source, current string) (Info, error) {
	info := Info{Current: current}
	base := fmt.Sprintf("%s/%s/releases", strings.TrimRight(src.WebBase, "/"), src.Repo)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, base+"/latest", nil)
	if err != nil {
		return info, &CheckError{Reason: ReasonServer, Err: err}
	}
	req.Header.Set("User-Agent", "justmart-updater")
	noFollow := *client
	noFollow.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	resp, err := noFollow.Do(req)
	if err != nil {
		return info, &CheckError{Reason: ReasonOffline, Err: err}
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
	if resp.StatusCode < 300 || resp.StatusCode >= 400 {
		reason := reasonForStatus(resp)
		if resp.StatusCode < 300 {
			reason = ReasonServer // an answer with no redirect names no tag
		}
		return info, &CheckError{Reason: reason, Status: resp.StatusCode, Body: strings.TrimSpace(string(body)),
			Err: fmt.Errorf("github.com releases/latest: %s", resp.Status)}
	}
	loc, err := resp.Location()
	if err != nil {
		return info, &CheckError{Reason: ReasonServer, Status: resp.StatusCode, Err: err}
	}
	const marker = "/releases/tag/"
	i := strings.LastIndex(loc.Path, marker)
	if i < 0 {
		// A repo with no release redirects to /releases.
		return info, &CheckError{Reason: ReasonNotFound, Status: resp.StatusCode, Err: fmt.Errorf("redirect names no tag: %s", loc)}
	}
	tag := strings.Trim(loc.Path[i+len(marker):], "/")
	latest := VersionFromTag(tag)
	if _, ok := parseVersion(latest); !ok {
		return info, &CheckError{Reason: ReasonServer, Status: resp.StatusCode, Err: fmt.Errorf("redirect tag %q is not a version", tag)}
	}

	info.Checked = true
	info.Latest = latest
	info.ReleaseURL = loc.String()
	info.AssetURL = fmt.Sprintf("%s/download/%s/justmart-portable-%s.zip", base, url.PathEscape(tag), latest)
	info.ChecksumURL = info.AssetURL + ".sha256"
	if src.WebAssetNames != nil {
		for _, name := range src.WebAssetNames(latest) {
			info.Assets = append(info.Assets, Asset{Name: name, URL: fmt.Sprintf("%s/download/%s/%s", base, url.PathEscape(tag), name)})
		}
	}
	if cmp, ok := compareVersions(info.Latest, current); ok && cmp > 0 {
		info.UpdateAvailable = true
	}
	return info, nil
}

// Cache keeps the last check so the owner's bell on every page, Pengaturan and
// /lama on every PC of the shop do not burn GitHub's 60 calls per hour: a
// success is reused for OKTTL (30 min), a failure for FailTTL (2 min). force
// skips the stored result. Whatever the callers, at most ONE upstream lookup
// runs at a time; callers arriving meanwhile wait for it and share it.
type Cache struct {
	OKTTL   time.Duration    // 0 = DefaultOKTTL
	FailTTL time.Duration    // 0 = DefaultFailTTL
	Now     func() time.Time // nil = time.Now (tests move the clock)

	mu   sync.Mutex
	has  bool
	at   time.Time
	info Info
	err  error
	call *cacheCall
}

const (
	DefaultOKTTL   = 30 * time.Minute
	DefaultFailTTL = 2 * time.Minute
)

type cacheCall struct {
	done chan struct{}
	info Info
	err  error
}

func (c *Cache) now() time.Time {
	if c.Now != nil {
		return c.Now()
	}
	return time.Now()
}

func (c *Cache) ttl(err error) time.Duration {
	if err != nil {
		if c.FailTTL > 0 {
			return c.FailTTL
		}
		return DefaultFailTTL
	}
	if c.OKTTL > 0 {
		return c.OKTTL
	}
	return DefaultOKTTL
}

// Get returns the stored result while it is fresh (unless force), else runs
// fetch, or joins the fetch already running.
func (c *Cache) Get(ctx context.Context, force bool, fetch func(context.Context) (Info, error)) (Info, error) {
	c.mu.Lock()
	if !force && c.call == nil && c.has && c.now().Sub(c.at) < c.ttl(c.err) {
		info, err := c.info, c.err
		c.mu.Unlock()
		return info, err
	}
	call := c.call
	if call == nil {
		call = &cacheCall{done: make(chan struct{})}
		c.call = call
		// Detached from this caller's cancel: others may be waiting on it. The
		// HTTP client's timeout bounds it.
		fctx := context.WithoutCancel(ctx)
		go func() {
			info, err := fetch(fctx)
			c.mu.Lock()
			c.has, c.at, c.info, c.err = true, c.now(), info, err
			c.call = nil
			call.info, call.err = info, err
			c.mu.Unlock()
			close(call.done)
		}()
	}
	c.mu.Unlock()
	select {
	case <-call.done:
		return call.info, call.err
	case <-ctx.Done():
		return Info{}, ctx.Err()
	}
}
