import {
  Zalo,
  LoginQRCallbackEventType,
  ThreadType,
  GroupEventType,
  Reactions,
  TextStyle,
  type Message,
  type GroupEvent,
  type API,
  type Credentials,
  type TAttachmentContent,
  type AttachmentSource,
  type GroupCurrentMem,
  type MessageContent,
} from "zca-js";
import { AppError } from "../../core/errors.js";
import type { OutgoingNotification } from "../../core/notification.js";
import type { LedgerStore } from "../../core/ledgerStore.js";
import type { CommissionEstimate } from "../../core/affiliateProvider.js";
import { dedupeProductUrls, extractProductUrls } from "../../core/linkValidator.js";
import { readQrText } from "../../core/qrImage.js";
import type { LinkResolverService } from "../../core/linkResolverService.js";
import type { MerchantId } from "../../core/merchants.js";
import type { LinkSourceContext } from "../../core/types.js";
import type { FaqService } from "../../core/faq/faqService.js";
import { parseRefCommand, type RefCommandResult } from "../../core/partnerReferral.js";
import { SETTINGS_KEYS } from "../../core/settingsKeys.js";
import { downloadZaloPhoto } from "./photoDownload.js";
import { loadZaloCredentials, saveZaloCredentials } from "./session.js";
import { SentMessageTracker } from "./sentMessageTracker.js";
import { isStrangerBlockedError, zaloErrorCode } from "./zaloErrors.js";
import type { DmEchoStatus, PoolMember, ZaloAccountPool } from "./accountPool.js";
import { DmEchoWatcher } from "./dmEchoWatcher.js";
import {
  USAGE_TEXT,
  formatUsageText,
  SUCCESS_REPLY_TEMPLATE_DEFAULT,
  SUCCESS_REPLY_FOOD_TEMPLATE_DEFAULT,
  WELCOME_MESSAGE_TEMPLATE_DEFAULT,
  GROUP_JOIN_WELCOME_TEMPLATE_DEFAULT,
  GROUP_JOIN_BLOCKED_REPLY_TEMPLATE_DEFAULT,
  GROUP_XEMHH_SENT_REPLY_DEFAULT,
  GROUP_XEMHH_FAILED_REPLY_DEFAULT,
  GROUP_REF_DM_ONLY_REPLY_DEFAULT,
  FRIEND_REQUEST_MESSAGE_DEFAULT,
  DASHBOARD_LINK_REPLY_TEMPLATE_DEFAULT,
  formatRefReply,
  REF_SUCCESS_TEMPLATE_DEFAULT,
  REF_INVALID_CODE_TEMPLATE_DEFAULT,
  REF_ALREADY_REGISTERED_TEMPLATE_DEFAULT,
  REF_NO_JOIN_RECORD_TEMPLATE_DEFAULT,
  REF_NOT_NEW_USER_TEMPLATE_DEFAULT,
  formatSuccessReply,
  formatFoodSuccessReply,
  formatSkippedReply,
  formatPromotionsReply,
  formatDashboardLinkReply,
  formatWelcomeReply,
  formatGroupJoinWelcomeReply,
  formatGroupJoinBlockedGroupReply,
  toCommissionReplyEstimate,
} from "../shared/replyText.js";
import { formatLinkErrorReply } from "../shared/providerErrorReply.js";
import { isDashboardCommand } from "../shared/dashboardCommand.js";
import { parseRichText, type RichSpan, type RichStyle } from "../shared/richText.js";
import type { AlertThrottle } from "../../core/alertThrottle.js";
import { GroupFloodGuard } from "../../core/groupFloodGuard.js";
import {
  DEFAULT_BANNED_WORDS,
  ModerationStrikes,
  STRIKE_LIMIT,
  buildAllowedHostCheck,
  compileBannedWords,
  extractGroupInviteCodes,
  findViolation,
  parseBannedWords,
  type BannedWordMatcher,
} from "../../core/groupModeration.js";

/** Tuy chon khi tra loi trong group. DM bo qua (khong co mention). */
interface GroupReplyOptions {
  /** true = "@ten" dung rieng mot dong, noi dung bat dau tu dong duoi (cau template admin soan). */
  mentionOnOwnLine?: boolean;
  /** Doan dam/mau trong `body` (vi tri tinh tren body, CHUA tinh phan "@ten" phia truoc) - xem richText.ts. */
  spans?: RichSpan[];
  /**
   * false = gui tin cung cap, KHONG tra loi (quote) tin cua khach. Mac dinh tra loi (2026-12-11, chu bot). Chi tat khi
   * bot vua XOA tin do (anh/video, "ref" trong group): trich dan mot tin da xoa la lo lai noi dung vua xoa.
   */
  quote?: boolean;
}

/**
 * Tin cua khach co trich dan (quote) duoc khong. zca-js tu nem loi TRUOC KHI goi mang cho 2 loai nay (xem
 * sendMessage.js cua zca-js) - loc truoc de khong phai phan biet loi do voi loi mang.
 */
export function canQuoteGroupMessage(data: Message["data"]): boolean {
  if (data.msgType === "group.poll") return false;
  if (data.msgType === "webchat" && typeof data.content !== "string") return false;
  return true;
}

const ZALO_TEXT_STYLE: Record<RichStyle, TextStyle.Bold | TextStyle.Red | TextStyle.Green> = {
  bold: TextStyle.Bold,
  red: TextStyle.Red,
  green: TextStyle.Green,
};

/**
 * Doi span cua richText.ts sang `styles` cua zca-js, doi vi tri them `offset` (do dai phan "@ten\n"
 * dung truoc body trong group). Khong co span -> undefined de payload y nhu truoc.
 */
export function toZaloStyles(
  spans: RichSpan[] | undefined,
  offset = 0
): { start: number; len: number; st: TextStyle.Bold | TextStyle.Red | TextStyle.Green }[] | undefined {
  if (!spans || spans.length === 0) return undefined;
  return spans.map((s) => ({ start: s.start + offset, len: s.len, st: ZALO_TEXT_STYLE[s.style] }));
}

export interface ZaloGroupBotOptions {
  sessionPath: string;
  qrPath: string;
  maxLinksPerMessage: number;
  promotionsLimit: number;
  ledgerStore: LedgerStore;
  dashboardBaseUrl: string;
  /** Dung de dien vao DM chao mung user moi (formatWelcomeReply) - dong bo voi COMMISSION_USER_SHARE_PERCENT. */
  commissionUserSharePercent: number;
  /** Dung de dien vao DM chao mung user moi (formatWelcomeReply) - dong bo voi WITHDRAWAL_THRESHOLD_VND. */
  withdrawalThresholdVnd: number;
  /**
   * Thue + phi san, dung de doi hoa hong GOC thanh so tien user THUC NHAN trong tin nhan tra link
   * (2026-10-01). Dong bo voi COMMISSION_TAX_PERCENT / COMMISSION_PLATFORM_FEE_PERCENT - phai
   * giong het gia tri ledgerStore dung luc ghi don that, neu khong bot hua mot dang ma dashboard
   * tra mot dang.
   */
  commissionTaxPercent: number;
  commissionPlatformFeePercent: number;
  /**
   * Tra loi cau hoi FAQ trong DM (2026-09-13). Khong truyen (vd FAQ_PROVIDER=off) thi bot IM LANG
   * voi moi DM khong phai "xemhh"/link san pham - dung hanh vi truoc 2026-09-13.
   */
  faqService?: FaqService;
  /**
   * Canh bao admin khi nguon affiliate (RioHub) hong - gop theo ma loi, xem alertThrottle.ts.
   * Khong truyen thi van tra cau bao tri cho user, chi la khong bao admin.
   */
  alertThrottle?: AlertThrottle;
  notifyAdmin?: (text: string) => Promise<void>;
  /**
   * Lenh "ref <ma>" trong DM (2026-11-17, doi tac). Logic nam o core (partnerReferral.ts), index.ts dong goi
   * thanh closure. Khong truyen thi "ref ..." roi ve nhanh FAQ/im lang nhu truoc.
   */
  registerPartnerReferral?: (userId: string, code: string) => RefCommandResult;
  /** Chong spam trong group (2026-12-02). Khong truyen -> tu tao voi nguong mac dinh; test truyen ban co dong ho gia. */
  floodGuard?: GroupFloodGuard;
  /** Tai anh khach gui de do QR san pham. Khong truyen -> tai that tu CDN Zalo; test truyen ban gia. */
  downloadPhoto?: (url: string) => Promise<Buffer>;
  /**
   * Tai khoan tro li du phong (2026-12-05, xem accountPool.ts). "primary" (mac dinh) = bot chinh; "helper" = tro li:
   * khong dong bo danh sach group luc dang nhap, va khi len cam group chi xu ly group khach hang.
   */
  role?: "primary" | "helper";
  /** Ten dung trong log va tin bao admin. Mac dinh "Bot chính". */
  label?: string;
  /**
   * Pool chung cua cac tai khoan trong process. Khong truyen (instance khong co tro li, test cu) thi hanh vi y het
   * truoc 2026-12-05. Bot tu `pool.add(this)` trong constructor: thu tu tao = thu tu uu tien.
   */
  pool?: ZaloAccountPool<ZaloGroupBot>;
}

/** Nho danh sach truong/pho nhom bao lau (chi dung khi kiem duyet tin vi pham). */
const GROUP_MANAGERS_CACHE_MS = 10 * 60_000;

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

/**
 * Chu de KIEM DUYET (2026-12-02) - khac extractMessageText: lay ca the link KHONG phai san pham
 * (href + tieu de + mo ta), vi ke pha gui link web den duoi dang the xem truoc cung phai bi bat.
 */
/**
 * Loai tin ma `href` la FILE cua chinh tin do (anh, video, ghi am, file, sticker...), khong phai link khach go
 * (bug that 2026-12-03: anh bi xoa vi href "photo-stal-11.zdn.vn" bi coi la link la). Ten loai lay tu zca-js.
 */
const MEDIA_MSG_TYPES = new Set([
  "chat.photo",
  "chat.video.msg",
  "chat.voice",
  "chat.sticker",
  "chat.gif",
  "chat.doodle",
  "share.file",
  "chat.location.new",
]);

/**
 * Tin anh/video/file/ghi am trong group khach hang bi XOA (2026-12-09, chu bot) - khong phai vi pham (khong dem
 * 3 lan, khong bao admin), bot nhac gui link bang cau huong dan (theo gioi han GROUP_USAGE_NOTICE_WINDOW_MS).
 * Sticker/GIF/doodle/vi tri giu nguyen. Ten loai lay tu zca-js, CHUA doi chieu tin that tren Zalo.
 */
const DELETABLE_GROUP_MEDIA_MSG_TYPES = new Set(["chat.photo", "chat.video.msg", "share.file", "chat.voice"]);

/**
 * Cau huong dan ("chua thay link san pham") trong group: toi da 1 lan / nguoi / group / 24 gio (2026-12-09, chu bot;
 * truoc la 10 phut trong bo nho). Moc luu ledger (group_usage_notices) nen deploy/restart khong xoa.
 */
const GROUP_USAGE_NOTICE_WINDOW_MS = 24 * 60 * 60_000;

function extractModerationText(
  content: string | TAttachmentContent | Record<string, unknown>,
  msgType?: string
): { text: string; hidden: string } | null {
  if (typeof content === "string") return { text: content, hidden: "" };
  if (typeof content !== "object" || content === null) return null;
  const c = content as Record<string, unknown>;
  // Tin anh/video/file: bo href (file cua chinh tin), van xet tieu de/chu thich khach go kem.
  const href = msgType !== undefined && MEDIA_MSG_TYPES.has(msgType) ? undefined : c.href;
  const parts = [href, c.title, c.description].filter((v): v is string => typeof v === "string" && v !== "");
  // `params` (chuoi JSON an cua the: kich thuoc anh, metadata...) CHI de do link moi nhom (the "chia se
  // nhom" co the giau link o day) - khong xet link la/tu cam (xem hiddenText cua findViolation).
  const hidden = typeof c.params === "string" ? c.params : "";
  return parts.length > 0 || hidden !== "" ? { text: parts.join(" "), hidden } : null;
}

/** "30 phút" - lam tron len, toi thieu 1 phut. */
function formatMinutes(ms: number): string {
  return `${Math.max(1, Math.ceil(ms / 60_000))} phút`;
}

/**
 * Adapter dieu khien 1 tai khoan Zalo ca nhan (qua thu vien khong chinh thuc zca-js)
 * de tra loi trong CAC GROUP ma tai khoan do la thanh vien - khong dung Zalo OA
 * chinh thuc (da bo scope nay, xem CLAUDE.md). Zalo cam ro hanh vi tu dong hoa tai
 * khoan ca nhan trong dieu khoan su dung - tai khoan co the bi khoa, nen dung tai
 * khoan phu/throwaway, khong dung tai khoan chinh.
 * T2.3 them lenh "xemhh" xu ly rieng trong tin nhan DM (ThreadType.User) - lan dau file
 * nay phan biet DM vs group, vi truoc gio chi tra loi giong het nhau ca 2 loai thread.
 */
/** Cho lan thu dang nhap lai khi listener bao "closed" ma khong phai do stop() chu dich. */
/**
 * Gom MOI msgId tu ket qua api.sendMessage. zca-js tra { message, attachment[] } - khi co dinh
 * kem thi CHU co the di cung attachment va `message` la null. Bo sot attachment se lam bot khong
 * nhan ra tin cua chinh minh, roi handleSelfMessage hieu nham la admin go tay va TU KHOA FAQ cua
 * chinh no (xem SentMessageTracker + src/adapters/zalo/CLAUDE.md).
 *
 * Tra [null] khi khong co msgId nao de van ghi dau vet theo noi dung.
 */
export function collectSentMsgIds(
  result: { message?: { msgId?: number } | null; attachment?: Array<{ msgId?: number }> } | undefined
): Array<number | null> {
  const ids: Array<number | null> = [];
  if (result?.message?.msgId !== undefined) ids.push(result.message.msgId);
  for (const att of result?.attachment ?? []) {
    if (att?.msgId !== undefined) ids.push(att.msgId);
  }
  return ids.length > 0 ? ids : [null];
}

