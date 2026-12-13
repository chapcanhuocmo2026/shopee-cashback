import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { AppError } from "./errors.js";

/**
 * Noi luu mat khau admin DA DOI (2026-11-01) - trong production la 1 dong trong bang `settings`
 * (LedgerStore.adminPasswordStorage()). Tach interface de core/adminAuth khong phu thuoc SQLite.
 */
export interface AdminPasswordStorage {
  read(): string | null;
  write(value: string): void;
  clear(): void;
}

/** Do dai toi thieu cua mat khau MOI (mat khau env cu ngan hon van dang nhap duoc, chi khong dat lai duoc). */
export const ADMIN_PASSWORD_MIN_LENGTH = 8;

export class AdminPasswordChangeError extends AppError {
  /** true = sai mat khau hien tai (route tra 401), false = mat khau moi khong hop le (422). */
  readonly wrongCurrentPassword: boolean;

  constructor(userMessage: string, wrongCurrentPassword = false) {
    super("ADMIN_PASSWORD_CHANGE_REJECTED", userMessage);
    this.name = "AdminPasswordChangeError";
    this.wrongCurrentPassword = wrongCurrentPassword;
  }
}

/**
 * Ban ghi trong storage. `env` = ban bam cua ADMIN_PASSWORD LUC DOI: khi chu bot doi bien
 * ADMIN_PASSWORD tren Railway thi `env` khong con khop -> ban ghi bi bo va mat khau env moi co
 * hieu luc. Day la duong KHOI PHUC DUY NHAT khi quen mat khau da doi, va lam duoc ma khong can code
 * (nguoi van hanh duoc ban giao khong chay duoc CLI) - dung bo truong nay.
 */
interface StoredAdminPassword {
  v: 1;
  hash: string;
  env: string;
}

const SCRYPT_KEYLEN = 64;

// Export (2026-11-17) de mat khau doi tac dung CUNG ham bam - xem partnerAuth.ts.
export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const key = scryptSync(password, salt, SCRYPT_KEYLEN);
  return `scrypt$${salt.toString("hex")}$${key.toString("hex")}`;
}

export function verifyPassword(password: string, encoded: string): boolean {
  const [scheme, saltHex, keyHex] = encoded.split("$");
  if (scheme !== "scrypt" || !saltHex || !keyHex) return false;
  const expected = Buffer.from(keyHex, "hex");
  if (expected.length !== SCRYPT_KEYLEN) return false;
  const actual = scryptSync(password, Buffer.from(saltHex, "hex"), SCRYPT_KEYLEN);
  return timingSafeEqual(actual, expected);
}

/** So sanh mat khau env bang thoi gian hang so (khong lo do dai/tien to qua thoi gian phan hoi). */
function equalsConstantTime(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function parseStored(raw: string | null): StoredAdminPassword | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredAdminPassword>;
    if (parsed.v === 1 && typeof parsed.hash === "string" && typeof parsed.env === "string") {
      return parsed as StoredAdminPassword;
    }
  } catch {
    // ban ghi hong -> coi nhu chua doi, lui ve ADMIN_PASSWORD (khong khoa admin ra ngoai)
  }
  return null;
}

/**
 * Phien admin het han sau dung 7 NGAY ke tu luc dang nhap, co dinh, khong gia han khi dung. Lich su: 2026-11-16
 * dat 24 gio (chu bot: "hay bi out qua"), 2026-11-30 chu bot nang len 7 ngay. Hang nay dieu khien CA han phien o
 * server LAN Max-Age cua cookie - doi o day la doi ca hai.
 */
export const ADMIN_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Noi luu phien admin (2026-11-16). Ban LedgerStore ghi vao DB nen deploy/restart KHONG con dang xuat admin
 * (truoc do phien nam trong bo nho - moi lan push main la mot lan bi out). Chi luu BAN BAM sha256 cua token:
 * lo file DB cung khong dung lai duoc phien.
 */
export interface AdminSessionPersistence {
  add(tokenHash: string, expiresAt: string): void;
  isActive(tokenHash: string, nowIso: string): boolean;
  remove(tokenHash: string): void;
  clear(): void;
  pruneExpired(nowIso: string): void;
  /** Ban bam (scrypt, co salt) cua ADMIN_PASSWORD luc cac phien dang luu duoc tao. */
  readEnvFingerprint(): string | null;
  writeEnvFingerprint(value: string): void;
}

/** Ban trong bo nho - dung khi khong truyen persistence (test, script). */
export class InMemoryAdminSessions implements AdminSessionPersistence {
  private readonly sessions = new Map<string, string>();
  private fingerprint: string | null = null;
  add(tokenHash: string, expiresAt: string): void {
    this.sessions.set(tokenHash, expiresAt);
  }
  isActive(tokenHash: string, nowIso: string): boolean {
    const expiresAt = this.sessions.get(tokenHash);
    return expiresAt !== undefined && expiresAt > nowIso;
  }
  remove(tokenHash: string): void {
    this.sessions.delete(tokenHash);
  }
  clear(): void {
    this.sessions.clear();
  }
  pruneExpired(nowIso: string): void {
    for (const [hash, expiresAt] of this.sessions) if (expiresAt <= nowIso) this.sessions.delete(hash);
  }
  readEnvFingerprint(): string | null {
    return this.fingerprint;
  }
  writeEnvFingerprint(value: string): void {
    this.fingerprint = value;
  }
}

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Session admin toi gian: 1 tai khoan, token ngau nhien. Tu 2026-11-16 phien het han sau ADMIN_SESSION_TTL_MS (7 ngay tu 2026-11-30) va duoc LUU
 * (xem AdminSessionPersistence) nen song qua deploy.
 *
 * Mat khau: mac dinh la ADMIN_PASSWORD (env). Tu 2026-11-01 admin doi duoc mat khau ngay o man dang
 * nhap - ban BAM (scrypt) luu vao `storage` va DE LEN env, giong moi setting khac (DB de default).
 * ADMIN_PASSWORD rong van la cong tac tat han /admin, ke ca khi DB dang co mat khau da doi.
 */
