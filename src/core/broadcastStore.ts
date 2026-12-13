import type { DatabaseSync } from "node:sqlite";
import { InvalidBroadcastError } from "./errors.js";
import { normalizeNewlines } from "./textNormalize.js";

/**
 * Hang doi gui tin hang loat qua Zalo DM (2026-11-16, trang /admin/thong-bao). 3 bang MOI nen khong can
 * migration, nam chung ledger DB nhung KHONG thuoc duong tien. Spec:
 * docs/superpowers/specs/2026-11-16-thong-bao-gui-hang-loat-design.md.
 *
 * Hang doi nam trong DB (khong phai bo nho) de deploy giua chung thi chien dich `sending` tu gui tiep o lan
 * khoi dong sau. Danh sach nguoi nhan CHOT luc tao chien dich; noi dung bien chi duoc thay LUC GUI.
 */

export const BROADCAST_MESSAGE_MAX_LENGTH = 2000;

/** Mac dinh so tin gui hang loat moi ngay (2026-12-04). Admin doi o /admin/settings (broadcast_daily_limit). */
export const BROADCAST_DAILY_LIMIT_DEFAULT = 400; // chu bot chon 2026-12-04 (ban dau 50)

export type BroadcastStatus = "scheduled" | "sending" | "done" | "stopped" | "cancelled";
export type BroadcastRecipientStatus = "pending" | "sent" | "failed" | "blocked";

export interface BroadcastCounts {
  total: number;
  pending: number;
  sent: number;
  failed: number;
  blocked: number;
}

export interface BroadcastCampaign {
  id: number;
  message: string;
  imagePath: string | null;
  groupIds: string[];
  status: BroadcastStatus;
  /** ISO UTC; null = gui ngay. */
  scheduledAt: string | null;
  createdAt: string;
  /**
   * Moc DUOC PHEP bat dau gui. Voi "Gui ngay" la luc bam + dem nguoc 10s (co the o TUONG LAI): trong khoang do
   * chien dich da `sending` nhung vong gui chua dong toi, admin con huy duoc ma khong tin nao di ra.
   */
  startedAt: string | null;
  finishedAt: string | null;
  /**
   * Ly do bot TU dung (2026-12-04). "account-restricted" = Zalo cam tai khoan bot nhan tin cho nguoi la. null =
   * admin bam Dung, hoac chua tung dung. "Tiep tuc gui" xoa ve null.
   */
  stopReason: BroadcastStopReason | null;
  counts: BroadcastCounts;
}

export type BroadcastStopReason = "account-restricted";

export interface BroadcastRecipient {
  userId: string;
  /** Ten luc tao chien dich (nguoi do doi ten sau thi lich su van doc duoc). */
  displayName: string;
  status: BroadcastRecipientStatus;
  error: string | null;
  sentAt: string | null;
}

export interface CreateBroadcastInput {
  message: string;
  imagePath: string | null;
  groupIds: string[];
  scheduledAt: string | null;
  recipients: Array<{ userId: string; displayName: string }>;
  /** Chi cho "Gui ngay": so ms dem nguoc truoc khi vong gui duoc dong toi (mac dinh 0). */
  startDelayMs?: number;
}

const COUNTS_SQL = `
  (SELECT COUNT(*) FROM broadcast_recipients r WHERE r.campaign_id = c.id) AS total,
  (SELECT COUNT(*) FROM broadcast_recipients r WHERE r.campaign_id = c.id AND r.status = 'pending') AS pending,
  (SELECT COUNT(*) FROM broadcast_recipients r WHERE r.campaign_id = c.id AND r.status = 'sent') AS sent,
  (SELECT COUNT(*) FROM broadcast_recipients r WHERE r.campaign_id = c.id AND r.status = 'failed') AS failed,
  (SELECT COUNT(*) FROM broadcast_recipients r WHERE r.campaign_id = c.id AND r.status = 'blocked') AS blocked`;

function rowToCampaign(row: Record<string, unknown>): BroadcastCampaign {
  let groupIds: string[] = [];
  try {
    const parsed = JSON.parse(String(row.group_ids));
    if (Array.isArray(parsed)) groupIds = parsed.map(String);
  } catch {
    groupIds = [];
  }
  return {
    id: Number(row.id),
    message: row.message as string,
    imagePath: (row.image_path as string | null) ?? null,
    groupIds,
    status: row.status as BroadcastStatus,
    scheduledAt: (row.scheduled_at as string | null) ?? null,
    createdAt: row.created_at as string,
    startedAt: (row.started_at as string | null) ?? null,
    finishedAt: (row.finished_at as string | null) ?? null,
    stopReason: (row.stop_reason as BroadcastStopReason | null) ?? null,
    counts: {
      total: Number(row.total),
      pending: Number(row.pending),
      sent: Number(row.sent),
      failed: Number(row.failed),
      blocked: Number(row.blocked),
    },
  };
}

