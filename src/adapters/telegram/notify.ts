import type { OutgoingNotification } from "../../core/notification.js";

/**
 * Gui thong bao cho khach Telegram (tin bao don moi, "don ve", rut tien...) - 2026-12-13.
 *
 * - Co anh: chu nam o chu thich anh. Telegram gioi han chu thich TELEGRAM_CAPTION_MAX_LENGTH ky tu -> chu dai hon
 *   thi gui anh khong chu thich roi gui chu rieng (khong cat chu).
 * - Gui anh loi (anh bi tu choi, loi mang...) -> gui lai CHI CHU: tin bao tien khong duoc mat chi vi anh.
 * - Khach da chan bot (403) -> nem loi luon, khong gui lai (chac chan cung bi chan).
 */
export const TELEGRAM_CAPTION_MAX_LENGTH = 1024;

/** Phan cua `bot.telegram` (telegraf) duoc dung o day - test thay bang ban gia. */
export interface TelegramSender {
  sendPhoto(chatId: string, photo: { source: Buffer }, extra?: { caption?: string }): Promise<unknown>;
  sendMessage(chatId: string, text: string): Promise<unknown>;
}

function telegramErrorCode(err: unknown): number | null {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === "number" ? code : null;
}

export async function sendTelegramNotification(
  telegram: TelegramSender,
  chatId: string,
  notification: OutgoingNotification
): Promise<void> {
  if (!notification.image) {
    await telegram.sendMessage(chatId, notification.text);
    return;
  }
  const captionFits = notification.text.length <= TELEGRAM_CAPTION_MAX_LENGTH;
  try {
    await telegram.sendPhoto(
      chatId,
      { source: notification.image.data },
      captionFits ? { caption: notification.text } : {}
    );
  } catch (err) {
    if (telegramErrorCode(err) === 403) throw err;
    console.warn(`[telegram] gui anh toi ${chatId} that bai, gui lai chi chu:`, (err as Error).message);
    await telegram.sendMessage(chatId, notification.text);
    return;
  }
  if (!captionFits) await telegram.sendMessage(chatId, notification.text);
}
