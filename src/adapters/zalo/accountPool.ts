import { resolve as resolvePath } from "node:path";
import { AlertThrottle } from "../../core/alertThrottle.js";
import type { OutgoingNotification } from "../../core/notification.js";
import type { RichSpan } from "../shared/richText.js";
import { isZaloAccountRestrictedError } from "./zaloErrors.js";

/**
 * Nhom tai khoan Zalo chay chung 1 process: bot chinh + cac tai khoan tro li du phong (2026-12-05, chu bot).
 * Spec: docs/superpowers/specs/2026-12-05-zalo-tro-li-du-phong-design.md
 *
 * Ly do ton tai: 04/12/2026 Zalo cam bot chinh nhan tin cho nguoi la (ma 120) sau dot gui hang loat -> moi DM
 * chu dong (chao mung, xemhh, bao don) toi khach moi deu khong toi. Pool lo 3 viec:
 *  1. CHON CON CAM GROUP: chi 1 tai khoan xu ly tin group + group_event, de 1 tin khong bao gio duoc 2-3 bot
 *     cung tra loi. Bi cam nhan nguoi la KHONG anh huong viec cam group.
 *  2. GIANH TIN GROUP theo `groupId:uidFrom:cliMsgId` - lop chong trung thu hai (luc doi con cam group).
 *  3. GUI DM CHU DONG CO CHUYEN CON: chi khi loi "bi cam" (ma 120). Lenh cam tinh theo TUNG NGUOI NHAN (chu
 *     bot quan sat: da chat qua lai thi van gui duoc) nen KHONG co trang thai "tai khoan dang nghi" - moi lan
 *     gui deu thu lai theo thu tu.
 *
 * Tra loi DM khach nhan toi KHONG di qua day: khach nhan bot nao thi bot do tra loi (bot.ts).
 */

/**
 * Con cam group mat ket noi bao lau thi con ke tiep len thay. 0 tu 2026-12-07 (chu bot: cho 2 phut la mat nhieu don;
 * moi tro li deu la pho nhom nen xoa tin/kick van chay). Doi con luc Ad reconnect ~10s la co chu dich.
 */
export const LEADER_DOWN_GRACE_MS = 0;
/** So uid moi lan goi encrypt/decrypt theo lo khi doi san uid (prewarmUidMap). */
export const UID_PREWARM_BATCH_SIZE = 100;
/** uid doi san that bai thi bao lau moi thu lai (khach roi group, Zalo tu choi...) - khong goi lai moi vong. */
export const UID_PREWARM_RETRY_MS = 6 * 60 * 60_000;
/** Giu khoa gianh tin group bao lau. */
export const GROUP_CLAIM_TTL_MS = 10 * 60_000;
/** Tran so khoa trong bo nho (group dong + nhieu tin) - qua tran thi don khoa het han, roi khoa cu nhat. */
export const GROUP_CLAIM_MAX_KEYS = 5_000;
/** Bao admin "tai khoan X bi cam" toi da 1 lan moi cua so nay cho moi tai khoan - khong thi moi khach moi = 1 tin. */
export const RESTRICTED_ALERT_WINDOW_MS = 6 * 60 * 60_000;

/** Nhung gi pool can tu 1 tai khoan. ZaloGroupBot cai dat; test dung ban gia. */
export interface PoolMember {
  /** Ten dung trong log va tin bao admin ("Bot chính", "Trợ lí 1"...). */
  readonly label: string;
  /** true = tai khoan tro li (khong phai bot chinh). Dung cho `helpersIfAny`. */
  readonly isHelper?: boolean;
  isLoggedIn(): boolean;
  /** uid Zalo cua tai khoan; null khi chua dang nhap. */
  ownUid(): string | null;
  /** Thoi diem bat dau mat ket noi (ms); null = dang ket noi. */
  connectionDownSince(): number | null;
  /** Gui DM bang CHINH tai khoan nay (qua sendTrackedDirect cua no). Nem loi neu chua dang nhap. */
  sendDirectMessage(userId: string, notification: OutgoingNotification, spans?: RichSpan[]): Promise<void>;
  /**
   * uid THEO GOC NHIN tai khoan nay -> "ID chung" (globalId) cua nguoi do. Zalo cap moi nguoi 1 uid KHAC NHAU cho moi
   * tai khoan nhin (do that 2026-12-05) - xem toLocalUid. Vang mat (test cu) = pool khong doi uid.
   */
  encryptGlobalId?(uid: string): Promise<string>;
  /** ID chung -> uid theo goc nhin tai khoan nay. CANH BAO: Zalo tra so RAC (khong bao loi) khi dua nham loai ID. */
  decryptGlobalId?(globalId: string): Promise<string>;
  /** Ban theo lo (1 lenh Zalo cho ca mang): uid -> ID chung. Thieu thi pool goi tung cai. */
  encryptGlobalIds?(uids: string[]): Promise<Record<string, string>>;
  /** Ban theo lo: ID chung -> uid theo tai khoan nay. */
  decryptGlobalIds?(globalIds: string[]): Promise<Record<string, string>>;
  /**
   * Cho "tieng vong" cua tin DM tai khoan nay vua gui toi `threadId` (uid theo goc nhin tai khoan nay) - xem
   * dmEchoWatcher.ts. Vang mat = pool khong kiem duoc, chi gui.
   */
  waitForDmEcho?(threadId: string, sinceMs: number, timeoutMs: number): Promise<DmEchoStatus>;
}

