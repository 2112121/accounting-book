import React, { useEffect, useMemo, useRef, useState } from "react";
import * as echarts from "../echarts";
import {
  buildTrend,
  completedAverage,
  VISIBLE_BUCKETS,
  VISIBLE_BUCKETS_NARROW,
  type TrendGranularity,
} from "../utils/trend";

// 卡片寬度小於這個值就改用較少根長條
const NARROW_WIDTH = 560;

// 收支趨勢長條圖：日／週／月 × 支出／收入，可左右拖曳看更早的資料。
// 分類組成交給圓餅圖、預算交給預算進度條、明細交給明細列表，這裡只看「時間上的變化」。

type Mode = "expense" | "income";
type TrendRecord = { date: Date; amount: number };

interface TrendChartProps {
  expenses: ReadonlyArray<TrendRecord>;
  incomes: ReadonlyArray<TrendRecord>;
  onAdd: (mode: Mode) => void;
}

const GRANULARITIES: ReadonlyArray<{ key: TrendGranularity; label: string }> = [
  { key: "day", label: "日" },
  { key: "week", label: "週" },
  { key: "month", label: "月" },
];

const PREV_LABEL: Record<TrendGranularity, string> = {
  day: "較前一天",
  week: "較前一週",
  month: "較上個月",
};

const THEME: Record<Mode, { toggle: string; bar: [string, string]; label: string }> = {
  expense: { toggle: "#E07A8D", bar: ["#B8E3C9", "#D4F0DF"], label: "支出" },
  income: { toggle: "#4EA8DE", bar: ["#4EA8DE", "#8CC8EC"], label: "收入" },
};

const money = (n: number) => `NT$ ${Math.round(n).toLocaleString("zh-TW")}`;
const axisMoney = (n: number) =>
  n >= 10000 ? `${Number((n / 10000).toFixed(1))}萬` : `${n}`;

// 手機上拖曳不攔截預設行為，否則手指放在圖上就沒辦法上下捲動頁面
const isCoarsePointer = () =>
  typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches;

