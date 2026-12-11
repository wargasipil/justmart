package metric

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoregistry"
	"google.golang.org/protobuf/types/descriptorpb"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// byKey is the `<Metric>ByKey` wrapper: map<string, <Metric>> items = 1.
func byKey(pkg, metric string) *descriptorpb.DescriptorProto {
	name := metric + "ByKey"
	entry := &descriptorpb.DescriptorProto{
		Name: proto.String("ItemsEntry"),
		Field: []*descriptorpb.FieldDescriptorProto{
			plainField("key", 1, stringType),
			{
				Name: proto.String("value"), JsonName: proto.String("value"), Number: proto.Int32(2),
				Label:    descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(),
				Type:     descriptorpb.FieldDescriptorProto_TYPE_MESSAGE.Enum(),
				TypeName: proto.String("." + pkg + "." + metric),
			},
		},
		Options: &descriptorpb.MessageOptions{MapEntry: proto.Bool(true)},
	}
	return &descriptorpb.DescriptorProto{
		Name:       proto.String(name),
		NestedType: []*descriptorpb.DescriptorProto{entry},
		Field: []*descriptorpb.FieldDescriptorProto{{
			Name: proto.String("items"), JsonName: proto.String("items"), Number: proto.Int32(1),
			Label:    descriptorpb.FieldDescriptorProto_LABEL_REPEATED.Enum(),
			Type:     descriptorpb.FieldDescriptorProto_TYPE_MESSAGE.Enum(),
			TypeName: proto.String("." + pkg + "." + name + ".ItemsEntry"),
		}},
	}
}

type oneofCase struct{ name, message string }

// data is a MetricData message whose oneof m holds the given cases.
func data(pkg string, cases ...oneofCase) *descriptorpb.DescriptorProto {
	msg := &descriptorpb.DescriptorProto{
		Name:      proto.String("MetricData"),
		OneofDecl: []*descriptorpb.OneofDescriptorProto{{Name: proto.String("m")}},
	}
	for i, c := range cases {
		msg.Field = append(msg.Field, &descriptorpb.FieldDescriptorProto{
			Name: proto.String(c.name), JsonName: proto.String(c.name), Number: proto.Int32(int32(i + 1)),
			Label:      descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(),
			Type:       descriptorpb.FieldDescriptorProto_TYPE_MESSAGE.Enum(),
			TypeName:   proto.String("." + pkg + "." + c.message),
			OneofIndex: proto.Int32(0),
		})
	}
	return msg
}

func catalogOf(t *testing.T, messages ...*descriptorpb.DescriptorProto) (*Catalog, error) {
	t.Helper()
	files := registry(t, map[string][]*descriptorpb.DescriptorProto{"pos.v1": messages})
	return NewCatalog(descriptorOf(t, files, "pos.v1.MetricData"))
}

func wellFormed() []*descriptorpb.DescriptorProto {
	return []*descriptorpb.DescriptorProto{
		salesMetric("SalesMetric", "metrics/sales"), byKey("pos.v1", "SalesMetric"),
		salesMetric("SalesItemsMetric", "metrics/sales/items"), byKey("pos.v1", "SalesItemsMetric"),
		data("pos.v1",
			oneofCase{"sales_by_key", "SalesMetricByKey"}, oneofCase{"sales_summary", "SalesMetric"},
			oneofCase{"sales_items_by_key", "SalesItemsMetricByKey"}, oneofCase{"sales_items_summary", "SalesItemsMetric"}),
	}
}

func TestNewCatalog_ReadsTheOneof(t *testing.T) {
	t.Parallel()
	c, err := catalogOf(t, wellFormed()...)
	require.NoError(t, err)

	var ids []string
	for _, m := range c.Metrics() {
		ids = append(ids, m.ID)
	}
	require.Equal(t, []string{"metrics/sales", "metrics/sales/items"}, ids)

	m, err := c.ByID("metrics/sales/items")
	require.NoError(t, err)
	require.Equal(t, "pos.v1.SalesItemsMetric", string(m.Desc.FullName()))

	_, err = c.ByID("metrics/nope")
	require.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(err))
}

