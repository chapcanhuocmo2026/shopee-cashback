import type { LedgerStore } from "./ledgerStore.js";
import type { LogStore } from "./logStore.js";
import { isPartnerWindowOpen, normalizePartnerCode } from "./partnerStore.js";
import type { Platform } from "./types.js";
import { formatVnDateIso, todayVnIso, vnDayStartUtcIso } from "./vietnamDate.js";

/**
 * Lenh "ref <ma>" trong Zalo DM (2026-11-17, spec doi-tac muc 5). Core chi tra KET QUA; adapter chon cau tra loi
 * (template admin sua duoc) - giong cach faqService tra du lieu con adapter gui tin.
 *
 * Thu tu kiem tra la MOT PHAN cua luat (dung o nhanh khop dau tien). "User moi" xet TRUOC start_date cua doi tac
 * chu khong phai "chua tung": user moi co the gui vai link roi moi nhap ma.
 */
export type RefCommandResult =
  | { kind: "invalid-code"; code: string }
  | { kind: "already-registered"; code: string }
  | { kind: "no-join-record" }
  | { kind: "not-new-user" }
  | { kind: "success"; code: string; bonusPercent: number; userSharePercent: number; endDate: string | null };

const REF_RE = /^ref\s+(\S+)$/i;

/** Tra ma da chuan hoa (chu thuong), null neu tin nhan khong phai lenh ref. */
export function parseRefCommand(text: string): string | null {
  const m = REF_RE.exec(text.trim());
  return m ? normalizePartnerCode(m[1]) : null;
}

export function registerReferralByCode(
  deps: { ledgerStore: LedgerStore; logStore: LogStore; defaultUserSharePercent: number; todayVn?: string },
  platform: Platform,
  userId: string,
  rawCode: string
): RefCommandResult {
  const today = deps.todayVn ?? todayVnIso();
  const partners = deps.ledgerStore.partners;
  const code = normalizePartnerCode(rawCode);
  const partner = partners.getPartnerByCode(code);

  // 1. Ma khong dung / da ngung / het han
  if (!partner || partner.stoppedAt !== null || !isPartnerWindowOpen(partner, today)) {
    return { kind: "invalid-code", code };
  }
  // 2. Da dang ky (bat ky doi tac nao) - tra ma DA dang ky, khong phai ma vua go
  const existing = partners.getReferral(platform, userId);
  if (existing) {
    const registered = partners.getPartner(existing.partnerId);
    return { kind: "already-registered", code: registered?.code ?? code };
  }
  // 3. Khong co moc vao group (bot tat luc user join) -> admin gan tay
  const ev = partners.getNewUserEvidence(platform, userId);
  if (ev.joinedAt === null) return { kind: "no-join-record" };
  // 4. Khong phai user moi. Ca bien da chap nhan: user tung vao 1 group KHONG phai group khach hang truoc
  // start_date bi coi la cu (group_join_messages khong luu group).
  const start = partner.startDate;
  const notNew =
    formatVnDateIso(new Date(ev.joinedAt)) < start ||
    !ev.inCustomerGroup ||
    (ev.earliestCustomerGroupSeenAt !== null && formatVnDateIso(new Date(ev.earliestCustomerGroupSeenAt)) < start) ||
    deps.logStore.hasRequestBefore(platform, userId, vnDayStartUtcIso(start)) ||
    (ev.earliestOrderDay !== null && ev.earliestOrderDay < start);
  if (notNew) return { kind: "not-new-user" };
  // 5. Hop le. tryRegister null = 2 tin den cung luc, tin kia da dang ky truoc.
  if (!partners.tryRegisterReferral(platform, userId, partner.id, today)) {
    return { kind: "already-registered", code: partner.code };
  }
  return {
    kind: "success",
    code: partner.code,
    bonusPercent: partner.userBonusPercent,
    userSharePercent: deps.ledgerStore.getUserSharePercentFor(platform, userId, deps.defaultUserSharePercent),
    endDate: partner.endDate,
  };
}