/**
 * seen = Zalo da luu tin (tieng vong ve listener); missing = listener dang ket noi suot luc cho ma khong thay;
 * unknown = listener mat ket noi luc gui/luc cho - khong ket luan duoc, KHONG gui lai (gui lai co the trung).
 */
export type DmEchoStatus = "seen" | "missing" | "unknown";

/** Mot tin rieng Zalo nhan lenh nhung khong thay tieng vong (2026-12-11) - va pool da lam gi voi no. */
export interface DeliveryIssue {
  /** uid theo goc nhin bot chinh. */
  userId: string;
  /** Tai khoan da gui lan dau (khong co tieng vong). */
  sentBy: string;
  outcome: "resent-confirmed" | "resent-unconfirmed" | "resend-failed" | "no-fallback";
  /** Tai khoan gui lai (khong co khi outcome = no-fallback). */
  fallbackBy?: string;
  error?: string;
}

export interface VerifiedSendOptions {
  echoTimeoutMs: number;
  /** Goi khi tin dau khong co tieng vong (sau khi da thu gui lai). Khong goi khi moi viec binh thuong. */
  onIssue: (issue: DeliveryIssue) => void;
  /**
   * Ket qua tieng vong cua LAN GUI DAU, goi cho MOI tin ke ca "seen" (2026-12-13, thu nghiem A/B tin bao khong link -
   * xem core/notifyLinkExperiment.ts). Khong goi khi tai khoan khong biet cho tieng vong.
   */
  onFirstEcho?: (result: { status: DmEchoStatus; sentBy: string }) => void;
}

/** Cho tieng vong toi da bao lau. Tieng vong binh thuong ve trong vai giay. */
export const DM_ECHO_TIMEOUT_MS = 30_000;

/** Ket qua 1 lan doi san uid cho 1 tai khoan. */
export interface UidPrewarmResult {
  translated: number;
  failed: number;
  cached: number;
}

export interface DmAffinityStore {
  getZaloDmAffinity(userId: string): string | null;
  setZaloDmAffinity(userId: string, accountUid: string): void;
  /** Ban doi uid da xac minh (bang zalo_uid_map). Vang mat = chi nho trong bo nho. */
  getZaloLocalUid?(accountUid: string, canonicalUid: string): string | null;
  getZaloCanonicalUid?(accountUid: string, localUid: string): string | null;
  setZaloUidMapping?(accountUid: string, canonicalUid: string, localUid: string): void;
}

/** Khong doi duoc uid giua 2 tai khoan (bot chinh mat ket noi, Zalo tu choi, hoac ket qua khong qua kiem tra nguoc). */
export class ZaloUidTranslationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ZaloUidTranslationError";
  }
}

/** Chon nhom tai khoan duoc dung. */
export interface PoolAccountScope {
  /**
   * Chi dung tai khoan TRO LI neu pool co it nhat 1 tro li; pool khong co tro li thi dung moi tai khoan nhu cu
   * (2026-12-05, chu bot: tin hang loat/marketing chi gui bang tro li, bot chinh chi lo tra loi link/tin nhan
   * cua khach; instance khong cau hinh tro li van gui bang bot chinh). Tro li co nhung dang mat ket noi het thi
   * KHONG rot sang bot chinh.
   */
  helpersIfAny?: boolean;
}

export interface PoolSendOptions<M> extends PoolAccountScope {
  spans?: RichSpan[];
  /**
   * Chay voi DUNG tai khoan sap gui, ngay truoc khi gui (vd loi moi ket ban tu chinh tai khoan se DM nguoi moi
   * join). Loi o day chi log, khong chan DM.
   */
  beforeSend?: (member: M, targetUid: string) => Promise<void>;
}

