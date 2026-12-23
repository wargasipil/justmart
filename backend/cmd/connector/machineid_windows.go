//go:build windows

package main

import "golang.org/x/sys/windows/registry"

// machineGUID reads HKLM\SOFTWARE\Microsoft\Cryptography\MachineGuid, the id
// Windows gives one installation (it survives a rename; "" when unreadable).
func machineGUID() string {
	k, err := registry.OpenKey(registry.LOCAL_MACHINE, `SOFTWARE\Microsoft\Cryptography`, registry.QUERY_VALUE|registry.WOW64_64KEY)
	if err != nil {
		return ""
	}
	defer k.Close()
	v, _, err := k.GetStringValue("MachineGuid")
	if err != nil {
		return ""
	}
	return v
}