export class AdminSessionStore {
  constructor(
    private readonly envPassword: string,
    private readonly storage?: AdminPasswordStorage,
    private readonly sessions: AdminSessionPersistence = new InMemoryAdminSessions(),
    private readonly now: () => Date = () => new Date()
  ) {
    this.sessions.pruneExpired(this.now().toISOString());
    // Doi ADMIN_PASSWORD tren Railway la cach reset khi lo/quen mat khau: phien cu (luu trong DB) KHONG duoc song
    // sot qua viec do. Truoc day restart tu xoa sach phien nen khong can chot nay.
    // Ban trong bo nho luc nao cung rong luc khoi tao nen bo qua (scrypt ~50ms, test tao hang tram store).
    if (this.sessions instanceof InMemoryAdminSessions) return;
    const fingerprint = this.sessions.readEnvFingerprint();
    if (fingerprint === null || !verifyPassword(this.envPassword, fingerprint)) {
      this.sessions.clear();
      this.sessions.writeEnvFingerprint(hashPassword(this.envPassword));
    }
  }

  /** Tra ve token moi neu dung mat khau, null neu sai hoac chua cau hinh ADMIN_PASSWORD. */
  login(password: string): string | null {
    if (!this.matchesCurrentPassword(password)) {
      return null;
    }
    const token = randomBytes(32).toString("hex");
    const now = this.now();
    this.sessions.pruneExpired(now.toISOString());
    this.sessions.add(hashSessionToken(token), new Date(now.getTime() + ADMIN_SESSION_TTL_MS).toISOString());
    return token;
  }

  isValid(token: string | null | undefined): boolean {
    if (typeof token !== "string" || token === "" || this.envPassword === "") return false;
    return this.sessions.isActive(hashSessionToken(token), this.now().toISOString());
  }

  logout(token: string | null | undefined): void {
    if (typeof token === "string") {
      this.sessions.remove(hashSessionToken(token));
    }
  }

  /**
   * Doi mat khau. Thanh cong thi DANG XUAT MOI PHIEN dang mo (ai dang giu phien bang mat khau cu -
   * vd may cua nguoi van hanh cu - khong duoc o lai). Nem AdminPasswordChangeError khi bi tu choi,
   * luc do khong doi gi ca.
   */
  changePassword(currentPassword: string, newPassword: string, confirmPassword: string): void {
    if (!this.storage || this.envPassword === "") {
      throw new AdminPasswordChangeError("Instance này chưa bật đăng nhập admin (thiếu ADMIN_PASSWORD).");
    }
    if (!this.matchesCurrentPassword(currentPassword)) {
      throw new AdminPasswordChangeError("Mật khẩu hiện tại không đúng.", true);
    }
    if (newPassword.trim() === "") {
      throw new AdminPasswordChangeError("Mật khẩu mới không được chỉ gồm khoảng trắng.");
    }
    if (newPassword.length < ADMIN_PASSWORD_MIN_LENGTH) {
      throw new AdminPasswordChangeError(`Mật khẩu mới phải có ít nhất ${ADMIN_PASSWORD_MIN_LENGTH} ký tự.`);
    }
    if (newPassword !== confirmPassword) {
      throw new AdminPasswordChangeError("Nhập lại mật khẩu mới không khớp.");
    }
    if (newPassword === currentPassword) {
      throw new AdminPasswordChangeError("Mật khẩu mới phải khác mật khẩu hiện tại.");
    }

    const record: StoredAdminPassword = {
      v: 1,
      hash: hashPassword(newPassword),
      env: hashPassword(this.envPassword),
    };
    this.storage.write(JSON.stringify(record));
    this.sessions.clear();
  }

  private matchesCurrentPassword(password: string): boolean {
    if (this.envPassword === "") return false;
    const stored = this.activeStoredPassword();
    return stored ? verifyPassword(password, stored.hash) : equalsConstantTime(password, this.envPassword);
  }

  /** Ban ghi DB con hieu luc, hoac null. ADMIN_PASSWORD da bi doi tren env -> xoa ban ghi (reset). */
  private activeStoredPassword(): StoredAdminPassword | null {
    if (!this.storage) return null;
    const stored = parseStored(this.storage.read());
    if (!stored) return null;
    if (!verifyPassword(this.envPassword, stored.env)) {
      console.warn("[admin-auth] ADMIN_PASSWORD tren env da doi - bo mat khau admin da doi trong DB, dung lai mat khau env.");
      this.storage.clear();
      return null;
    }
    return stored;
  }
}