export interface ZaloAccountPoolOptions {
  store: DmAffinityStore;
  notifyAdmin?: (text: string) => Promise<void>;
  /** Mac dinh: AlertThrottle(RESTRICTED_ALERT_WINDOW_MS). */
  alertThrottle?: AlertThrottle;
  /** Dong ho - test truyen ban gia. */
  now?: () => number;
  /**
   * Luu uid cac tai khoan trong pool qua cac lan khoi dong: luc khoi dong bot chinh dong bo roster group ngay sau
   * khi dang nhap, co the TRUOC khi tro li dang nhap xong - khong co uid da luu thi tro li bi ghi nhu khach.
   */
  persistedUids?: { load(): string[]; save(uids: string[]): void };
}

export class ZaloAccountPool<M extends PoolMember = PoolMember> {
  private readonly members: M[] = [];
  private readonly groupClaims = new Map<string, number>();
  /** uid cua moi tai khoan trong pool TUNG thay (nho ca khi tai khoan dang reconnect, ownUid() tam null). */
  private readonly knownMemberUids = new Set<string>();
  private readonly alertThrottle: AlertThrottle;
  private readonly now: () => number;

  constructor(private readonly options: ZaloAccountPoolOptions) {
    this.alertThrottle = options.alertThrottle ?? new AlertThrottle(RESTRICTED_ALERT_WINDOW_MS);
    this.now = options.now ?? Date.now;
    for (const uid of options.persistedUids?.load() ?? []) this.knownMemberUids.add(uid);
  }

  /** Thu tu them vao = thu tu uu tien (bot chinh truoc). */
  add(member: M): void {
    if (!this.members.includes(member)) this.members.push(member);
  }

  /**
   * Con cam group: con DAU TIEN theo thu tu uu tien dang ket noi, hoac mat ket noi chua qua LEADER_DOWN_GRACE_MS.
   * null = moi con deu mat ket noi qua lau.
   */
  groupLeader(nowMs: number = this.now()): M | null {
    for (const member of this.members) {
      const downSince = member.connectionDownSince();
      if (downSince === null || (LEADER_DOWN_GRACE_MS > 0 && nowMs - downSince < LEADER_DOWN_GRACE_MS)) return member;
    }
    return null;
  }

  isGroupLeader(member: M, nowMs: number = this.now()): boolean {
    return this.groupLeader(nowMs) === member;
  }

  /** true = tai khoan goi ham nay duoc xu ly tin group nay; chi lan gianh dau tien trong GROUP_CLAIM_TTL_MS thang. */
  claimGroupMessage(key: string, nowMs: number = this.now()): boolean {
    const expiresAt = this.groupClaims.get(key);
    if (expiresAt !== undefined && expiresAt > nowMs) return false;
    this.groupClaims.delete(key);
    if (this.groupClaims.size >= GROUP_CLAIM_MAX_KEYS) this.pruneGroupClaims(nowMs);
    this.groupClaims.set(key, nowMs + GROUP_CLAIM_TTL_MS);
    return true;
  }

  private pruneGroupClaims(nowMs: number): void {
    for (const [key, expiresAt] of this.groupClaims) {
      if (expiresAt <= nowMs) this.groupClaims.delete(key);
    }
    // Map giu thu tu chen -> khoa dau tien la khoa cu nhat.
    while (this.groupClaims.size >= GROUP_CLAIM_MAX_KEYS) {
      const oldest = this.groupClaims.keys().next().value;
      if (oldest === undefined) break;
      this.groupClaims.delete(oldest);
    }
  }

  /**
   * uid cua cac tai khoan trong pool (dang dang nhap + da tung thay). Chu bot 2026-12-05: cac bot KHONG BAO GIO
   * tu dong tra loi / nhan tin cho nhau - dung de bo qua tin cua nhau va loai nhau khoi roster/tin hang loat.
   */
  memberUids(): ReadonlySet<string> {
    let changed = false;
    for (const member of this.members) {
      const uid = member.ownUid();
      if (uid !== null && !this.knownMemberUids.has(uid)) {
        this.knownMemberUids.add(uid);
        changed = true;
      }
    }
    if (changed) this.options.persistedUids?.save([...this.knownMemberUids]);
    return this.knownMemberUids;
  }

  /** uid nay la 1 tai khoan trong pool (vd tin cua tro li trong group) - bot khong bao gio xu ly tin cua nhau. */
  isMemberUid(uid: string): boolean {
    return this.memberUids().has(uid);
  }

