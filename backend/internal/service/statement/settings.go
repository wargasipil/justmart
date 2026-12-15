package statement

import (
	"context"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// DefaultPphRateBP is PP 55/2022's PPh Final UMKM rate: 0.5%.
const DefaultPphRateBP = 50

var monthRe = regexp.MustCompile(`^\d{4}-(0[1-9]|1[0-2])$`)

// LoadSettings reads the statement settings from app_settings (defaults for
// keys never written).
func LoadSettings(ctx context.Context, db *gorm.DB) (*financeifacev1.StatementSettings, error) {
	out := &financeifacev1.StatementSettings{PphFinalRateBp: DefaultPphRateBP}
	keys := []string{
		common.SettingKeyPphFinalEnabled, common.SettingKeyPphFinalRateBP, common.SettingKeyPphFinalStartMonth,
		common.SettingKeyPphFinalFreeTurnover, common.SettingKeyStatementNpwp, common.SettingKeyStatementAddress,
		common.SettingKeyStatementSignerName, common.SettingKeyStatementSignerTitle, common.SettingKeyStatementCalkGeneral,
	}
	var rows []model.AppSetting
	if err := db.WithContext(ctx).Where("key IN ?", keys).Find(&rows).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	vals := map[string]*string{}
	for _, k := range keys {
		empty := ""
		vals[k] = &empty
	}
	for i := range rows {
		vals[rows[i].Key] = &rows[i].Value
	}
	out.PphFinalEnabled = *vals[common.SettingKeyPphFinalEnabled] == "1"
	if n, err := strconv.ParseInt(strings.TrimSpace(*vals[common.SettingKeyPphFinalRateBP]), 10, 32); err == nil && n > 0 {
		out.PphFinalRateBp = int32(n)
	}
	out.PphFinalStartMonth = *vals[common.SettingKeyPphFinalStartMonth]
	if n, err := strconv.ParseInt(strings.TrimSpace(*vals[common.SettingKeyPphFinalFreeTurnover]), 10, 64); err == nil && n > 0 {
		out.PphFinalFreeTurnover = n
	}
	out.Npwp = *vals[common.SettingKeyStatementNpwp]
	out.Address = *vals[common.SettingKeyStatementAddress]
	out.SignerName = *vals[common.SettingKeyStatementSignerName]
	out.SignerTitle = *vals[common.SettingKeyStatementSignerTitle]
	out.CalkGeneral = *vals[common.SettingKeyStatementCalkGeneral]
	return out, nil
}

// cleanSettings validates a settings write and fills what follows from it:
// switching the tax on with no start month starts it this month.
func (s *Service) cleanSettings(in *financeifacev1.StatementSettings) (*financeifacev1.StatementSettings, error) {
	if in == nil {
		in = &financeifacev1.StatementSettings{}
	}
	out := &financeifacev1.StatementSettings{
		PphFinalEnabled:      in.PphFinalEnabled,
		PphFinalRateBp:       in.PphFinalRateBp,
		PphFinalStartMonth:   strings.TrimSpace(in.PphFinalStartMonth),
		PphFinalFreeTurnover: in.PphFinalFreeTurnover,
		Npwp:                 strings.TrimSpace(in.Npwp),
		Address:              strings.TrimSpace(in.Address),
		SignerName:           strings.TrimSpace(in.SignerName),
		SignerTitle:          strings.TrimSpace(in.SignerTitle),
		CalkGeneral:          strings.TrimSpace(in.CalkGeneral),
	}
	if out.PphFinalRateBp == 0 {
		out.PphFinalRateBp = DefaultPphRateBP
	}
	if out.PphFinalRateBp < 0 || out.PphFinalRateBp > 10000 {
		return nil, common.TokenError(connect.CodeInvalidArgument, "statement.tax_rate_invalid")
	}
	if out.PphFinalFreeTurnover < 0 {
		return nil, common.TokenError(connect.CodeInvalidArgument, "statement.free_turnover_invalid")
	}
	if out.PphFinalStartMonth != "" && !monthRe.MatchString(out.PphFinalStartMonth) {
		return nil, common.TokenError(connect.CodeInvalidArgument, "statement.month_invalid")
	}
	if out.PphFinalEnabled && out.PphFinalStartMonth == "" {
		out.PphFinalStartMonth = s.now().In(time.Local).Format("2006-01")
	}
	for _, t := range []string{out.Npwp, out.Address, out.SignerName, out.SignerTitle, out.CalkGeneral} {
		if utf8.RuneCountInString(t) > maxTextLen {
			return nil, common.TokenError(connect.CodeInvalidArgument, "statement.text_too_long")
		}
	}
	return out, nil
}

func saveSettings(ctx context.Context, db *gorm.DB, st *financeifacev1.StatementSettings) error {
	enabled := "0"
	if st.PphFinalEnabled {
		enabled = "1"
	}
	kv := [][2]string{
		{common.SettingKeyPphFinalEnabled, enabled},
		{common.SettingKeyPphFinalRateBP, strconv.Itoa(int(st.PphFinalRateBp))},
		{common.SettingKeyPphFinalStartMonth, st.PphFinalStartMonth},
		{common.SettingKeyPphFinalFreeTurnover, strconv.FormatInt(st.PphFinalFreeTurnover, 10)},
		{common.SettingKeyStatementNpwp, st.Npwp},
		{common.SettingKeyStatementAddress, st.Address},
		{common.SettingKeyStatementSignerName, st.SignerName},
		{common.SettingKeyStatementSignerTitle, st.SignerTitle},
		{common.SettingKeyStatementCalkGeneral, st.CalkGeneral},
	}
	return db.Transaction(func(tx *gorm.DB) error {
		for _, p := range kv {
			if err := common.SetSettingValue(ctx, tx, p[0], p[1]); err != nil {
				return err
			}
		}
		return nil
	})
}
