package settings

import (
	"net"
	"net/url"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

// The QR text follows docs/mobile-app.md: fixed order, every value
// percent-encoded (a space as %20), remote left out when not set, and
// nothing at all when there is no address.
// acceptance: SET-24
func TestPhoneConnectPayload_WithAndWithoutRemote(t *testing.T) {
	t.Parallel()
	got := PhoneConnectPayload("Apotek Sehat", "http://192.168.1.10:8080", "https://apotek-sehat.example.com")
	require.Equal(t,
		"justmart://connect?v=1&name=Apotek%20Sehat&lan=http%3A%2F%2F192.168.1.10%3A8080&remote=https%3A%2F%2Fapotek-sehat.example.com",
		got)

	u, err := url.Parse(got)
	require.NoError(t, err)
	require.Equal(t, "justmart", u.Scheme)
	require.Equal(t, "connect", u.Host)
	q := u.Query()
	require.Equal(t, "1", q.Get("v"))
	require.Equal(t, "Apotek Sehat", q.Get("name"))
	require.Equal(t, "http://192.168.1.10:8080", q.Get("lan"))
	require.Equal(t, "https://apotek-sehat.example.com", q.Get("remote"))

	noRemote := PhoneConnectPayload("Toko & Co+", "http://10.0.0.5:8080", "")
	require.Equal(t, "justmart://connect?v=1&name=Toko%20%26%20Co%2B&lan=http%3A%2F%2F10.0.0.5%3A8080", noRemote)
	u2, err := url.Parse(noRemote)
	require.NoError(t, err)
	require.Equal(t, "Toko & Co+", u2.Query().Get("name"))
	_, has := u2.Query()["remote"]
	require.False(t, has)

	require.Equal(t, "justmart://connect?v=1&name=Justmart&remote=https%3A%2F%2Fx.example.com",
		PhoneConnectPayload("Justmart", "", "https://x.example.com"))
	require.Equal(t, "", PhoneConnectPayload("Justmart", "", ""))
}

func ips(s ...string) []net.IP {
	out := make([]net.IP, 0, len(s))
	for _, v := range s {
		out = append(out, net.ParseIP(v))
	}
	return out
}

// Only private IPv4 addresses of real adapters are offered; the default
// route's adapter comes first; a loopback listen offers none.
// acceptance: SET-25
func TestLanAddresses_PrivateOnlyPreferredFirst(t *testing.T) {
	t.Parallel()
	ifaces := []NetAdapter{
		{Name: "Loopback Pseudo-Interface 1", Up: true, Loop: true, Addrs: ips("127.0.0.1", "::1")},
		{Name: "Ethernet", Up: true, Addrs: ips("10.0.0.7", "fe80::1")},
		{Name: "vEthernet (WSL)", Up: true, Addrs: ips("172.20.48.1")},
		{Name: "docker0", Up: true, Addrs: ips("172.17.0.1")},
		{Name: "Wi-Fi", Up: true, Addrs: ips("192.168.1.10", "169.254.3.4")},
		{Name: "VirtualBox Host-Only Network", Up: true, Addrs: ips("192.168.56.1")},
		{Name: "Cellular", Up: true, Addrs: ips("100.70.1.2", "36.70.1.2")}, // CGNAT + public
		{Name: "Ethernet 2", Up: false, Addrs: ips("192.168.9.9")},          // down
	}

	got := lanAddresses("0.0.0.0", ifaces, net.ParseIP("192.168.1.10"))
	require.Equal(t, []lanAddr{
		{IP: "192.168.1.10", Iface: "Wi-Fi", Preferred: true},
		{IP: "10.0.0.7", Iface: "Ethernet"},
	}, got)

	// No route known: the first usable address is the preferred one.
	got = lanAddresses("", ifaces, nil)
	require.Equal(t, "10.0.0.7", got[0].IP)
	require.True(t, got[0].Preferred)
	require.False(t, got[1].Preferred)

	// Listening on one address offers only that one.
	got = lanAddresses("192.168.1.10", ifaces, net.ParseIP("10.0.0.7"))
	require.Equal(t, []lanAddr{{IP: "192.168.1.10", Iface: "Wi-Fi", Preferred: true}}, got)

	// Loopback only: no phone can reach the server.
	for _, h := range []string{"127.0.0.1", "localhost", "::1", "[::1]", "127.0.0.2"} {
		require.True(t, loopbackOnly(h), h)
		require.Empty(t, lanAddresses(h, ifaces, nil), h)
	}
	require.False(t, loopbackOnly("0.0.0.0"))
	require.Equal(t, "http://192.168.1.10:8080", lanURL("192.168.1.10", 8080))
}

// What the owner types becomes https://host[:port]; anything else is refused
// with the rule it broke.
// acceptance: SET-27
func TestNormaliseRemoteURL(t *testing.T) {
	t.Parallel()
	ok := map[string]string{
		"":                                  "",
		"  ":                                "",
		"https://Apotek-Sehat.Example.com":  "https://apotek-sehat.example.com",
		"https://apotek-sehat.example.com/": "https://apotek-sehat.example.com",
		"apotek-sehat.example.com":          "https://apotek-sehat.example.com",
		" https://shop.example.com:8443 ":   "https://shop.example.com:8443",
		"https://shop.example.com:443":      "https://shop.example.com",
	}
	for in, want := range ok {
		got, rule := normaliseRemoteURL(in)
		require.Empty(t, rule, in)
		require.Equal(t, want, got, in)
	}
	bad := map[string]string{
		"http://shop.example.com":          "https",
		"ftp://shop.example.com":           "https",
		"https://user:pw@shop.example.com": "format",
		"https://shop.example.com/api":     "format",
		"https://shop.example.com/?a=1":    "format",
		"https://shop.example.com/#x":      "format",
		"https://shop":                     "format",
		"https://shop example.com":         "format",
		"https://shop.example.com:99999":   "format",
		"https://":                         "format",
	}
	for in, want := range bad {
		_, rule := normaliseRemoteURL(in)
		require.Equal(t, want, rule, in)
	}
	long := "https://" + strings.Repeat("a", 250) + ".com"
	_, rule := normaliseRemoteURL(long)
	require.Equal(t, "max_len", rule)
}
