/**
 * Phan loai nguoi nhan tin hang loat theo muc do da dung bot (2026-12-03, chu bot: gui tin marketing cho nguoi
 * trong group chua tung dung bot - 135/615 thanh vien moi co don).
 *
 * - "no-link": chua co luot tao link THANH CONG nao (chi co luot loi, vd gui nham link Shopee Video, van tinh la chua).
 * - "link-no-order": da tao link thanh cong nhung chua co don nao.
 * - "has-order": co it nhat 1 don trong ledger, KE CA don da huy (ho da mua qua bot) va don ghi tay khong co luot
 *   tao link - nen co don la uu tien cao nhat.
 */
export type BroadcastActivity = "no-link" | "link-no-order" | "has-order";
export type BroadcastActivityFilter = BroadcastActivity | "all";

export const BROADCAST_ACTIVITY_LABELS: Record<BroadcastActivity, string> = {
  "no-link": "Chưa tạo link nào",
  "link-no-order": "Đã tạo link, chưa có đơn",
  "has-order": "Đã có đơn",
};

export const BROADCAST_ACTIVITIES: BroadcastActivity[] = ["no-link", "link-no-order", "has-order"];

export function classifyBroadcastActivity(hasLink: boolean, hasOrder: boolean): BroadcastActivity {
  if (hasOrder) return "has-order";
  return hasLink ? "link-no-order" : "no-link";
}

/** Gia tri tu query string/form (go tay duoc) -> la thi "all". */
export function parseBroadcastActivityFilter(raw: unknown): BroadcastActivityFilter {
  return typeof raw === "string" && (BROADCAST_ACTIVITIES as string[]).includes(raw)
    ? (raw as BroadcastActivity)
    : "all";
}
