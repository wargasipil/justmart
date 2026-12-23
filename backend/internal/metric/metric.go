// Package metric is the shared half of every analytic service (CLAUDE.md "Analytics revamp", ported from
// warehouse_revamp's san_metric). It reads what a metric declares on its proto message (metric_iface.v1), refuses to
// boot on a malformed one (ValidateDescriptors, MustCatalog), and parses a MetricSearch / MetricData request into a
// query a service can run.
//
// It ships functions, not a flow: each service (sale, stock, finance) owns its handlers, its report tables and its SQL.
// This package only answers what a metric declared and whether a request fits it.
package metric

import (
	"errors"
	"fmt"
	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"slices"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/reflect/protoregistry"
	"google.golang.org/protobuf/types/descriptorpb"

	metricifacev1 "github.com/justmart/backend/gen/metric_iface/v1"
)

// TokenBadRequest is the token of every request that does not fit a metric.
const TokenBadRequest = "metric.bad_request"

// requestError is a typed refusal (docs/errors.md) that keeps, for the server
// log and the tests, the English reason the screen never sees: on the wire it
// is the Connect error alone (token + InvalidFieldErr).
type requestError struct {
	ce  *connect.Error
	why string
}

func (e *requestError) Error() string { return e.ce.Error() + ": " + e.why }
func (e *requestError) Unwrap() error { return e.ce }

// invalid is a request that does not fit what the metric declared: the caller's mistake, never the server's.
// The screens build these requests, so a person meets it only through a bug: the field is "request".
func invalid(format string, args ...any) error {
	return invalidField(&errorifacev1.InvalidFieldErr{Field: "request", Rule: "format"}, format, args...)
}

// invalidField is a refusal a person can cause (a date range), with its field and rule.
func invalidField(f *errorifacev1.InvalidFieldErr, format string, args ...any) error {
	return &requestError{ce: errs.Invalid(TokenBadRequest, f), why: fmt.Sprintf("metric: "+format, args...)}
}

// ErrNotServed marks a metric that is declared in proto but whose numbers are not built yet.
var ErrNotServed = errors.New("metric: not served yet")

// NotServed answers a request for a declared metric whose provider has not landed yet.
func NotServed(m *Metric) error {
	return &requestError{
		ce: errs.Common(connect.CodeUnimplemented, "metric.not_served", &errorifacev1.CommonErr{Error: &errorifacev1.CommonErr_NotFound{
			NotFound: &errorifacev1.NotFoundErr{Entity: "metric", Id: m.ID},
		}}),
		why: fmt.Sprintf("%v: %s", ErrNotServed, m.ID),
	}
}

// OptionOf reads the (metric) option off a message. nil means the message is not a metric.
func OptionOf(desc protoreflect.MessageDescriptor) *metricifacev1.MetricOption {
	opts, ok := desc.Options().(*descriptorpb.MessageOptions)
	if !ok || opts == nil || !proto.HasExtension(opts, metricifacev1.E_Metric) {
		return nil
	}
	option, _ := proto.GetExtension(opts, metricifacev1.E_Metric).(*metricifacev1.MetricOption)
	return option
}

func sortOptionOf(field protoreflect.FieldDescriptor) *metricifacev1.SortOption {
	opts, ok := field.Options().(*descriptorpb.FieldOptions)
	if !ok || opts == nil || !proto.HasExtension(opts, metricifacev1.E_MetricSort) {
		return nil
	}
	option, _ := proto.GetExtension(opts, metricifacev1.E_MetricSort).(*metricifacev1.SortOption)
	return option
}

func statTypeOf(field protoreflect.FieldDescriptor) metricifacev1.FieldStatType {
	opts, ok := field.Options().(*descriptorpb.FieldOptions)
	if !ok || opts == nil {
		return metricifacev1.FieldStatType_FIELD_STAT_TYPE_UNSPECIFIED
	}
	statType, _ := proto.GetExtension(opts, metricifacev1.E_FieldStatType).(metricifacev1.FieldStatType)
	return statType
}

// Field is one number field of a metric as the metric declares it.
type Field struct {
	Name     string
	StatType metricifacev1.FieldStatType
	CanSort  bool
}

// Fields lists a metric's fields in declaration order.
func Fields(desc protoreflect.MessageDescriptor) []Field {
	fields := desc.Fields()
	out := make([]Field, 0, fields.Len())
	for i := range fields.Len() {
		f := fields.Get(i)
		out = append(out, Field{
			Name:     string(f.Name()),
			StatType: statTypeOf(f),
			CanSort:  sortOptionOf(f).GetCanSort(),
		})
	}
	return out
}

// ValidateDescriptors checks, at app start, every metric registered in the binary. Each of these is silent at runtime
// otherwise:
//
//   - an empty or repeated metric_id: two services answer for one column and the page keeps whichever it read last;
//   - no GROUP_TYPE_SUMMARY: the metric has no headline;
//   - a required filter it does not support, or a date range it does not require: no request could ever fit, or a
//     metric would read without a period;
//   - UNSPECIFIED or a repeat in a list: the declaration says nothing clear;
//   - a field that is not a single number, or a number with no field_stat_type: the table can neither show nor
//     format it, and the graph cannot tell a count from an amount;
//   - metric_sort or field_stat_type outside a metric: nothing reads it.
//
// A malformed metric stops the process rather than serving a report that quietly disagrees with itself.
func ValidateDescriptors() error {
	return validateFiles(protoregistry.GlobalFiles)
}

