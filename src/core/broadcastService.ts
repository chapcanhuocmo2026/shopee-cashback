import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { renderTemplate } from "../adapters/shared/replyText.js";
import type { BroadcastCampaign } from "./broadcastStore.js";
export { BROADCAST_DAILY_LIMIT_DEFAULT } from "./broadcastStore.js";
import type { LedgerStore } from "./ledgerStore.js";
import { formatVnd } from "./money.js";
import { normalizeNewlines } from "./textNormalize.js";
import { formatVnDateIso } from "./vietnamDate.js";
import type { OutgoingImage, OutgoingNotification } from "./notification.js";
import { detectImage } from "./withdrawalPaidNotification.js";

/**
 * Vong gui tin hang loat (2026-11-16, trang /admin/thong-bao). Khong biet gi ve Zalo: cach gui, cach nhan ra
 * "nguoi nay chan tin nguoi la", bot da dang nhap chua... deu do index.ts truyen vao. Spec:
 * docs/superpowers/specs/2026-11-16-thong-bao-gui-hang-loat-design.md.
 *
 * Chi MOT tin di ra moi 5-10 giay (ngau nhien) tren toan bo he thong, ke ca khi nhieu chien dich - gui nhanh
 * hon la tin hieu spam ro nhat voi Zalo, tai khoan bot bi khoa thi mat ca bot.
 */

/** Bien admin chen duoc vao tin. Thu tu = thu tu chip tren trang. */
export const BROADCAST_PLACEHOLDERS = ["name", "dashboardUrl", "soDuKhaDung", "userSharePercent"] as const;

export type BroadcastVarsStore = Pick<
  LedgerStore,
  "getDisplayName" | "findOrCreateDashboardToken" | "getAvailableBalance" | "getUserSharePercentFor"
>;

/**
 * Gia tri bien cua MOT nguoi nhan, doc LUC GUI (so du la so moi nhat). `userSharePercent` la % rieng con han
 * hom nay (cung cach tin tra link), chi con so - admin tu go dau "%".
 */
export function broadcastVarsFor(
  store: BroadcastVarsStore,
  userId: string,
  dashboardBaseUrl: string,
  defaultUserSharePercent: number
): Record<(typeof BROADCAST_PLACEHOLDERS)[number], string> {
  const name = store.getDisplayName("zalo", userId)?.trim() ?? "";
  const { token } = store.findOrCreateDashboardToken("zalo", userId);
  return {
    name: name === "" ? "bạn" : name,
    dashboardUrl: `${dashboardBaseUrl}/d/${token}`,
    soDuKhaDung: formatVnd(store.getAvailableBalance("zalo", userId)),
    userSharePercent: String(store.getUserSharePercentFor("zalo", userId, defaultUserSharePercent)),
  };
}

/**
 * Buffer anh -> OutgoingImage (zca-js bat buoc co width/height khi gui tu Buffer). Khong nhan ra dinh dang -> null.
 */
export function toOutgoingImage(data: Buffer): OutgoingImage | null {
  const detected = detectImage(data);
  if (detected === null) return null;
  return { data, width: detected.width, height: detected.height, filename: `broadcast.${detected.ext}` };
}

/** Doc anh da luu cua chien dich (`basename` chan '../'). File mat/hong -> null, caller gui chu. */
export function loadBroadcastImage(dir: string, filename: string): OutgoingImage | null {
  try {
    return toOutgoingImage(readFileSync(join(dir, basename(filename))));
  } catch {
    return null;
  }
}

