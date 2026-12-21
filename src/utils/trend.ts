import {
  addDays,
  addMonths,
  addWeeks,
  endOfWeek,
  format,
  startOfDay,
  startOfMonth,
  startOfWeek,
} from "date-fns";

// 趨勢圖：把收支紀錄依日／週／月彙總成長條
export type TrendGranularity = "day" | "week" | "month";

export interface TrendBucket {
  start: Date;
  /** X 軸上的短標籤 */
  label: string;
  /** tooltip 用的完整期間 */
  fullLabel: string;
  total: number;
  /** 今天所在的那一期（尚未結束） */
  isCurrent: boolean;
}

// 一開始畫面上顯示幾根：寬螢幕／窄螢幕（手機塞 30 根長條會細到看不清楚）
export const VISIBLE_BUCKETS: Record<TrendGranularity, number> = {
  day: 30,
  week: 12,
  month: 12,
};
export const VISIBLE_BUCKETS_NARROW: Record<TrendGranularity, number> = {
  day: 14,
  week: 8,
  month: 6,
};

// 最多往回算幾根，避免很舊的資料讓「日」產生上千根長條
const MAX_BUCKETS: Record<TrendGranularity, number> = {
  day: 366,
  week: 104,
  month: 60,
};

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

export const bucketStart = (date: Date, g: TrendGranularity): Date => {
  if (g === "day") return startOfDay(date);
  if (g === "week") return startOfWeek(date, { weekStartsOn: 1 });
  return startOfMonth(date);
};

const step = (date: Date, g: TrendGranularity, n: number): Date => {
  if (g === "day") return addDays(date, n);
  if (g === "week") return addWeeks(date, n);
  return addMonths(date, n);
};

const labelFor = (start: Date, g: TrendGranularity): Pick<TrendBucket, "label" | "fullLabel"> => {
  if (g === "day") {
    return {
      // 每根都要標得下，只寫日；每月 1 號才帶月份當分界
      label: start.getDate() === 1 ? format(start, "M/d") : format(start, "d"),
      fullLabel: `${format(start, "yyyy/M/d")}（${WEEKDAYS[start.getDay()]}）`,
    };
  }
  if (g === "week") {
    const end = endOfWeek(start, { weekStartsOn: 1 });
    return {
      label: format(start, "M/d"),
      fullLabel: `${format(start, "yyyy/M/d")} – ${format(end, "M/d")}`,
    };
  }
  return {
    // 一月標上年份，跨年時才分得出來
    label: start.getMonth() === 0 ? `${start.getFullYear()}\n1月` : `${start.getMonth() + 1}月`,
    fullLabel: format(start, "yyyy年M月"),
  };
};

export function buildTrend(
  records: ReadonlyArray<{ date: Date; amount: number }>,
  g: TrendGranularity,
  today: Date = new Date(),
): TrendBucket[] {
  const last = bucketStart(today, g);

  // 從最早一筆紀錄開始，但至少要填滿一個畫面、最多 MAX_BUCKETS 根
  let earliest = last;
  for (const r of records) {
    const d = r.date instanceof Date ? r.date : new Date(r.date);
    if (!isNaN(d.getTime()) && d < earliest) earliest = d;
  }
  const minFirst = step(last, g, -(VISIBLE_BUCKETS[g] - 1));
  const maxFirst = step(last, g, -(MAX_BUCKETS[g] - 1));
  let first = bucketStart(earliest, g);
  if (first > minFirst) first = minFirst;
  if (first < maxFirst) first = maxFirst;

  const buckets: TrendBucket[] = [];
  const indexByTime = new Map<number, number>();
  for (let cur = first; cur <= last; cur = step(cur, g, 1)) {
    indexByTime.set(cur.getTime(), buckets.length);
    buckets.push({ start: cur, ...labelFor(cur, g), total: 0, isCurrent: cur.getTime() === last.getTime() });
  }

  for (const r of records) {
    const d = r.date instanceof Date ? r.date : new Date(r.date);
    if (isNaN(d.getTime())) continue;
    const i = indexByTime.get(bucketStart(d, g).getTime());
    // 超出範圍（太舊或未來日期）的紀錄不計入
    if (i !== undefined) buckets[i].total += Number(r.amount) || 0;
  }

  return buckets;
}

/**
 * 已結束各期的平均。
 * - 進行中的那一期還沒結束，納入會拉低平均
 * - 第一筆紀錄之前的空白期（為了填滿畫面補的 0）也不算
 */
export function completedAverage(buckets: TrendBucket[]): number {
  const firstWithData = buckets.findIndex((b) => b.total !== 0);
  if (firstWithData < 0) return 0;
  const done = buckets.slice(firstWithData).filter((b) => !b.isCurrent);
  if (done.length === 0) return 0;
  return done.reduce((s, b) => s + b.total, 0) / done.length;
}
