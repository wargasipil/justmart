package common

import (
	"context"

	"gorm.io/gorm"
)

// SettingKeyPhoneAppRemoteURL is the app_settings key of the address the shop
// is reachable on from outside (Pengaturan ▸ Aplikasi HP, card JMF-QR). The
// server cannot know it (a token tunnel keeps its hostname in Cloudflare), so
// the owner types it once; it goes into the phone app's QR (docs/mobile-app.md).
const SettingKeyPhoneAppRemoteURL = "phone_app_remote_url"

// GetPhoneAppRemoteURL returns the saved remote address ("" when none).
func GetPhoneAppRemoteURL(ctx context.Context, db *gorm.DB) (string, error) {
	return getSetting(ctx, db, SettingKeyPhoneAppRemoteURL)
}

// SetPhoneAppRemoteURL stores the remote address as given (the caller
// validates and normalises it); "" clears it.
func SetPhoneAppRemoteURL(ctx context.Context, db *gorm.DB, url string) error {
	return setSetting(ctx, db, SettingKeyPhoneAppRemoteURL, url)
}