/**
 * Chuoi thuan khi khong co anh/dinh dang; object MessageContent kem attachments/styles khi co.
 * `spans` (2026-12-02) = doan dam/mau cua tin tra link - vi tri tinh tren notification.text.
 */
export function buildDirectMessagePayload(
  notification: OutgoingNotification,
  spans?: RichSpan[]
):
  | string
  | { msg: string; styles: NonNullable<ReturnType<typeof toZaloStyles>> }
  | { msg: string; attachments: AttachmentSource[] } {
  const image = notification.image;
  const styles = toZaloStyles(spans);
  if (!image) return styles ? { msg: notification.text, styles } : notification.text;
  return {
    msg: notification.text,
    attachments: [
      {
        data: image.data,
        filename: image.filename,
        metadata: { totalSize: image.data.length, width: image.width, height: image.height },
      },
    ],
  };
}

// Phan loai loi gui DM nam o zaloErrors.ts (2026-12-05) - giu export o day de index.ts/test cu khong doi import.
export { isZaloAccountRestrictedError, isZaloStrangerBlockedError } from "./zaloErrors.js";
export { isDashboardCommand } from "../shared/dashboardCommand.js";

const RECONNECT_DELAY_MS = 10_000;
/** So lan thu dang nhap bang session da luu truoc khi chiu thua va chuyen sang QR - xem loginWithSavedSession. */
const SESSION_LOGIN_MAX_ATTEMPTS = 5;
/** Delay lan retry dau, cac lan sau nhan doi: 4s + 8s + 16s + 32s = ~1 phut cho ca 5 lan thu. */
const SESSION_LOGIN_RETRY_DELAY_MS = 4_000;

/**
 * So uid toi da moi lenh goi getGroupMembersInfo (2026-10-09). Group lon co the khong duoc Zalo tra
 * `currentMems`, luc do phai goi bu ho so cho toan bo thanh vien - goi ca 500 uid trong 1 request
 * co nguy co bi tu choi CA LO, chia nho thi loi 1 lo khong keo mat ten cua nhung lo con lai.
 */
const MEMBERS_INFO_BATCH_SIZE = 50;

/**
 * Ket qua tra 1 uid tu GOC NHIN cua 1 tai khoan (2026-12-05, chan doan): uid Zalo KHAC NHAU theo tai khoan dang nhin
 * (vd Tro li 1 thay "Bot chinh" la 3586..., Ad tu thay minh la 6479...). Chi doc, khong gui tin nao.
 */
export interface UidProbeResult {
  input: string;
  userInfo?: { uid: string; displayName: string; globalId: string } | null;
  encrypt?: Record<string, string>;
  decrypt?: Record<string, string>;
  errors: string[];
}

export interface UidProbe {
  account: string;
  ownUid: string | null;
  results: UidProbeResult[];
}

/** Cac chuoi co the la "ID chung" rut ra tu ket qua tra cua tai khoan nay - dua cho tai khoan khac tra tiep. */
export function uidProbeCandidates(probe: UidProbe): string[] {
  const out = new Set<string>();
  for (const r of probe.results) {
    if (r.userInfo?.globalId) out.add(r.userInfo.globalId);
    for (const map of [r.encrypt, r.decrypt]) {
      for (const value of Object.values(map ?? {})) if (typeof value === "string" && value !== "") out.add(value);
    }
  }
  return [...out];
}

/** Tro li doc lai danh sach group cua no toi da 1 lan moi khoang nay khi gap group id la. */
const GROUP_MAP_REFRESH_MS = 10 * 60_000;

/** ID chung cua group trong 1 phan tu gridInfoMap cua getGroupInfo; "" khi khong co. */
function groupGlobalIdOf(info: unknown): string {
  const value = (info as { globalId?: unknown } | undefined)?.globalId;
  return typeof value === "string" ? value : "";
}

export class ZaloGroupBot implements PoolMember {
  readonly label: string;
  private api: API | null = null;
  /**
   * Bat dau mat ket noi tu luc nao (ms), null = dang ket noi (listener "connected"). Khoi tao = luc tao bot: chua
   * dang nhap duoc cung tinh la mat ket noi - pool dung de chon con cam group (accountPool.ts).
   */
  private connectionDownSinceMs: number | null = Date.now();
  private stopping = false;
  private reconnecting = false;
  /** Nho msgId bot vua gui de khong nham tin cua chinh minh voi tin admin go tay - xem handleSelfMessage. */
  private readonly sentTracker = new SentMessageTracker();
  /** uid (theo tai khoan nay) -> lan cuoi bao admin "khong doi duoc uid" - xem reportUntranslatedDm. */
  private readonly untranslatedAlerts = new Map<string, number>();
  /** Chong vong lap spam voi bot auto-reply khac trong group - xem groupFloodGuard.ts. */
  private readonly floodGuard: GroupFloodGuard;
  /** Kiem duyet group khach hang - xem groupModeration.ts. */
  private readonly moderationStrikes = new ModerationStrikes();
  private readonly isAllowedHost: (host: string) => boolean;
  private bannedWordsCache: { raw: string; matcher: BannedWordMatcher } | null = null;
  private readonly groupManagersCache = new Map<string, { ids: Set<string>; at: number }>();
  /**
   * Tro li (2026-12-07): group id THEO TAI KHOAN NAY -> ID chung cua group. Group id khac nhau theo tai khoan nhin
   * (do that 05/12), nen tro li chi nhan ra group khach hang (luu theo id cua bot chinh) qua ID chung.
   */
  private readonly ownGroupGlobals = new Map<string, string>();
  private ownGroupsRefreshedAt = 0;
  /** Tieng vong tin DM tai khoan nay gui ra (2026-12-11) - xem dmEchoWatcher.ts + waitForDmEcho. */
  private readonly dmEchoes = new DmEchoWatcher();
  /** Lan cuoi listener mat ket noi (ms) - tieng vong roi vao khoang do thi khong ket luan duoc tin bi bo. */
  private lastDisconnectAtMs: number | null = null;

  constructor(
    private readonly resolver: LinkResolverService,
    private readonly options: ZaloGroupBotOptions
  ) {
    this.floodGuard = options.floodGuard ?? new GroupFloodGuard();
    this.isAllowedHost = buildAllowedHostCheck([hostOf(options.dashboardBaseUrl)]);
    this.label = options.label ?? "Bot chính";
    options.pool?.add(this);
  }

  get isHelper(): boolean {
    return this.options.role === "helper";
  }

  /** uid Zalo cua tai khoan nay; null khi chua dang nhap. */
  ownUid(): string | null {
    return this.api?.getOwnId() ?? null;
  }

  connectionDownSince(): number | null {
    return this.connectionDownSinceMs;
  }

  private setConnectionState(up: boolean): void {
    if (!up) this.lastDisconnectAtMs = Date.now();
    this.connectionDownSinceMs = up ? null : (this.connectionDownSinceMs ?? Date.now());
  }

  /**
   * Cho tieng vong tin DM tai khoan nay gui toi `threadId` tu `sinceMs` (accountPool.sendDirectVerified). "unknown" khi
   * listener mat ket noi luc gui hoac trong luc cho: tieng vong co the da bi mat theo, khong duoc coi la Zalo bo tin.
   */
  async waitForDmEcho(threadId: string, sinceMs: number, timeoutMs: number): Promise<DmEchoStatus> {
    if (this.connectionDownSinceMs !== null) return "unknown";
    const seen = await this.dmEchoes.waitFor(threadId, sinceMs, timeoutMs);
    if (seen) return "seen";
    if (this.connectionDownSinceMs !== null) return "unknown";
    if (this.lastDisconnectAtMs !== null && this.lastDisconnectAtMs >= sinceMs) return "unknown";
    return "missing";
  }

  async start(): Promise<void> {
    await this.connect();
  }

  /**
   * Dang nhap + gan listener - tach rieng khoi start() de goi lai duoc khi can reconnect
   * (xem registerListener, event "closed"). Moi lan goi tao API/Zalo instance MOI.
   */
  private async connect(): Promise<void> {
    // selfListen: true - mac dinh zca-js NUOT AM THAM moi group_event co isSelf=true, VA isSelf
    // dung true khong chi khi bot la nguoi DUOC add ma ca khi CHINH tai khoan bot la actor thuc
    // hien hanh dong (vd chu bot dung chinh tai khoan dang login cho bot de tu xoa/them thanh vien
    // - rat pho bien vi tai khoan bot cung la tai khoan Zalo ca nhan chu bot dung hang ngay). Neu
    // khong bat co nay, DM chao mung group-join se im lang tuyet doi trong dung truong hop test
    // thuc te nhat (phat hien 2026-09-07 tu bao cao that cua user, xem handleGroupEvent).
    const zalo = this.createZalo();
    const saved = loadZaloCredentials(this.options.sessionPath);

    if (saved) {
      this.api = await this.loginWithSavedSession(zalo, saved);
    }

    if (!this.api) {
      this.api = await this.loginWithQr(zalo);
    }

    this.registerListener(this.api);
    this.api.listener.start({ retryOnClose: true });

    // Tro li (2026-12-05) KHONG dong bo: tai khoan tro li co the o group rieng cua no, khong duoc dua group la vao
    // /admin/settings. Group khach hang da duoc bot chinh ghi nhan.
    if (this.isHelper) {
      // Nap san ban doi group id <-> ID chung de cam group ngay khi bot chinh rot (khong phai doi tin dau tien).
      this.refreshOwnGroups(this.api, true).catch((err: unknown) => {
        console.warn(`[zalo] ${this.label}: khong doc duoc danh sach group:`, (err as Error).message);
      });
      return;
    }

    // Nap san danh sach group de admin tick duoc NGAY tren /admin/settings, khong phai cho den khi co
    // nguoi nhan tin trong group (xem maybeRegisterGroup). Best-effort: loi goi API chi log canh bao,
    // khong duoc lam that bai ca viec khoi dong bot.
    this.syncKnownGroups(this.api).catch((err: unknown) => {
      console.warn("[zalo] khong dong bo duoc danh sach group:", (err as Error).message);
    });
  }

  /**
   * Ghi nhan TOAN BO group bot dang la thanh vien vao bang zalo_groups (2026-09-11) - getAllGroups()
   * chi tra ve id (gridVerMap), phai goi getGroupInfo() cho ca danh sach de lay ten hien thi cho admin.
   * Chay 1 lan moi lan dang nhap (ke ca reconnect) - KHONG bat/tat notify cho group nao, lua chon do
   * thuoc ve admin va duoc giu nguyen qua cac lan dong bo (xem LedgerStore.upsertZaloGroup).
   */
  private async syncKnownGroups(api: API): Promise<void> {
    const all = await api.getAllGroups();
    const groupIds = Object.keys(all.gridVerMap ?? {});
    if (groupIds.length === 0) return;

    const info = await api.getGroupInfo(groupIds);
    for (const groupId of groupIds) {
      this.options.ledgerStore.upsertZaloGroup(groupId, info.gridInfoMap?.[groupId]?.name ?? "");
      // ID chung cua group (2026-12-07): tro li dung de nhan ra group nay khi len cam group.
      this.options.ledgerStore.setZaloGroupGlobalId(groupId, groupGlobalIdOf(info.gridInfoMap?.[groupId]));
    }
    console.log(`[zalo] Da dong bo ${groupIds.length} group vao danh sach chon thong bao (/admin/settings).`);

    // Doc co SAU khi upsert: group vua xuat hien lan dau mac dinh TAT nen khong bi lay thanh vien.
    const notifyEnabled = new Set(
      this.options.ledgerStore.listNotifyEnabledZaloGroups().map((group) => group.groupId)
    );
    for (const groupId of groupIds) {
      if (!notifyEnabled.has(groupId)) continue;
      await this.syncGroupRoster(api, groupId, info.gridInfoMap?.[groupId]);
    }
  }

