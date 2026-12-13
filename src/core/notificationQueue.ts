/**
 * Hang doi gui tin rieng cho user, LAN LUOT va GIAN CACH (2026-12-11, chu bot).
 *
 * Su co that 11/12/2026 (instance A): import bao cao Shopee + dong bo TikTok ban ~37 tin bao don trong
 * ~5 giay. Zalo nhan lenh (khong loi) nhung KHONG giao ~24 tin cua bot chinh - xem accountPool.sendDirectVerified.
 * Ban dong loat la dau hieu spam ro nhat, nen moi tin rieng cho user di qua day: tin sau chi bat dau khi tin truoc
 * xong VA da qua mot khoang ngau nhien [minGapMs, maxGapMs] ke tu luc tin truoc bat dau.
 *
 * Chay ngam: route import chi xep tin vao hang doi roi tra trang ngay. Hang doi nam trong BO NHO - restart/deploy
 * giua chung thi cac tin chua gui bi mat (da chap nhan; doi lai khong them bang DB).
 */

export interface NotificationQueueOptions {
  minGapMs: number;
  maxGapMs: number;
  /** Test truyen ban gia. */
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

/** Khoang cach giua 2 tin rieng cho user: 10-20 giay ngau nhien (37 tin ~ 9 phut). */
export const USER_NOTIFY_MIN_GAP_MS = 10_000;
export const USER_NOTIFY_MAX_GAP_MS = 20_000;

export class NotificationQueue {
  private tail: Promise<void> = Promise.resolve();
  private lastStartMs: number | null = null;
  private waiting = 0;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;

  constructor(private readonly options: NotificationQueueOptions) {
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.random = options.random ?? Math.random;
  }

  /** Xep 1 viec gui vao hang doi. Promise tra ve ket qua/loi cua CHINH viec do; loi khong chan cac viec sau. */
  enqueue<T>(job: () => Promise<T>): Promise<T> {
    this.waiting += 1;
    const run = this.tail.then(async () => {
      if (this.lastStartMs !== null) {
        const { minGapMs, maxGapMs } = this.options;
        const gap = minGapMs + this.random() * Math.max(0, maxGapMs - minGapMs);
        const wait = this.lastStartMs + gap - this.now();
        if (wait > 0) await this.sleep(wait);
      }
      this.lastStartMs = this.now();
      this.waiting -= 1;
      return job();
    });
    this.tail = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  /** So viec da xep nhung chua bat dau. */
  pending(): number {
    return this.waiting;
  }
}