  /** Khach vua nhan DM toi `member` (ke ca tin khong co chu) -> tin chu dong ve sau di bang tai khoan nay. */
  recordInboundDm(userId: string, member: M): void {
    const uid = member.ownUid();
    if (uid !== null) this.options.store.setZaloDmAffinity(userId, uid);
  }

  /**
   * Bot chinh = tai khoan khong phai tro li dau tien. uid "chuan" cua he thong (ledger, tin hang loat, affinity,
   * ADMIN_ZALO_USER_ID) la uid THEO GOC NHIN bot chinh.
   */
  private primary(): M | undefined {
    return this.members.find((member) => member.isHelper !== true);
  }

  /** true = member nhin khach bang uid khac bot chinh -> phai doi uid truoc khi gui / sau khi nhan. */
  private needsTranslation(member: M): boolean {
    const primary = this.primary();
    return (
      primary !== undefined &&
      member !== primary &&
      typeof member.encryptGlobalId === "function" &&
      typeof member.decryptGlobalId === "function" &&
      typeof primary.encryptGlobalId === "function" &&
      typeof primary.decryptGlobalId === "function"
    );
  }

  /** `${accountUid}|${canonical}` -> local, va nguoc lai - nho trong process ngoai bang DB. */
  private readonly localByCanonical = new Map<string, string>();
  private readonly canonicalByLocal = new Map<string, string>();

  private rememberMapping(accountUid: string, canonical: string, local: string): void {
    this.localByCanonical.set(`${accountUid}|${canonical}`, local);
    this.canonicalByLocal.set(`${accountUid}|${local}`, canonical);
    this.options.store.setZaloUidMapping?.(accountUid, canonical, local);
  }

  /**
   * uid chuan (theo bot chinh) -> uid theo goc nhin `member`. Bot chinh: tra nguyen. Cach doi (do that 2026-12-05 qua
   * /admin/api/zalo/uid-probe): bot chinh encryptGlobalId(uid) -> ID chung; member decryptGlobalId(ID chung) -> uid
   * cua member. Bat buoc KIEM TRA NGUOC (member encrypt lai phai ra dung ID chung) vi decrypt sai loai ID tra so rac.
   */
  async toLocalUid(member: M, canonicalUid: string): Promise<string> {
    if (!this.needsTranslation(member)) return canonicalUid;
    const accountUid = this.accountKey(member);
    const cached =
      this.localByCanonical.get(`${accountUid}|${canonicalUid}`) ??
      this.options.store.getZaloLocalUid?.(accountUid, canonicalUid) ??
      null;
    if (cached !== null) return cached;
    const primary = this.primary()!;
    try {
      const globalId = await primary.encryptGlobalId!(canonicalUid);
      assertGlobalId(globalId);
      const local = await member.decryptGlobalId!(globalId);
      if (!local || (await member.encryptGlobalId!(local)) !== globalId) throw new Error("kiểm tra ngược không khớp");
      this.rememberMapping(accountUid, canonicalUid, local);
      return local;
    } catch (err) {
      throw new ZaloUidTranslationError(
        `"${member.label}" không đổi được ID zalo/${canonicalUid}: ${(err as Error).message}`
      );
    }
  }

  /** Nguoc toLocalUid: uid khach theo goc nhin `member` (tin nhan toi member) -> uid chuan. Cung kiem tra nguoc. */
  async toCanonicalUid(member: M, localUid: string): Promise<string> {
    if (!this.needsTranslation(member)) return localUid;
    const accountUid = this.accountKey(member);
    const cached =
      this.canonicalByLocal.get(`${accountUid}|${localUid}`) ??
      this.options.store.getZaloCanonicalUid?.(accountUid, localUid) ??
      null;
    if (cached !== null) return cached;
    const primary = this.primary()!;
    try {
      const globalId = await member.encryptGlobalId!(localUid);
      assertGlobalId(globalId);
      const canonical = await primary.decryptGlobalId!(globalId);
      if (!canonical || (await primary.encryptGlobalId!(canonical)) !== globalId) {
        throw new Error("kiểm tra ngược không khớp");
      }
      this.rememberMapping(accountUid, canonical, localUid);
      return canonical;
    } catch (err) {
      throw new ZaloUidTranslationError(`"${member.label}" không đổi được ID ${localUid} về ID bot chính: ${(err as Error).message}`);
    }
  }