export interface BroadcastServiceOptions {
  store: BroadcastVarsStore & Pick<LedgerStore, "broadcasts">;
  sendDirect: (userId: string, notification: OutgoingNotification) => Promise<void>;
  /** Bot Zalo da dang nhap chua. false -> tam dung, KHONG danh dau ai that bai. */
  isReady: () => boolean;
  /**
   * Loi gui -> "blocked" (NGUOI NHAN chan tin nguoi la), "account-restricted" (Zalo cam CHINH TAI KHOAN BOT nhan
   * tin cho nguoi la - dung ca chien dich, 2026-12-04) hoac "failed" (moi loi khac).
   */
  classifyError: (err: unknown) => "blocked" | "failed" | "account-restricted";
  /**
   * So tin TOI DA moi ngay (gio VN) tren toan he thong, doc LUC GUI (setting admin doi duoc). 0 = khong gioi han.
   * Dem ca tin gui loi. Bo trong = khong gioi han (test cu).
   */
  dailyLimit?: () => number;
  /** Bot vua tu dung 1 chien dich vi tai khoan bi cam nhan nguoi la. Caller bao admin. Loi o day bi nuot. */
  onAccountRestricted?: (campaignId: number, errorMessage: string) => void;
  /** Doc anh cua chien dich tu dia; null -> gui chu (khong de anh hong chan ca chien dich). */
  loadImage: (filename: string) => OutgoingImage | null;
  dashboardBaseUrl: string;
  defaultUserSharePercent: number;
  sleep?: (ms: number) => Promise<void>;
  randomDelayMs?: () => number;
  now?: () => Date;
}

/** Dem nguoc sau khi bam "Xac nhan gui" ngay (2026-11-16, chu bot): 10s de doi y, huy thi khong tin nao di ra. */
export const BROADCAST_START_COUNTDOWN_MS = 10_000;

// 2026-12-04: 5-10s -> 40-50s (TB 45s/tin, chu bot chon) sau khi Zalo cam tai khoan bot nhan nguoi la (gui ~300
// tin lien tiep). Van ngau nhien: cach deu tung giay trong giong may hon.
export const BROADCAST_MIN_DELAY_MS = 40_000;
export const BROADCAST_MAX_DELAY_MS = 50_000;

export class BroadcastService {
  private running = false;
  /** Da co tin di ra trong lan chay nay -> tin ke tiep phai cho them mot khoang ngau nhien. */
  private needDelay = false;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly randomDelayMs: () => number;
  private readonly now: () => Date;

  constructor(private readonly options: BroadcastServiceOptions) {
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.randomDelayMs =
      options.randomDelayMs ??
      (() => BROADCAST_MIN_DELAY_MS + Math.floor(Math.random() * (BROADCAST_MAX_DELAY_MS - BROADCAST_MIN_DELAY_MS)));
    this.now = options.now ?? (() => new Date());
  }

  /** Dang gui do dang hay khong (de trang admin biet bot co dang chay vong gui). */
  isRunning(): boolean {
    return this.running;
  }

