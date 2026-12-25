package config

import "testing"

// cloudflare_tunnel_token: "off" (and the other disable words the env var
// takes) in config.yaml means no tunnel from the file. Before v2.1.1 it was
// read as a token and the server tried to start cloudflared with "off".
// Not parallel: clears the tunnel env var.
//
// acceptance: SET-23
func TestCloudflareTunnelToken_YAMLOffMeansNone(t *testing.T) {
	t.Setenv("JUSTMART_CLOUDFLARE_TUNNEL_TOKEN", "")
	for _, v := range []string{`"off"`, "off", "OFF", "none", `"false"`, `"0"`, "disabled", `" off "`} {
		t.Run(v, func(t *testing.T) {
			cfg, err := Load(writeConfig(t, "cloudflare_tunnel_token: "+v+"\n"))
			if err != nil {
				t.Fatalf("Load: %v", err)
			}
			if cfg.CloudflareTunnelToken != "" {
				t.Fatalf("%s should mean no tunnel, got %q", v, cfg.CloudflareTunnelToken)
			}
			if cfg.CloudflareTunnelFromEnv || cfg.CloudflareTunnelDisabledByEnv {
				t.Fatalf("%s in the file must not look like an env decision", v)
			}
		})
	}
	// A real token in the file still runs.
	cfg, err := Load(writeConfig(t, "cloudflare_tunnel_token: eyJhIj...4ifQ\n"))
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if cfg.CloudflareTunnelToken != "eyJhIj...4ifQ" {
		t.Fatalf("real token was swallowed: got %q", cfg.CloudflareTunnelToken)
	}
}
