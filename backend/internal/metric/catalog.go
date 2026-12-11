package metric

import (
	"fmt"
	"slices"
	"strings"
	"unicode"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"

	metricifacev1 "github.com/justmart/backend/gen/metric_iface/v1"
)

// Metric is one metric a service serves: its message, what it declares, and the two MetricData oneof cases that carry
// it.
type Metric struct {
	ID     string
	Desc   protoreflect.MessageDescriptor
	Option *metricifacev1.MetricOption

	summary protoreflect.FieldDescriptor // `<name>_summary`: the metric message itself
	byKey   protoreflect.FieldDescriptor // `<name>_by_key`: a message holding `map<string, <Metric>> items = 1`
	items   protoreflect.FieldDescriptor // that message's `items`
}

// SupportsGroup reports whether the metric can be read with rows of group g.
func (m *Metric) SupportsGroup(g metricifacev1.GroupType) bool {
	return slices.Contains(m.Option.GetSupportedGroupBy(), g)
}

// SupportsFilter reports whether the metric can be narrowed by filter type f.
func (m *Metric) SupportsFilter(f metricifacev1.FilterType) bool {
	return slices.Contains(m.Option.GetSupportedFilters(), f)
}

// SetSummary writes v, this metric's message, into data (a MetricData) as the `<name>_summary` case.
func (m *Metric) SetSummary(data protoreflect.Message, v proto.Message) {
	m.mustBeMine(v)
	data.Set(m.summary, protoreflect.ValueOfMessage(v.ProtoReflect()))
}

// SetByKey writes the asked keys into data (a MetricData) as the `<name>_by_key` case: each key's row from rows, or an
// all-zero row when rows has none, so every asked key comes back, never missing. rows are this metric's message.
func (m *Metric) SetByKey(data protoreflect.Message, keys []string, rows map[string]proto.Message) {
	wrapper := data.NewField(m.byKey).Message()
	mp := wrapper.Mutable(m.items).Map()
	for _, key := range keys {
		v := mp.NewValue()
		if row, ok := rows[key]; ok {
			m.mustBeMine(row)
			v = protoreflect.ValueOfMessage(row.ProtoReflect())
		}
		mp.Set(protoreflect.ValueOfString(key).MapKey(), v)
	}
	data.Set(m.byKey, protoreflect.ValueOfMessage(wrapper))
}

func (m *Metric) mustBeMine(v proto.Message) {
	if got := v.ProtoReflect().Descriptor().FullName(); got != m.Desc.FullName() {
		panic(fmt.Sprintf("metric: %s is served as %s, not %s", m.ID, m.Desc.FullName(), got))
	}
}

// Catalog is the metrics one analytic service serves, read off its MetricData message.
type Catalog struct {
	metrics []*Metric
	byID    map[string]*Metric
}

// MustCatalog is NewCatalog for a package-level var: a malformed MetricData stops the process at start.
func MustCatalog(data protoreflect.MessageDescriptor) *Catalog {
	c, err := NewCatalog(data)
	if err != nil {
		panic(err)
	}
	return c
}

