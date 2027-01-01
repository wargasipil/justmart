package settings

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	settingsifacev1 "github.com/justmart/backend/gen/settings_iface/v1"
	"github.com/justmart/backend/internal/config"
)

// The phone app's update notice (card JMF17): GitHub releases app-vX.Y.Z of
// wargasipil/justmart_flutter, asked by the server, plus the APK copies in
// the install folder served at /app/justmart.apk. No database involved.

const phoneReleasePath = "/repos/wargasipil/justmart_flutter/releases/latest"

// fakePhoneGitHub plays api.github.com (and github.com's redirect) for the
// phone app's repo. api answers the API (nil = 404), web the redirect (nil =
// 404); apiCalls counts the API's calls.
type fakePhoneGitHub struct {
	srv      *httptest.Server
	apiCalls atomic.Int32
}

func newFakePhoneGitHub(t *testing.T, api, web http.HandlerFunc) *fakePhoneGitHub {
	t.Helper()
	f := &fakePhoneGitHub{}
	f.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == phoneReleasePath:
			f.apiCalls.Add(1)
			if api != nil {
				api(w, r)
				return
			}
		case r.URL.Path == "/wargasipil/justmart_flutter/releases/latest":
			if web != nil {
				web(w, r)
				return
			}
		}
		http.NotFound(w, r)
	}))
	t.Cleanup(f.srv.Close)
	return f
}

func phoneReleaseJSON(tag, body string, assets ...string) http.HandlerFunc {
	var parts []string
	for i, a := range assets {
		parts = append(parts, `{"name":"`+a+`","browser_download_url":"https://github.com/wargasipil/justmart_flutter/releases/download/`+tag+`/`+a+`","size":`+[]string{"36500000", "34100000", "12"}[i%3]+`}`)
	}
	js := `{"tag_name":"` + tag + `","body":` + quoteJSON(body) + `,"html_url":"https://github.com/wargasipil/justmart_flutter/releases/tag/` + tag +
		`","published_at":"2027-01-02T03:04:05Z","assets":[` + strings.Join(parts, ",") + `]}`
	return func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, js)
	}
}