  /** `${viewerUid}|${subjectUid}` da hoc xong trong process nay - learnMemberViews khong hoi Zalo lai. */
  private readonly learnedViews = new Set<string>();
  /** `${accountUid}|${canonical}` -> luc doi san that bai (khong thu lai truoc UID_PREWARM_RETRY_MS). */
  private readonly prewarmFailures = new Map<string, number>();

  /**
   * Doi SAN uid cua khach sang goc nhin `member` khi bot chinh con dang nhap (2026-12-07): tro li len cam group NGAY
   * khi Ad rot, luc do khong con ai doi uid duoc - chi uid da luu moi dung duoc. Theo lo UID_PREWARM_BATCH_SIZE, moi
   * uid deu KIEM TRA NGUOC truoc khi luu. Khong bao gio nem loi (chay ngam theo gio).
   */
  async prewarmUidMap(member: M, canonicalUids: Iterable<string>): Promise<UidPrewarmResult> {
    const result: UidPrewarmResult = { translated: 0, failed: 0, cached: 0 };
    const primary = this.primary();
    if (!this.needsTranslation(member) || !primary?.isLoggedIn() || !member.isLoggedIn()) return result;
    const accountUid = this.accountKey(member);
    const nowMs = this.now();
    const todo: string[] = [];
    for (const canonical of new Set(canonicalUids)) {
      const key = `${accountUid}|${canonical}`;
      if (this.localByCanonical.has(key)) {
        result.cached += 1;
        continue;
      }
      const stored = this.options.store.getZaloLocalUid?.(accountUid, canonical) ?? null;
      if (stored !== null) {
        this.localByCanonical.set(key, stored);
        this.canonicalByLocal.set(`${accountUid}|${stored}`, canonical);
        result.cached += 1;
        continue;
      }
      const failedAt = this.prewarmFailures.get(key);
      if (failedAt !== undefined && nowMs - failedAt < UID_PREWARM_RETRY_MS) continue;
      todo.push(canonical);
    }
    for (let i = 0; i < todo.length; i += UID_PREWARM_BATCH_SIZE) {
      const chunk = todo.slice(i, i + UID_PREWARM_BATCH_SIZE);
      const globalIds = await encryptMany(primary, chunk);
      const valid = chunk.filter((uid) => isGlobalId(globalIds[uid]));
      const locals = await decryptMany(member, valid.map((uid) => globalIds[uid]!));
      const back = await encryptMany(member, valid.map((uid) => locals[globalIds[uid]!]).filter((v): v is string => !!v));
      for (const canonical of chunk) {
        const globalId = globalIds[canonical];
        const local = globalId === undefined ? undefined : locals[globalId];
        if (local && isGlobalId(globalId) && back[local] === globalId) {
          this.rememberMapping(accountUid, canonical, local);
          this.prewarmFailures.delete(`${accountUid}|${canonical}`);
          result.translated += 1;
        } else {
          this.prewarmFailures.set(`${accountUid}|${canonical}`, nowMs);
          result.failed += 1;
        }
      }
    }
    return result;
  }

  /**
   * Hoc uid cua MOI tai khoan trong pool THEO GOC NHIN tung tai khoan khac (2026-12-07): Ad thay Tro li 1 bang uid khac
   * uid Tro li 1 tu thay minh, nen chi uid "cua chinh no" la khong du de bot khong tra loi nhau / khong ghi nhau vao
   * roster. Moi tai khoan tu ma hoa uid cua minh, tai khoan kia giai ma + kiem tra nguoc - KHONG can bot chinh.
   */
  async learnMemberViews(): Promise<void> {
    let changed = false;
    for (const subject of this.members) {
      const ownUid = subject.ownUid();
      if (ownUid === null || !subject.isLoggedIn() || typeof subject.encryptGlobalId !== "function") continue;
      const viewers = this.members.filter(
        (viewer) => viewer !== subject && viewer.ownUid() !== null && !this.learnedViews.has(`${viewer.ownUid()}|${ownUid}`)
      );
      if (viewers.length === 0) continue;
      let globalId: string;
      try {
        globalId = await subject.encryptGlobalId(ownUid);
        assertGlobalId(globalId);
      } catch {
        continue;
      }
      for (const viewer of viewers) {
        if (!viewer.isLoggedIn()) continue;
        if (typeof viewer.decryptGlobalId !== "function" || typeof viewer.encryptGlobalId !== "function") continue;
        try {
          const local = await viewer.decryptGlobalId(globalId);
          if (!local || (await viewer.encryptGlobalId(local)) !== globalId) continue;
          this.learnedViews.add(`${viewer.ownUid()}|${ownUid}`);
          if (!this.knownMemberUids.has(local)) {
            this.knownMemberUids.add(local);
            changed = true;
          }
        } catch {
          // Lan sau thu lai.
        }
      }
    }
    if (changed) this.options.persistedUids?.save([...this.knownMemberUids]);
  }

