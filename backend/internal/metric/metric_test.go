package metric

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protodesc"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/reflect/protoregistry"
	"google.golang.org/protobuf/types/descriptorpb"

	metricifacev1 "github.com/justmart/backend/gen/metric_iface/v1"
)

// The metrics under test are built IN MEMORY rather than declared in proto/: a test-only message in the contract would
// be served, generated into the frontend and checked by this very package in production.

const (
	qty      = metricifacev1.FieldStatType_FIELD_STAT_TYPE_QTY
	currency = metricifacev1.FieldStatType_FIELD_STAT_TYPE_CURRENCY

	summaryG   = metricifacev1.GroupType_GROUP_TYPE_SUMMARY
	dailyG     = metricifacev1.GroupType_GROUP_TYPE_DAILY
	userG      = metricifacev1.GroupType_GROUP_TYPE_USER
	dateF      = metricifacev1.FilterType_FILTER_TYPE_DATE_RANGE
	userF      = metricifacev1.FilterType_FILTER_TYPE_USER
	productF   = metricifacev1.FilterType_FILTER_TYPE_PRODUCT
	int64Type  = descriptorpb.FieldDescriptorProto_TYPE_INT64
	stringType = descriptorpb.FieldDescriptorProto_TYPE_STRING
)

func option(id string) *metricifacev1.MetricOption {
	return &metricifacev1.MetricOption{
		MetricId:         id,
		SupportedFilters: []metricifacev1.FilterType{dateF, userF},
		RequiredFilters:  []metricifacev1.FilterType{dateF},
		SupportedGroupBy: []metricifacev1.GroupType{summaryG, dailyG, userG},
	}
}

// numberField is a metric field: an int64 with a stat type, sortable or not.
func numberField(name string, number int32, stat metricifacev1.FieldStatType, canSort bool) *descriptorpb.FieldDescriptorProto {
	f := plainField(name, number, int64Type)
	if stat != metricifacev1.FieldStatType_FIELD_STAT_TYPE_UNSPECIFIED {
		proto.SetExtension(f.GetOptions(), metricifacev1.E_FieldStatType, stat)
	}
	if canSort {
		proto.SetExtension(f.GetOptions(), metricifacev1.E_MetricSort, &metricifacev1.SortOption{CanSort: true})
	}
	return f
}

func plainField(name string, number int32, kind descriptorpb.FieldDescriptorProto_Type) *descriptorpb.FieldDescriptorProto {
	return &descriptorpb.FieldDescriptorProto{
		Name:     proto.String(name),
		JsonName: proto.String(name),
		Number:   proto.Int32(number),
		Label:    descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(),
		Type:     kind.Enum(),
		Options:  &descriptorpb.FieldOptions{},
	}
}

func message(name string, opt *metricifacev1.MetricOption, fields ...*descriptorpb.FieldDescriptorProto) *descriptorpb.DescriptorProto {
	opts := &descriptorpb.MessageOptions{}
	if opt != nil {
		proto.SetExtension(opts, metricifacev1.E_Metric, opt)
	}
	return &descriptorpb.DescriptorProto{Name: proto.String(name), Field: fields, Options: opts}
}

// salesMetric is a well-formed metric message named name with id id.
func salesMetric(name, id string) *descriptorpb.DescriptorProto {
	return message(name, option(id),
		numberField("revenue", 1, currency, true),
		numberField("sales_count", 2, qty, false))
}

// registry builds one file per package, each holding the given messages: the shape of several services' protos.
func registry(t *testing.T, packages map[string][]*descriptorpb.DescriptorProto) *protoregistry.Files {
	t.Helper()
	files := new(protoregistry.Files)
	for pkg, messages := range packages {
		fd, err := protodesc.NewFile(&descriptorpb.FileDescriptorProto{
			Name:        proto.String(strings.ReplaceAll(pkg, ".", "/") + "/metric.proto"),
			Package:     proto.String(pkg),
			Syntax:      proto.String("proto3"),
			MessageType: messages,
		}, nil)
		require.NoError(t, err, pkg)
		require.NoError(t, files.RegisterFile(fd), pkg)
	}
	return files
}

func descriptorOf(t *testing.T, files *protoregistry.Files, name string) protoreflect.MessageDescriptor {
	t.Helper()
	found, err := files.FindDescriptorByName(protoreflect.FullName(name))
	require.NoError(t, err, name)
	return found.(protoreflect.MessageDescriptor)
}

func TestValidateDescriptors_AcceptsWellFormedMetrics(t *testing.T) {
	t.Parallel()
	files := registry(t, map[string][]*descriptorpb.DescriptorProto{
		"pos.v1":   {salesMetric("SalesMetric", "metrics/sales"), message("Plain", nil, plainField("name", 1, stringType))},
		"stock.v1": {salesMetric("ReadyMetric", "metrics/stock/ready")},
	})
	require.NoError(t, validateFiles(files))
}

