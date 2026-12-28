package settings

import (
	"net"
	"net/url"
	"regexp"
	"strconv"
	"strings"
)

// Pengaturan ▸ Aplikasi HP (card JMF-QR): the pure parts — the QR payload,
// the LAN address list and the remote-address rule — kept free of the network
// and the database so they are unit-tested on any PC. The spec the phone app
// reads is docs/mobile-app.md; change it together with PhoneConnectPayload.

// PhoneConnectScheme + version of the QR payload (docs/mobile-app.md).
const (
	phoneConnectPrefix  = "justmart://connect"
	PhoneConnectVersion = 1
	// MaxRemoteURLLen bounds the stored remote address.
	MaxRemoteURLLen = 255
)

// escapeParam percent-encodes a query value: every byte outside RFC 3986's
// unreserved set, and a space as %20 (never "+", which some URI parsers keep
// as a literal plus).
func escapeParam(s string) string {
	return strings.ReplaceAll(url.QueryEscape(s), "+", "%20")
}

// PhoneConnectPayload is the text the QR carries:
//
//	justmart://connect?v=1&name=<shop>&lan=<http://ip:port>&remote=<https://host>
//
// in that order, each value percent-encoded; lan / remote are left out when
// empty. "" when there is no address at all (nothing for the app to save).
// It never carries a password, token or tunnel token.
func PhoneConnectPayload(name, lan, remote string) string {
	if lan == "" && remote == "" {
		return ""
	}
	var b strings.Builder
	b.WriteString(phoneConnectPrefix)
	b.WriteString("?v=")
	b.WriteString(strconv.Itoa(PhoneConnectVersion))
	b.WriteString("&name=")
	b.WriteString(escapeParam(name))
	if lan != "" {
		b.WriteString("&lan=")
		b.WriteString(escapeParam(lan))
	}
	if remote != "" {
		b.WriteString("&remote=")
		b.WriteString(escapeParam(remote))
	}
	return b.String()
}

// NetAdapter is one network adapter as the address filter sees it (exported
// so the browser e2e can stand in a PC's adapters; SetNetworkProbe).
type NetAdapter struct {
	Name  string
	Up    bool
	Loop  bool
	Addrs []net.IP
}

// lanAddr is one usable private IPv4 address.
type lanAddr struct {
	IP        string
	Iface     string
	Preferred bool
}

// virtualIface matches adapters a phone on the shop Wi-Fi can never reach:
// Docker, WSL, Hyper-V, VirtualBox, VMware, bridges and VPN tunnels.
var virtualIface = regexp.MustCompile(`(?i)(docker|vethernet|\bwsl|hyper-v|virtualbox|vbox|vmware|vmnet|^br-|^veth|virbr|^lxc|^lxd|^cni|^flannel|^podman|tailscale|zerotier|^utun|^tun|^tap|npcap|loopback)`)

// loopbackOnly reports whether the listen host keeps every other PC out.
func loopbackOnly(host string) bool {
	h := strings.TrimSpace(strings.Trim(host, "[]"))
	if strings.EqualFold(h, "localhost") {
		return true
	}
	ip := net.ParseIP(h)
	return ip != nil && ip.IsLoopback()
}

// listensEverywhere reports whether the listen host binds every adapter.
func listensEverywhere(host string) bool {
	h := strings.TrimSpace(strings.Trim(host, "[]"))
	if h == "" {
		return true
	}
	ip := net.ParseIP(h)
	return ip != nil && ip.IsUnspecified()
}

// lanAddresses lists the private IPv4 addresses a phone can reach the server
// on, given how it listens (config server.host). routeIP is the local address
// of the default route ("" or nil when unknown): its adapter comes first and is
// flagged preferred. Loopback listen = none.
func lanAddresses(listenHost string, ifaces []NetAdapter, routeIP net.IP) []lanAddr {
	if loopbackOnly(listenHost) {
		return nil
	}
	var specific net.IP
	if !listensEverywhere(listenHost) {
		// nil for a host name or an IPv6 address: every adapter is listed
		// then, and the phone's own check says when one does not answer.
		specific = net.ParseIP(strings.Trim(strings.TrimSpace(listenHost), "[]")).To4()
	}
	var out []lanAddr
	seen := map[string]bool{}
	for _, it := range ifaces {
		if !it.Up || it.Loop || virtualIface.MatchString(it.Name) {
			continue
		}
		for _, ip := range it.Addrs {
			v4 := ip.To4()
			if v4 == nil || v4.IsLoopback() || v4.IsLinkLocalUnicast() || !v4.IsPrivate() {
				continue
			}
			if specific != nil && !v4.Equal(specific) {
				continue
			}
			s := v4.String()
			if seen[s] {
				continue
			}
			seen[s] = true
			out = append(out, lanAddr{IP: s, Iface: it.Name})
		}
	}
	// The listen address itself when it is private but no adapter showed it
	// (a filtered adapter name the owner chose on purpose).
	if specific != nil && len(out) == 0 && specific.IsPrivate() {
		out = append(out, lanAddr{IP: specific.String()})
	}
	if len(out) == 0 {
		return out
	}
	pref := -1
	if r := routeIP.To4(); r != nil {
		for i := range out {
			if out[i].IP == r.String() {
				pref = i
				break
			}
		}
	}
	if pref < 0 {
		pref = 0
	}
	p := out[pref]
	p.Preferred = true
	rest := make([]lanAddr, 0, len(out))
	rest = append(rest, p)
	for i, a := range out {
		if i != pref {
			rest = append(rest, a)
		}
	}
	return rest
}

// lanURL is the address the phone app saves for one LAN IP.
func lanURL(ip string, port int) string {
	return "http://" + net.JoinHostPort(ip, strconv.Itoa(port))
}

// normaliseRemoteURL turns what the owner typed into the stored form:
// trimmed, https:// in front of a bare host, lower-case host, no trailing
// slash, no :443. A path, query, fragment or user:password is refused (the
// app appends /api itself and the QR must never carry a credential). The
// second result names the broken rule ("" = fine): "https" (http:// or
// another scheme), "max_len", or "format".
func normaliseRemoteURL(raw string) (string, string) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return "", ""
	}
	if len(s) > MaxRemoteURLLen {
		return "", "max_len"
	}
	if !strings.Contains(s, "://") {
		s = "https://" + s
	}
	u, err := url.Parse(s)
	if err != nil {
		return "", "format"
	}
	if !strings.EqualFold(u.Scheme, "https") {
		return "", "https"
	}
	if u.User != nil || u.RawQuery != "" || u.Fragment != "" || u.Opaque != "" {
		return "", "format"
	}
	if u.Path != "" && u.Path != "/" {
		return "", "format"
	}
	host := strings.ToLower(u.Hostname())
	if host == "" || strings.ContainsAny(host, " _") || (!strings.Contains(host, ".") && net.ParseIP(host) == nil) {
		return "", "format"
	}
	out := "https://" + host
	if strings.Contains(host, ":") { // IPv6 literal
		out = "https://[" + host + "]"
	}
	if p := u.Port(); p != "" {
		n, err := strconv.Atoi(p)
		if err != nil || n < 1 || n > 65535 {
			return "", "format"
		}
		if n != 443 {
			out += ":" + p
		}
	}
	return out, ""
}