  /**
   * Ghi nhan TOAN BO thanh vien 1 group khach hang vao zalo_known_users (2026-10-09) - nguon thu hai
   * cua /admin/users, de admin cau hinh duoc % hoa hong rieng cho nguoi CHUA mua lan nao.
   * KHONG TON LENH GOI MANG NAO MOI o duong chinh: danh sach thanh vien (`memberIds`) va ho so kem
   * ten/avatar (`currentMems`) nam san trong response getGroupInfo ma ham goi da co.
   * Zalo chi tra `currentMems` cho MOT PHAN thanh vien o group lon, nen uid con lai duoc goi bu bang
   * getGroupMembersInfo theo lo <=50 (goi ca 500 uid 1 lan co the bi tu choi ca lo). Ten chi de admin
   * de nhan dien nen buoc bu nay la best-effort: loi chi log, user VAN duoc ghi nhan.
   * Chi cong don, khong xoa ai (nguoi roi group van DM cho bot duoc - xem bang zalo_known_users).
   */
  private async syncGroupRoster(
    api: API,
    groupId: string,
    groupInfo: { memberIds?: string[]; currentMems?: GroupCurrentMem[]; memVerList?: string[] } | undefined
  ): Promise<Set<string>> {
    const ownUid = api.getOwnId();
    const currentMems = (groupInfo?.currentMems ?? []).filter((member) => member.id !== ownUid);
    const profiles = new Map(currentMems.map((member) => [member.id, member]));
    // 3 nguon vi response THAT khong giong type khai bao (do tren production 2026-10-09: getGroupInfo
    // tra `name` day du nhung KHONG co memberIds/currentMems, thanh vien nam o memVerList dang
    // "<uid>_<version>"). Gop ca 3 chu khong chon 1: Zalo co the doi hinh dang bat ky luc nao, va Set tu khu trung.
    const fromMemVerList = (groupInfo?.memVerList ?? [])
      .map((entry) => entry.split("_")[0]?.trim() ?? "")
      .filter((uid) => uid !== "");
    const memberIds = new Set<string>([
      ...(groupInfo?.memberIds ?? []),
      ...profiles.keys(),
      ...fromMemVerList,
    ]);
    memberIds.delete(ownUid);
    // Tai khoan tro li cung o trong group (2026-12-05): khong phai khach - khong vao /admin/users, khong nhan tin
    // hang loat (cac bot khong nhan tin cho nhau).
    for (const uid of this.options.pool?.memberUids() ?? []) memberIds.delete(uid);

    for (const userId of memberIds) {
      this.options.ledgerStore.upsertZaloKnownUser(groupId, userId);
      const profile = profiles.get(userId);
      if (profile !== undefined) {
        this.options.ledgerStore.upsertUserProfile("zalo", userId, profile.dName ?? "", profile.avatar ?? "");
      }
    }

    const missingProfile = [...memberIds].filter((userId) => !profiles.has(userId));
    // Log LUON (khong chi khi loi): truoc day ham nay im lang tuyet doi khi doc ra 0 thanh vien, nen
    // tu xa khong phan biet duoc "group chua tick" voi "response khong co truong thanh vien" - dung
    // cai bay do da lam mat mot vong deploy. In ca 3 nguon de biet Zalo dang tra bang duong nao.
    console.log(
      `[zalo] Group ${groupId}: ${memberIds.size} thanh vien ` +
        `(memberIds=${groupInfo?.memberIds?.length ?? 0}, currentMems=${groupInfo?.currentMems?.length ?? 0}` +
        `, memVerList=${groupInfo?.memVerList?.length ?? 0}), bu ho so ${missingProfile.length} uid.`
    );
    if (memberIds.size === 0) {
      // Goi ten cac truong THAT co trong response - neu Zalo lai doi cho thanh vien lan nua thi dong
      // nay chi thang ra cho moi ma khong phai doan.
      console.warn(
        `[zalo] Group ${groupId}: khong doc duoc thanh vien nao. Cac truong getGroupInfo tra ve: ` +
          `${Object.keys(groupInfo ?? {}).join(", ") || "(rong)"}`
      );
    }
    for (let i = 0; i < missingProfile.length; i += MEMBERS_INFO_BATCH_SIZE) {
      const batch = missingProfile.slice(i, i + MEMBERS_INFO_BATCH_SIZE);
      try {
        const res = await api.getGroupMembersInfo(batch);
        for (const [userId, profile] of Object.entries(res.profiles ?? {})) {
          this.options.ledgerStore.upsertUserProfile("zalo", userId, profile.displayName ?? "", profile.avatar ?? "");
        }
      } catch (err) {
        console.warn(`[zalo] khong lay duoc ho so ${batch.length} thanh vien group ${groupId}:`, (err as Error).message);
      }
    }
    return memberIds;
  }

  /** Group admin da tick tren /admin/settings = group khach hang - xem syncGroupRoster(). */
  private isCustomerGroup(groupId: string): boolean {
    return this.options.ledgerStore
      .listNotifyEnabledZaloGroups()
      .some((group) => group.groupId === groupId);
  }

  /**
   * Doc lai danh sach group CUA TAI KHOAN NAY + ID chung (tro li). Khong qua 1 lan / GROUP_MAP_REFRESH_MS tru `force`.
   */
  private async refreshOwnGroups(api: API, force = false): Promise<void> {
    if (!force && Date.now() - this.ownGroupsRefreshedAt < GROUP_MAP_REFRESH_MS) return;
    this.ownGroupsRefreshedAt = Date.now();
    const all = await api.getAllGroups();
    const groupIds = Object.keys(all.gridVerMap ?? {});
    if (groupIds.length === 0) return;
    const info = await api.getGroupInfo(groupIds);
    let customer = 0;
    for (const groupId of groupIds) {
      const globalId = groupGlobalIdOf(info.gridInfoMap?.[groupId]);
      if (globalId === "") continue;
      this.ownGroupGlobals.set(groupId, globalId);
      const canonical = this.options.ledgerStore.findZaloGroupIdByGlobalId(globalId);
      if (canonical !== null && this.isCustomerGroup(canonical)) customer += 1;
    }
    // Log de xac minh tren Zalo that: ID chung cua group co giong nhau giua cac tai khoan khong (chua do).
    console.log(
      `[zalo] ${this.label}: ${groupIds.length} group, ${this.ownGroupGlobals.size} co ID chung, ` +
        `${customer} group khach hang nhan ra qua ID chung.`
    );
  }

  /**
   * group id THEO TAI KHOAN NAY -> group id theo bot chinh (id cua he thong: zalo_groups, roster, kiem duyet).
   * Bot chinh / pool khong doi uid: tra nguyen. null = khong nhan ra (group rieng cua tro li, hoac chua biet ID chung).
   */
  private async canonicalGroupId(api: API, localGroupId: string): Promise<string | null> {
    if (!this.options.pool?.translatesFor(this)) return localGroupId;
    if (!this.ownGroupGlobals.has(localGroupId)) {
      try {
        await this.refreshOwnGroups(api);
      } catch (err) {
        console.warn(`[zalo] ${this.label}: khong doc duoc danh sach group:`, (err as Error).message);
      }
    }
    const globalId = this.ownGroupGlobals.get(localGroupId);
    return globalId === undefined ? null : this.options.ledgerStore.findZaloGroupIdByGlobalId(globalId);
  }

  /** Nguoc canonicalGroupId: group id theo bot chinh -> group id theo tai khoan nay. Nem loi khi khong tim ra. */
  private async localGroupIdFor(api: API, canonicalGroupId: string): Promise<string> {
    if (!this.options.pool?.translatesFor(this)) return canonicalGroupId;
    const globalId = this.options.ledgerStore.getZaloGroupGlobalId(canonicalGroupId);
    if (globalId === null) throw new Error(`chua biet ID chung cua group ${canonicalGroupId}`);
    const find = () => [...this.ownGroupGlobals].find(([, g]) => g === globalId)?.[0];
    if (find() === undefined) await this.refreshOwnGroups(api);
    const local = find();
    if (local === undefined) throw new Error(`${this.label} khong o trong group ${canonicalGroupId}`);
    return local;
  }

  /**
   * Bo sung 1 group vua thay tin nhan nhung chua co trong bang (vd bot duoc add vao group moi GIUA
   * luc dang chay, sau lan syncKnownGroups cua phien dang nhap nay). Chi goi getGroupInfo cho group
   * CHUA BIET - khong phai moi tin nhan (tranh 1 request mang/tin nhan). Neu lay ten that bai van ghi
   * nhan group voi ten rong: de khong thu lai o moi tin nhan tiep theo, ten se duoc dien o lan dong bo
   * ke tiep (upsertZaloGroup khong cho ten rong ghi de ten da biet).
   */
  private async maybeRegisterGroup(api: API, groupId: string): Promise<void> {
    if (this.options.ledgerStore.hasZaloGroup(groupId)) return;

    let name = "";
    let globalId = "";
    try {
      const info = await api.getGroupInfo(groupId);
      name = info.gridInfoMap?.[groupId]?.name ?? "";
      globalId = groupGlobalIdOf(info.gridInfoMap?.[groupId]);
    } catch (err) {
      console.warn(`[zalo] khong lay duoc ten group ${groupId}:`, (err as Error).message);
    }
    this.options.ledgerStore.upsertZaloGroup(groupId, name);
    this.options.ledgerStore.setZaloGroupGlobalId(groupId, globalId);
  }

  /**
   * zca-js tu retry noi bo khi socket dong (event "disconnected", retryOnClose: true trong
   * connect()), nhung chi retry theo config PHIA SERVER Zalo tra ve (ctx.settings.features.socket) -
   * neu code dong khong nam trong danh sach duoc retry, hoac het retry-budget, no bo cuoc HAN va
   * bao "closed" - tu do ve sau khong con nhan tin nhan/group_event nao nua, im lang vinh vien
   * cho toi khi process duoc restart thu cong (phat hien tu su co that 2026-09-08: mat ket noi
   * ~24h khong ai biet vi khong co log loi ro rang nao khac). Bat buoc tu dang nhap lai o day.
   */
  private scheduleReconnect(): void {
    if (this.stopping || this.reconnecting) return;
    this.reconnecting = true;
    console.warn(`[zalo] Se thu dang nhap lai sau ${RECONNECT_DELAY_MS / 1000}s...`);
    setTimeout(() => {
      this.reconnecting = false;
      if (this.stopping) return;
      this.connect().catch((err: unknown) => {
        console.error("[zalo] Dang nhap lai that bai:", err);
        this.scheduleReconnect();
      });
    }, RECONNECT_DELAY_MS);
  }

  /** Tach ra de test thay duoc bang Zalo gia - connect() khong tu new Zalo() nua. */
  private createZalo(): Zalo {
    return new Zalo({ selfListen: true });
  }

  /** Tach ra de test vo hieu hoa duoc, khoi phai cho that giua cac lan retry. */
  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * Dang nhap bang session da luu, CO RETRY (2026-09-24, su co that tren instance B: bot nam im
   * ~7 phut sau 1 lan deploy). Container vua boot thi mang egress chua san sang, zalo.login() nem
   * "fetch failed" - loi TANG MANG, khong phai Zalo tu choi session. Code cu bat moi loi roi ket
   * luan ngay "session het han" va rot xuong QR, ma QR thi khong ai quet duoc tren server: bot im
   * lang vinh vien cho toi khi co nguoi restart tay, trong khi session that ra van con tot nguyen
   * (restart mot cai la vao lai duoc ngay).
   * CO CHU DICH khong phan loai loi mang vs session het han: phan loai theo text loi rat de sai,
   * con retry mot session da chet that thi cung chi ton them ~1 phut roi van rot xuong QR nhu cu.
   * Tra null = da het cach, caller tu quyet dinh chuyen sang QR.
   */
  private async loginWithSavedSession(zalo: Zalo, saved: Credentials): Promise<API | null> {
    for (let attempt = 1; attempt <= SESSION_LOGIN_MAX_ATTEMPTS; attempt += 1) {
      try {
        const api = await zalo.login(saved);
        console.log("[zalo] Dang nhap thanh cong bang session da luu.");
        return api;
      } catch (err) {
        const detail = (err as Error).message;
        if (attempt === SESSION_LOGIN_MAX_ATTEMPTS) {
          console.warn(
            `[zalo] Dang nhap bang session that bai ${attempt}/${SESSION_LOGIN_MAX_ATTEMPTS} lan, bo cuoc - can dang nhap lai qua QR:`,
            detail
          );
          return null;
        }
        const waitMs = SESSION_LOGIN_RETRY_DELAY_MS * 2 ** (attempt - 1);
        console.warn(
          `[zalo] Dang nhap bang session that bai (lan ${attempt}/${SESSION_LOGIN_MAX_ATTEMPTS}), thu lai sau ${waitMs / 1000}s:`,
          detail
        );
        await this.delay(waitMs);
      }
    }
    return null;
  }

  private async loginWithQr(zalo: Zalo): Promise<API> {
    console.log("[zalo] Chua co session hop le - can dang nhap qua QR.");
    return zalo.loginQR({}, (event) => {
      switch (event.type) {
        case LoginQRCallbackEventType.QRCodeGenerated:
          event.actions
            .saveToFile(this.options.qrPath)
            .then(() =>
              console.log(
                `[zalo] Da luu QR code tai ${this.options.qrPath} - mo anh nay va quet bang tai khoan Zalo dung cho bot.`
              )
            )
            .catch((err: unknown) => console.warn("[zalo] Khong the luu QR ra file:", err));
          break;
        case LoginQRCallbackEventType.QRCodeScanned:
          console.log(`[zalo] QR da duoc quet boi: ${event.data.display_name}`);
          break;
        case LoginQRCallbackEventType.QRCodeExpired:
          console.warn("[zalo] QR code het han, dang tao lai...");
          event.actions.retry();
          break;
        case LoginQRCallbackEventType.QRCodeDeclined:
          console.warn("[zalo] Dang nhap QR bi tu choi tren dien thoai.");
          break;
        case LoginQRCallbackEventType.GotLoginInfo:
          saveZaloCredentials(this.options.sessionPath, {
            imei: event.data.imei,
            cookie: event.data.cookie,
            userAgent: event.data.userAgent,
          });
          console.log(
            `[zalo] Da luu session vao ${this.options.sessionPath} - lan khoi dong sau se khong can quet QR nua.`
          );
          break;
      }
    });
  }

  private registerListener(api: API): void {
    api.listener.on("connected", () => {
      this.setConnectionState(true);
      console.log(`[zalo] Listener (${this.label}) da ket noi WebSocket thanh cong.`);
    });
    api.listener.on("message", (message) => {
      console.log(`[zalo] Nhan tin nhan tu ${message.data.uidFrom} (thread=${message.threadId}, type=${message.type})`);
      // Ghi tieng vong NGAY o day (dong bo, truoc handleMessage): tin DM chinh tai khoan nay gui ra ma Zalo da luu.
      if (message.isSelf && message.type === ThreadType.User) this.dmEchoes.observe(message.threadId);
      this.handleMessage(api, message).catch((err: unknown) => {
        console.error("[zalo] Loi khong xu ly duoc khi xu ly tin nhan:", err);
      });
    });
    api.listener.on("group_event", (event) => {
      console.log(`[zalo] Nhan group_event type=${event.type} isSelf=${event.isSelf} thread=${event.threadId}`);
      this.handleGroupEvent(api, event).catch((err: unknown) => {
        console.error("[zalo] Loi khong xu ly duoc khi xu ly group_event:", err);
      });
    });
    api.listener.on("error", (err) => {
      console.warn("[zalo] Loi tu listener:", err);
    });
    api.listener.on("closed", (code, reason) => {
      this.setConnectionState(false);
      console.warn(`[zalo] Ket noi (${this.label}) bi dong (code=${code}): ${reason}`);
      this.scheduleReconnect();
    });
    api.listener.on("disconnected", (code, reason) => {
      // 2026-12-07 (chu bot): danh dau mat ket noi NGAY de tro li len cam group (zca-js tu ket noi lai -> "connected").
      this.setConnectionState(false);
      console.warn(`[zalo] Bi ngat ket noi (${this.label}, code=${code}): ${reason}`);
    });
  }

