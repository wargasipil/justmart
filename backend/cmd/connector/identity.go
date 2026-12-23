package main

import (
	"encoding/json"
	"errors"
	"io/fs"
	"log/slog"
	"os"
	"strings"

	"github.com/google/uuid"
)

// identity is the connector's stable device id + display name, persisted to
// connector-identity.json (in the working dir) so the server recognizes the
// same device across restarts. Do not delete the file.
//
// Machine is the fingerprint of the PC that minted the id ("guid:<Windows
// MachineGuid>", else "host:<hostname>"). The file lives in the connector's
// folder, and a folder copied to a second PC after its first run (the portable
// zip's connector/, an installer data dir) used to bring the SAME id along: the
// server keeps one connection per id, so the two PCs showed up as one device
// and every till printed to whichever connected last. A file whose fingerprint
// is not this PC's therefore gets a new id (see loadOrCreateIdentityAt).
type identity struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Machine string `json:"machine,omitempty"`
}

const identityFile = "connector-identity.json"

// loadOrCreateIdentity reads connector-identity.json, or mints a new identity
// (uuid + hostname + machine fingerprint) and writes it.
func loadOrCreateIdentity() (identity, error) {
	host, _ := os.Hostname()
	id, reason, err := loadOrCreateIdentityAt(identityFile, host, machineFingerprint(host))
	if err != nil {
		return identity{}, err
	}
	if reason != "" {
		slog.Warn("connector identity: minted a new device id", "reason", reason, "device", id.Name, "device_id", id.ID)
	}
	return id, nil
}

// loadOrCreateIdentityAt is loadOrCreateIdentity with the file, hostname and
// fingerprint passed in (tests). It keeps the stored id when the file was made
// on this machine and mints a new one otherwise; reason says why a new id was
// minted ("" = kept, or a first run with no file).
//
//   - a file with a fingerprint: kept only when it equals this machine's.
//   - an old file (no fingerprint): kept when its name is this hostname
//     (case-insensitive, as Windows names are), and upgraded with the
//     fingerprint; a different name means it came from another PC.
func loadOrCreateIdentityAt(path, host, machine string) (identity, string, error) {
	if host == "" {
		host = "connector"
	}
	reason := ""
	data, err := os.ReadFile(path)
	switch {
	case err == nil:
		var id identity
		if json.Unmarshal(data, &id) == nil && id.ID != "" {
			switch {
			case id.Machine != "" && id.Machine == machine:
				if id.Name != host { // same PC, renamed: keep the id, show the new name
					id.Name = host
					return id, "", writeIdentity(path, id)
				}
				return id, "", nil
			case id.Machine == "" && strings.EqualFold(id.Name, host):
				id.Machine = machine
				return id, "", writeIdentity(path, id)
			case id.Machine != "":
				reason = "the identity file was made on another computer (" + id.Machine + ")"
			default:
				reason = "the identity file was made on another computer (" + id.Name + ")"
			}
		} else {
			reason = "the identity file could not be read"
		}
	case !errors.Is(err, fs.ErrNotExist):
		reason = "the identity file could not be read"
	}
	id := identity{ID: uuid.NewString(), Name: host, Machine: machine}
	if err := writeIdentity(path, id); err != nil {
		return identity{}, "", err
	}
	return id, reason, nil
}

func writeIdentity(path string, id identity) error {
	data, err := json.MarshalIndent(id, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(path, data, 0o600)
}

// machineFingerprint: "guid:<MachineGuid>" where the OS has one (Windows
// registry, /etc/machine-id elsewhere); otherwise "host:<hostname>".
func machineFingerprint(host string) string {
	if g := strings.TrimSpace(machineGUID()); g != "" {
		return "guid:" + strings.ToLower(g)
	}
	return "host:" + strings.ToLower(host)
}
