/**
 * Chong vong lap spam giua bot nay va bot tu dong tra loi khac trong GROUP (2026-12-02, su co that).
 *
 * Su co 01/12/2026 23:01 gio VN, instance "instance A": mot thanh vien tha bot auto-reply vao group.
 * Bot kia lap lai tin co link shp.ee -> bot nay tra link (kem @ten) -> bot kia lai tra loi -> ... 41 tin
 * cua bot kia trong 6,4 giay, bot nay tra loi tung tin. Rate limit tao link (10 luot/5 phut) KHONG chan
 * duoc vong lap vi khi bi chan bot van TRA LOI cau "Ban gui yeu cau qua nhanh..." - moi cau lai la mot
 * tin moi cho bot kia tra loi. Nhanh "khong co link" (USAGE_TEXT) cung la mot cua vong lap y het.
 *
 * Bon chot, xet theo thu tu (moi chot doc lap, mot minh chot 1 cung du cat vong lap cua su co):
 *  1. Moi NGUOI trong moi group: qua `userMaxTriggers` tin can bot tra loi trong `userWindowMs` ->
 *     bot IM HOAN TOAN voi nguoi do trong group do `userMuteMs` (khong tim, khong tra loi, khong tao link)
 *     va bao admin MOT lan. Nguoi do van gui link qua DM duoc.
 *  2. Moi GROUP: bot gui qua `groupMaxReplies` tin vao group trong `groupWindowMs` -> bot ngung tra loi
 *     ca group `groupPauseMs` (chot du phong cho vong lap qua nhieu tai khoan) va bao admin MOT lan.
 *  3. Cau huong dan (USAGE_TEXT) trong group: tu 2026-12-09 KHONG con o day - 1 lan / nguoi / group / 24 gio, moc
 *     luu ledger (group_usage_notices, xem zalo/bot.ts GROUP_USAGE_NOTICE_WINDOW_MS).
 *  4. Cau "gui qua nhanh" (rate limit): toi da 1 lan / nguoi / `noticeCooldownMs`.
 *
 * Trong bo nho, mat khi restart (giong RateLimiter/AlertThrottle) - chap nhan duoc: restart la cach
 * admin go im lang som cho mot nguoi bi chan nham. File nay KHONG biet Zalo; adapter tu goi.
 */

export interface GroupFloodGuardConfig {
  userMaxTriggers: number;
  userWindowMs: number;
  userMuteMs: number;
  groupMaxReplies: number;
  groupWindowMs: number;
  groupPauseMs: number;
  noticeCooldownMs: number;
}

/**
 * Nguong mac dinh. userMaxTriggers = 8 (chu bot chon 2026-12-02, ban dau 6): ngay sale user tha link lien
 * tuc nen can rong hon; 1 tin nhieu link chi tinh 1 lan. Bot auto-reply cua su co gui ~6 tin/giay nen
 * van bi chan trong ~1,5 giay.
 */
export const DEFAULT_GROUP_FLOOD_GUARD_CONFIG: GroupFloodGuardConfig = {
  userMaxTriggers: 8,
  userWindowMs: 30_000,
  userMuteMs: 30 * 60_000,
  groupMaxReplies: 60,
  groupWindowMs: 60_000,
  groupPauseMs: 10 * 60_000,
  noticeCooldownMs: 10 * 60_000,
};

export type IncomingVerdict =
  | { allowed: true }
  /** justBlocked = lan DAU bi chan (de adapter bao admin dung 1 lan); reason cho biet chot nao. */
  | { allowed: false; reason: "user-muted" | "group-paused"; justBlocked: boolean; mutedUntilMs: number };

export type ReplyVerdict = { allowed: true } | { allowed: false; justPaused: boolean; pausedUntilMs: number };

export class GroupFloodGuard {
  private readonly userTriggers = new Map<string, number[]>();
  private readonly userMutedUntil = new Map<string, number>();
  private readonly groupReplies = new Map<string, number[]>();
  private readonly groupPausedUntil = new Map<string, number>();
  private readonly noticeSentAt = new Map<string, number>();

