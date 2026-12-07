"use client";
import { useEffect, useRef } from "react";
import { init, use as registerCharts } from "echarts/core";
import {
  BarChart,
  BoxplotChart,
  GraphChart,
  CustomChart,
  GaugeChart,
  HeatmapChart,
  LineChart,
  PieChart,
  SankeyChart,
  ScatterChart,
  SunburstChart,
  TreemapChart,
} from "echarts/charts";
import {
  AriaComponent,
  CalendarComponent,
  GridComponent,
  LegendComponent,
  MarkLineComponent,
  TooltipComponent,
  VisualMapComponent,
} from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import { useReducedMotion } from "framer-motion";
import { accountingChartOptions } from "@/lib/qbo/chart-options";

registerCharts([
  CanvasRenderer,
  CalendarComponent,
  BoxplotChart,
  GraphChart,
  BarChart,
  CustomChart,
  GaugeChart,
  HeatmapChart,
  LineChart,
  PieChart,
  SankeyChart,
  ScatterChart,
  SunburstChart,
  TreemapChart,
  GridComponent,
  LegendComponent,
  MarkLineComponent,
  TooltipComponent,
  VisualMapComponent,
  AriaComponent,
]);
export default function AccountingPlot({ rows, config, onSelect }) {
  const host = useRef(null),
    chart = useRef(null);
  const reduced = useReducedMotion();
  useEffect(() => {
    const instance = init(host.current);
    chart.current = instance;
    const observer = new ResizeObserver(() => instance.resize());
    observer.observe(host.current);
    return () => {
      observer.disconnect();
      instance.dispose();
      chart.current = null;
    };
  }, []);
  useEffect(() => {
    const instance = chart.current;
    instance.setOption(accountingChartOptions(rows, config, reduced), { notMerge: true });
    function select(event) {
      const label = event.name?.replace(/^· /, "");
      if (rows.some((r) => r.label === label)) onSelect(label);
    }
    instance.on("click", select);
    return () => instance.off("click", select);
  }, [rows, config, reduced, onSelect]);
  return <div ref={host} role="img" aria-label={config.title} style={{ height: "100%", minHeight: 150 }} />;
}