// NewCatalog reads a service's MetricData message. Its oneof `m` must carry each metric twice, named after the metric
// message: `SalesItemsMetric` as `sales_items_summary` (the message itself) and `sales_items_by_key` (a
// `SalesItemsMetricByKey` holding `map<string, SalesItemsMetric> items = 1`). Every metric must also pass the rules
// ValidateDescriptors applies.
func NewCatalog(data protoreflect.MessageDescriptor) (*Catalog, error) {
	oneof := data.Oneofs().ByName("m")
	if oneof == nil {
		return nil, fmt.Errorf("metric: %s has no oneof m", data.FullName())
	}
	c := &Catalog{byID: map[string]*Metric{}}
	byBase := map[string]*Metric{}
	cases := oneof.Fields()

	// Summaries first: they name the metrics.
	for i := range cases.Len() {
		f := cases.Get(i)
		name := string(f.Name())
		base, ok := strings.CutSuffix(name, "_summary")
		if !ok {
			continue
		}
		if f.Kind() != protoreflect.MessageKind {
			return nil, fmt.Errorf("metric: %s.%s is not a message", data.FullName(), name)
		}
		desc := f.Message()
		option := OptionOf(desc)
		if option == nil {
			return nil, fmt.Errorf("metric: %s.%s carries %s, which is not a metric", data.FullName(), name, desc.FullName())
		}
		if want := caseBase(desc); want != base {
			return nil, fmt.Errorf("metric: %s.%s carries %s, so it must be named %s_summary",
				data.FullName(), name, desc.Name(), want)
		}
		if err := checkMetric(desc, option); err != nil {
			return nil, err
		}
		if _, dup := c.byID[option.GetMetricId()]; dup {
			return nil, fmt.Errorf("metric: %s serves %q twice", data.FullName(), option.GetMetricId())
		}
		m := &Metric{ID: option.GetMetricId(), Desc: desc, Option: option, summary: f}
		c.metrics = append(c.metrics, m)
		c.byID[m.ID] = m
		byBase[base] = m
	}

	for i := range cases.Len() {
		f := cases.Get(i)
		name := string(f.Name())
		if strings.HasSuffix(name, "_summary") {
			continue
		}
		base, ok := strings.CutSuffix(name, "_by_key")
		if !ok {
			return nil, fmt.Errorf("metric: %s.%s is neither <metric>_summary nor <metric>_by_key", data.FullName(), name)
		}
		m := byBase[base]
		if m == nil {
			return nil, fmt.Errorf("metric: %s.%s has no %s_summary beside it", data.FullName(), name, base)
		}
		if m.byKey != nil {
			return nil, fmt.Errorf("metric: %s carries %s twice", data.FullName(), name)
		}
		items, err := itemsField(f, m.Desc)
		if err != nil {
			return nil, fmt.Errorf("metric: %s.%s: %w", data.FullName(), name, err)
		}
		m.byKey, m.items = f, items
	}

	for base, m := range byBase {
		if m.byKey == nil {
			return nil, fmt.Errorf("metric: %s has %s_summary but no %s_by_key", data.FullName(), base, base)
		}
	}
	return c, nil
}

// itemsField checks the by-key case's message: exactly `map<string, <metric>> items = 1`.
func itemsField(f protoreflect.FieldDescriptor, metric protoreflect.MessageDescriptor) (protoreflect.FieldDescriptor, error) {
	if f.Kind() != protoreflect.MessageKind {
		return nil, fmt.Errorf("not a message")
	}
	wrapper := f.Message()
	if wrapper.Fields().Len() != 1 {
		return nil, fmt.Errorf("%s must hold exactly one field, items", wrapper.FullName())
	}
	items := wrapper.Fields().ByName("items")
	if items == nil || !items.IsMap() || items.MapKey().Kind() != protoreflect.StringKind ||
		items.MapValue().Kind() != protoreflect.MessageKind || items.MapValue().Message().FullName() != metric.FullName() {
		return nil, fmt.Errorf("%s must hold map<string, %s> items", wrapper.FullName(), metric.Name())
	}
	return items, nil
}

// caseBase is the oneof name a metric message is served under: SalesItemsMetric -> sales_items.
func caseBase(desc protoreflect.MessageDescriptor) string {
	name := strings.TrimSuffix(string(desc.Name()), "Metric")
	var b strings.Builder
	for i, r := range name {
		if unicode.IsUpper(r) {
			if i > 0 {
				b.WriteByte('_')
			}
			r = unicode.ToLower(r)
		}
		b.WriteRune(r)
	}
	return b.String()
}

// Metrics lists the catalogue in MetricData oneof order.
func (c *Catalog) Metrics() []*Metric { return slices.Clone(c.metrics) }

// ByID finds a metric this service serves. An id it does not serve is the caller's mistake.
func (c *Catalog) ByID(id string) (*Metric, error) {
	m := c.byID[id]
	if m == nil {
		return nil, invalid("this service serves no metric %q", id)
	}
	return m, nil
}