func TestNewCatalog_RefusesAMalformedOneof(t *testing.T) {
	t.Parallel()
	metrics := func() []*descriptorpb.DescriptorProto {
		return []*descriptorpb.DescriptorProto{salesMetric("SalesMetric", "metrics/sales"), byKey("pos.v1", "SalesMetric")}
	}
	cases := []struct {
		name     string
		messages []*descriptorpb.DescriptorProto
		want     string
	}{
		{"summary named after another metric", append(metrics(), data("pos.v1",
			oneofCase{"revenue_by_key", "SalesMetricByKey"}, oneofCase{"revenue_summary", "SalesMetric"})),
			"must be named sales_summary"},
		{"summary without by_key", append(metrics(), data("pos.v1",
			oneofCase{"sales_summary", "SalesMetric"})), "no sales_by_key"},
		{"by_key without summary", append(metrics(), data("pos.v1",
			oneofCase{"sales_by_key", "SalesMetricByKey"})), "no sales_summary"},
		{"a case that is neither", append(metrics(), data("pos.v1",
			oneofCase{"sales_by_key", "SalesMetricByKey"}, oneofCase{"sales_summary", "SalesMetric"},
			oneofCase{"sales_rows", "SalesMetric"})), "neither"},
		{"summary carrying a plain message", append(metrics(), message("Plain", nil, plainField("n", 1, stringType)),
			data("pos.v1", oneofCase{"plain_summary", "Plain"})), "not a metric"},
		{"by_key holding the wrong rows", append(metrics(),
			salesMetric("OtherMetric", "metrics/other"), byKey("pos.v1", "OtherMetric"),
			data("pos.v1", oneofCase{"sales_by_key", "OtherMetricByKey"}, oneofCase{"sales_summary", "SalesMetric"})),
			"map<string, SalesMetric> items"},
		{"a malformed metric", func() []*descriptorpb.DescriptorProto {
			m := salesMetric("SalesMetric", "metrics/sales")
			m.Field = append(m.Field, plainField("label", 3, stringType))
			return []*descriptorpb.DescriptorProto{m, byKey("pos.v1", "SalesMetric"), data("pos.v1",
				oneofCase{"sales_by_key", "SalesMetricByKey"}, oneofCase{"sales_summary", "SalesMetric"})}
		}(), "not a single number"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			_, err := catalogOf(t, tc.messages...)
			require.Error(t, err)
			require.Contains(t, err.Error(), tc.want)
		})
	}
}

func TestNewCatalog_RefusesAMessageWithoutOneofM(t *testing.T) {
	t.Parallel()
	_, err := catalogOf(t, message("MetricData", nil))
	require.ErrorContains(t, err, "no oneof m")
}

// The real contracts: what the app boots with.
func TestRealCatalogs(t *testing.T) {
	t.Parallel()
	require.NoError(t, ValidateDescriptors())

	sale, err := NewCatalog((&posifacev1.MetricData{}).ProtoReflect().Descriptor())
	require.NoError(t, err)
	stock, err := NewCatalog((&inventoryifacev1.MetricData{}).ProtoReflect().Descriptor())
	require.NoError(t, err)
	finance, err := NewCatalog((&financeifacev1.MetricData{}).ProtoReflect().Descriptor())
	require.NoError(t, err)

	ids := func(c *Catalog) []string {
		var out []string
		for _, m := range c.Metrics() {
			out = append(out, m.ID)
		}
		return out
	}
	require.Equal(t, []string{"metrics/sales", "metrics/sales/items", "metrics/sales/refunds"}, ids(sale))
	require.Equal(t, []string{"metrics/stock/ready"}, ids(stock))
	require.Equal(t, []string{"metrics/finance/accounts"}, ids(finance))
	_ = protoregistry.GlobalFiles
}

func TestSetSummaryAndSetByKey_FillTheirCase(t *testing.T) {
	t.Parallel()
	c := MustCatalog((&posifacev1.MetricData{}).ProtoReflect().Descriptor())
	items, err := c.ByID("metrics/sales/items")
	require.NoError(t, err)

	headline := &posifacev1.MetricData{}
	items.SetSummary(headline.ProtoReflect(), &posifacev1.SalesItemsMetric{ItemRevenue: 900})
	require.Equal(t, int64(900), headline.GetSalesItemsSummary().GetItemRevenue())

	rows := &posifacev1.MetricData{}
	items.SetByKey(rows.ProtoReflect(), []string{"p1", "p2"}, map[string]proto.Message{
		"p1": &posifacev1.SalesItemsMetric{QtySold: 3},
		"p9": &posifacev1.SalesItemsMetric{QtySold: 9}, // not asked: left out
	})
	got := rows.GetSalesItemsByKey().GetItems()
	require.Len(t, got, 2)
	require.Equal(t, int64(3), got["p1"].GetQtySold())
	require.NotNil(t, got["p2"], "an asked key with nothing is all zero, never missing")
	require.Equal(t, int64(0), got["p2"].GetQtySold())

	require.Panics(t, func() {
		items.SetSummary((&posifacev1.MetricData{}).ProtoReflect(), &posifacev1.SalesMetric{})
	}, "a metric is served as its own message only")
}