  /** member nay nhin khach bang uid khac bot chinh (tro li co ho tro doi uid). */
  translatesFor(member: M): boolean {
    return this.needsTranslation(member);
  }

  /** Khoa bang doi uid: uid cua tai khoan (on dinh qua restart); chua dang nhap thi dung label. */
  private accountKey(member: M): string {
    return member.ownUid() ?? `label:${member.label}`;
  }

  /** Pool co it nhat 1 tai khoan tro li (instance cau hinh ZALO_HELPER_SESSION_PATHS). */
  hasHelpers(): boolean {
    return this.members.some((member) => member.isHelper === true);
  }

  isAnyLoggedIn(scope: PoolAccountScope = {}): boolean {
    return this.scopedMembers(scope).some((member) => member.isLoggedIn());
  }

  private scopedMembers(scope: PoolAccountScope): M[] {
    if (!scope.helpersIfAny) return this.members;
    const helpers = this.members.filter((member) => member.isHelper === true);
    return helpers.length > 0 ? helpers : this.members;
  }

  /**
   * Thu tu thu gui: tai khoan khach dang chat (neu dang dang nhap VA thuoc nhom duoc dung) truoc, roi thu tu uu
   * tien. Bo con chua dang nhap.
   */
  private sendOrder(userId: string, scope: PoolAccountScope): M[] {
    const loggedIn = this.scopedMembers(scope).filter((member) => member.isLoggedIn());
    const affinityUid = this.options.store.getZaloDmAffinity(userId);
    const preferred = affinityUid === null ? undefined : loggedIn.find((member) => member.ownUid() === affinityUid);
    const ordered = preferred === undefined ? loggedIn : [preferred, ...loggedIn.filter((member) => member !== preferred)];
    // Con dang mat ket noi (vd Ad bi da session) xep CUOI (2026-12-07): chi loi 120 moi chuyen con, nen thu con dang
    // rot truoc thi loi mang cua no lam mat tin. Van thu no sau cung (HTTP co the van chay khi WebSocket dong).
    return [
      ...ordered.filter((member) => member.connectionDownSince() === null),
      ...ordered.filter((member) => member.connectionDownSince() !== null),
    ];
  }

  /**
   * Gui DM CHU DONG (khong phai tra loi tin khach vua nhan). Tra ve tai khoan da gui.
   * - Loi "bi cam" (ma 120) -> thu con ke tiep, bao admin (gioi han tan suat).
   * - Loi khac (122/127 nguoi nhan chan nguoi la - tai khoan nao cung bi chan; loi mang - chuyen con co the gui
   *   trung) -> nem ra ngay.
   * - Het con -> nem loi cua con CUOI CUNG (ma 120): vong gui hang loat van tu dung, nhanh chao nguoi moi join
   *   khong chao bu trong group (cau chao bu noi "ban dang chan tin cua em" - sai voi truong hop nay).
   */
  async sendDirect(userId: string, notification: OutgoingNotification, opts: PoolSendOptions<M> = {}): Promise<M> {
    return (await this.sendDirectTo(userId, notification, opts)).member;
  }

  /**
   * Nhu sendDirect, roi KIEM tieng vong (2026-12-11, chu bot; su co that: Zalo nhan lenh gui ~31 tin bao don cua bot
   * chinh nhung chi giao 10). Promise chinh xong ngay khi gui xong (hang doi gui tin tiep); `delivery` chay ngam:
   * khong thay tieng vong trong `echoTimeoutMs` -> tro li DAU TIEN khac nguoi gui (thuong la Tro li 1) gui lai NGUYEN
   * tin, roi bao qua `onIssue`. Listener mat ket noi ("unknown") -> khong gui lai: chi tieng vong moi chung minh duoc
   * tin bi bo, gui lai khi khong chac la gui trung.
   */
  async sendDirectVerified(
    userId: string,
    notification: OutgoingNotification,
    opts: VerifiedSendOptions
  ): Promise<{ member: M; delivery: Promise<void> }> {
    const sentAt = this.now();
    const { member, targetUid } = await this.sendDirectTo(userId, notification);
    const delivery = this.verifyDelivery(userId, notification, member, targetUid, sentAt, opts).catch((err: unknown) => {
      console.warn(`[zalo-pool] Kiem tieng vong tin toi ${userId} loi:`, (err as Error).message);
    });
    return { member, delivery };
  }