  private async handleMessage(api: API, message: Message): Promise<void> {
    if (message.isSelf) {
      await this.handleSelfMessage(message);
      return;
    }

    // Tai khoan tro li (2026-12-05): chan TRUOC moi thu (kiem duyet, upsertUserProfile...) - tro li khong phai con
    // cam group thi im tuyet doi trong group, va 1 tin chi duoc 1 tai khoan xu ly. Xem accountPool.ts.
    const pool = this.options.pool;
    // uid Zalo KHAC NHAU theo tai khoan nhin (do that 2026-12-05): khach nhan THANG vao tro li thi uidFrom la uid theo
    // tro li. Doi ve uid theo bot chinh (uid cua he thong: ledger, link, dashboard, affinity) TRUOC moi viec khac; tra
    // loi van vao message.threadId (uid theo tai khoan nay). Khong doi duoc -> khong lam gi (ghi nham sang "nguoi khac"
    // te hon khong tra loi), bao admin.
    let userId = message.data.uidFrom;
    if (pool && message.type === ThreadType.User) {
      try {
        userId = await pool.toCanonicalUid(this, message.data.uidFrom);
      } catch (err) {
        this.reportUntranslatedUser(message, err);
        return;
      }
    }
    // group id theo bot chinh (id cua he thong). Tro li cam group (2026-12-07) thay group bang id KHAC - doi qua ID
    // chung; gui/xoa/kick/mention van dung id theo tai khoan nay (message.threadId, message.data.uidFrom).
    let groupId = message.threadId;
    let untranslatedGroupUser: unknown = null;
    if (pool) {
      // Tin cua chinh cac tai khoan trong pool (vd tro li tung cam group tra loi) - khong bao gio xu ly cua nhau.
      // Xet ca uid goc (pool hoc uid cac tai khoan theo goc nhin tung con - learnMemberViews) lan uid da doi.
      if (pool.isMemberUid(message.data.uidFrom) || pool.isMemberUid(userId)) return;
      if (message.type === ThreadType.Group) {
        if (!pool.isGroupLeader(this)) return;
        if (pool.translatesFor(this)) {
          const canonicalGroup = await this.canonicalGroupId(api, message.threadId);
          if (canonicalGroup === null || !this.isCustomerGroup(canonicalGroup)) return;
          groupId = canonicalGroup;
          try {
            userId = await pool.toCanonicalUid(this, message.data.uidFrom);
          } catch (err) {
            untranslatedGroupUser = err;
          }
          if (pool.isMemberUid(userId)) return;
        } else if (this.isHelper && !this.isCustomerGroup(message.threadId)) {
          return;
        }
        const cliMsgId = message.data.cliMsgId;
        const claimUser = untranslatedGroupUser === null ? userId : `local:${message.data.uidFrom}`;
        if (
          cliMsgId !== undefined &&
          cliMsgId !== null &&
          String(cliMsgId) !== "" &&
          !pool.claimGroupMessage(`${groupId}:${claimUser}:${String(cliMsgId)}`)
        ) {
          return;
        }
      } else {
        // Ghi CA tin khong co chu (the "ban moi" khi khach chap nhan ket ban): khach dang chat voi tai khoan nay.
        pool.recordInboundDm(userId, this);
      }
    }

    // "ref <ma>" go trong group khach hang (2026-12-10, chu bot): xoa tin (lo ma doi tac) + nhac nhan rieng. Dat
    // TRUOC kiem duyet de khong bao gio bi tinh la vi pham (vd ma trung tu cam).
    if (
      message.type === ThreadType.Group &&
      (await this.handleGroupRefCommand(api, message, groupId, untranslatedGroupUser === null ? userId : null))
    ) {
      return;
    }
    // Kiem duyet group khach hang (2026-12-02) - TRUOC moi viec khac, ke ca tin dang the link (ma
    // extractMessageText ben duoi bo qua): tin vi pham bi xoa va bot KHONG tra loi gi.
    if (message.type === ThreadType.Group && (await this.moderateGroupMessage(api, message, groupId))) return;
    // Anh QR moi vao nhom Zalo khac (2026-12-25, chu bot): xu ly y nhu go link moi - xoa + chan vao lai ngay.
    const qrText = await this.readPhotoQr(message);
    if (
      message.type === ThreadType.Group &&
      qrText !== null &&
      (await this.moderateGroupMessage(api, message, groupId, qrText))
    ) {
      return;
    }
    // Anh san pham co QR (khach bam "Chia se" tu app Shopee, 2026-12-25): lay link TRUOC buoc xoa anh ben duoi - anh
    // loai nay khong bi xoa ma duoc tra link nhu tin co link.
    const photoLink = photoProductLinks(message, qrText);
    // Anh/video/file/ghi am trong group khach hang (2026-12-09): xoa + nhac gui link. Khach chua doi duoc uid (tro li
    // cam group) van bi xoa tin, chi khong nhan cau nhac (moc 24 gio luu theo uid bot chinh).
    if (
      message.type === ThreadType.Group &&
      photoLink === null &&
      (await this.handleGroupMedia(api, message, groupId, untranslatedGroupUser === null ? userId : null))
    ) {
      return;
    }
    // Tro li cam group ma khong doi duoc uid khach (Ad rot truoc khi kip doi san): khong tao link (ghi nham sang
    // "nguoi khac" te hon khong tra loi), bao admin. Kiem duyet o tren van chay (chi can id theo tai khoan nay).
    if (untranslatedGroupUser !== null) {
      this.reportUntranslatedUser(message, untranslatedGroupUser, this.groupName(groupId));
      return;
    }

    const text = extractMessageText(message.data.content) ?? photoLink;
    if (text === null) return;
    this.options.ledgerStore.upsertUserProfile("zalo", userId, message.data.dName ?? "");

    // Tin nhan KHONG CO NOI DUNG CHU -> im lang tuyet doi (2026-10-01, bug that tren instance
    // "instance A"): khi khach CHAP NHAN loi moi ket ban, Zalo day vao thread DM mot tin nhan noi
    // dung rong. Truoc day no di tiep xuong nhanh FAQ, classifier bi goi voi chuoi rong va Anthropic tra 400,
    // bot gui cau "ngoai pham vi" cho nguoi chua he hoi gi - khong duoc coi la mot cau hoi/lenh. Trong GROUP tin rong se roi vao nhanh
    // "khong co link" va bi tra USAGE_TEXT.
    // Dat SAU upsertUserProfile co chu dich: van ghi lai ten hien thi cua khach (ham do tu bo qua
    // ten rong), chi bo qua phan dinh tuyen lenh/link/FAQ - chuoi rong khong the la ca 3 thu do.
    if (text.trim() === "") return;

    // T2.3: lenh "xemhh" chi hoat dong trong tin nhan rieng (DM), khong phai group - tranh
    // thanh vien khac trong group vo tinh kich hoat link ca nhan cua nguoi khac (link dashboard
    // se lo hoa hong/don hang ca nhan neu bot lo tra loi trong group).
    if (message.type === ThreadType.User) {
      if (isDashboardCommand(text)) {
        await this.sendDashboardLinkDirect(api, userId, false, message.threadId);
        return;
      }

      // "ref <ma>" (2026-11-17): TRUOC FAQ nen chay ca khi thread bi khoa FAQ (giong xemhh) - day la quyen loi
      // tien cua user, khong duoc im vi admin dang chat.
      const refCode = parseRefCommand(text);
      if (refCode !== null && this.options.registerPartnerReferral) {
        await this.handleRefCommand(api, userId, refCode, message.threadId);
        return;
      }

      // 2026-09-10 (feedback that tu user cuoi): nhieu nguoi ngai gui link trong group vi so thanh
      // vien khac biet minh dang mua gi, nen DM gui link san pham cung duoc tra link hoan tien y
      // het trong group (dung chung processProductLinks). Khac group o DUY NHAT cach gui reply:
      // khong tag @ten, vi mention chi co y nghia trong group.
      const dmLinks = extractProductUrls(text);
      if (dmLinks.length === 0) {
        // Truoc 2026-09-13 nhanh nay IM LANG tuyet doi (quyet dinh goc 2026-08-17, tai khang dinh
        // 2026-08-21). Gio thu nhan dien cau hoi FAQ truoc - KHONG nhan ra chu de nao thi VAN im
        // lang y nhu cu (faqService.resolve tra null), nen hanh vi chi mo rong chu khong dao nguoc.
        await this.maybeAnswerFaq(api, message, text, userId);
        return;
      }

      // DM chao mung chay SONG SONG voi buoc tao link (2026-11-06, toi uu toc do) nhung tin tra
      // link van CHO no gui xong: trong DM ca hai cung mot thread nen thu tu "chao truoc, link sau"
      // phai giu nguyen. maybeSendWelcomeMessage tu nuot loi nen await o day khong bao gio nem.
      // Tha tim ngay khi nhan ra link (2026-12-03, chu bot: DM cung tha tim nhu group - dao quyet dinh
      // 2026-09-24 "chi lam trong group"). Khong await, cung ly do nhanh group ben duoi.
      const hearted = this.reactHeart(api, message);
      // Khach nhan DM cho tai khoan nao thi tai khoan do chao (khong qua pool) - tro li bi cam van khong chuyen con.
      const welcomeSent = this.maybeSendWelcomeMessage(api, userId, false, message.threadId);
      await this.processProductLinks(userId, dmLinks, "dm", async (body, options) => {
        await welcomeSent;
        await this.sendTrackedDirect(api, message.threadId, { text: body }, options?.spans);
      });
      await Promise.all([hearted, welcomeSent]);
      return;
    }

    // Ghi nhan group nay vao danh sach chon thong bao (/admin/settings) - dat TRUOC nhanh "khong co
    // link" de group van duoc ghi nhan du tin nhan dau tien thay duoc khong phai link san pham.
    // Tro li khong ghi group: zalo_groups luu id THEO BOT CHINH.
    if (!pool?.translatesFor(this)) await this.maybeRegisterGroup(api, message.threadId);

    // "xemhh" trong group (2026-11-12, yeu cau chu bot): truoc day roi vao nhanh "khong co link"
    // ben duoi va nhan USAGE_TEXT. Link dashboard VAN chi di qua DM (ly do o comment T2.3 tren),
    // group chi nhan 1 cau bao.
    // Tha tim KHONG await, giong nhanh link ben duoi: lenh duoc gui di ngay, tin tra loi khong doi.
    const isXemhh = isDashboardCommand(text);
    const links = isXemhh ? [] : extractProductUrls(text);

    // Truong/pho nhom (admin Zalo cua group) chat trong group (2026-12-09, chu bot): bot IM, ke ca "xemhh" - chi link san
    // pham moi duoc tra nhu khach thuong. Xet bang id theo tai khoan nay; danh sach truong/pho nho 10 phut moi group,
    // loi mang -> coi nhu thanh vien thuong (tra loi nhu truoc).
    if (links.length === 0 && (await this.isGroupManager(api, message.threadId, message.data.uidFrom))) return;
    // Cau huong dan: toi da 1 lan / nguoi / group / 24 gio (2026-12-09, chu bot - truoc la 10 phut trong bo nho);
    // da nhac roi thi IM va KHONG dem vao nguong chong spam (groupFloodGuard.ts): nguoi chat binh thuong khong bi
    // tinh la spam. Link san pham van luon duoc xu ly.
    if (!isXemhh && links.length === 0 && !this.claimGroupUsageNotice(groupId, userId)) return;
    if (!this.passGroupFloodGuard(message, userId, groupId)) return;

    if (isXemhh) {
      const hearted = this.reactHeart(api, message);
      await this.handleGroupDashboardCommand(api, message, userId);
      await hearted;
      return;
    }

    if (links.length === 0) {
      await this.sendGroupReply(api, message, formatUsageText(this.options.ledgerStore.getUsageText(USAGE_TEXT)));
      return;
    }

    // 2026-09-24 (yeu cau truc tiep cua user): tha tim NGAY khi nhan ra co link san pham, TRUOC
    // khi goi API tao link - de user thay bot da nhan duoc tin trong luc cho. Co chu dich tha ca
    // khi link hoa ra khong tao duoc (vd Shopee Video): user da chap nhan doi lay phan hoi tuc thi.
    // KHONG await (2026-11-06, toi uu toc do): lenh tha tim van duoc GUI DI truoc moi viec khac (goi
    // ngay tai day), chi khong bat tin tra link phai doi Zalo xac nhan. reactHeart tu nuot loi.
    const hearted = this.reactHeart(api, message);

    // 2026-08-20 (yeu cau truc tiep cua user): DM chao mung LAN DAU user gui link san pham trong
    // group - best-effort, khong duoc lam gian doan viec xu ly link nghiep vu chinh du DM that bai
    // (vd user chan tin nhan tu nguoi la). Chay SONG SONG voi tao link: DM va tin trong group la 2
    // thread khac nhau nen khong co thu tu nao can giu.
    // DM CHU DONG (khach nhan trong group) -> qua pool: bot chinh bi cam thi tro li gui.
    const welcomeSent = this.maybeSendWelcomeMessage(api, userId, true);
    await this.processProductLinks(userId, links, "group", (body, options) =>
      this.sendGroupReply(api, message, body, options)
    );
    await Promise.all([hearted, welcomeSent]);
  }

  /**
   * Noi dung ma QR trong tin ANH (2026-12-25). Khong phai tin anh, khong co QR, hoac tai/doc anh loi -> null: tin di
   * tiep nhu anh thuong. Log chi ghi ten mien, khong ghi ca noi dung (QR co the la thong tin ca nhan/chuyen khoan).
   */
  private async readPhotoQr(message: Message): Promise<string | null> {
    const content = photoContent(message);
    if (typeof content?.href !== "string") return null;
    const startedAt = Date.now();
    try {
      const text = await readQrText(await (this.options.downloadPhoto ?? downloadZaloPhoto)(content.href));
      const summary = text === null ? "khong co" : URL.canParse(text) ? new URL(text).hostname : "khong phai link";
      console.log(`[zalo] doc QR trong anh cua ${message.data.uidFrom}: ${summary} (${Date.now() - startedAt}ms)`);
      return text;
    } catch (err) {
      console.warn(`[zalo] khong doc duoc anh cua ${message.data.uidFrom}:`, (err as Error).message);
      return null;
    }
  }