export class BroadcastStore {
  constructor(private readonly db: DatabaseSync) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS broadcast_campaigns (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        message TEXT NOT NULL,
        image_path TEXT,
        group_ids TEXT NOT NULL,
        status TEXT NOT NULL,
        scheduled_at TEXT,
        created_at TEXT NOT NULL,
        started_at TEXT,
        finished_at TEXT
      );

      CREATE TABLE IF NOT EXISTS broadcast_recipients (
        campaign_id INTEGER NOT NULL,
        user_id TEXT NOT NULL,
        display_name TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL,
        error TEXT,
        sent_at TEXT,
        PRIMARY KEY (campaign_id, user_id)
      );

      -- Danh sach loai tru CO DINH: nguoi o day mac dinh BO TICK o moi lan soan tin, admin van tick lai duoc.
      CREATE TABLE IF NOT EXISTS broadcast_exclusions (
        user_id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL
      );
    `);
    this.migrateAddSafetyColumns();
  }

  /**
   * 2026-12-04 (su co that: Zalo cam tai khoan bot nhan nguoi la sau ~300 tin). Nullable, khong backfill.
   * - broadcast_campaigns.stop_reason: ly do bot tu dung.
   * - broadcast_recipients.attempted_at: luc GUI THU (ca thanh cong lan loi) - nguon dem gioi han tin/ngay. Khac
   *   sent_at (chi tin thanh cong, hien tren trang). Lan thu truoc khi co cot nay khong duoc dem.
   */
  private migrateAddSafetyColumns(): void {
    const has = (table: string, column: string) =>
      (this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).some((c) => c.name === column);
    if (!has("broadcast_campaigns", "stop_reason")) {
      this.db.exec("ALTER TABLE broadcast_campaigns ADD COLUMN stop_reason TEXT");
    }
    if (!has("broadcast_recipients", "attempted_at")) {
      this.db.exec("ALTER TABLE broadcast_recipients ADD COLUMN attempted_at TEXT");
    }
  }

  /**
   * Tao chien dich + chot danh sach nguoi nhan trong MOT transaction. Nguoi trung lap (o nhieu group) chi giu
   * mot dong. Validate o day (khong chi o route) vi day la cho duy nhat ghi chien dich.
   */
  createCampaign(input: CreateBroadcastInput, now: Date = new Date()): BroadcastCampaign {
    // CRLF tu <textarea> -> LF (2026-12-04, bug that): Zalo desktop dem "\r" va "\n" la 2 lan xuong dong nen
    // moi dong trong bi nhan doi tren laptop. Chuan hoa TRUOC khi do do dai.
    const message = normalizeNewlines(input.message).trim();
    if (message === "") throw new InvalidBroadcastError("Nội dung tin nhắn đang trống.");
    if (message.length > BROADCAST_MESSAGE_MAX_LENGTH) {
      throw new InvalidBroadcastError(`Tin nhắn dài quá ${BROADCAST_MESSAGE_MAX_LENGTH} ký tự.`);
    }
    const recipients = new Map<string, string>();
    for (const r of input.recipients) {
      const userId = r.userId.trim();
      if (userId !== "" && !recipients.has(userId)) recipients.set(userId, r.displayName);
    }
    if (recipients.size === 0) throw new InvalidBroadcastError("Hãy chọn ít nhất 1 người nhận.");

    const nowIso = now.toISOString();
    const status: BroadcastStatus = input.scheduledAt === null ? "sending" : "scheduled";
    this.db.exec("BEGIN");
    try {
      const result = this.db
        .prepare(
          `INSERT INTO broadcast_campaigns (message, image_path, group_ids, status, scheduled_at, created_at, started_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          message,
          input.imagePath,
          JSON.stringify(input.groupIds),
          status,
          input.scheduledAt,
          nowIso,
          status === "sending" ? new Date(now.getTime() + (input.startDelayMs ?? 0)).toISOString() : null
        );
      const id = Number(result.lastInsertRowid);
      const insert = this.db.prepare(
        `INSERT INTO broadcast_recipients (campaign_id, user_id, display_name, status) VALUES (?, ?, ?, 'pending')`
      );
      for (const [userId, displayName] of recipients) insert.run(id, userId, displayName);
      this.db.exec("COMMIT");
      return this.getCampaign(id)!;
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  getCampaign(id: number): BroadcastCampaign | null {
    const row = this.db.prepare(`SELECT c.*, ${COUNTS_SQL} FROM broadcast_campaigns c WHERE c.id = ?`).get(id);
    return row ? rowToCampaign(row as Record<string, unknown>) : null;
  }