  private async verifyDelivery(
    userId: string,
    notification: OutgoingNotification,
    sender: M,
    targetUid: string,
    sentAt: number,
    opts: VerifiedSendOptions
  ): Promise<void> {
    if (typeof sender.waitForDmEcho !== "function") return;
    const status = await sender.waitForDmEcho(targetUid, sentAt, opts.echoTimeoutMs);
    opts.onFirstEcho?.({ status, sentBy: sender.label });
    if (status === "seen") return;
    if (status === "unknown") {
      console.warn(`[zalo-pool] "${sender.label}" mat ket noi luc cho tieng vong tin toi ${userId} - khong gui lai.`);
      return;
    }
    console.warn(`[zalo-pool] Zalo khong hien lai tin "${sender.label}" gui toi ${userId} sau ${opts.echoTimeoutMs}ms.`);
    const fallback = this.members.find(
      (member) => member !== sender && member.isHelper === true && member.isLoggedIn()
    );
    if (fallback === undefined) {
      opts.onIssue({ userId, sentBy: sender.label, outcome: "no-fallback" });
      return;
    }
    const resentAt = this.now();
    let localUid: string;
    try {
      localUid = await this.toLocalUid(fallback, userId);
      await fallback.sendDirectMessage(localUid, notification);
    } catch (err) {
      opts.onIssue({
        userId,
        sentBy: sender.label,
        outcome: "resend-failed",
        fallbackBy: fallback.label,
        error: (err as Error).message,
      });
      return;
    }
    const resendStatus =
      typeof fallback.waitForDmEcho === "function"
        ? await fallback.waitForDmEcho(localUid, resentAt, opts.echoTimeoutMs)
        : "unknown";
    if (resendStatus === "seen") {
      // Tin chu dong ve sau toi nguoi nay uu tien tai khoan vua giao duoc.
      const uid = fallback.ownUid();
      if (uid !== null) this.options.store.setZaloDmAffinity(userId, uid);
    }
    opts.onIssue({
      userId,
      sentBy: sender.label,
      outcome: resendStatus === "seen" ? "resent-confirmed" : "resent-unconfirmed",
      fallbackBy: fallback.label,
    });
  }

  private async sendDirectTo(
    userId: string,
    notification: OutgoingNotification,
    opts: PoolSendOptions<M> = {}
  ): Promise<{ member: M; targetUid: string }> {
    const order = this.sendOrder(userId, opts);
    if (order.length === 0) throw new Error("Zalo bot chua dang nhap, khong the gui tin nhan.");

    const restricted: M[] = [];
    let lastError: unknown;
    for (const member of order) {
      // uid he thong la uid theo bot chinh - tro li phai gui toi uid THEO GOC NHIN cua no (khac nhau, do that 05/12).
      let targetUid: string;
      try {
        targetUid = await this.toLocalUid(member, userId);
      } catch (err) {
        console.warn(`[zalo-pool] ${(err as Error).message} - thu tai khoan ke tiep.`);
        lastError = err;
        continue;
      }
      if (opts.beforeSend) {
        try {
          await opts.beforeSend(member, targetUid);
        } catch (err) {
          console.warn(`[zalo-pool] buoc truoc khi gui (${member.label}) toi ${userId} that bai:`, (err as Error).message);
        }
      }
      try {
        await member.sendDirectMessage(targetUid, notification, opts.spans);
      } catch (err) {
        if (!isZaloAccountRestrictedError(err)) {
          if (restricted.length > 0) this.alertRestricted(restricted, null, userId, false);
          throw err;
        }
        console.warn(`[zalo-pool] "${member.label}" bi Zalo cam nhan nguoi la khi gui toi ${userId} - thu tai khoan ke tiep.`);
        restricted.push(member);
        lastError = err;
        continue;
      }
      const uid = member.ownUid();
      if (uid !== null) this.options.store.setZaloDmAffinity(userId, uid);
      if (restricted.length > 0) {
        console.log(`[zalo-pool] Da gui DM toi ${userId} bang "${member.label}".`);
        this.alertRestricted(restricted, member, userId, false);
      }
      return { member, targetUid };
    }
    if (restricted.length > 0) this.alertRestricted(restricted, null, userId, true);
    throw lastError;
  }

