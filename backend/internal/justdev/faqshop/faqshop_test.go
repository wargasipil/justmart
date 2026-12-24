package faqshop_test

import (
	"context"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/gen/inventory_iface/v1/inventoryifacev1connect"
	settingsv1 "github.com/justmart/backend/gen/settings_iface/v1"
	"github.com/justmart/backend/gen/settings_iface/v1/settingsifacev1connect"
	userv1 "github.com/justmart/backend/gen/user_iface/v1"
	"github.com/justmart/backend/gen/user_iface/v1/userifacev1connect"
	"github.com/justmart/backend/internal/justdev/faqshop"
)

// syncBuf is an io.Writer the shop's printer sink and the test read at once.
type syncBuf struct {
	mu sync.Mutex
	b  strings.Builder
}

func (s *syncBuf) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.Write(p)
}

func (s *syncBuf) String() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.String()
}

// acceptance: JUSTDEV-12
func TestFaqShop_ServesAFreshShopForTheRecorders(t *testing.T) {
	if testing.Short() {
		t.Skip("seeds a demo shop (about a minute)")
	}
	repo := t.TempDir()
	dist := filepath.Join(repo, "frontend_v2", "dist")
	require.NoError(t, os.MkdirAll(dist, 0o755))
	require.NoError(t, os.WriteFile(filepath.Join(dist, "index.html"), []byte("<title>frontend_v2</title>"), 0o644))
	home := filepath.Join(t.TempDir(), "shop")
	// A tunnel token in the developer's shell must not reach the shop.
	t.Setenv("JUSTMART_CLOUDFLARE_TUNNEL_TOKEN", "eyJhIjoic2hlbGwtdG9rZW4tbXVzdC1ub3QtbGVhayJ9")

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	ready := make(chan faqshop.Info, 1)
	out := &syncBuf{}
	done := make(chan error, 1)
	go func() {
		done <- faqshop.Serve(ctx, faqshop.Options{Repo: repo, Type: "retail", Port: -1, Home: home, Out: out, Ready: func(i faqshop.Info) { ready <- i }})
	}()
	var info faqshop.Info
	select {
	case info = <-ready:
	case err := <-done:
		t.Fatalf("faq-shop stopped before it was ready: %v\n%s", err, out.String())
	case <-time.After(4 * time.Minute):
		t.Fatalf("faq-shop not ready after 4 min\n%s", out.String())
	}
	require.True(t, strings.HasPrefix(info.URL, "http://127.0.0.1:"), info.URL)
	require.FileExists(t, filepath.Join(home, "faq-shop.json"))

	// The app is frontend_v2's build.
	res, err := http.Get(info.URL + "/products")
	require.NoError(t, err)
	body, _ := io.ReadAll(res.Body)
	res.Body.Close()
	require.Contains(t, string(body), "frontend_v2")

	// The dev owner signs in over the API; the shop has its camera name.
	api := info.URL + "/api"
	login, err := userifacev1connect.NewAuthServiceClient(http.DefaultClient, api).Login(ctx,
		connect.NewRequest(&userv1.LoginRequest{Email: info.Email, Password: info.Password}))
	require.NoError(t, err)
	auth := connect.WithInterceptors(connect.UnaryInterceptorFunc(func(next connect.UnaryFunc) connect.UnaryFunc {
		return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
			req.Header().Set("Authorization", "Bearer "+login.Msg.GetAccessToken())
			return next(ctx, req)
		}
	}))
	settings := settingsifacev1connect.NewSettingsServiceClient(http.DefaultClient, api, auth)
	brand, err := settings.GetSettings(ctx, connect.NewRequest(&settingsv1.GetSettingsRequest{}))
	require.NoError(t, err)
	require.Equal(t, faqshop.Titles["retail"], brand.Msg.GetSettings().GetAppTitle())

	// No tunnel: none in the config, none from the environment (not even
	// "off"), so Akses jarak jauh reads as on a fresh shop PC.
	tun, err := settings.GetTunnelSettings(ctx, connect.NewRequest(&settingsv1.GetTunnelSettingsRequest{}))
	require.NoError(t, err)
	require.False(t, tun.Msg.GetConfigured())
	require.False(t, tun.Msg.GetActive())
	require.NotContains(t, []string{"env", "env_off"}, tun.Msg.GetSource())

	// Printing works: the label reaches the shop's printer sink.
	products := inventoryifacev1connect.NewProductServiceClient(http.DefaultClient, api, auth)
	list, err := products.ListProducts(ctx, connect.NewRequest(&inventoryv1.ListProductsRequest{Query: "KP-001", Limit: 5}))
	require.NoError(t, err)
	require.NotEmpty(t, list.Msg.GetProducts())
	_, err = products.PrintProductLabel(ctx, connect.NewRequest(&inventoryv1.PrintProductLabelRequest{ProductId: list.Msg.GetProducts()[0].GetId(), Copies: 2}))
	require.NoError(t, err)
	require.Eventually(t, func() bool { return strings.Contains(out.String(), "printer received") }, 10*time.Second, 100*time.Millisecond)

	cancel()
	select {
	case err := <-done:
		require.NoError(t, err)
	case <-time.After(40 * time.Second):
		t.Fatal("faq-shop did not stop")
	}
}

// acceptance: JUSTDEV-12
func TestFaqShop_RefusesAUsedHome(t *testing.T) {
	repo := t.TempDir()
	dist := filepath.Join(repo, "frontend_v2", "dist")
	require.NoError(t, os.MkdirAll(dist, 0o755))
	require.NoError(t, os.WriteFile(filepath.Join(dist, "index.html"), []byte("x"), 0o644))
	home := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(home, "justmart.db"), []byte("old"), 0o644))
	err := faqshop.Serve(context.Background(), faqshop.Options{Repo: repo, Port: -1, Home: home})
	require.ErrorContains(t, err, "not empty")
}
