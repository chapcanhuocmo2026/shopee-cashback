/**
 * Dinh tuyen thong bao cho CHU BOT (khac notifyUser - gui cho nguoi dung cuoi): Zalo DM toi
 * ADMIN_ZALO_USER_ID, khong co thi chi log.
 *
 * Lich su: 2026-09-10 tach file nay ra de instance Zalo-only khong mat thong bao "co yeu cau rut
 * tien moi" (luc do uu tien Telegram, rot xuong Zalo DM). 2026-11-12 (yeu cau chu bot) BO HAN
 * Telegram: moi thong bao admin (rut tien, FAQ bot khong tu tra loi, loi provider, canh bao TikTok)
 * di Zalo; ADMIN_TELEGRAM_CHAT_ID da bi xoa khoi env.ts.
 *
 * KHONG import zca-js o day - caller (src/index.ts) tu dong goi bot that thanh ham
 * (message) => Promise<void>, giu file nay sach khoi moi phu thuoc platform.
 */
export interface AdminNotifierOptions {
  /**
   * Tra ve ham gui Zalo DM neu gui duoc (zaloBot dang song VA co ADMIN_ZALO_USER_ID), null neu chua.
   * Duoc goi LAI moi lan notifyAdmin chay - khong phai 1 lan luc tao notifier - vi trong
   * src/index.ts zaloBot duoc gan SAU khi notifier da duoc tao (createServer can tham chieu
   * notifyAdmin truoc khi bot khoi dong xong).
   */
  resolveZaloSender: () => ((message: string) => Promise<void>) | null;
  /** Goi khi khong gui duoc. Mac dinh console.warn. */
  logUnavailable?: (message: string) => void;
}

const defaultLogUnavailable = (message: string): void => {
  console.warn(
    "[admin-notify] khong the gui thong bao (Zalo adapter chua chay, hoac thieu ADMIN_ZALO_USER_ID):",
    message
  );
};

/** Tao ham notifyAdmin(message). Loi gui duoc NEM RA cho caller xu ly (moi call site da co .catch() rieng). */
export function createAdminNotifier(options: AdminNotifierOptions): (message: string) => Promise<void> {
  const logUnavailable = options.logUnavailable ?? defaultLogUnavailable;

  return async (message: string): Promise<void> => {
    const sendZalo = options.resolveZaloSender();
    if (sendZalo) {
      await sendZalo(message);
      return;
    }
    logUnavailable(message);
  };
}
