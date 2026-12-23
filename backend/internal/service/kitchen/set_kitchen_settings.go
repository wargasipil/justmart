package kitchen

import (
	"context"

	"connectrpc.com/connect"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/service/common"
)

// SetKitchenSettings stores Pengaturan > Dapur & printer's "Tiket dapur":
// print on send, print BATAL, and the minutes after which a card on the
// kitchen screen turns amber and red (1..240, amber before red).
func (s *KitchenService) SetKitchenSettings(
	ctx context.Context,
	req *connect.Request[posifacev1.SetKitchenSettingsRequest],
) (*connect.Response[posifacev1.SetKitchenSettingsResponse], error) {
	in := req.Msg.Settings
	if in == nil || in.WarnMinutes < 1 || in.LateMinutes > common.MaxKitchenMinutes || in.WarnMinutes >= in.LateMinutes {
		var warn, late int32
		if in != nil {
			warn, late = in.WarnMinutes, in.LateMinutes
		}
		return nil, kitchenErr(connect.CodeInvalidArgument, "kitchen.minutes_invalid", &posifacev1.KitchenServiceErr{
			Error: &posifacev1.KitchenServiceErr_MinutesInvalid{MinutesInvalid: &posifacev1.KitchenMinutesInvalidErr{
				WarnMinutes: warn, LateMinutes: late, Max: common.MaxKitchenMinutes,
			}},
		})
	}
	set := common.KitchenSettings{PrintOnSend: in.PrintOnSend, PrintVoid: in.PrintVoid, WarnMin: in.WarnMinutes, LateMin: in.LateMinutes}
	if err := common.SetKitchenSettings(ctx, s.db, set); err != nil {
		return nil, internal(err)
	}
	return connect.NewResponse(&posifacev1.SetKitchenSettingsResponse{Settings: settingsToProto(set)}), nil
}
