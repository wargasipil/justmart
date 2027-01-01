package auth_test

import (
	"testing"

	"github.com/stretchr/testify/require"

	_ "github.com/justmart/backend/gen/settings_iface/v1"
	"github.com/justmart/backend/internal/auth"
)

// Pengaturan ▸ Aplikasi HP lists the server PC's network addresses and stores
// the shop's public address: the Owner's alone, like the tunnel beside it.
// acceptance: SET-26
func TestPhoneAppPolicy_OwnerOnly(t *testing.T) {
	t.Parallel()
	policy := auth.BuildPolicy()
	for _, name := range []string{"GetPhoneAppConnect", "SetPhoneAppRemoteUrl"} {
		p, ok := policy["/settings_iface.v1.SettingsService/"+name]
		require.True(t, ok, "missing %s", name)
		require.False(t, p.Public, name)
		require.ElementsMatch(t, []string{"OWNER"}, roles(p), name)
	}
}

// The phone app's update notice (card JMF17) is read by every signed-in role
// (each uses the app); it is not public: a sign-in is needed.
// acceptance: SET-35
func TestPhoneAppPolicy_UpdateEveryRole(t *testing.T) {
	t.Parallel()
	p, ok := auth.BuildPolicy()["/settings_iface.v1.SettingsService/GetPhoneAppUpdate"]
	require.True(t, ok)
	require.False(t, p.Public)
	require.ElementsMatch(t, []string{"OWNER", "PHARMACIST", "CASHIER", "APOTEKER", "WAITER", "KITCHEN"}, roles(p))
}
