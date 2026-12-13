/**
 * Phan loai loi Zalo tra ve khi gui DM (tach khoi bot.ts 2026-12-05 de accountPool.ts dung chung).
 *
 * Hai loai loi KHAC HAN nhau ve cach xu ly:
 *  - TAI KHOAN BOT bi Zalo cam nhan nguoi la (ma 120, "Zalo: Bạn đang bị cấm nhắn tin cho người lạ.") - do
 *    PHIA BOT. Tai khoan khac (tro li) van gui duoc -> pool chuyen con.
 *  - NGUOI NHAN chan tin tu nguoi la (ma 122, 127) - do PHIA KHACH, tai khoan nao nhan cung bi chan ->
 *    khong chuyen con, chao bu trong group (xem greetBlockedUserInGroup).
 *
 * Bai hoc 2026-10-01: Zalo dung NHIEU bien the cau chu cho cung mot tinh huong -> **nhan dien theo MA SO
 * truoc**, roi moi lui ve danh sach cum tu da biet. Cau cua ma 120 CUNG chua "người lạ" nen phai xet "bi
 * cam" TRUOC "nguoi nhan chan" (khong thi bot chao bu trong group noi "ban dang chan tin nhan cua em" voi
 * nguoi khong chan gi).
 */

/** Ma error_code khi TAI KHOAN BOT bi cam nhan nguoi la (log that instance A 04-05/12/2026). */
export const ACCOUNT_RESTRICTED_ERROR_CODE = 120;

/**
 * Ma khi NGUOI NHAN chan tin tu nguoi la: 127 "Không thể nhận tin nhắn từ bạn." (2026-10-01) va 122 "Bạn chưa
 * thể gửi tin nhắn đến người này vì người này chặn không nhận tin nhắn từ người lạ." (2026-12-04).
 */
export const STRANGER_BLOCKED_ERROR_CODES: ReadonlySet<number> = new Set([122, 127]);

/**
 * Cum tu da quan sat duoc trong thong bao "nguoi nhan chan". Chi bat cum chi RO phia nguoi nhan khong nhan
 * duoc tin: "chan" khong thoi con trung ca case user chan han bot, luc do gui loi moi ket ban chi la lam phien.
 */
const STRANGER_BLOCKED_PHRASES = ["người lạ", "không thể nhận tin nhắn"];

const ACCOUNT_RESTRICTED_PHRASES = ["bị cấm nhắn tin"];

/** `code` cua ZaloApiError - chi co khi Zalo CO tra loi va tu choi; loi mang/timeout khong co field nay. */
export function zaloErrorCode(err: unknown): number | null {
  const raw = (err as { code?: unknown } | null)?.code;
  return typeof raw === "number" ? raw : null;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Tai khoan BOT bi Zalo cam nhan nguoi la (ma 120 hoac cau "bị cấm nhắn tin"). */
export function isAccountRestrictedError(message: string, code: number | null): boolean {
  if (code === ACCOUNT_RESTRICTED_ERROR_CODE) return true;
  const normalized = message.normalize("NFC").toLowerCase();
  return ACCOUNT_RESTRICTED_PHRASES.some((phrase) => normalized.includes(phrase));
}

/**
 * NGUOI NHAN khong nhan tin tu nguoi chua ket ban. Loi mang/timeout khong mang `code` va khong chua cum nao
 * -> false, giu hanh vi im lang (noi "ban dang chan tin cua em" khi that ra la loi mang con te hon).
 */
export function isStrangerBlockedError(message: string, code: number | null): boolean {
  if (isAccountRestrictedError(message, code)) return false;
  if (code !== null && STRANGER_BLOCKED_ERROR_CODES.has(code)) return true;
  const normalized = message.normalize("NFC").toLowerCase();
  return STRANGER_BLOCKED_PHRASES.some((phrase) => normalized.includes(phrase));
}

/** Ban nhan thang loi do sendDirectMessage nem ra - dung cho vong gui tin hang loat (index.ts). */
export function isZaloStrangerBlockedError(err: unknown): boolean {
  return isStrangerBlockedError(errorMessage(err), zaloErrorCode(err));
}

/** Loi gui DM do TAI KHOAN BOT bi cam nhan nguoi la. Dung cho pool (chuyen con) va vong gui hang loat (tu dung). */
export function isZaloAccountRestrictedError(err: unknown): boolean {
  return isAccountRestrictedError(errorMessage(err), zaloErrorCode(err));
}