func quoteJSON(s string) string {
	r := strings.NewReplacer(`\`, `\\`, `"`, `\"`, "\n", `\n`)
	return `"` + r.Replace(s) + `"`
}

func phoneSvc(base, dir string) *SettingsService {
	return &SettingsService{
		version: "2.1.1", updateCfg: config.Update{Repo: "wargasipil/justmart"},
		updateAPIBase: base, updateWebBase: base, updateRetryDelay: time.Millisecond,
		phoneRepo: "wargasipil/justmart_flutter", phoneDir: dir,
	}
}

func askPhone(t *testing.T, svc *SettingsService, force bool) *settingsifacev1.GetPhoneAppUpdateResponse {
	t.Helper()
	resp, err := svc.GetPhoneAppUpdate(context.Background(), connect.NewRequest(&settingsifacev1.GetPhoneAppUpdateRequest{Force: force}))
	require.NoError(t, err)
	return resp.Msg
}

func writeAPK(t *testing.T, dir, name, content string) {
	t.Helper()
	require.NoError(t, os.WriteFile(filepath.Join(dir, name), []byte(content), 0o644))
}

// acceptance: SET-32
func TestPhoneAppUpdate_GitHubRelease(t *testing.T) {
	t.Parallel()
	gh := newFakePhoneGitHub(t, phoneReleaseJSON("app-v1.2.0", "## Yang baru\n- Versi baru tersedia\n\nversionCode: 3",
		"justmart-1.2.0-armeabi-v7a.apk", "justmart-1.2.0-arm64.apk", "SHA256SUMS.txt"), nil)
	m := askPhone(t, phoneSvc(gh.srv.URL, t.TempDir()), false)

	require.True(t, m.Enabled)
	require.True(t, m.Checked)
	require.Equal(t, settingsifacev1.UpdateCheckFailure_UPDATE_CHECK_FAILURE_UNSPECIFIED, m.Failure)
	require.Equal(t, "1.2.0", m.LatestVersion)
	require.EqualValues(t, 3, m.LatestVersionCode)
	require.Contains(t, m.ReleaseNotes, "Versi baru tersedia")
	require.Equal(t, "https://github.com/wargasipil/justmart_flutter/releases/tag/app-v1.2.0", m.ReleaseUrl)
	require.Equal(t, time.Date(2027, 1, 2, 3, 4, 5, 0, time.UTC).Unix(), m.PublishedAt)
	require.False(t, m.DownloadOnServer)
	require.Empty(t, m.ServerCopyVersion)
	require.Equal(t, "https://github.com/wargasipil/justmart_flutter/releases/download/app-v1.2.0/justmart-1.2.0-arm64.apk", m.DownloadUrl)
	require.Len(t, m.Apks, 2, "only .apk assets")
	require.Equal(t, "arm64-v8a", m.Apks[0].Abi)
	require.Equal(t, "justmart-1.2.0-arm64.apk", m.Apks[0].Name)
	require.EqualValues(t, 34100000, m.Apks[0].Size)
	require.Equal(t, "armeabi-v7a", m.Apks[1].Abi)
	require.EqualValues(t, 1, gh.apiCalls.Load())
}

// Versions compare per number (1.10.0 is newer than 1.9.0), and a release
// with no versionCode line answers 0.
// acceptance: SET-32
func TestPhoneAppUpdate_VersionsCompareByNumber(t *testing.T) {
	t.Parallel()
	gh := newFakePhoneGitHub(t, phoneReleaseJSON("app-v1.10.0", "notes", "justmart-1.10.0-arm64.apk"), nil)
	dir := t.TempDir()
	writeAPK(t, dir, "justmart-1.9.0-arm64.apk", "old")
	m := askPhone(t, phoneSvc(gh.srv.URL, dir), false)
	require.Equal(t, "1.10.0", m.LatestVersion)
	require.EqualValues(t, 0, m.LatestVersionCode)
	require.Equal(t, "1.9.0", m.ServerCopyVersion)
	require.False(t, m.DownloadOnServer, "the server's copy is older")
	require.True(t, strings.HasSuffix(m.DownloadUrl, "/justmart-1.10.0-arm64.apk"), m.DownloadUrl)
}

// GitHub down: no answer is soft (checked=false + OFFLINE, no Connect error),
// a refused API falls back to github.com's redirect, and the cache keeps one
// answer (force = Periksa lagi asks again).
// acceptance: SET-33
func TestPhoneAppUpdate_GitHubDown(t *testing.T) {
	t.Parallel()
	t.Run("offline, nothing known", func(t *testing.T) {
		t.Parallel()
		gh := newFakePhoneGitHub(t, nil, nil)
		gh.srv.Close()
		m := askPhone(t, phoneSvc(gh.srv.URL, t.TempDir()), false)
		require.True(t, m.Enabled)
		require.False(t, m.Checked)
		require.Equal(t, settingsifacev1.UpdateCheckFailure_UPDATE_CHECK_FAILURE_OFFLINE, m.Failure)
		require.Empty(t, m.LatestVersion)
		require.Empty(t, m.DownloadUrl)
	})
	t.Run("offline, the server's copy is still offered", func(t *testing.T) {
		t.Parallel()
		gh := newFakePhoneGitHub(t, nil, nil)
		gh.srv.Close()
		dir := t.TempDir()
		writeAPK(t, dir, "justmart-1.1.0-arm64.apk", "apk")
		m := askPhone(t, phoneSvc(gh.srv.URL, dir), false)
		require.False(t, m.Checked)
		require.Equal(t, settingsifacev1.UpdateCheckFailure_UPDATE_CHECK_FAILURE_OFFLINE, m.Failure)
		require.Equal(t, "1.1.0", m.LatestVersion)
		require.Equal(t, "/app/justmart.apk", m.DownloadUrl)
		require.True(t, m.DownloadOnServer)
	})
	t.Run("rate limited: the github.com redirect", func(t *testing.T) {
		t.Parallel()
		gh := newFakePhoneGitHub(t,
			func(w http.ResponseWriter, _ *http.Request) {
				w.Header().Set("X-RateLimit-Remaining", "0")
				http.Error(w, `{"message":"API rate limit exceeded"}`, http.StatusForbidden)
			},
			func(w http.ResponseWriter, _ *http.Request) {
				w.Header().Set("Location", "/wargasipil/justmart_flutter/releases/tag/app-v1.3.0")
				w.WriteHeader(http.StatusFound)
			})
		m := askPhone(t, phoneSvc(gh.srv.URL, t.TempDir()), false)
		require.True(t, m.Checked)
		require.Equal(t, "1.3.0", m.LatestVersion)
		require.Equal(t, gh.srv.URL+"/wargasipil/justmart_flutter/releases/download/app-v1.3.0/justmart-1.3.0-arm64.apk", m.DownloadUrl)
		require.Len(t, m.Apks, 2)
		require.Equal(t, "armeabi-v7a", m.Apks[1].Abi)
	})
	t.Run("rate limited and no redirect: says so", func(t *testing.T) {
		t.Parallel()
		gh := newFakePhoneGitHub(t, func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("X-RateLimit-Remaining", "0")
			http.Error(w, "limit", http.StatusForbidden)
		}, nil)
		m := askPhone(t, phoneSvc(gh.srv.URL, t.TempDir()), false)
		require.False(t, m.Checked)
		require.Equal(t, settingsifacev1.UpdateCheckFailure_UPDATE_CHECK_FAILURE_RATE_LIMITED, m.Failure)
	})
	t.Run("one GitHub call per 30 min, force asks again", func(t *testing.T) {
		t.Parallel()
		gh := newFakePhoneGitHub(t, phoneReleaseJSON("app-v1.2.0", "", "justmart-1.2.0-arm64.apk"), nil)
		svc := phoneSvc(gh.srv.URL, t.TempDir())
		askPhone(t, svc, false)
		askPhone(t, svc, false)
		require.EqualValues(t, 1, gh.apiCalls.Load())
		askPhone(t, svc, true)
		require.EqualValues(t, 2, gh.apiCalls.Load())
		// The server's own CheckUpdate keeps its own cache (another repo).
		require.Nil(t, svc.updCache)
	})
}

