import { resolveDashboardRange, vnDateKey } from "./dashboardStats.js";

/**
 * Bo loc khoang ngay cua tab "Don cua user" o /admin/orders (2026-11-10, yeu cau chu bot). Mac dinh
 * "Tat ca thoi gian" (chu bot doi cung ngay, ban dau la "Thang nay"). Khac ky xem cua /admin/dashboard:
 * co them "Hom qua" va "Tat ca thoi gian".
 */
export type OrdersDateRange = "today" | "yesterday" | "7d" | "month" | "lastMonth" | "all";

export const DEFAULT_ORDERS_DATE_RANGE: OrdersDateRange = "all";

const LABELS: Record<OrdersDateRange, string> = {
  today: "Hôm nay",
  yesterday: "Hôm qua",
  "7d": "7 ngày trước",
  month: "Tháng này",
  lastMonth: "Tháng trước",
  all: "Tất cả thời gian",
};

export const ORDERS_DATE_RANGES: Array<{ value: OrdersDateRange; label: string }> = (
  ["today", "yesterday", "7d", "month", "lastMonth", "all"] as const
).map((value) => ({ value, label: LABELS[value] }));

export function ordersDateRangeLabel(range: OrdersDateRange): string {
  return LABELS[range];
}

/** Query string admin go tay duoc - gia tri la/thieu ve mac dinh "Tat ca thoi gian". */
export function parseOrdersDateRange(raw: unknown): OrdersDateRange {
  return typeof raw === "string" && raw in LABELS ? (raw as OrdersDateRange) : DEFAULT_ORDERS_DATE_RANGE;
}

/**
 * Khoang ngay "YYYY-MM-DD" theo GIO VN, CA HAI dau tinh vao. `null` = khong loc ngay ("Tat ca").
 * Dung lai resolveDashboardRange() cho 4 ky trung voi /admin/dashboard - 2 trang phai cat ngay y het nhau.
 */
export function resolveOrdersDateRange(
  range: OrdersDateRange,
  now: Date = new Date()
): { fromDate: string; toDate: string } | null {
  if (range === "all") return null;
  if (range === "yesterday") {
    const day = vnDateKey(new Date(now.getTime() - 24 * 60 * 60 * 1000));
    return { fromDate: day, toDate: day };
  }
  const { fromKey, toKey } = resolveDashboardRange(range, now);
  return { fromDate: fromKey, toDate: toKey };
}
