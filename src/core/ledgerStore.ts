import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { applyPreDeduct, computeCommissionBreakdown } from "./commissionMath.js";
import {
  DuplicateConversionError,
  EntryAlreadyWithdrawnError,
  EntryNotPendingError,
  ImplausibleCommissionAmountError,
  InsufficientBalanceError,
  DebtNotCoveredError,
  InvalidTipError,
  InvalidCatalogError,
  MissingBankInfoError,
  WithdrawalAlreadyPendingError,
  WithdrawalNotCancellableError,
  WithdrawalNotPayableError,
} from "./errors.js";
import type { MerchantId } from "./merchants.js";
import { SETTINGS_KEYS } from "./settingsKeys.js";
import type { AdminPasswordStorage, AdminSessionPersistence } from "./adminAuth.js";
import { normalizeNewlines } from "./textNormalize.js";
import { BroadcastStore } from "./broadcastStore.js";
import { PartnerStore } from "./partnerStore.js";
import { PartnerPayoutStore } from "./partnerPayouts.js";
import type {
  CommissionEntry,
  CommissionStatus,
  DashboardToken,
  ImportActionType,
  FaqMuteReason,
  ImportHistoryEntry,
  OrderPartnerShare,
  PayoutDebt,
  Platform,
  StatusTransition,
  Tip,
  TipInput,
  TipUpdateInput,
  UserWithdrawal,
  WithdrawalOrderLine,
  WithdrawalRequest,
  ZaloGroup,
} from "./types.js";
import { resolveConfirmPlan, type PayoutHoldConfig } from "./payoutHold.js";
import { isOverrideActiveOn, resolveUserSharePercent } from "./userCommissionOverride.js";
import { livePartnerShareSql } from "./partnerStatus.js";
import { todayVnIso } from "./vietnamDate.js";
import type { CatalogProduct, CatalogSnapshot } from "./catalog.js";
import type { UserCommissionOverride } from "./userCommissionOverride.js";
import { entryItemsKey, type CommissionEntryItem, type EntryItemInput, type EntryItemStatus } from "./entryItems.js";

/**
 * Bieu thuc SQL cho "ngay cua 1 don" theo gio VN. order_date da la ngay VN san (doc tu bao cao
 * Shopee) nen dung thang; created_at luu ISO UTC nen phai +7 gio TRUOC khi cat lay ngay - thieu
 * buoc nay thi don tao tu 00:00 den 07:00 gio VN bi dem sang ngay hom truoc.
 */
/**
 * Loi nhuan chu bot cua trang Tong quan (2026-10-10, yeu cau truc tiep cua user): hoa hong - THUE - phan
 * chia user. KHONG tru phi 1% (platform_fee_amount): khoan do la phi van hanh chu bot TU thu them tu user,
 * khong phai phi Shopee/san nen khong duoc tru khoi loi nhuan - no nam LAI trong loi nhuan. Khac cot "Chu
 * bot nhan" cua /admin/orders (van la after_tax_amount - user_share_amount, tru ca phi) - 2 noi dung khac
 * dinh nghia, xem CLAUDE.md.
 */
/**
 * Hoa hong SAN BAO cua 1 don (2026-11-13): don co tru truoc thi la source_commission_amount, don cu
 * (cot NULL) thi chinh la commission_amount. Moi so "hoa hong goc"/"loi nhuan chu bot" o /admin tinh tren
 * bieu thuc nay - tien chu bot nhan that tu san, khong phai so da tru hien cho user.
 */
function grossCommissionSql(alias = ""): string {
  return `COALESCE(${alias}source_commission_amount, ${alias}commission_amount)`;
}
const GROSS_COMMISSION_SQL = grossCommissionSql();
/** Phan doi tac con hieu luc (2026-11-17) - tru vao loi nhuan chu bot, don da huy phan doi tac thi khong tru. */
const LIVE_PARTNER_SHARE_SQL = livePartnerShareSql();
const OWNER_PROFIT_SQL = `COALESCE(SUM(${GROSS_COMMISSION_SQL} - tax_amount - user_share_amount - ${LIVE_PARTNER_SHARE_SQL}), 0)`;
/** Loi nhuan chu bot CHUA tru thue (hoa hong - phan chia user - phan doi tac) - hien nho ben canh so chinh. */
const OWNER_PROFIT_BEFORE_TAX_SQL = `COALESCE(SUM(${GROSS_COMMISSION_SQL} - user_share_amount - ${LIVE_PARTNER_SHARE_SQL}), 0)`;

const DAY_EXPR = "COALESCE(order_date, date(created_at, '+7 hours'))";

/**
 * Ty le THAT cua giai doan truoc 2026-10-01 (moc chia 10/90 co hieu luc tu 19/08/2026), dung de
 * backfill 3 cot % cho entry cu - xem backfillLegacyRatePercents(). HANG SO LICH SU, khong phai
 * cau hinh: doc tu settings hien hanh la SAI (hien la 20/80, va con doi tiep trong tuong lai).
 */
const LEGACY_RATE_PERCENTS = { taxPercent: 10, platformFeePercent: 1, userSharePercent: 90 } as const;

/**
 * Bo 3 ty le dung de chia hoa hong 1 don. Truyen vao updatePendingEntry/confirmPendingEntry duoi vai
 * FALLBACK: chi dung cho entry ghi truoc khi he thong chot ty le theo tung don (xem
 * CommissionEntry.userSharePercent), entry moi luon dung ty le da chot trong DB.
 */
export interface RatePercents {
  taxPercent: number;
  platformFeePercent: number;
  userSharePercent: number;
}

/** Ket qua resolveOrderShares (2026-11-17): % user + phan doi tac chot cho 1 don. */
export interface OrderShares {
  userSharePercent: number;
  partner: OrderPartnerShare | null;
  /**
   * Don DAU TIEN cua user (2026-12-04): co mat (= true) CHI khi uu dai duoc ap - vang mat o moi truong hop
   * khac de hinh dang ket qua cu khong doi. Caller ghi don MOI phai: tru truoc 0%, ghi cot first_order_bonus.
   */
  firstOrderBonus?: true;
}

export interface RecordConversionInput {
  /** Don dau tien hoan X% (2026-12-04) - chi de admin nhan ra, tien da nam trong userSharePercent/preDeductPercent. */
  firstOrderBonus?: boolean;
  subId: string;
  platform: Platform;
  userId: string;
  merchant: MerchantId;
  orderId: string;
  /** Ten san pham - tuy chon, dien them de hien thi ro tren dashboard */
  productName?: string;
  orderAmount: number;
  /** Hoa hong goc (100%) tu affiliate network, TRUOC khi tru thue/phi */
  commissionAmount: number;
  /** % thue tren commissionAmount, tru truoc tien */
  taxPercent: number;
  /** % phi san, tinh tren phan DA TRU THUE (khong phai tren commissionAmount goc) */
  platformFeePercent: number;
  /** % user duoc nhan tren phan DA TRU THUE VA PHI */
  userSharePercent: number;
  /**
   * Nguong hop ly cua commissionAmount so voi orderAmount (%) - vuot qua nguong nay bi tu choi
   * ngay (ImplausibleCommissionAmountError), chan loi go nham (vd them 1 so 0) luc nhap tay.
   * Hoa hong affiliate that thuong chi vai % - vai chuc %, khong bao gio gan/vuot gia tri don hang.
   */
  maxCommissionRatioPercent: number;
  /**
   * Ngay user DAT don that, dang "YYYY-MM-DD" theo gio VN (tu cot "Thời Gian Đặt Hàng" cua bao cao
   * Shopee). null khi nguon khong cho biet (ghi don le bang tay, bao cao cu khong co cot nay) - luc
   * do moi thong ke se tu lui ve created_at. KHONG bao gio doan ngay.
   */
  orderDate?: string | null;
  /** Gio phut giay dat don "HH:mm:ss" gio VN (2026-10-10), cung nguon voi orderDate. null/bo trong = khong biet. */
  orderTime?: string | null;
  /**
   * Ngay Shopee ghi don "Hoan thanh" ("YYYY-MM-DD" gio VN, tu cot "Thời gian hoàn thành"). null hoac
   * bo trong = nguon khong cho biet (ghi don le bang tay, bao cao cu) -> moc giam lui ve HOM NAY.
   */
  completedAt?: string | null;
  /**
   * BAT BUOC chu khong optional: day la duong tien, moi call site phai quyet dinh ro rang thay vi
   * nhan mot default am tham. Khong muon giam thi truyen { thresholdVnd: 0, holdDays: 0 }.
   */
  holdConfig: PayoutHoldConfig;
  /**
   * % tru truoc tren commissionAmount (so san bao) TRUOC khi tru thue/phi/chia % (2026-11-13, xem
   * applyPreDeduct). CHOT vao don. Bo trong = 0 (form ghi don le): quen truyen thi chu bot mat phan tru
   * chu khong lam tien user hut.
   */
  preDeductPercent?: number;
  /**
   * Phan doi tac CHOT vao don (2026-11-17) - caller lay tu resolveOrderShares. Bo trong/null = khong doi tac:
   * quen truyen thi doi tac mat phan chu tien user khong doi.
   */
  partner?: OrderPartnerShare | null;
  status?: CommissionStatus;
  note?: string;
}

export interface UserLedgerSummary {
  entries: CommissionEntry[];
  /**
   * Chi tiet tung mon cua cac don trong `entries` (2026-10-11), khoa Map = entryItemsKey(merchant,
   * orderId). Don khong co chi tiet thi vang mat. Lay trong MOT query cho ca danh sach don.
   */
  entryItems: Map<string, CommissionEntryItem[]>;
  /**
   * Tien don da mo khoa, CHUA nam trong yeu cau rut nao. KHONG tru no hoan tra - no dung rieng o
   * debtRemaining va chi bi tru LUC YEU CAU RUT DUOC DUYET (mo hinh no 2026-10-08, xem requestWithdrawal).
   */
  availableBalance: number;
  /** Tien da duoc Shopee duyet nhung con bi giam (2026-10-08, xem payoutHold.ts). */
  heldBalance: number;
  /** Tung don dang bi giam, de hien ngay mo khoa cua CHINH no. */
  heldEntries: CommissionEntry[];
  /** No hoan tra con phai tru. */
  debtRemaining: number;
  /** Tung khoan no con lai - dashboard noi RO don nao de user doi chieu duoc, khong chi bao tong. */
  debts: PayoutDebt[];
  pendingBalance: number;
  paidTotal: number;
}

/** Tai khoan nhan tien user da luu o popup rut tien (2026-11-15) - toi da 1/user. */
export interface SavedBankAccount {
  bankName: string;
  bankAccountNumber: string;
  bankAccountHolder: string;
  updatedAt: string;
}

/** Bo loc dung chung boi listCommissionEntries() va countCommissionEntries() (trang /admin/orders). */
export interface CommissionEntryFilters {
  platform?: Platform;
  userId?: string;
  merchant?: MerchantId;
  /** Nhieu trang thai cung luc (form admin dung checkbox). Rong/undefined = khong loc theo trang thai. */
  statuses?: CommissionStatus[];
  /**
   * O tim kiem 1 dong cua /admin/orders (2026-10-04): khop MOT PHAN ma don, userId, ten hien thi, hoac (2026-10-14)
   * ten san pham (khong phan biet hoa/thuong va dau, xem matchProductNames).
   * Khac `userId` o tren - cai do khop CHINH XAC va duoc dung khi admin bam tu /admin/users sang, con
   * cai nay la admin tu go vao o tim. Giu ca 2 vi 2 muc dich khac nhau: bam tu /admin/users phai ra
   * DUNG user do, khong duoc keo theo user khac co userId chua chuoi tuong tu.
   */
  search?: string;
  /**
   * Khoang ngay "YYYY-MM-DD" gio VN, CA HAI dau tinh vao (2026-11-10, bo loc ngay cua /admin/orders). Cat
   * theo DAY_EXPR (ngay DAT, don chua co ngay dat lui ve ngay import) - cung cach /admin/dashboard cat ngay
   * nen 2 trang ra cung so. Thieu 1 trong 2 dau = khong loc dau do.
   */
  fromDate?: string;
  toDate?: string;
}

/** Trang thai cua 1 don hoa hong gian tiep - theo dung bao cao Shopee, khong co "paid" (khong ai rut). */
export type IndirectCommissionStatus = "pending" | "confirmed" | "reversed";

