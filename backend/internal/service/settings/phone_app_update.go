package settings

import (
	"context"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"connectrpc.com/connect"

	settingsifacev1 "github.com/justmart/backend/gen/settings_iface/v1"
	"github.com/justmart/backend/internal/update"
)

// The Justmart phone app's update notice (card JMF17). The app is shared by
// hand as an APK (not on Play yet), so it asks its shop server whether a newer
// app exists: the server reads GitHub releases `app-vX.Y.Z` of the public repo
// wargasipil/justmart_flutter (the phone never calls GitHub) and looks in the
// shop's install folder for an APK copy it hands out itself.

// PhoneAppDownloadPrefix is where the install folder's APKs are served:
// /app/justmart.apk = the newest (arm64-v8a first), /app/<file name> = one file.
const PhoneAppDownloadPrefix = "/app/"

// phoneAppNewestPath is the stable link of the newest copy (the Aplikasi HP QR).
const phoneAppNewestPath = PhoneAppDownloadPrefix + "justmart.apk"

const defaultPhoneRepo = "wargasipil/justmart_flutter"

// phoneAPKName matches justmart-<version>[-<abi>].apk, the release's asset
// names and the copies in the install folder.
var phoneAPKName = regexp.MustCompile(`(?i)^justmart-(\d+(?:\.\d+){0,3})(?:-([a-z0-9_-]+))?\.apk$`)

// phoneVersionCode reads "versionCode: N" from the release notes.
var phoneVersionCode = regexp.MustCompile(`(?i)versionCode\s*[:=]\s*(\d+)`)

// phoneABI turns a file name's ABI part into Android's ABI name ("" =
// universal, one APK for every phone).
func phoneABI(part string) string {
	switch strings.ToLower(part) {
	case "", "universal", "all":
		return ""
	case "arm64", "arm64-v8a", "aarch64":
		return "arm64-v8a"
	case "armeabi-v7a", "armv7", "arm":
		return "armeabi-v7a"
	case "x86_64", "x64":
		return "x86_64"
	default:
		return strings.ToLower(part)
	}
}

// abiRank orders the APKs of one version: the one most phones need first.
func abiRank(abi string) int {
	switch abi {
	case "arm64-v8a":
		return 0
	case "":
		return 1
	case "armeabi-v7a":
		return 2
	default:
		return 3
	}
}

// phoneCopy is one APK in the install folder.
type phoneCopy struct {
	name    string
	path    string
	version string
	abi     string
	size    int64
	mod     time.Time
}

// phoneAppDir is the folder of APK copies: config phone_app.dir, else `app`
// next to the running binary.
func (s *SettingsService) phoneAppDir() string {
	if s.phoneDir != "" {
		return s.phoneDir
	}
	exe, err := os.Executable()
	if err != nil {
		return ""
	}
	return filepath.Join(filepath.Dir(exe), "app")
}

// phoneCopies lists the install folder's APKs, newest version first and, per
// version, arm64-v8a first. A missing folder is no copy.
func (s *SettingsService) phoneCopies() []phoneCopy {
	dir := s.phoneAppDir()
	if dir == "" {
		return nil
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil
	}
	var out []phoneCopy
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		m := phoneAPKName.FindStringSubmatch(e.Name())
		if m == nil {
			continue
		}
		fi, err := e.Info()
		if err != nil || !fi.Mode().IsRegular() {
			continue
		}
		out = append(out, phoneCopy{
			name: e.Name(), path: filepath.Join(dir, e.Name()), version: m[1],
			abi: phoneABI(m[2]), size: fi.Size(), mod: fi.ModTime(),
		})
	}
	sort.SliceStable(out, func(i, j int) bool {
		if c, ok := update.CompareVersions(out[i].version, out[j].version); ok && c != 0 {
			return c > 0
		}
		if ri, rj := abiRank(out[i].abi), abiRank(out[j].abi); ri != rj {
			return ri < rj
		}
		return out[i].name < out[j].name
	})
	return out
}

// PhoneAppDownloads serves the install folder's APKs (mounted at
// PhoneAppDownloadPrefix, no sign-in: a phone's browser opens the link from
// the Aplikasi HP QR). Only file names the listing matched are served, so no
// path reaches outside the folder; Range requests resume a cut download.
func (s *SettingsService) PhoneAppDownloads() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		want := strings.TrimPrefix(r.URL.Path, PhoneAppDownloadPrefix)
		copies := s.phoneCopies()
		var pick *phoneCopy
		for i := range copies {
			if r.URL.Path == phoneAppNewestPath || copies[i].name == want {
				pick = &copies[i]
				break
			}
		}
		if pick == nil {
			http.NotFound(w, r)
			return
		}
		f, err := os.Open(pick.path)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		defer f.Close()
		w.Header().Set("Content-Type", "application/vnd.android.package-archive")
		w.Header().Set("Content-Disposition", `attachment; filename="`+pick.name+`"`)
		w.Header().Set("Cache-Control", "no-cache")
		http.ServeContent(w, r, pick.name, pick.mod, f)
	})
}

