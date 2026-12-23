package user

import (
	"context"
	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"sort"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	userifacev1 "github.com/justmart/backend/gen/user_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// UploadAvatar replaces the caller's own profile picture. Self-only by
// construction: the request carries no user_id, so there is no path to write
// someone else's avatar and nothing to guard.
//
// Both renditions are required — a row with only an original would silently
// push every avatar/list surface onto the heavy bytes, which is exactly what
// the two-rendition rule exists to prevent.
func (s *UserService) UploadAvatar(
	ctx context.Context,
	req *connect.Request[userifacev1.UploadAvatarRequest],
) (*connect.Response[userifacev1.UploadAvatarResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}

	image := req.Msg.ImageData
	thumb := req.Msg.ThumbData
	if len(image) == 0 {
		return nil, errs.Required("avatar.image_required", "image")
	}
	if len(thumb) == 0 {
		return nil, errs.Required("avatar.thumb_required", "thumb")
	}
	if len(image) > MaxAvatarBytes {
		return nil, errs.Invalid("avatar.image_too_large", &errorifacev1.InvalidFieldErr{Field: "image", Rule: "max_bytes", Max: MaxAvatarBytes})
	}
	if len(thumb) > MaxAvatarThumbBytes {
		return nil, errs.Invalid("avatar.thumb_too_large", &errorifacev1.InvalidFieldErr{Field: "thumb", Rule: "max_bytes", Max: MaxAvatarThumbBytes})
	}
	if !allowedAvatarTypes[req.Msg.ContentType] {
		allowed := make([]string, 0, len(allowedAvatarTypes))
		for ct := range allowedAvatarTypes {
			allowed = append(allowed, ct)
		}
		sort.Strings(allowed)
		return nil, errs.Invalid("avatar.content_type_invalid", &errorifacev1.InvalidFieldErr{Field: "content_type", Rule: "allowed", Allowed: allowed, Value: req.Msg.ContentType})
	}

	now := time.Now()
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		row := model.UserAvatar{
			UserID:      caller.UserID,
			ContentType: req.Msg.ContentType,
			ImageData:   image,
			ThumbData:   thumb,
			UpdatedAt:   now,
		}
		// Upsert: re-uploading replaces both renditions rather than erroring on
		// the primary key.
		if err := tx.Clauses(clause.OnConflict{
			Columns: []clause.Column{{Name: "user_id"}},
			DoUpdates: clause.AssignmentColumns([]string{
				"content_type", "image_data", "thumb_data", "updated_at",
			}),
		}).Create(&row).Error; err != nil {
			return err
		}
		// Keep the denormalized marker on `users` in step, in the same tx — it
		// is what every other read uses to decide whether an avatar exists.
		return tx.Model(&model.User{}).
			Where("id = ?", caller.UserID).
			Update("avatar_updated_at", now).Error
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}

	return connect.NewResponse(&userifacev1.UploadAvatarResponse{
		AvatarUpdatedAt: now.Unix(),
	}), nil
}