// The install folder's APKs: the newest version wins (arm64 first), it is
// preferred over GitHub at the same version, and /app/ serves only the
// listed files, resumable.
// acceptance: SET-34
func TestPhoneAppUpdate_ServerCopy(t *testing.T) {
	t.Parallel()
	gh := newFakePhoneGitHub(t, phoneReleaseJSON("app-v1.1.0", "versionCode=2", "justmart-1.1.0-arm64.apk"), nil)
	dir := t.TempDir()
	writeAPK(t, dir, "justmart-1.0.0-arm64.apk", "one-oh")
	writeAPK(t, dir, "justmart-1.1.0-armeabi-v7a.apk", "v7a")
	writeAPK(t, dir, "justmart-1.1.0-arm64.apk", "arm64-apk-bytes")
	writeAPK(t, dir, "readme.txt", "no")
	writeAPK(t, dir, "justmart-beta.apk", "no version")
	require.NoError(t, os.Mkdir(filepath.Join(dir, "justmart-9.0.0.apk"), 0o755))
	require.NoError(t, os.WriteFile(filepath.Join(filepath.Dir(dir), "secret.txt"), []byte("s"), 0o644))
	svc := phoneSvc(gh.srv.URL, dir)

	m := askPhone(t, svc, false)
	require.Equal(t, "1.1.0", m.LatestVersion)
	require.Equal(t, "1.1.0", m.ServerCopyVersion)
	require.EqualValues(t, 2, m.LatestVersionCode)
	require.True(t, m.DownloadOnServer)
	require.Equal(t, "/app/justmart.apk", m.DownloadUrl)
	require.Len(t, m.Apks, 3)
	require.Equal(t, "/app/justmart-1.1.0-arm64.apk", m.Apks[0].Url)
	require.Equal(t, "arm64-v8a", m.Apks[0].Abi)
	require.EqualValues(t, len("arm64-apk-bytes"), m.Apks[0].Size)
	require.Equal(t, "/app/justmart-1.1.0-armeabi-v7a.apk", m.Apks[1].Url)
	require.True(t, strings.HasPrefix(m.Apks[2].Url, "https://github.com/"))

	h := svc.PhoneAppDownloads()
	get := func(method, path, rng string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, nil)
		if rng != "" {
			req.Header.Set("Range", rng)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}
	rec := get(http.MethodGet, "/app/justmart.apk", "")
	require.Equal(t, http.StatusOK, rec.Code)
	require.Equal(t, "arm64-apk-bytes", rec.Body.String())
	require.Equal(t, "application/vnd.android.package-archive", rec.Header().Get("Content-Type"))
	require.Equal(t, `attachment; filename="justmart-1.1.0-arm64.apk"`, rec.Header().Get("Content-Disposition"))

	rec = get(http.MethodGet, "/app/justmart-1.0.0-arm64.apk", "")
	require.Equal(t, http.StatusOK, rec.Code)
	require.Equal(t, "one-oh", rec.Body.String())

	rec = get(http.MethodGet, "/app/justmart.apk", "bytes=6-")
	require.Equal(t, http.StatusPartialContent, rec.Code)
	require.Equal(t, "apk-bytes", rec.Body.String())

	for _, p := range []string{"/app/readme.txt", "/app/justmart-beta.apk", "/app/../secret.txt", "/app/justmart-9.0.0.apk", "/app/"} {
		require.Equal(t, http.StatusNotFound, get(http.MethodGet, p, "").Code, p)
	}
	require.Equal(t, http.StatusMethodNotAllowed, get(http.MethodPost, "/app/justmart.apk", "").Code)

	// No folder: no copy, and /app/justmart.apk is 404.
	empty := phoneSvc(gh.srv.URL, filepath.Join(dir, "missing"))
	m = askPhone(t, empty, false)
	require.False(t, m.DownloadOnServer)
	require.Equal(t, http.StatusNotFound, func() int {
		rec := httptest.NewRecorder()
		empty.PhoneAppDownloads().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/app/justmart.apk", nil))
		return rec.Code
	}())
}

// update.disabled: GitHub is never asked for the phone app either; the
// install folder's copy is still offered.
// acceptance: SET-36
func TestPhoneAppUpdate_Disabled(t *testing.T) {
	t.Parallel()
	gh := newFakePhoneGitHub(t, phoneReleaseJSON("app-v1.2.0", "", "justmart-1.2.0-arm64.apk"), nil)
	dir := t.TempDir()
	svc := phoneSvc(gh.srv.URL, dir)
	svc.updateCfg.Disabled = true

	m := askPhone(t, svc, true)
	require.False(t, m.Enabled)
	require.False(t, m.Checked)
	require.Equal(t, settingsifacev1.UpdateCheckFailure_UPDATE_CHECK_FAILURE_UNSPECIFIED, m.Failure)
	require.Empty(t, m.LatestVersion)

	writeAPK(t, dir, "justmart-1.0.1.apk", "universal")
	m = askPhone(t, svc, false)
	require.Equal(t, "1.0.1", m.LatestVersion)
	require.Equal(t, "/app/justmart.apk", m.DownloadUrl)
	require.Equal(t, "", m.Apks[0].Abi, "no ABI in the name = universal")
	require.EqualValues(t, 0, gh.apiCalls.Load())
}
