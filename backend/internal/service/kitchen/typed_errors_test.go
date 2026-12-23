package kitchen_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/errs"
)

// Typed errors (docs/errors.md, card E5): a Dapur refusal names the station,
// the ticket count and the limits.
// acceptance: ERR-42
func TestTypedErrors_KitchenRefusalsCarryData(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	coffee := e.category(t, "Kopi")
	bar := e.station(t, "Bar", posifacev1.StationPrinterKind_STATION_PRINTER_KIND_UNSPECIFIED, coffee)

	// A taken station name names the station that has it.
	_, err := e.svc.CreateStation(e.ctx, connect.NewRequest(&posifacev1.CreateStationRequest{Name: "bar"}))
	require.Equal(t, connect.CodeAlreadyExists, connect.CodeOf(err))
	require.Equal(t, "kitchen.name_taken", errs.Token(err))
	tk := errs.CommonOf(err).GetTaken()
	require.Equal(t, "kitchen_station", tk.GetEntity())
	require.Equal(t, bar, tk.GetOtherId())
	require.Equal(t, "Bar", tk.GetOtherName())

	// An empty name is the shared required rule on "name".
	_, err = e.svc.CreateStation(e.ctx, connect.NewRequest(&posifacev1.CreateStationRequest{Name: "  "}))
	require.Equal(t, "kitchen.name_required", errs.Token(err))
	require.Equal(t, "required", errs.CommonOf(err).GetInvalidField().GetRule())

	// A LAN printer without an address: required on "printer".
	_, err = e.svc.CreateStation(e.ctx, connect.NewRequest(&posifacev1.CreateStationRequest{
		Name: "Dapur", PrinterKind: posifacev1.StationPrinterKind_STATION_PRINTER_KIND_LAN,
	}))
	require.Equal(t, "kitchen.printer_required", errs.Token(err))
	require.Equal(t, "printer", errs.CommonOf(err).GetInvalidField().GetField())

	// A station with tickets on the screen: its name and how many.
	kopi := e.dish(t, "Es Kopi", coffee)
	e.send(t, e.ctx, line{kopi, 1})
	_, err = e.svc.DeleteStation(e.ctx, connect.NewRequest(&posifacev1.DeleteStationRequest{Id: bar}))
	require.Equal(t, connect.CodeFailedPrecondition, connect.CodeOf(err))
	sb, ok := errs.Detail[*posifacev1.KitchenServiceErr](err)
	require.True(t, ok)
	require.Equal(t, "Bar", sb.GetStationBusy().GetStationName())
	require.EqualValues(t, 1, sb.GetStationBusy().GetOpenTickets())

	// Amber not sooner than red: both values and the limit.
	_, err = e.svc.SetKitchenSettings(e.ctx, connect.NewRequest(&posifacev1.SetKitchenSettingsRequest{
		Settings: &posifacev1.KitchenSettings{WarnMinutes: 20, LateMinutes: 10},
	}))
	require.Equal(t, "kitchen.minutes_invalid", errs.Token(err))
	mi, _ := errs.Detail[*posifacev1.KitchenServiceErr](err)
	require.EqualValues(t, 20, mi.GetMinutesInvalid().GetWarnMinutes())
	require.EqualValues(t, 10, mi.GetMinutesInvalid().GetLateMinutes())
	require.EqualValues(t, 240, mi.GetMinutesInvalid().GetMax())

	// An unknown ticket is the shared not-found.
	missing := "00000000-0000-0000-0000-00000000dead"
	_, err = e.svc.ReopenTicket(e.ctx, connect.NewRequest(&posifacev1.ReopenTicketRequest{Id: missing}))
	require.Equal(t, connect.CodeNotFound, connect.CodeOf(err))
	require.Equal(t, "kitchen_ticket", errs.CommonOf(err).GetNotFound().GetEntity())
}
