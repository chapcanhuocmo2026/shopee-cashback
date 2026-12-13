import type { CommissionStatus } from "./types.js";
import { formatVnDateIso } from "./vietnamDate.js";

/**
 * Trang thai PHAN DOI TAC cua 1 don (2026-11-17, spec doi-tac 7.3). KHAC trang thai cua user: doi tac khong
 * rut tien, chu bot tu chuyen cuoi thang theo "thang Kha dung" - nen chi can 3 nhom.
 *
 * Ban SQL o duoi PHAI cung quy tac voi ham thuan - co test doi chieu (partnerStatsQueries.test.ts). Sua mot
 * ben thi sua ca hai.
 */
export type PartnerShareStatus = "pending" | "available" | "cancelled";

type StatusInput = {
  status: CommissionStatus;
  partnerCancelledAt?: string | null;
  confirmedOn?: string | null;
  availableFrom: string | null;
  createdAt: string;
};

/**
 * Ngay phan doi tac vao Kha dung = max(ngay don thanh confirmed, ngay mo khoa). Don to bi giu tinh vao thang
 * MO KHOA (chu bot chot: thang Kha dung, khong phai thang dat). Thieu confirmed_on (khong xay ra voi don co doi
 * tac vi cot sinh cung luc) thi lui ve ngay tao gio VN.
 */
export function partnerAvailableDay(e: Pick<StatusInput, "confirmedOn" | "availableFrom" | "createdAt">): string {
  const confirmed = e.confirmedOn ?? formatVnDateIso(new Date(e.createdAt));
  return e.availableFrom !== null && e.availableFrom > confirmed ? e.availableFrom : confirmed;
}

export function partnerStatus(e: StatusInput, todayVn: string): PartnerShareStatus {
  if ((e.partnerCancelledAt ?? null) !== null || e.status === "reversed") return "cancelled";
  if ((e.status === "confirmed" || e.status === "paid") && partnerAvailableDay(e) <= todayVn) return "available";
  return "pending";
}

/** Phan doi tac con hieu luc - dung de tru vao loi nhuan chu bot. */
export function livePartnerShare(e: { partnerShareAmount?: number | null; partnerCancelledAt?: string | null }): number {
  return (e.partnerCancelledAt ?? null) !== null ? 0 : (e.partnerShareAmount ?? 0);
}

/**
 * Slot {{hanSuDung}} (tin dang ky ma) + dong 🎁 dashboard. endDate "YYYY-MM-DD".
 *
 * KHONG hua "khong gioi han thoi gian" / "den het ngay X" chac chan (2026-11-17, chu bot chot): admin ngung hop tac
 * hoac rut ngan ngay ket thuc thi user mat thuong tu hom sau ma bot khong bao - loi hua cung se thanh noi sai.
 * Ngay ket thuc chi la "du kien".
 */
export function formatPartnerValidity(endDate: string | null): string {
  if (endDate === null) return "trong thời gian chương trình còn hiệu lực";
  const [y, m, d] = endDate.split("-");
  return `trong thời gian chương trình còn hiệu lực (dự kiến đến hết ngày ${d}/${m}/${y})`;
}

// --- Ban SQL. `alias` vd "ce." khi query co JOIN. ---

export function partnerAvailableDaySql(alias = ""): string {
  return `MAX(COALESCE(${alias}confirmed_on, date(${alias}created_at, '+7 hours')), COALESCE(${alias}available_from, ''))`;
}

/** `todayParam` la ten tham so named, vd "$today". */
export function partnerStatusSql(todayParam: string, alias = ""): string {
  return `CASE WHEN ${alias}partner_cancelled_at IS NOT NULL OR ${alias}status = 'reversed' THEN 'cancelled'
    WHEN ${alias}status IN ('confirmed', 'paid') AND ${partnerAvailableDaySql(alias)} <= ${todayParam} THEN 'available'
    ELSE 'pending' END`;
}

export function livePartnerShareSql(alias = ""): string {
  return `CASE WHEN ${alias}partner_cancelled_at IS NULL THEN COALESCE(${alias}partner_share_amount, 0) ELSE 0 END`;
}
