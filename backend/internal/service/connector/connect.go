package connector

import (
	"context"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/service/common"

	"connectrpc.com/connect"

	connectorifacev1 "github.com/justmart/backend/gen/connector_iface/v1"
)

// Connect is the long-lived outbound stream from a connector. It is a `public`,
// UNAUTHENTICATED RPC — a connector connects freely (trusted single-shop LAN).
// It registers the device, acks, then blocks until the connector disconnects.
//
// Refused outright unless the server runs in connector print mode (see the
// ConnectorService doc comment): on an internet-facing deploy an open stream is
// a receipt-exfiltration / registry-hijack / memory-exhaustion vector, and the
// unary auth interceptor structurally cannot guard a stream. Returning early —
// before register() and before the ctx.Done() hold — means no registration, no
// push target, and no held goroutine.
func (s *ConnectorService) Connect(
	ctx context.Context,
	req *connect.Request[connectorifacev1.ConnectRequest],
	stream *connect.ServerStream[connectorifacev1.ServerEvent],
) error {
	if !s.enabled {
		return common.PrintErr(connect.CodeFailedPrecondition, "print.connector_mode_off", &connectorifacev1.ConnectorServiceErr{
			Error: &connectorifacev1.ConnectorServiceErr_ConnectorModeOff{ConnectorModeOff: &connectorifacev1.ConnectorModeOffErr{}},
		})
	}

	id := req.Msg.DeviceId
	if id == "" {
		return errs.Required("print.device_id_required", "device_id")
	}

	c := &conn{
		deviceID:   id,
		deviceName: req.Msg.DeviceName,
		printers:   req.Msg.PrinterNames,
		send:       stream.Send,
	}
	s.register(c)
	defer s.unregister(c)

	c.sendMu.Lock()
	err := c.send(&connectorifacev1.ServerEvent{
		Event: &connectorifacev1.ServerEvent_Registered{
			Registered: &connectorifacev1.Registered{DeviceId: id},
		},
	})
	c.sendMu.Unlock()
	if err != nil {
		return err
	}

	// Hold the stream open until the connector disconnects (request ctx cancels).
	<-ctx.Done()
	return nil
}

// register adds c to the registry, replacing any existing conn with the same id
// (a reconnect supersedes the stale one).
func (s *ConnectorService) register(c *conn) {
	s.mu.Lock()
	s.conns[c.deviceID] = c
	s.mu.Unlock()
}

// unregister removes c, but only if it's still the current conn for its id — a
// newer reconnect may have replaced it, and that one must survive.
func (s *ConnectorService) unregister(c *conn) {
	s.mu.Lock()
	if s.conns[c.deviceID] == c {
		delete(s.conns, c.deviceID)
	}
	s.mu.Unlock()
}
