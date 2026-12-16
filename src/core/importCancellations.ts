/**
 * Phan loai don bi huy trong 1 lan import/dong bo theo TRANG THAI TRUOC KHI HUY (2026-12-16, chu bot).
 * Dung chung cho import bao cao Shopee va dong bo TikTok - ca hai deu di qua applyOrderStatusToLedger.
 *
 * Chi DOC outcome, KHONG quyet dinh tien: luat huy (thu hoi / tu huy yeu cau rut / ghi no) van nam o
 * orderStatusApply.ts. Module nay chi tra loi "don nay truoc khi huy dang o dau" de trang ket qua va
 * tin bao admin noi dung.
 *
 * "Dang cho rut" PHAI chup truoc vong ghi (listEntriesInRequestedWithdrawals): don dau tien cua 1 yeu
 * cau rut bi huy se huy ca yeu cau va xoa withdrawal_id cua MOI don trong do, nen don thu hai cua cung
 * yeu cau - doc sau - trong nhu don Kha dung binh thuong.
 */
import type { LedgerStore } from "./ledgerStore.js";
import type { MerchantId } from "./merchants.js";
import type { OrderStatusOutcome } from "./orderStatusApply.js";
import { formatVnd } from "./money.js";
import type { Platform } from "./types.js";

export interface CancelledOrderOfUser {
  orderId: string;
  platform: Platform;
  userId: string;
  /** Ten hien thi (user_profiles) luc import - null khi bot chua tung thay ten. */
  displayName: string | null;
  amount: number;
}

export interface ImportCancellations {
  /** "Cho xac nhan" -> huy. */
  fromPending: string[];
  /** "Kha dung" (chua nam trong yeu cau rut nao) -> huy: thu hoi tron, khong no. */
  fromAvailable: string[];
  /**
   * "Dang cho rut" -> huy: yeu cau rut bi TU DONG huy, don bi thu hoi tron. amount = phan user cua DON
   * (khong phai so cua yeu cau rut). Admin phai kiem: da chuyen khoan tay ma chua bam "Da tra" chua.
   */
  fromWithdrawalPending: Array<CancelledOrderOfUser & { withdrawalId: string }>;
  /** "Da rut" -> huy: tien da ra khoi tay, vua ghi no hoan tra = amount. */
  fromPaid: CancelledOrderOfUser[];
}

export function emptyImportCancellations(): ImportCancellations {
  return { fromPending: [], fromAvailable: [], fromWithdrawalPending: [], fromPaid: [] };
}

export interface ImportCancellationTracker {
  /** Goi 1 lan cho MOI don, voi mang outcome applyOrderStatusToLedger tra ve. */
  observe(merchant: MerchantId, orderId: string, outcomes: OrderStatusOutcome[]): void;
  readonly summary: ImportCancellations;
}

const snapshotKey = (merchant: MerchantId, orderId: string): string => `${merchant}\u0000${orderId}`;

/** Goi TRUOC vong ghi don - xem doc comment dau file. */
export function createImportCancellationTracker(ledgerStore: LedgerStore): ImportCancellationTracker {
  const inRequestedWithdrawal = new Map(
    ledgerStore.listEntriesInRequestedWithdrawals().map((e) => [snapshotKey(e.merchant, e.orderId), e] as const)
  );
  const summary = emptyImportCancellations();
  const nameOf = (platform: Platform, userId: string): string | null =>
    ledgerStore.getDisplayName(platform, userId)?.trim() || null;
  return {
    summary,
    observe(merchant, orderId, outcomes) {
      for (const o of outcomes) {
        if (o.kind === "debt-created") {
          summary.fromPaid.push({
            orderId: o.orderId,
            platform: o.platform,
            userId: o.userId,
            displayName: nameOf(o.platform, o.userId),
            amount: o.amount,
          });
        } else if (o.kind === "reversed") {
          if (o.from === "pending") {
            summary.fromPending.push(orderId);
            continue;
          }
          const snap = inRequestedWithdrawal.get(snapshotKey(merchant, orderId));
          if (snap) {
            summary.fromWithdrawalPending.push({
              orderId,
              platform: snap.platform,
              userId: snap.userId,
              displayName: nameOf(snap.platform, snap.userId),
              amount: snap.userShareAmount,
              withdrawalId: snap.withdrawalId,
            });
          } else {
            summary.fromAvailable.push(orderId);
          }
        }
      }
    },
  };
}

/**
 * Tin Zalo bao CHU BOT (2026-12-16, chu bot chon): chi khi co don "Dang cho rut -> huy" hoac
 * "Da rut -> huy" - hai loai tien da / sap roi khoi tay. Tra null khi khong co gi (khong gui).
 * Nhan nguoi dung giong tin "Yeu cau rut tien moi": "<Ten> (platform/uid)", chua co ten thi chi uid.
 * Viet trong code (khong phai template /admin/settings) giong moi tin bao admin khac.
 */
export function formatImportCancellationsAdminNotice(summary: ImportCancellations, sourceLabel: string): string | null {
  const { fromWithdrawalPending, fromPaid } = summary;
  if (fromWithdrawalPending.length === 0 && fromPaid.length === 0) return null;

  const lines: string[] = [`⚠️ [${sourceLabel}] Có đơn bị huỷ SAU khi tiền đã vào ví user:`];
  if (fromWithdrawalPending.length > 0) {
    lines.push(
      "",
      `🟡 Đang chờ rút → huỷ (${fromWithdrawalPending.length} đơn): yêu cầu rút đã TỰ HUỶ, tiền đơn bị thu hồi, các đơn khác về lại Khả dụng.`,
      ...fromWithdrawalPending.map((c) => `• ${c.orderId} - ${cancelledUserLabel(c)} - ${formatVnd(c.amount)}`),
      `→ Nếu đã chuyển khoản cho yêu cầu này mà chưa bấm "Đánh dấu đã trả" thì kiểm tra lại ngay.`
    );
  }
  if (fromPaid.length > 0) {
    lines.push(
      "",
      `🔴 Đã rút → huỷ (${fromPaid.length} đơn): đã ghi nợ hoàn trả, tự trừ vào lần rút sau.`,
      ...fromPaid.map((c) => `• ${c.orderId} - ${cancelledUserLabel(c)} - ${formatVnd(c.amount)}`)
    );
  }
  return lines.join("\n");
}

/** "<Ten> (platform/uid)" - giu uid vi 2 user co the trung ten; chua co ten thi chi uid. Dung chung web + tin admin. */
export function cancelledUserLabel(c: CancelledOrderOfUser): string {
  const key = `${c.platform}/${c.userId}`;
  return c.displayName ? `${c.displayName} (${key})` : key;
}