func validateFiles(files *protoregistry.Files) error {
	owners := map[string]protoreflect.FullName{}
	var err error
	files.RangeFiles(func(file protoreflect.FileDescriptor) bool {
		err = validateMessages(file.Messages(), owners)
		return err == nil
	})
	return err
}

func validateMessages(messages protoreflect.MessageDescriptors, owners map[string]protoreflect.FullName) error {
	for i := range messages.Len() {
		msg := messages.Get(i)
		if err := validateMessage(msg, owners); err != nil {
			return err
		}
		if err := validateMessages(msg.Messages(), owners); err != nil {
			return err
		}
	}
	return nil
}

func validateMessage(msg protoreflect.MessageDescriptor, owners map[string]protoreflect.FullName) error {
	option := OptionOf(msg)
	if option == nil {
		fields := msg.Fields()
		for i := range fields.Len() {
			f := fields.Get(i)
			if sortOptionOf(f) != nil || statTypeOf(f) != metricifacev1.FieldStatType_FIELD_STAT_TYPE_UNSPECIFIED {
				return fmt.Errorf("metric: %s.%s carries metric_sort or field_stat_type but %s is not a metric",
					msg.FullName(), f.Name(), msg.FullName())
			}
		}
		return nil
	}

	id := option.GetMetricId()
	if id == "" {
		return fmt.Errorf("metric: %s declares (metric) with no metric_id", msg.FullName())
	}
	if owner, taken := owners[id]; taken {
		return fmt.Errorf("metric: metric_id %q is declared by both %s and %s; an id is unique across every service",
			id, owner, msg.FullName())
	}
	owners[id] = msg.FullName()

	return checkMetric(msg, option)
}

// checkMetric holds the rules one metric must meet on its own.
func checkMetric(msg protoreflect.MessageDescriptor, option *metricifacev1.MetricOption) error {
	id := option.GetMetricId()
	name := fmt.Sprintf("%s (%q)", msg.FullName(), id)

	groups := option.GetSupportedGroupBy()
	if err := checkList(name, "group", groups, metricifacev1.GroupType_GROUP_TYPE_UNSPECIFIED); err != nil {
		return err
	}
	if !slices.Contains(groups, metricifacev1.GroupType_GROUP_TYPE_SUMMARY) {
		return fmt.Errorf("metric: %s does not list GROUP_TYPE_SUMMARY; every metric has a headline", name)
	}

	supported := option.GetSupportedFilters()
	if err := checkList(name, "supported filter", supported, metricifacev1.FilterType_FILTER_TYPE_UNSPECIFIED); err != nil {
		return err
	}
	required := option.GetRequiredFilters()
	if err := checkList(name, "required filter", required, metricifacev1.FilterType_FILTER_TYPE_UNSPECIFIED); err != nil {
		return err
	}
	for _, r := range required {
		if !slices.Contains(supported, r) {
			return fmt.Errorf("metric: %s requires %s but does not support it; no request could carry it", name, r)
		}
	}
	if !slices.Contains(required, metricifacev1.FilterType_FILTER_TYPE_DATE_RANGE) {
		return fmt.Errorf("metric: %s does not require FILTER_TYPE_DATE_RANGE; every metric reads a period", name)
	}

	fields := msg.Fields()
	if fields.Len() == 0 {
		return fmt.Errorf("metric: %s has no fields", name)
	}
	for i := range fields.Len() {
		f := fields.Get(i)
		if f.Cardinality() == protoreflect.Repeated || !isNumber(f.Kind()) {
			return fmt.Errorf("metric: %s.%s is not a single number; every field of a metric is a column of numbers",
				msg.FullName(), f.Name())
		}
		if statTypeOf(f) == metricifacev1.FieldStatType_FIELD_STAT_TYPE_UNSPECIFIED {
			return fmt.Errorf("metric: %s.%s carries no field_stat_type; the screen cannot tell a count from an amount",
				msg.FullName(), f.Name())
		}
	}
	return nil
}

func checkList[T comparable](name, what string, list []T, unspecified T) error {
	seen := map[T]bool{}
	for _, v := range list {
		if v == unspecified {
			return fmt.Errorf("metric: %s lists %v as a %s", name, v, what)
		}
		if seen[v] {
			return fmt.Errorf("metric: %s lists %v twice as a %s", name, v, what)
		}
		seen[v] = true
	}
	return nil
}

func isNumber(kind protoreflect.Kind) bool {
	switch kind {
	case protoreflect.Int32Kind, protoreflect.Sint32Kind, protoreflect.Sfixed32Kind,
		protoreflect.Int64Kind, protoreflect.Sint64Kind, protoreflect.Sfixed64Kind,
		protoreflect.Uint32Kind, protoreflect.Fixed32Kind,
		protoreflect.Uint64Kind, protoreflect.Fixed64Kind,
		protoreflect.FloatKind, protoreflect.DoubleKind:
		return true
	default:
		return false
	}
}