  /**
   * Bao admin tai khoan bi cam - toi da 1 lan / RESTRICTED_ALERT_WINDOW_MS / tai khoan. Gioi han dat TRUOC khi
   * gui nen tin bao (cung la DM qua pool) bi cam lan nua cung khong de quy ra tin moi.
   */
  private alertRestricted(restricted: M[], sentBy: M | null, userId: string, noneSucceeded: boolean): void {
    const notify = this.options.notifyAdmin;
    if (notify === undefined) return;
    const fresh = restricted.filter((member) => this.alertThrottle.shouldSend(`zalo-restricted:${member.label}`, this.now()));
    if (fresh.length === 0) return;
    const names = fresh.map((member) => `"${member.label}"`).join(", ");
    const outcome =
      sentBy !== null
        ? `Tin riêng đã tự chuyển sang "${sentBy.label}".`
        : noneSucceeded
          ? `Không tài khoản nào gửi được tin riêng tới zalo/${userId}.`
          : "";
    const text =
      `⚠️ Zalo đang cấm ${names} nhắn tin cho người lạ. ${outcome}`.trim() +
      `\n(Mỗi tài khoản chỉ báo tối đa 1 lần / ${RESTRICTED_ALERT_WINDOW_MS / 3_600_000} giờ.)`;
    notify(text).catch((err: unknown) => {
      console.warn("[zalo-pool] khong bao duoc admin vu tai khoan bi cam:", (err as Error).message);
    });
  }
}

/** ID chung cua Zalo co chu cai (vd "S8DJ1V36OQ7LOP3J7CO2U2UVPC2RQB80"); uid la day so - nhan nham loai thi dung som. */
function assertGlobalId(value: unknown): asserts value is string {
  if (typeof value !== "string" || value === "" || /\s/.test(value) || !/[A-Za-z]/.test(value)) {
    throw new Error(`ID chung không hợp lệ (${String(value)})`);
  }
}

/**
 * ZALO_HELPER_SESSION_PATHS -> danh sach duong dan theo thu tu uu tien: tach dau phay, bo rong, bo trung, va bo
 * duong dan cua bot chinh (cung 1 tai khoan dang nhap 2 lan = Zalo da phien nhau ra ngoai).
 */
function isGlobalId(value: unknown): value is string {
  return typeof value === "string" && value !== "" && !/\s/.test(value) && /[A-Za-z]/.test(value);
}

/** encrypt theo lo; thieu ban lo hoac ca lo loi thi goi tung cai (uid loi bi bo qua). */
async function encryptMany(member: PoolMember, uids: string[]): Promise<Record<string, string>> {
  return callMany(uids, member.encryptGlobalIds?.bind(member), member.encryptGlobalId?.bind(member));
}

async function decryptMany(member: PoolMember, globalIds: string[]): Promise<Record<string, string>> {
  return callMany(globalIds, member.decryptGlobalIds?.bind(member), member.decryptGlobalId?.bind(member));
}

async function callMany(
  keys: string[],
  batch: ((keys: string[]) => Promise<Record<string, string>>) | undefined,
  single: ((key: string) => Promise<string>) | undefined
): Promise<Record<string, string>> {
  if (keys.length === 0) return {};
  if (batch) {
    try {
      return (await batch(keys)) ?? {};
    } catch (err) {
      console.warn(`[zalo] doi ${keys.length} ID theo lo that bai, thu tung cai:`, (err as Error).message);
    }
  }
  const out: Record<string, string> = {};
  if (!single) return out;
  for (const key of keys) {
    try {
      out[key] = await single(key);
    } catch {
      // bo qua key loi
    }
  }
  return out;
}

/** Goi ban Pro Max: toi da 2 tai khoan tro li. */
export const MAX_HELPER_ACCOUNTS = 2;

export function parseHelperSessionPaths(raw: string, primarySessionPath: string): string[] {
  const seen = new Set<string>([resolvePath(primarySessionPath)]);
  const result: string[] = [];
  for (const part of raw.split(",")) {
    const path = part.trim();
    if (path === "") continue;
    const key = resolvePath(path);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(path);
  }
  if (result.length > MAX_HELPER_ACCOUNTS) {
    console.warn(
      `[zalo] ZALO_HELPER_SESSION_PATHS co ${result.length} tai khoan, chi dung ${MAX_HELPER_ACCOUNTS} tai khoan dau.`
    );
    return result.slice(0, MAX_HELPER_ACCOUNTS);
  }
  return result;
}

/** Anh QR cua tro li suy tu duong dan session: `x.json` -> `x-qr.png`. */
export function helperQrPath(sessionPath: string): string {
  return sessionPath.endsWith(".json") ? `${sessionPath.slice(0, -".json".length)}-qr.png` : `${sessionPath}-qr.png`;
}