const TrendChart: React.FC<TrendChartProps> = ({ expenses, incomes, onAdd }) => {
  const [mode, setMode] = useState<Mode>("expense");
  const [granularity, setGranularity] = useState<TrendGranularity>("day");
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const [narrow, setNarrow] = useState(
    () => typeof window !== "undefined" && window.innerWidth < NARROW_WIDTH,
  );

  const records = mode === "expense" ? expenses : incomes;
  const buckets = useMemo(() => buildTrend(records, granularity), [records, granularity]);
  const average = useMemo(() => completedAverage(buckets), [buckets]);
  const visible = (narrow ? VISIBLE_BUCKETS_NARROW : VISIBLE_BUCKETS)[granularity];
  const canScrollBack = buckets.length > visible;
  const isEmpty = records.length === 0;

  // 圖表實例只建一次，之後只換 option
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const chart = echarts.init(el);
    chartRef.current = chart;
    const observer = new ResizeObserver(() => {
      chart.resize();
      setNarrow(el.clientWidth < NARROW_WIDTH);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const theme = THEME[mode];
    const total = buckets.length;
    const coarse = isCoarsePointer();

    chart.setOption(
      {
        animationDuration: 500,
        grid: { left: 8, right: 12, top: 28, bottom: 8, containLabel: true },
        tooltip: {
          trigger: "axis",
          axisPointer: { type: "shadow", shadowStyle: { color: "rgba(0,0,0,0.04)" } },
          confine: true,
          formatter: (params: Array<{ dataIndex: number }>) => {
            const i = params[0]?.dataIndex ?? 0;
            const b = buckets[i];
            if (!b) return "";
            const inProgress = b.isCurrent && granularity !== "day" ? "（進行中）" : "";
            let html = `${b.fullLabel}${inProgress}<br/><b>${theme.label} ${money(b.total)}</b>`;
            const prev = buckets[i - 1];
            if (prev && prev.total > 0) {
              const pct = ((b.total - prev.total) / prev.total) * 100;
              if (Math.abs(pct) >= 0.5) {
                const up = pct > 0;
                // 支出變多是壞事、收入變多是好事
                const good = mode === "expense" ? !up : up;
                const color = good ? "#6BBFA0" : "#E07A8D";
                html += `<br/><span style="color:${color}">${PREV_LABEL[granularity]} ${up ? "▲" : "▼"} ${Math.abs(Math.round(pct))}%</span>`;
              }
            }
            return html;
          },
        },
        xAxis: {
          type: "category",
          data: buckets.map((b) => b.label),
          axisTick: { show: false },
          axisLine: { lineStyle: { color: "#E5E1EA" } },
          // 顯示根數已依寬度調整過，每根都標，不讓 ECharts 自己跳著標
          axisLabel: { color: "#8E8894", fontSize: 11, interval: 0, hideOverlap: true },
        },
        yAxis: {
          type: "value",
          splitNumber: 4,
          axisLabel: { color: "#A79FB0", fontSize: 11, formatter: axisMoney },
          splitLine: { lineStyle: { color: "#F1EEF4" } },
        },
        dataZoom: [
          {
            type: "inside",
            xAxisIndex: 0,
            startValue: Math.max(0, total - visible),
            endValue: total - 1,
            zoomLock: true,
            zoomOnMouseWheel: false,
            moveOnMouseWheel: false,
            moveOnMouseMove: true,
            preventDefaultMouseMove: !coarse,
          },
        ],
        series: [
          {
            name: theme.label,
            type: "bar",
            barMaxWidth: 22,
            barCategoryGap: "40%",
            itemStyle: {
              borderRadius: [4, 4, 0, 0],
              color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                { offset: 0, color: theme.bar[0] },
                { offset: 1, color: theme.bar[1] },
              ]),
            },
            // 進行中的週／月還沒結束，淡一點以免被誤讀成「這期花很少」
            data: buckets.map((b) =>
              b.isCurrent && granularity !== "day"
                ? { value: b.total, itemStyle: { opacity: 0.5 } }
                : b.total,
            ),
            markLine:
              average > 0
                ? {
                    silent: true,
                    symbol: "none",
                    lineStyle: { type: "dashed", color: "#B9B1C2", width: 1 },
                    label: {
                      position: "insideEndTop",
                      color: "#8E8894",
                      fontSize: 11,
                      formatter: `平均 ${money(average)}`,
                    },
                    data: [{ yAxis: average }],
                  }
                : undefined,
          },
        ],
      },
      { notMerge: true },
    );
  }, [buckets, average, mode, granularity, visible]);

  return (
    <div className="bg-white bg-opacity-95 backdrop-blur-sm rounded-xl shadow-md border-l-4 border-elora-mint p-5 mb-6 hover:shadow-lg transition-all duration-300">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-lg font-bold text-[#6BBFA0]">收支趨勢</h2>
        <div style={{ position: "relative", display: "inline-flex", background: THEME[mode].toggle, borderRadius: "999px", padding: "3px", transition: "background 0.3s ease" }}>
          <div style={{ position: "absolute", top: "3px", bottom: "3px", left: "3px", width: "calc(50% - 3px)", borderRadius: "999px", background: "white", boxShadow: "0 1px 4px rgba(0,0,0,0.12)", transform: mode === "income" ? "translateX(100%)" : "translateX(0)", transition: "transform 0.3s cubic-bezier(0.4,0,0.2,1)" }} />
          {(["expense", "income"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              style={{ position: "relative", zIndex: 1, width: "44px", padding: "5px 0", background: "none", border: "none", outline: "none", boxShadow: "none", cursor: "pointer", fontSize: "12px", fontWeight: 600, color: mode === m ? THEME[m].toggle : "rgba(255,255,255,0.9)", transition: "color 0.3s ease" }}
            >
              {THEME[m].label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-center justify-between mb-1">
        <div style={{ display: "inline-flex", background: "#F4F1F6", borderRadius: "999px", padding: "3px", gap: "2px" }}>
          {GRANULARITIES.map(({ key, label }) => {
            const active = granularity === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setGranularity(key)}
                style={{ padding: "4px 14px", borderRadius: "999px", border: "none", outline: "none", cursor: "pointer", background: active ? "#fff" : "transparent", color: active ? "#6BBFA0" : "#8E8894", fontSize: "12px", fontWeight: active ? 700 : 500, boxShadow: active ? "0 1px 3px rgba(0,0,0,0.10)" : "none", transition: "background 0.2s ease, color 0.2s ease, box-shadow 0.2s ease" }}
              >
                {label}
              </button>
            );
          })}
        </div>
        {canScrollBack && !isEmpty && (
          <span className="text-xs text-gray-400">
            <i className="fas fa-arrows-alt-h mr-1"></i>拖曳看更早
          </span>
        )}
      </div>

      <div className="relative" style={{ height: "280px" }}>
        <div ref={containerRef} style={{ height: "100%", width: "100%" }} />
        {isEmpty && (
          <div className="absolute inset-0 bg-white text-center text-gray-500 flex flex-col items-center justify-center">
            <i className="fas fa-chart-bar text-3xl mb-2 text-elora-mint opacity-40"></i>
            <p className="mb-3">{mode === "expense" ? "沒有任何消費明細" : "沒有任何收入明細"}</p>
            <button
              className="px-4 py-2 text-white rounded-lg text-sm shadow-sm hover:shadow-md transition-all duration-300 ripple-effect floating"
              style={{ background: THEME[mode].toggle }}
              onClick={() => onAdd(mode)}
            >
              <i className="fas fa-plus-circle mr-2"></i>
              {mode === "expense" ? "新增消費明細" : "新增收入明細"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export default TrendChart;