  /**
   * Goi dinh ky tu index.ts. Co `running` chan hai vong chay chong. Chay het moi chien dich dang den han roi
   * tra ve; bot chua dang nhap thi tra ve ngay va giu nguyen hang doi.
   */
  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    this.needDelay = false;
    try {
      for (;;) {
        if (!this.options.isReady()) return;
        const campaign = this.options.store.broadcasts.claimNextDueCampaign(this.now());
        if (campaign === null) return;
        const outcome = await this.runCampaign(campaign);
        // "restricted": chien dich khac cung se dam vao lenh cam - dung ca vong, khong thu tiep.
        if (outcome === "paused" || outcome === "restricted") return;
      }
    } finally {
      this.running = false;
    }
  }

  /** So tin da gui THU hom nay (gio VN) va gioi han hien hanh (0 = khong gioi han) - cho trang admin. */
  dailyUsage(): { limit: number; used: number } {
    const limit = Math.max(0, Math.floor(this.options.dailyLimit?.() ?? 0));
    return { limit, used: this.options.store.broadcasts.countAttemptsSince(vnDayStartIso(this.now())) };
  }

  private dailyLimitReached(): boolean {
    const { limit, used } = this.dailyUsage();
    return limit > 0 && used >= limit;
  }

  /** Gui thu 1 tin toi `userId` (admin) voi bien cua chinh nguoi do. Nem loi cho route bao lai. */
  async sendPreview(userId: string, message: string, image: OutgoingImage | null): Promise<void> {
    const text = this.render(message, userId);
    await this.options.sendDirect(userId, image === null ? { text } : { text, image });
  }

  private render(message: string, userId: string): string {
    const vars = broadcastVarsFor(
      this.options.store,
      userId,
      this.options.dashboardBaseUrl,
      this.options.defaultUserSharePercent
    );
    // Chuan hoa CA o duong doc (2026-12-04): chien dich luu voi CRLF truoc khi sua + tin gui thu (khong qua
    // createCampaign) - giong cach LedgerStore.getSetting chuan hoa template da luu sai trong DB.
    return renderTemplate(normalizeNewlines(message), vars);
  }

  private async runCampaign(campaign: BroadcastCampaign): Promise<"finished" | "stopped" | "paused" | "restricted"> {
    const broadcasts = this.options.store.broadcasts;
    const image = campaign.imagePath === null ? null : this.safeLoadImage(campaign.imagePath);

    for (;;) {
      // Doc lai MOI vong: admin bam Dung trong luc dang cho thi dung ngay, khong gui them tin nao.
      if (broadcasts.getCampaign(campaign.id)?.status !== "sending") return "stopped";
      if (!this.options.isReady()) return "paused";
      const recipient = broadcasts.nextPendingRecipient(campaign.id);
      if (recipient === null) {
        if (broadcasts.finishIfComplete(campaign.id, this.now())) {
          const done = broadcasts.getCampaign(campaign.id);
          console.log(
            `[broadcast] Chien dich #${campaign.id} xong: gui ${done?.counts.sent ?? 0}, ` +
              `loi ${done?.counts.failed ?? 0}, bi chan ${done?.counts.blocked ?? 0}.`
          );
        }
        return "finished";
      }
      if (this.needDelay) {
        await this.sleep(this.randomDelayMs());
        this.needDelay = false;
        continue; // kiem tra lai trang thai sau khi cho
      }
      // Du tin trong ngay: giu `sending`, tick sau (15s) kiem lai - qua 0h gio VN tu gui tiep.
      if (this.dailyLimitReached()) return "paused";

      let text: string;
      try {
        text = this.render(campaign.message, recipient.userId);
      } catch (err) {
        broadcasts.markRecipient(campaign.id, recipient.userId, "failed", `Không tạo được nội dung: ${(err as Error).message}`);
        continue;
      }
      try {
        await this.options.sendDirect(recipient.userId, image === null ? { text } : { text, image });
        broadcasts.markRecipient(campaign.id, recipient.userId, "sent", null, this.now());
      } catch (err) {
        // Bot vua bi dang xuat giua chung: giu `pending` de gui lai khi dang nhap, khong tinh la loi cua nguoi nhan.
        if (!this.options.isReady()) return "paused";
        const kind = this.options.classifyError(err);
        const errorMessage = (err as Error).message || "Lỗi không xác định";
        if (kind === "account-restricted") {
          // Loi cua TAI KHOAN BOT, khong phai cua nguoi nhan: giu nguoi nay `pending` (gui lai khi "Tiep tuc gui"),
          // DUNG ngay - ban tiep vao lenh cam de bi khoa nang hon. Lan thu nay van tinh vao gioi han ngay.
          broadcasts.recordAttempt(campaign.id, recipient.userId, this.now());
          broadcasts.stopCampaignWithReason(campaign.id, "account-restricted");
          console.warn(`[broadcast] Chien dich #${campaign.id} tu dung: Zalo cam tai khoan bot nhan nguoi la (${errorMessage}).`);
          try {
            this.options.onAccountRestricted?.(campaign.id, errorMessage);
          } catch (notifyErr) {
            console.warn("[broadcast] Khong bao duoc admin:", (notifyErr as Error).message);
          }
          return "restricted";
        }
        broadcasts.markRecipient(campaign.id, recipient.userId, kind, errorMessage);
      }
      this.needDelay = true;
    }
  }

  private safeLoadImage(filename: string): OutgoingImage | null {
    try {
      const image = this.options.loadImage(filename);
      if (image === null) console.warn(`[broadcast] Khong doc duoc anh ${filename}, gui chu thoi.`);
      return image;
    } catch (err) {
      console.warn(`[broadcast] Khong doc duoc anh ${filename}, gui chu thoi:`, (err as Error).message);
      return null;
    }
  }
}

/** Dau ngay gio VN (00:00 +07) cua `now`, dang ISO UTC - moc dem gioi han tin/ngay. VN khong co DST. */
export function vnDayStartIso(now: Date): string {
  return new Date(`${formatVnDateIso(now)}T00:00:00+07:00`).toISOString();
}