// phoneRelease asks GitHub for the phone app's latest release through its own
// cache (30 min ok / 2 min failed, one upstream call at a time) and
// update.Lookup (retry + the github.com fallback), like latestRelease.
func (s *SettingsService) phoneRelease(ctx context.Context, force bool) (update.Info, error) {
	s.phoneCacheOnce.Do(func() {
		if s.phoneCache == nil {
			s.phoneCache = &update.Cache{}
		}
	})
	repo := s.phoneRepo
	if repo == "" {
		repo = defaultPhoneRepo
	}
	src := update.Source{
		APIBase:    firstNonEmpty(s.phoneAPIBase, s.updateAPIBase),
		WebBase:    firstNonEmpty(s.phoneWebBase, s.updateWebBase),
		Repo:       repo,
		RetryDelay: s.updateRetryDelay,
		WebAssetNames: func(v string) []string {
			return []string{"justmart-" + v + "-arm64.apk", "justmart-" + v + "-armeabi-v7a.apk"}
		},
	}
	return s.phoneCache.Get(ctx, force, func(c context.Context) (update.Info, error) {
		return update.Lookup(c, updateHTTPClient, src, "")
	})
}

// GetPhoneAppUpdate answers the newest phone-app version and where to get it.
// A GitHub failure is soft (checked=false + failure), never a Connect error,
// and the install folder's copy is offered either way.
func (s *SettingsService) GetPhoneAppUpdate(
	ctx context.Context,
	req *connect.Request[settingsifacev1.GetPhoneAppUpdateRequest],
) (*connect.Response[settingsifacev1.GetPhoneAppUpdateResponse], error) {
	resp := &settingsifacev1.GetPhoneAppUpdateResponse{Enabled: !s.updateCfg.Disabled}

	var info update.Info
	if resp.Enabled {
		var err error
		info, err = s.phoneRelease(ctx, req.Msg.GetForce())
		resp.Checked = info.Checked
		resp.Failure = failureToProto(err, info.Checked)
	}
	gh := ""
	if info.Checked {
		if _, ok := update.CompareVersions(info.Latest, "0"); ok {
			gh = info.Latest
		}
	}

	copies := s.phoneCopies()
	onServer := ""
	if len(copies) > 0 {
		onServer = copies[0].version
	}
	resp.ServerCopyVersion = onServer

	// The newer of the two; on a tie the server's copy (no internet needed).
	latest := onServer
	if gh != "" {
		if c, ok := update.CompareVersions(gh, onServer); onServer == "" || (ok && c > 0) {
			latest = gh
		}
	}
	resp.LatestVersion = latest
	if latest == "" {
		return connect.NewResponse(resp), nil
	}

	if onServer == latest {
		for _, c := range copies {
			if c.version != latest {
				break
			}
			resp.Apks = append(resp.Apks, &settingsifacev1.PhoneAppApk{
				Abi: c.abi, Name: c.name, Url: PhoneAppDownloadPrefix + c.name, Size: c.size,
			})
		}
		resp.DownloadUrl = phoneAppNewestPath
		resp.DownloadOnServer = true
	}
	if gh != "" {
		if c, ok := update.CompareVersions(gh, latest); ok && c == 0 {
			resp.ReleaseNotes = info.ReleaseNotes
			resp.ReleaseUrl = info.ReleaseURL
			resp.PublishedAt = info.PublishedAt
			if m := phoneVersionCode.FindStringSubmatch(info.ReleaseNotes); m != nil {
				resp.LatestVersionCode, _ = strconv.ParseInt(m[1], 10, 64)
			}
			var ghApks []*settingsifacev1.PhoneAppApk
			for _, a := range info.Assets {
				if !strings.HasSuffix(strings.ToLower(a.Name), ".apk") {
					continue
				}
				abi := ""
				if m := phoneAPKName.FindStringSubmatch(a.Name); m != nil {
					abi = phoneABI(m[2])
				}
				ghApks = append(ghApks, &settingsifacev1.PhoneAppApk{Abi: abi, Name: a.Name, Url: a.URL, Size: a.Size})
			}
			sort.SliceStable(ghApks, func(i, j int) bool { return abiRank(ghApks[i].Abi) < abiRank(ghApks[j].Abi) })
			resp.Apks = append(resp.Apks, ghApks...)
			if resp.DownloadUrl == "" {
				if len(ghApks) > 0 {
					resp.DownloadUrl = ghApks[0].Url
				} else {
					resp.DownloadUrl = info.ReleaseURL
				}
			}
		}
	}
	return connect.NewResponse(resp), nil
}

func firstNonEmpty(a, b string) string {
	if a != "" {
		return a
	}
	return b
}
