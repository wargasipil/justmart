package settings

import (
	"context"
	"net"
	"time"

	"connectrpc.com/connect"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	settingsifacev1 "github.com/justmart/backend/gen/settings_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/service/common"
)

// defaultListenPort is what a phone is told when config.yaml names no port
// (the server's documented default).
const defaultListenPort = 8080

// SetListen records config server.host + server.port so Pengaturan ▸ Aplikasi
// HP can build the shop's LAN address. Called once from the Wire provider.
func (s *SettingsService) SetListen(host string, port int) {
	s.listenHost = host
	s.listenPort = port
}

// SetNetworkProbe replaces how the server lists its network adapters and
// finds the default route (tests; nil = the real network).
func (s *SettingsService) SetNetworkProbe(probe func() ([]NetAdapter, net.IP)) {
	s.netProbe = probe
}

// systemNetwork lists the PC's adapters and the local address of the default
// route. The route is read from a UDP "connect", which sends no packet.
func systemNetwork() ([]NetAdapter, net.IP) {
	var out []NetAdapter
	if ifs, err := net.Interfaces(); err == nil {
		for _, it := range ifs {
			ni := NetAdapter{Name: it.Name, Up: it.Flags&net.FlagUp != 0, Loop: it.Flags&net.FlagLoopback != 0}
			if addrs, err := it.Addrs(); err == nil {
				for _, a := range addrs {
					if ipn, ok := a.(*net.IPNet); ok {
						ni.Addrs = append(ni.Addrs, ipn.IP)
					}
				}
			}
			out = append(out, ni)
		}
	}
	var route net.IP
	d := net.Dialer{Timeout: 200 * time.Millisecond}
	if c, err := d.Dial("udp4", "8.8.8.8:53"); err == nil {
		if ua, ok := c.LocalAddr().(*net.UDPAddr); ok {
			route = ua.IP
		}
		_ = c.Close()
	}
	return out, route
}

// GetPhoneAppConnect answers Pengaturan ▸ Aplikasi HP: the shop name, how the
// server listens, the LAN addresses a phone can use (preferred first), the
// saved remote address and the QR payload per address. OWNER-only (proto).
func (s *SettingsService) GetPhoneAppConnect(
	ctx context.Context,
	_ *connect.Request[settingsifacev1.GetPhoneAppConnectRequest],
) (*connect.Response[settingsifacev1.GetPhoneAppConnectResponse], error) {
	name, err := s.phoneShopName(ctx)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	remote, err := common.GetPhoneAppRemoteURL(ctx, s.db)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	port := s.listenPort
	if port <= 0 {
		port = defaultListenPort
	}
	probe := s.netProbe
	if probe == nil {
		probe = systemNetwork
	}
	host := s.listenHost
	if host == "" {
		host = "0.0.0.0"
	}
	reachable := !loopbackOnly(host)
	var addrs []lanAddr
	if reachable {
		ifaces, route := probe()
		addrs = lanAddresses(host, ifaces, route)
	}
	resp := &settingsifacev1.GetPhoneAppConnectResponse{
		ShopName:     name,
		ListenHost:   host,
		ListenPort:   int32(port),
		LanReachable: reachable,
		RemoteUrl:    remote,
	}
	for _, a := range addrs {
		u := lanURL(a.IP, port)
		resp.LanAddresses = append(resp.LanAddresses, &settingsifacev1.PhoneLanAddress{
			Ip:            a.IP,
			InterfaceName: a.Iface,
			Preferred:     a.Preferred,
			Url:           u,
			Payload:       PhoneConnectPayload(name, u, remote),
		})
	}
	if len(resp.LanAddresses) > 0 {
		resp.Payload = resp.LanAddresses[0].Payload
	} else {
		resp.Payload = PhoneConnectPayload(name, "", remote)
	}
	return connect.NewResponse(resp), nil
}

// SetPhoneAppRemoteUrl validates and stores the remote address ("" clears it).
func (s *SettingsService) SetPhoneAppRemoteUrl(
	ctx context.Context,
	req *connect.Request[settingsifacev1.SetPhoneAppRemoteUrlRequest],
) (*connect.Response[settingsifacev1.SetPhoneAppRemoteUrlResponse], error) {
	v, rule := normaliseRemoteURL(req.Msg.RemoteUrl)
	if rule != "" {
		f := &errorifacev1.InvalidFieldErr{Field: "remote_url", Rule: rule}
		if rule == "max_len" {
			f.Max = MaxRemoteURLLen
		}
		return nil, errs.Invalid("settings.remote_url_invalid", f)
	}
	if err := common.SetPhoneAppRemoteURL(ctx, s.db, v); err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return connect.NewResponse(&settingsifacev1.SetPhoneAppRemoteUrlResponse{RemoteUrl: v}), nil
}

// phoneShopName is the owner's app title, else the built-in brand of the
// shop's type (the frontends' app.pharmacyName / app.name).
func (s *SettingsService) phoneShopName(ctx context.Context) (string, error) {
	title, err := common.GetAppTitle(ctx, s.db)
	if err != nil || title != "" {
		return title, err
	}
	bt, err := common.GetBussinessType(ctx, s.db)
	if err != nil {
		return "", err
	}
	if bt == common.BussinessTypePharmacyShop {
		return "Apotek", nil
	}
	return "Justmart", nil
}