func TestValidateDescriptors_RefusesAMalformedMetric(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name  string
		build func() []*descriptorpb.DescriptorProto
		want  string
	}{
		{"no metric_id", func() []*descriptorpb.DescriptorProto {
			return []*descriptorpb.DescriptorProto{salesMetric("SalesMetric", "")}
		}, "no metric_id"},
		{"no summary", func() []*descriptorpb.DescriptorProto {
			m := salesMetric("SalesMetric", "metrics/sales")
			opt := option("metrics/sales")
			opt.SupportedGroupBy = []metricifacev1.GroupType{dailyG}
			proto.SetExtension(m.GetOptions(), metricifacev1.E_Metric, opt)
			return []*descriptorpb.DescriptorProto{m}
		}, "GROUP_TYPE_SUMMARY"},
		{"unspecified group", func() []*descriptorpb.DescriptorProto {
			m := salesMetric("SalesMetric", "metrics/sales")
			opt := option("metrics/sales")
			opt.SupportedGroupBy = append(opt.SupportedGroupBy, metricifacev1.GroupType_GROUP_TYPE_UNSPECIFIED)
			proto.SetExtension(m.GetOptions(), metricifacev1.E_Metric, opt)
			return []*descriptorpb.DescriptorProto{m}
		}, "GROUP_TYPE_UNSPECIFIED"},
		{"repeated group", func() []*descriptorpb.DescriptorProto {
			m := salesMetric("SalesMetric", "metrics/sales")
			opt := option("metrics/sales")
			opt.SupportedGroupBy = append(opt.SupportedGroupBy, dailyG)
			proto.SetExtension(m.GetOptions(), metricifacev1.E_Metric, opt)
			return []*descriptorpb.DescriptorProto{m}
		}, "twice"},
		{"unspecified filter", func() []*descriptorpb.DescriptorProto {
			m := salesMetric("SalesMetric", "metrics/sales")
			opt := option("metrics/sales")
			opt.SupportedFilters = append(opt.SupportedFilters, metricifacev1.FilterType_FILTER_TYPE_UNSPECIFIED)
			proto.SetExtension(m.GetOptions(), metricifacev1.E_Metric, opt)
			return []*descriptorpb.DescriptorProto{m}
		}, "FILTER_TYPE_UNSPECIFIED"},
		{"required but not supported", func() []*descriptorpb.DescriptorProto {
			m := salesMetric("SalesMetric", "metrics/sales")
			opt := option("metrics/sales")
			opt.RequiredFilters = append(opt.RequiredFilters, productF)
			proto.SetExtension(m.GetOptions(), metricifacev1.E_Metric, opt)
			return []*descriptorpb.DescriptorProto{m}
		}, "does not support it"},
		{"date range not required", func() []*descriptorpb.DescriptorProto {
			m := salesMetric("SalesMetric", "metrics/sales")
			opt := option("metrics/sales")
			opt.RequiredFilters = nil
			proto.SetExtension(m.GetOptions(), metricifacev1.E_Metric, opt)
			return []*descriptorpb.DescriptorProto{m}
		}, "does not require FILTER_TYPE_DATE_RANGE"},
		{"no fields", func() []*descriptorpb.DescriptorProto {
			return []*descriptorpb.DescriptorProto{message("SalesMetric", option("metrics/sales"))}
		}, "has no fields"},
		{"a text field", func() []*descriptorpb.DescriptorProto {
			m := salesMetric("SalesMetric", "metrics/sales")
			m.Field = append(m.Field, plainField("label", 3, stringType))
			return []*descriptorpb.DescriptorProto{m}
		}, "not a single number"},
		{"a repeated number", func() []*descriptorpb.DescriptorProto {
			m := salesMetric("SalesMetric", "metrics/sales")
			f := numberField("history", 3, qty, false)
			f.Label = descriptorpb.FieldDescriptorProto_LABEL_REPEATED.Enum()
			m.Field = append(m.Field, f)
			return []*descriptorpb.DescriptorProto{m}
		}, "not a single number"},
		{"a number without a stat type", func() []*descriptorpb.DescriptorProto {
			m := salesMetric("SalesMetric", "metrics/sales")
			m.Field = append(m.Field, numberField("discount", 3, metricifacev1.FieldStatType_FIELD_STAT_TYPE_UNSPECIFIED, true))
			return []*descriptorpb.DescriptorProto{m}
		}, "no field_stat_type"},
		{"a stat type outside a metric", func() []*descriptorpb.DescriptorProto {
			return []*descriptorpb.DescriptorProto{message("Plain", nil, numberField("n", 1, qty, false))}
		}, "is not a metric"},
		{"a sort outside a metric", func() []*descriptorpb.DescriptorProto {
			return []*descriptorpb.DescriptorProto{message("Plain", nil,
				numberField("n", 1, metricifacev1.FieldStatType_FIELD_STAT_TYPE_UNSPECIFIED, true))}
		}, "is not a metric"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			files := registry(t, map[string][]*descriptorpb.DescriptorProto{"pos.v1": tc.build()})
			err := validateFiles(files)
			require.Error(t, err)
			require.Contains(t, err.Error(), tc.want)
		})
	}
}

func TestValidateDescriptors_RefusesAnIDTwiceAcrossServices(t *testing.T) {
	t.Parallel()
	files := registry(t, map[string][]*descriptorpb.DescriptorProto{
		"pos.v1":   {salesMetric("SalesMetric", "metrics/sales")},
		"stock.v1": {salesMetric("OtherMetric", "metrics/sales")},
	})
	err := validateFiles(files)
	require.Error(t, err)
	require.Contains(t, err.Error(), "declared by both")
}

func TestFields_ReadsTheDeclaration(t *testing.T) {
	t.Parallel()
	files := registry(t, map[string][]*descriptorpb.DescriptorProto{"pos.v1": {salesMetric("SalesMetric", "metrics/sales")}})
	got := Fields(descriptorOf(t, files, "pos.v1.SalesMetric"))
	require.Equal(t, []Field{
		{Name: "revenue", StatType: currency, CanSort: true},
		{Name: "sales_count", StatType: qty, CanSort: false},
	}, got)
}
