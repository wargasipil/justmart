//go:build !windows

package main

import "os"

// machineGUID reads /etc/machine-id (systemd; "" when absent).
func machineGUID() string {
	b, err := os.ReadFile("/etc/machine-id")
	if err != nil {
		return ""
	}
	return string(b)
}