  /**
   * Duyet danh sach link san pham cua 1 tin nhan -> tao link affiliate -> gui reply, dung chung cho
   * CA group lan DM (2026-09-10). Diem khac nhau duy nhat giua 2 noi la cach gui reply, nen no duoc
   * truyen vao qua sendReply (group: kem mention @ten; DM: van ban thuan) thay vi nhan doi ca vong
   * lap nay - sua logic xu ly link o day la ap dung cho ca 2 luong.
   */
  /**
   * userSharePercent doc tu ledgerStore (khong phai tu env) vi admin doi duoc ngay tren
   * /admin/settings khong can restart - env chi con la gia tri khoi tao. Xem CLAUDE.md.
   * % rieng cua user (neu con han) thang % chung - xem getUserSharePercentFor.
   */
  private toReplyEstimate(userId: string, estimate: CommissionEstimate | null) {
    return toCommissionReplyEstimate(estimate, {
      taxPercent: this.options.commissionTaxPercent,
      platformFeePercent: this.options.commissionPlatformFeePercent,
      userSharePercent: this.options.ledgerStore.getUserSharePercentFor(
        "zalo",
        userId,
        this.options.commissionUserSharePercent
      ),
    });
  }

  private async processProductLinks(
    userId: string,
    links: string[],
    /**
     * Noi gui, chi dung de ghi log cho /admin/links. Day la cho DUY NHAT con phan biet duoc
     * group/DM: xuong den core thi ca hai deu la platform "zalo".
     */
    sourceContext: LinkSourceContext,
    sendReply: (body: string, options?: GroupReplyOptions) => Promise<void>
  ): Promise<void> {
    // Gop TRUOC khi cat theo maxLinksPerMessage: link trung khong duoc chiem cho cua san pham khac.
    const uniqueLinks = await dedupeProductUrls(links);
    const linksToProcess = uniqueLinks.slice(0, this.options.maxLinksPerMessage);
    const skippedCount = uniqueLinks.length - linksToProcess.length;
    const successMerchants = new Set<MerchantId>();

    for (const rawUrl of linksToProcess) {
      const startedAt = Date.now();
      try {
        const result = await this.resolver.resolve({ url: rawUrl, platform: "zalo", userId, sourceContext });
        const resolvedAt = Date.now();
        successMerchants.add(result.merchant);
        // 2026-12-02 (mau tin moi cua chu bot): template co cu phap dam/mau (richText.ts) - bo cu phap
        // ra khoi chu va gui kem `styles`; "@ten" dung rieng mot dong nhu mau chu bot duyet.
        // 2026-12-14: link ShopeeFood dung tin RIENG (khong hua so tien, khong "lam sach gio").
        const formatted = result.isFood
          ? formatFoodSuccessReply(
              this.options.ledgerStore.getSuccessReplyFoodTemplate(SUCCESS_REPLY_FOOD_TEMPLATE_DEFAULT),
              result.affiliateUrl
            )
          : formatSuccessReply(
              this.options.ledgerStore.getSuccessReplyTemplate(SUCCESS_REPLY_TEMPLATE_DEFAULT),
              result.affiliateUrl,
              result.merchant,
              this.toReplyEstimate(userId, result.commissionEstimate),
              result.noCommission,
              result.productName
            );
        // DM khong co dong "@ten" nhu group nen Zalo gap "Xem them" som hon 1 dong (Zalo gap theo SO
        // DONG, do tren may that 2026-12-02/03) - them 1 dong trong sau dong dau de DM gap cung cho voi
        // group (2026-12-03, chu bot). Chen TRUOC parseRichText nen vi tri to mau tu dung.
        const reply = parseRichText(sourceContext === "dm" ? formatted.replace("\n", "\n\n") : formatted);
        await sendReply(reply.text, { mentionOnOwnLine: true, spans: reply.spans });
        // Do toc do tren bot that (2026-11-06): tach thoi gian tao link (mo short link + tra hoa
        // hong, xem dong [link-timing] cua resolver) khoi thoi gian gui tin qua Zalo.
        console.log(
          `[zalo-timing] ${sourceContext} resolve=${resolvedAt - startedAt}ms send=${Date.now() - resolvedAt}ms total=${Date.now() - startedAt}ms`
        );
      } catch (err) {
        // AppError.message chua chi tiet chan doan (vd "Affiliate API error: HTTP 400: ...") con
        // userMessage chi la cau chung chung cho user - truoc 2026-09-02 chi tiet nay bi vut di
        // hoan toan, khien moi loi tao link deu phai trace tay lai tu dau. Luon log truoc khi tra loi.
        const detail = err instanceof Error ? err.message : String(err);
        const code = err instanceof AppError ? err.code : "UNKNOWN";
        console.warn(`[zalo] tao link that bai (${code}) cho ${rawUrl}: ${detail}`);
        // Cau "gui qua nhanh" chi gui 1 lan/nguoi/10 phut (2026-12-02, su co bot auto-reply): truoc do
        // moi tin bi chan lai nhan 1 cau tra loi, va chinh cau do keo dai vong lap voi bot kia.
        if (code === "RATE_LIMITED" && !this.floodGuard.allowNotice(`rate-limited:${userId}`)) continue;
        const reply = formatLinkErrorReply(err, {
          ledgerStore: this.options.ledgerStore,
          alertThrottle: this.options.alertThrottle,
          notifyAdmin: this.options.notifyAdmin,
        });
        // 2026-12-14: cau loi cung co the mang cu phap dam (**...** trong ShopeeFoodWrongLinkError) - parse nhu tin
        // thanh cong; text khong co cu phap thi spans rong (toZaloStyles tra undefined) nen ket qua y het cu.
        const richError = parseRichText(reply.text);
        await sendReply(richError.text, { mentionOnOwnLine: reply.fromTemplate, spans: richError.spans });
      }
    }

    if (skippedCount > 0) {
      await sendReply(formatSkippedReply(linksToProcess.length, skippedCount));
    }

    if (this.options.promotionsLimit > 0) {
      for (const merchant of successMerchants) {
        try {
          const promotions = await this.resolver.getPromotions(merchant, this.options.promotionsLimit);
          if (promotions.length > 0) {
            await sendReply(formatPromotionsReply(merchant, promotions));
          }
        } catch (err) {
          console.warn(`[zalo] khong lay duoc danh sach khuyen mai (${merchant}):`, (err as Error).message);
        }
      }
    }
  }

  /**
   * Gui reply trong GROUP kem tag @dName nguoi gui o dau tin nhan - phan-hoi truc tiep cua user
   * (2026-08-20): nhieu nguoi gui link cung luc trong group thi khong biet bot dang tra loi ai.
   * Dung Mention cua zca-js (tappable, khong phai chi la text "@ten") thay vi ghep chuoi thuong.
   * Fallback ve gui van ban thuong (khong mention) neu Zalo profile khong co dName (hiem, tranh
   * hien thi "@ " truoc noi dung).
   */
  /**
   * Gui DM va GHI NHAN msgId - bat buoc dung cho MOI tin bot gui trong DM. Gui thang qua
   * api.sendMessage ma quen ghi nhan se lam bot tuong do la tin admin go tay roi TU KHOA CHINH MINH.
   */
  private async sendTrackedDirect(
    api: API,
    threadId: string,
    notification: OutgoingNotification,
    spans?: RichSpan[]
  ): Promise<void> {
    const payload = buildDirectMessagePayload(notification, spans);
    const result = (await api.sendMessage(payload, threadId, ThreadType.User)) as
      | { message?: { msgId?: number } | null; attachment?: Array<{ msgId?: number }> }
      | undefined;
    // Ghi nhan MOI msgId tra ve, khong chi result.message - xem doc comment cua collectSentMsgIds.
    for (const msgId of collectSentMsgIds(result)) {
      this.sentTracker.record(msgId, notification.text);
    }
  }

  /**
   * Tin do CHINH tai khoan bot gui ra (selfListen=true moi thay duoc - xem start()). Hai nguon: bot
   * tu gui, hoac CHU BOT mo Zalo go tay tra loi user. Nguon thu 2 la tin hieu "admin dang tu van,
   * bot im di" - day la lop chong chen ngang chinh, admin khong phai nho lenh gi ca.
   *
   * CHI xu ly DM: trong group bo qua nhu cu, neu khong bot se tu khoa minh moi lan tra link.
   */
  private async handleSelfMessage(message: Message): Promise<void> {
    if (message.type !== ThreadType.User) return;
    const faqService = this.options.faqService;
    if (faqService === undefined) return;

    const text = extractMessageText(message.data.content);
    if (text === null) return;

    const msgId = message.data.msgId === undefined ? "" : String(message.data.msgId);
    if (this.sentTracker.isOwn(msgId, text)) return;

    const threadId = message.threadId;
    const command = text.trim().toLowerCase();
    if (command === "/im") {
      faqService.muteByAdminCommand("zalo", threadId);
      return;
    }
    if (command === "/noi") {
      faqService.unmute("zalo", threadId);
      return;
    }
    faqService.muteByAdminTyping("zalo", threadId);
  }

  /** Lenh "ref <ma>": core quyet dinh, o day chi chon cau (template admin sua duoc) roi gui qua DM. */
  private async handleRefCommand(api: API, userId: string, code: string, replyTo: string = userId): Promise<void> {
    const store = this.options.ledgerStore;
    const result = this.options.registerPartnerReferral!(userId, code);
    const text = formatRefReply(result, {
      success: store.getSetting(SETTINGS_KEYS.refSuccessTemplate, REF_SUCCESS_TEMPLATE_DEFAULT),
      invalidCode: store.getSetting(SETTINGS_KEYS.refInvalidCodeTemplate, REF_INVALID_CODE_TEMPLATE_DEFAULT),
      alreadyRegistered: store.getSetting(
        SETTINGS_KEYS.refAlreadyRegisteredTemplate,
        REF_ALREADY_REGISTERED_TEMPLATE_DEFAULT
      ),
      noJoinRecord: store.getSetting(SETTINGS_KEYS.refNoJoinRecordTemplate, REF_NO_JOIN_RECORD_TEMPLATE_DEFAULT),
      notNewUser: store.getSetting(SETTINGS_KEYS.refNotNewUserTemplate, REF_NOT_NEW_USER_TEMPLATE_DEFAULT),
    });
    try {
      await this.sendTrackedDirect(api, replyTo, { text });
    } catch (err) {
      console.warn(`[zalo] Khong gui duoc tra loi lenh ref cho ${userId}:`, err);
    }
  }

  /**
   * Gui link dashboard ca nhan qua DM (lenh "xemhh"). Nem loi neu Zalo tu choi - caller tu xu ly.
   * `proactive` = khach go trong GROUP (DM chu dong, qua pool); false = tra loi DM bang chinh tai khoan nhan tin.
   */
  private async sendDashboardLinkDirect(
    api: API,
    userId: string,
    proactive = false,
    replyTo: string = userId
  ): Promise<void> {
    const { token } = this.options.ledgerStore.findOrCreateDashboardToken("zalo", userId);
    const dashboardLinkTemplate = this.options.ledgerStore.getDashboardLinkReplyTemplate(
      DASHBOARD_LINK_REPLY_TEMPLATE_DEFAULT
    );
    const notification = {
      text: formatDashboardLinkReply(dashboardLinkTemplate, `${this.options.dashboardBaseUrl}/d/${token}`, userId),
    };
    if (proactive) await this.sendProactiveDirect(api, userId, notification);
    else await this.sendTrackedDirect(api, replyTo, notification);
  }

  /**
   * "xemhh" trong group: DM link roi bao trong group (ca 2 cau deu kem @ten). DM loi BAT KY ly do
   * nao (thuong la user chan nguoi la, code 127) -> cau nho nhan rieng - KHONG bao gio lui ve gui
   * link vao group. Cau that bai khong khang dinh ly do nen dung duoc ca voi loi mang.
   */
  private async handleGroupDashboardCommand(api: API, message: Message, userId: string): Promise<void> {
    try {
      await this.sendDashboardLinkDirect(api, userId, true);
    } catch (err) {
      const rawCode = (err as { code?: unknown }).code;
      console.warn(
        `[zalo] DM link dashboard (xemhh trong group) toi ${userId} that bai (code=${typeof rawCode === "number" ? rawCode : ""}):`,
        (err as Error).message
      );
      await this.sendGroupReply(
        api,
        message,
        this.options.ledgerStore.getGroupXemhhFailedReply(GROUP_XEMHH_FAILED_REPLY_DEFAULT)
      );
      return;
    }
    await this.sendGroupReply(
      api,
      message,
      this.options.ledgerStore.getGroupXemhhSentReply(GROUP_XEMHH_SENT_REPLY_DEFAULT)
    );
  }

  /** Cau hoi trong DM khong phai "xemhh" va khong chua link - tra loi FAQ neu nhan ra chu de. */
  private async maybeAnswerFaq(api: API, message: Message, text: string, userId: string): Promise<void> {
    const faqService = this.options.faqService;
    if (faqService === undefined) return;

    const { token } = this.options.ledgerStore.findOrCreateDashboardToken("zalo", userId);
    const answer = await faqService.resolve({
      platform: "zalo",
      userId,
      threadId: message.threadId,
      question: text,
      userDisplayName: message.data.dName ?? "",
      dashboardUrl: `${this.options.dashboardBaseUrl}/d/${token}`,
      // Instance co tro li: tin bao admin ghi khach dang chat voi tai khoan nao de admin tra loi tay tu dung tai khoan.
      accountLabel: this.options.pool?.hasHelpers() ? this.label : undefined,
    });
    if (answer === null) return;
    await this.sendTrackedDirect(api, message.threadId, { text: answer });
  }

  /**
   * Tha tim len chinh tin nhan user vua gui co link san pham - group (2026-09-24) va DM (2026-12-03). Reaction ve qua listener
   * event "reaction" rieng, KHONG phai event "message", nen tim bot tu tha khong bi handleSelfMessage
   * hieu nham la admin go tay roi tu khoa FAQ (xem CLAUDE.md cua thu muc nay).
   * Best-effort: that bai chi log, tuyet doi khong chan viec tra link.
   */
  private async reactHeart(api: API, message: Message): Promise<void> {
    try {
      await api.addReaction(Reactions.HEART, {
        data: { msgId: message.data.msgId, cliMsgId: message.data.cliMsgId },
        threadId: message.threadId,
        type: message.type,
      });
    } catch (err) {
      console.warn(`[zalo] tha tim tin nhan ${message.data.msgId} that bai:`, (err as Error).message);
    }
  }

