package auth_test

import (
	"testing"

	"github.com/stretchr/testify/require"

	_ "github.com/justmart/backend/gen/settings_iface/v1"
	"github.com/justmart/backend/internal/auth"
)

// The phone app prints the receipt on the device's own Bluetooth printer, so
// the till roles read the shop's receipt header / footer and logo (card
// JMF14-S, San 1a). Changing them stays with the Pemilik; Dapur never reads
// them (it prints no receipt).
// acceptance: SET-31
func TestReceiptSettingsPolicy_TillRolesRead(t *testing.T) {
	t.Parallel()
	policy := auth.BuildPolicy()
	const svc = "/settings_iface.v1.SettingsService/"
	for _, name := range []string{"GetReceiptSettings", "GetReceiptLogo"} {
		p, ok := policy[svc+name]
		require.True(t, ok, "missing %s", name)
		require.False(t, p.Public, name)
		require.ElementsMatch(t, []string{"OWNER", "PHARMACIST", "CASHIER", "APOTEKER", "WAITER"}, roles(p), name)
		require.NotContains(t, p.AllowedRoles, "KITCHEN", name)
	}
	for _, name := range []string{"SetReceiptSettings", "UploadReceiptLogo", "DeleteReceiptLogo"} {
		p, ok := policy[svc+name]
		require.True(t, ok, "missing %s", name)
		require.ElementsMatch(t, []string{"OWNER"}, roles(p), name)
	}
}
