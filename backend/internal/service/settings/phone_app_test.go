package settings

import (
	"context"
	"errors"
	"net"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	settingsifacev1 "github.com/justmart/backend/gen/settings_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/service/servicetest"
)

func newPhoneSvc(t *testing.T, host string, port int) *SettingsService {
	t.Helper()
	svc := NewSettingsService(servicetest.NewDB(t, servicetest.NewConfig(t)))
	svc.SetListen(host, port)
	svc.SetNetworkProbe(func() ([]NetAdapter, net.IP) {
		return []NetAdapter{
			{Name: "Ethernet", Up: true, Addrs: []net.IP{net.ParseIP("10.0.0.7")}},
			{Name: "vEthernet (Default Switch)", Up: true, Addrs: []net.IP{net.ParseIP("172.30.0.1")}},
			{Name: "Wi-Fi", Up: true, Addrs: []net.IP{net.ParseIP("192.168.1.10")}},
		}, net.ParseIP("192.168.1.10")
	})
	return svc
}

func getPhone(t *testing.T, svc *SettingsService) *settingsifacev1.GetPhoneAppConnectResponse {
	t.Helper()
	resp, err := svc.GetPhoneAppConnect(context.Background(), connect.NewRequest(&settingsifacev1.GetPhoneAppConnectRequest{}))
	require.NoError(t, err)
	return resp.Msg
}

func setRemote(svc *SettingsService, v string) (*settingsifacev1.SetPhoneAppRemoteUrlResponse, error) {
	resp, err := svc.SetPhoneAppRemoteUrl(context.Background(), connect.NewRequest(&settingsifacev1.SetPhoneAppRemoteUrlRequest{RemoteUrl: v}))
	if err != nil {
		return nil, err
	}
	return resp.Msg, nil
}

// A fresh retail shop: the brand name, both private addresses (the default
// route's first), one payload per address, no remote yet.
// acceptance: SET-24
func TestGetPhoneAppConnect_FreshShop(t *testing.T) {
	t.Parallel()
	got := getPhone(t, newPhoneSvc(t, "0.0.0.0", 8080))
	require.Equal(t, "Justmart", got.ShopName)
	require.Equal(t, "0.0.0.0", got.ListenHost)
	require.EqualValues(t, 8080, got.ListenPort)
	require.True(t, got.LanReachable)
	require.Empty(t, got.RemoteUrl)
	require.Len(t, got.LanAddresses, 2)
	require.Equal(t, "192.168.1.10", got.LanAddresses[0].Ip)
	require.Equal(t, "Wi-Fi", got.LanAddresses[0].InterfaceName)
	require.True(t, got.LanAddresses[0].Preferred)
	require.Equal(t, "http://192.168.1.10:8080", got.LanAddresses[0].Url)
	require.Equal(t, "10.0.0.7", got.LanAddresses[1].Ip)
	require.False(t, got.LanAddresses[1].Preferred)
	require.Equal(t, "justmart://connect?v=1&name=Justmart&lan=http%3A%2F%2F192.168.1.10%3A8080", got.Payload)
	require.Equal(t, got.Payload, got.LanAddresses[0].Payload)
	require.Equal(t, "justmart://connect?v=1&name=Justmart&lan=http%3A%2F%2F10.0.0.7%3A8080", got.LanAddresses[1].Payload)
}

// The owner's title wins over the brand; a pharmacy without one says Apotek.
// With a remote address saved, every payload carries it.
// acceptance: SET-24
func TestGetPhoneAppConnect_NameAndRemote(t *testing.T) {
	t.Parallel()
	svc := newPhoneSvc(t, "", 0)
	ctx := context.Background()
	common.SetBussinessType(ctx, svc.db, common.BussinessTypePharmacyShop) //nolint:errcheck
	require.Equal(t, "Apotek", getPhone(t, svc).ShopName)

	require.NoError(t, common.SetAppTitle(ctx, svc.db, "Apotek Sehat"))
	_, err := setRemote(svc, "https://apotek-sehat.example.com")
	require.NoError(t, err)
	got := getPhone(t, svc)
	require.Equal(t, "Apotek Sehat", got.ShopName)
	require.EqualValues(t, 8080, got.ListenPort) // no port in config: the default
	require.Equal(t, "https://apotek-sehat.example.com", got.RemoteUrl)
	require.Equal(t,
		"justmart://connect?v=1&name=Apotek%20Sehat&lan=http%3A%2F%2F192.168.1.10%3A8080&remote=https%3A%2F%2Fapotek-sehat.example.com",
		got.Payload)
}

// Listening on 127.0.0.1 only: no LAN address, lan_reachable false, and the
// QR carries only the remote address when there is one.
// acceptance: SET-25
func TestGetPhoneAppConnect_LoopbackListen(t *testing.T) {
	t.Parallel()
	svc := newPhoneSvc(t, "127.0.0.1", 8091)
	got := getPhone(t, svc)
	require.False(t, got.LanReachable)
	require.Empty(t, got.LanAddresses)
	require.Empty(t, got.Payload)

	_, err := setRemote(svc, "shop.example.com")
	require.NoError(t, err)
	got = getPhone(t, svc)
	require.Equal(t, "justmart://connect?v=1&name=Justmart&remote=https%3A%2F%2Fshop.example.com", got.Payload)
}

// The remote address is checked (https only, host only), stored normalised,
// and "" clears it.
// acceptance: SET-27
func TestSetPhoneAppRemoteUrl_ValidateAndClear(t *testing.T) {
	t.Parallel()
	svc := newPhoneSvc(t, "0.0.0.0", 8080)

	for bad, rule := range map[string]string{
		"http://shop.example.com":      "https",
		"https://shop.example.com/api": "format",
		"https://u:p@shop.example.com": "format",
	} {
		_, err := setRemote(svc, bad)
		require.Error(t, err, bad)
		require.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(err), bad)
		var ce *connect.Error
		require.True(t, errors.As(err, &ce))
		require.Equal(t, "settings.remote_url_invalid", ce.Message(), bad)
		f := errs.CommonOf(err).GetInvalidField()
		require.Equal(t, "remote_url", f.GetField(), bad)
		require.Equal(t, rule, f.GetRule(), bad)
	}
	require.Empty(t, getPhone(t, svc).RemoteUrl, "nothing stored after a refusal")

	got, err := setRemote(svc, "  https://Shop.Example.com/ ")
	require.NoError(t, err)
	require.Equal(t, "https://shop.example.com", got.RemoteUrl)
	require.Equal(t, "https://shop.example.com", getPhone(t, svc).RemoteUrl)

	got, err = setRemote(svc, "")
	require.NoError(t, err)
	require.Empty(t, got.RemoteUrl)
	read := getPhone(t, svc)
	require.Empty(t, read.RemoteUrl)
	require.NotContains(t, read.Payload, "remote=")
}
