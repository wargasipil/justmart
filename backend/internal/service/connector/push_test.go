package connector

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	connectorifacev1 "github.com/justmart/backend/gen/connector_iface/v1"
	"github.com/justmart/backend/internal/errs"
)

// Two tills, two connectors: a job for one PC's printer goes to that PC only.
// When that PC is offline the job is refused, naming the computer (as it last
// connected) and the printer, and is NOT sent to the other connector; a
// printer the connected PC does not have is refused too.
// acceptance: PRINTER-4
func TestPush_OwnPrinterOnly_NeverAnotherPC(t *testing.T) {
	t.Parallel()
	s := NewConnectorService(true)
	ch1 := make(chan *connectorifacev1.ServerEvent, 4)
	ch2 := make(chan *connectorifacev1.ServerEvent, 4)
	pc1 := &conn{deviceID: "dev-1", deviceName: "KASIR-1", printers: []string{"EPSON-1"}, send: func(ev *connectorifacev1.ServerEvent) error { ch1 <- ev; return nil }}
	pc2 := &conn{deviceID: "dev-2", deviceName: "KASIR-2", printers: []string{"EPSON-2"}, send: func(ev *connectorifacev1.ServerEvent) error { ch2 <- ev; return nil }}
	s.register(pc1)
	s.register(pc2)

	_, err := s.Push("dev-2", "EPSON-2", []byte("r"))
	require.NoError(t, err)
	require.Equal(t, "EPSON-2", (<-ch2).GetPrintJob().GetPrinterName())
	require.Empty(t, ch1)

	// KASIR-2 goes offline: its till's job is refused, never sent to KASIR-1.
	s.unregister(pc2)
	_, err = s.Push("dev-2", "EPSON-2", []byte("r"))
	require.Equal(t, connect.CodeUnavailable, connect.CodeOf(err))
	require.Equal(t, "print.connector_not_connected", errs.Token(err))
	d, ok := errs.Detail[*connectorifacev1.ConnectorServiceErr](err)
	require.True(t, ok)
	nc := d.GetConnectorNotConnected()
	require.Equal(t, "dev-2", nc.GetDeviceId())
	require.Equal(t, "KASIR-2", nc.GetDeviceName(), "named as it last connected")
	require.Equal(t, "EPSON-2", nc.GetPrinterName())
	require.Empty(t, ch1, "no fallback to another PC's printer")

	// A device the server never saw: the name falls back to its id.
	_, err = s.Push("dev-9", "X", nil)
	d, _ = errs.Detail[*connectorifacev1.ConnectorServiceErr](err)
	require.Equal(t, "dev-9", d.GetConnectorNotConnected().GetDeviceName())

	// KASIR-1 is connected but has no "EPSON-2".
	_, err = s.Push("dev-1", "EPSON-2", []byte("r"))
	require.Equal(t, connect.CodeUnavailable, connect.CodeOf(err))
	require.Equal(t, "print.printer_not_on_connector", errs.Token(err))
	d, _ = errs.Detail[*connectorifacev1.ConnectorServiceErr](err)
	pn := d.GetPrinterNotOnConnector()
	require.Equal(t, "KASIR-1", pn.GetDeviceName())
	require.Equal(t, "EPSON-2", pn.GetPrinterName())
	require.Empty(t, ch1)

	// Back online: its own printer again.
	s.register(&conn{deviceID: "dev-2", deviceName: "KASIR-2", printers: []string{"EPSON-2"}, send: func(ev *connectorifacev1.ServerEvent) error { ch2 <- ev; return nil }})
	_, err = s.Push("dev-2", "EPSON-2", []byte("r"))
	require.NoError(t, err)
	require.NotNil(t, (<-ch2).GetPrintJob())
}
