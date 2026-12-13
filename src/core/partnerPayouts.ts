import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { InvalidPartnerError } from "./errors.js";
import { formatVnd } from "./money.js";
import { partnerAvailableDaySql, partnerStatusSql } from "./partnerStatus.js";
import { addDaysToVnIso } from "./vietnamDate.js";

/**
 * Lenh thanh toan hang thang cho doi tac (2026-11-17, chu bot duyet). Ngay 1 moi thang he thong gom phan doi tac cua
 * cac don vao Kha dung trong thang truoc thanh 1 lenh / doi tac; admin chuyen khoan ngoai he thong roi bam "Da chuyen".
 *
 * - Lenh `pending` tinh SONG: don bi huy truoc luc bam "Da chuyen" tu roi khoi lenh (va bi go lien ket luc khoa).
 * - Bam "Da chuyen" -> KHOA so (`paid`). Don cua lenh da khoa bi huy SAU do = khoan tru (clawback) cua lenh ke tiep.
 * - Tru khong du -> lenh `nothing` (khong phai chuyen, khoa ngay luc tao), phan am (`amount < 0`) chuyen tiep sang
 *   lenh thang sau qua `carry_in_amount`.
 * - Thang da ket thuc thi tap don cua no CO DINH (ngay Kha dung >= ngay import, khong lui ve thang cu duoc); sau ngay 1
 *   chi con viec don bi huy lam doi so.
 */
export type PartnerPayoutStatus = "pending" | "paid" | "nothing";

export interface PartnerPayout {
  id: string;
  partnerId: string;
  partnerName: string;
  /** "YYYY-MM" - thang Kha dung cua cac don trong lenh. */
  month: string;
  status: PartnerPayoutStatus;
  orderCount: number;
  /** Phan doi tac cua cac don trong lenh. `pending`: tinh song, bo don da huy. */
  grossAmount: number;
  /** Phan doi tac cua don thuoc lenh DA KHOA truoc do nhung bi huy sau khi khoa. */
  clawbackAmount: number;
  clawbackCount: number;
  /** Phan am mang sang tu lenh `nothing` lien truoc (<= 0). */
  carryInAmount: number;
  /** gross - clawback + carryIn. > 0 = so phai chuyen; <= 0 = khong phai chuyen. */
  amount: number;
  createdAt: string;
  /** Luc bam "Da chuyen" (paid) hoac luc tao (nothing); null khi con cho. */
  lockedAt: string | null;
}

const STATUS_SQL = partnerStatusSql("$today");
const AVAILABLE_DAY_SQL = partnerAvailableDaySql();
/** Phan doi tac CON hieu luc (khong huy) cua 1 don - dung de tinh song lenh `pending`. */
const ALIVE_SQL = "(ce.partner_cancelled_at IS NULL AND ce.status != 'reversed')";

/** "YYYY-MM" cua thang truoc thang chua `todayVn`. */
function previousMonth(todayVn: string): string {
  return addDaysToVnIso(`${todayVn.slice(0, 7)}-01`, -1).slice(0, 7);
}