  constructor(
    private readonly config: GroupFloodGuardConfig = DEFAULT_GROUP_FLOOD_GUARD_CONFIG,
    private readonly now: () => number = Date.now
  ) {}

  /**
   * Goi cho MOI tin trong group ma bot SAP tra loi (link, "xemhh", huong dan), TRUOC khi lam bat cu gi
   * (ke ca tha tim). Tin bot se khong tra loi (vd huong dan dang trong cooldown) thi KHONG goi - nguoi
   * chat binh thuong khong duoc bi dem.
   */
  checkIncoming(groupId: string, userId: string): IncomingVerdict {
    const now = this.now();
    const pausedUntil = this.groupPausedUntil.get(groupId);
    if (pausedUntil !== undefined && pausedUntil > now) {
      return { allowed: false, reason: "group-paused", justBlocked: false, mutedUntilMs: pausedUntil };
    }

    const key = `${groupId}:${userId}`;
    const mutedUntil = this.userMutedUntil.get(key);
    if (mutedUntil !== undefined && mutedUntil > now) {
      return { allowed: false, reason: "user-muted", justBlocked: false, mutedUntilMs: mutedUntil };
    }

    const hits = recent(this.userTriggers.get(key), now - this.config.userWindowMs);
    hits.push(now);
    if (hits.length > this.config.userMaxTriggers) {
      const until = now + this.config.userMuteMs;
      this.userMutedUntil.set(key, until);
      this.userTriggers.delete(key);
      return { allowed: false, reason: "user-muted", justBlocked: true, mutedUntilMs: until };
    }
    this.userTriggers.set(key, hits);
    this.maybeSweep(now);
    return { allowed: true };
  }

  /** Goi TRUOC moi tin bot gui vao group. Khong cho -> bo tin do (khong gui). */
  checkGroupReply(groupId: string): ReplyVerdict {
    const now = this.now();
    const pausedUntil = this.groupPausedUntil.get(groupId);
    if (pausedUntil !== undefined && pausedUntil > now) {
      return { allowed: false, justPaused: false, pausedUntilMs: pausedUntil };
    }
    const sent = recent(this.groupReplies.get(groupId), now - this.config.groupWindowMs);
    if (sent.length >= this.config.groupMaxReplies) {
      const until = now + this.config.groupPauseMs;
      this.groupPausedUntil.set(groupId, until);
      this.groupReplies.delete(groupId);
      return { allowed: false, justPaused: true, pausedUntilMs: until };
    }
    sent.push(now);
    this.groupReplies.set(groupId, sent);
    return { allowed: true };
  }

  /** Cau thong bao lap lai (huong dan, "gui qua nhanh"): true = duoc gui, va ghi lai moc thoi gian. */
  allowNotice(key: string): boolean {
    const now = this.now();
    const last = this.noticeSentAt.get(key);
    if (last !== undefined && now - last < this.config.noticeCooldownMs) return false;
    this.noticeSentAt.set(key, now);
    this.maybeSweep(now);
    return true;
  }

  /** Don key het han khi map phinh to - process chay hang thang, moi user tung nhan tin la mot key. */
  private maybeSweep(now: number): void {
    if (this.noticeSentAt.size + this.userTriggers.size + this.userMutedUntil.size < SWEEP_THRESHOLD) return;
    for (const [key, at] of this.noticeSentAt) {
      if (now - at >= this.config.noticeCooldownMs) this.noticeSentAt.delete(key);
    }
    for (const [key, hits] of this.userTriggers) {
      if (recent(hits, now - this.config.userWindowMs).length === 0) this.userTriggers.delete(key);
    }
    for (const [key, until] of this.userMutedUntil) {
      if (until <= now) this.userMutedUntil.delete(key);
    }
  }
}

const SWEEP_THRESHOLD = 5_000;

function recent(timestamps: number[] | undefined, windowStart: number): number[] {
  return (timestamps ?? []).filter((t) => t > windowStart);
}
