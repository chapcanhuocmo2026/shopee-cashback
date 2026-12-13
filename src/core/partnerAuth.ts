import { randomBytes } from "node:crypto";
import { ADMIN_PASSWORD_MIN_LENGTH, hashPassword, hashSessionToken, verifyPassword } from "./adminAuth.js";
import { PartnerPasswordError } from "./errors.js";
import type { PartnerStore } from "./partnerStore.js";

/**
 * Dang nhap trang doi tac /doi-tac (2026-11-17). TACH HAN khoi admin: bang phien rieng (partner_sessions), cookie
 * rieng, rate limiter rieng - phien doi tac khong bao gio mo duoc /admin/*. Cung han 24 gio co dinh + cung ham bam
 * voi admin (adminAuth.ts). Doi tac da "ngung hop tac" VAN dang nhap duoc (chi xem).
 */
export const PARTNER_SESSION_TTL_MS = 24 * 60 * 60 * 1000;

/** null = hop le, khong thi la cau loi hien cho nguoi dung. */
export function validatePartnerPassword(password: string): string | null {
  if (password.trim() === "") return "Mật khẩu không được chỉ gồm khoảng trắng.";
  if (password.length < ADMIN_PASSWORD_MIN_LENGTH) return `Mật khẩu phải có ít nhất ${ADMIN_PASSWORD_MIN_LENGTH} ký tự.`;
  return null;
}

export class PartnerAuth {
  constructor(
    private readonly store: PartnerStore,
    private readonly now: () => Date = () => new Date()
  ) {}

  login(username: string, password: string): { token: string; partnerId: string } | null {
    const cred = this.store.findCredentials(username);
    if (!cred || !verifyPassword(password, cred.passwordHash)) return null;
    const token = randomBytes(32).toString("hex");
    const now = this.now();
    this.store.pruneSessions(now.toISOString());
    this.store.addSession(
      hashSessionToken(token),
      cred.partner.id,
      new Date(now.getTime() + PARTNER_SESSION_TTL_MS).toISOString()
    );
    return { token, partnerId: cred.partner.id };
  }

  partnerIdFor(token: string | null | undefined): string | null {
    if (typeof token !== "string" || token === "") return null;
    return this.store.sessionPartnerId(hashSessionToken(token), this.now().toISOString());
  }

  logout(token: string | null | undefined): void {
    if (typeof token === "string" && token !== "") this.store.removeSession(hashSessionToken(token));
  }

  /** Doi tac tu doi. Thanh cong thi DANG XUAT MOI PHIEN (giong admin). */
  changePassword(partnerId: string, current: string, next: string, confirm: string): void {
    const hash = this.store.getPasswordHash(partnerId);
    if (!hash || !verifyPassword(current, hash)) throw new PartnerPasswordError("Mật khẩu hiện tại không đúng.", true);
    const invalid = validatePartnerPassword(next);
    if (invalid) throw new PartnerPasswordError(invalid);
    if (next !== confirm) throw new PartnerPasswordError("Nhập lại mật khẩu mới không khớp.");
    if (next === current) throw new PartnerPasswordError("Mật khẩu mới phải khác mật khẩu hiện tại.");
    this.store.setPasswordHash(partnerId, hashPassword(next));
    this.store.clearSessions(partnerId);
  }

  /** Admin dat lai (quen mat khau): khong can mat khau cu, van dang xuat moi phien dang mo. */
  resetPassword(partnerId: string, next: string): void {
    const invalid = validatePartnerPassword(next);
    if (invalid) throw new PartnerPasswordError(invalid);
    this.store.setPasswordHash(partnerId, hashPassword(next));
    this.store.clearSessions(partnerId);
  }
}