/** 1 dong bang indirect_commissions - xem CREATE TABLE trong constructor. */
export interface IndirectCommission {
  merchant: MerchantId;
  orderId: string;
  subId: string;
  /** Nguoi click link CUOI (chi de doi soat) - null khi Sub_id khong khop request nao. */
  platform: Platform | null;
  userId: string | null;
  productName: string | null;
  orderAmount: number;
  commissionAmount: number;
  /** % thue CHOT luc ghi lan dau - doi % tren /admin/settings khong hoi to. */
  taxPercent: number;
  taxAmount: number;
  status: IndirectCommissionStatus;
  orderDate: string | null;
  orderTime: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface IndirectCommissionInput {
  merchant: MerchantId;
  orderId: string;
  subId: string;
  platform: Platform | null;
  userId: string | null;
  productName: string | null;
  orderAmount: number;
  commissionAmount: number;
  status: IndirectCommissionStatus;
  orderDate: string | null;
  orderTime: string | null;
  completedAt: string | null;
  /** CHI dung khi ghi lan DAU - dong da co giu nguyen % da chot. */
  taxPercent: number;
}

/** Bo loc tab "Hoa hong gian tiep" cua /admin/orders. */
export interface IndirectCommissionFilters {
  statuses?: IndirectCommissionStatus[];
  /** Khop MOT PHAN ma don / userId nguoi click / ten san pham. */
  search?: string;
}

/** So lieu the KPI tab "Hoa hong gian tiep" - tinh TREN DUNG bo loc dang ap. */
export interface IndirectCommissionTotals {
  totalEntries: number;
  pendingEntries: number;
  /** Hoa hong goc Shopee tra, KHONG tinh don da huy. */
  commissionTotal: number;
  /** Hoa hong - thue (khong co phan chia user), KHONG tinh don da huy. */
  ownerProfitTotal: number;
}

function buildIndirectCommissionsWhere(
  filters?: IndirectCommissionFilters,
  matchedProductNames: readonly string[] = []
): { where: string; params: string[] } {
  const conditions: string[] = [];
  const params: string[] = [];
  if (filters?.statuses && filters.statuses.length > 0) {
    conditions.push(`status IN (${filters.statuses.map(() => "?").join(", ")})`);
    params.push(...filters.statuses);
  }
  const search = filters?.search?.trim();
  if (search) {
    // Ten san pham so khop o JS (khong dau, khong phan biet hoa/thuong) roi dua xuong MOT tham so
    // json_each - xem LedgerStore.matchProductNames(). LIKE chi con cho ma don/userId (ASCII).
    const byProduct = matchedProductNames.length > 0 ? ` OR product_name IN (SELECT value FROM json_each(?))` : "";
    conditions.push(`(order_id LIKE ? ESCAPE '\\' OR user_id LIKE ? ESCAPE '\\'${byProduct})`);
    const pattern = likePattern(search);
    params.push(pattern, pattern);
    if (matchedProductNames.length > 0) params.push(JSON.stringify(matchedProductNames));
  }
  return { where: conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "", params };
}

function rowToIndirectCommission(row: Record<string, unknown>): IndirectCommission {
  return {
    merchant: row.merchant as MerchantId,
    orderId: row.order_id as string,
    subId: row.sub_id as string,
    platform: (row.platform as Platform | null) ?? null,
    userId: (row.user_id as string | null) ?? null,
    productName: (row.product_name as string | null) ?? null,
    orderAmount: row.order_amount as number,
    commissionAmount: row.commission_amount as number,
    taxPercent: row.tax_percent as number,
    taxAmount: row.tax_amount as number,
    status: row.status as IndirectCommissionStatus,
    orderDate: (row.order_date as string | null) ?? null,
    orderTime: (row.order_time as string | null) ?? null,
    completedAt: (row.completed_at as string | null) ?? null,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}

/**
 * 1 dong bang video_commissions (2026-11-08) - don bao cao Shopee KHONG co Sub_id nao: hoa hong tu video
 * chu bot dang Shopee Video/Facebook, hoac khach bam link bot roi mua kem (Kênh = Zalo). Tien cua CHU BOT.
 * Trang thai giong IndirectCommissionStatus (theo dung bao cao, khong co "paid").
 */
export interface VideoCommission {
  merchant: MerchantId;
  orderId: string;
  /** Cot "Kênh" cua bao cao (vd "Facebook", "Zalo") - luu NGUYEN gia tri Shopee ghi, null khi trong. */
  channel: string | null;
  /** Cot "Content Type" (vd "Facebook Reels") - null khi trong. */
  contentType: string | null;
  productName: string | null;
  orderAmount: number;
  commissionAmount: number;
  /** % thue CHOT luc ghi lan dau - doi % tren /admin/settings khong hoi to. */
  taxPercent: number;
  taxAmount: number;
  status: IndirectCommissionStatus;
  orderDate: string | null;
  orderTime: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface VideoCommissionInput {
  merchant: MerchantId;
  orderId: string;
  channel: string | null;
  contentType: string | null;
  productName: string | null;
  orderAmount: number;
  commissionAmount: number;
  status: IndirectCommissionStatus;
  orderDate: string | null;
  orderTime: string | null;
  completedAt: string | null;
  /** CHI dung khi ghi lan DAU - dong da co giu nguyen % da chot. */
  taxPercent: number;
}

/** Bo loc tab "Video Affiliate" cua /admin/orders. */
export interface VideoCommissionFilters {
  statuses?: IndirectCommissionStatus[];
  /** Khop CHINH XAC cot "Kênh" (gia tri lay tu listVideoChannels). */
  channel?: string;
  /** Khop MOT PHAN ma don / ten san pham. */
  search?: string;
}

function buildVideoCommissionsWhere(
  filters?: VideoCommissionFilters,
  matchedProductNames: readonly string[] = []
): { where: string; params: string[] } {
  const conditions: string[] = [];
  const params: string[] = [];
  if (filters?.statuses && filters.statuses.length > 0) {
    conditions.push(`status IN (${filters.statuses.map(() => "?").join(", ")})`);
    params.push(...filters.statuses);
  }
  if (filters?.channel) {
    conditions.push(`channel = ?`);
    params.push(filters.channel);
  }
  const search = filters?.search?.trim();
  if (search) {
    // Cung cach buildIndirectCommissionsWhere: ten san pham so khop o JS roi dua xuong 1 tham so json_each.
    const byProduct = matchedProductNames.length > 0 ? ` OR product_name IN (SELECT value FROM json_each(?))` : "";
    conditions.push(`(order_id LIKE ? ESCAPE '\\'${byProduct})`);
    params.push(likePattern(search));
    if (matchedProductNames.length > 0) params.push(JSON.stringify(matchedProductNames));
  }
  return { where: conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "", params };
}

function rowToVideoCommission(row: Record<string, unknown>): VideoCommission {
  return {
    merchant: row.merchant as MerchantId,
    orderId: row.order_id as string,
    channel: (row.channel as string | null) ?? null,
    contentType: (row.content_type as string | null) ?? null,
    productName: (row.product_name as string | null) ?? null,
    orderAmount: row.order_amount as number,
    commissionAmount: row.commission_amount as number,
    taxPercent: row.tax_percent as number,
    taxAmount: row.tax_amount as number,
    status: row.status as IndirectCommissionStatus,
    orderDate: (row.order_date as string | null) ?? null,
    orderTime: (row.order_time as string | null) ?? null,
    completedAt: (row.completed_at as string | null) ?? null,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}

/**
 * Chuan bi 1 chuoi nguoi dung go thanh toan hang `LIKE`.
 *
 * BAT BUOC escape `%` va `_` - do la wildcard cua LIKE, de nguyen thi go "%" se khop MOI don (vo
 * nghia nhung khong sai) con go "1_2" se khop ca "132" (sai that). Ky tu escape la `\` nen ban than
 * `\` cung phai nhan doi, va moi menh de LIKE dung chuoi nay PHAI kem `ESCAPE '\'`.
 *
 * Luu y da biet: LIKE cua SQLite chi khong phan biet hoa/thuong voi ASCII, nen go "thao" khong khop
 * "Thảo". Chap nhan duoc vi cong dung chinh cua o tim la ma don (toan chu in + so).
 */
function likePattern(raw: string): string {
  return `%${raw.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}

/**
 * Chuan hoa de so khop TEN NGUOI: bo dau tieng Viet + khong phan biet hoa/thuong ("thao" khop "Thảo",
 * "dung" khop "Dũng"). Khac o tim ma don dung LIKE (ASCII-only la du): ten nguoi la chu co dau, admin
 * go khong dau la chuyen thuong xuyen. "đ" khong tach duoc bang NFD nen phai doi tay.
 */
function foldForNameSearch(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();
}

/**
 * Dung menh de WHERE dung chung cho listCommissionEntries/countCommissionEntries/getOrdersFilterTotals -
 * 3 ham nay BAT BUOC phai loc y het nhau, neu khong thi tong so trang va cac the KPI dau trang se
 * khong khop voi so don that su hien ra trong bang.
 */
function buildCommissionEntriesWhere(
  filters?: CommissionEntryFilters,
  matchedProductNames: readonly string[] = []
): { where: string; params: (string | number)[] } {
  const conditions: string[] = [];
  const params: (string | number)[] = [];
  if (filters?.platform) {
    conditions.push("platform = ?");
    params.push(filters.platform);
  }
  if (filters?.userId) {
    conditions.push("user_id = ?");
    params.push(filters.userId);
  }
  if (filters?.merchant) {
    conditions.push("merchant = ?");
    params.push(filters.merchant);
  }
  if (filters?.statuses && filters.statuses.length > 0) {
    conditions.push(`status IN (${filters.statuses.map(() => "?").join(", ")})`);
    params.push(...filters.statuses);
  }
  const search = filters?.search?.trim();
  if (search) {
    // Ten hien thi nam o bang KHAC (user_profiles) nen phai di qua subquery tuong quan thay vi JOIN:
    // JOIN se nhan ban dong neu 1 user co nhieu ho so, va lam LEFT JOIN thi phai sua ca 3 ham dung
    // menh de nay. EXISTS giu nguyen hinh dang "FROM commission_entries <where>" cua ca 3.
    // Ten san pham (2026-10-14): so khop o JS roi vao day qua MOT tham so json_each, xem
    // LedgerStore.matchProductNames(). Rong = khong them dieu kien (khong co ten nao khop).
    const byProduct = matchedProductNames.length > 0 ? ` OR product_name IN (SELECT value FROM json_each(?))` : "";
    conditions.push(
      `(order_id LIKE ? ESCAPE '\\' OR user_id LIKE ? ESCAPE '\\' OR EXISTS (
         SELECT 1 FROM user_profiles p
         WHERE p.platform = commission_entries.platform
           AND p.user_id = commission_entries.user_id
           AND p.display_name LIKE ? ESCAPE '\\'
       )${byProduct})`
    );
    const pattern = likePattern(search);
    params.push(pattern, pattern, pattern);
    if (matchedProductNames.length > 0) params.push(JSON.stringify(matchedProductNames));
  }
  if (filters?.fromDate) {
    conditions.push(`${DAY_EXPR} >= ?`);
    params.push(filters.fromDate);
  }
  if (filters?.toDate) {
    conditions.push(`${DAY_EXPR} <= ?`);
    params.push(filters.toDate);
  }
  return { where: conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "", params };
}

/** So lieu cho 4 the KPI dau trang /admin/orders - xem getOrdersFilterTotals(). */
export interface OrdersFilterTotals {
  /** Tong so don khop bo loc (dung luon lam co so tinh so trang). */
  totalEntries: number;
  /** So don dang "pending" TRONG pham vi bo loc - loc status=confirmed thi so nay la 0, dung nhu vay. */
  pendingEntries: number;
  /** Tong tien user nhan, KHONG tinh don da huy. */
  userShareTotal: number;
  /**
   * Loi nhuan chu bot cua the KPI (2026-10-10): hoa hong - thue - phan chia user, KHONG tru phi 1% (xem
   * OWNER_PROFIT_SQL). KHAC tong cot "Chu bot nhan" trong bang (after_tax - user_share, da tru phi).
   * KHONG tinh don da huy.
   */
  ownerShareTotal: number;
  /** Nhu ownerShareTotal nhung CHUA tru thue (hoa hong - phan chia user) - hien nho ben canh so chinh. */
  ownerShareBeforeTaxTotal: number;
}

export class LedgerStore {
  private readonly db: DatabaseSync;
  /** Hang doi gui tin hang loat (2026-11-16) - bang rieng, khong thuoc duong tien. Xem broadcastStore.ts. */
  readonly broadcasts: BroadcastStore;
  /** Doi tac + ma gioi thieu (2026-11-17) - xem partnerStore.ts. */
  readonly partners: PartnerStore;
  /** Lenh thanh toan hang thang cho doi tac (2026-11-17). */
  readonly partnerPayouts: PartnerPayoutStore;

  constructor(databasePath: string) {
    if (databasePath !== ":memory:") {
      mkdirSync(dirname(databasePath), { recursive: true });
    }
    this.db = new DatabaseSync(databasePath);
    // WAL (2026-12-16): import bao cao ~1.371 don = ~6.500 lenh ghi tu commit rieng; rollback journal tao/xoa
    // file journal + fsync MOI lenh (do that: 1.145 ms -> 288 ms). synchronous GIU FULL vi day la DB tien -
    // dung ha xuong NORMAL. Chep/khoi phuc file .db thu cong: tat service, xoa ledger.db-wal +
    // ledger.db-shm (xem van-hanh-va-deploy.md).
    if (databasePath !== ":memory:") {
      this.db.exec("PRAGMA journal_mode = WAL");
      this.db.exec("PRAGMA synchronous = FULL");
    }
    this.broadcasts = new BroadcastStore(this.db);
    this.partners = new PartnerStore(this.db);
    this.partnerPayouts = new PartnerPayoutStore(this.db);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS commission_entries (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        platform TEXT NOT NULL,
        user_id TEXT NOT NULL,
        merchant TEXT NOT NULL,
        sub_id TEXT NOT NULL,
        order_id TEXT NOT NULL,
        product_name TEXT,
        order_amount INTEGER NOT NULL,
        commission_amount INTEGER NOT NULL,
        tax_amount INTEGER NOT NULL,
        platform_fee_amount INTEGER NOT NULL,
        after_tax_amount INTEGER NOT NULL,
        user_share_amount INTEGER NOT NULL,
        tax_percent REAL,
        platform_fee_percent REAL,
        user_share_percent REAL,
        commission_overridden_at TEXT,
        completed_at TEXT,
        available_from TEXT,
        status TEXT NOT NULL,
        withdrawal_id TEXT,
        note TEXT
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_commission_entries_order ON commission_entries(merchant, order_id);
      CREATE INDEX IF NOT EXISTS idx_commission_entries_user ON commission_entries(platform, user_id);
      CREATE INDEX IF NOT EXISTS idx_commission_entries_withdrawal ON commission_entries(withdrawal_id);
    `);
    // DB tao truoc khi co buoc tru thue/phi (2026-08-17) se thieu 3 cot nay - them vao neu chua co,
    // khong mat du lieu cu. Dung DEFAULT 0 vi cac entry cu khong co du lieu thue/phi that.
    this.migrateAddTaxColumns();
    // DB tao truoc 2026-10-01 (truoc khi doc cot ngay dat don cua bao cao Shopee) se thieu cot nay.
    this.migrateAddOrderDateColumn();
    // DB tao truoc 2026-10-10 (truoc khi luu gio phut giay dat don) se thieu cot order_time.
    this.migrateAddOrderTimeColumn();
    // DB tao truoc 2026-10-01 (truoc khi ty le duoc CHOT theo tung don) se thieu 3 cot nay.
    this.migrateAddRatePercentColumns();
    // DB tao truoc 2026-10-08 (truoc khi co tinh nang giam tien don to) se thieu 2 cot nay.
    this.migrateAddPayoutHoldColumns();
    // DB tao truoc 2026-10-10 (truoc khi admin sua tay duoc hoa hong goc) se thieu cot nay.
    this.migrateAddCommissionOverrideColumn();
    // DB tao truoc 2026-11-13 (truoc khi tru truoc hoa hong don moi) se thieu 2 cot nay.
    this.migrateAddPreDeductColumns();
    this.migrateAddFirstOrderBonusColumn();
    // DB tao truoc 2026-11-17 (truoc khi co doi tac) se thieu 6 cot nay.
    this.migrateAddPartnerColumns();
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS withdrawal_requests (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        paid_at TEXT,
        platform TEXT NOT NULL,
        user_id TEXT NOT NULL,
        amount INTEGER NOT NULL,
        status TEXT NOT NULL,
        proof_image_path TEXT,
        bank_name TEXT NOT NULL DEFAULT '',
        bank_account_number TEXT NOT NULL DEFAULT '',
        bank_account_holder TEXT NOT NULL DEFAULT '',
        debt_applied INTEGER NOT NULL DEFAULT 0,
        cancelled_at TEXT,
        cancel_reason TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_withdrawal_requests_user ON withdrawal_requests(platform, user_id);
      CREATE INDEX IF NOT EXISTS idx_withdrawal_requests_status ON withdrawal_requests(status);

      CREATE TABLE IF NOT EXISTS dashboard_tokens (
        token TEXT PRIMARY KEY,
        platform TEXT NOT NULL,
        user_id TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_dashboard_tokens_user ON dashboard_tokens(platform, user_id);

      CREATE TABLE IF NOT EXISTS user_profiles (
        platform TEXT NOT NULL,
        user_id TEXT NOT NULL,
        display_name TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (platform, user_id)
      );

      -- Tai khoan nhan tien user tick "Luu cho lan sau" o popup rut tien (2026-11-15). Bang MOI nen khong can
      -- migration. Toi da 1 tai khoan/user (luu lai la GHI DE). KHONG thuoc duong tien: chi la gia tri dien san,
      -- moi yeu cau rut van tu luu ngan hang cua chinh no trong withdrawal_requests.
      CREATE TABLE IF NOT EXISTS saved_bank_accounts (
        platform TEXT NOT NULL,
        user_id TEXT NOT NULL,
        bank_name TEXT NOT NULL,
        bank_account_number TEXT NOT NULL,
        bank_account_holder TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (platform, user_id)
      );

      -- % hoa hong RIENG cho 1 user, co han su dung (2026-10-01). Bang MOI nen khong can migration.
      -- 1 dong = 1 user (khong luu lich su cac uu dai cu: lich su that nam o cot user_share_percent
      -- cua tung don trong commission_entries, da chot vinh vien tai do).
      -- end_date NULL = khong han. start_date = ngay admin bam Luu, xem userCommissionOverride.ts.
      CREATE TABLE IF NOT EXISTS user_commission_overrides (
        platform TEXT NOT NULL,
        user_id TEXT NOT NULL,
        user_share_percent REAL NOT NULL,
        start_date TEXT NOT NULL,
        end_date TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (platform, user_id)
      );

      -- Bang MOI hoan toan (2026-10-08) nen khong can migration, cung ly do
      -- user_commission_overrides/zalo_groups.
      --
      -- UNIQUE(merchant, order_id) la chot SONG CON, khong phai toi uu: bao cao Shopee liet ke LAI ca
      -- lich su o moi lan import, nen don huy hom qua se lai hien "Da huy" hom nay - khong co no thi
      -- no nhan doi moi ngay. Day dung cai bay ma order_status_events da phai dung INSERT OR IGNORE
      -- de tranh.
      CREATE TABLE IF NOT EXISTS payout_debts (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        platform TEXT NOT NULL,
        user_id TEXT NOT NULL,
        merchant TEXT NOT NULL,
        order_id TEXT NOT NULL,
        amount INTEGER NOT NULL,
        remaining INTEGER NOT NULL,
        note TEXT,
        settled_at TEXT,
        written_off_at TEXT
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_payout_debts_order ON payout_debts(merchant, order_id);
      CREATE INDEX IF NOT EXISTS idx_payout_debts_user ON payout_debts(platform, user_id);

      -- Chi tiet tung san pham cua don nhieu mon (2026-10-11), CHI de hien thi. Bang MOI nen khong can
      -- migration. model_id nam trong khoa vi cung item_id khac model la 2 dong tinh tien rieng.
      -- commission_amount la REAL va KHONG lam tron: cong cac mon lai phai ra dung so cua don.
      CREATE TABLE IF NOT EXISTS commission_entry_items (
        merchant TEXT NOT NULL,
        order_id TEXT NOT NULL,
        item_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        product_name TEXT NOT NULL,
        quantity INTEGER NOT NULL,
        order_amount INTEGER NOT NULL,
        commission_amount REAL NOT NULL,
        row_status TEXT NOT NULL,
        PRIMARY KEY (merchant, order_id, item_id, model_id)
      );

      -- Hoa hong GIAN TIEP (2026-10-14): don Shopee gan Sub_id cua link bot nhung mua o SHOP KHAC voi
      -- san pham trong link (cot "Loai thuoc tinh" = "Don hang tu cac Shop khac nhau"). Tien nay la cua
      -- CHU BOT, khong thuoc user nao - nen nam o bang RIENG chu khong phai commission_entries (moi truy
      -- van tien cua user deu doc bang do). platform/user_id = nguoi click link cuoi, CHI de doi soat;
      -- NULL khi Sub_id khong khop request nao. tax_percent chot 1 lan luc ghi dau (giong 3 cot % cua
      -- commission_entries). Bang MOI nen khong can migration.
      CREATE TABLE IF NOT EXISTS indirect_commissions (
        merchant TEXT NOT NULL,
        order_id TEXT NOT NULL,
        sub_id TEXT NOT NULL,
        platform TEXT,
        user_id TEXT,
        product_name TEXT,
        order_amount REAL NOT NULL,
        commission_amount REAL NOT NULL,
        tax_percent REAL NOT NULL,
        tax_amount REAL NOT NULL,
        status TEXT NOT NULL,
        order_date TEXT,
        order_time TEXT,
        completed_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (merchant, order_id)
      );

      -- Hoa hong VIDEO AFFILIATE (2026-11-08): don bao cao Shopee KHONG co Sub_id nao - chu bot dang video
      -- Shopee Video/Facebook (cot "Kênh"/"Content Type"), hoac khach bam link bot roi mua kem (Kênh = Zalo).
      -- Tien cua CHU BOT, bang RIENG ngoai commission_entries (cung ly do indirect_commissions). KHONG cong vao
      -- /admin/dashboard (chu bot chon). Bang MOI nen khong can migration.
      CREATE TABLE IF NOT EXISTS video_commissions (
        merchant TEXT NOT NULL,
        order_id TEXT NOT NULL,
        channel TEXT,
        content_type TEXT,
        product_name TEXT,
        order_amount REAL NOT NULL,
        commission_amount REAL NOT NULL,
        tax_percent REAL NOT NULL,
        tax_amount REAL NOT NULL,
        status TEXT NOT NULL,
        order_date TEXT,
        order_time TEXT,
        completed_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (merchant, order_id)
      );

      CREATE TABLE IF NOT EXISTS welcome_messages (
        platform TEXT NOT NULL,
        user_id TEXT NOT NULL,
        sent_at TEXT NOT NULL,
        PRIMARY KEY (platform, user_id)
      );

      CREATE TABLE IF NOT EXISTS group_join_messages (
        platform TEXT NOT NULL,
        user_id TEXT NOT NULL,
        sent_at TEXT NOT NULL,
        PRIMARY KEY (platform, user_id)
      );

      -- 2026-12-05 (tai khoan Zalo tro li): khach dang chat voi tai khoan Zalo nao, de DM chu dong di dung
      -- tai khoan do. Khong thuoc duong tien. Xem src/adapters/zalo/accountPool.ts.
      -- 2026-12-09 (chu bot): lan cuoi bot tra cau huong dan ("chua thay link san pham") cho 1 nguoi trong 1 group,
      -- de gioi han 1 lan / nguoi / group / 24 gio ke ca qua deploy. group_id + user_id theo bot chinh.
      CREATE TABLE IF NOT EXISTS group_usage_notices (
        group_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        sent_at_ms INTEGER NOT NULL,
        PRIMARY KEY (group_id, user_id)
      );

      CREATE TABLE IF NOT EXISTS zalo_dm_affinity (
        user_id TEXT PRIMARY KEY,
        account_uid TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      -- 2026-12-05: uid Zalo KHAC NHAU theo tai khoan nhin. canonical_uid = uid theo bot chinh (uid cua he thong),
      -- local_uid = uid cua CUNG nguoi do theo tai khoan account_uid (tro li). Chi ghi ban da qua kiem tra nguoc.
      CREATE TABLE IF NOT EXISTS zalo_uid_map (
        account_uid TEXT NOT NULL,
        canonical_uid TEXT NOT NULL,
        local_uid TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (account_uid, canonical_uid)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_zalo_uid_map_local ON zalo_uid_map (account_uid, local_uid);

      CREATE TABLE IF NOT EXISTS zalo_groups (
        group_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        notify_enabled INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL
      );

      -- San pham goi y tren dashboard user (2026-11-04). Bang MOI nen khong can migration. Cung tien le
      -- tips: nam chung DB ledger nhung KHONG thuoc duong tien. Xem src/core/catalog.ts.
      -- checked_at = lan TRA gan nhat (ke ca loi, moc 8 gio); refreshed_at = lan co SO LIEU MOI gan nhat.
      CREATE TABLE IF NOT EXISTS catalog_products (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        item_id TEXT NOT NULL UNIQUE,
        shop_id TEXT,
        origin_url TEXT NOT NULL,
        product_name TEXT NOT NULL,
        image_url TEXT,
        price REAL NOT NULL,
        sales INTEGER,
        rating REAL,
        shop_name TEXT,
        commission_amount REAL NOT NULL,
        rate_percent REAL NOT NULL,
        is_capped INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1,
        sort_order INTEGER NOT NULL,
        fail_count INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        checked_at TEXT NOT NULL,
        refreshed_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      -- Tips cho user (2026-10-14). Bang MOI nen khong can migration. Noi dung chung cho moi user,
      -- KHONG thuoc duong tien. sort_order la thu tu slide; is_active = 0 la admin da tat.
      CREATE TABLE IF NOT EXISTS tips (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        image_path TEXT,
        sort_order INTEGER NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      -- Moi user Zalo bot TUNG thay trong 1 group (2026-10-09). Bang MOI nen khong can migration.
      -- Nguon thu hai cua /admin/users: thieu no thi user chua tung dat don khong co dong nao tren
      -- trang, tuc khong co cho nao bam vao de cau hinh % hoa hong rieng cho ho TRUOC lan mua dau.
      -- Khoa gom group_id vi 1 user co the o nhieu group - roi 1 group van phai con neu con group kia.
      -- CHI CONG DON, KHONG CO DUONG XOA (quyet dinh cua user 2026-10-09): nguoi roi group van gui
      -- link qua DM cho bot duoc nen van la user cua he thong. Vi vay phep loc "chi group khach hang"
      -- (zalo_groups.notify_enabled) nam o LUC DOC trong listUsers() chu khong phai luc ghi - bo tick
      -- mot group tick nham la cach duy nhat an lai nhung nguoi chua co don cua group do.
      CREATE TABLE IF NOT EXISTS zalo_known_users (
        group_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        first_seen_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        PRIMARY KEY (group_id, user_id)
      );

      CREATE TABLE IF NOT EXISTS faq_thread_mutes (
        platform TEXT NOT NULL,
        thread_id TEXT NOT NULL,
        muted_until INTEGER,
        reason TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (platform, thread_id)
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updatedAt TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS import_history (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        action_type TEXT NOT NULL,
        new_order_ids TEXT NOT NULL,
        status_transitions TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_import_history_created ON import_history(created_at);
    `);
    // DB tao truoc 2026-12-07 (truoc khi luu ID chung cua group) se thieu cot global_id.
    this.migrateAddZaloGroupGlobalIdColumn();
    this.migrateCreateSeenOrdersTable();
    this.fixSeenOrdersBeforeEntryCreated();
    this.migrateCreateOrderStatusEventsTable();
    // DB tao truoc khi co yeu cau dinh kem bang chung chuyen khoan (2026-08-19) se thieu cot nay.
    this.migrateAddWithdrawalProofColumn();
    // DB tao truoc khi co form ngan hang bat buoc (2026-08-20) se thieu 3 cot nay.
    this.migrateAddBankInfoColumns();
    // DB tao truoc 2026-10-08 (truoc khi co no hoan tra + huy yeu cau rut) se thieu 2 cot nay.
    this.migrateAddWithdrawalDebtColumns();
    // DB tao truoc 2026-10-09 (truoc khi dong bo avatar Zalo) se thieu cot nay.
    this.migrateAddUserAvatarColumn();
    this.backfillLegacyRatePercents();
  }

  /**
   * Dien 3 cot ty le cho entry ghi TRUOC 2026-10-01 (2026-10-09, yeu cau truc tiep cua user) - luc
   * do he thong chua chot ty le theo tung don nen 3 cot la NULL va /admin/orders hien "—".
   * Ty le that cua giai doan do la LEGACY_RATE_PERCENTS (thue 10%, phi san 1%, user 90% - moc 10/90
   * co hieu luc 19/08-01/10/2026, user xac nhan va so tien da luu trong DB tu xac minh).
   *
   * **CHI ghi khi tinh lai ra DUNG TUNG DONG da luu** (lua chon cua user 2026-10-09): don nao khong
   * khop thi de nguyen NULL chu khong gan nhan ty le co the sai len don tien that - vd don thoi 20/80
   * (truoc 19/08) neu con sot lai se noi 80%, gan 90% len la noi sai ngay tren trang de doi soat.
   * Day la ly do viec backfill nay AN TOAN du CLAUDE.md tung ghi "khong backfill duoc": cau do noi ve
   * suy nguoc TU DONG tu so tien (sai khi hoa hong nho - thue 10% cua 7d lam tron con 1d, suy ra 14%),
   * con o day ty le do NGUOI cung cap va so tien chi dung de XAC MINH, khong dung de suy ra.
   *
   * TUYET DOI khong dung toi cot tien nao: chi ghi nhan ty le da dung, khong tinh lai tien.
   * Tu nhien la mot lan duy nhat (WHERE user_share_percent IS NULL) - don moi luon ghi san 3 cot.
   */
  private backfillLegacyRatePercents(): void {
    const rows = this.db
      .prepare(
        `SELECT id, order_id, commission_amount, tax_amount, platform_fee_amount, after_tax_amount, user_share_amount
         FROM commission_entries WHERE user_share_percent IS NULL`
      )
      .all() as Array<{
      id: string;
      order_id: string;
      commission_amount: number;
      tax_amount: number;
      platform_fee_amount: number;
      after_tax_amount: number;
      user_share_amount: number;
    }>;
    if (rows.length === 0) return;

    const update = this.db.prepare(
      `UPDATE commission_entries SET tax_percent = ?, platform_fee_percent = ?, user_share_percent = ?
       WHERE id = ?`
    );
    let filled = 0;
    const skipped: string[] = [];
    for (const row of rows) {
      const expected = computeCommissionBreakdown({
        commissionAmount: row.commission_amount,
        ...LEGACY_RATE_PERCENTS,
      });
      const matches =
        expected.taxAmount === row.tax_amount &&
        expected.platformFeeAmount === row.platform_fee_amount &&
        expected.afterTaxAmount === row.after_tax_amount &&
        expected.userShareAmount === row.user_share_amount;
      if (!matches) {
        skipped.push(row.order_id);
        continue;
      }
      update.run(
        LEGACY_RATE_PERCENTS.taxPercent,
        LEGACY_RATE_PERCENTS.platformFeePercent,
        LEGACY_RATE_PERCENTS.userSharePercent,
        row.id
      );
      filled++;
    }

    if (filled > 0 || skipped.length > 0) {
      console.log(
        `[ledger] Backfill ty le don cu: da ghi ${filled} don theo ${LEGACY_RATE_PERCENTS.userSharePercent}%` +
          `, bo qua ${skipped.length} don khong khop so tien da luu.`
      );
    }
    if (skipped.length > 0) {
      // Liet ke ra de doi soat tay: nhung don nay giu "—" tren /admin/orders.
      console.warn(`[ledger] Don giu nguyen "—" (so tien khong khop ty le cu): ${skipped.join(", ")}`);
    }
  }

  /**
   * Avatar Zalo cua user (2026-10-09) - URL tren CDN cua Zalo, lay tu currentMems/getGroupMembersInfo
   * luc dong bo roster group. Nam o user_profiles (khong phai zalo_known_users) vi day la thuoc tinh
   * HO SO cua user y nhu display_name, de cung cho thi /admin/links, /admin/orders dung lai duoc ma
   * khong phai cham vao bang group. Nullable, khong DEFAULT, khong backfill: user chi tung nhan tin
   * (event tin nhan khong mang avatar) va user Telegram se de NULL -> UI lui ve o tron chu cai.
   */
  private migrateAddUserAvatarColumn(): void {
    const columns = this.db.prepare("PRAGMA table_info(user_profiles)").all() as Array<{
      name: string;
    }>;
    if (!columns.some((col) => col.name === "avatar_url")) {
      this.db.exec("ALTER TABLE user_profiles ADD COLUMN avatar_url TEXT");
    }
  }

  /**
   * imported_orders (2026-10-06): moi ma don DUOC BAO CAO SHOPEE NHAC TOI LAN DAU, kem trang thai
   * luc do va NGAY IMPORT (gio VN) - nguon cua chart "Don hang moi moi ngay" tren /admin/dashboard.
   * Bang RIENG voi commission_entries vi don MOI ma da huy ngay tu lan dau KHONG bao gio duoc ghi
   * vao commission_entries (importShopeeReport bo qua - khong co tien de chia), nhung van phai dem
   * la "don moi", va phai nho la da dem de lan import sau (bao cao liet ke lai ca lich su) khong
   * dem lai lan nua. PRIMARY KEY (merchant, order_id) + INSERT OR IGNORE = chi lan DAU thang.
   *
   * Backfill 1 lan luc bang vua duoc tao, tu import_history (newOrderIds cua cac lan import "csv"):
   * ngay = ngay import that, nhung trang thai CHI biet trang thai HIEN TAI cua entry (khong con
   * ban ghi trang thai luc import) va don huy-ngay-tu-dau khong the khoi phuc - chap nhan duoc.
   */
  private migrateCreateSeenOrdersTable(): void {
    const existed = this.db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'imported_orders'")
      .get();
    if (existed) return;
    this.db.exec(`
      CREATE TABLE imported_orders (
        merchant TEXT NOT NULL,
        order_id TEXT NOT NULL,
        status TEXT NOT NULL,
        import_day TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (merchant, order_id)
      );
      CREATE INDEX idx_imported_orders_day ON imported_orders(import_day);
    `);
    const history = this.db
      .prepare("SELECT created_at, new_order_ids FROM import_history WHERE action_type = 'csv' ORDER BY created_at ASC")
      .all() as Array<{ created_at: string; new_order_ids: string }>;
    const findEntry = this.db.prepare("SELECT merchant, status FROM commission_entries WHERE order_id = ?");
    const insert = this.db.prepare(
      "INSERT OR IGNORE INTO imported_orders (merchant, order_id, status, import_day, created_at) VALUES (?, ?, ?, ?, ?)"
    );
    for (const h of history) {
      const importDay = new Date(new Date(h.created_at).getTime() + 7 * 3600 * 1000).toISOString().slice(0, 10);
      for (const orderId of JSON.parse(h.new_order_ids) as string[]) {
        const entry = findEntry.get(orderId) as { merchant: string; status: string } | undefined;
        if (!entry) continue;
        insert.run(entry.merchant, orderId, entry.status === "paid" ? "confirmed" : entry.status, importDay, h.created_at);
      }
    }
  }

  /**
   * Chot an toan chay MOI lan khoi dong (idempotent): 1 don khong the "lan dau thay khi import" SAU
   * ngay no da nam trong commission_entries. Ban dau tien cua imported_orders (2026-10-06) chi backfill
   * tu import_history, nen don ghi qua CLI / form "Ghi 1 don le" / import truoc 2026-08-23 se bi dem
   * nham la "don moi" o lan import ke tiep. Keo import_day ve ngay entry duoc ghi (gio VN).
   */
  private fixSeenOrdersBeforeEntryCreated(): void {
    this.db.exec(`
      UPDATE imported_orders
      SET import_day = (
        SELECT date(MIN(e.created_at), '+7 hours') FROM commission_entries e
        WHERE e.merchant = imported_orders.merchant AND e.order_id = imported_orders.order_id
      )
      WHERE import_day > (
        SELECT date(MIN(e.created_at), '+7 hours') FROM commission_entries e
        WHERE e.merchant = imported_orders.merchant AND e.order_id = imported_orders.order_id
      )
    `);
  }

  /**
   * order_status_events (2026-10-07): moi don CHUYEN sang "confirmed" (Kha dung) hoac "reversed" (Da
   * huy) duoc ghi DUNG 1 LAN cho moi trang thai, vao ngay import ghi nhan no - nguon cua 2 cot "Chuyen
   * Kha dung" / "Da huy" tren chart dashboard. Gom ca don MOI ma da o trang thai do ngay lan dau (don
   * hoa toc -> Kha dung, don huy ngay -> Da huy). PRIMARY KEY (merchant, order_id, to_status) + INSERT
   * OR IGNORE: bao cao Shopee liet ke lai lich su nen don da huy hom qua se lai hien "Da huy" hom nay,
   * va KHONG duoc dem lai cho hom nay (yeu cau user).
   *
   * Backfill 1 lan luc tao bang: truoc tu statusTransitions cua import_history (ngay that), sau do tu
   * imported_orders co trang thai confirmed/reversed (ngay lan dau thay) - INSERT OR IGNORE nen
   * chuyen trang thai that duoc uu tien.
   */
  private migrateCreateOrderStatusEventsTable(): void {
    const existed = this.db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'order_status_events'")
      .get();
    if (existed) return;
    this.db.exec(`
      CREATE TABLE order_status_events (
        merchant TEXT NOT NULL,
        order_id TEXT NOT NULL,
        to_status TEXT NOT NULL,
        event_day TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (merchant, order_id, to_status)
      );
      CREATE INDEX idx_order_status_events_day ON order_status_events(event_day);
    `);
    const insert = this.db.prepare(
      "INSERT OR IGNORE INTO order_status_events (merchant, order_id, to_status, event_day, created_at) VALUES (?, ?, ?, ?, ?)"
    );
    const findMerchant = this.db.prepare("SELECT merchant FROM commission_entries WHERE order_id = ?");
    const history = this.db
      .prepare("SELECT created_at, status_transitions FROM import_history WHERE action_type = 'csv' ORDER BY created_at ASC")
      .all() as Array<{ created_at: string; status_transitions: string }>;
    for (const h of history) {
      const day = new Date(new Date(h.created_at).getTime() + 7 * 3600 * 1000).toISOString().slice(0, 10);
      for (const t of JSON.parse(h.status_transitions) as StatusTransition[]) {
        if (t.to !== "confirmed" && t.to !== "reversed") continue;
        const entry = findMerchant.get(t.orderId) as { merchant: string } | undefined;
        if (!entry) continue;
        insert.run(entry.merchant, t.orderId, t.to, day, h.created_at);
      }
    }
    this.db.exec(`
      INSERT OR IGNORE INTO order_status_events (merchant, order_id, to_status, event_day, created_at)
      SELECT merchant, order_id, status, import_day, created_at FROM imported_orders
      WHERE status IN ('confirmed', 'reversed')
    `);
  }

  /** Ghi 1 lan don chuyen sang confirmed/reversed. Tra false neu don nay da tung duoc ghi trang thai do. */
  recordOrderStatusEvent(
    merchant: string,
    orderId: string,
    toStatus: "confirmed" | "reversed",
    eventDay: string
  ): boolean {
    const result = this.db
      .prepare(
        "INSERT OR IGNORE INTO order_status_events (merchant, order_id, to_status, event_day, created_at) VALUES (?, ?, ?, ?, ?)"
      )
      .run(merchant, orderId, toStatus, eventDay, new Date().toISOString());
    return Number(result.changes) > 0;
  }

  /** So don chuyen sang confirmed/reversed theo ngay import - 2 cot con lai cua chart "Don hang moi". */
  countOrderStatusEventsByDay(
    fromKey: string,
    toKey: string
  ): Array<{ day: string; toStatus: "confirmed" | "reversed"; count: number }> {
    const rows = this.db
      .prepare(
        `SELECT event_day AS day, to_status, COUNT(*) AS count
         FROM order_status_events
         WHERE event_day BETWEEN ? AND ?
         GROUP BY event_day, to_status`
      )
      .all(fromKey, toKey) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      day: r.day as string,
      toStatus: r.to_status as "confirmed" | "reversed",
      count: r.count as number,
    }));
  }

  /**
   * Ghi nhan 1 don Shopee vua xuat hien trong bao cao import. Tra true neu day la LAN DAU he thong
   * thay ma don nay (don moi that su), false neu da thay roi - lan sau khong doi trang thai/ngay.
   */
  recordSeenOrder(
    merchant: string,
    orderId: string,
    status: "pending" | "confirmed" | "reversed",
    importDay: string
  ): boolean {
    const result = this.db
      .prepare(
        "INSERT OR IGNORE INTO imported_orders (merchant, order_id, status, import_day, created_at) VALUES (?, ?, ?, ?, ?)"
      )
      .run(merchant, orderId, status, importDay, new Date().toISOString());
    return Number(result.changes) > 0;
  }

  /** So don MOI theo ngay import va trang thai LUC IMPORT - du lieu chart "Don hang moi moi ngay". */
  countSeenOrdersByDayAndStatus(
    fromKey: string,
    toKey: string
  ): Array<{ day: string; status: "pending" | "confirmed" | "reversed"; count: number }> {
    const rows = this.db
      .prepare(
        `SELECT import_day AS day, status, COUNT(*) AS count
         FROM imported_orders
         WHERE import_day BETWEEN ? AND ?
         GROUP BY import_day, status`
      )
      .all(fromKey, toKey) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      day: r.day as string,
      status: r.status as "pending" | "confirmed" | "reversed",
      count: r.count as number,
    }));
  }

  /**
   * DB tao truoc 2026-10-01 (truoc khi trang /admin/dashboard can ngay dat don that) se thieu cot
   * nay. KHONG backfill duoc: bao cao Shopee da import xong khong con luu lai o dau, nen entry cu
   * de NULL va moi thong ke tu lui ve created_at qua COALESCE (xem dashboardStats.ts).
   */
  private migrateAddOrderDateColumn(): void {
    const columns = this.db.prepare("PRAGMA table_info(commission_entries)").all() as Array<{
      name: string;
    }>;
    if (!columns.some((col) => col.name === "order_date")) {
      this.db.exec("ALTER TABLE commission_entries ADD COLUMN order_date TEXT");
    }
  }

  /** Cot gio phut giay dat don (2026-10-10). Nullable, khong DEFAULT, khong backfill duoc luc migrate
   * (bao cao da import khong con luu) - se duoc bu dan khi don xuat hien lai trong bao cao import sau. */
  private migrateAddOrderTimeColumn(): void {
    const columns = this.db.prepare("PRAGMA table_info(commission_entries)").all() as Array<{
      name: string;
    }>;
    if (!columns.some((col) => col.name === "order_time")) {
      this.db.exec("ALTER TABLE commission_entries ADD COLUMN order_time TEXT");
    }
  }

  /**
   * Cot danh dau don da bi admin sua tay hoa hong goc (2026-10-10). Nullable, khong DEFAULT: don cu
   * chua tung bi sua nen NULL la dung.
   */
  /**
   * 2 cot tru truoc hoa hong (2026-11-13). Nullable, khong DEFAULT, KHONG backfill: don cu giu NULL =
   * "chua tung tru", va cac lan import sau cung KHONG tru (chu bot chot: chi don moi bi tru).
   */
  /**
   * 6 cot doi tac (2026-11-17). Nullable, khong DEFAULT, KHONG backfill: don cu = khong co doi tac, phan doi tac 0.
   * confirmed_on ghi cho MOI don moi thanh confirmed (khong chi don co doi tac) - chi de hien thi/tinh thang.
   */
  private migrateAddPartnerColumns(): void {
    const columns = this.db.prepare("PRAGMA table_info(commission_entries)").all() as Array<{ name: string }>;
    const add = (name: string, type: string) => {
      if (!columns.some((col) => col.name === name)) {
        this.db.exec(`ALTER TABLE commission_entries ADD COLUMN ${name} ${type}`);
      }
    };
    add("partner_id", "TEXT");
    add("partner_share_percent", "REAL");
    add("partner_bonus_percent", "REAL");
    add("partner_share_amount", "INTEGER");
    add("partner_cancelled_at", "TEXT");
    add("confirmed_on", "TEXT");
    // Lenh thanh toan doi tac (2026-11-17, partnerPayouts.ts): don thuoc lenh nao / bi tru o lenh nao.
    add("partner_payout_id", "TEXT");
    add("partner_clawback_payout_id", "TEXT");
    this.db.exec(`CREATE INDEX IF NOT EXISTS idx_commission_entries_partner ON commission_entries(partner_id)`);
  }

  /**
   * Cot first_order_bonus (2026-12-04): 1 = don dau tien cua user duoc hoan X% (xem resolveOrderShares).
   * Nullable, KHONG backfill. Chi de admin nhan ra - tien da CHOT o user_share_percent/pre_deduct_percent.
   */
  /** 2026-12-07: ID chung (globalId) cua group - group id khac nhau theo tai khoan Zalo nhin. Nullable, khong backfill. */
  private migrateAddZaloGroupGlobalIdColumn(): void {
    const columns = this.db.prepare("PRAGMA table_info(zalo_groups)").all() as Array<{ name: string }>;
    if (!columns.some((col) => col.name === "global_id")) {
      this.db.exec("ALTER TABLE zalo_groups ADD COLUMN global_id TEXT");
    }
  }

  private migrateAddFirstOrderBonusColumn(): void {
    const columns = this.db.prepare("PRAGMA table_info(commission_entries)").all() as Array<{ name: string }>;
    if (!columns.some((col) => col.name === "first_order_bonus")) {
      this.db.exec("ALTER TABLE commission_entries ADD COLUMN first_order_bonus INTEGER");
    }
  }

  private migrateAddPreDeductColumns(): void {
    const columns = this.db.prepare("PRAGMA table_info(commission_entries)").all() as Array<{
      name: string;
    }>;
    if (!columns.some((col) => col.name === "source_commission_amount")) {
      this.db.exec("ALTER TABLE commission_entries ADD COLUMN source_commission_amount REAL");
    }
    if (!columns.some((col) => col.name === "pre_deduct_percent")) {
      this.db.exec("ALTER TABLE commission_entries ADD COLUMN pre_deduct_percent REAL");
    }
  }

  private migrateAddCommissionOverrideColumn(): void {
    const columns = this.db.prepare("PRAGMA table_info(commission_entries)").all() as Array<{
      name: string;
    }>;
    if (!columns.some((col) => col.name === "commission_overridden_at")) {
      this.db.exec("ALTER TABLE commission_entries ADD COLUMN commission_overridden_at TEXT");
    }
  }

  /**
   * 2 cot cua tinh nang giam tien don to (2026-10-08, xem payoutHold.ts). Nullable, khong DEFAULT,
   * KHONG backfill: bao cao da import khong luu lai nen khong suy lai duoc ngay giao hang cua don cu.
   * De NULL -> don cu kha dung ngay, tuc KHONG giam hoi to (tien da hua roi).
   */
  private migrateAddPayoutHoldColumns(): void {
    const columns = this.db.prepare("PRAGMA table_info(commission_entries)").all() as Array<{
      name: string;
    }>;
    const hasColumn = (name: string) => columns.some((col) => col.name === name);
    if (!hasColumn("completed_at")) {
      this.db.exec("ALTER TABLE commission_entries ADD COLUMN completed_at TEXT");
    }
    if (!hasColumn("available_from")) {
      this.db.exec("ALTER TABLE commission_entries ADD COLUMN available_from TEXT");
    }
  }

  /**
   * DB tao truoc 2026-10-01 (truoc khi ty le duoc CHOT theo tung don, xem CommissionEntry.userSharePercent)
   * se thieu 3 cot nay. Nullable CO CHU DICH - khong dat DEFAULT va khong backfill: ty le that luc ghi
   * nhan don cu khong con luu o dau, va suy nguoc tu so tien thi sai khi hoa hong nho. Entry cu de NULL
   * -> luc tinh lai se lui ve ty le hien hanh, dung bang hanh vi truoc khi co tinh nang nay.
   */
  private migrateAddRatePercentColumns(): void {
    const columns = this.db.prepare("PRAGMA table_info(commission_entries)").all() as Array<{
      name: string;
    }>;
    const hasColumn = (name: string) => columns.some((col) => col.name === name);

    if (!hasColumn("tax_percent")) {
      this.db.exec("ALTER TABLE commission_entries ADD COLUMN tax_percent REAL");
    }
    if (!hasColumn("platform_fee_percent")) {
      this.db.exec("ALTER TABLE commission_entries ADD COLUMN platform_fee_percent REAL");
    }
    if (!hasColumn("user_share_percent")) {
      this.db.exec("ALTER TABLE commission_entries ADD COLUMN user_share_percent REAL");
    }
  }

  /** DB tao truoc 2026-08-19 (truoc khi bat buoc dinh kem anh chuyen khoan) se thieu cot nay. */
  private migrateAddWithdrawalProofColumn(): void {
    const columns = this.db.prepare("PRAGMA table_info(withdrawal_requests)").all() as Array<{
      name: string;
    }>;
    if (!columns.some((col) => col.name === "proof_image_path")) {
      this.db.exec("ALTER TABLE withdrawal_requests ADD COLUMN proof_image_path TEXT");
    }
  }

  /**
   * DB tao truoc 2026-08-20 (truoc khi bat buoc form ngan hang luc gui yeu cau rut, xem
   * phan-hoi-cai-thien-trai-nghiem-nguoi-dung.md muc 9) se thieu 3 cot nay. Dung DEFAULT '' cho du
   * lieu cu (cac yeu cau rut da ghi truoc do khong co thong tin ngan hang that).
   */
  /**
   * 2 cot cua tinh nang no hoan tra + huy yeu cau rut (2026-10-08). debt_applied co DEFAULT 0 vi
   * yeu cau cu khong he tru no nao; cancelled_at nullable vi yeu cau cu khong bao gio bi huy.
   */
  private migrateAddWithdrawalDebtColumns(): void {
    const columns = this.db.prepare("PRAGMA table_info(withdrawal_requests)").all() as Array<{
      name: string;
    }>;
    const hasColumn = (name: string) => columns.some((col) => col.name === name);
    if (!hasColumn("debt_applied")) {
      this.db.exec("ALTER TABLE withdrawal_requests ADD COLUMN debt_applied INTEGER NOT NULL DEFAULT 0");
    }
    if (!hasColumn("cancelled_at")) {
      this.db.exec("ALTER TABLE withdrawal_requests ADD COLUMN cancelled_at TEXT");
    }
    if (!hasColumn("cancel_reason")) {
      this.db.exec("ALTER TABLE withdrawal_requests ADD COLUMN cancel_reason TEXT");
    }
  }

  private migrateAddBankInfoColumns(): void {
    const columns = this.db.prepare("PRAGMA table_info(withdrawal_requests)").all() as Array<{
      name: string;
    }>;
    const hasColumn = (name: string) => columns.some((col) => col.name === name);
    if (!hasColumn("bank_name")) {
      this.db.exec("ALTER TABLE withdrawal_requests ADD COLUMN bank_name TEXT NOT NULL DEFAULT ''");
    }
    if (!hasColumn("bank_account_number")) {
      this.db.exec("ALTER TABLE withdrawal_requests ADD COLUMN bank_account_number TEXT NOT NULL DEFAULT ''");
    }
    if (!hasColumn("bank_account_holder")) {
      this.db.exec("ALTER TABLE withdrawal_requests ADD COLUMN bank_account_holder TEXT NOT NULL DEFAULT ''");
    }
  }

  /** DB tao truoc 2026-08-17 (truoc khi co buoc tru thue/phi) se thieu 3 cot nay - them vao neu chua co. */
  private migrateAddTaxColumns(): void {
    const columns = this.db.prepare("PRAGMA table_info(commission_entries)").all() as Array<{
      name: string;
    }>;
    const hasColumn = (name: string) => columns.some((col) => col.name === name);

    if (!hasColumn("tax_amount")) {
      this.db.exec("ALTER TABLE commission_entries ADD COLUMN tax_amount INTEGER NOT NULL DEFAULT 0");
    }
    if (!hasColumn("platform_fee_amount")) {
      this.db.exec(
        "ALTER TABLE commission_entries ADD COLUMN platform_fee_amount INTEGER NOT NULL DEFAULT 0"
      );
    }
    if (!hasColumn("after_tax_amount")) {
      // Default = commission_amount cho du lieu cu (coi nhu chua tru gi), khong the tinh lai chinh xac
      // vi khong biet ty le thue/phi ap dung luc do.
      this.db.exec(
        "ALTER TABLE commission_entries ADD COLUMN after_tax_amount INTEGER NOT NULL DEFAULT 0"
      );
      this.db.exec("UPDATE commission_entries SET after_tax_amount = commission_amount WHERE after_tax_amount = 0");
    }
    if (!hasColumn("product_name")) {
      this.db.exec("ALTER TABLE commission_entries ADD COLUMN product_name TEXT");
    }
  }

  /**
   * Ghi 1 don hang da xac nhan (dung boi ledgerAdmin.ts, xem T2.1 trong spec cho huong tu dong hoa sau nay).
   * Thu tu tru: thue tinh tren commissionAmount goc -> phi san tinh tren phan DA TRU THUE (khong phai
   * tren commissionAmount goc) -> userShareAmount tinh tren phan con lai sau ca thue va phi.
   * Thu tu nay tham khao theo cach 1 bot doi thu hien thi (thue truoc, phi san tren phan da tru thue).
   */
  recordConversion(input: RecordConversionInput): CommissionEntry {
    const maxPlausibleCommission = (input.orderAmount * input.maxCommissionRatioPercent) / 100;
    if (input.commissionAmount > maxPlausibleCommission) {
      throw new ImplausibleCommissionAmountError(
        input.commissionAmount,
        input.orderAmount,
        input.maxCommissionRatioPercent
      );
    }

    const id = randomUUID();
    const createdAt = new Date().toISOString();
    const status: CommissionStatus = input.status ?? "confirmed";
    // input.commissionAmount la so SAN BAO; so dung de chia tien la so con lai sau khi tru truoc.
    const preDeductPercent = input.preDeductPercent ?? 0;
    const commissionAmount = applyPreDeduct(input.commissionAmount, preDeductPercent);

    const partner = input.partner ?? null;
    const { taxAmount, platformFeeAmount, afterTaxAmount, userShareAmount, partnerShareAmount } =
      computeCommissionBreakdown({
        commissionAmount,
        taxPercent: input.taxPercent,
        platformFeePercent: input.platformFeePercent,
        userSharePercent: input.userSharePercent,
        partnerSharePercent: partner?.partnerSharePercent ?? 0,
      });

    const completedAt = input.completedAt ?? null;
    // CHI don da "confirmed" moi chay qua luat giu tien: don admin chu dong ghi "pending" thi chua
    // biet ngay giao hang nen chua co gi de chot (ghi o day se la hua mot ngay roi den luc duyet lai
    // tinh ra ngay khac). Don NHO co the bi tra ve "pending" kem ngay da chot - xem payoutHold.ts.
    const plan =
      status === "confirmed"
        ? resolveConfirmPlan({
            userShareAmount,
            completedAtVn: completedAt,
            fallbackDayVn: todayVnIso(),
            todayVn: todayVnIso(),
            plannedAvailableFrom: null,
            config: input.holdConfig,
          })
        : { status, availableFrom: null };
    const effectiveStatus: CommissionStatus = plan.status;
    const availableFrom = plan.availableFrom;
    // Ngay don thanh confirmed LAN DAU - moc "thang Kha dung" cua doi tac (partnerStatus.ts).
    const confirmedOn = effectiveStatus === "confirmed" ? todayVnIso() : null;
    const partnerShare = partner ? partnerShareAmount : null;

    try {
      this.db
        .prepare(
          `INSERT INTO commission_entries
            (id, created_at, order_date, order_time, completed_at, available_from, platform, user_id, merchant, sub_id, order_id, product_name, order_amount, commission_amount, source_commission_amount, pre_deduct_percent, tax_amount, platform_fee_amount, after_tax_amount, user_share_amount, tax_percent, platform_fee_percent, user_share_percent, status, withdrawal_id, note, partner_id, partner_share_percent, partner_bonus_percent, partner_share_amount, partner_cancelled_at, confirmed_on, first_order_bonus)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, NULL, ?, ?)`
        )
        .run(
          id,
          createdAt,
          input.orderDate ?? null,
          input.orderTime ?? null,
          completedAt,
          availableFrom,
          input.platform,
          input.userId,
          input.merchant,
          input.subId,
          input.orderId,
          input.productName ?? null,
          input.orderAmount,
          commissionAmount,
          input.commissionAmount,
          preDeductPercent,
          taxAmount,
          platformFeeAmount,
          afterTaxAmount,
          userShareAmount,
          // 3 ty le duoc CHOT tai day va khong bao gio ghi de - moi lan tinh lai tien cho don nay
          // deu doc lai 3 so nay (xem effectivePercents()).
          input.taxPercent,
          input.platformFeePercent,
          input.userSharePercent,
          effectiveStatus,
          input.note ?? null,
          partner?.partnerId ?? null,
          partner?.partnerSharePercent ?? null,
          partner?.partnerBonusPercent ?? null,
          partnerShare,
          confirmedOn,
          input.firstOrderBonus ? 1 : null
        );
    } catch (err) {
      if (err instanceof Error && err.message.includes("UNIQUE constraint failed")) {
        throw new DuplicateConversionError(input.orderId);
      }
      throw err;
    }

    return {
      id,
      createdAt,
      orderDate: input.orderDate ?? null,
      orderTime: input.orderTime ?? null,
      completedAt,
      availableFrom,
      platform: input.platform,
      userId: input.userId,
      merchant: input.merchant,
      subId: input.subId,
      orderId: input.orderId,
      productName: input.productName ?? null,
      orderAmount: input.orderAmount,
      commissionAmount,
      taxAmount,
      platformFeeAmount,
      afterTaxAmount,
      userShareAmount,
      taxPercent: input.taxPercent,
      platformFeePercent: input.platformFeePercent,
      userSharePercent: input.userSharePercent,
      commissionOverriddenAt: null,
      sourceCommissionAmount: input.commissionAmount,
      preDeductPercent,
      status: effectiveStatus,
      withdrawalId: null,
      note: input.note ?? null,
      proofImagePath: null,
      partnerId: partner?.partnerId ?? null,
      partnerSharePercent: partner?.partnerSharePercent ?? null,
      partnerBonusPercent: partner?.partnerBonusPercent ?? null,
      partnerShareAmount: partnerShare,
      partnerCancelledAt: null,
      confirmedOn,
      firstOrderBonus: input.firstOrderBonus === true,
    };
  }

  /**
   * Cap nhat lai order_amount/commission_amount (va thue/phi/userShare tinh lai theo) cho 1 entry
   * VAN CON "pending" (2026-08-21, phat hien qua bao cao thuc te: nguon affiliate tra ve commission=0
   * luc giao dich con hold, roi dien dan so lieu uoc tinh that len dashboard cua ho TRUOC KHI duyet
   * hang - nhung sync cu bo qua hoan toan entry da ton tai bat ke trang thai gi, nen dashboard cua
   * bot ket qua bi "dong bang" o 0d cho toi khi don duoc duyet). KHONG doi status (van "pending"), chi cap nhat so
   * lieu hien thi - khac confirmPendingEntry (doi status sang "confirmed").
   */
  updatePendingEntry(
    entryId: string,
    input: {
      orderAmount: number;
      commissionAmount: number;
      productName?: string | null;
      fallbackPercents: RatePercents;
      maxCommissionRatioPercent: number;
    }
  ): CommissionEntry {
    const row = this.db.prepare(`SELECT * FROM commission_entries WHERE id = ?`).get(entryId);
    if (!row) {
      throw new Error(`Khong tim thay commission entry voi id "${entryId}"`);
    }
    const existing = rowToCommissionEntry(row);

    // Don admin da sua tay hoa hong thi GIU so do, bo qua so cua bao cao (xem commissionOverriddenAt).
    // Con lai: tru truoc theo % DA CHOT cua don (don cu NULL -> 0) - khong bao gio tru chong.
    const commissionAmount =
      existing.commissionOverriddenAt !== null
        ? existing.commissionAmount
        : applyPreDeduct(input.commissionAmount, existing.preDeductPercent ?? 0);
    // Don cu (chua tung tru) giu NULL; don moi luon chay theo so san bao moi nhat, ke ca khi bi khoa
    // tay - loi nhuan chu bot tren /admin phai khop tien san tra that.
    const sourceCommissionAmount = existing.preDeductPercent === null ? null : input.commissionAmount;
    const plausibilityAmount = existing.commissionOverriddenAt !== null ? commissionAmount : input.commissionAmount;
    const maxPlausibleCommission = (input.orderAmount * input.maxCommissionRatioPercent) / 100;
    if (plausibilityAmount > maxPlausibleCommission) {
      throw new ImplausibleCommissionAmountError(
        plausibilityAmount,
        input.orderAmount,
        input.maxCommissionRatioPercent
      );
    }

    const percents = effectivePercents(existing, input.fallbackPercents);
    const { taxAmount, platformFeeAmount, afterTaxAmount, userShareAmount, partnerShareAmount } =
      computeCommissionBreakdown({
        commissionAmount,
        ...percents,
        partnerSharePercent: existing.partnerSharePercent ?? 0,
      });
    // Phan doi tac theo % DA CHOT cua don; don khong co doi tac giu NULL (khong ghi 0 gia).
    const partnerShare = existing.partnerId ? partnerShareAmount : null;
    const productName = input.productName ?? existing.productName;

    this.db
      .prepare(
        `UPDATE commission_entries SET order_amount = ?, commission_amount = ?, source_commission_amount = ?,
          tax_amount = ?, platform_fee_amount = ?, after_tax_amount = ?, user_share_amount = ?,
          tax_percent = ?, platform_fee_percent = ?, user_share_percent = ?, product_name = ?,
          partner_share_amount = ?
         WHERE id = ?`
      )
      .run(
        input.orderAmount,
        commissionAmount,
        sourceCommissionAmount,
        taxAmount,
        platformFeeAmount,
        afterTaxAmount,
        userShareAmount,
        // Ghi lai ty le VUA DUNG: voi entry da co ty le chot thi day la ghi de chinh no (vo hai),
        // voi entry cu (null) thi day la lan CHOT dau tien - tu lan import sau no khong con troi
        // theo % hien hanh nua.
        percents.taxPercent,
        percents.platformFeePercent,
        percents.userSharePercent,
        productName,
        partnerShare,
        entryId
      );

    return {
      ...existing,
      orderAmount: input.orderAmount,
      commissionAmount,
      sourceCommissionAmount,
      taxAmount,
      platformFeeAmount,
      afterTaxAmount,
      userShareAmount,
      partnerShareAmount: partnerShare,
      ...percents,
      productName,
    };
  }

  /**
   * Admin SUA TAY hoa hong goc cua 1 don "pending" (2026-10-10). Tinh lai 4 cot tien bang CHINH ty le
   * da chot cua don (effectivePercents), khong dung % hien hanh, roi KHOA so nay: cac lan import sau
   * (updatePendingEntry/confirmPendingEntry) giu nguyen no thay vi lay so cua bao cao Shopee.
   * Chi don pending - don da Kha dung la tien user co the dang rut.
   */
  overrideCommissionAmount(
    entryId: string,
    input: { commissionAmount: number; fallbackPercents: RatePercents; maxCommissionRatioPercent: number }
  ): CommissionEntry {
    const existing = this.requirePendingEntry(entryId);
    if (!Number.isFinite(input.commissionAmount) || input.commissionAmount < 0) {
      throw new Error("Hoa hong goc phai la so >= 0.");
    }
    const maxPlausibleCommission = (existing.orderAmount * input.maxCommissionRatioPercent) / 100;
    if (input.commissionAmount > maxPlausibleCommission) {
      throw new ImplausibleCommissionAmountError(
        input.commissionAmount,
        existing.orderAmount,
        input.maxCommissionRatioPercent
      );
    }

    const percents = effectivePercents(existing, input.fallbackPercents);
    const { taxAmount, platformFeeAmount, afterTaxAmount, userShareAmount, partnerShareAmount } =
      computeCommissionBreakdown({
        commissionAmount: input.commissionAmount,
        ...percents,
        partnerSharePercent: existing.partnerSharePercent ?? 0,
      });
    const partnerShare = existing.partnerId ? partnerShareAmount : null;
    const overriddenAt = new Date().toISOString();

    this.db
      .prepare(
        // available_from = NULL: ngay vao Kha dung da chot duoc tinh TREN SO TIEN cu, sua hoa hong
        // len tren nguong thi don thanh don TO va phai giam 7 ngay chu khong phai cho 1 ngay nua
        // (2026-10-11) - xoa de lan import sau chot lai theo so moi, xem payoutHold.ts.
        `UPDATE commission_entries SET commission_amount = ?, tax_amount = ?, platform_fee_amount = ?,
          after_tax_amount = ?, user_share_amount = ?, tax_percent = ?, platform_fee_percent = ?,
          user_share_percent = ?, commission_overridden_at = ?, available_from = NULL, partner_share_amount = ?
         WHERE id = ? AND status = 'pending'`
      )
      .run(
        input.commissionAmount,
        taxAmount,
        platformFeeAmount,
        afterTaxAmount,
        userShareAmount,
        percents.taxPercent,
        percents.platformFeePercent,
        percents.userSharePercent,
        overriddenAt,
        partnerShare,
        entryId
      );

    return {
      ...existing,
      commissionAmount: input.commissionAmount,
      taxAmount,
      platformFeeAmount,
      afterTaxAmount,
      userShareAmount,
      ...percents,
      commissionOverriddenAt: overriddenAt,
      availableFrom: null,
      partnerShareAmount: partnerShare,
    };
  }

  /**
   * Bo khoa hoa hong goc (2026-10-10): chi go dau khoa, KHONG tu doi so tien - lan import ke tiep
   * moi lay lai so cua Shopee. Cho admin go duong lui khi khoa nham.
   */
  clearCommissionOverride(entryId: string): CommissionEntry {
    const existing = this.requirePendingEntry(entryId);
    this.db
      .prepare(`UPDATE commission_entries SET commission_overridden_at = NULL WHERE id = ? AND status = 'pending'`)
      .run(entryId);
    return { ...existing, commissionOverriddenAt: null };
  }

  private requirePendingEntry(entryId: string): CommissionEntry {
    const row = this.db.prepare(`SELECT * FROM commission_entries WHERE id = ?`).get(entryId);
    if (!row) {
      throw new Error(`Khong tim thay commission entry voi id "${entryId}"`);
    }
    const entry = rowToCommissionEntry(row);
    if (entry.status !== "pending") {
      throw new EntryNotPendingError();
    }
    return entry;
  }

  /**
   * Chuyen 1 entry dang "pending" (bao cao Shopee ghi "Dang cho xu ly"/"Chua thanh toan", xem
   * shopeeReportImport.ts) sang "confirmed" khi bao cao sau do ghi "Hoan thanh" -
   * UPDATE tai cho thay vi INSERT moi, vi INSERT se dung UNIQUE constraint (merchant, order_id)
   * da co san tu luc con pending (DuplicateConversionError). Tinh lai thue/phi/userShare tu
   * commissionAmount/orderAmount MOI NHAT trong bao cao luc duyet - co the khac nhe so voi
   * luc con hold (hiem nhung co the xay ra), khong tin so lieu cu.
   */
  confirmPendingEntry(
    entryId: string,
    input: {
      orderAmount: number;
      commissionAmount: number;
      productName?: string | null;
      fallbackPercents: RatePercents;
      maxCommissionRatioPercent: number;
      /** Ngay Shopee ghi don "Hoan thanh" - chi co o bao cao luc don duoc duyet, xem payoutHold.ts. */
      completedAt?: string | null;
      /** BAT BUOC: day la luc CHOT ngay mo khoa cua don. Khong giam thi truyen thresholdVnd: 0. */
      holdConfig: PayoutHoldConfig;
    }
  ): CommissionEntry {
    const row = this.db.prepare(`SELECT * FROM commission_entries WHERE id = ?`).get(entryId);
    if (!row) {
      throw new Error(`Khong tim thay commission entry voi id "${entryId}"`);
    }
    const existing = rowToCommissionEntry(row);

    // Don admin da sua tay hoa hong thi GIU so do, bo qua so cua bao cao (xem commissionOverriddenAt).
    // Con lai: tru truoc theo % DA CHOT cua don (don cu NULL -> 0) - khong bao gio tru chong.
    const commissionAmount =
      existing.commissionOverriddenAt !== null
        ? existing.commissionAmount
        : applyPreDeduct(input.commissionAmount, existing.preDeductPercent ?? 0);
    // Don cu (chua tung tru) giu NULL; don moi luon chay theo so san bao moi nhat, ke ca khi bi khoa
    // tay - loi nhuan chu bot tren /admin phai khop tien san tra that.
    const sourceCommissionAmount = existing.preDeductPercent === null ? null : input.commissionAmount;
    const plausibilityAmount = existing.commissionOverriddenAt !== null ? commissionAmount : input.commissionAmount;
    const maxPlausibleCommission = (input.orderAmount * input.maxCommissionRatioPercent) / 100;
    if (plausibilityAmount > maxPlausibleCommission) {
      throw new ImplausibleCommissionAmountError(
        plausibilityAmount,
        input.orderAmount,
        input.maxCommissionRatioPercent
      );
    }

    const percents = effectivePercents(existing, input.fallbackPercents);
    const { taxAmount, platformFeeAmount, afterTaxAmount, userShareAmount, partnerShareAmount } =
      computeCommissionBreakdown({
        commissionAmount,
        ...percents,
        partnerSharePercent: existing.partnerSharePercent ?? 0,
      });
    // Phan doi tac theo % DA CHOT cua don; don khong co doi tac giu NULL (khong ghi 0 gia).
    const partnerShare = existing.partnerId ? partnerShareAmount : null;
    const productName = input.productName ?? existing.productName;

    // Day la DUNG luc don chuyen sang confirmed, tuc luc CHOT ngay mo khoa. Bao cao luc duyet moi co
    // cot "Thời gian hoàn thành" (don con pending thi cot do trong - da doi chieu file that).
    const completedAt = input.completedAt ?? existing.completedAt;
    // Don NHO co the con phai cho vai ngay o "pending" truoc khi vao Kha dung (2026-10-11): ham nay
    // KHONG con bao dam tra ve entry "confirmed", caller phai doc entry.status. Ngay da chot tu lan
    // import truoc duoc truyen vao de khong bi tinh lai theo setting hien hanh - xem payoutHold.ts.
    const plan = resolveConfirmPlan({
      userShareAmount,
      completedAtVn: completedAt,
      fallbackDayVn: todayVnIso(),
      todayVn: todayVnIso(),
      plannedAvailableFrom: existing.availableFrom,
      config: input.holdConfig,
    });
    const availableFrom = plan.availableFrom;

    this.db
      .prepare(
        `UPDATE commission_entries SET status = ?, order_amount = ?, commission_amount = ?,
          source_commission_amount = ?, tax_amount = ?, platform_fee_amount = ?, after_tax_amount = ?, user_share_amount = ?,
          tax_percent = ?, platform_fee_percent = ?, user_share_percent = ?, product_name = ?,
          completed_at = ?, available_from = ?, partner_share_amount = ?,
          confirmed_on = CASE WHEN ? = 'confirmed' THEN COALESCE(confirmed_on, ?) ELSE confirmed_on END
         WHERE id = ?`
      )
      .run(
        plan.status,
        input.orderAmount,
        commissionAmount,
        sourceCommissionAmount,
        taxAmount,
        platformFeeAmount,
        afterTaxAmount,
        userShareAmount,
        percents.taxPercent,
        percents.platformFeePercent,
        percents.userSharePercent,
        productName,
        completedAt,
        availableFrom,
        partnerShare,
        plan.status,
        todayVnIso(),
        entryId
      );

    return {
      ...existing,
      status: plan.status,
      orderAmount: input.orderAmount,
      commissionAmount,
      sourceCommissionAmount,
      taxAmount,
      platformFeeAmount,
      afterTaxAmount,
      userShareAmount,
      ...percents,
      productName,
      completedAt,
      availableFrom,
      partnerShareAmount: partnerShare,
      confirmedOn: plan.status === "confirmed" ? (existing.confirmedOn ?? todayVnIso()) : (existing.confirmedOn ?? null),
    };
  }

  /**
   * Kha dung = tong hoa hong da xac nhan, CHUA bi giu boi 1 yeu cau rut nao, VA da qua ngay mo khoa.
   *
   * KHONG tru no hoan tra (mo hinh no 2026-10-08, yeu cau truc tiep cua user - DAO NGUOC ban dau
   * "Kha dung = gross - no"): no dung RIENG (getOutstandingDebtTotal) va chi bi tru LUC YEU CAU RUT
   * DUOC DUYET, xem requestWithdrawal. Ly do: tru thang vao Kha dung lam user thay so du "tut" ma
   * khong lam gi, va tron 2 so voi nhau thanh 1 con so khong ai doi chieu duoc.
   *
   * available_from NULL nghia la kha dung ngay (don duoi nguong giam, hoac entry ghi truoc
   * 2026-10-08 nen khong giam hoi to) - xem payoutHold.ts.
   *
   * Dung todayVnIso() chu KHONG date('now') cua SQLite: cai do la UTC, se mo khoa lech 7 tieng
   * (Railway chay UTC, 00:30 ngay 09/10 gio VN van la 17:30 ngay 08/10 UTC).
   */
  getAvailableBalance(platform: Platform, userId: string): number {
    const row = this.db
      .prepare(
        `SELECT COALESCE(SUM(user_share_amount), 0) AS total FROM commission_entries
         WHERE platform = ? AND user_id = ? AND status = 'confirmed' AND withdrawal_id IS NULL
           AND (available_from IS NULL OR available_from <= ?)`
      )
      .get(platform, userId, todayVnIso()) as { total: number };
    return row.total;
  }

  /** Tien da duoc Shopee duyet nhung con bi giam - doi xung voi getAvailableBalance(). */
  getHeldBalance(platform: Platform, userId: string): number {
    const row = this.db
      .prepare(
        `SELECT COALESCE(SUM(user_share_amount), 0) AS total FROM commission_entries
         WHERE platform = ? AND user_id = ? AND status = 'confirmed' AND withdrawal_id IS NULL
           AND available_from IS NOT NULL AND available_from > ?`
      )
      .get(platform, userId, todayVnIso()) as { total: number };
    return row.total;
  }

  /**
   * Danh sach don dang bi giam, de dashboard hien ngay mo khoa cua TUNG don (moi don co moc giao
   * hang rieng - gop lai thanh 1 ngay chung la noi sai voi don mo som).
   */
  getHeldEntries(platform: Platform, userId: string): CommissionEntry[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM commission_entries
         WHERE platform = ? AND user_id = ? AND status = 'confirmed' AND withdrawal_id IS NULL
           AND available_from IS NOT NULL AND available_from > ?
         ORDER BY available_from ASC, rowid DESC`
      )
      .all(platform, userId, todayVnIso());
    return rows.map(rowToCommissionEntry);
  }

  /** Danh sach entries + cac tong, dung cho dashboard ca nhan. */
  getUserSummary(platform: Platform, userId: string): UserLedgerSummary {
    // LEFT JOIN withdrawal_requests de lay proof_image_path (bang chung da chuyen khoan) cho cac
    // entry "paid" - user xem duoc anh admin da dinh kem luc "Danh dau da tra" ngay tren dashboard.
    const rows = this.db
      .prepare(
        `SELECT ce.*, wr.proof_image_path AS withdrawal_proof_image_path
         FROM commission_entries ce
         LEFT JOIN withdrawal_requests wr ON ce.withdrawal_id = wr.id
         WHERE ce.platform = ? AND ce.user_id = ?
         ORDER BY ce.created_at DESC`
      )
      .all(platform, userId);
    const entries = rows.map(rowToCommissionEntry);

    // Doc tu withdrawal_requests chu KHONG cong user_share_amount cua entry (mo hinh no 2026-10-08):
    // - "Dang cho rut" = so user YEU CAU rut (W = amount + debt_applied): no CHUA bi tru cho toi luc
    //   admin duyet, nen user phai thay dung con so minh vua bam rut, khong phai so da tru no.
    // - "Da nhan" = amount (so NET ngan hang that su chuyen) - khop sao ke user dang cam. Yeu cau tu
    //   dong xac nhan (W <= no) co amount = 0 nen khong cong gi vao day: user khong nhan dong nao.
    const pendingRow = this.db
      .prepare(
        `SELECT COALESCE(SUM(amount + debt_applied), 0) AS total FROM withdrawal_requests
         WHERE platform = ? AND user_id = ? AND status = 'requested'`
      )
      .get(platform, userId) as { total: number };

    const paidRow = this.db
      .prepare(
        `SELECT COALESCE(SUM(amount), 0) AS total FROM withdrawal_requests
         WHERE platform = ? AND user_id = ? AND status = 'paid'`
      )
      .get(platform, userId) as { total: number };

    return {
      entries,
      entryItems: this.listEntryItemsFor(entries),
      availableBalance: this.getAvailableBalance(platform, userId),
      heldBalance: this.getHeldBalance(platform, userId),
      heldEntries: this.getHeldEntries(platform, userId),
      debtRemaining: this.getOutstandingDebtTotal(platform, userId),
      debts: this.listOutstandingDebts(platform, userId),
      pendingBalance: pendingRow.total,
      paidTotal: paidRow.total,
    };
  }

  /**
   * Ghi/cap nhat ten hien thi cua 1 user (lay tu ctx.from cua Telegram hoac message.data.dName cua
   * Zalo, goi moi khi bot nhan duoc tin nhan) - chi de admin de nhan dien, khong dung de tinh toan.
   * Bo qua neu displayName rong (khong ghi de ten da biet bang chuoi rong).
   *
   * avatarUrl (2026-10-09) la TUY CHON va rong/thieu KHONG ghi de avatar da biet - cung quy tac
   * voi ten rong, nhung o day la dieu kien song con: MOI tin nhan Zalo deu goi ham nay ma event tin
   * nhan KHONG mang avatar, ghi thang se lam moi cau khach nhan xoa sach avatar vua dong bo tu
   * roster group. Chi co duong dong bo group (currentMems/getGroupMembersInfo) mang avatar that.
   */
  upsertUserProfile(platform: Platform, userId: string, displayName: string, avatarUrl?: string): void {
    const trimmed = displayName.trim();
    const avatar = avatarUrl?.trim() ?? "";
    if (trimmed === "") return;

    const updatedAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO user_profiles (platform, user_id, display_name, avatar_url, updated_at)
         VALUES (?, ?, ?, NULLIF(?, ''), ?)
         ON CONFLICT(platform, user_id) DO UPDATE SET
           display_name = excluded.display_name,
           avatar_url = COALESCE(excluded.avatar_url, user_profiles.avatar_url),
           updated_at = excluded.updated_at`
      )
      .run(platform, userId, trimmed, avatar, updatedAt);
  }

  /**
   * Ghi nhan 1 user Zalo bot vua thay trong 1 group (2026-10-09) - goi tu zalo/bot.ts luc dong bo
   * roster group va khi co thanh vien moi join. Chi cong don, khong co duong xoa (xem doc comment
   * cua bang zalo_known_users). Khong ghi gi ve ho so: ten/avatar di qua upsertUserProfile de chi
   * co MOT nguon ten hien thi duy nhat.
   */
  upsertZaloKnownUser(groupId: string, userId: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO zalo_known_users (group_id, user_id, first_seen_at, last_seen_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(group_id, user_id) DO UPDATE SET last_seen_at = excluded.last_seen_at`
      )
      .run(groupId, userId, now, now);
  }

  /**
   * "Claim" gui DM chao mung cho 1 user LAN DAU tien (2026-08-20, yeu cau truc tiep cua user) -
   * dung INSERT (khong phai SELECT roi INSERT rieng) de tranh race neu 2 tin nhan dau tien cua
   * cung 1 user den gan nhau cung luc (Zalo adapter khong await tuan tu tung handler, xem ghi
   * chu trong zalo/bot.ts). Tra ve true CHI o lan goi DAU TIEN (INSERT thanh cong) - goi lai voi
   * cung (platform,userId) tra ve false (UNIQUE constraint) va KHONG duoc gui DM nua.
   */
  tryClaimWelcomeMessage(platform: Platform, userId: string): boolean {
    try {
      this.db
        .prepare(`INSERT INTO welcome_messages (platform, user_id, sent_at) VALUES (?, ?, ?)`)
        .run(platform, userId, new Date().toISOString());
      return true;
    } catch (err) {
      if (err instanceof Error && err.message.includes("UNIQUE constraint failed")) {
        return false;
      }
      throw err;
    }
  }

  /**
   * Claim-once cho DM chao mung LUC user vua duoc ADD vao group (2026-09-07) - bang RIENG voi
   * welcome_messages (khac trigger: welcome_messages la luc gui link san pham dau tien) thay vi
   * them cot phan loai vao bang cu, de khong phai doi PRIMARY KEY cua 1 bang da co du lieu that
   * tren production. Cung pattern INSERT-roi-catch UNIQUE nhu tryClaimWelcomeMessage o tren.
   */
  tryClaimGroupJoinMessage(platform: Platform, userId: string): boolean {
    try {
      this.db
        .prepare(`INSERT INTO group_join_messages (platform, user_id, sent_at) VALUES (?, ?, ?)`)
        .run(platform, userId, new Date().toISOString());
      return true;
    } catch (err) {
      if (err instanceof Error && err.message.includes("UNIQUE constraint failed")) {
        return false;
      }
      throw err;
    }
  }

  /**
   * Gianh quyen gui cau huong dan cho (group, user) (2026-12-09, chu bot): true = chua gui trong `windowMs` vua qua,
   * moc gui duoc ghi NGAY (mot cau lenh, nen 2 tin den cung luc chi 1 tin thang). false = da gui roi, im.
   */
  tryClaimGroupUsageNotice(groupId: string, userId: string, nowMs: number, windowMs: number): boolean {
    const result = this.db
      .prepare(
        `INSERT INTO group_usage_notices (group_id, user_id, sent_at_ms) VALUES (?, ?, ?)
         ON CONFLICT (group_id, user_id) DO UPDATE SET sent_at_ms = excluded.sent_at_ms
         WHERE group_usage_notices.sent_at_ms <= ?`
      )
      .run(groupId, userId, nowMs, nowMs - windowMs);
    return Number(result.changes) > 0;
  }

  /**
   * Tai khoan Zalo (uid) ma khach dang tro chuyen (2026-12-05, tai khoan tro li). null = chua biet (khach chua
   * nhan tai khoan nao, hoac moi chat truoc khi co bang nay) -> pool thu theo thu tu uu tien.
   */
  getZaloDmAffinity(userId: string): string | null {
    const row = this.db.prepare(`SELECT account_uid FROM zalo_dm_affinity WHERE user_id = ?`).get(userId) as
      | { account_uid: string }
      | undefined;
    return row?.account_uid ?? null;
  }

  /** Ghi de theo lan tuong tac MOI NHAT: khach nhan toi tai khoan, hoac tai khoan gui DM chu dong thanh cong. */
  setZaloDmAffinity(userId: string, accountUid: string): void {
    this.db
      .prepare(
        `INSERT INTO zalo_dm_affinity (user_id, account_uid, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET account_uid = excluded.account_uid, updated_at = excluded.updated_at`
      )
      .run(userId, accountUid, new Date().toISOString());
  }

  /** uid chuan (theo bot chinh) -> uid cua cung nguoi theo tai khoan `accountUid`. Xem bang zalo_uid_map. */
  getZaloLocalUid(accountUid: string, canonicalUid: string): string | null {
    const row = this.db
      .prepare(`SELECT local_uid FROM zalo_uid_map WHERE account_uid = ? AND canonical_uid = ?`)
      .get(accountUid, canonicalUid) as { local_uid: string } | undefined;
    return row?.local_uid ?? null;
  }

  getZaloCanonicalUid(accountUid: string, localUid: string): string | null {
    const row = this.db
      .prepare(`SELECT canonical_uid FROM zalo_uid_map WHERE account_uid = ? AND local_uid = ?`)
      .get(accountUid, localUid) as { canonical_uid: string } | undefined;
    return row?.canonical_uid ?? null;
  }

  /** Chi goi voi ban doi DA KIEM TRA NGUOC (accountPool). Xoa moi dong dung lai 1 trong 2 khoa roi ghi moi. */
  setZaloUidMapping(accountUid: string, canonicalUid: string, localUid: string): void {
    this.db.exec("BEGIN");
    try {
      this.db
        .prepare(`DELETE FROM zalo_uid_map WHERE account_uid = ? AND (canonical_uid = ? OR local_uid = ?)`)
        .run(accountUid, canonicalUid, localUid);
      this.db
        .prepare(`INSERT INTO zalo_uid_map (account_uid, canonical_uid, local_uid, updated_at) VALUES (?, ?, ?, ?)`)
        .run(accountUid, canonicalUid, localUid, new Date().toISOString());
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  /**
   * Ghi nhan 1 group Zalo bot dang o (2026-09-11) - goi tu zalo/bot.ts khi dong bo danh sach group
   * luc dang nhap va khi thay tin nhan tu group chua biet. Giu nguyen `notify_enabled` neu group da
   * ton tai: day la lua chon cua ADMIN tren /admin/settings, dong bo lai danh sach group khong duoc
   * lam mat no. Ten rong ("" - khi getGroupInfo that bai hoac khong tra ve ten) cung khong ghi de
   * ten da biet truoc do, de danh sach tren trang admin khong bi trong ten sau 1 lan goi API loi.
   */
  upsertZaloGroup(groupId: string, name: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO zalo_groups (group_id, name, notify_enabled, created_at, last_seen_at)
         VALUES (?, ?, 0, ?, ?)
         ON CONFLICT(group_id) DO UPDATE SET
           name = CASE WHEN excluded.name = '' THEN zalo_groups.name ELSE excluded.name END,
           last_seen_at = excluded.last_seen_at`
      )
      .run(groupId, name, now, now);
  }

  /**
   * ID chung (globalId) cua group THEO bot chinh doc duoc qua getGroupInfo (2026-12-07). Tro li nhin cung group bang
   * group id KHAC, nen chi nhan ra group khach hang qua ID chung. Chuoi rong khong ghi de gia tri da biet.
   */
  setZaloGroupGlobalId(groupId: string, globalId: string): void {
    if (globalId === "") return;
    this.db.prepare(`UPDATE zalo_groups SET global_id = ? WHERE group_id = ?`).run(globalId, groupId);
  }

  /** ID chung da luu cua group (group id theo bot chinh); null = chua biet. */
  getZaloGroupGlobalId(groupId: string): string | null {
    const row = this.db.prepare(`SELECT global_id FROM zalo_groups WHERE group_id = ?`).get(groupId) as
      | { global_id: string | null }
      | undefined;
    return row?.global_id || null;
  }

  /** group id (theo bot chinh) cua group co ID chung nay; null = chua biet. */
  findZaloGroupIdByGlobalId(globalId: string): string | null {
    if (globalId === "") return null;
    const row = this.db.prepare(`SELECT group_id FROM zalo_groups WHERE global_id = ?`).get(globalId) as
      | { group_id: string }
      | undefined;
    return row?.group_id ?? null;
  }

  /** uid (theo bot chinh) cua moi thanh vien group khach hang da biet - de tro li doi san uid truoc khi can. */
  listCustomerRosterUserIds(): string[] {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT k.user_id FROM zalo_known_users k
         JOIN zalo_groups g ON g.group_id = k.group_id AND g.notify_enabled = 1`
      )
      .all() as Array<{ user_id: string }>;
    return rows.map((row) => row.user_id);
  }

  /** Dung boi zalo/bot.ts de chi goi getGroupInfo (1 request mang) cho group chua tung thay. */
  hasZaloGroup(groupId: string): boolean {
    const row = this.db.prepare(`SELECT 1 FROM zalo_groups WHERE group_id = ?`).get(groupId);
    return row !== undefined;
  }

  /** Toan bo group da biet (cho form checkbox tren /admin/settings) - sap theo ten cho de tim. */
  listZaloGroups(): ZaloGroup[] {
    const rows = this.db
      .prepare(`SELECT group_id, name, notify_enabled, created_at, last_seen_at FROM zalo_groups ORDER BY name, group_id`)
      .all() as Array<{
      group_id: string;
      name: string;
      notify_enabled: number;
      created_at: string;
      last_seen_at: string;
    }>;
    return rows.map(mapZaloGroupRow);
  }

  /** Cac group admin da tick - dung boi POST /admin/record-orders/shopee-report de gui thong bao. */
  listNotifyEnabledZaloGroups(): ZaloGroup[] {
    const rows = this.db
      .prepare(
        `SELECT group_id, name, notify_enabled, created_at, last_seen_at FROM zalo_groups
         WHERE notify_enabled = 1 ORDER BY name, group_id`
      )
      .all() as Array<{
      group_id: string;
      name: string;
      notify_enabled: number;
      created_at: string;
      last_seen_at: string;
    }>;
    return rows.map(mapZaloGroupRow);
  }

  /**
   * Luu lai TOAN BO lua chon tu form checkbox: bat dung cac group_id duoc tick, tat tat ca phan con
   * lai (form HTML khong gui ve checkbox bi bo tick, nen khong the suy ra "group nao vua bi tat" -
   * phai ghi lai ca danh sach). group_id la (vd group bot da roi khoi) khong tao dong moi: UPDATE
   * chi tac dong len dong da ton tai.
   */
  setZaloGroupNotifySelection(groupIds: string[]): void {
    this.db.exec(`UPDATE zalo_groups SET notify_enabled = 0`);
    const stmt = this.db.prepare(`UPDATE zalo_groups SET notify_enabled = 1 WHERE group_id = ?`);
    for (const groupId of groupIds) {
      stmt.run(groupId);
    }
  }

  /**
   * Khoa FAQ cho 1 thread (2026-09-13). mutedUntilMs = null nghia la khoa VO THOI HAN (lenh /im cua
   * admin); truyen epoch ms de khoa co han (admin vua go tay, hoac bot khong hieu cau hoi).
   * Luu DB chu khong giu trong RAM: deploy/restart khong duoc lam bot "tinh day noi leo" giua luc
   * admin dang tu van user.
   */
  muteFaqThread(platform: string, threadId: string, mutedUntilMs: number | null, reason: FaqMuteReason): void {
    this.db
      .prepare(
        `INSERT INTO faq_thread_mutes (platform, thread_id, muted_until, reason, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(platform, thread_id) DO UPDATE SET
           muted_until = excluded.muted_until,
           reason = excluded.reason,
           updated_at = excluded.updated_at`
      )
      .run(platform, threadId, mutedUntilMs, reason, Date.now());
  }

  unmuteFaqThread(platform: string, threadId: string): void {
    this.db.prepare(`DELETE FROM faq_thread_mutes WHERE platform = ? AND thread_id = ?`).run(platform, threadId);
  }

  /** muted_until NULL = vo thoi han; con lai so sanh voi nowMs (truyen vao de test duoc moc thoi gian). */
  isFaqThreadMuted(platform: string, threadId: string, nowMs: number): boolean {
    const row = this.db
      .prepare(`SELECT muted_until FROM faq_thread_mutes WHERE platform = ? AND thread_id = ?`)
      .get(platform, threadId) as { muted_until: number | null } | undefined;
    if (row === undefined) return false;
    if (row.muted_until === null) return true;
    return row.muted_until > nowMs;
  }

  /** Dung boi dashboard ca nhan (GET /d/:token) de hien ten hien thi + userId - tra 1 user, khong can load ca bang nhu getDisplayNamesMap(). */
  getDisplayName(platform: Platform, userId: string): string | null {
    const row = this.db
      .prepare(`SELECT display_name FROM user_profiles WHERE platform = ? AND user_id = ?`)
      .get(platform, userId) as { display_name: string } | undefined;
    return row ? row.display_name : null;
  }

  /**
   * Cac user co ten hien thi chua `search` (khong phan biet hoa/thuong va dau), dang khoa "platform:userId".
   * Dung boi /admin/links: bang requests nam o DB khac nen khong JOIN duoc, route tra khoa o day roi dua
   * xuong logStore. Chuoi rong -> mang rong (khong khop het user).
   */
  findUserKeysByDisplayName(search: string): string[] {
    const needle = foldForNameSearch(search.trim());
    if (needle === "") return [];
    const keys: string[] = [];
    for (const [key, name] of this.getDisplayNamesMap()) {
      if (foldForNameSearch(name).includes(needle)) keys.push(key);
    }
    return keys;
  }

  /**
   * Cac TEN SAN PHAM (khac nhau) chua `search`, khong phan biet hoa/thuong va dau - o tim cua /admin/orders
   * (2026-10-14). So khop o JS thay vi LIKE vi LIKE cua SQLite chi bo qua hoa/thuong voi ASCII: ten san pham
   * la chu co dau, admin go "kinh cuong luc" la chuyen thuong xuyen. Chi quet DISTINCT product_name (it hon
   * nhieu so voi so don, vi nhieu don cung 1 san pham) roi dua ket qua xuong SQL qua MOT tham so json_each
   * - go 1 chu cai co the khop hang tram ten, `IN (?,?,...)` se cham tran so tham so cua SQLite.
   * `table` chi nhan 2 hang so, khong bao gio la chuoi nguoi dung. Chuoi rong -> mang rong.
   */
  private matchProductNames(
    table: "commission_entries" | "indirect_commissions" | "video_commissions",
    search: string | undefined
  ): string[] {
    const needle = foldForNameSearch((search ?? "").trim());
    if (needle === "") return [];
    const rows = this.db
      .prepare(`SELECT DISTINCT product_name FROM ${table} WHERE product_name IS NOT NULL`)
      .all() as Array<{ product_name: string }>;
    return rows.map((r) => r.product_name).filter((name) => foldForNameSearch(name).includes(needle));
  }

  /**
   * Ten + avatar cua nhieu user trong MOT query (2026-11-16, danh sach nguoi nhan o /admin/thong-bao). User chua
   * co ho so thi khong co trong map.
   */
  getUserProfiles(platform: Platform, userIds: string[]): Map<string, { displayName: string; avatarUrl: string | null }> {
    const rows = this.db
      .prepare(
        `SELECT user_id, display_name, avatar_url FROM user_profiles
         WHERE platform = ? AND user_id IN (SELECT value FROM json_each(?))`
      )
      .all(platform, JSON.stringify(userIds)) as Array<{ user_id: string; display_name: string; avatar_url: string | null }>;
    return new Map(rows.map((r) => [r.user_id, { displayName: r.display_name, avatarUrl: r.avatar_url }]));
  }

  /**
   * Trong danh sach userIds, ai da co it nhat 1 don (moi trang thai, ke ca da huy) - bo loc nguoi nhan o
   * /admin/thong-bao (2026-12-03). Xem broadcastAudience.ts.
   */
  userIdsWithOrders(platform: Platform, userIds: string[]): Set<string> {
    if (userIds.length === 0) return new Set();
    const rows = this.db
      .prepare(
        `SELECT DISTINCT user_id FROM commission_entries
         WHERE platform = ? AND user_id IN (SELECT value FROM json_each(?))`
      )
      .all(platform, JSON.stringify(userIds)) as Array<{ user_id: string }>;
    return new Set(rows.map((r) => r.user_id));
  }

  /** Dung boi trang admin (withdrawals/orders) de tra cuu ten hien thi theo key "platform:userId". */
  getDisplayNamesMap(): Map<string, string> {
    const rows = this.db.prepare(`SELECT platform, user_id, display_name FROM user_profiles`).all() as Array<{
      platform: Platform;
      user_id: string;
      display_name: string;
    }>;
    const map = new Map<string, string>();
    for (const r of rows) {
      map.set(`${r.platform}:${r.user_id}`, r.display_name);
    }
    return map;
  }

  /** Tong hop theo tung user, dung cho trang admin /admin/users. Sap xep theo so du kha dung giam dan. */
  listUsers(): Array<{
    platform: Platform;
    userId: string;
    displayName: string | null;
    /** Avatar Zalo (2026-10-09), null khi bot chua tung dong bo duoc - UI lui ve o tron chu cai. */
    avatarUrl: string | null;
    /** Khop con so user thay tren dashboard - KHONG tru no (no nam rieng o debtRemaining). */
    availableBalance: number;
    /** Tien dang bi giam (chua qua ngay mo khoa). */
    heldBalance: number;
    /** No hoan tra con phai tru. */
    debtRemaining: number;
    /** So admin PHAI CHUYEN cua yeu cau dang cho (da tru no) - khac pendingBalance cua getUserSummary. */
    pendingBalance: number;
    /**
     * Phan user SE nhan cua cac don dang "pending" (cho Shopee duyet), 2026-10-10. KHAC pendingBalance
     * o tren: do la tien user DA bam rut va cho admin chuyen khoan, day la tien chua thanh Kha dung.
     */
    pendingConfirmationBalance: number;
    paidTotal: number;
    ordersCount: number;
    /** % hoa hong rieng dang cau hinh cho user nay, null neu dung % chung. */
    commissionOverride: UserCommissionOverride | null;
  }> {
    const rows = this.db
      .prepare(
        // Hop nhat 2 nguon (2026-10-09): user da co don + user Zalo bot tung thay trong group khach
        // hang (zalo_known_users, loc theo notify_enabled - xem doc comment cua bang do). Nho vay
        // admin cau hinh duoc % hoa hong rieng cho nguoi CHUA mua lan nao.
        // CAI BAY: COUNT(*) cu dem ca DONG RONG cua LEFT JOIN -> user chua co don bao cao "1 don".
        // Phai la COUNT(ce.order_id). Co test chan.
        // Moi subquery tuong quan doc k.platform/k.user_id chu KHONG ce.* : voi user chua co don,
        // ce.* la NULL nen khong khop duoc dong nao.
        `WITH known AS (
           SELECT platform, user_id FROM commission_entries
           UNION
           SELECT 'zalo' AS platform, ku.user_id AS user_id
             FROM zalo_known_users ku
             JOIN zalo_groups g ON g.group_id = ku.group_id AND g.notify_enabled = 1
         )
         SELECT k.platform AS platform, k.user_id AS user_id, up.display_name AS display_name,
            up.avatar_url AS avatar_url,
            COALESCE(SUM(CASE WHEN ce.status = 'confirmed' AND ce.withdrawal_id IS NULL
              AND (ce.available_from IS NULL OR ce.available_from <= ?) THEN ce.user_share_amount ELSE 0 END), 0) AS available,
            COALESCE(SUM(CASE WHEN ce.status = 'confirmed' AND ce.withdrawal_id IS NULL
              AND ce.available_from IS NOT NULL AND ce.available_from > ? THEN ce.user_share_amount ELSE 0 END), 0) AS held,
            COALESCE((SELECT SUM(pd.remaining) FROM payout_debts pd
              WHERE pd.platform = k.platform AND pd.user_id = k.user_id
                AND pd.settled_at IS NULL AND pd.written_off_at IS NULL), 0) AS debt_remaining,
            -- pending/paid = so NET (so admin THAT SU phai chuyen / da chuyen), khop /admin/withdrawals
            -- (yeu cau user 2026-10-08). KHAC getUserSummary.pendingBalance (dashboard user) la so
            -- user YEU CAU rut (W) - user chi biet con so minh bam rut, admin can so phai chuyen.
            COALESCE((SELECT SUM(wr.amount) FROM withdrawal_requests wr
              WHERE wr.platform = k.platform AND wr.user_id = k.user_id AND wr.status = 'requested'), 0) AS pending,
            COALESCE((SELECT SUM(wr.amount) FROM withdrawal_requests wr
              WHERE wr.platform = k.platform AND wr.user_id = k.user_id AND wr.status = 'paid'), 0) AS paid,
            COALESCE(SUM(CASE WHEN ce.status = 'pending' THEN ce.user_share_amount ELSE 0 END), 0) AS pending_confirmation,
            COUNT(ce.order_id) AS orders_count,
            uco.user_share_percent AS override_percent,
            uco.start_date AS override_start_date,
            uco.end_date AS override_end_date,
            uco.updated_at AS override_updated_at
         FROM known k
         LEFT JOIN commission_entries ce ON ce.platform = k.platform AND ce.user_id = k.user_id
         LEFT JOIN user_profiles up ON up.platform = k.platform AND up.user_id = k.user_id
         LEFT JOIN user_commission_overrides uco ON uco.platform = k.platform AND uco.user_id = k.user_id
         GROUP BY k.platform, k.user_id`
      )
      .all(todayVnIso(), todayVnIso()) as Array<{
      platform: Platform;
      user_id: string;
      display_name: string | null;
      avatar_url: string | null;
      available: number;
      held: number;
      debt_remaining: number;
      pending: number;
      pending_confirmation: number;
      paid: number;
      orders_count: number;
      override_percent: number | null;
      override_start_date: string | null;
      override_end_date: string | null;
      override_updated_at: string | null;
    }>;

    return rows.map((r) => ({
      platform: r.platform,
      userId: r.user_id,
      displayName: r.display_name,
      avatarUrl: r.avatar_url,
      availableBalance: r.available,
      heldBalance: r.held,
      debtRemaining: r.debt_remaining,
      pendingBalance: r.pending,
      pendingConfirmationBalance: r.pending_confirmation,
      paidTotal: r.paid,
      ordersCount: r.orders_count,
      // override_percent CO THE la 0 (chu bot giu toan bo) - phai kiem tra null, khong dung falsy.
      commissionOverride:
        r.override_percent === null || r.override_start_date === null
          ? null
          : {
              platform: r.platform,
              userId: r.user_id,
              userSharePercent: r.override_percent,
              startDate: r.override_start_date,
              endDate: r.override_end_date,
              updatedAt: r.override_updated_at ?? "",
            },
    }))
      // /admin/users mac dinh hien "kha dung giam dan". Tiebreak theo userId de thu tu on dinh giua
      // cac lan goi (nhieu user that co cung so du 0d).
      .sort(
        (a, b) => b.availableBalance - a.availableBalance || a.userId.localeCompare(b.userId)
      );
  }

  /**
   * Ghi/ghi de % hoa hong rieng cua 1 user. startDate do caller truyen (= hom nay gio VN luc admin
   * bam Luu) chu khong tu lay new Date() o day, de route va test chot duoc moc thoi gian.
   */
  setUserCommissionOverride(input: {
    platform: Platform;
    userId: string;
    userSharePercent: number;
    startDate: string;
    endDate: string | null;
  }): void {
    this.db
      .prepare(
        `INSERT INTO user_commission_overrides
          (platform, user_id, user_share_percent, start_date, end_date, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(platform, user_id) DO UPDATE SET
           user_share_percent = excluded.user_share_percent,
           start_date = excluded.start_date,
           end_date = excluded.end_date,
           updated_at = excluded.updated_at`
      )
      .run(
        input.platform,
        input.userId,
        input.userSharePercent,
        input.startDate,
        input.endDate,
        new Date().toISOString()
      );
  }

  getUserCommissionOverride(platform: Platform, userId: string): UserCommissionOverride | null {
    const row = this.db
      .prepare(`SELECT * FROM user_commission_overrides WHERE platform = ? AND user_id = ?`)
      .get(platform, userId) as
      | {
          platform: Platform;
          user_id: string;
          user_share_percent: number;
          start_date: string;
          end_date: string | null;
          updated_at: string;
        }
      | undefined;
    if (!row) return null;
    return {
      platform: row.platform,
      userId: row.user_id,
      userSharePercent: row.user_share_percent,
      startDate: row.start_date,
      endDate: row.end_date ?? null,
      updatedAt: row.updated_at,
    };
  }

  /** Tra user ve % chung. Khong loi neu user chua tung co override. */
  deleteUserCommissionOverride(platform: Platform, userId: string): void {
    this.db
      .prepare(`DELETE FROM user_commission_overrides WHERE platform = ? AND user_id = ?`)
      .run(platform, userId);
  }

  listUserCommissionOverrides(): UserCommissionOverride[] {
    const rows = this.db
      .prepare(`SELECT * FROM user_commission_overrides ORDER BY updated_at DESC`)
      .all() as Array<{
      platform: Platform;
      user_id: string;
      user_share_percent: number;
      start_date: string;
      end_date: string | null;
      updated_at: string;
    }>;
    return rows.map((r) => ({
      platform: r.platform,
      userId: r.user_id,
      userSharePercent: r.user_share_percent,
      startDate: r.start_date,
      endDate: r.end_date ?? null,
      updatedAt: r.updated_at,
    }));
  }

  /**
   * % user nhan cho 1 don DAT vao ngay `orderDateVn` ("YYYY-MM-DD" gio VN): % rieng neu con han,
   * khong thi `generalPercent` do caller truyen (= % chung hien hanh trong settings).
   * Goi tai dung thoi diem ghi nhan don - sau do ty le duoc CHOT vao entry, xem recordConversion.
   */
  resolveUserSharePercent(
    platform: Platform,
    userId: string,
    orderDateVn: string,
    generalPercent: number
  ): number {
    return resolveUserSharePercent(this.getUserCommissionOverride(platform, userId), generalPercent, orderDateVn);
  }

  /**
   * Quyet dinh ty le cua 1 don (2026-11-17) - noi DUY NHAT tren duong tien, goi tu orderIngest va
   * orderStatusApply. Don co doi tac khi user co referral VA ngay dat nam trong [registered_date, end_date].
   * stopped_at KHONG xet o day (ngung hop tac da keo end_date ve hom nay). % rieng con han THANG phan user
   * nhung doi tac VAN nhan phan cua minh (chu bot chot).
   */
  resolveOrderShares(
    platform: Platform,
    userId: string,
    orderDateVn: string,
    generalPercent: number,
    firstOrderSharePercent = 0
  ): OrderShares {
    const base = this.resolveRegularOrderShares(platform, userId, orderDateVn, generalPercent);
    // Don DAU TIEN cua user (2026-12-04, chu bot): X% thay moi thu khac, khong doi tac. CHI duong ghi don
    // MOI truyen firstOrderSharePercent (so uoc tinh trong tin nhan/FAQ/dashboard khong truyen -> khong doi).
    // So % truoc, hoi DB sau: X <= % thuong thi khoi truy van. "Chua co entry" xet MOI trang thai ke ca
    // reversed - don dau bi huy la mat luot; X <= % thuong cung mat luot vi don dau van duoc ghi.
    if (
      firstOrderSharePercent > 0 &&
      firstOrderSharePercent > base.userSharePercent &&
      !this.hasAnyCommissionEntry(platform, userId)
    ) {
      return { userSharePercent: firstOrderSharePercent, partner: null, firstOrderBonus: true };
    }
    return base;
  }

  /** User da tung co don nao chua (moi trang thai, ke ca reversed). Dung index idx_commission_entries_user. */
  hasAnyCommissionEntry(platform: Platform, userId: string): boolean {
    return (
      this.db
        .prepare(`SELECT 1 FROM commission_entries WHERE platform = ? AND user_id = ? LIMIT 1`)
        .get(platform, userId) !== undefined
    );
  }

  private resolveRegularOrderShares(
    platform: Platform,
    userId: string,
    orderDateVn: string,
    generalPercent: number
  ): OrderShares {
    const override = this.getUserCommissionOverride(platform, userId);
    const referral = this.partners.getReferral(platform, userId);
    const partner = referral ? this.partners.getPartner(referral.partnerId) : null;
    const inWindow =
      referral !== null &&
      partner !== null &&
      orderDateVn >= referral.registeredDate &&
      (partner.endDate === null || orderDateVn <= partner.endDate);
    if (!inWindow || !partner) {
      return { userSharePercent: resolveUserSharePercent(override, generalPercent, orderDateVn), partner: null };
    }
    return {
      userSharePercent: resolveUserSharePercent(override, generalPercent + partner.userBonusPercent, orderDateVn),
      partner: {
        partnerId: partner.id,
        partnerSharePercent: partner.partnerSharePercent,
        partnerBonusPercent: partner.userBonusPercent,
      },
    };
  }

  /**
   * Dong "🎁 dang duoc hoan them" tren dashboard user (2026-11-17). null khi khong co doi tac hieu luc HOM NAY,
   * hoac user dang co % rieng con han (luc do thuong khong ap dung - noi ra la sai).
   */
  getActivePartnerBonusFor(
    platform: Platform,
    userId: string,
    todayVn = todayVnIso()
  ): { code: string; bonusPercent: number; endDate: string | null } | null {
    const shares = this.resolveOrderShares(platform, userId, todayVn, 0);
    if (!shares.partner) return null;
    const override = this.getUserCommissionOverride(platform, userId);
    if (override && isOverrideActiveOn(override, todayVn)) return null;
    const partner = this.partners.getPartner(shares.partner.partnerId)!;
    return { code: partner.code, bonusPercent: partner.userBonusPercent, endDate: partner.endDate };
  }

  /**
   * Danh sach don hang cho trang admin /admin/orders, loc tuy chon.
   * Truyen paging (limit/offset) de lay 1 trang; khong truyen thi tra ve TAT CA ban ghi khop bo loc
   * (2026-09-22: bo gioi han cung 300 ban ghi cu, vi trang web gio phan trang 50 don/trang nen
   * khong con tai ca danh sach mot luc nua - xem countCommissionEntries de biet tong so trang).
   */
  listCommissionEntries(filters?: CommissionEntryFilters, paging?: { limit: number; offset: number }): CommissionEntry[] {
    const { where, params } = buildCommissionEntriesWhere(
      filters,
      this.matchProductNames("commission_entries", filters?.search)
    );
    // Tiebreak rowid DESC: created_at chi phan giai toi mili-giay nen nhieu don ghi cung luc
    // (vd 1 lan import bao cao Shopee) co thu tu KHONG on dinh neu chi sap theo created_at -
    // phan trang se bi trung/sot don giua cac trang. Giong listImportHistory().
    const sql = `SELECT * FROM commission_entries ${where} ORDER BY created_at DESC, rowid DESC${
      paging ? " LIMIT ? OFFSET ?" : ""
    }`;
    const allParams = paging ? [...params, paging.limit, paging.offset] : params;
    const rows = this.db.prepare(sql).all(...allParams);
    return rows.map(rowToCommissionEntry);
  }

  /** Tong so don khop bo loc - dung de tinh so trang cho /admin/orders. */
  countCommissionEntries(filters?: CommissionEntryFilters): number {
    const { where, params } = buildCommissionEntriesWhere(
      filters,
      this.matchProductNames("commission_entries", filters?.search)
    );
    const row = this.db.prepare(`SELECT COUNT(*) AS total FROM commission_entries ${where}`).get(...params) as {
      total: number;
    };
    return row.total;
  }

  /**
   * So lieu cho 4 the KPI dau trang /admin/orders, tinh TREN DUNG bo loc dang ap (2026-10-04).
   *
   * Dung CHUNG buildCommissionEntriesWhere() voi bang ben duoi - neu lech thi the KPI noi mot so ma
   * bang liet ke mot so khac, va admin dung trang nay de doi soat tien nen sai lech o day la nang.
   * `totalEntries` thay luon cho countCommissionEntries() o route /admin/orders: mot truy van, mot
   * bo so, khong the venh nhau.
   *
   * Tien KHONG tinh don "reversed": don da huy khong sinh dong tien nao, cong vao se bien the
   * "Khach nhan" thanh so tien khong ai duoc nhan. Mat khac van dem no trong `totalEntries` (don huy
   * la don co that trong lich su). The KPI co ghi ro dieu nay de admin khong doc nham.
   * Tinh bang SUM trong SQL chu khong keo row len JS - bang tien chi tang chu khong giam.
   */
  getOrdersFilterTotals(filters?: CommissionEntryFilters): OrdersFilterTotals {
    const { where, params } = buildCommissionEntriesWhere(
      filters,
      this.matchProductNames("commission_entries", filters?.search)
    );
    const row = this.db
      .prepare(
        `SELECT
           COUNT(*) AS total_entries,
           COALESCE(SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END), 0) AS pending_entries,
           COALESCE(SUM(CASE WHEN status != 'reversed' THEN user_share_amount ELSE 0 END), 0) AS user_share_total,
           COALESCE(SUM(CASE WHEN status != 'reversed' THEN ${GROSS_COMMISSION_SQL} - tax_amount - user_share_amount - ${LIVE_PARTNER_SHARE_SQL} ELSE 0 END), 0) AS owner_share_total,
           COALESCE(SUM(CASE WHEN status != 'reversed' THEN ${GROSS_COMMISSION_SQL} - user_share_amount - ${LIVE_PARTNER_SHARE_SQL} ELSE 0 END), 0) AS owner_share_before_tax_total
         FROM commission_entries ${where}`
      )
      .get(...params) as {
      total_entries: number;
      pending_entries: number;
      user_share_total: number;
      owner_share_total: number;
      owner_share_before_tax_total: number;
    };
    return {
      totalEntries: row.total_entries,
      pendingEntries: row.pending_entries,
      userShareTotal: row.user_share_total,
      ownerShareTotal: row.owner_share_total,
      ownerShareBeforeTaxTotal: row.owner_share_before_tax_total,
    };
  }

  /** Dung boi trang xac nhan huy don tren admin. */
  getEntryById(id: string): CommissionEntry | null {
    const row = this.db.prepare(`SELECT * FROM commission_entries WHERE id = ?`).get(id);
    return row ? rowToCommissionEntry(row) : null;
  }

  /**
   * Tra 1 entry theo (merchant, orderId) - khop dung unique index idx_commission_entries_order.
   * Dung boi shopeeReportImport.ts de tim entry can cap nhat/reverse khi bao cao Shopee doi trang
   * thai cho 1 don da tung ghi nhan truoc do (khong biet truoc id noi bo, chi co orderId).
   */
  /**
   * Ghi/cap nhat 1 don hoa hong GIAN TIEP (2026-10-14). Bao cao Shopee liet ke lai ca lich su moi lan
   * import nen day la UPSERT theo (merchant, order_id): so lieu + trang thai chay theo bao cao moi nhat
   * (tien cua chu bot, khong co gi phai chot cho user), con tax_percent + created_at giu nguyen tu lan
   * ghi dau. Thue tinh qua computeCommissionBreakdown - nguon DUY NHAT cua phep lam tron tien.
   */
  upsertIndirectCommission(input: IndirectCommissionInput): { isNew: boolean } {
    const existing = this.getIndirectCommission(input.merchant, input.orderId);
    const taxPercent = existing?.taxPercent ?? input.taxPercent;
    const { taxAmount } = computeCommissionBreakdown({
      commissionAmount: input.commissionAmount,
      taxPercent,
      platformFeePercent: 0,
      userSharePercent: 0,
    });
    const now = new Date().toISOString();
    if (existing) {
      this.db
        .prepare(
          `UPDATE indirect_commissions SET
             sub_id = ?, platform = COALESCE(?, platform), user_id = COALESCE(?, user_id),
             product_name = COALESCE(?, product_name), order_amount = ?, commission_amount = ?, tax_amount = ?,
             status = ?, order_date = COALESCE(order_date, ?), order_time = COALESCE(order_time, ?),
             completed_at = ?, updated_at = ?
           WHERE merchant = ? AND order_id = ?`
        )
        .run(
          input.subId,
          input.platform,
          input.userId,
          input.productName,
          input.orderAmount,
          input.commissionAmount,
          taxAmount,
          input.status,
          input.orderDate,
          input.orderTime,
          input.completedAt,
          now,
          input.merchant,
          input.orderId
        );
      return { isNew: false };
    }
    this.db
      .prepare(
        `INSERT INTO indirect_commissions (merchant, order_id, sub_id, platform, user_id, product_name, order_amount,
           commission_amount, tax_percent, tax_amount, status, order_date, order_time, completed_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.merchant,
        input.orderId,
        input.subId,
        input.platform,
        input.userId,
        input.productName,
        input.orderAmount,
        input.commissionAmount,
        taxPercent,
        taxAmount,
        input.status,
        input.orderDate,
        input.orderTime,
        input.completedAt,
        now,
        now
      );
    return { isNew: true };
  }

  getIndirectCommission(merchant: MerchantId, orderId: string): IndirectCommission | null {
    const row = this.db
      .prepare(`SELECT * FROM indirect_commissions WHERE merchant = ? AND order_id = ?`)
      .get(merchant, orderId) as Record<string, unknown> | undefined;
    return row ? rowToIndirectCommission(row) : null;
  }

  /** Moi nhat truoc; tiebreak rowid vi 1 lan import ghi nhieu dong trong cung mili-giay. */
  listIndirectCommissions(
    filters: IndirectCommissionFilters,
    paging?: { limit: number; offset: number }
  ): IndirectCommission[] {
    const { where, params } = buildIndirectCommissionsWhere(
      filters,
      this.matchProductNames("indirect_commissions", filters.search)
    );
    const limitClause = paging ? " LIMIT ? OFFSET ?" : "";
    const rows = this.db
      .prepare(`SELECT * FROM indirect_commissions ${where} ORDER BY created_at DESC, rowid DESC${limitClause}`)
      .all(...params, ...(paging ? [paging.limit, paging.offset] : [])) as Array<Record<string, unknown>>;
    return rows.map(rowToIndirectCommission);
  }

  /** Dung CHUNG buildIndirectCommissionsWhere() voi listIndirectCommissions - the KPI khop bang. */
  getIndirectCommissionTotals(filters: IndirectCommissionFilters): IndirectCommissionTotals {
    const { where, params } = buildIndirectCommissionsWhere(
      filters,
      this.matchProductNames("indirect_commissions", filters.search)
    );
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS total,
           COALESCE(SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END), 0) AS pending,
           COALESCE(SUM(CASE WHEN status != 'reversed' THEN commission_amount ELSE 0 END), 0) AS commission,
           COALESCE(SUM(CASE WHEN status != 'reversed' THEN commission_amount - tax_amount ELSE 0 END), 0) AS profit
         FROM indirect_commissions ${where}`
      )
      .get(...params) as Record<string, number>;
    return {
      totalEntries: row.total,
      pendingEntries: row.pending,
      commissionTotal: row.commission,
      ownerProfitTotal: row.profit,
    };
  }

  /**
   * Ghi/cap nhat 1 don VIDEO AFFILIATE (2026-11-08). Cung ngu nghia upsertIndirectCommission: UPSERT theo
   * (merchant, order_id), so lieu + trang thai chay theo bao cao moi nhat, tax_percent + created_at chot
   * tu lan ghi dau, thue tinh qua computeCommissionBreakdown.
   */
  upsertVideoCommission(input: VideoCommissionInput): { isNew: boolean } {
    const existing = this.getVideoCommission(input.merchant, input.orderId);
    const taxPercent = existing?.taxPercent ?? input.taxPercent;
    const { taxAmount } = computeCommissionBreakdown({
      commissionAmount: input.commissionAmount,
      taxPercent,
      platformFeePercent: 0,
      userSharePercent: 0,
    });
    const now = new Date().toISOString();
    if (existing) {
      this.db
        .prepare(
          `UPDATE video_commissions SET
             channel = COALESCE(?, channel), content_type = COALESCE(?, content_type),
             product_name = COALESCE(?, product_name), order_amount = ?, commission_amount = ?, tax_amount = ?,
             status = ?, order_date = COALESCE(order_date, ?), order_time = COALESCE(order_time, ?),
             completed_at = ?, updated_at = ?
           WHERE merchant = ? AND order_id = ?`
        )
        .run(
          input.channel,
          input.contentType,
          input.productName,
          input.orderAmount,
          input.commissionAmount,
          taxAmount,
          input.status,
          input.orderDate,
          input.orderTime,
          input.completedAt,
          now,
          input.merchant,
          input.orderId
        );
      return { isNew: false };
    }
    this.db
      .prepare(
        `INSERT INTO video_commissions (merchant, order_id, channel, content_type, product_name, order_amount,
           commission_amount, tax_percent, tax_amount, status, order_date, order_time, completed_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.merchant,
        input.orderId,
        input.channel,
        input.contentType,
        input.productName,
        input.orderAmount,
        input.commissionAmount,
        taxPercent,
        taxAmount,
        input.status,
        input.orderDate,
        input.orderTime,
        input.completedAt,
        now,
        now
      );
    return { isNew: true };
  }

  getVideoCommission(merchant: MerchantId, orderId: string): VideoCommission | null {
    const row = this.db
      .prepare(`SELECT * FROM video_commissions WHERE merchant = ? AND order_id = ?`)
      .get(merchant, orderId) as Record<string, unknown> | undefined;
    return row ? rowToVideoCommission(row) : null;
  }

  /** Moi nhat truoc; tiebreak rowid vi 1 lan import ghi nhieu dong trong cung mili-giay. */
  listVideoCommissions(filters: VideoCommissionFilters, paging?: { limit: number; offset: number }): VideoCommission[] {
    const { where, params } = buildVideoCommissionsWhere(filters, this.matchProductNames("video_commissions", filters.search));
    const limitClause = paging ? " LIMIT ? OFFSET ?" : "";
    const rows = this.db
      .prepare(`SELECT * FROM video_commissions ${where} ORDER BY created_at DESC, rowid DESC${limitClause}`)
      .all(...params, ...(paging ? [paging.limit, paging.offset] : [])) as Array<Record<string, unknown>>;
    return rows.map(rowToVideoCommission);
  }

  /** Dung CHUNG buildVideoCommissionsWhere() voi listVideoCommissions - the KPI khop bang. */
  getVideoCommissionTotals(filters: VideoCommissionFilters): IndirectCommissionTotals {
    const { where, params } = buildVideoCommissionsWhere(filters, this.matchProductNames("video_commissions", filters.search));
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS total,
           COALESCE(SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END), 0) AS pending,
           COALESCE(SUM(CASE WHEN status != 'reversed' THEN commission_amount ELSE 0 END), 0) AS commission,
           COALESCE(SUM(CASE WHEN status != 'reversed' THEN commission_amount - tax_amount ELSE 0 END), 0) AS profit
         FROM video_commissions ${where}`
      )
      .get(...params) as Record<string, number>;
    return {
      totalEntries: row.total,
      pendingEntries: row.pending,
      commissionTotal: row.commission,
      ownerProfitTotal: row.profit,
    };
  }

  /** Danh sach gia tri cot "Kênh" da co - nguon cua o loc Kenh (khong doan truoc Shopee ghi nhung kenh nao). */
  listVideoChannels(): string[] {
    const rows = this.db
      .prepare(`SELECT DISTINCT channel FROM video_commissions WHERE channel IS NOT NULL ORDER BY channel`)
      .all() as Array<{ channel: string }>;
    return rows.map((r) => r.channel);
  }

  /**
   * Thay TOAN BO chi tiet san pham cua 1 don (2026-10-11): XOA roi chen lai trong 1 transaction.
   * Khong dung upsert thuan vi bao cao Shopee liet ke lai ca lich su moi lan import: upsert chong duoc
   * nhan doi nhung KHONG don duoc dong Shopee da bo khoi bao cao -> de lai "mon ma" trong don.
   *
   * 2 dong cung (item_id, model_id) trong 1 don (khac promotion, vd mua le + mua trong combo) duoc
   * CONG DON thanh 1 mon: tong tien giu nguyen va khong vi pham khoa chinh. Trang thai KHONG huy
   * thang trang thai huy, de mon con tien that khong bi gach ngang.
   */
  replaceEntryItems(merchant: MerchantId, orderId: string, items: readonly EntryItemInput[]): void {
    this.db.exec("BEGIN");
    try {
      this.db
        .prepare(`DELETE FROM commission_entry_items WHERE merchant = ? AND order_id = ?`)
        .run(merchant, orderId);
      const insert = this.db.prepare(
        `INSERT INTO commission_entry_items
           (merchant, order_id, item_id, model_id, product_name, quantity, order_amount, commission_amount, row_status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(merchant, order_id, item_id, model_id) DO UPDATE SET
           quantity = quantity + excluded.quantity,
           order_amount = order_amount + excluded.order_amount,
           commission_amount = commission_amount + excluded.commission_amount,
           row_status = CASE WHEN row_status = 'reversed' THEN excluded.row_status ELSE row_status END`
      );
      for (const it of items) {
        insert.run(
          merchant,
          orderId,
          it.itemId,
          it.modelId,
          it.productName,
          it.quantity,
          it.orderAmount,
          it.commissionAmount,
          it.rowStatus
        );
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  /**
   * Chi tiet mon cua NHIEU don trong MOT query (khong N+1) - khoa Map la entryItemsKey(merchant,
   * orderId). Don khong co chi tiet thi vang mat khoi Map. Thu tu mon = thu tu dong trong bao cao.
   * Dung json_each (1 tham so) thay vi IN (?,?,...) de khong cham tran so tham so khi user co nhieu don.
   */
  listEntryItemsFor(
    keys: ReadonlyArray<{ merchant: MerchantId; orderId: string }>
  ): Map<string, CommissionEntryItem[]> {
    const result = new Map<string, CommissionEntryItem[]>();
    if (keys.length === 0) return result;
    const rows = this.db
      .prepare(
        // pre_deduct_percent cua don: hoa hong tung mon la so SAN BAO, phai tru cung % voi don (xem
        // applyPreDeduct) - khong thi cong cac mon ra so truoc khi tru, lo so goc cho user va lech
        // voi o "Hoa hong" (entryItemsReconcile se an ca danh sach).
        `SELECT i.merchant, i.order_id, i.item_id, i.model_id, i.product_name, i.quantity, i.order_amount,
                i.commission_amount, i.row_status, ce.pre_deduct_percent
         FROM commission_entry_items i
         LEFT JOIN commission_entries ce ON ce.merchant = i.merchant AND ce.order_id = i.order_id
         WHERE (i.merchant, i.order_id) IN (
           SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?)
         )
         ORDER BY i.rowid`
      )
      .all(JSON.stringify(keys.map((k) => [k.merchant, k.orderId]))) as unknown as Array<{
      merchant: MerchantId;
      order_id: string;
      item_id: string;
      model_id: string;
      product_name: string;
      quantity: number;
      order_amount: number;
      commission_amount: number;
      row_status: EntryItemStatus;
      pre_deduct_percent: number | null;
    }>;
    for (const r of rows) {
      const key = entryItemsKey(r.merchant, r.order_id);
      const list = result.get(key) ?? [];
      list.push({
        merchant: r.merchant,
        orderId: r.order_id,
        itemId: r.item_id,
        modelId: r.model_id,
        productName: r.product_name,
        quantity: r.quantity,
        orderAmount: r.order_amount,
        commissionAmount: applyPreDeduct(r.commission_amount, r.pre_deduct_percent ?? 0),
        rowStatus: r.row_status,
      });
      result.set(key, list);
    }
    return result;
  }

  getEntryByOrderId(merchant: MerchantId, orderId: string): CommissionEntry | null {
    const row = this.db
      .prepare(`SELECT * FROM commission_entries WHERE merchant = ? AND order_id = ?`)
      .get(merchant, orderId);
    return row ? rowToCommissionEntry(row) : null;
  }

  /**
   * Tim don theo ma don KHONG can biet san (khac getEntryByOrderId): unique la (merchant, order_id)
   * nen ve ly thuyet 2 san co the trung ma. Caller phai tu xu ly truong hop tra ve > 1 dong.
   */
  findEntriesByOrderId(orderId: string): CommissionEntry[] {
    const rows = this.db.prepare(`SELECT * FROM commission_entries WHERE order_id = ?`).all(orderId);
    return rows.map(rowToCommissionEntry);
  }

  /** Tra ve token da co neu da tung tao, hoac tao moi neu day la lan dau (idempotent theo platform+userId). */
  findOrCreateDashboardToken(platform: Platform, userId: string): DashboardToken {
    const existing = this.db
      .prepare(`SELECT * FROM dashboard_tokens WHERE platform = ? AND user_id = ?`)
      .get(platform, userId);
    if (existing) {
      return rowToDashboardToken(existing);
    }

    const token = randomBytes(24).toString("hex");
    const createdAt = new Date().toISOString();
    this.db
      .prepare(`INSERT INTO dashboard_tokens (token, platform, user_id, created_at) VALUES (?, ?, ?, ?)`)
      .run(token, platform, userId, createdAt);

    return { token, platform, userId, createdAt };
  }

  getUserByToken(token: string): { platform: Platform; userId: string } | null {
    const row = this.db.prepare(`SELECT * FROM dashboard_tokens WHERE token = ?`).get(token);
    if (!row) return null;
    const t = rowToDashboardToken(row);
    return { platform: t.platform, userId: t.userId };
  }

  /**
   * Kiem tra so du + tao yeu cau + "khoa" cac entry lien quan trong CUNG 1 lan goi dong bo (khong co
   * await xen giua) - DatabaseSync dong bo + Node don luong nen khong co race condition o tang JS.
   * BEGIN/COMMIT o day la de an toan khi crash giua chung, khong phai de chong concurrency.
   */
  /**
   * Ghi 1 khoan no do khach tra hang SAU KHI tien da ra khoi tay. Tra null khi don nay DA co no.
   *
   * ON CONFLICT DO NOTHING la chot song con, khong phai toi uu: bao cao Shopee liet ke LAI ca lich su
   * o moi lan import, nen don huy hom qua se lai hien "Da huy" hom nay - khong co no thi no nhan doi
   * moi ngay. Day dung cai bay ma order_status_events da phai dung INSERT OR IGNORE de tranh.
   */
  recordPayoutDebt(input: {
    platform: Platform;
    userId: string;
    merchant: MerchantId;
    orderId: string;
    amount: number;
    note?: string;
  }): PayoutDebt | null {
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    const result = this.db
      .prepare(
        `INSERT INTO payout_debts
          (id, created_at, platform, user_id, merchant, order_id, amount, remaining, note, settled_at, written_off_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)
         ON CONFLICT(merchant, order_id) DO NOTHING`
      )
      .run(
        id,
        createdAt,
        input.platform,
        input.userId,
        input.merchant,
        input.orderId,
        input.amount,
        input.amount,
        input.note ?? null
      );
    if (result.changes === 0) return null;
    return this.getDebtByOrder(input.merchant, input.orderId);
  }

  getDebtByOrder(merchant: MerchantId, orderId: string): PayoutDebt | null {
    const row = this.db
      .prepare(`SELECT * FROM payout_debts WHERE merchant = ? AND order_id = ?`)
      .get(merchant, orderId);
    return row ? rowToPayoutDebt(row) : null;
  }

  /**
   * No con phai tru: chua settled VA chua bi admin xoa. Sap theo no CU truoc - do cung la thu tu tru
   * no o markWithdrawalPaid().
   */
  listOutstandingDebts(platform: Platform, userId: string): PayoutDebt[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM payout_debts
         WHERE platform = ? AND user_id = ? AND settled_at IS NULL AND written_off_at IS NULL
         ORDER BY created_at ASC, rowid ASC`
      )
      .all(platform, userId);
    return rows.map(rowToPayoutDebt);
  }

  getOutstandingDebtTotal(platform: Platform, userId: string): number {
    const row = this.db
      .prepare(
        `SELECT COALESCE(SUM(remaining), 0) AS total FROM payout_debts
         WHERE platform = ? AND user_id = ? AND settled_at IS NULL AND written_off_at IS NULL`
      )
      .get(platform, userId) as { total: number };
    return row.total;
  }

  /**
   * Admin xoa no. GIU dong lai (chi dien written_off_at) de con doi soat duoc.
   *
   * Neu user dang co 1 yeu cau rut CHO DUYET da tinh san khoan no nay (debt_applied), phai tinh lai
   * yeu cau do trong CUNG transaction: debt_applied chot luc user gui, ma settleWithdrawal() chi tru
   * vao no CON HIEU LUC - khong sua thi no da xoa khong bi tru nua NHUNG user van nhan thieu dung so
   * do (bug that tim ra khi tu review 2026-10-08: no 40k, rut 100k, admin xoa no -> van chi chuyen
   * 60k). debt_applied moi = min(cu, tong no con lai) nen so phai chuyen CHI tang, khong bao gio giam.
   */
  writeOffDebt(id: string): void {
    const row = this.db.prepare(`SELECT platform, user_id FROM payout_debts WHERE id = ?`).get(id) as
      | { platform: Platform; user_id: string }
      | undefined;
    this.db.exec("BEGIN");
    try {
      this.db
        .prepare(`UPDATE payout_debts SET written_off_at = ? WHERE id = ? AND written_off_at IS NULL`)
        .run(new Date().toISOString(), id);
      if (row) {
        const pending = this.getPendingWithdrawal(row.platform, row.user_id);
        if (pending && pending.debtApplied > 0) {
          const newApplied = Math.min(pending.debtApplied, this.getOutstandingDebtTotal(row.platform, row.user_id));
          const delta = pending.debtApplied - newApplied;
          if (delta > 0) {
            this.db
              .prepare(`UPDATE withdrawal_requests SET amount = amount + ?, debt_applied = ? WHERE id = ?`)
              .run(delta, newApplied, pending.id);
          }
        }
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  requestWithdrawal(
    platform: Platform,
    userId: string,
    thresholdVnd: number,
    bankInfo: { bankName: string; bankAccountNumber: string; bankAccountHolder: string }
  ): WithdrawalRequest {
    const bankName = bankInfo.bankName.trim();
    const bankAccountNumber = bankInfo.bankAccountNumber.trim();
    const bankAccountHolder = bankInfo.bankAccountHolder.trim();
    if (bankName === "" || bankAccountNumber === "" || bankAccountHolder === "") {
      throw new MissingBankInfoError();
    }

    const pending = this.getPendingWithdrawal(platform, userId);
    if (pending) {
      throw new WithdrawalAlreadyPendingError();
    }

    // Mo hinh no 2026-10-08 (yeu cau truc tiep cua user): Kha dung KHONG tru no, no dung rieng va
    // chi bi tru o day. Dieu kien rut = Kha dung >= nguong VA Kha dung >= no (Kha dung < no thi CHUA
    // cho rut - quy tac don gian user chon thay cho nhanh "tu dong tru mot phan no" truoc do). Sau do:
    //   - W > no: amount = W - no (so admin phai chuyen), CHO admin duyet. No van con nguyen cho toi
    //     luc admin bam "da tra" (xem settleWithdrawal) - nho vay huy yeu cau chi viec tha entry ra,
    //     khong phai hoan no lai dung tung dong.
    //   - W == no: khong co dong nao phai chuyen nen TU DONG xac nhan ngay trong transaction nay
    //     (bat admin duyet mot lenh chuyen 0d va sinh QR 0d la vo nghia).
    // Chan o DAY chu khong chi an nut tren dashboard: POST /d/:token/withdraw ai cung goi tay duoc.
    // debt_applied luu lai so no se tru, vi den luc duyet no co the da doi (no moi phat sinh trong
    // luc cho duyet thuoc ve lan rut SAU, khong duoc tru lan nay - admin da thay con so tren man hinh).
    const requested = this.getAvailableBalance(platform, userId);
    const debt = this.getOutstandingDebtTotal(platform, userId);
    // Moc that su dang chan la so LON hon trong 2 so: no >= nguong thi bao theo no (khong kem
    // "toi thieu ..."), nguoc lai bao theo nguong nhu cu.
    if (requested < Math.max(thresholdVnd, debt)) {
      throw debt >= thresholdVnd
        ? new DebtNotCoveredError(requested, debt)
        : new InsufficientBalanceError(requested, thresholdVnd);
    }
    const debtApplied = debt;
    const amount = requested - debtApplied;
    const autoSettle = amount === 0;

    const id = randomUUID();
    const createdAt = new Date().toISOString();
    const paidAt = autoSettle ? createdAt : null;

    this.db.exec("BEGIN");
    try {
      this.db
        .prepare(
          `INSERT INTO withdrawal_requests
            (id, created_at, paid_at, platform, user_id, amount, status, proof_image_path, bank_name, bank_account_number, bank_account_holder, debt_applied, cancelled_at, cancel_reason)
           VALUES (?, ?, NULL, ?, ?, ?, 'requested', NULL, ?, ?, ?, ?, NULL, NULL)`
        )
        .run(id, createdAt, platform, userId, amount, bankName, bankAccountNumber, bankAccountHolder, debtApplied);

      // Phai lap LAI dieu kien available_from giong getAvailableBalance(): thieu no thi don dang bi
      // giam van bi gan withdrawal_id (tuc bi khoa vao mot yeu cau rut khong he tinh tien cua no),
      // user mat quyen rut so tien do cho den khi admin tra xong yeu cau kia.
      this.db
        .prepare(
          `UPDATE commission_entries SET withdrawal_id = ?
           WHERE platform = ? AND user_id = ? AND status = 'confirmed' AND withdrawal_id IS NULL
             AND (available_from IS NULL OR available_from <= ?)`
        )
        .run(id, platform, userId, todayVnIso());

      if (autoSettle) {
        this.settleWithdrawal(id, platform, userId, debtApplied, createdAt, null);
      }

      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }

    return {
      id,
      createdAt,
      paidAt,
      platform,
      userId,
      amount,
      status: autoSettle ? "paid" : "requested",
      proofImagePath: null,
      bankName,
      bankAccountNumber,
      bankAccountHolder,
      debtApplied,
      cancelledAt: null,
      cancelReason: null,
    };
  }

  /**
   * Chot 1 yeu cau rut: yeu cau + entry cua no thanh 'paid', tru debtApplied vao no CU nhat truoc.
   * KHONG tu mo transaction - caller (markWithdrawalPaid / nhanh tu dong xac nhan cua
   * requestWithdrawal) da mo san, de 2 duong chot dung CHUNG 1 cach tru no.
   *
   * No da bi admin xoa giua luc cho duyet thi vong lap dung som (khong tru vao dau ca) - phan
   * debtApplied du ra khong duoc "tra lai" cho user vi so tien chuyen da chot tren man hinh admin.
   */
  private settleWithdrawal(
    withdrawalId: string,
    platform: Platform,
    userId: string,
    debtApplied: number,
    paidAt: string,
    proofImagePath: string | null
  ): void {
    this.db
      .prepare(`UPDATE withdrawal_requests SET status = 'paid', paid_at = ?, proof_image_path = ? WHERE id = ?`)
      .run(paidAt, proofImagePath, withdrawalId);
    this.db
      .prepare(`UPDATE commission_entries SET status = 'paid' WHERE withdrawal_id = ?`)
      .run(withdrawalId);

    let left = debtApplied;
    if (left <= 0) return;
    const debts = this.db
      .prepare(
        `SELECT id, remaining FROM payout_debts
         WHERE platform = ? AND user_id = ? AND settled_at IS NULL AND written_off_at IS NULL
         ORDER BY created_at ASC, rowid ASC`
      )
      .all(platform, userId) as Array<{ id: string; remaining: number }>;
    const updateDebt = this.db.prepare(`UPDATE payout_debts SET remaining = ?, settled_at = ? WHERE id = ?`);
    for (const debt of debts) {
      if (left <= 0) break;
      const take = Math.min(left, debt.remaining);
      const remaining = debt.remaining - take;
      updateDebt.run(remaining, remaining === 0 ? paidAt : null, debt.id);
      left -= take;
    }
  }

  getWithdrawalById(id: string): WithdrawalRequest | null {
    const row = this.db.prepare(`SELECT * FROM withdrawal_requests WHERE id = ?`).get(id);
    return row ? rowToWithdrawalRequest(row) : null;
  }

  /**
   * Moi yeu cau rut cua 1 user (moi trang thai), moi nhat truoc - tab "Lich su Rut" cua dashboard. Kem cac don
   * trong tung yeu cau (2026-11-24): moi entry con mang withdrawal_id, KE CA don da tra roi bi huy (entry giu
   * 'paid' + ghi no, tien van da ra khoi tay trong lan rut do). 2 query cho ca user, gom o JS (khong N+1).
   */
  listUserWithdrawals(platform: Platform, userId: string): UserWithdrawal[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM withdrawal_requests WHERE platform = ? AND user_id = ?
         ORDER BY created_at DESC, rowid DESC`
      )
      .all(platform, userId);
    const lines = this.db
      .prepare(
        `SELECT ce.withdrawal_id, ce.order_id, ce.product_name, ce.user_share_amount,
                EXISTS (SELECT 1 FROM payout_debts d WHERE d.merchant = ce.merchant AND d.order_id = ce.order_id) AS returned
         FROM commission_entries ce
         WHERE ce.platform = ? AND ce.user_id = ? AND ce.withdrawal_id IS NOT NULL
         ORDER BY ce.created_at ASC, ce.rowid ASC`
      )
      .all(platform, userId) as Array<Record<string, unknown>>;
    const byWithdrawal = new Map<string, WithdrawalOrderLine[]>();
    for (const line of lines) {
      const key = line.withdrawal_id as string;
      const list = byWithdrawal.get(key) ?? [];
      list.push({
        orderId: line.order_id as string,
        productName: (line.product_name as string | null) ?? null,
        userShareAmount: line.user_share_amount as number,
        // Khong loc written_off_at: admin xoa no thi don VAN la don da bi tra hang.
        returned: Number(line.returned) === 1,
      });
      byWithdrawal.set(key, list);
    }
    return rows.map((row) => {
      const w = rowToWithdrawalRequest(row);
      return { ...w, orders: byWithdrawal.get(w.id) ?? [] };
    });
  }

  /** Tai khoan nhan tien da luu (2026-11-15), null khi user chua tung tick "Luu cho lan sau". */
  getSavedBankAccount(platform: Platform, userId: string): SavedBankAccount | null {
    const row = this.db
      .prepare(`SELECT * FROM saved_bank_accounts WHERE platform = ? AND user_id = ?`)
      .get(platform, userId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      bankName: row.bank_name as string,
      bankAccountNumber: row.bank_account_number as string,
      bankAccountHolder: row.bank_account_holder as string,
      updatedAt: row.updated_at as string,
    };
  }

  /** Ghi de tai khoan da luu (toi da 1/user). Thieu truong nao thi bo qua - khong luu mot tai khoan dung do. */
  saveBankAccount(
    platform: Platform,
    userId: string,
    account: { bankName: string; bankAccountNumber: string; bankAccountHolder: string }
  ): void {
    const bankName = account.bankName.trim();
    const bankAccountNumber = account.bankAccountNumber.trim();
    const bankAccountHolder = account.bankAccountHolder.trim();
    if (bankName === "" || bankAccountNumber === "" || bankAccountHolder === "") return;
    this.db
      .prepare(
        `INSERT INTO saved_bank_accounts (platform, user_id, bank_name, bank_account_number, bank_account_holder, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(platform, user_id) DO UPDATE SET
           bank_name = excluded.bank_name,
           bank_account_number = excluded.bank_account_number,
           bank_account_holder = excluded.bank_account_holder,
           updated_at = excluded.updated_at`
      )
      .run(platform, userId, bankName, bankAccountNumber, bankAccountHolder, new Date().toISOString());
  }

  /** Xoa tai khoan da luu (2026-11-28) - admin tu choi yeu cau rut vi user nhap sai STK, de lan sau user phai nhap lai. */
  deleteSavedBankAccount(platform: Platform, userId: string): void {
    this.db.prepare(`DELETE FROM saved_bank_accounts WHERE platform = ? AND user_id = ?`).run(platform, userId);
  }

  getPendingWithdrawal(platform: Platform, userId: string): WithdrawalRequest | null {
    const row = this.db
      .prepare(
        `SELECT * FROM withdrawal_requests WHERE platform = ? AND user_id = ? AND status = 'requested' LIMIT 1`
      )
      .get(platform, userId);
    return row ? rowToWithdrawalRequest(row) : null;
  }

  listPendingWithdrawals(): WithdrawalRequest[] {
    const rows = this.db
      .prepare(`SELECT * FROM withdrawal_requests WHERE status = 'requested' ORDER BY created_at ASC`)
      .all();
    return rows.map(rowToWithdrawalRequest);
  }

  /**
   * Dung boi route admin/script sau khi da chuyen khoan tay xong. proofImagePath la ten file anh
   * chup man hinh chuyen khoan thanh cong (da luu san trong WITHDRAWAL_PROOF_DIR boi noi goi).
   *
   * TUY CHON tu 2026-10-01 (yeu cau cua user) - truoc do BAT BUOC de co bang chung doi chieu neu
   * tranh chap (rui ro so 7 trong rui-ro-can-giai-quyet.md); danh doi nay da duoc chap nhan de admin
   * khong bi chan giua luc dang tra tien. Chuoi rong/toan khoang trang duoc chuan hoa ve null chu
   * KHONG luu nguyen: moi noi hien thi deu kiem tra `proofImagePath ? ...` nen "" se bi hieu la CO
   * anh roi render link "Xem ảnh" tro vao file khong ton tai.
   */
  markWithdrawalPaid(withdrawalId: string, proofImagePath: string | null): WithdrawalRequest {
    const storedProof = proofImagePath?.trim() ? proofImagePath.trim() : null;

    const row = this.db.prepare(`SELECT * FROM withdrawal_requests WHERE id = ?`).get(withdrawalId);
    if (!row) {
      throw new Error(`Khong tim thay yeu cau rut tien voi id "${withdrawalId}"`);
    }

    const existing = rowToWithdrawalRequest(row);
    // CHI yeu cau dang cho (2026-12-09, ra soat bao mat): yeu cau da huy thi entry da ve Kha dung (duyet tiep = tra 2
    // lan); yeu cau da tra thi settleWithdrawal chay lai se TRU NO them lan nua. Cung chot voi cancelWithdrawal.
    if (existing.status !== "requested") {
      throw new WithdrawalNotPayableError();
    }
    const paidAt = new Date().toISOString();
    this.db.exec("BEGIN");
    try {
      this.settleWithdrawal(withdrawalId, existing.platform, existing.userId, existing.debtApplied, paidAt, storedProof);
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }

    return { ...existing, status: "paid", paidAt, proofImagePath: storedProof };
  }

  /**
   * Danh sach entry dang nam trong 1 yeu cau rut. Route huy yeu cau PHAI goi ham nay TRUOC khi goi
   * cancelWithdrawal() - ham do xoa withdrawal_id nen sau do khong con cach nao biet entry nao thuoc
   * yeu cau vua huy.
   */
  listEntriesByWithdrawal(withdrawalId: string): CommissionEntry[] {
    const rows = this.db
      .prepare(`SELECT * FROM commission_entries WHERE withdrawal_id = ? ORDER BY created_at ASC, rowid ASC`)
      .all(withdrawalId);
    return rows.map(rowToCommissionEntry);
  }

  /**
   * Admin huy 1 yeu cau rut dang cho (2026-10-08) - dung khi bao cao Shopee ghi don trong yeu cau nay
   * da bi tra hang va admin CHUA chuyen khoan.
   *
   * KHONG hoan payout_debts: no chi bi tru o markWithdrawalPaid nen chua tung bi tru o day.
   *
   * Entry duoc tha ra bang cach bo withdrawal_id - status van la 'confirmed' (chua bao gio doi thanh
   * 'paid' vi yeu cau chua duoc tra), nen tien tu dong ve lai Kha dung.
   */
  cancelWithdrawal(id: string, reason: string): WithdrawalRequest {
    const row = this.db.prepare(`SELECT * FROM withdrawal_requests WHERE id = ?`).get(id);
    if (!row) {
      throw new Error(`Khong tim thay yeu cau rut tien voi id "${id}"`);
    }
    const existing = rowToWithdrawalRequest(row);
    if (existing.status !== "requested") {
      throw new WithdrawalNotCancellableError();
    }

    const cancelledAt = new Date().toISOString();
    this.db.exec("BEGIN");
    try {
      this.db
        .prepare(
          `UPDATE withdrawal_requests SET status = 'cancelled', cancelled_at = ?, cancel_reason = ? WHERE id = ?`
        )
        .run(cancelledAt, reason, id);
      this.db.prepare(`UPDATE commission_entries SET withdrawal_id = NULL WHERE withdrawal_id = ?`).run(id);
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }

    return { ...existing, status: "cancelled", cancelledAt, cancelReason: reason };
  }

  /**
   * Chup moi don DANG nam trong yeu cau rut 'requested' (2026-12-16). Lan import/dong bo goi 1 lan
   * TRUOC vong ghi de phan loai "Dang cho rut -> huy": cancelWithdrawal cua don thu nhat xoa
   * withdrawal_id cua MOI don trong yeu cau, nen doc sau thi don thu hai cua cung yeu cau trong nhu don
   * Kha dung binh thuong. Xem importCancellations.ts.
   */
  listEntriesInRequestedWithdrawals(): Array<{
    merchant: MerchantId;
    orderId: string;
    platform: Platform;
    userId: string;
    userShareAmount: number;
    withdrawalId: string;
  }> {
    const rows = this.db
      .prepare(
        `SELECT ce.merchant, ce.order_id, ce.platform, ce.user_id, ce.user_share_amount, ce.withdrawal_id
         FROM commission_entries ce
         JOIN withdrawal_requests w ON w.id = ce.withdrawal_id
         WHERE w.status = 'requested' AND ce.order_id IS NOT NULL`
      )
      .all() as Array<{
      merchant: MerchantId;
      order_id: string;
      platform: Platform;
      user_id: string;
      user_share_amount: number;
      withdrawal_id: string;
    }>;
    return rows.map((r) => ({
      merchant: r.merchant,
      orderId: r.order_id,
      platform: r.platform,
      userId: r.user_id,
      userShareAmount: r.user_share_amount,
      withdrawalId: r.withdrawal_id,
    }));
  }

  /**
   * `limit` bo trong = TAT CA (2026-11-30): /admin/withdrawals truoc day chi lay 50 dong moi nhat nen tab
   * lich su bi cut va the KPI "Da chi tra thanh cong" chi cong 50 dong do. Trang gio phan trang phia trinh
   * duyet (20 dong/trang) tren danh sach day du.
   */
  listCancelledWithdrawals(limit?: number): WithdrawalRequest[] {
    const sql = `SELECT * FROM withdrawal_requests WHERE status = 'cancelled'
         ORDER BY cancelled_at DESC, rowid DESC`;
    const rows = limit === undefined ? this.db.prepare(sql).all() : this.db.prepare(`${sql} LIMIT ?`).all(limit);
    return rows.map(rowToWithdrawalRequest);
  }

  /**
   * Lich su cac yeu cau rut tien da tra, moi nhat truoc - dung cho trang admin xem lai bang chung.
   * Sap xep them theo rowid DESC vi 2 lan markWithdrawalPaid() lien tiep co the ra cung paid_at
   * (ISO string chi chinh xac toi mili giay) - tranh thu tu khong on dinh khi bi tie.
   */
  listPaidWithdrawals(limit?: number): WithdrawalRequest[] {
    // `limit` bo trong = TAT CA, xem listCancelledWithdrawals.
    const sql = `SELECT * FROM withdrawal_requests WHERE status = 'paid' ORDER BY paid_at DESC, rowid DESC`;
    const rows = limit === undefined ? this.db.prepare(sql).all() : this.db.prepare(`${sql} LIMIT ?`).all(limit);
    return rows.map(rowToWithdrawalRequest);
  }

  /**
   * Dung boi admin trang/shopeeReportImport.ts khi 1 don "pending" (con cho xu ly) bi huy that su
   * ("Da huy"/"Khong hop le" trong bao cao Shopee). Mac dinh CHI huy duoc entry dang "pending"
   * (2026-08-20, quyet dinh chot lai voi user: don con cho xu ly co the bi huy neu doi soat khong
   * dat, nhung don da "Hoan thanh" la so lieu CUOI CUNG dung de thanh toan, khong doi nua) - goi khong co
   * options se tu choi voi EntryNotPendingError cho moi trang thai khac "pending".
   *
   * `options.allowNonPending`: LOI THOAT rieng CHI cho `ledgerAdmin.ts reverse-entry` (CLI) dung -
   * Shopee ghi tay qua record-conversion/admin web KHONG co giai doan "pending" (di thang len
   * "confirmed" ngay), nen day la cach DUY NHAT de sua loi nhap sai
   * hoac xu ly don Shopee bi tra hang phat hien SAU KHI da ghi nhan. Ngay ca khi bat co nay, van
   * CHAN neu entry da gan vao 1 yeu cau rut tien (EntryAlreadyWithdrawnError) - tien co the da chuyen
   * that, khong the huy 1 chieu qua day duoc nua.
   */
  reverseCommissionEntry(
    entryId: string,
    reason: string,
    options?: { allowNonPending?: boolean }
  ): CommissionEntry {
    const row = this.db.prepare(`SELECT * FROM commission_entries WHERE id = ?`).get(entryId);
    if (!row) {
      throw new Error(`Khong tim thay commission entry voi id "${entryId}"`);
    }

    const existing = rowToCommissionEntry(row);
    if (existing.status !== "pending") {
      if (!options?.allowNonPending) {
        throw new EntryNotPendingError();
      }
      if (existing.withdrawalId !== null) {
        throw new EntryAlreadyWithdrawnError();
      }
    }
    const newNote = existing.note ? `${existing.note} | reversed: ${reason}` : `reversed: ${reason}`;

    // Phan doi tac huy cung don (2026-11-17) - moi duong huy entry deu di qua day.
    const cancelledAt = existing.partnerId ? (existing.partnerCancelledAt ?? new Date().toISOString()) : null;
    this.db
      .prepare(`UPDATE commission_entries SET status = 'reversed', note = ?, partner_cancelled_at = ? WHERE id = ?`)
      .run(newNote, cancelledAt, entryId);

    return { ...existing, status: "reversed", note: newNote, partnerCancelledAt: cancelledAt };
  }

  /**
   * Huy RIENG phan doi tac (2026-11-17) - cho don `paid` bi tra hang: don giu status `paid` + ghi no user (xem
   * orderStatusApply), khong co cot nay thi phan doi tac van hien nhu Kha dung. Chi dat 1 lan (import lap lai).
   */
  cancelPartnerShare(entryId: string): void {
    this.db
      .prepare(
        `UPDATE commission_entries SET partner_cancelled_at = ?
         WHERE id = ? AND partner_id IS NOT NULL AND partner_cancelled_at IS NULL`
      )
      .run(new Date().toISOString(), entryId);
  }


  /**
   * Doc 1 setting tu bang `settings` - tra defaultValue neu chua tung duoc admin luu qua
   * /admin/settings (xem SETTINGS_KEYS + src/config/settingsRegistry.ts). Khong cache - moi lan
   * goi query lai SQLite truc tiep (chi phi khong dang ke, nhat quan voi cac method khac).
   */
  // normalizeNewlines o day (READ path, khong chi o route POST /admin/settings) la co chu dich:
  // cac template da luu bang CRLF truoc ban va nay van con nguyen trong DB that, normalize luc doc
  // giup chung tu khoi ma admin khong phai vao sua/luu lai - xem textNormalize.ts.
  getSetting(key: string, defaultValue: string): string {
    const row = this.db.prepare(`SELECT value FROM settings WHERE key = ?`).get(key) as
      | { value: string }
      | undefined;
    return normalizeNewlines(row ? row.value : defaultValue);
  }

  getSettingInt(key: string, defaultValue: number): number {
    const raw = this.getSetting(key, String(defaultValue));
    const parsed = Number.parseInt(raw, 10);
    return Number.isNaN(parsed) ? defaultValue : parsed;
  }

  /** Upsert - ghi de neu key da ton tai, khong throw neu chua co (khac cac insert khac trong file nay). */
  setSetting(key: string, value: string): void {
    const updatedAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO settings (key, value, updatedAt) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt`
      )
      .run(key, value, updatedAt);
  }

  /**
   * Noi luu phien dang nhap admin (2026-11-16, xem core/adminAuth.ts): bang admin_sessions MOI (khong can migration),
   * chi luu ban bam sha256 cua token + han ADMIN_SESSION_TTL_MS (7 ngay). Tao bang luc goi lan dau de khong phinh constructor.
   */
  adminSessionPersistence(): AdminSessionPersistence {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS admin_sessions (
        token_hash TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
      );
    `);
    const envKey = SETTINGS_KEYS.adminSessionsEnv;
    return {
      add: (tokenHash, expiresAt) => {
        this.db
          .prepare(`INSERT OR REPLACE INTO admin_sessions (token_hash, created_at, expires_at) VALUES (?, ?, ?)`)
          .run(tokenHash, new Date().toISOString(), expiresAt);
      },
      isActive: (tokenHash, nowIso) =>
        this.db
          .prepare(`SELECT 1 FROM admin_sessions WHERE token_hash = ? AND expires_at > ?`)
          .get(tokenHash, nowIso) !== undefined,
      remove: (tokenHash) => {
        this.db.prepare(`DELETE FROM admin_sessions WHERE token_hash = ?`).run(tokenHash);
      },
      clear: () => {
        this.db.exec(`DELETE FROM admin_sessions`);
      },
      pruneExpired: (nowIso) => {
        this.db.prepare(`DELETE FROM admin_sessions WHERE expires_at <= ?`).run(nowIso);
      },
      readEnvFingerprint: () => {
        const row = this.db.prepare(`SELECT value FROM settings WHERE key = ?`).get(envKey) as
          | { value: string }
          | undefined;
        return row ? row.value : null;
      },
      writeEnvFingerprint: (value) => this.setSetting(envKey, value),
    };
  }

  /**
   * Noi luu mat khau admin da doi (2026-11-01, xem core/adminAuth.ts). Doc THANG bang settings,
   * khong qua getSetting: gia tri la JSON ban bam, khong phai template nen khong normalizeNewlines.
   */
  adminPasswordStorage(): AdminPasswordStorage {
    const key = SETTINGS_KEYS.adminPasswordHash;
    return {
      read: () => {
        const row = this.db.prepare(`SELECT value FROM settings WHERE key = ?`).get(key) as
          | { value: string }
          | undefined;
        return row ? row.value : null;
      },
      write: (value) => this.setSetting(key, value),
      clear: () => {
        this.db.prepare(`DELETE FROM settings WHERE key = ?`).run(key);
      },
    };
  }

  // Typed wrapper tien dung cho code nghiep vu (telegram/bot.ts, zalo/bot.ts, server.ts, index.ts,
  // ledgerAdmin.ts) - nhan defaultValue tu call site, khong hard-code default o day (giu core khong
  // phu thuoc env, giong cach recordConversion() nhan taxPercent v.v qua input).
  getUserSharePercent(defaultValue: number): number {
    return this.getSettingInt(SETTINGS_KEYS.userSharePercent, defaultValue);
  }

  /**
   * % user NAY se nhan neu dat don HOM NAY: % rieng con han, khong thi % chung. Dung cho so uoc tinh
   * bot bao truoc (tin tra link, DM chao mung) - user co uu dai phai thay dung % cua ho (yeu cau chu
   * bot 2026-11-06, dao quyet dinh 2026-10-09 "cu dung % chung"). Tien THAT van chot luc ghi don qua
   * resolveUserSharePercent voi ngay dat don, khong qua ham nay.
   * Cong % thuong cua ma gioi thieu doi tac neu dang hieu luc hom nay (2026-11-17) - qua resolveOrderShares nen
   * tin tra link, DM chao mung, cau FAQ, tab Huong dan tu dung.
   */
  getUserSharePercentFor(platform: Platform, userId: string, defaultValue: number): number {
    return this.resolveOrderShares(platform, userId, todayVnIso(), this.getUserSharePercent(defaultValue))
      .userSharePercent;
  }

  getWithdrawalThresholdVnd(defaultValue: number): number {
    return this.getSettingInt(SETTINGS_KEYS.withdrawalThresholdVnd, defaultValue);
  }

  getPayoutHoldThresholdVnd(defaultValue: number): number {
    return this.getSettingInt(SETTINGS_KEYS.payoutHoldThresholdVnd, defaultValue);
  }

  getPayoutHoldDays(defaultValue: number): number {
    return this.getSettingInt(SETTINGS_KEYS.payoutHoldDays, defaultValue);
  }

  /** So ngay don NHO cho o "Cho xac nhan" truoc khi vao Kha dung (2026-10-11, xem payoutHold.ts). */
  getPayoutHoldSmallDays(defaultValue: number): number {
    return this.getSettingInt(SETTINGS_KEYS.payoutHoldSmallDays, defaultValue);
  }

  /** So tin gui hang loat toi da moi ngay gio VN (2026-12-04). 0 = khong gioi han. */
  getBroadcastDailyLimit(defaultValue: number): number {
    return this.getSettingInt(SETTINGS_KEYS.broadcastDailyLimit, defaultValue);
  }

  /** % tin bao chu dong Zalo bi go link (thu nghiem A/B 2026-12-13). 0 = giu link. */
  getZaloNotifyNoLinkPercent(defaultValue: number): number {
    return this.getSettingInt(SETTINGS_KEYS.zaloNotifyNoLinkPercent, defaultValue);
  }

  /** % hoan cho don DAU TIEN cua moi user (2026-12-04). 0 = tat. */
  getFirstOrderSharePercent(defaultValue: number): number {
    return this.getSettingInt(SETTINGS_KEYS.firstOrderSharePercent, defaultValue);
  }

  getPayoutDebtNoticeTemplate(defaultValue: string): string {
    return this.getSetting(SETTINGS_KEYS.payoutDebtNoticeTemplate, defaultValue);
  }

  getWithdrawalCancelledTemplate(defaultValue: string): string {
    return this.getSetting(SETTINGS_KEYS.withdrawalCancelledTemplate, defaultValue);
  }

  getWithdrawalRejectedTemplate(defaultValue: string): string {
    return this.getSetting(SETTINGS_KEYS.withdrawalRejectedTemplate, defaultValue);
  }

  getUsageText(defaultValue: string): string {
    return this.getSetting(SETTINGS_KEYS.usageText, defaultValue);
  }

  getWelcomeMessageTemplate(defaultValue: string): string {
    return this.getSetting(SETTINGS_KEYS.welcomeMessageTemplate, defaultValue);
  }

  getTiktokProviderDownTemplate(defaultValue: string): string {
    return this.getSetting(SETTINGS_KEYS.tiktokProviderDownTemplate, defaultValue);
  }

  getTiktokNoCommissionTemplate(defaultValue: string): string {
    return this.getSetting(SETTINGS_KEYS.tiktokNoCommissionTemplate, defaultValue);
  }

  getSuccessReplyTemplate(defaultValue: string): string {
    return this.getSetting(SETTINGS_KEYS.successReplyTemplate, defaultValue);
  }
  getSuccessReplyFoodTemplate(defaultValue: string): string {
    return this.getSetting(SETTINGS_KEYS.successReplyFoodTemplate, defaultValue);
  }

  getGroupJoinWelcomeTemplate(defaultValue: string): string {
    return this.getSetting(SETTINGS_KEYS.groupJoinWelcomeTemplate, defaultValue);
  }

  getGroupJoinBlockedReplyTemplate(defaultValue: string): string {
    return this.getSetting(SETTINGS_KEYS.groupJoinBlockedReplyTemplate, defaultValue);
  }

  getGroupXemhhSentReply(defaultValue: string): string {
    return this.getSetting(SETTINGS_KEYS.groupXemhhSentReply, defaultValue);
  }

  getGroupXemhhFailedReply(defaultValue: string): string {
    return this.getSetting(SETTINGS_KEYS.groupXemhhFailedReply, defaultValue);
  }

  getFriendRequestMessage(defaultValue: string): string {
    return this.getSetting(SETTINGS_KEYS.friendRequestMessage, defaultValue);
  }

  getDashboardLinkReplyTemplate(defaultValue: string): string {
    return this.getSetting(SETTINGS_KEYS.dashboardLinkReplyTemplate, defaultValue);
  }

  getOrdersConfirmedTemplate(defaultValue: string): string {
    return this.getSetting(SETTINGS_KEYS.ordersConfirmedTemplate, defaultValue);
  }

  getOrdersConfirmedCaptionTemplate(defaultValue: string): string {
    return this.getSetting(SETTINGS_KEYS.ordersConfirmedCaptionTemplate, defaultValue);
  }

  getOrdersPendingNewTemplate(defaultValue: string): string {
    return this.getSetting(SETTINGS_KEYS.ordersPendingNewTemplate, defaultValue);
  }

  getTiktokOrdersConfirmedTemplate(defaultValue: string): string {
    return this.getSetting(SETTINGS_KEYS.tiktokOrdersConfirmedTemplate, defaultValue);
  }

  getTiktokOrdersPendingNewTemplate(defaultValue: string): string {
    return this.getSetting(SETTINGS_KEYS.tiktokOrdersPendingNewTemplate, defaultValue);
  }

  getTiktokOrdersFooterTemplate(defaultValue: string): string {
    return this.getSetting(SETTINGS_KEYS.tiktokOrdersFooterTemplate, defaultValue);
  }

  getOrdersPendingNewLineTemplate(defaultValue: string): string {
    return this.getSetting(SETTINGS_KEYS.ordersPendingNewLineTemplate, defaultValue);
  }

  getWithdrawalRequestedTemplate(defaultValue: string): string {
    return this.getSetting(SETTINGS_KEYS.withdrawalRequestedTemplate, defaultValue);
  }

  getWithdrawalPaidTemplate(defaultValue: string): string {
    return this.getSetting(SETTINGS_KEYS.withdrawalPaidTemplate, defaultValue);
  }

  getGroupReportUpdatedTemplate(defaultValue: string): string {
    return this.getSetting(SETTINGS_KEYS.groupReportUpdatedTemplate, defaultValue);
  }

  /**
   * Ghi 1 dong lich su cho 1 lan "ghi nhan don hang" tren /admin/record-orders (2026-08-23) - goi
   * sau khi da thuc su xu ly xong (ke ca khi ket qua la 0 don moi/0 doi trang thai, de admin thay
   * "da chay luc nay nhung khong co gi thay doi" thay vi khong thay gi ca). Khong ghi cho cac lan
   * that bai truoc khi xu ly (vd thieu file, sai tham so) - loi da hien ngay tren trang, khong can
   * luu lai.
   */
  // ===========================================================================
  // Tong hop cho trang /admin/dashboard (2026-10-01).
  //
  // Tat ca deu tinh bang SQL GROUP BY thay vi keo het row len JS roi reduce - bang tien chi tang
  // chu khong giam, nen "doc het roi tinh" se cham dan theo thoi gian ma khong ai de y.
  //
  // Ngay cua 1 don = DAY_EXPR: uu tien order_date (ngay DAT don that tu bao cao Shopee), thieu thi
  // lui ve created_at quy doi sang gio VN (+7). Dung COALESCE chu khong phai "WHERE order_date IS
  // NOT NULL" - don ghi truoc 2026-10-01 khong co order_date, loc di la chung BIEN MAT khoi chart.
  // ===========================================================================

  /**
   * Khoang ngay nhan vao luon la "YYYY-MM-DD" (gio VN) va duoc so sanh dang CHUOI - dung duoc vi
   * dinh dang nay sap xep theo thu tu tu dien trung voi thu tu thoi gian.
   */
  getDashboardMoneyTotals(
    fromKey: string,
    toKey: string
  ): {
    commission: number;
    ownerProfit: number;
    ownerProfitBeforeTax: number;
    userShare: number;
    orderCount: number;
  } {
    const row = this.db
      .prepare(
        `SELECT
           COALESCE(SUM(${GROSS_COMMISSION_SQL}), 0) AS commission,
           ${OWNER_PROFIT_SQL} AS owner_profit,
           ${OWNER_PROFIT_BEFORE_TAX_SQL} AS owner_profit_before_tax,
           COALESCE(SUM(user_share_amount), 0) AS user_share,
           COUNT(*) AS order_count
         FROM commission_entries
         WHERE status != 'reversed' AND ${DAY_EXPR} BETWEEN ? AND ?`
      )
      .get(fromKey, toKey) as Record<string, number>;
    // Hoa hong gian tiep (2026-10-14) la tien Shopee tra cho CHU BOT: cong vao "Hoa hong goc" va "Loi
    // nhuan chu bot" (khong co phan chia user), KHONG cong vao orderCount/userShare (do la don cua user).
    const indirect = this.db
      .prepare(
        `SELECT COALESCE(SUM(commission_amount), 0) AS commission,
           COALESCE(SUM(commission_amount - tax_amount), 0) AS profit
         FROM indirect_commissions
         WHERE status != 'reversed' AND ${DAY_EXPR} BETWEEN ? AND ?`
      )
      .get(fromKey, toKey) as Record<string, number>;
    return {
      commission: row.commission + indirect.commission,
      ownerProfit: row.owner_profit + indirect.profit,
      ownerProfitBeforeTax: row.owner_profit_before_tax + indirect.commission,
      userShare: row.user_share,
      orderCount: row.order_count,
    };
  }

  /** So don MOI trong ky, tach theo trang thai HIEN TAI cua don - du lieu cua chart chinh. */
  countEntriesByDayAndStatus(
    fromKey: string,
    toKey: string
  ): Array<{ day: string; status: CommissionStatus; count: number }> {
    const rows = this.db
      .prepare(
        `SELECT ${DAY_EXPR} AS day, status, COUNT(*) AS count
         FROM commission_entries
         WHERE ${DAY_EXPR} BETWEEN ? AND ?
         GROUP BY day, status`
      )
      .all(fromKey, toKey) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      day: r.day as string,
      status: r.status as CommissionStatus,
      count: r.count as number,
    }));
  }

  sumCommissionByDay(
    fromKey: string,
    toKey: string
  ): Array<{ day: string; commission: number; ownerProfit: number }> {
    const rows = this.db
      .prepare(
        `SELECT ${DAY_EXPR} AS day,
           COALESCE(SUM(${GROSS_COMMISSION_SQL}), 0) AS commission,
           ${OWNER_PROFIT_SQL} AS owner_profit
         FROM commission_entries
         WHERE status != 'reversed' AND ${DAY_EXPR} BETWEEN ? AND ?
         GROUP BY day`
      )
      .all(fromKey, toKey) as Array<Record<string, unknown>>;
    // Cong hoa hong gian tiep theo CUNG cong thuc voi getDashboardMoneyTotals - tong cac ngay phai bang the.
    const indirectRows = this.db
      .prepare(
        `SELECT ${DAY_EXPR} AS day,
           COALESCE(SUM(commission_amount), 0) AS commission,
           COALESCE(SUM(commission_amount - tax_amount), 0) AS owner_profit
         FROM indirect_commissions
         WHERE status != 'reversed' AND ${DAY_EXPR} BETWEEN ? AND ?
         GROUP BY day`
      )
      .all(fromKey, toKey) as Array<Record<string, unknown>>;
    const byDay = new Map<string, { day: string; commission: number; ownerProfit: number }>();
    for (const r of [...rows, ...indirectRows]) {
      const day = r.day as string;
      const acc = byDay.get(day) ?? { day, commission: 0, ownerProfit: 0 };
      acc.commission += r.commission as number;
      acc.ownerProfit += r.owner_profit as number;
      byDay.set(day, acc);
    }
    return [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
  }

  countEntriesByStatus(fromKey: string, toKey: string): Array<{ status: CommissionStatus; count: number }> {
    const rows = this.db
      .prepare(
        `SELECT status, COUNT(*) AS count
         FROM commission_entries
         WHERE ${DAY_EXPR} BETWEEN ? AND ?
         GROUP BY status`
      )
      .all(fromKey, toKey) as Array<Record<string, unknown>>;
    return rows.map((r) => ({ status: r.status as CommissionStatus, count: r.count as number }));
  }

  /** Gia tri user se nhan cua cac don dang "pending" trong ky - tien CHUA chac chan. */
  getPendingOrdersInRange(fromKey: string, toKey: string): { count: number; userShareAmount: number } {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS count, COALESCE(SUM(user_share_amount), 0) AS amount
         FROM commission_entries
         WHERE status = 'pending' AND ${DAY_EXPR} BETWEEN ? AND ?`
      )
      .get(fromKey, toKey) as Record<string, number>;
    return { count: row.count, userShareAmount: row.amount };
  }

  /**
   * LEFT JOIN user_profiles de lay ten hien thi: bang do chi co user da tung nhan tin voi bot
   * (adapter goi upsertUserProfile), nen JOIN THUONG se lam BIEN MAT user co don nhung chua co
   * ho so - displayName ve null va cho goi tu lui ve userId.
   */
  topUsersByCommission(
    fromKey: string,
    toKey: string,
    limit: number
  ): Array<{
    platform: Platform;
    userId: string;
    displayName: string | null;
    commission: number;
    orderCount: number;
  }> {
    const rows = this.db
      .prepare(
        `SELECT ce.platform AS platform, ce.user_id AS user_id, up.display_name AS display_name,
           COALESCE(SUM(${grossCommissionSql("ce.")}), 0) AS commission, COUNT(*) AS order_count
         FROM commission_entries ce
         LEFT JOIN user_profiles up ON up.platform = ce.platform AND up.user_id = ce.user_id
         WHERE ce.status != 'reversed'
           AND COALESCE(ce.order_date, date(ce.created_at, '+7 hours')) BETWEEN ? AND ?
         GROUP BY ce.platform, ce.user_id, up.display_name
         ORDER BY commission DESC, user_id ASC
         LIMIT ?`
      )
      .all(fromKey, toKey, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      platform: r.platform as Platform,
      userId: r.user_id as string,
      displayName: (r.display_name as string | null) ?? null,
      commission: r.commission as number,
      orderCount: r.order_count as number,
    }));
  }

  /**
   * So du TOAN THOI GIAN, KHONG cat theo ky xem - day la tien that dang treo, doi ky xem tren giao
   * dien khong duoc lam no doi. owedToUsers = phan user da duoc xac nhan va chua bi giu boi 1 yeu
   * cau rut nao (dung dung cong thuc cua getAvailableBalance, chi bo dieu kien theo user).
   */
  getOutstandingTotals(): {
    owedToUsers: number;
    pendingWithdrawalCount: number;
    pendingWithdrawalAmount: number;
    totalUsers: number;
  } {
    const owed = this.db
      .prepare(
        `SELECT COALESCE(SUM(user_share_amount), 0) AS amount
         FROM commission_entries
         WHERE status = 'confirmed' AND withdrawal_id IS NULL`
      )
      .get() as Record<string, number>;
    const withdrawals = this.db
      .prepare(
        `SELECT COUNT(*) AS count, COALESCE(SUM(amount), 0) AS amount
         FROM withdrawal_requests WHERE status = 'requested'`
      )
      .get() as Record<string, number>;
    const users = this.db
      .prepare(`SELECT COUNT(*) AS count FROM (SELECT DISTINCT platform, user_id FROM commission_entries)`)
      .get() as Record<string, number>;
    return {
      owedToUsers: owed.amount,
      pendingWithdrawalCount: withdrawals.count,
      pendingWithdrawalAmount: withdrawals.amount,
      totalUsers: users.count,
    };
  }

  /**
   * User MOI cho the KPI dashboard (2026-10-07, yeu cau user): user LAN DAU duoc them vao 1 nhom
   * Zalo bot co mat, gop moi nhom (1 user vao 2 nhom van tinh 1). Doc tu group_join_messages vi bang
   * do da claim DUNG 1 dong/user ngay luc join (xem zalo/bot.ts maybeSendGroupJoinWelcome) - ke ca
   * khi DM chao that bai. Chi co du lieu tu 2026-09-07 (luc co tinh nang chao join group).
   */
  countFirstGroupJoins(fromKey: string, toKey: string): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS count FROM group_join_messages
         WHERE platform = 'zalo' AND date(sent_at, '+7 hours') BETWEEN ? AND ?`
      )
      .get(fromKey, toKey) as Record<string, number>;
    return row.count;
  }

  /** Bu order_date cho 1 entry da ghi truoc khi biet ngay dat don. CHI ghi khi dang NULL - bao cao
   * sau khong duoc quyen ghi de ngay da chot (Shopee liet ke lai ca lich su o moi lan import). */
  backfillOrderDate(entryId: string, orderDate: string): void {
    this.db
      .prepare(`UPDATE commission_entries SET order_date = ? WHERE id = ? AND order_date IS NULL`)
      .run(orderDate, entryId);
  }

  /**
   * Bu gio dat don cho entry (2026-10-10). CHI ghi khi dang NULL (khong ghi de gio da chot - Shopee
   * liet ke lai ca lich su o moi lan import) VA khi ngay luu trong DB TRUNG ngay cua gio nay: gan gio
   * cua ngay khac vao don thi hien ra "gio:phut:giay • ngay" sai ma khong ai phat hien duoc.
   */
  backfillOrderTime(entryId: string, orderDate: string, orderTime: string): void {
    this.db
      .prepare(`UPDATE commission_entries SET order_time = ? WHERE id = ? AND order_time IS NULL AND order_date = ?`)
      .run(orderTime, entryId, orderDate);
  }

  recordImportHistory(input: {
    actionType: ImportActionType;
    newOrderIds: string[];
    statusTransitions: StatusTransition[];
  }): ImportHistoryEntry {
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO import_history (id, created_at, action_type, new_order_ids, status_transitions) VALUES (?, ?, ?, ?, ?)`
      )
      .run(id, createdAt, input.actionType, JSON.stringify(input.newOrderIds), JSON.stringify(input.statusTransitions));

    return {
      id,
      createdAt,
      actionType: input.actionType,
      newOrderIds: input.newOrderIds,
      statusTransitions: input.statusTransitions,
    };
  }

  /**
   * Lich su gan nhat truoc, dung cho bang hien thi tren /admin/record-orders.
   *
   * `actionTypes` (2026-10-11): moi tab Shopee/TikTok chi xem lich su cua san minh. Loc NAM TRONG SQL
   * chu khong loc sau khi lay `limit` dong - loc sau thi mot tab it hoat dong chi con vai dong du da
   * co du 20 dong cua no. Khong truyen = lay het. Mang RONG = khong khop gi (khong phai "lay het").
   */
  listImportHistory(limit: number, actionTypes?: readonly ImportActionType[]): ImportHistoryEntry[] {
    // json_each(?) thay vi IN (?,?,...): so tham so khong doi theo so loai, cung cach logStore da dung.
    const where = actionTypes ? "WHERE action_type IN (SELECT value FROM json_each(?))" : "";
    const params: Array<string | number> = actionTypes ? [JSON.stringify(actionTypes), limit] : [limit];
    const rows = this.db
      // rowid phu - 2 lan ghi lien tiep co the trung created_at (do ISO string chi phan giai toi
      // milli-giay) khien ORDER BY created_at DESC mot minh khong on dinh thu tu.
      .prepare(`SELECT * FROM import_history ${where} ORDER BY created_at DESC, rowid DESC LIMIT ?`)
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: r.id as string,
      createdAt: r.created_at as string,
      actionType: r.action_type as ImportActionType,
      newOrderIds: JSON.parse(r.new_order_ids as string) as string[],
      statusTransitions: JSON.parse(r.status_transitions as string) as StatusTransition[],
    }));
  }

  // --- Tips cho user (2026-10-14) ---

  /** Tip moi xep CUOI; sort_order tinh ngay trong cau INSERT nen 2 lan tao lien tiep khong trung thu tu. */
  createTip(input: TipInput): Tip {
    const clean = cleanTipFields(input.title, input.description);
    const now = new Date().toISOString();
    const result = this.db
      .prepare(
        `INSERT INTO tips (title, description, image_path, sort_order, is_active, created_at, updated_at)
         VALUES (?, ?, ?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM tips), 1, ?, ?)`
      )
      .run(clean.title, clean.description, input.imagePath, now, now);
    return this.getTipById(Number(result.lastInsertRowid)) as Tip;
  }

  getTipById(id: number): Tip | null {
    const row = this.db.prepare(`SELECT ${TIP_COLUMNS} FROM tips WHERE id = ?`).get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? mapTipRow(row) : null;
  }

  /**
   * `imagePath` undefined = giu anh cu, null = bo anh, chuoi = anh moi. Tra ve anh CU de caller xoa file
   * (store khong cham vao he thong file). null neu khong co Tip nay.
   */
  updateTip(id: number, input: TipUpdateInput): { tip: Tip; previousImagePath: string | null } | null {
    const existing = this.getTipById(id);
    if (existing === null) return null;
    const clean = cleanTipFields(input.title, input.description);
    const nextImage = input.imagePath === undefined ? existing.imagePath : input.imagePath;
    this.db
      .prepare(`UPDATE tips SET title = ?, description = ?, image_path = ?, updated_at = ? WHERE id = ?`)
      .run(clean.title, clean.description, nextImage, new Date().toISOString(), id);
    return { tip: this.getTipById(id) as Tip, previousImagePath: existing.imagePath };
  }

  setTipActive(id: number, active: boolean): boolean {
    const result = this.db
      .prepare(`UPDATE tips SET is_active = ?, updated_at = ? WHERE id = ?`)
      .run(active ? 1 : 0, new Date().toISOString(), id);
    return Number(result.changes) > 0;
  }

  /** Tra ve anh cua tip da xoa de caller xoa file; null neu khong co tip nay. */
  deleteTip(id: number): { imagePath: string | null } | null {
    const existing = this.getTipById(id);
    if (existing === null) return null;
    this.db.prepare(`DELETE FROM tips WHERE id = ?`).run(id);
    return { imagePath: existing.imagePath };
  }

  /** Sap theo sort_order, tiebreak id de on dinh neu du lieu loi lam trung thu tu. */
  listTips(options: { onlyActive?: boolean } = {}): Tip[] {
    const where = options.onlyActive ? "WHERE is_active = 1" : "";
    const rows = this.db
      .prepare(`SELECT ${TIP_COLUMNS} FROM tips ${where} ORDER BY sort_order ASC, id ASC`)
      .all() as Array<Record<string, unknown>>;
    return rows.map(mapTipRow);
  }

  countActiveTips(): number {
    const row = this.db.prepare(`SELECT COUNT(*) AS n FROM tips WHERE is_active = 1`).get() as { n: number };
    return Number(row.n);
  }

  /**
   * Doi thu tu TOAN BO tips (ke ca tip da tat). Chi chap nhan khi `orderedIds` la HOAN VI DUNG cua tap id
   * dang co: neu admin khac vua them/xoa tip trong luc minh keo-tha thi tu choi thay vi ghi de am tham.
   * BEGIN/COMMIT o day la de an toan khi crash giua chung (node:sqlite dong bo nen khong co xen ke).
   */
  reorderTips(orderedIds: number[]): void {
    const existing = (this.db.prepare(`SELECT id FROM tips`).all() as Array<{ id: number }>).map((row) =>
      Number(row.id)
    );
    const wanted = new Set(orderedIds);
    const valid =
      Array.isArray(orderedIds) &&
      orderedIds.every((id) => Number.isInteger(id)) &&
      wanted.size === orderedIds.length &&
      orderedIds.length === existing.length &&
      existing.every((id) => wanted.has(id));
    if (!valid) {
      throw new InvalidTipError("Danh sách Tips đã thay đổi, hãy tải lại trang rồi sắp xếp lại.");
    }
    const update = this.db.prepare(`UPDATE tips SET sort_order = ? WHERE id = ?`);
    this.db.exec("BEGIN");
    try {
      orderedIds.forEach((id, index) => update.run(index + 1, id));
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  // --- San pham goi y (2026-11-04) ---

  /**
   * San pham moi len DAU danh sach (sort_order = MIN - 1, tinh ngay trong cau INSERT). Tra `null` khi
   * item_id da co - ON CONFLICT chu khong kiem truoc roi chen, de 2 lan dan trung nhau khong lot qua.
   */
  addCatalogProduct(input: {
    itemId: string;
    shopId: string | null;
    originUrl: string;
    snapshot: CatalogSnapshot;
    now?: string;
  }): CatalogProduct | null {
    const now = input.now ?? new Date().toISOString();
    const s = input.snapshot;
    const result = this.db
      .prepare(
        `INSERT INTO catalog_products (item_id, shop_id, origin_url, product_name, image_url, price, sales, rating,
           shop_name, commission_amount, rate_percent, is_capped, is_active, sort_order, fail_count, last_error,
           checked_at, refreshed_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1,
           (SELECT COALESCE(MIN(sort_order), 1) - 1 FROM catalog_products), 0, NULL, ?, ?, ?)
         ON CONFLICT(item_id) DO NOTHING`
      )
      .run(
        input.itemId,
        input.shopId,
        input.originUrl,
        s.productName,
        s.imageUrl,
        s.price,
        s.sales,
        s.rating,
        s.shopName,
        s.commissionAmount,
        s.ratePercent,
        s.isCapped ? 1 : 0,
        now,
        now,
        now
      );
    if (Number(result.changes) === 0) return null;
    return this.getCatalogProduct(Number(result.lastInsertRowid));
  }

  getCatalogProduct(id: number): CatalogProduct | null {
    const row = this.db.prepare(`SELECT ${CATALOG_COLUMNS} FROM catalog_products WHERE id = ?`).get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? mapCatalogRow(row) : null;
  }

  hasCatalogItem(itemId: string): boolean {
    return this.db.prepare(`SELECT 1 FROM catalog_products WHERE item_id = ?`).get(itemId) !== undefined;
  }

  /** Thu tu cua admin (keo-tha); tiebreak id moi truoc de 2 san pham trung sort_order van on dinh. */
  listCatalogProducts(): CatalogProduct[] {
    const rows = this.db
      .prepare(`SELECT ${CATALOG_COLUMNS} FROM catalog_products ORDER BY sort_order ASC, id DESC`)
      .all() as Array<Record<string, unknown>>;
    return rows.map(mapCatalogRow);
  }

  /** San pham den han tra lai (checked_at cu hon moc). So sanh chuoi ISO UTC = so sanh thoi gian. */
  listCatalogProductsCheckedBefore(iso: string): CatalogProduct[] {
    const rows = this.db
      .prepare(
        `SELECT ${CATALOG_COLUMNS} FROM catalog_products WHERE checked_at < ? ORDER BY sort_order ASC, id DESC`
      )
      .all(iso) as Array<Record<string, unknown>>;
    return rows.map(mapCatalogRow);
  }

  /**
   * Ghi ket qua 1 lan tra lai. Co snapshot -> thay toan bo so lieu, xoa dem loi. `null` -> GIU so cu (loi
   * tam thoi khong duoc xoa mat the dang dung), tang dem loi; den CATALOG_MAX_FAILS thi tu an khoi user.
   */
  recordCatalogRefresh(id: number, snapshot: CatalogSnapshot | null, error: string | null, now: string): void {
    if (snapshot === null) {
      this.db
        .prepare(
          `UPDATE catalog_products SET fail_count = fail_count + 1, last_error = ?, checked_at = ? WHERE id = ?`
        )
        .run(error, now, id);
      return;
    }
    this.db
      .prepare(
        `UPDATE catalog_products SET product_name = ?, image_url = ?, price = ?, sales = ?, rating = ?, shop_name = ?,
           commission_amount = ?, rate_percent = ?, is_capped = ?, fail_count = 0, last_error = NULL,
           checked_at = ?, refreshed_at = ?
         WHERE id = ?`
      )
      .run(
        snapshot.productName,
        snapshot.imageUrl,
        snapshot.price,
        snapshot.sales,
        snapshot.rating,
        snapshot.shopName,
        snapshot.commissionAmount,
        snapshot.ratePercent,
        snapshot.isCapped ? 1 : 0,
        now,
        now,
        id
      );
  }

  setCatalogProductActive(id: number, active: boolean): boolean {
    const result = this.db.prepare(`UPDATE catalog_products SET is_active = ? WHERE id = ?`).run(active ? 1 : 0, id);
    return Number(result.changes) > 0;
  }

  deleteCatalogProduct(id: number): boolean {
    return Number(this.db.prepare(`DELETE FROM catalog_products WHERE id = ?`).run(id).changes) > 0;
  }

  /** Cung luat reorderTips: chi nhan HOAN VI DUNG cua tap id dang co, ghi trong 1 transaction. */
  reorderCatalogProducts(orderedIds: number[]): void {
    const existing = (this.db.prepare(`SELECT id FROM catalog_products`).all() as Array<{ id: number }>).map((row) =>
      Number(row.id)
    );
    const wanted = new Set(orderedIds);
    const valid =
      Array.isArray(orderedIds) &&
      orderedIds.every((id) => Number.isInteger(id)) &&
      wanted.size === orderedIds.length &&
      orderedIds.length === existing.length &&
      existing.every((id) => wanted.has(id));
    if (!valid) {
      throw new InvalidCatalogError("Danh sách sản phẩm đã thay đổi, hãy tải lại trang rồi sắp xếp lại.");
    }
    const update = this.db.prepare(`UPDATE catalog_products SET sort_order = ? WHERE id = ?`);
    this.db.exec("BEGIN");
    try {
      orderedIds.forEach((id, index) => update.run(index + 1, id));
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  close(): void {
    this.db.close();
  }
}

const CATALOG_COLUMNS =
  "id, item_id, shop_id, origin_url, product_name, image_url, price, sales, rating, shop_name, commission_amount, " +
  "rate_percent, is_capped, is_active, sort_order, fail_count, last_error, checked_at, refreshed_at, created_at";

function nullableNumber(value: unknown): number | null {
  return value === null || value === undefined ? null : Number(value);
}

function mapCatalogRow(row: Record<string, unknown>): CatalogProduct {
  return {
    id: Number(row.id),
    itemId: row.item_id as string,
    shopId: (row.shop_id as string | null) ?? null,
    originUrl: row.origin_url as string,
    productName: row.product_name as string,
    imageUrl: (row.image_url as string | null) ?? null,
    price: Number(row.price),
    sales: nullableNumber(row.sales),
    rating: nullableNumber(row.rating),
    shopName: (row.shop_name as string | null) ?? null,
    commissionAmount: Number(row.commission_amount),
    ratePercent: Number(row.rate_percent),
    isCapped: Number(row.is_capped) === 1,
    isActive: Number(row.is_active) === 1,
    sortOrder: Number(row.sort_order),
    failCount: Number(row.fail_count),
    lastError: (row.last_error as string | null) ?? null,
    checkedAt: row.checked_at as string,
    refreshedAt: row.refreshed_at as string,
    createdAt: row.created_at as string,
  };
}

/**
 * Ty le DA CHOT cua 1 entry neu co, con khong thi ty le hien hanh do caller truyen vao. Dung boi
 * updatePendingEntry/confirmPendingEntry: don "pending" con duoc cap nhat so lieu o moi lan import
 * bao cao Shopee (hoa hong that con doi), nhung TIEN phai tinh bang ty le luc don duoc ghi nhan -
 * ha % hom nay khong duoc ha tien cua don user mua tu tuan truoc.
 *
 * Chi lui ve fallback cho entry ghi TRUOC khi co 3 cot % (null) - xem migrateAddRatePercentColumns.
 */
export function effectivePercents(existing: CommissionEntry, fallback: RatePercents): RatePercents {
  return {
    taxPercent: existing.taxPercent ?? fallback.taxPercent,
    platformFeePercent: existing.platformFeePercent ?? fallback.platformFeePercent,
    userSharePercent: existing.userSharePercent ?? fallback.userSharePercent,
  };
}

function rowToPayoutDebt(row: unknown): PayoutDebt {
  const r = row as Record<string, unknown>;
  return {
    id: r.id as string,
    createdAt: r.created_at as string,
    platform: r.platform as Platform,
    userId: r.user_id as string,
    merchant: r.merchant as MerchantId,
    orderId: r.order_id as string,
    amount: r.amount as number,
    remaining: r.remaining as number,
    note: (r.note as string | null) ?? null,
    settledAt: (r.settled_at as string | null) ?? null,
    writtenOffAt: (r.written_off_at as string | null) ?? null,
  };
}

function rowToCommissionEntry(row: unknown): CommissionEntry {
  const r = row as Record<string, unknown>;
  return {
    id: r.id as string,
    createdAt: r.created_at as string,
    orderDate: (r.order_date as string | null) ?? null,
    orderTime: (r.order_time as string | null) ?? null,
    completedAt: (r.completed_at as string | null) ?? null,
    availableFrom: (r.available_from as string | null) ?? null,
    platform: r.platform as Platform,
    userId: r.user_id as string,
    merchant: r.merchant as MerchantId,
    subId: r.sub_id as string,
    orderId: r.order_id as string,
    productName: (r.product_name as string | null) ?? null,
    orderAmount: r.order_amount as number,
    commissionAmount: r.commission_amount as number,
    taxAmount: r.tax_amount as number,
    platformFeeAmount: r.platform_fee_amount as number,
    afterTaxAmount: r.after_tax_amount as number,
    userShareAmount: r.user_share_amount as number,
    taxPercent: (r.tax_percent as number | null) ?? null,
    platformFeePercent: (r.platform_fee_percent as number | null) ?? null,
    userSharePercent: (r.user_share_percent as number | null) ?? null,
    commissionOverriddenAt: (r.commission_overridden_at as string | null) ?? null,
    sourceCommissionAmount: (r.source_commission_amount as number | null) ?? null,
    preDeductPercent: (r.pre_deduct_percent as number | null) ?? null,
    partnerId: (r.partner_id as string | null) ?? null,
    partnerSharePercent: (r.partner_share_percent as number | null) ?? null,
    partnerBonusPercent: (r.partner_bonus_percent as number | null) ?? null,
    partnerShareAmount: (r.partner_share_amount as number | null) ?? null,
    partnerCancelledAt: (r.partner_cancelled_at as string | null) ?? null,
    confirmedOn: (r.confirmed_on as string | null) ?? null,
    firstOrderBonus: r.first_order_bonus === 1,
    status: r.status as CommissionStatus,
    withdrawalId: (r.withdrawal_id as string | null) ?? null,
    note: (r.note as string | null) ?? null,
    // Chi co gia tri khi query nay JOIN withdrawal_requests (xem getUserSummary) - cac SELECT * FROM
    // commission_entries thuan (getEntryById, listCommissionEntries...) khong co cot nay, ve null.
    proofImagePath: (r.withdrawal_proof_image_path as string | null) ?? null,
  };
}

function rowToWithdrawalRequest(row: unknown): WithdrawalRequest {
  const r = row as Record<string, unknown>;
  return {
    id: r.id as string,
    createdAt: r.created_at as string,
    paidAt: (r.paid_at as string | null) ?? null,
    platform: r.platform as Platform,
    userId: r.user_id as string,
    amount: r.amount as number,
    status: r.status as WithdrawalRequest["status"],
    proofImagePath: (r.proof_image_path as string | null) ?? null,
    bankName: (r.bank_name as string | null) ?? "",
    bankAccountNumber: (r.bank_account_number as string | null) ?? "",
    bankAccountHolder: (r.bank_account_holder as string | null) ?? "",
    debtApplied: (r.debt_applied as number | null) ?? 0,
    cancelledAt: (r.cancelled_at as string | null) ?? null,
    cancelReason: (r.cancel_reason as string | null) ?? null,
  };
}

function rowToDashboardToken(row: unknown): DashboardToken {
  const r = row as Record<string, unknown>;
  return {
    token: r.token as string,
    platform: r.platform as Platform,
    userId: r.user_id as string,
    createdAt: r.created_at as string,
  };
}

function mapZaloGroupRow(row: {
  group_id: string;
  name: string;
  notify_enabled: number;
  created_at: string;
  last_seen_at: string;
}): ZaloGroup {
  return {
    groupId: row.group_id,
    name: row.name,
    notifyEnabled: row.notify_enabled === 1,
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
  };
}

export const TIP_TITLE_MAX_LENGTH = 120;
export const TIP_DESCRIPTION_MAX_LENGTH = 2000;

const TIP_COLUMNS = "id, title, description, image_path, sort_order, is_active, created_at, updated_at";

/** Chuan hoa + kiem tra chu cua Tip. Mo ta qua normalizeNewlines vi <textarea> nop len dang CRLF (xem textNormalize.ts). */
function cleanTipFields(title: string, description: string): { title: string; description: string } {
  const cleanTitle = title.trim();
  const cleanDescription = normalizeNewlines(description).trim();
  if (cleanTitle === "") throw new InvalidTipError("Tiêu đề không được để trống.");
  if (cleanTitle.length > TIP_TITLE_MAX_LENGTH) {
    throw new InvalidTipError(`Tiêu đề tối đa ${TIP_TITLE_MAX_LENGTH} ký tự.`);
  }
  if (cleanDescription.length > TIP_DESCRIPTION_MAX_LENGTH) {
    throw new InvalidTipError(`Mô tả tối đa ${TIP_DESCRIPTION_MAX_LENGTH} ký tự.`);
  }
  return { title: cleanTitle, description: cleanDescription };
}

function mapTipRow(row: Record<string, unknown>): Tip {
  return {
    id: Number(row.id),
    title: String(row.title),
    description: String(row.description),
    imagePath: row.image_path === null || row.image_path === undefined ? null : String(row.image_path),
    sortOrder: Number(row.sort_order),
    isActive: Number(row.is_active) === 1,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}
