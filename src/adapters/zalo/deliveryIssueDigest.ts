import type { DeliveryIssue } from "./accountPool.js";

/**
 * Bao admin cac tin rieng Zalo khong hien lai (2026-12-11, chu bot: "khong gui duoc thi tro li 1 gui lai va bao
 * admin"). GOM moi vu trong DELIVERY_DIGEST_DELAY_MS ke tu vu dau thanh MOT tin: 1 lan import co the co hang chuc vu
 * (11/12/2026: 24), moi vu 1 tin thi tin bao admin cung thanh dot gui dong loat.
 */
export const DELIVERY_DIGEST_DELAY_MS = 5 * 60_000;

export interface DeliveryIssueDigestOptions {
  send: (text: string) => Promise<void>;
  displayName: (userId: string) => string | null;
  delayMs?: number;
  /** Test truyen ban gia. */
  schedule?: (fn: () => void, ms: number) => void;
}

export class DeliveryIssueDigest {
  private issues: DeliveryIssue[] = [];
  private scheduled = false;

  constructor(private readonly options: DeliveryIssueDigestOptions) {}

  add(issue: DeliveryIssue): void {
    this.issues.push(issue);
    if (this.scheduled) return;
    this.scheduled = true;
    const schedule =
      this.options.schedule ??
      ((fn: () => void, ms: number) => {
        setTimeout(fn, ms).unref?.();
      });
    schedule(() => this.flush(), this.options.delayMs ?? DELIVERY_DIGEST_DELAY_MS);
  }

  private flush(): void {
    this.scheduled = false;
    const issues = this.issues;
    this.issues = [];
    if (issues.length === 0) return;
    this.options.send(formatDeliveryIssueDigest(issues, this.options.displayName)).catch((err: unknown) => {
      console.warn("[zalo-pool] Khong bao duoc admin vu tin khong hien lai:", (err as Error).message);
    });
  }
}

export function formatDeliveryIssueDigest(
  issues: readonly DeliveryIssue[],
  displayName: (userId: string) => string | null
): string {
  const lines = issues.map((issue) => {
    const name = displayName(issue.userId);
    const who = name ? `${name} (zalo/${issue.userId})` : `zalo/${issue.userId}`;
    return `• ${who}: ${issue.sentBy} gửi → ${outcomeText(issue)}`;
  });
  return (
    `⚠️ Zalo nhận lệnh gửi nhưng KHÔNG hiện lại ${issues.length} tin riêng (dấu hiệu tin không tới khách):\n` +
    lines.join("\n")
  );
}

function outcomeText(issue: DeliveryIssue): string {
  switch (issue.outcome) {
    case "resent-confirmed":
      return `đã gửi lại bằng ${issue.fallbackBy} ✅`;
    case "resent-unconfirmed":
      return `${issue.fallbackBy} gửi lại nhưng vẫn chưa thấy Zalo xác nhận`;
    case "resend-failed":
      return `${issue.fallbackBy} gửi lại bị lỗi: ${issue.error ?? "không rõ"}`;
    case "no-fallback":
      return "không có trợ lí nào đang đăng nhập để gửi lại";
  }
}
