package config

import "testing"

// web.legacy_ui decides whether /lama serves the old screens. Absent = on: a
// shop upgrading from v1.x has a config.yaml without the key and must keep the
// emergency fallback. JUSTMART_LEGACY_UI wins over the file both ways (Docker
// and Fly bake their config read-only).
//
// acceptance: SHIP-3
func TestWebLegacyUI(t *testing.T) {
	cases := []struct {
		name string
		body string
		env  string
		want bool
	}{
		{"key absent (a v1.x config) = on", "server:\n  port: 8080\n", "", true},
		{"web section without the key = on", "web: {}\n", "", true},
		{"explicit true", "web:\n  legacy_ui: true\n", "", true},
		{"explicit false", "web:\n  legacy_ui: false\n", "", false},
		{"env false beats file true", "web:\n  legacy_ui: true\n", "false", false},
		{"env 0 beats absent", "server:\n  port: 8080\n", "0", false},
		{"env off", "server:\n  port: 8080\n", "off", false},
		{"env true beats file false", "web:\n  legacy_ui: false\n", "true", true},
		{"env 1 beats file false", "web:\n  legacy_ui: false\n", "1", true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Setenv("JUSTMART_LEGACY_UI", c.env)
			cfg, err := Load(writeConfig(t, c.body))
			if err != nil {
				t.Fatalf("Load: %v", err)
			}
			if got := cfg.Web.LegacyUIEnabled(); got != c.want {
				t.Fatalf("LegacyUIEnabled() = %v, want %v", got, c.want)
			}
		})
	}
}