export class PartnerPayoutStore {
  constructor(private readonly db: DatabaseSync) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS partner_payouts (
        id TEXT PRIMARY KEY,
        partner_id TEXT NOT NULL,
        month TEXT NOT NULL,
        status TEXT NOT NULL,
        gross_amount INTEGER NOT NULL,
        clawback_amount INTEGER NOT NULL,
        carry_in_amount INTEGER NOT NULL,
        amount INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        locked_at TEXT,
        UNIQUE (partner_id, month)
      );
    `);
  }

  /**
   * Tao lenh cho THANG TRUOC `todayVn` cho moi doi tac chua co lenh thang do. Idempotent (UNIQUE partner+month) nen goi
   * bao nhieu lan cung duoc - bo hen gio goi moi gio, bot tat dung ngay 1 thi lan chay sau tao bu. Tra cac lenh vua tao.
   */
  createMonthlyPayouts(todayVn: string): PartnerPayout[] {
    const month = previousMonth(todayVn);
    const partnerIds = (this.db.prepare(`SELECT id FROM partners ORDER BY created_at, rowid`).all() as Array<{ id: string }>).map(
      (r) => r.id
    );
    const createdIds: string[] = [];
    this.db.exec("BEGIN");
    try {
      for (const partnerId of partnerIds) {
        const exists = this.db.prepare(`SELECT 1 FROM partner_payouts WHERE partner_id = ? AND month = ?`).get(partnerId, month);
        if (exists) continue;
        // "<= month" (khong chi "= month") de vot ca don thang cu chua tung vao lenh nao - ve ly thuyet khong co.
        const entries = this.db
          .prepare(
            `SELECT id, COALESCE(partner_share_amount, 0) AS share FROM commission_entries
             WHERE partner_id = $partnerId AND partner_payout_id IS NULL AND (${STATUS_SQL}) = 'available'
               AND substr(${AVAILABLE_DAY_SQL}, 1, 7) <= $month`
          )
          .all({ partnerId, month, today: todayVn }) as Array<{ id: string; share: number }>;
        const clawbacks = this.db
          .prepare(
            `SELECT ce.id, COALESCE(ce.partner_share_amount, 0) AS share FROM commission_entries ce
             JOIN partner_payouts pp ON pp.id = ce.partner_payout_id
             WHERE ce.partner_id = ? AND pp.status IN ('paid', 'nothing') AND ce.partner_clawback_payout_id IS NULL
               AND NOT ${ALIVE_SQL}`
          )
          .all(partnerId) as Array<{ id: string; share: number }>;
        const prev = this.db
          .prepare(`SELECT status, amount FROM partner_payouts WHERE partner_id = ? AND month < ? ORDER BY month DESC LIMIT 1`)
          .get(partnerId, month) as { status: string; amount: number } | undefined;
        const carryIn = prev && prev.status === "nothing" && prev.amount < 0 ? Number(prev.amount) : 0;
        if (entries.length === 0 && clawbacks.length === 0 && carryIn === 0) continue;

        const gross = entries.reduce((sum, e) => sum + Number(e.share), 0);
        const claw = clawbacks.reduce((sum, e) => sum + Number(e.share), 0);
        const amount = gross - claw + carryIn;
        const status: PartnerPayoutStatus = amount > 0 ? "pending" : "nothing";
        const id = randomUUID();
        const now = new Date().toISOString();
        this.db
          .prepare(
            `INSERT INTO partner_payouts (id, partner_id, month, status, gross_amount, clawback_amount, carry_in_amount, amount,
               created_at, locked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(id, partnerId, month, status, gross, claw, carryIn, amount, now, status === "nothing" ? now : null);
        const link = this.db.prepare(`UPDATE commission_entries SET partner_payout_id = ? WHERE id = ?`);
        for (const e of entries) link.run(id, e.id);
        const linkClaw = this.db.prepare(`UPDATE commission_entries SET partner_clawback_payout_id = ? WHERE id = ?`);
        for (const e of clawbacks) linkClaw.run(id, e.id);
        createdIds.push(id);
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
    return createdIds.map((id) => this.getPayout(id)!);
  }

