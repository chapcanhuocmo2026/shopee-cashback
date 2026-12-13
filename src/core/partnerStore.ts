import type { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { InvalidPartnerError } from "./errors.js";
import type { MerchantId } from "./merchants.js";
import {
  partnerAvailableDaySql,
  partnerStatusSql,
  type PartnerShareStatus,
} from "./partnerStatus.js";
import type { Platform } from "./types.js";
import { addDaysToVnIso, todayVnIso } from "./vietnamDate.js";

/**
 * Doi tac + ma gioi thieu (2026-11-17, spec docs/superpowers/specs/2026-11-17-doi-tac-ma-gioi-thieu-design.md).
 * 3 bang MOI nen khong can migration, nam chung ledger DB. Phan doi tac CUA TUNG DON khong nam o day ma chot
 * trong commission_entries (xem LedgerStore.resolveOrderShares) - doi/go doi tac o day khong doi don da ghi.
 */

export interface Partner {
  id: string;
  name: string;
  /** Luu CHU THUONG; user go hoa/thuong deu khop (normalizePartnerCode). */
  code: string;
  username: string;
  partnerSharePercent: number;
  userBonusPercent: number;
  /** "YYYY-MM-DD" gio VN = ngay tao, khong sua duoc - moc "user moi" cua lenh ref. */
  startDate: string;
  /** "YYYY-MM-DD" gio VN, tinh vao; null = khong han. */
  endDate: string | null;
  /** "Ngung hop tac": chi chan dang ky MOI, khong anh huong dang nhap/xem. */
  stoppedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PartnerInput {
  name: string;
  code: string;
  username: string;
  partnerSharePercent: number;
  userBonusPercent: number;
  endDate: string | null;
}

export interface PartnerReferral {
  /** Dung lam tham so URL tren trang doi tac thay cho uid (doi tac KHONG duoc thay uid). */
  id: string;
  platform: Platform;
  userId: string;
  partnerId: string;
  /** "YYYY-MM-DD" gio VN - moc bat dau tinh don cho doi tac. */
  registeredDate: string;
  source: "bot" | "admin";
  createdAt: string;
  updatedAt: string;
}

/** 1 hang bang theo thang tren trang Tong quan cua doi tac. Thang = thang phan doi tac vao Kha dung. */
export interface PartnerMonthRow {
  /** "YYYY-MM" */
  month: string;
  availableCount: number;
  /** Hoa hong goc (da tru thue + phi san) cua cac don Kha dung. */
  afterTaxTotal: number;
  /** Doi tac nhan - KHONG gom don da huy. */
  partnerShareTotal: number;
  /** % doi tac DA CHOT cua cac don Kha dung trong thang - thuong bang nhau; khac nhau khi admin doi % giua thang. */
  partnerSharePercentMin: number;
  partnerSharePercentMax: number;
}

export interface PartnerOverview {
  /** Toan thoi gian. */
  pendingTotal: number;
  thisMonthAvailable: number;
  lastMonthAvailable: number;
  months: PartnerMonthRow[];
}

export interface PartnerOrderFilters {
  /** "YYYY-MM-DD" theo ngay DAT (DAY_EXPR), ca hai dau tinh vao. */
  fromDate?: string;
  toDate?: string;
  /** Ca 2 cung co thi loc 1 user (lay tu referral, khong tu query string). */
  platform?: Platform;
  userId?: string;
  status?: PartnerShareStatus;
  /** Don thuoc 1 lenh thanh toan (partnerPayouts.ts). */
  payoutId?: string;
  /** Don bi tru o 1 lenh thanh toan (huy sau khi lenh truoc da chuyen). */
  clawbackPayoutId?: string;
}

export interface PartnerOrderRow {
  entryId: string;
  orderDay: string;
  platform: Platform;
  userId: string;
  displayName: string | null;
  productName: string | null;
  merchant: MerchantId;
  orderAmount: number;
  afterTaxAmount: number;
  partnerShareAmount: number;
  status: PartnerShareStatus;
  availableDay: string;
}

export interface PartnerUserRow {
  referralId: string;
  platform: Platform;
  userId: string;
  displayName: string | null;
  registeredDate: string;
  /** ISO - thoi diem nhap ma / admin gan (updated_at cua referral), de hien gio:phut. */
  registeredAt: string;
  source: "bot" | "admin";
  /** Khong tinh don da huy. */
  orderCount: number;
  availableTotal: number;
  pendingTotal: number;
}

const DAY_EXPR = "COALESCE(order_date, date(created_at, '+7 hours'))";
const STATUS_SQL = partnerStatusSql("$today");
const AVAILABLE_DAY_SQL = partnerAvailableDaySql();
// Ban co alias "ce." cho cac truy van danh sach don (xem ordersWhere).
const CE_DAY_EXPR = "COALESCE(ce.order_date, date(ce.created_at, '+7 hours'))";
const CE_STATUS_SQL = partnerStatusSql("$today", "ce.");
const CE_AVAILABLE_DAY_SQL = partnerAvailableDaySql("ce.");

/** Thang truoc cua "YYYY-MM-DD" -> "YYYY-MM". */
function previousMonth(todayVn: string): string {
  return addDaysToVnIso(`${todayVn.slice(0, 7)}-01`, -1).slice(0, 7);
}

const CODE_RE = /^[a-z0-9_-]{3,32}$/;
const USERNAME_RE = /^[a-z0-9_.-]{2,32}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function normalizePartnerCode(raw: string): string {
  return raw.trim().toLowerCase();
}

/** Khoang hieu luc cua doi tac, CA HAI dau tinh vao, so chuoi "YYYY-MM-DD". stopped_at KHONG xet o day. */
export function isPartnerWindowOpen(partner: Partner, dateVn: string): boolean {
  return partner.startDate <= dateVn && (partner.endDate === null || dateVn <= partner.endDate);
}

function isRealDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function validPercent(value: number): boolean {
  return Number.isFinite(value) && value >= 0 && value <= 100;
}

function mapPartner(r: Record<string, unknown>): Partner {
  return {
    id: String(r.id),
    name: String(r.name),
    code: String(r.code),
    username: String(r.username),
    partnerSharePercent: Number(r.partner_share_percent),
    userBonusPercent: Number(r.user_bonus_percent),
    startDate: String(r.start_date),
    endDate: (r.end_date as string | null) ?? null,
    stoppedAt: (r.stopped_at as string | null) ?? null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapReferral(r: Record<string, unknown>): PartnerReferral {
  return {
    id: String(r.id),
    platform: r.platform as Platform,
    userId: String(r.user_id),
    partnerId: String(r.partner_id),
    registeredDate: String(r.registered_date),
    source: r.source === "admin" ? "admin" : "bot",
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export class PartnerStore {
  constructor(private readonly db: DatabaseSync) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS partners (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        code TEXT NOT NULL UNIQUE,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        partner_share_percent REAL NOT NULL,
        user_bonus_percent REAL NOT NULL,
        start_date TEXT NOT NULL,
        end_date TEXT,
        stopped_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS partner_referrals (
        id TEXT PRIMARY KEY,
        platform TEXT NOT NULL,
        user_id TEXT NOT NULL,
        partner_id TEXT NOT NULL,
        registered_date TEXT NOT NULL,
        source TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (platform, user_id)
      );
      CREATE INDEX IF NOT EXISTS idx_partner_referrals_partner ON partner_referrals(partner_id);
      CREATE TABLE IF NOT EXISTS partner_sessions (
        token_hash TEXT PRIMARY KEY,
        partner_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
      );
    `);
  }

  /** Chuan hoa + kiem tra form. `creating` = chan ngay ket thuc o qua khu (sua thi cho phep, de dat han/gia han). */
  private clean(input: PartnerInput, creating: boolean, todayVn: string, excludeId: string | null): PartnerInput {
    const name = input.name.trim();
    const code = normalizePartnerCode(input.code);
    const username = input.username.trim().toLowerCase();
    if (name === "") throw new InvalidPartnerError("Tên đối tác không được để trống.");
    if (!CODE_RE.test(code)) {
      throw new InvalidPartnerError("Mã giới thiệu chỉ gồm chữ thường không dấu, số, dấu - và _, dài 3–32 ký tự.");
    }
    if (!USERNAME_RE.test(username)) {
      throw new InvalidPartnerError("Tên đăng nhập chỉ gồm chữ thường không dấu, số, dấu . - _, dài 2–32 ký tự.");
    }
    if (!validPercent(input.partnerSharePercent)) throw new InvalidPartnerError("% đối tác nhận phải từ 0 đến 100.");
    if (!validPercent(input.userBonusPercent)) throw new InvalidPartnerError("% thưởng cho user phải từ 0 đến 100.");
    if (input.endDate !== null) {
      if (!isRealDate(input.endDate)) throw new InvalidPartnerError("Ngày kết thúc không hợp lệ.");
      if (creating && input.endDate < todayVn) throw new InvalidPartnerError("Ngày kết thúc không được ở quá khứ.");
    }
    const dup = this.db
      .prepare(`SELECT code, username FROM partners WHERE (code = ? OR username = ?) AND id != ?`)
      .get(code, username, excludeId ?? "") as { code: string; username: string } | undefined;
    if (dup?.code === code) throw new InvalidPartnerError("Mã giới thiệu này đã có đối tác khác dùng.");
    if (dup) throw new InvalidPartnerError("Tên đăng nhập này đã có đối tác khác dùng.");
    return {
      name,
      code,
      username,
      partnerSharePercent: input.partnerSharePercent,
      userBonusPercent: input.userBonusPercent,
      endDate: input.endDate,
    };
  }

  createPartner(input: PartnerInput & { passwordHash: string }, todayVn = todayVnIso()): Partner {
    const c = this.clean(input, true, todayVn, null);
    const id = randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO partners (id, name, code, username, password_hash, partner_share_percent, user_bonus_percent,
           start_date, end_date, stopped_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`
      )
      .run(
        id,
        c.name,
        c.code,
        c.username,
        input.passwordHash,
        c.partnerSharePercent,
        c.userBonusPercent,
        todayVn,
        c.endDate,
        now,
        now
      );
    return this.getPartner(id)!;
  }

  updatePartner(id: string, input: PartnerInput): Partner {
    if (!this.getPartner(id)) throw new InvalidPartnerError("Không tìm thấy đối tác.");
    const c = this.clean(input, false, todayVnIso(), id);
    this.db
      .prepare(
        `UPDATE partners SET name = ?, code = ?, username = ?, partner_share_percent = ?, user_bonus_percent = ?,
           end_date = ?, updated_at = ? WHERE id = ?`
      )
      .run(c.name, c.code, c.username, c.partnerSharePercent, c.userBonusPercent, c.endDate, new Date().toISOString(), id);
    return this.getPartner(id)!;
  }

  getPartner(id: string): Partner | null {
    const row = this.db.prepare(`SELECT * FROM partners WHERE id = ?`).get(id);
    return row ? mapPartner(row as Record<string, unknown>) : null;
  }

  getPartnerByCode(code: string): Partner | null {
    const row = this.db.prepare(`SELECT * FROM partners WHERE code = ?`).get(normalizePartnerCode(code));
    return row ? mapPartner(row as Record<string, unknown>) : null;
  }

  listPartners(): Partner[] {
    const rows = this.db.prepare(`SELECT * FROM partners ORDER BY created_at DESC, rowid DESC`).all();
    return (rows as Record<string, unknown>[]).map(mapPartner);
  }

  /**
   * "Ngung hop tac": chi chan dang ky MOI (stopped_at) + dong khoang hieu luc o HOM NAY de don dat tu mai khong
   * tinh cho doi tac. Doi tac van dang nhap xem duoc.
   */
  stopPartner(id: string, todayVn = todayVnIso()): Partner {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE partners SET stopped_at = ?, updated_at = ?,
           end_date = CASE WHEN end_date IS NULL OR end_date > ? THEN ? ELSE end_date END
         WHERE id = ?`
      )
      .run(now, now, todayVn, todayVn, id);
    return this.getPartner(id)!;
  }

  /** Mo lai: chi xoa stopped_at - admin tu sua end_date neu can (chu bot chot). */
  reopenPartner(id: string): Partner {
    this.db.prepare(`UPDATE partners SET stopped_at = NULL, updated_at = ? WHERE id = ?`).run(new Date().toISOString(), id);
    return this.getPartner(id)!;
  }

  findCredentials(username: string): { partner: Partner; passwordHash: string } | null {
    const row = this.db.prepare(`SELECT * FROM partners WHERE username = ?`).get(username.trim().toLowerCase()) as
      | Record<string, unknown>
      | undefined;
    return row ? { partner: mapPartner(row), passwordHash: String(row.password_hash) } : null;
  }

  getPasswordHash(partnerId: string): string | null {
    const row = this.db.prepare(`SELECT password_hash FROM partners WHERE id = ?`).get(partnerId) as
      | { password_hash: string }
      | undefined;
    return row ? row.password_hash : null;
  }

  setPasswordHash(partnerId: string, hash: string): void {
    this.db
      .prepare(`UPDATE partners SET password_hash = ?, updated_at = ? WHERE id = ?`)
      .run(hash, new Date().toISOString(), partnerId);
  }

  getReferral(platform: Platform, userId: string): PartnerReferral | null {
    const row = this.db
      .prepare(`SELECT * FROM partner_referrals WHERE platform = ? AND user_id = ?`)
      .get(platform, userId);
    return row ? mapReferral(row as Record<string, unknown>) : null;
  }

  getReferralById(id: string): PartnerReferral | null {
    const row = this.db.prepare(`SELECT * FROM partner_referrals WHERE id = ?`).get(id);
    return row ? mapReferral(row as Record<string, unknown>) : null;
  }

  /** User tu nhap ma (bot). INSERT thang de 2 tin den cung luc khong dang ky 2 lan; da co -> null. */
  tryRegisterReferral(
    platform: Platform,
    userId: string,
    partnerId: string,
    todayVn = todayVnIso()
  ): PartnerReferral | null {
    const id = randomUUID();
    const now = new Date().toISOString();
    try {
      this.db
        .prepare(
          `INSERT INTO partner_referrals (id, platform, user_id, partner_id, registered_date, source, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'bot', ?, ?)`
        )
        .run(id, platform, userId, partnerId, todayVn, now, now);
    } catch (err) {
      if (err instanceof Error && err.message.includes("UNIQUE constraint failed")) return null;
      throw err;
    }
    return this.getReferralById(id);
  }

  /** Admin gan tay / chuyen doi tac: ghi de, registered_date = hom nay (don da ghi giu partner_id da chot). */
  assignReferral(platform: Platform, userId: string, partnerId: string, todayVn = todayVnIso()): PartnerReferral {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO partner_referrals (id, platform, user_id, partner_id, registered_date, source, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'admin', ?, ?)
         ON CONFLICT(platform, user_id) DO UPDATE SET partner_id = excluded.partner_id,
           registered_date = excluded.registered_date, source = 'admin', updated_at = excluded.updated_at`
      )
      .run(randomUUID(), platform, userId, partnerId, todayVn, now, now);
    return this.getReferral(platform, userId)!;
  }

  removeReferral(platform: Platform, userId: string): void {
    this.db.prepare(`DELETE FROM partner_referrals WHERE platform = ? AND user_id = ?`).run(platform, userId);
  }

  /** Ten doi tac hien tai cua tung user - key `${platform}:${userId}` (chip tren /admin/users). */
  listReferralPartnerNames(): Map<string, string> {
    const rows = this.db
      .prepare(`SELECT r.platform, r.user_id, p.name FROM partner_referrals r JOIN partners p ON p.id = r.partner_id`)
      .all() as Array<{ platform: string; user_id: string; name: string }>;
    return new Map(rows.map((r) => [`${r.platform}:${r.user_id}`, r.name]));
  }

  // --- Thong ke cho trang doi tac (/doi-tac) va trang chi tiet cua admin. Moi truy van loc theo partner_id
  // da CHOT trong commission_entries, khong theo referral hien tai: user duoc chuyen doi tac thi don cu van
  // thuoc doi tac cu. Tham so dat ten ($today...) vi trang thai SQL dung $today nhieu lan.

  /**
   * Bo loc dung CHUNG cho list/count/sum - lech bo loc la so trang khong khop so dong (bai hoc listCommissionEntries).
   * Luon dung alias "ce." vi listOrders JOIN user_profiles (cung co cot platform/user_id - thieu alias la loi
   * "ambiguous column"); count/sum cung dat alias ce cho bang de dung chung menh de.
   */
  private ordersWhere(
    partnerId: string,
    f: PartnerOrderFilters,
    todayVn: string
  ): { where: string; params: Record<string, string> } {
    const clauses = ["ce.partner_id = $partnerId"];
    // node:sqlite tu choi tham so named THUA - $today chi them khi menh de co dung (loc trang thai).
    const params: Record<string, string> = { partnerId };
    if (f.fromDate) {
      clauses.push(`${CE_DAY_EXPR} >= $fromDate`);
      params.fromDate = f.fromDate;
    }
    if (f.toDate) {
      clauses.push(`${CE_DAY_EXPR} <= $toDate`);
      params.toDate = f.toDate;
    }
    if (f.platform && f.userId) {
      clauses.push("ce.platform = $platform AND ce.user_id = $userId");
      params.platform = f.platform;
      params.userId = f.userId;
    }
    if (f.payoutId) {
      clauses.push("ce.partner_payout_id = $payoutId");
      params.payoutId = f.payoutId;
    }
    if (f.clawbackPayoutId) {
      clauses.push("ce.partner_clawback_payout_id = $clawbackPayoutId");
      params.clawbackPayoutId = f.clawbackPayoutId;
    }
    if (f.status) {
      clauses.push(`(${CE_STATUS_SQL}) = $status`);
      params.status = f.status;
      params.today = todayVn;
    }
    return { where: `WHERE ${clauses.join(" AND ")}`, params };
  }

  listOrders(
    partnerId: string,
    f: PartnerOrderFilters,
    todayVn: string,
    paging?: { limit: number; offset: number }
  ): PartnerOrderRow[] {
    const { where, params } = this.ordersWhere(partnerId, f, todayVn);
    const page = paging ? ` LIMIT ${Math.trunc(paging.limit)} OFFSET ${Math.trunc(paging.offset)}` : "";
    const rows = this.db
      .prepare(
        `SELECT ce.id, ${CE_DAY_EXPR} AS order_day, ce.platform, ce.user_id, up.display_name, ce.product_name,
           ce.merchant, ce.order_amount, ce.after_tax_amount,
           COALESCE(ce.partner_share_amount, 0) AS partner_share_amount,
           (${CE_STATUS_SQL}) AS partner_status, ${CE_AVAILABLE_DAY_SQL} AS available_day
         FROM commission_entries ce
         LEFT JOIN user_profiles up ON up.platform = ce.platform AND up.user_id = ce.user_id
         ${where}
         ORDER BY order_day DESC, ce.created_at DESC, ce.rowid DESC${page}`
      )
      .all({ ...params, today: todayVn }) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      entryId: String(r.id),
      orderDay: String(r.order_day),
      platform: r.platform as Platform,
      userId: String(r.user_id),
      displayName: (r.display_name as string | null) || null,
      productName: (r.product_name as string | null) ?? null,
      merchant: r.merchant as MerchantId,
      orderAmount: Number(r.order_amount),
      afterTaxAmount: Number(r.after_tax_amount),
      partnerShareAmount: Number(r.partner_share_amount),
      status: r.partner_status as PartnerShareStatus,
      availableDay: String(r.available_day),
    }));
  }

  countOrders(partnerId: string, f: PartnerOrderFilters, todayVn: string): number {
    const { where, params } = this.ordersWhere(partnerId, f, todayVn);
    const row = this.db.prepare(`SELECT COUNT(*) AS n FROM commission_entries ce ${where}`).get(params) as { n: number };
    return Number(row.n);
  }

  /** Tong phan doi tac trong bo loc - KHONG gom don da huy. */
  sumOrdersShare(partnerId: string, f: PartnerOrderFilters, todayVn: string): number {
    const { where, params } = this.ordersWhere(partnerId, f, todayVn);
    const row = this.db
      .prepare(
        `SELECT COALESCE(SUM(CASE WHEN (${CE_STATUS_SQL}) != 'cancelled' THEN ce.partner_share_amount ELSE 0 END), 0) AS total
         FROM commission_entries ce ${where}`
      )
      .get({ ...params, today: todayVn }) as { total: number };
    return Number(row.total);
  }

  getOverview(partnerId: string, todayVn: string): PartnerOverview {
    const cards = this.db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN (${STATUS_SQL}) = 'pending' THEN partner_share_amount ELSE 0 END), 0) AS pending_total,
           COALESCE(SUM(CASE WHEN (${STATUS_SQL}) = 'available' AND substr(${AVAILABLE_DAY_SQL}, 1, 7) = $thisMonth
             THEN partner_share_amount ELSE 0 END), 0) AS this_month,
           COALESCE(SUM(CASE WHEN (${STATUS_SQL}) = 'available' AND substr(${AVAILABLE_DAY_SQL}, 1, 7) = $lastMonth
             THEN partner_share_amount ELSE 0 END), 0) AS last_month
         FROM commission_entries WHERE partner_id = $partnerId`
      )
      .get({ partnerId, today: todayVn, thisMonth: todayVn.slice(0, 7), lastMonth: previousMonth(todayVn) }) as Record<
      string,
      number
    >;
    // Chi don TUNG duoc duyet (confirmed_on) moi co "thang Kha dung"; don con pending khong vao bang thang.
    // Don bi huy (ke ca sau khi da Kha dung) tinh theo trang thai HIEN TAI nen tu roi khoi thang cua no - chu bot
    // chon 2026-11-17 bo cot "Bi huy sau khi da Kha dung" va tru thang vao hoa hong goc.
    const months = this.db
      .prepare(
        `SELECT substr(${AVAILABLE_DAY_SQL}, 1, 7) AS month,
           SUM(CASE WHEN (${STATUS_SQL}) = 'available' THEN 1 ELSE 0 END) AS available_count,
           COALESCE(SUM(CASE WHEN (${STATUS_SQL}) = 'available' THEN after_tax_amount ELSE 0 END), 0) AS after_tax_total,
           COALESCE(SUM(CASE WHEN (${STATUS_SQL}) = 'available' THEN partner_share_amount ELSE 0 END), 0) AS share_total,
           MIN(CASE WHEN (${STATUS_SQL}) = 'available' THEN partner_share_percent END) AS pct_min,
           MAX(CASE WHEN (${STATUS_SQL}) = 'available' THEN partner_share_percent END) AS pct_max
         FROM commission_entries
         WHERE partner_id = $partnerId AND confirmed_on IS NOT NULL
         GROUP BY month
         HAVING available_count > 0
         ORDER BY month DESC
         LIMIT 12`
      )
      .all({ partnerId, today: todayVn }) as Array<Record<string, unknown>>;
    return {
      pendingTotal: Number(cards.pending_total),
      thisMonthAvailable: Number(cards.this_month),
      lastMonthAvailable: Number(cards.last_month),
      months: months.map((m) => ({
        month: String(m.month),
        availableCount: Number(m.available_count),
        afterTaxTotal: Number(m.after_tax_total),
        partnerShareTotal: Number(m.share_total),
        partnerSharePercentMin: Number(m.pct_min),
        partnerSharePercentMax: Number(m.pct_max),
      })),
    };
  }

  listUsers(partnerId: string, todayVn: string): PartnerUserRow[] {
    const entryOf = `ce.partner_id = r.partner_id AND ce.platform = r.platform AND ce.user_id = r.user_id`;
    const rows = this.db
      .prepare(
        `SELECT r.id, r.platform, r.user_id, r.registered_date, r.updated_at, r.source, up.display_name,
           (SELECT COUNT(*) FROM commission_entries ce WHERE ${entryOf} AND (${CE_STATUS_SQL}) != 'cancelled') AS order_count,
           (SELECT COALESCE(SUM(ce.partner_share_amount), 0) FROM commission_entries ce
              WHERE ${entryOf} AND (${CE_STATUS_SQL}) = 'available') AS available_total,
           (SELECT COALESCE(SUM(ce.partner_share_amount), 0) FROM commission_entries ce
              WHERE ${entryOf} AND (${CE_STATUS_SQL}) = 'pending') AS pending_total
         FROM partner_referrals r
         LEFT JOIN user_profiles up ON up.platform = r.platform AND up.user_id = r.user_id
         WHERE r.partner_id = $partnerId
         ORDER BY r.registered_date DESC, r.rowid DESC`
      )
      .all({ partnerId, today: todayVn }) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      referralId: String(r.id),
      platform: r.platform as Platform,
      userId: String(r.user_id),
      displayName: (r.display_name as string | null) || null,
      registeredDate: String(r.registered_date),
      registeredAt: String(r.updated_at),
      source: r.source === "admin" ? "admin" : "bot",
      orderCount: Number(r.order_count),
      availableTotal: Number(r.available_total),
      pendingTotal: Number(r.pending_total),
    }));
  }

  /** Danh sach /admin/doi-tac. Goi getOverview cho TUNG doi tac (N+1) - chap nhan vi so doi tac chi hang chuc. */
  listSummaries(
    todayVn: string
  ): Array<{ partner: Partner; userCount: number; pendingTotal: number; thisMonthAvailable: number }> {
    return this.listPartners().map((partner) => {
      const overview = this.getOverview(partner.id, todayVn);
      const row = this.db
        .prepare(`SELECT COUNT(*) AS n FROM partner_referrals WHERE partner_id = ?`)
        .get(partner.id) as { n: number };
      return {
        partner,
        userCount: Number(row.n),
        pendingTotal: overview.pendingTotal,
        thisMonthAvailable: overview.thisMonthAvailable,
      };
    });
  }

  /**
   * Bang chung "user moi" cho lenh ref (2026-11-17, spec muc 5). Doc bang cua ledger DB; phan requests nam o
   * logStore nen partnerReferral.ts tu hoi rieng. zalo_known_users chi co user Zalo nen khong loc platform.
   */
  getNewUserEvidence(
    platform: Platform,
    userId: string
  ): {
    joinedAt: string | null;
    inCustomerGroup: boolean;
    earliestCustomerGroupSeenAt: string | null;
    earliestOrderDay: string | null;
  } {
    const join = this.db
      .prepare(`SELECT sent_at FROM group_join_messages WHERE platform = ? AND user_id = ?`)
      .get(platform, userId) as { sent_at: string } | undefined;
    const seen = this.db
      .prepare(
        `SELECT MIN(k.first_seen_at) AS earliest, COUNT(*) AS n
         FROM zalo_known_users k JOIN zalo_groups g ON g.group_id = k.group_id
         WHERE k.user_id = ? AND g.notify_enabled = 1`
      )
      .get(userId) as { earliest: string | null; n: number };
    const order = this.db
      .prepare(`SELECT MIN(${DAY_EXPR}) AS d FROM commission_entries WHERE platform = ? AND user_id = ?`)
      .get(platform, userId) as { d: string | null };
    return {
      joinedAt: join?.sent_at ?? null,
      inCustomerGroup: Number(seen.n) > 0,
      earliestCustomerGroupSeenAt: seen.earliest ?? null,
      earliestOrderDay: order.d ?? null,
    };
  }

  // --- Phien dang nhap trang doi tac (xem partnerAuth.ts). Chi luu ban bam sha256 cua token. ---

  addSession(tokenHash: string, partnerId: string, expiresAt: string): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO partner_sessions (token_hash, partner_id, created_at, expires_at) VALUES (?, ?, ?, ?)`
      )
      .run(tokenHash, partnerId, new Date().toISOString(), expiresAt);
  }

  sessionPartnerId(tokenHash: string, nowIso: string): string | null {
    const row = this.db
      .prepare(`SELECT partner_id FROM partner_sessions WHERE token_hash = ? AND expires_at > ?`)
      .get(tokenHash, nowIso) as { partner_id: string } | undefined;
    return row ? row.partner_id : null;
  }

  removeSession(tokenHash: string): void {
    this.db.prepare(`DELETE FROM partner_sessions WHERE token_hash = ?`).run(tokenHash);
  }

  clearSessions(partnerId: string): void {
    this.db.prepare(`DELETE FROM partner_sessions WHERE partner_id = ?`).run(partnerId);
  }

  pruneSessions(nowIso: string): void {
    this.db.prepare(`DELETE FROM partner_sessions WHERE expires_at <= ?`).run(nowIso);
  }
}
