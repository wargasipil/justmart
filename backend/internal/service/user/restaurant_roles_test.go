package user_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	authifacev1 "github.com/justmart/backend/gen/auth_iface/v1"
	userifacev1 "github.com/justmart/backend/gen/user_iface/v1"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/service/servicetest"
	usersvc "github.com/justmart/backend/internal/service/user"
)

// A restaurant assigns Pelayan (WAITER) and Dapur (KITCHEN) and stores them;
// a pharmacy or a shop refuses both (and a restaurant refuses Apoteker).
// acceptance: RESTO-4
func TestCreateUser_RestaurantRolesOnlyInARestaurant(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	for _, tc := range []struct {
		mode    int32
		role    authifacev1.Role
		allowed bool
	}{
		{common.BussinessTypeRestaurant, authifacev1.Role_ROLE_WAITER, true},
		{common.BussinessTypeRestaurant, authifacev1.Role_ROLE_KITCHEN, true},
		{common.BussinessTypeRestaurant, authifacev1.Role_ROLE_CASHIER, true},
		{common.BussinessTypeRestaurant, authifacev1.Role_ROLE_APOTEKER, false},
		{common.BussinessTypeRetail, authifacev1.Role_ROLE_WAITER, false},
		{common.BussinessTypeRetail, authifacev1.Role_ROLE_KITCHEN, false},
		{common.BussinessTypePharmacyShop, authifacev1.Role_ROLE_WAITER, false},
		{common.BussinessTypePharmacyShop, authifacev1.Role_ROLE_KITCHEN, false},
	} {
		db := servicetest.NewDB(t, servicetest.NewConfig(t))
		require.NoError(t, common.SetBussinessType(ctx, db, tc.mode))
		svc := usersvc.NewUserService(db)
		resp, err := svc.CreateUser(ctx, connect.NewRequest(&userifacev1.CreateUserRequest{
			Email: "staff@test.local", Name: "Staff", Password: "supersecret1", Role: tc.role,
		}))
		if !tc.allowed {
			require.Equal(t, connect.CodeFailedPrecondition, connect.CodeOf(err), "%v in mode %d", tc.role, tc.mode)
			continue
		}
		require.NoError(t, err, "%v in mode %d", tc.role, tc.mode)
		require.Equal(t, tc.role, resp.Msg.User.Role)
		var stored string
		require.NoError(t, db.Table("users").Where("id = ?", resp.Msg.User.Id).Pluck("role", &stored).Error)
		require.Equal(t, map[authifacev1.Role]string{
			authifacev1.Role_ROLE_WAITER: "WAITER", authifacev1.Role_ROLE_KITCHEN: "KITCHEN", authifacev1.Role_ROLE_CASHIER: "CASHIER",
		}[tc.role], stored)
	}
}