  /** Moi nhat truoc. Lenh `pending` tinh song (bo don da huy). */
  listPayouts(filter: { partnerId?: string; status?: PartnerPayoutStatus; month?: string } = {}): PartnerPayout[] {
    const clauses: string[] = [];
    const params: Record<string, string> = {};
    if (filter.partnerId) {
      clauses.push("pp.partner_id = $partnerId");
      params.partnerId = filter.partnerId;
    }
    if (filter.status) {
      clauses.push("pp.status = $status");
      params.status = filter.status;
    }
    if (filter.month) {
      clauses.push("pp.month = $month");
      params.month = filter.month;
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    return this.select(`${where} ORDER BY pp.month DESC, p.name, pp.rowid DESC`, params);
  }

  getPayout(id: string): PartnerPayout | null {
    return this.select("WHERE pp.id = $id", { id })[0] ?? null;
  }

  private select(tail: string, params: Record<string, string>): PartnerPayout[] {
    const rows = this.db
      .prepare(
        `SELECT pp.*, p.name AS partner_name,
           (SELECT COUNT(*) FROM commission_entries ce WHERE ce.partner_payout_id = pp.id AND ${ALIVE_SQL}) AS live_count,
           (SELECT COALESCE(SUM(ce.partner_share_amount), 0) FROM commission_entries ce
              WHERE ce.partner_payout_id = pp.id AND ${ALIVE_SQL}) AS live_gross,
           (SELECT COUNT(*) FROM commission_entries ce WHERE ce.partner_payout_id = pp.id) AS linked_count,
           (SELECT COUNT(*) FROM commission_entries ce WHERE ce.partner_clawback_payout_id = pp.id) AS clawback_count
         FROM partner_payouts pp JOIN partners p ON p.id = pp.partner_id
         ${tail}`
      )
      .all(params) as Array<Record<string, unknown>>;
    return rows.map(mapPayout);
  }

  countPending(): number {
    const row = this.db.prepare(`SELECT COUNT(*) AS n FROM partner_payouts WHERE status = 'pending'`).get() as { n: number };
    return Number(row.n);
  }

  /**
   * "Da chuyen": khoa so tai thoi diem bam. Don da huy truoc luc nay bi GO khoi lenh (khong bao gio thanh khoan tru ve
   * sau). Khong hoan tac duoc. Lenh song ma khong con tien (moi don da huy) -> ghi `nothing` va bao loi.
   */
  markPaid(id: string, nowIso = new Date().toISOString()): PartnerPayout {
    const current = this.getPayout(id);
    if (!current || current.status !== "pending") {
      throw new InvalidPartnerError("Lệnh này không ở trạng thái chờ chuyển.");
    }
    this.db.exec("BEGIN");
    try {
      this.db
        .prepare(`UPDATE commission_entries AS ce SET partner_payout_id = NULL WHERE ce.partner_payout_id = ? AND NOT ${ALIVE_SQL}`)
        .run(id);
      const status: PartnerPayoutStatus = current.amount > 0 ? "paid" : "nothing";
      this.db
        .prepare(`UPDATE partner_payouts SET status = ?, gross_amount = ?, amount = ?, locked_at = ? WHERE id = ?`)
        .run(status, current.grossAmount, current.amount, nowIso, id);
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
    if (current.amount <= 0) {
      throw new InvalidPartnerError("Lệnh này không có tiền phải chuyển (các đơn đã bị huỷ hết).");
    }
    return this.getPayout(id)!;
  }
}

function mapPayout(r: Record<string, unknown>): PartnerPayout {
  const status = r.status as PartnerPayoutStatus;
  const live = status === "pending";
  const gross = live ? Number(r.live_gross) : Number(r.gross_amount);
  const clawback = Number(r.clawback_amount);
  const carryIn = Number(r.carry_in_amount);
  return {
    id: String(r.id),
    partnerId: String(r.partner_id),
    partnerName: String(r.partner_name),
    month: String(r.month),
    status,
    // Lenh da khoa: don huy SAU luc khoa van con lien ket (de tinh khoan tru), nen dem tat ca don lien ket.
    orderCount: live ? Number(r.live_count) : Number(r.linked_count),
    grossAmount: gross,
    clawbackAmount: clawback,
    clawbackCount: Number(r.clawback_count),
    carryInAmount: carryIn,
    amount: live ? gross - clawback + carryIn : Number(r.amount),
    createdAt: String(r.created_at),
    lockedAt: (r.locked_at as string | null) ?? null,
  };
}

/** Tin Zalo bao admin sau khi bo hen gio tao lenh thang (chi gui khi co lenh moi). */
export function formatPartnerPayoutsCreatedNotice(created: PartnerPayout[], dashboardBaseUrl: string): string {
  const [y, m] = created[0].month.split("-");
  const toPay = created.filter((p) => p.status === "pending");
  const total = toPay.reduce((sum, p) => sum + p.amount, 0);
  const nothing = created.length - toPay.length;
  const lines = [
    `💼 Đã tạo lệnh thanh toán đối tác tháng ${m}/${y}: ${toPay.length} lệnh phải chuyển, tổng ${formatVnd(total)}.`,
  ];
  if (nothing > 0) lines.push(`(${nothing} lệnh không phải chuyển vì bị trừ đơn huỷ.)`);
  lines.push(`Xem: ${dashboardBaseUrl.replace(/\/$/, "")}/admin/doi-tac/thanh-toan`);
  return lines.join("\n");
}
