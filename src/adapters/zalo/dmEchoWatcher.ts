/**
 * "Tieng vong" cua tin DM do CHINH tai khoan gui ra (2026-12-11, su co that).
 *
 * Bot chay `selfListen: true` nen moi tin tai khoan nay gui ra ma Zalo THAT SU luu deu duoc Zalo day nguoc ve listener
 * (event `message`, isSelf, threadId = nguoi nhan). 11/12/2026 Zalo tra thanh cong cho lenh gui ~31 tin bao don cua
 * bot chinh nhung chi 10 tin co tieng vong - va dung 24 khach con lai khong nhan duoc gi; hom truoc 30/30 tin deu co
 * tieng vong. Nen "khong co tieng vong" = dau hieu duy nhat cho biet Zalo da lang le bo tin.
 *
 * Chi nho MOC THOI GIAN tieng vong moi nhat cua moi thread (khong nho noi dung): cung thread co tin tu gui sau luc gui
 * la du - trong vai chuc giay do chi co tin bao do di ra (hang doi gian cach 10-20 giay).
 */
export const DM_ECHO_MAX_THREADS = 5_000;

interface Waiter {
  sinceMs: number;
  resolve: (seen: boolean) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class DmEchoWatcher {
  private readonly lastSeen = new Map<string, number>();
  private readonly waiters = new Map<string, Set<Waiter>>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly maxThreads: number = DM_ECHO_MAX_THREADS
  ) {}

  /** Listener thay 1 tin DM do chinh tai khoan nay gui trong thread `threadId`. */
  observe(threadId: string): void {
    const at = this.now();
    this.lastSeen.delete(threadId);
    this.lastSeen.set(threadId, at);
    while (this.lastSeen.size > this.maxThreads) {
      const oldest = this.lastSeen.keys().next().value;
      if (oldest === undefined) break;
      this.lastSeen.delete(oldest);
    }
    const waiting = this.waiters.get(threadId);
    if (waiting === undefined) return;
    for (const waiter of waiting) {
      if (at >= waiter.sinceMs) this.settle(threadId, waiter, true);
    }
  }

  /** true = co tieng vong trong thread nay tu `sinceMs`; false = het `timeoutMs` ma chua thay. */
  waitFor(threadId: string, sinceMs: number, timeoutMs: number): Promise<boolean> {
    const seenAt = this.lastSeen.get(threadId);
    if (seenAt !== undefined && seenAt >= sinceMs) return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      const waiter: Waiter = {
        sinceMs,
        resolve,
        timer: setTimeout(() => this.settle(threadId, waiter, false), timeoutMs),
      };
      waiter.timer.unref?.();
      const set = this.waiters.get(threadId) ?? new Set<Waiter>();
      set.add(waiter);
      this.waiters.set(threadId, set);
    });
  }

  private settle(threadId: string, waiter: Waiter, seen: boolean): void {
    clearTimeout(waiter.timer);
    const set = this.waiters.get(threadId);
    set?.delete(waiter);
    if (set?.size === 0) this.waiters.delete(threadId);
    waiter.resolve(seen);
  }
}