  /**
   * Kiem duyet 1 tin trong group (xem groupModeration.ts). true = tin vi pham da duoc xu ly, caller
   * dung lai. Chi group khach hang (da tick o /admin/settings) + cong tac dang bat; truong/pho nhom
   * khong bi xet. Moi lenh Zalo deu best-effort: xoa/kick that bai (bot khong phai truong/pho nhom)
   * thi van bao admin, va van KHONG tra loi trong group.
   */
  private async moderateGroupMessage(
    api: API,
    message: Message,
    canonicalGroupId: string,
    /** Noi dung QR trong anh - CHI de do link moi nhom, nhu `hidden` cua the (xem hiddenText cua findViolation). */
    qrText?: string
  ): Promise<boolean> {
    const store = this.options.ledgerStore;
    if (store.getSetting(SETTINGS_KEYS.groupModerationEnabled, "1") !== "1") return false;
    // groupId = id theo TAI KHOAN NAY (lenh Zalo: xoa/kick/chan/truong-pho nhom); canonicalGroupId de xet group khach
    // hang + ten group (2026-12-07, tro li cam group).
    const groupId = message.threadId;
    if (!store.listNotifyEnabledZaloGroups().some((g) => g.groupId === canonicalGroupId)) return false;

    const extracted =
      qrText === undefined
        ? extractModerationText(message.data.content, message.data.msgType)
        : { text: photoContent(message)?.title ?? "", hidden: qrText };
    if (extracted === null || (extracted.text.trim() === "" && extracted.hidden.trim() === "")) return false;
    const text = extracted.text;
    const violation = findViolation(text, {
      matchBannedWord: this.bannedWordMatcher(),
      isAllowedHost: this.isAllowedHost,
      allowedInviteCodes: extractGroupInviteCodes(store.getSetting(SETTINGS_KEYS.zaloGroupInviteUrl, "")),
      hiddenText: extracted.hidden,
    });
    if (violation === null) return false;

    const userId = message.data.uidFrom;
    if (await this.isGroupManager(api, groupId, userId)) return false;

    const name = message.data.dName?.trim() || "(chưa có tên)";
    const who = `${name} (zalo/${userId})`;
    const group = `"${this.groupName(canonicalGroupId)}"`;
    const quoted =
      text.trim() === ""
        ? qrText === undefined
          ? "(thẻ không có chữ, link nằm ẩn trong thẻ)"
          : "(ảnh có mã QR)"
        : `"${text.length > 200 ? `${text.slice(0, 200)}…` : text}"`;
    const reason =
      violation.kind === "group-invite"
        ? `gửi ${qrText === undefined ? "link" : "ảnh mã QR"} mời vào nhóm Zalo khác (zalo.me/g/${violation.code})`
        : violation.kind === "link"
          ? `link lạ (${violation.host})`
          : `từ cấm ("${violation.word}")`;

    let deleted = true;
    try {
      await api.deleteMessage(
        {
          data: { cliMsgId: String(message.data.cliMsgId), msgId: String(message.data.msgId), uidFrom: userId },
          threadId: groupId,
          type: ThreadType.Group,
        },
        false
      );
    } catch (err) {
      deleted = false;
      console.warn(`[zalo] kiem duyet: xoa tin ${message.data.msgId} trong ${groupId} that bai:`, (err as Error).message);
    }

    // Link moi nhom Zalo khac: kick + chan NGAY lan dau (chu bot 2026-12-02), khong dem 3 lan.
    const instantKick = violation.kind === "group-invite";
    const count = instantKick ? STRIKE_LIMIT : this.moderationStrikes.record(groupId, userId);
    console.warn(
      `[zalo] kiem duyet: ${userId} vi pham (${violation.kind}) trong ${groupId}, ${instantKick ? "kick ngay" : `lan ${count}/${STRIKE_LIMIT}`}`
    );
    const deleteNote = deleted
      ? "Đã xoá tin"
      : "KHÔNG xoá được tin (tài khoản bot phải là trưởng/phó nhóm)";

    if (count < STRIKE_LIMIT) {
      this.notifyAdminSafe(
        `🚫 ${deleteNote} của ${who} trong group ${group}: ${quoted}\nLý do: ${reason}. Vi phạm lần ${count}/${STRIKE_LIMIT} trong 24 giờ — tới lần ${STRIKE_LIMIT} bot sẽ kick và chặn vào lại.`
      );
      return true;
    }

    this.moderationStrikes.reset(groupId, userId);
    // CHAN TRUOC, KICK SAU (bug that 2026-12-02, mot khach): Zalo chi cho chan nguoi CON trong nhom -
    // kick truoc thi lenh chan tra "Nhóm không có thành viên." va nguoi do vao lai duoc. "Chặn khỏi nhóm"
    // cua Zalo von dua nguoi do ra khoi nhom luon; lenh kick sau do chi la du phong (loi luc do thuong la
    // nguoi do da ra roi, nen chan thanh cong = coi nhu da ra khoi nhom).
    let blocked = true;
    try {
      await api.addGroupBlockedMember(userId, groupId);
    } catch (err) {
      blocked = false;
      console.warn(`[zalo] kiem duyet: chan ${userId} vao lai ${groupId} that bai:`, (err as Error).message);
    }
    let kicked = true;
    try {
      await api.removeUserFromGroup(userId, groupId);
    } catch (err) {
      kicked = blocked;
      if (!blocked) {
        console.warn(`[zalo] kiem duyet: kick ${userId} khoi ${groupId} that bai:`, (err as Error).message);
      }
    }
    const action =
      kicked && blocked
        ? `⛔ Đã kick ${who} khỏi group ${group} và chặn vào lại`
        : kicked
          ? `⛔ Đã kick ${who} khỏi group ${group} (nhưng KHÔNG chặn vào lại được)`
          : `⚠️ KHÔNG kick được ${who} khỏi group ${group} (tài khoản bot phải là trưởng/phó nhóm) — anh vào kick tay giúp`;
    const why = instantKick
      ? `vì gửi ${qrText === undefined ? "link" : "ảnh mã QR"} mời vào nhóm Zalo khác (kick ngay lần đầu)`
      : `vì vi phạm ${STRIKE_LIMIT} lần trong 24 giờ`;
    this.notifyAdminSafe(
      `${action} ${why}.\nTin ${instantKick ? "vi phạm" : "cuối"} (${deleted ? "đã xoá" : "chưa xoá được"}): ${quoted}\nLý do: ${reason}.` +
        (kicked && blocked ? "\nBắt nhầm thì gỡ chặn trong Zalo: group → Quản lý nhóm → Chặn khỏi nhóm." : "")
    );
    return true;
  }

  /** Moc "da nhac cau huong dan" (group, user theo bot chinh) - xem GROUP_USAGE_NOTICE_WINDOW_MS. */
  private claimGroupUsageNotice(canonicalGroupId: string, userId: string): boolean {
    return this.options.ledgerStore.tryClaimGroupUsageNotice(
      canonicalGroupId,
      userId,
      Date.now(),
      GROUP_USAGE_NOTICE_WINDOW_MS
    );
  }

  /**
   * Tin anh/video/file/ghi am trong group khach hang (2026-12-09, chu bot): xoa cho ca group roi tra cau huong dan
   * (anh co link/QR san pham khong toi day - xem photoProductLinks)
   * kem @ten neu nguoi do chua nhan trong 24 gio. true = da xu ly, caller dung lai. Cung dieu kien voi kiem duyet:
   * cong tac group_moderation_enabled, chi group khach hang, truong/pho nhom khong bi dung toi. KHONG phai vi pham
   * (khong dem 3 lan, khong bao admin). `canonicalUserId` null = khong doi duoc uid -> chi xoa.
   */
  private async handleGroupMedia(
    api: API,
    message: Message,
    canonicalGroupId: string,
    canonicalUserId: string | null
  ): Promise<boolean> {
    const msgType = message.data.msgType;
    if (msgType === undefined || !DELETABLE_GROUP_MEDIA_MSG_TYPES.has(msgType)) return false;
    const store = this.options.ledgerStore;
    if (store.getSetting(SETTINGS_KEYS.groupModerationEnabled, "1") !== "1") return false;
    if (!this.isCustomerGroup(canonicalGroupId)) return false;
    const groupId = message.threadId;
    const uidFrom = message.data.uidFrom;
    if (await this.isGroupManager(api, groupId, uidFrom)) return false;

    try {
      await api.deleteMessage(
        {
          data: { cliMsgId: String(message.data.cliMsgId), msgId: String(message.data.msgId), uidFrom },
          threadId: groupId,
          type: ThreadType.Group,
        },
        false
      );
    } catch (err) {
      console.warn(`[zalo] xoa tin ${msgType} ${message.data.msgId} trong ${groupId} that bai:`, (err as Error).message);
    }

    if (canonicalUserId === null) return true;
    store.upsertUserProfile("zalo", canonicalUserId, message.data.dName ?? "");
    if (!this.claimGroupUsageNotice(canonicalGroupId, canonicalUserId)) return true;
    if (!this.passGroupFloodGuard(message, canonicalUserId, canonicalGroupId)) return true;
    await this.sendGroupReply(api, message, formatUsageText(store.getUsageText(USAGE_TEXT)), { quote: false });
    return true;
  }

  /**
   * "ref <ma>" go trong GROUP (2026-12-10, chu bot): ma doi tac chi nhap duoc qua DM, go trong group la lo ma cho ca
   * group. Xoa tin cho ca group roi tra loi @ten nhac nhan rieng. KHONG phai vi pham (khong dem 3 lan, khong bao
   * admin), khong an moc cau huong dan 24 gio, khong dang ky ma. Cung dieu kien voi kiem duyet: cong tac
   * group_moderation_enabled, chi group khach hang, truong/pho nhom khong bi dung toi. true = da xu ly.
   * `canonicalUserId` null = tro li cam group chua doi duoc uid: van xoa + tra loi (cau tra loi khong cham du lieu).
   */
  private async handleGroupRefCommand(
    api: API,
    message: Message,
    canonicalGroupId: string,
    canonicalUserId: string | null
  ): Promise<boolean> {
    const text = extractMessageText(message.data.content);
    if (text === null || parseRefCommand(text) === null) return false;
    const store = this.options.ledgerStore;
    if (store.getSetting(SETTINGS_KEYS.groupModerationEnabled, "1") !== "1") return false;
    if (!this.isCustomerGroup(canonicalGroupId)) return false;
    const groupId = message.threadId;
    const uidFrom = message.data.uidFrom;
    if (await this.isGroupManager(api, groupId, uidFrom)) return false;

    try {
      await api.deleteMessage(
        {
          data: { cliMsgId: String(message.data.cliMsgId), msgId: String(message.data.msgId), uidFrom },
          threadId: groupId,
          type: ThreadType.Group,
        },
        false
      );
    } catch (err) {
      console.warn(`[zalo] xoa tin "ref" ${message.data.msgId} trong ${groupId} that bai:`, (err as Error).message);
    }

    if (!this.passGroupFloodGuard(message, canonicalUserId ?? `local:${uidFrom}`, canonicalGroupId)) return true;
    await this.sendGroupReply(
      api,
      message,
      store.getSetting(SETTINGS_KEYS.groupRefDmOnlyReply, GROUP_REF_DM_ONLY_REPLY_DEFAULT),
      { quote: false }
    );
    return true;
  }

  /** Bien dich lai danh sach tu cam chi khi admin vua sua (so chuoi goc), khong phai moi tin nhan. */
  private bannedWordMatcher(): BannedWordMatcher {
    const raw = this.options.ledgerStore.getSetting(SETTINGS_KEYS.groupBannedWords, DEFAULT_BANNED_WORDS.join("\n"));
    if (this.bannedWordsCache?.raw !== raw) {
      this.bannedWordsCache = { raw, matcher: compileBannedWords(parseBannedWords(raw)) };
    }
    return this.bannedWordsCache.matcher;
  }

  /**
   * Truong/pho nhom khong bi kiem duyet (vd tai khoan ca nhan cua chu bot dang lam pho nhom gui link
   * Facebook). Chi goi getGroupInfo khi DA co vi pham, nho 10 phut moi group. Loi mang -> coi nhu
   * thanh vien thuong (xoa nham tin cua pho nhom con hon de lot tin bay).
   */
  private async isGroupManager(api: API, groupId: string, userId: string): Promise<boolean> {
    const cached = this.groupManagersCache.get(groupId);
    if (cached && Date.now() - cached.at < GROUP_MANAGERS_CACHE_MS) return cached.ids.has(userId);
    try {
      const info = (await api.getGroupInfo(groupId)).gridInfoMap?.[groupId] as
        | { adminIds?: string[]; creatorId?: string }
        | undefined;
      const ids = new Set<string>([...(info?.adminIds ?? []), ...(info?.creatorId ? [info.creatorId] : [])]);
      this.groupManagersCache.set(groupId, { ids, at: Date.now() });
      return ids.has(userId);
    } catch (err) {
      console.warn(`[zalo] kiem duyet: khong lay duoc truong/pho nhom cua ${groupId}:`, (err as Error).message);
      return false;
    }
  }

