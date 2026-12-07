import { MEASURES } from "./dashboard-catalog";

const countKeys = ["count", "flagged", "missing"];
export function measureText(value, key, currency, compact = false) {
  if (value == null || !Number.isFinite(Number(value))) return "—";
  return new Intl.NumberFormat("en-US", {
    notation: compact ? "compact" : "standard",
    maximumFractionDigits: compact ? 1 : 2,
    ...(countKeys.includes(key) ? {} : { style: "currency", currency }),
  }).format(value);
}
export function calculateMeasure(a, b, op) {
  if (op === "ratio") return b ? (a / b) * 100 : null;
  if (op === "difference") return a - b;
  if (op === "sum") return a + b;
  return a;
}
export function orderedRows(rows, config) {
  const order =
    config.dimension === "aging"
      ? ["Current", "1–30 days", "31–60 days", "61–90 days", "91+ days", "Unknown due date"]
      : config.dimension === "amountBand"
        ? ["Under 100", "100–999", "1k–9,999", "10k–99,999", "100k+"]
        : null;
  if (order) return [...rows].sort((a, b) => order.indexOf(a.label) - order.indexOf(b.label));
  if (["month", "week", "day", "due"].includes(config.dimension)) return rows;
  return [...rows].sort((a, b) => Math.abs(b[config.first]) - Math.abs(a[config.first]));
}
export function accountingChartOptions(rows, c, reduced) {
  const { chart, first, second, currency } = c;
  const keys = [first, second].filter(Boolean);
  const names = rows.map((r) => r.label),
    values = rows.map((r) => Number(r[first]) || 0);
  const colors = ["#117c78", "#48688e", "#b07628", "#705fa2", "#428ca5", "#8b6658", "#54736a"];
  const compact = (v) => measureText(v, first, currency, true);
  const common = {
    color: colors,
    animation: !reduced,
    animationDuration: 260,
    aria: { enabled: true },
    textStyle: { fontFamily: "Inter, system-ui, sans-serif" },
    tooltip: { trigger: "item", renderMode: "richText", confine: true },
    legend: { bottom: 0, type: "scroll", textStyle: { color: "#42566b" } },
  };
  const categorical = {
    type: "category",
    data: names,
    axisTick: { show: false },
    axisLine: { lineStyle: { color: "#d3dce3" } },
    axisLabel: { color: "#506273", hideOverlap: true },
  };
  const numeric = {
    type: "value",
    splitLine: { lineStyle: { color: "#edf0f2" } },
    axisLabel: { formatter: compact },
  };
  const base = {
    ...common,
    grid: { left: 8, right: 18, top: 12, bottom: 36, containLabel: true },
    xAxis: categorical,
    yAxis: numeric,
  };
  const positive = rows.filter((r) => r[first] > 0).map((r) => ({ name: r.label, value: r[first] }));
  if (chart === "box")
    return {
      ...base,
      series: [
        {
          type: "boxplot",
          name: "Document face amount",
          data: rows.map((r) => ({ name: r.label, value: r.quantiles })),
        },
      ],
    };
  if (chart === "calendar") {
    const dated = rows.filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.label));
    if (!dated.length) return { ...common, title: { text: "No dated records" } };
    return {
      ...common,
      calendar: {
        top: 25,
        bottom: 28,
        left: 35,
        right: 10,
        range: [dated[0].label, dated.at(-1).label],
        cellSize: ["auto", 15],
        yearLabel: { show: false },
        splitLine: { show: false },
      },
      visualMap: {
        show: false,
        min: 0,
        max: Math.max(1, ...values),
        inRange: { color: ["#e8f2ef", "#04796b"] },
      },
      series: [
        {
          type: "heatmap",
          coordinateSystem: "calendar",
          data: dated.map((r) => ({ name: r.label, value: [r.label, r[first]] })),
        },
      ],
    };
  }
  if (chart === "control") {
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const sd =
      values.length > 1
        ? Math.sqrt(values.reduce((n, v) => n + (v - mean) ** 2, 0) / (values.length - 1))
        : 0;
    return {
      ...base,
      series: [
        {
          type: "line",
          name: MEASURES[first],
          data: values,
          markLine: {
            silent: true,
            symbol: "none",
            label: { position: "insideEndTop", formatter: "{b}" },
            data: [
              { name: "Mean", yAxis: mean },
              ...(values.length > 1
                ? [
                    { name: "+3 SD", yAxis: mean + 3 * sd },
                    { name: "−3 SD", yAxis: mean - 3 * sd },
                  ]
                : []),
            ],
          },
        },
      ],
    };
  }
  if (chart === "multiples")
    return {
      ...common,
      grid: keys.map((k, i) => ({
        top: (i * 85) / keys.length + 4 + "%",
        height: 60 / keys.length + "%",
        left: 64,
        right: 12,
      })),
      xAxis: keys.map((k, i) => ({
        ...categorical,
        gridIndex: i,
        axisLabel: { show: i === keys.length - 1 },
      })),
      yAxis: keys.map((k, i) => ({
        ...numeric,
        gridIndex: i,
        axisLabel: { formatter: (v) => measureText(v, k, currency, true) },
      })),
      series: keys.map((k, i) => ({
        name: MEASURES[k],
        type: "line",
        xAxisIndex: i,
        yAxisIndex: i,
        data: rows.map((r) => r[k]),
      })),
    };
  if (chart === "network")
    return {
      ...common,
      series: [
        {
          type: "graph",
          layout: "circular",
          roam: true,
          label: { show: true },
          edgeSymbol: ["none", "arrow"],
          data: [
            { id: "measure", name: MEASURES[first], symbolSize: 30 },
            ...rows.map((r, i) => ({
              id: String(i),
              name: r.label,
              value: r[first],
              symbolSize: 12 + 18 * Math.sqrt(Math.abs(r[first]) / Math.max(1, ...values.map(Math.abs))),
            })),
          ],
          links: rows.map((r, i) => ({ source: "measure", target: String(i) })),
        },
      ],
    };
  if (chart === "schedule")
    return {
      ...base,
      series: [
        {
          type: "scatter",
          name: MEASURES[first],
          data: rows.map((r) => ({ name: r.label, value: r[first] })),
        },
      ],
    };
  if (["donut", "treemap", "sunburst"].includes(chart)) {
    const type = chart === "donut" ? "pie" : chart;
    return {
      ...common,
      legend: chart === "donut" ? common.legend : undefined,
      series: [
        {
          type,
          data: positive,
          radius: chart === "donut" ? ["44%", "68%"] : undefined,
          center: ["50%", "44%"],
          roam: false,
          nodeClick: false,
          breadcrumb: { show: false },
          label: { show: true, formatter: "{b}", overflow: "truncate", width: 100 },
          itemStyle: { borderColor: "#fff", borderWidth: 2 },
        },
      ],
    };
  }
  if (chart === "sankey") {
    const total = MEASURES[first];
    return {
      ...common,
      series: [
        {
          type: "sankey",
          data: [{ name: total }, ...positive.map((p) => ({ name: "· " + p.name }))],
          links: positive.map((p) => ({ source: total, target: "· " + p.name, value: p.value })),
          lineStyle: { color: "gradient" },
          left: "5%",
          right: "38%",
        },
      ],
    };
  }
  if (chart === "scatter" || chart === "bubble")
    return {
      ...base,
      xAxis: { ...numeric, name: MEASURES[first], nameLocation: "middle", nameGap: 25 },
      yAxis: {
        ...numeric,
        axisLabel: { formatter: (v) => measureText(v, second || "count", currency, true) },
      },
      series: [
        {
          name: MEASURES[second || "count"],
          type: "scatter",
          data: rows.map((r) => ({ name: r.label, value: [r[first], r[second || "count"], r.count] })),
          symbolSize: (v) => (chart === "bubble" ? Math.min(48, 8 + Math.sqrt(v[2])) : 10),
        },
      ],
    };
  if (chart === "heatmap")
    return {
      ...base,
      yAxis: { ...categorical, data: keys.map((k) => MEASURES[k]) },
      visualMap: {
        show: false,
        min: 0,
        max: Math.max(1, ...rows.flatMap((r) => keys.map((k) => r[k]))),
        inRange: { color: ["#e6f2ee", "#00756e"] },
      },
      series: [
        {
          type: "heatmap",
          data: rows.flatMap((r, i) => keys.map((k, j) => ({ name: r.label, value: [i, j, r[k]] }))),
        },
      ],
    };
  if (chart === "gauge" || chart === "bullet") {
    const actual = values.reduce((a, b) => a + b, 0),
      target = c.target;
    if (chart === "gauge")
      return {
        ...common,
        series: [
          {
            type: "gauge",
            min: 0,
            max: target,
            progress: { show: true },
            axisLabel: { formatter: compact },
            detail: { formatter: compact, fontSize: 20 },
            data: [{ value: actual }],
          },
        ],
      };
    return {
      ...base,
      xAxis: numeric,
      yAxis: { ...categorical, data: [MEASURES[first]] },
      series: [
        {
          type: "bar",
          data: [actual],
          barWidth: 20,
          markLine: { symbol: "none", data: [{ xAxis: target, name: "Target" }] },
        },
      ],
    };
  }
  if (chart === "waterfall" || chart === "variance") {
    let cumulative = 0;
    const offsets = [],
      gains = [],
      losses = [];
    for (const row of rows) {
      const delta =
        chart === "variance"
          ? row[first] - cumulative
          : calculateMeasure(row[first], row[second] || 0, c.operation) || 0;
      const next = cumulative + delta,
        low = Math.min(next, cumulative),
        high = Math.max(next, cumulative);
      offsets.push([low, high]);
      gains.push(delta >= 0);
      losses.push(delta);
      cumulative = next;
    }
    return {
      ...base,
      legend: { show: false },
      series: [
        {
          type: "custom",
          data: offsets.map(([lo, hi], i) => ({ name: names[i], value: [i, lo, hi, losses[i]] })),
          encode: { x: 0, y: [1, 2], tooltip: 3 },
          renderItem: (params, api) => {
            const x = api.value(0),
              p = api.coord([x, api.value(1)]),
              q = api.coord([x, api.value(2)]),
              width = Math.max(1, api.size([1, 0])[0] * 0.65);
            return {
              type: "rect",
              shape: { x: p[0] - width / 2, y: q[1], width, height: Math.max(1, p[1] - q[1]) },
              style: { fill: gains[x] ? colors[0] : colors[1] },
            };
          },
        },
      ],
    };
  }
  if (chart === "pareto") {
    const sorted = [...positive].sort((a, b) => b.value - a.value),
      total = sorted.reduce((a, r) => a + r.value, 0);
    let cumulative = 0;
    return {
      ...base,
      xAxis: { ...categorical, data: sorted.map((p) => p.name) },
      yAxis: [numeric, { type: "value", max: 100, axisLabel: { formatter: "{value}%" } }],
      series: [
        { type: "bar", name: MEASURES[first], data: sorted },
        {
          type: "line",
          name: "Cumulative share",
          yAxisIndex: 1,
          data: sorted.map((p) => Math.round(((cumulative += p.value) / total) * 1000) / 10),
        },
      ],
    };
  }
  const horizontal = ["bars", "diverging"].includes(chart);
  const lines = ["area", "line", "step", "spark"].includes(chart);
  const percent = chart === "percent";
  const mixed = keys.length > 1 && countKeys.includes(first) !== countKeys.includes(second);
  const series = keys.map((k, index) => ({
    type: lines ? "line" : "bar",
    name: MEASURES[k],
    showSymbol: false,
    barMaxWidth: 55,
    yAxisIndex: !horizontal && mixed ? index : 0,
    xAxisIndex: horizontal && mixed ? index : 0,
    step: chart === "step" ? "end" : undefined,
    areaStyle: chart === "area" ? { opacity: 0.16 } : undefined,
    stack: !mixed && ["stack", "percent"].includes(chart) ? "total" : undefined,
    data: rows.map((row) => ({
      name: row.label,
      value: percent
        ? keys.reduce((n, key) => n + Math.abs(row[key]), 0)
          ? (row[k] / keys.reduce((n, key) => n + Math.abs(row[key]), 0)) * 100
          : 0
        : row[k],
      itemStyle: chart === "diverging" ? { color: row[k] < 0 ? "#b84849" : colors[0] } : undefined,
    })),
  }));
  const axis = percent ? { ...numeric, axisLabel: { formatter: "{value}%" } } : numeric;
  const scales = mixed
    ? [axis, { ...numeric, axisLabel: { formatter: (v) => measureText(v, second, currency, true) } }]
    : axis;
  return {
    ...base,
    xAxis: horizontal ? scales : categorical,
    yAxis: horizontal ? categorical : scales,
    ...(chart === "spark"
      ? { xAxis: { ...categorical, show: false }, yAxis: { ...axis, show: false }, legend: { show: false } }
      : {}),
    series,
  };
}