  listCampaigns(limit = 50): BroadcastCampaign[] {
    const rows = this.db
      .prepare(`SELECT c.*, ${COUNTS_SQL} FROM broadcast_campaigns c ORDER BY c.id DESC LIMIT ?`)
      .all(limit);
    return rows.map((row) => rowToCampaign(row as Record<string, unknown>));
  }

  listRecipients(campaignId: number): BroadcastRecipient[] {
    const rows = this.db
      .prepare(`SELECT * FROM broadcast_recipients WHERE campaign_id = ? ORDER BY rowid ASC`)
      .all(campaignId) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      userId: row.user_id as string,
      displayName: row.display_name as string,
      status: row.status as BroadcastRecipientStatus,
      error: (row.error as string | null) ?? null,
      sentAt: (row.sent_at as string | null) ?? null,
    }));
  }

  /**
   * Chien dich ke tiep can chay: `sending` cu nhat truoc (dang do, ke ca sau restart), roi `scheduled` da den
   * gio. Chi MOT chien dich chay mot luc - cai kia cho luot. Chien dich hen gio duoc chuyen `sending` o day.
   */
  claimNextDueCampaign(now: Date = new Date()): BroadcastCampaign | null {
    const nowIso = now.toISOString();
    // started_at o tuong lai = dang dem nguoc, chua duoc gui.
    const sending = this.db
      .prepare(
        `SELECT id FROM broadcast_campaigns WHERE status = 'sending' AND (started_at IS NULL OR started_at <= ?)
         ORDER BY id ASC LIMIT 1`
      )
      .get(nowIso) as { id: number } | undefined;
    if (sending) return this.getCampaign(Number(sending.id));

    const due = this.db
      .prepare(
        `SELECT id FROM broadcast_campaigns WHERE status = 'scheduled' AND scheduled_at <= ?
         ORDER BY scheduled_at ASC, id ASC LIMIT 1`
      )
      .get(nowIso) as { id: number } | undefined;
    if (!due) return null;
    this.db
      .prepare(`UPDATE broadcast_campaigns SET status = 'sending', started_at = ? WHERE id = ? AND status = 'scheduled'`)
      .run(nowIso, due.id);
    return this.getCampaign(Number(due.id));
  }

  nextPendingRecipient(campaignId: number): BroadcastRecipient | null {
    const row = this.db
      .prepare(
        `SELECT * FROM broadcast_recipients WHERE campaign_id = ? AND status = 'pending' ORDER BY rowid ASC LIMIT 1`
      )
      .get(campaignId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      userId: row.user_id as string,
      displayName: row.display_name as string,
      status: "pending",
      error: null,
      sentAt: null,
    };
  }

  markRecipient(
    campaignId: number,
    userId: string,
    status: Exclude<BroadcastRecipientStatus, "pending">,
    error: string | null,
    now: Date = new Date()
  ): void {
    this.db
      .prepare(
        `UPDATE broadcast_recipients SET status = ?, error = ?, sent_at = ?, attempted_at = ? WHERE campaign_id = ? AND user_id = ?`
      )
      .run(status, error, status === "sent" ? now.toISOString() : null, now.toISOString(), campaignId, userId);
  }

  /** Ghi luc gui thu ma KHONG doi trang thai (nguoi nhan giu `pending` - loi do tai khoan bot). */
  recordAttempt(campaignId: number, userId: string, now: Date = new Date()): void {
    this.db
      .prepare(`UPDATE broadcast_recipients SET attempted_at = ? WHERE campaign_id = ? AND user_id = ?`)
      .run(now.toISOString(), campaignId, userId);
  }

  /** So lan GUI THU (moi chien dich, ca loi) tu moc `sinceIso` (ISO UTC) - de chan gioi han tin/ngay. */
  countAttemptsSince(sinceIso: string): number {
    const row = this.db
      .prepare(`SELECT COUNT(*) AS n FROM broadcast_recipients WHERE attempted_at >= ?`)
      .get(sinceIso) as { n: number };
    return Number(row.n);
  }

  /** Bot TU dung chien dich dang gui, kem ly do (2026-12-04). */
  stopCampaignWithReason(campaignId: number, reason: BroadcastStopReason): boolean {
    const result = this.db
      .prepare(`UPDATE broadcast_campaigns SET status = 'stopped', stop_reason = ? WHERE id = ? AND status = 'sending'`)
      .run(reason, campaignId);
    return Number(result.changes) > 0;
  }

  /** Het nguoi `pending` thi chien dich `sending` -> `done`. Tra true neu vua ket thuc. */
  finishIfComplete(campaignId: number, now: Date = new Date()): boolean {
    const result = this.db
      .prepare(
        `UPDATE broadcast_campaigns SET status = 'done', finished_at = ?
         WHERE id = ? AND status = 'sending'
           AND NOT EXISTS (SELECT 1 FROM broadcast_recipients WHERE campaign_id = ? AND status = 'pending')`
      )
      .run(now.toISOString(), campaignId, campaignId);
    return Number(result.changes) > 0;
  }

  /** `sending` -> `stopped`. Nguoi chua gui giu nguyen `pending` de "Tiep tuc" gui not. */
  stopCampaign(campaignId: number): boolean {
    return this.transition(campaignId, "sending", "stopped");
  }

  resumeCampaign(campaignId: number): boolean {
    const ok = this.transition(campaignId, "stopped", "sending");
    if (ok) this.clearStopReason(campaignId);
    return ok;
  }

  private clearStopReason(campaignId: number): void {
    this.db.prepare(`UPDATE broadcast_campaigns SET stop_reason = NULL WHERE id = ?`).run(campaignId);
  }

  cancelSchedule(campaignId: number): boolean {
    return this.transition(campaignId, "scheduled", "cancelled");
  }

  /**
   * Huy trong luc DEM NGUOC cua "Gui ngay" -> `cancelled`. Chi khi chua toi moc bat dau VA chua co tin nao di ra:
   * qua moc thi vong gui co the dang gui, luc do chi con nut Dung.
   */
  cancelBeforeStart(campaignId: number, now: Date = new Date()): boolean {
    const result = this.db
      .prepare(
        `UPDATE broadcast_campaigns SET status = 'cancelled'
         WHERE id = ? AND status = 'sending' AND started_at > ?
           AND NOT EXISTS (SELECT 1 FROM broadcast_recipients WHERE campaign_id = ? AND status != 'pending')`
      )
      .run(campaignId, now.toISOString(), campaignId);
    return Number(result.changes) > 0;
  }

  /** Dang dem nguoc truoc khi gui (chua toi moc bat dau). */
  static isCountingDown(campaign: BroadcastCampaign, now: Date = new Date()): boolean {
    return campaign.status === "sending" && campaign.startedAt !== null && campaign.startedAt > now.toISOString();
  }

  /**
   * Dua nguoi `failed`/`blocked` ve `pending` va chay lai chien dich. Chi khi chien dich KHONG dang chay
   * (`done`/`stopped`) - dang chay ma reset se gui trung luot. Tra so nguoi duoc dua lai hang doi.
   */
  retryUndelivered(campaignId: number): number {
    const campaign = this.getCampaign(campaignId);
    if (campaign === null || (campaign.status !== "done" && campaign.status !== "stopped")) return 0;
    this.db.exec("BEGIN");
    try {
      const result = this.db
        .prepare(
          `UPDATE broadcast_recipients SET status = 'pending', error = NULL, sent_at = NULL
           WHERE campaign_id = ? AND status IN ('failed', 'blocked')`
        )
        .run(campaignId);
      const count = Number(result.changes);
      if (count > 0) {
        this.db
          .prepare(`UPDATE broadcast_campaigns SET status = 'sending', finished_at = NULL, stop_reason = NULL WHERE id = ?`)
          .run(campaignId);
      }
      this.db.exec("COMMIT");
      return count;
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  listExcludedUserIds(): Set<string> {
    const rows = this.db.prepare(`SELECT user_id FROM broadcast_exclusions`).all() as Array<{ user_id: string }>;
    return new Set(rows.map((row) => row.user_id));
  }

  setExcluded(userId: string, excluded: boolean, now: Date = new Date()): void {
    if (excluded) {
      this.db
        .prepare(`INSERT INTO broadcast_exclusions (user_id, created_at) VALUES (?, ?) ON CONFLICT(user_id) DO NOTHING`)
        .run(userId, now.toISOString());
    } else {
      this.db.prepare(`DELETE FROM broadcast_exclusions WHERE user_id = ?`).run(userId);
    }
  }

  private transition(campaignId: number, from: BroadcastStatus, to: BroadcastStatus): boolean {
    const result = this.db
      .prepare(`UPDATE broadcast_campaigns SET status = ? WHERE id = ? AND status = ?`)
      .run(to, campaignId, from);
    return Number(result.changes) > 0;
  }
}