  /**
   * Chot chong spam cho 1 tin trong group ma bot SAP tra loi (xem groupFloodGuard.ts). false = bo qua
   * hoan toan tin do (khong tha tim, khong tra loi, khong tao link). Lan dau chan 1 nguoi -> bao admin.
   */
  private passGroupFloodGuard(message: Message, userId: string, canonicalGroupId: string): boolean {
    const verdict = this.floodGuard.checkIncoming(message.threadId, userId);
    if (verdict.allowed) return true;
    if (verdict.justBlocked) {
      const name = message.data.dName?.trim() || "(chưa có tên)";
      console.warn(
        `[zalo] chong spam: tam im voi ${userId} trong group ${message.threadId} toi ${new Date(verdict.mutedUntilMs).toISOString()}`
      );
      this.notifyAdminSafe(
        `⚠️ Chặn spam: bot tạm ngừng trả lời ${name} (zalo/${userId}) trong group "${this.groupName(canonicalGroupId)}" ` +
          `${formatMinutes(verdict.mutedUntilMs - Date.now())} vì gửi quá nhiều tin cần bot trả lời trong thời gian ngắn ` +
          `— có thể là bot tự động trả lời. Nếu đúng, hãy xoá tài khoản này khỏi group.`
      );
    }
    return false;
  }

  private groupName(groupId: string): string {
    return this.options.ledgerStore.listZaloGroups().find((g) => g.groupId === groupId)?.name || groupId;
  }

  private notifyAdminSafe(text: string): void {
    const notify = this.options.notifyAdmin;
    if (!notify) return;
    notify(text).catch((err: unknown) => {
      console.warn("[zalo] gui canh bao chong spam cho admin that bai:", (err as Error).message);
    });
  }

  /**
   * Chot thu hai cua chong spam: tong so tin bot gui vao 1 group. Qua nguong -> bo tin, ngung tra loi
   * ca group mot luc va bao admin 1 lan. Ap cho MOI tin tra loi trong group (sendGroupReply + chao bu).
   */
  private allowGroupReply(groupId: string): boolean {
    const verdict = this.floodGuard.checkGroupReply(groupId);
    if (verdict.allowed) return true;
    if (verdict.justPaused) {
      console.warn(
        `[zalo] chong spam: tam ngung tra loi group ${groupId} toi ${new Date(verdict.pausedUntilMs).toISOString()}`
      );
      this.notifyAdminSafe(
        `⚠️ Chặn spam: bot gửi quá nhiều tin vào group "${this.groupName(groupId)}" trong 1 phút nên tạm ngừng trả lời ` +
          `cả group ${formatMinutes(verdict.pausedUntilMs - Date.now())}. Hãy vào group kiểm tra có bot tự động trả lời không.`
      );
    }
    return false;
  }

  private async sendGroupReply(
    api: API,
    message: Message,
    body: string,
    options: GroupReplyOptions = {}
  ): Promise<void> {
    if (!this.allowGroupReply(message.threadId)) return;
    const dName = message.data.dName?.trim();
    let content: MessageContent;
    if (!dName) {
      const styles = toZaloStyles(options.spans);
      content = styles ? { msg: body, styles } : { msg: body };
    } else {
      const mention = `@${dName}`;
      const prefix = `${mention}${options.mentionOnOwnLine ? "\n" : " "}`;
      const styles = toZaloStyles(options.spans, prefix.length);
      content = {
        msg: `${prefix}${body}`,
        mentions: [{ pos: 0, uid: message.data.uidFrom, len: mention.length }],
        ...(styles ? { styles } : {}),
      };
    }

    // 2026-12-11 (chu bot): tra loi THEO KIEU REPLY tin cua khach (trich dan tin goc) thay vi tin cung cap - group
    // dong nguoi thi nhin la biet bot dang tra loi tin nao. `message.data` la tin theo goc nhin CHINH tai khoan dang
    // gui (tro li cam group thi la tin tro li nhan) nen msgId/cliMsgId dung voi thread dang gui.
    if (options.quote === false || !canQuoteGroupMessage(message.data)) {
      await api.sendMessage(content, message.threadId, message.type);
      return;
    }
    try {
      await api.sendMessage({ ...content, quote: message.data }, message.threadId, message.type);
    } catch (err) {
      // Zalo TU CHOI trich dan (loi co ma so tu server) -> gui lai tin thuong: link hoan tien khong duoc mat chi vi
      // khong reply duoc. Loi KHONG co ma (mang/timeout) thi nem ra nhu cu - gui lai co the thanh 2 tin trung.
      const code = zaloErrorCode(err);
      if (code === null) throw err;
      console.warn(
        `[zalo] tra loi kieu reply tin ${message.data.msgId} (msgType=${message.data.msgType ?? ""}) bi tu choi (code=${code}), gui tin thuong:`,
        (err as Error).message
      );
      await api.sendMessage(content, message.threadId, message.type);
    }
  }

  /**
   * DM chao mung 1 LAN DUY NHAT toi user vua gui link san pham DAU TIEN trong group (2026-08-20,
   * yeu cau truc tiep cua user). LedgerStore.tryClaimWelcomeMessage() dam bao chi lan goi DAU
   * TIEN moi thuc su gui (INSERT unique, an toan voi race) - cac lan sau (userId da co trong bang
   * welcome_messages) khong lam gi ca, khong gui lai. Best-effort: loi gui (vd user chan tin nhan
   * tu nguoi la) chi log canh bao, KHONG throw len tren de khong lam gian doan xu ly link chinh.
   */
  /**
   * URL trang So tay hoan tien cua CHINH instance nay (/so-tay, xem src/api/handbookHtml.ts) - suy
   * ra tu dashboardBaseUrl chu khong hardcode, vi moi chu bot la 1 deployment rieng voi domain
   * rieng (xem muc "Trien khai nhieu chu bot" trong CLAUDE.md). Truoc 2026-09-28 cho nay la 1 link
   * Google Docs co dinh dung chung cho moi instance.
   */
  private handbookUrl(): string {
    return `${this.options.dashboardBaseUrl}/so-tay`;
  }

  /**
   * DM CHU DONG (khong phai tra loi tin khach vua nhan): co pool thi qua pool.sendDirect (bot chinh bi cam -> tro li
   * gui, ghi affinity); khong co pool thi gui bang `api` nhu truoc 2026-12-05. `friendRequest` = gui loi moi ket ban
   * tu CHINH tai khoan se DM, ngay truoc DM (chao nguoi moi join).
   */
  private async sendProactiveDirect(
    api: API,
    userId: string,
    notification: OutgoingNotification,
    opts: { friendRequest?: boolean } = {}
  ): Promise<void> {
    const pool = this.options.pool;
    if (!pool) {
      if (opts.friendRequest) await this.sendFriendRequestBestEffort(api, userId);
      await this.sendTrackedDirect(api, userId, notification);
      return;
    }
    await pool.sendDirect(userId, notification, {
      beforeSend: opts.friendRequest ? (member, targetUid) => member.sendFriendRequestFromSelf(targetUid) : undefined,
    });
  }

  /** `proactive` = khach gui link dau tien trong GROUP (qua pool); false = trong DM (tai khoan nhan tin chao). */
  private async maybeSendWelcomeMessage(
    api: API,
    userId: string,
    proactive: boolean,
    replyTo: string = userId
  ): Promise<void> {
    const isFirstTime = this.options.ledgerStore.tryClaimWelcomeMessage("zalo", userId);
    if (!isFirstTime) return;

    try {
      const welcomeTemplate = this.options.ledgerStore.getWelcomeMessageTemplate(WELCOME_MESSAGE_TEMPLATE_DEFAULT);
      const userSharePercent = this.options.ledgerStore.getUserSharePercentFor(
        "zalo",
        userId,
        this.options.commissionUserSharePercent
      );
      const withdrawalThresholdVnd = this.options.ledgerStore.getWithdrawalThresholdVnd(
        this.options.withdrawalThresholdVnd
      );
      const { token } = this.options.ledgerStore.findOrCreateDashboardToken("zalo", userId);
      const dashboardUrl = `${this.options.dashboardBaseUrl}/d/${token}`;
      const notification = {
        text: formatWelcomeReply(welcomeTemplate, userSharePercent, withdrawalThresholdVnd, dashboardUrl),
      };
      if (proactive) await this.sendProactiveDirect(api, userId, notification);
      else await this.sendTrackedDirect(api, replyTo, notification);
    } catch (err) {
      console.warn(`[zalo] gui DM chao mung toi ${userId} that bai:`, (err as Error).message);
    }
  }

  /**
   * Xu ly event "group_event" cua zca-js - hien CHI quan tam loai JOIN (co thanh vien moi duoc them
   * vao group). KHONG dung event.isSelf de loc bo ca event - field nay dung true khong chi khi bot
   * la nguoi DUOC add, ma CA KHI chinh tai khoan bot la actor thuc hien hanh dong add/xoa (rat pho
   * bien: chu bot dung chinh tai khoan dang login cho bot de tu quan ly group) - loc theo isSelf se
   * bo sot dung truong hop nay (phat hien 2026-09-07 tu test that cua user, xem selfListen o start()).
   * Thay vao do, tu loc TUNG PHAN TU trong updateMembers trung uid cua chinh bot (qua api.getOwnId(),
   * dong bo - khong phai Promise) - chi bo qua dung phan tu do, khong bo qua ca event.
   */
  private async handleGroupEvent(api: API, event: GroupEvent): Promise<void> {
    if (event.type !== GroupEventType.JOIN) return;
    // Tai khoan tro li (2026-12-05): chi con cam group chao nguoi moi - khong thi 1 nguoi join nhan 3 DM.
    const pool = this.options.pool;
    if (pool && !pool.isGroupLeader(this)) return;

    const ownUid = api.getOwnId();
    // Tro li cam group (2026-12-07): group id + uid theo tai khoan nay -> doi ve id theo bot chinh; chi group khach
    // hang (tro li co the o group rieng cua no).
    const translating = pool?.translatesFor(this) ?? false;
    const groupId = translating ? await this.canonicalGroupId(api, event.threadId) : event.threadId;
    if (groupId === null) return;
    // Ghi nhan vao danh sach user NGAY (2026-10-09) - khong phai doi lan dong bo ke tiep (chi chay
    // luc dang nhap) moi thay nguoi vua join tren /admin/users de cau hinh % hoa hong rieng.
    const isCustomerGroup = this.isCustomerGroup(groupId);
    if (translating && !isCustomerGroup) return;
    for (const member of event.data.updateMembers) {
      if (member.id === ownUid) continue;
      // Tai khoan tro li vua duoc add vao group - khong phai khach.
      if (pool?.isMemberUid(member.id)) continue;
      let userId = member.id;
      if (translating) {
        try {
          userId = await pool!.toCanonicalUid(this, member.id);
        } catch (err) {
          // Nguoi moi join luc Ad rot: chua co uid theo Ad -> khong chao, khong ket ban (ghi sai nguoi con te hon).
          console.warn(`[zalo] ${(err as Error).message} - bo qua chao nguoi moi join.`);
          continue;
        }
        if (pool!.isMemberUid(userId)) continue;
      }
      if (isCustomerGroup) {
        this.options.ledgerStore.upsertZaloKnownUser(groupId, userId);
        this.options.ledgerStore.upsertUserProfile("zalo", userId, member.dName ?? "");
      }
      await this.maybeSendGroupJoinWelcome(api, userId, member.dName ?? "", event.threadId, member.id);
    }
  }

  /**
   * DM chao mung 1 LAN DUY NHAT NGAY LUC user vua duoc ADD vao group (2026-09-07, yeu cau truc tiep
   * cua user - truoc do phai doi user tu gui link san pham dau tien moi co DM chao, khien user moi
   * khong biet cach dung phai nhan tin hoi admin). tryClaimGroupJoinMessage dam bao chi gui 1 lan/
   * user (bang RIENG voi welcome_messages, xem ledgerStore.ts). Best-effort giong maybeSendWelcomeMessage
   * o tren: loi gui (vd user chan tin nhan tu nguoi la) chi log canh bao, khong throw len tren.
   */
  private async maybeSendGroupJoinWelcome(
    api: API,
    userId: string,
    displayName: string,
    groupId: string,
    /** uid nguoi do theo TAI KHOAN NAY (mention khi chao bu trong group) - khac userId khi tro li cam group. */
    localUserId: string = userId
  ): Promise<void> {
    const isFirstTime = this.options.ledgerStore.tryClaimGroupJoinMessage("zalo", userId);
    if (!isFirstTime) return;

    try {
      const template = this.options.ledgerStore.getGroupJoinWelcomeTemplate(GROUP_JOIN_WELCOME_TEMPLATE_DEFAULT);
      const { token } = this.options.ledgerStore.findOrCreateDashboardToken("zalo", userId);
      // Loi moi ket ban gui TRUOC DM, tu CHINH tai khoan se DM (2026-12-05: bot chinh bi cam -> tro li vua moi ket
      // ban vua chao). Qua pool, loi cuoi cung nem ra la loi cua tai khoan CUOI da thu nen nhanh catch phan loai
      // dung: 122/127 -> chao bu trong group; moi tai khoan deu 120 -> khong chao bu (pool da bao admin).
      await this.sendProactiveDirect(
        api,
        userId,
        {
          text: formatGroupJoinWelcomeReply(template, this.handbookUrl(), `${this.options.dashboardBaseUrl}/d/${token}`),
        },
        { friendRequest: true }
      );
    } catch (err) {
      const detail = (err as Error).message;
      // `code` cua ZaloApiError - la error_code that cua Zalo khi Zalo CO tra loi va tu choi; loi
      // mang/timeout khong co field nay. Log luon de con phat hien bien the thong bao moi.
      const code = zaloErrorCode(err);
      console.warn(`[zalo] gui DM chao mung (group join) toi ${userId} that bai (code=${code ?? ""}):`, detail);
      if (isStrangerBlockedError(detail, code)) {
        await this.greetBlockedUserInGroup(api, localUserId, displayName, groupId);
      }
    }
  }

  /**
   * Gui loi moi ket ban toi MOI thanh vien moi join group (2026-10-01, yeu cau truc tiep cua user -
   * truoc do CHI gui khi DM chao mung bi Zalo tu choi). Ly do mo rong: ket ban la cach DUY NHAT de
   * ve sau bot DM bao don hang cho ho duoc, nen khong doi den luc bi chan moi gui.
   * Goi TRUOC khi gui DM chao mung CO CHU DICH: DM co cau nhac "bam chap nhan loi moi ket ban cua
   * em" (xem GROUP_JOIN_WELCOME_TEMPLATE_DEFAULT) nen loi moi phai den truoc de user doc DM la thay
   * san thong bao - co test chan ca thu tu nay lan cau nhac trong template.
   * Best-effort: that bai chi log, TUYET DOI khong duoc chan DM chao mung phia sau. That bai pho
   * bien nhat khong phai loi he thong ma la nguoi do DA LA BAN cua tai khoan bot (ban be that cua
   * chu bot vao group) - day cung la ly do cau nhac trong DM viet dang loi NHAC chap nhan chu khong
   * khang dinh "em da gui loi moi roi": khang dinh se thanh noi sai trong dung case pho bien nhat.
   */
  private async sendFriendRequestBestEffort(api: API, userId: string): Promise<void> {
    try {
      const friendRequestMessage = this.options.ledgerStore.getFriendRequestMessage(FRIEND_REQUEST_MESSAGE_DEFAULT);
      await api.sendFriendRequest(friendRequestMessage, userId);
    } catch (err) {
      console.warn(`[zalo] gui loi moi ket ban toi ${userId} that bai:`, (err as Error).message);
    }
  }

  /**
   * User khong nhan duoc tin nhan tu nguoi chua ket ban nen DM chao mung o tren bi Zalo tu choi
   * (2026-09-24, yeu cau truc tiep cua user sau su co that - rat nhieu nguoi bat cai dat nay).
   * Chao bu ngay trong group kem tag @ten de ho khong bi im lang hoan toan.
   * KHONG gui loi moi ket ban o day nua (2026-10-01): sendFriendRequestBestEffort() da gui cho MOI
   * nguoi moi TRUOC khi thu DM, nen gui lai o day la gui doi cho cung 1 nguoi - co test chan.
   * CHI chay khi dung loi bi chan - loi khac (mang/timeout) giu nguyen hanh vi cu la im lang, vi
   * noi "ban dang chan tin nhan cua em" khi that ra la loi mang thi con te hon khong noi gi.
   * Best-effort, loi chi log - day la nhanh phu, khong duoc lam hong gi them.
   */
  private async greetBlockedUserInGroup(
    api: API,
    userId: string,
    displayName: string,
    groupId: string
  ): Promise<void> {
    if (!this.allowGroupReply(groupId)) return;
    try {
      const template = this.options.ledgerStore.getGroupJoinBlockedReplyTemplate(
        GROUP_JOIN_BLOCKED_REPLY_TEMPLATE_DEFAULT
      );
      const name = displayName.trim();
      // Khong co dName (hiem) -> gui van ban thuan, khong tag: tranh hien thi "@" tro tren.
      if (name === "") {
        await api.sendMessage(
          formatGroupJoinBlockedGroupReply(template, "bạn", this.handbookUrl()),
          groupId,
          ThreadType.Group
        );
        return;
      }
      const mentionLabel = `@${name}`;
      const body = formatGroupJoinBlockedGroupReply(template, mentionLabel, this.handbookUrl());
      await api.sendMessage(
        { msg: body, mentions: [{ pos: body.indexOf(mentionLabel), uid: userId, len: mentionLabel.length }] },
        groupId,
        ThreadType.Group
      );
    } catch (err) {
      console.warn(`[zalo] chao bu trong group ${groupId} cho ${userId} that bai:`, (err as Error).message);
    }
  }

  /**
   * Gui tin nhan DM chu dong toi 1 userId (khong phai tra loi 1 message nhan duoc) - dung boi
   * notifyUser trong index.ts de bao user khi don duoc admin ghi nhan (phan-hoi-cai-thien-trai-nghiem-nguoi-dung.md
   * muc 1). Nem loi neu chua dang nhap (this.api null) - goi noi dung tu bat try/catch.
   */
  async sendDirectMessage(userId: string, notification: OutgoingNotification, spans?: RichSpan[]): Promise<void> {
    if (!this.api) {
      throw new Error("Zalo bot chua dang nhap, khong the gui tin nhan.");
    }
    await this.sendTrackedDirect(this.api, userId, notification, spans);
  }

  /** uid theo goc nhin tai khoan nay -> ID chung (accountPool.toLocalUid/toCanonicalUid). Nem loi khi khong co. */
  async encryptGlobalId(uid: string): Promise<string> {
    if (!this.api) throw new Error(`${this.label} chua dang nhap`);
    const value = (await this.api.encryptGlobalID(uid)).data?.[uid];
    if (typeof value !== "string" || value === "") throw new Error(`Zalo khong tra ID chung cho ${uid}`);
    return value;
  }

  /** ID chung -> uid theo goc nhin tai khoan nay. Zalo tra so RAC khi dua nham loai ID - pool tu kiem tra nguoc. */
  async decryptGlobalId(globalId: string): Promise<string> {
    if (!this.api) throw new Error(`${this.label} chua dang nhap`);
    const value = (await this.api.decryptGlobalID(globalId)).data?.[globalId];
    if (typeof value !== "string" || value === "") throw new Error(`Zalo khong tra uid cho ID chung ${globalId}`);
    return value;
  }

  /** Theo lo (1 lenh Zalo): uid theo tai khoan nay -> ID chung. Dung khi doi san uid (accountPool.prewarmUidMap). */
  async encryptGlobalIds(uids: string[]): Promise<Record<string, string>> {
    if (!this.api) throw new Error(`${this.label} chua dang nhap`);
    return (await this.api.encryptGlobalID(uids)).data ?? {};
  }

  /** Theo lo: ID chung -> uid theo tai khoan nay (co the la so rac - pool kiem tra nguoc). */
  async decryptGlobalIds(globalIds: string[]): Promise<Record<string, string>> {
    if (!this.api) throw new Error(`${this.label} chua dang nhap`);
    return (await this.api.decryptGlobalID(globalIds)).data ?? {};
  }

  /**
   * Khach nhan toi tai khoan nay (DM, hoac trong group khi tro li cam group) ma khong doi duoc uid -> bao admin (toi
   * da 1 lan / 6 gio / khach). `groupName` = ten group khi tin den tu group.
   */
  private reportUntranslatedUser(message: Message, err: unknown, groupName?: string): void {
    const local = message.data.uidFrom;
    console.warn(`[zalo] ${(err as Error).message} - bo qua tin (khong tao link, khong tra loi).`);
    const now = Date.now();
    const last = this.untranslatedAlerts.get(local);
    if (last !== undefined && now - last < 6 * 3_600_000) return;
    this.untranslatedAlerts.set(local, now);
    const name = message.data.dName?.trim() || "(chưa có tên)";
    const where = groupName === undefined ? `nhắn riêng vào "${this.label}"` : `gửi tin trong group "${groupName}" (${this.label} đang thay bot chính)`;
    this.notifyAdminSafe(
      `⚠️ ${name} ${where} (ID ${local} theo ${this.label}) nhưng bot không xác định được khách ` +
        `(bot chính đang mất kết nối?) nên CHƯA trả lời, chưa tạo link. Hãy trả lời tay từ "${this.label}".`
    );
  }

  /** Loi moi ket ban tu CHINH tai khoan nay (pool goi qua beforeSend). Best-effort: khong bao gio nem loi. */
  async sendFriendRequestFromSelf(userId: string): Promise<void> {
    if (!this.api) {
      console.warn(`[zalo] ${this.label} chua dang nhap, bo qua loi moi ket ban toi ${userId}.`);
      return;
    }
    await this.sendFriendRequestBestEffort(this.api, userId);
  }

  /**
   * Gui 1 tin nhan chu dong vao GROUP (2026-09-11) - dung boi route POST /admin/record-orders/shopee-report
   * (qua notifyZaloGroup trong index.ts) de bao ca group biet don hang vua duoc cap nhat. Khong kem
   * mention ai: day la thong bao chung cho ca group, khong phai tra loi 1 nguoi (khac sendGroupReply).
   * Nem loi neu chua dang nhap - noi goi tu bat (.catch) de khong lam fail request cua admin.
   */
  async sendGroupMessage(groupId: string, message: string): Promise<void> {
    if (!this.api) {
      throw new Error("Zalo bot chua dang nhap, khong the gui tin nhan.");
    }
    // Tro li cam group (2026-12-07): groupId la id theo bot chinh -> doi sang id theo tai khoan nay.
    await this.api.sendMessage(message, await this.localGroupIdFor(this.api, groupId), ThreadType.Group);
  }

  /**
   * Dong bo danh sach thanh vien cua DUNG 1 group (2026-10-09) - goi tu route POST
   * /admin/settings/zalo-groups khi admin vua tick group do la group khach hang, de /admin/users co
   * nguoi lien ma khong phai cho lan dang nhap ke tiep (syncKnownGroups chi chay luc login).
   * CO Y khong kiem tra lai notify_enabled: day la yeu cau tuong minh cho dung 1 group.
   * Nem loi neu chua dang nhap - noi goi tu bat (.catch) de khong lam fail request cua admin.
   */
  async syncGroupMembers(groupId: string): Promise<void> {
    if (!this.api) {
      throw new Error("Zalo bot chua dang nhap, khong the lay danh sach thanh vien group.");
    }
    const info = await this.api.getGroupInfo(groupId);
    await this.syncGroupRoster(this.api, groupId, info.gridInfoMap?.[groupId]);
  }

  /**
   * Thanh vien HIEN TAI cua 1 group (2026-11-16, trang /admin/thong-bao): hoi thang Zalo chu khong doc
   * zalo_known_users (bang do chi cong don, con ca nguoi da roi group). Di qua syncGroupRoster nen ten/avatar
   * moi nhat duoc ghi vao user_profiles - route doc ten tu do. Nem loi neu chua dang nhap.
   */
  async getGroupMembers(groupId: string): Promise<string[]> {
    if (!this.api) {
      throw new Error("Zalo bot chua dang nhap, khong the lay danh sach thanh vien group.");
    }
    const info = await this.api.getGroupInfo(groupId);
    return [...(await this.syncGroupRoster(this.api, groupId, info.gridInfoMap?.[groupId]))];
  }

  /** Xem UidProbe - goi tu POST /admin/api/zalo/uid-probe. Moi buoc loi rieng, khong buoc nao chan buoc khac. */
  async probeUserIds(ids: string[]): Promise<UidProbe> {
    const api = this.api;
    if (!api) throw new Error(`${this.label} chua dang nhap.`);
    const results: UidProbeResult[] = [];
    for (const id of ids) {
      const result: UidProbeResult = { input: id, errors: [] };
      try {
        const info = await api.getUserInfo(id);
        const profile = info.changed_profiles?.[id] ?? Object.values(info.changed_profiles ?? {})[0];
        result.userInfo = profile
          ? { uid: String(profile.userId ?? ""), displayName: String(profile.displayName ?? profile.zaloName ?? ""), globalId: String(profile.globalId ?? "") }
          : null;
      } catch (err) {
        result.errors.push(`getUserInfo: ${(err as Error).message}`);
      }
      try {
        result.encrypt = (await api.encryptGlobalID(id)).data;
      } catch (err) {
        result.errors.push(`encryptGlobalID: ${(err as Error).message}`);
      }
      try {
        result.decrypt = (await api.decryptGlobalID(id)).data;
      } catch (err) {
        result.errors.push(`decryptGlobalID: ${(err as Error).message}`);
      }
      results.push(result);
    }
    return { account: this.label, ownUid: this.ownUid(), results };
  }

  /** Bot da dang nhap Zalo va gui duoc tin chua (vong gui tin hang loat tam dung khi false). */
  isLoggedIn(): boolean {
    return this.api !== null && !this.stopping;
  }

  stop(): void {
    this.stopping = true;
    this.setConnectionState(false);
    this.api?.listener.stop();
  }
}

/**
 * message.data.content la string CHI KHI tin nhan la text thuan - neu nguoi gui de Zalo tu dong
 * tao link preview (mac dinh khi dan URL, tru khi tat preview tay), content tro thanh object
 * TAttachmentContent voi URL that nam o field href, khong phai string nua. Truoc day code chi
 * check `typeof content === "string"` nen IM LANG voi moi tin nhan co preview - tuc la voi da so
 * cach user thuong gui link (phat hien 2026-08-19, xem rui-ro-can-giai-quyet.md).
 *
 * THE (content la object) CHI duoc tinh la co noi dung khi href la LINK SAN PHAM (2026-10-25, bug
 * that instance instance A, mot khach): khach chap nhan ket ban -> Zalo day vao DM mot the "ban
 * moi" co href = URL ANH cua the (res-zalo.zadn.vn/.../ecard_newfriend_...png). Truoc day href do
 * di xuong FAQ nhu mot cau hoi va bot tra cau "ngoai pham vi" cho nguoi chua hoi gi. The khong bao
 * gio la cau hoi (cau hoi luon la text thuan), nen the khong chua link san pham -> null (im lang),
 * ca trong DM lan group.
 */
function extractMessageText(content: string | TAttachmentContent | Record<string, unknown>): string | null {
  if (typeof content === "string") return content;
  if (typeof content === "object" && content !== null && typeof (content as TAttachmentContent).href === "string") {
    const href = (content as TAttachmentContent).href;
    return extractProductUrls(href).length > 0 ? href : null;
  }
  return null;
}

/** Noi dung tin ANH (chat.photo): title = chu thich, href = file anh tren CDN Zalo. Tin loai khac -> null. */
function photoContent(message: Message): Partial<TAttachmentContent> | null {
  const content = message.data.content;
  if (message.data.msgType !== "chat.photo" || typeof content !== "object" || content === null) return null;
  return content as Partial<TAttachmentContent>;
}

/**
 * Link san pham cua tin ANH: trong chu thich truoc, khong co thi trong ma QR (khach bam "Chia se" tu app Shopee,
 * 2026-12-25). Link nay di tiep dung luong nhu link go tay. null = anh thuong.
 */
function photoProductLinks(message: Message, qrText: string | null): string | null {
  const content = photoContent(message);
  if (content === null) return null;
  const captionLinks = extractProductUrls(content.title ?? "");
  const links = captionLinks.length > 0 ? captionLinks : extractProductUrls(qrText ?? "");
  return links.length > 0 ? links.join("\n") : null;
}

export function createZaloGroupBot(resolver: LinkResolverService, options: ZaloGroupBotOptions): ZaloGroupBot {
  return new ZaloGroupBot(resolver, options);
}
