import { applyPreDeduct } from "./commissionMath.js";
import { parseCsv } from "./csv.js";
import { InvalidShopeeReportError } from "./errors.js";
import type { LedgerStore } from "./ledgerStore.js";
import type { LogStore } from "./logStore.js";
import { applyOrderStatusToLedger } from "./orderStatusApply.js";
import { createImportCancellationTracker, type ImportCancellations } from "./importCancellations.js";
import type { EntryItemInput } from "./entryItems.js";
import { summarizeOrderResultsByUser, type OrderRowResult, type RecordOrderConfig, type UserOrderSummary } from "./orderIngest.js";
import type { MerchantId } from "./merchants.js";
import { formatVnd } from "./money.js";
import type { Platform, StatusTransition } from "./types.js";
import { todayVnIso } from "./vietnamDate.js";

/**
 * Import file bao cao GOC cua Shopee Affiliate (vd "AffiliateCommissionReport_*.csv" xuat tu
 * affiliate.shopee.vn/report/conversion_report). Giu NGUYEN ten cot tieng Viet goc cua Shopee, khong
 * yeu cau admin doi ten cot truoc khi upload. Thieu cot bat buoc (REQUIRED_COLUMNS) -> tu choi CA file.
 *
 * Trang thai doc tu cot "Trang thai san pham lien ket" (TUNG DONG), KHONG phai "Trang thai dat hang"
 * cap don - xem classifyRowStatus: "Hoan thanh" -> confirmed; "Dang cho xu ly" / "Chua thanh toan" ->
 * pending; "Khong hop le" / "Da huy" -> reversed; gia tri la -> bo qua CA DON + canh bao. Ap trang thai
 * vao ledger (5 ca cua nhanh huy, giam don, ghi no...) nam o orderStatusApply.ts, dung chung voi TikTok.
 *
 * File la bao cao THEO DONG/SAN PHAM: cac dong cung "ID don hang" duoc GOP thanh 1 don qua
 * mergeOrderRows(), cong don cot cap DONG ("Giá trị đơn hàng (₫)", "Tổng hoa hồng sản phẩm(₫)") - KHONG
 * doc cot cap don "Tổng hoa hồng đơn hàng(₫)" vi Shopee chi dien o MOT dong cua nhom.
 */
export interface ShopeeReportImportConfig {
  recordOrderConfig: RecordOrderConfig;
}

export interface ShopeeReportImportResult {
  ordersScanned: number;
  confirmedNew: number;
  confirmedDuplicate: number;
  pendingNew: number;
  /** Entry "pending" da co san duoc cap nhat lai so lieu (khong doi status) - xem updatePendingEntry. */
  pendingUpdated: number;
  reversedCount: number;
  /** So don duoc GOP tu >=2 dong (don nhieu san pham) - xem mergeOrderRows(). */
  mergedMultiItem: number;
  /**
   * So don KHONG co Sub_id nao (Sub_id1..5 rong) da ghi/cap nhat vao bang video_commissions trong lan nay
   * (2026-11-08, truoc do la `skippedNoSubId` - chi dem roi bo). Tien cua chu bot: video Shopee Video/
   * Facebook, hoac khach bam link bot roi mua kem (Kênh = Zalo) - xem applyVideoOrder.
   */
  videoCount: number;
  /** subId tach duoc nhung khong khop request nao trong requests.db. */
  skippedSubIdNotFound: number;
  /** Gia tri cot "Trang thai san pham lien ket" khong khop gia tri nao trong KNOWN_STATUS_LABELS. */
  skippedUnknownStatus: number;
  /**
   * Cot "Loại thuộc tính" co gia tri la, hoac 1 don lan ca "cùng một Shop" lan "các Shop khác nhau"
   * (2026-10-14) - bo qua CA DON, khong doan don do la tien cua ai.
   */
  skippedUnknownAttribution: number;
  /**
   * So don HOA HONG GIAN TIEP (2026-10-14) da ghi/cap nhat vao bang indirect_commissions trong lan nay -
   * Shopee ghi "Đơn hàng từ các Shop khác nhau": khach mua o shop KHAC voi san pham trong link (cookie).
   */
  indirectCount: number;
  /**
   * Don gian tiep nhung DA CO entry cua user trong DB (ghi truoc khi he thong doc cot nay) - GIU NGUYEN
   * cho user o MOI trang thai, ke ca "Cho xac nhan" (quyet dinh cua chu bot 2026-10-14: chi chan don MOI),
   * van di duong cu (Shopee duyet thi vao Kha dung, bao huy thi thu hoi). Khong liet ke entry da huy.
   */
  indirectKeptForUser: string[];
  errors: string[];
  /** Dung de gui thong bao gop cho user. CHI cho don MOI "confirmed". */
  confirmedByUser: UserOrderSummary[];
  /**
   * So don MOI "Cho xac nhan" theo user (2026-11-13) - route web DM user "co N don moi dang duoc giao".
   * CHI don `pending-new` (lan dau thay, bao cao ghi "Dang cho xu ly"/"Chua thanh toan"): import lai
   * cung bao cao ra `pending-updated` nen khong DM lai. KHONG gom don nho bi hoan (`small-hold-deferred`):
   * bao cao ghi "Hoan thanh" tuc DA giao, noi "dang duoc giao hang" la sai - don do se co tin "don ve".
   */
  pendingNewByUser: Array<{ platform: Platform; userId: string; count: number }>;
  /** Ma don duoc ghi MOI trong lan nay (confirmed hoac pending) - dung cho lich su hien tren /admin/record-orders. */
  newOrderIds: string[];
  /** Don doi trang thai THAT SU (vd pending->confirmed) - KHONG gom pendingUpdated (van la "pending", chi refresh so lieu). */
  statusTransitions: StatusTransition[];
  /** Don MOI bi giam vi user_share >= nguong (2026-10-08) - xem payoutHold.ts. */
  heldCount: number;
  /**
   * Don NHO duoc bao cao ghi "Hoan thanh" nhung con nam lai o "Cho xac nhan" them vai ngay
   * (2026-10-11, xem payoutHold.ts). KHONG duoc cong vao confirmedNew: chua co dong nao vao Kha dung,
   * khong co tin "don ve" nao duoc gui, va cot "Chuyen Kha dung" cua /admin/dashboard chua tinh.
   * Dem CA lan import sau (don van dang cho) chu khong chi lan dau - admin can thay con bao nhieu don
   * dang cho, khong phai "hom nay co bao nhieu don moi vao hang cho".
   */
  smallHoldDeferred: number;
  /**
   * Don phat sinh NO hoan tra trong lan import nay: bao cao ghi da huy nhung tien DA ra khoi tay
   * (entry 'paid', hoac entry dang nam trong 1 yeu cau rut cho duyet).
   */
  debtCreatedCount: number;
  /** Chi tiet no vua sinh - route web dung de DM user. */
  debtsByUser: Array<{ platform: Platform; userId: string; orderId: string; amount: number }>;
  /**
   * Yeu cau rut bi TU DONG huy vi mot don trong do bao "Da huy" (2026-10-08, yeu cau truc tiep cua
   * user - DAO NGUOC quyet dinh "canh bao admin, admin tu quyet" ban dau). amount la so NET da huy
   * (tien user se thay lai trong Kha dung). Route web dung de DM user ngay.
   *
   * RUI RO DA DUOC NGUOI DUNG CHAP NHAN: neu admin DA chuyen khoan tay cho yeu cau nay nhung CHUA
   * bam "Danh dau da tra" tren he thong truoc khi import chay, tien se bi tinh la "chua chuyen" va
   * quay lai Kha dung cua user - tao ra lech so voi thuc te admin da chuyen. Khong co cach nao phat
   * hien tu phia he thong (khong biet admin da chuyen khoan that ngoai doi hay chua).
   */
  cancelledWithdrawals: Array<{
    platform: Platform;
    userId: string;
    withdrawalId: string;
    /** So user YEU CAU rut (W = so admin se chuyen + no se tru), khong phai so net. */
    amount: number;
    orderId: string;
  }>;
  /**
   * Don bi huy trong lan nay, chia theo trang thai TRUOC khi huy (2026-12-16) - nguon cua 4 o huy tren
   * ket qua import va tin bao admin. Xem importCancellations.ts.
   */
  cancellations: ImportCancellations;
}

const STATUS_COMPLETED = "Hoàn thành";
const STATUS_PENDING = "Đang chờ xử lý";
const STATUS_INVALID = "Không hợp lệ";
/**
 * User tu huy don -> Shopee ghi "Đã hủy" (KHAC "Không hợp lệ" - do la don bi Shopee tu choi vi vi
 * pham chinh sach). Ca 2 deu dan toi cung ket qua noi bo: khong duoc tinh hoa hong (reversed).
 * Tieng Viet co 2 cach dat dau cho tu nay (hủy / huỷ) va Shopee khong cam ket giu nguyen cach viet,
 * nen chap nhan ca 2 - xem normalizeStatus().
 */
const STATUS_CANCELLED = ["Đã hủy", "Đã huỷ"];
/**
 * Don COD - user da dat nhung chua tra tien (2026-09-10, phat hien khi quet 14 bao cao that: don
 * 260908GH4GRXP4 di "Chua thanh toan" o bao cao 09/09 -> "Da huy" o bao cao 10/09). Ve ban chat
 * giong "Dang cho xu ly": don co that, chua chac chan, chua duoc tinh vao so du kha dung cua user.
 */
const STATUS_UNPAID = "Chưa thanh toán";

/** Chi dung de in canh bao khi gap gia tri la - giu dong bo voi classifyRowStatus(). */
const KNOWN_STATUS_LABELS = [STATUS_COMPLETED, STATUS_PENDING, STATUS_UNPAID, STATUS_INVALID, ...STATUS_CANCELLED];

type RowStatus = "confirmed" | "pending" | "reversed" | "unknown";

/**
 * Cot "Loại thuộc tính" (2026-10-14, bug that ve tien): Shopee phan loai TUNG DON theo shop cua san
 * pham khach click lan CUOI. "cùng một Shop" = don o dung shop do (hoa hong TRUC TIEP - ke ca mon mua kem
 * trong shop, dung loi hua o /so-tay muc "Mua them san pham khac trong cung shop"). "các Shop khác
 * nhau" = mua o shop KHAC trong cua so cookie - Shopee VAN gan Sub_id cua lan click cuoi, nen truoc
 * day don nay bi ghi tien cho user (vd 261013GNH72VWU: click link shop A ngay 11/10, 13/10 mua kinh
 * cuong luc o shop BEEBOO). Do la hoa hong GIAN TIEP cua chu bot (quyet dinh 2026-08-23).
 *
 * Do tren bao cao 14/10/2026: 179 don, 160 "cùng một Shop", 19 "các Shop khác nhau", KHONG don nao
 * lan 2 gia tri. O rong (bao cao cu / fixture khong co cot) -> TRUC TIEP nhu hanh vi truoc day.
 */
const ATTRIBUTION_DIRECT = "Đơn hàng từ cùng một Shop";
const ATTRIBUTION_INDIRECT = "Đơn hàng từ các Shop khác nhau";

type Attribution = "direct" | "indirect" | "unknown";

function classifyAttribution(raw: string): Attribution {
  const value = raw.normalize("NFC");
  if (value === "" || value === ATTRIBUTION_DIRECT.normalize("NFC")) return "direct";
  if (value === ATTRIBUTION_INDIRECT.normalize("NFC")) return "indirect";
  return "unknown";
}

/** So khop ten trang thai khong phu thuoc cach encode dau tieng Viet trong file (NFC vs NFD). */
function normalizeStatus(raw: string): string {
  return raw.normalize("NFC");
}

function classifyRowStatus(raw: string): RowStatus {
  const value = normalizeStatus(raw);
  if (value === normalizeStatus(STATUS_COMPLETED)) return "confirmed";
  if (value === normalizeStatus(STATUS_PENDING)) return "pending";
  if (value === normalizeStatus(STATUS_UNPAID)) return "pending";
  if (value === normalizeStatus(STATUS_INVALID)) return "reversed";
  if (STATUS_CANCELLED.some((s) => value === normalizeStatus(s))) return "reversed";
  return "unknown";
}

/**
 * Doc 1 cot ngay cua bao cao Shopee (dinh dang "YYYY-MM-DD HH:mm:ss", gio VN) -> chi
 * giu phan ngay. Tra null khi thieu/sai dinh dang: day la cot THONG KE, khong duoc quyen lam hong
 * viec ghi nhan hoa hong (bang tien). KHONG doan dinh dang khac ("30/09/2026" co the la dd/mm hoac
 * mm/dd tuy locale may xuat file - doan sai se lech ngay am tham ca thang).
 *
 * Ham nay phuc vu CA 2 cot ngay dang doc: "Thời Gian Đặt Hàng" (-> order_date) va "Thời gian hoàn
 * thành" (-> completed_at, 2026-10-08). Do la ly do ten ham khong con la ...OrderDate.
 *
 * Luu y ten cot: Shopee viet hoa "G"/"H" giua cau o rieng cot ngay dat ("Thời Gian Đặt Hàng") trong khi
 * 2 cot ngay ke ben viet thuong ("Thời gian hoàn thành", "Thời gian Click") - da doi chieu file
 * that, dung "sua lai cho dong nhat".
 */
export function parseShopeeReportDay(raw: string | undefined): string | null {
  const text = raw?.trim();
  if (!text) return null;

  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[ T]|$)/.exec(text);
  if (!match) return null;

  const [, year, month, day] = match;
  const monthNum = Number(month);
  const dayNum = Number(day);
  if (monthNum < 1 || monthNum > 12 || dayNum < 1 || dayNum > 31) return null;

  // Chan ngay khong ton tai that (vd 2026-02-30): dung ngay UTC de khong dinh mui gio may chay.
  const probe = new Date(`${year}-${month}-${day}T12:00:00Z`);
  if (Number.isNaN(probe.getTime()) || probe.getUTCDate() !== dayNum) return null;

  return `${year}-${month}-${day}`;
}

/**
 * Gio phut giay cua mot o thoi gian Shopee ("2026-09-30 13:07:34" -> "13:07:34"), 2026-10-10. null khi o
 * khong co gio (chi co ngay), gio sai, hoac thieu giay - KHONG doan 00:00:00: hien mot gio bia nhu that
 * la noi sai ve thoi diem khach dat don.
 */
export function parseShopeeReportTime(raw: string | undefined): string | null {
  const match = /^\d{4}-\d{2}-\d{2}[ T](\d{2}):(\d{2}):(\d{2})$/.exec(raw?.trim() ?? "");
  if (!match) return null;
  const [, hh, mm, ss] = match;
  if (Number(hh) > 23 || Number(mm) > 59 || Number(ss) > 59) return null;
  return `${hh}:${mm}:${ss}`;
}

interface ShopeeReportRow {
  orderId: string;
  /** "YYYY-MM-DD" gio VN, null khi bao cao khong co cot ngay hoac gia tri hong. */
  orderDate: string | null;
  /** "HH:mm:ss" gio VN cua cung o do (2026-10-10), null khi o chi co ngay hoac hong. */
  orderTime: string | null;
  /**
   * Ngay Shopee ghi don "Hoan thanh" = ngay giao hang, tu cot "Thời gian hoàn thành" (2026-10-08).
   * CHI dong "Hoàn thành" moi co gia tri nay - dong pending va dong huy deu de trong (da doi chieu
   * file bao cao that: 26 dong hoan thanh co, 8 dong pending va 12 dong huy khong co).
   */
  completedAt: string | null;
  productName: string;
  /** NaN khi o trong/khong phai so - mergeOrderRows bo qua CA DON (khong ghi tien 0d am tham). */
  orderAmount: number;
  /** NaN khi o trong/khong phai so - nhu orderAmount. */
  commissionAmount: number;
  /** Cot "Item id" - "" khi bao cao thieu cot. Dong khong co item_id khong dinh danh duoc mon -> khong luu chi tiet. */
  itemId: string;
  /** Cot "ID Model" - "" khi thieu. */
  modelId: string;
  /** Cot "Số lượng". */
  quantity: number;
  /**
   * Cot "Giá(₫)" = gia NIEM YET cua dong (2026-10-11). null khi bao cao khong co cot/gia tri hong.
   * Chi dung de nhan ra QUA TANG (= 0). KHONG phai "Gia tri don hang" - xem isGiftRow.
   */
  listPrice: number | null;
  /**
   * 3 cot de nhan ra don CHAM TRAN khong Xtra (2026-11-13, xem isCappedWithoutXtra). null khi bao cao
   * thieu cot/gia tri hong.
   */
  shopeeCommission: number | null;
  xtraCommission: number | null;
  /** "Tỷ lệ sản phẩm hoa hồng Shope" dang so phan tram ("7.00%" -> 7). */
  shopeeRatePercent: number | null;
  linkedProductStatus: string;
  /** Cot "Loại thuộc tính" - "" khi bao cao thieu cot. Xem classifyAttribution. */
  attribution: string;
  /** Cot "Kênh" (vd "Facebook", "Zalo") - "" khi trong/thieu cot. Chi dung cho don video (khong Sub_id). */
  channel: string;
  /** Cot "Content Type" (vd "Facebook Reels") - "" khi trong/thieu cot. */
  contentType: string;
  subId: string | null;
}

function parseOptionalNumber(raw: string | undefined): number | null {
  const text = raw?.trim();
  if (!text) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

/**
 * Dong QUA TANG = gia niem yet bang 0 (2026-10-11, chot voi chu bot). TIEU CHI LA GIA, KHONG PHAI
 * HOA HONG: do tren bao cao that, 0 dong nao co gia 0 ma van ra hoa hong, nhung co 3 mon user MUA THAT
 * (gia 241k-316k, nganh hang 0%) co hoa hong 0 - loc theo hoa hong se lam mat dung nhung mon do.
 *
 * Cot "Gia" vang/hong (listPrice null) -> KHONG coi la qua tang: sai theo huong hien nhieu hon,
 * khong bao gio an mat mot mon that.
 */
function isGiftRow(row: ShopeeReportRow): boolean {
  return row.listPrice === 0;
}

/**
 * Tran hoa hong phan SHOPEE cua MOT DON (2026-11-13): do tren 634 don bao cao that 30/09-13/11/2026,
 * 24 don co tong cot "Hoa hồng Shopee trên sản phẩm" dung bang so nay (don nhieu mon thi chia nho tung
 * dong) trong khi gia tri x % lon hon. Hoa hong Xtra cua shop khong bi tran.
 */
const SHOPEE_ORDER_COMMISSION_CAP_VND = 40_000;

/**
 * Don cham tran 40k KHONG co Xtra -> khong tru truoc % (chu bot chon 2026-11-13; don tran CO Xtra van
 * tru). Xet tren cac dong con hieu luc. Phai thay du ca 3 dieu: phan Shopee = tran, Xtra = 0, va gia tri
 * x % VUOT tran - thieu dieu cuoi thi don tinh co ra dung 40k (400k x 10%) cung bi coi la tran. Thieu
 * cot nao (bao cao cu) -> false = tru nhu thuong.
 */
function isCappedWithoutXtra(rows: readonly ShopeeReportRow[]): boolean {
  if (rows.length === 0) return false;
  let shopee = 0;
  let xtra = 0;
  let uncapped = 0;
  for (const r of rows) {
    if (r.shopeeCommission === null || r.xtraCommission === null || r.shopeeRatePercent === null) return false;
    if (!Number.isFinite(r.orderAmount)) return false;
    shopee += r.shopeeCommission;
    xtra += r.xtraCommission;
    uncapped += (r.orderAmount * r.shopeeRatePercent) / 100;
  }
  return xtra === 0 && Math.abs(shopee - SHOPEE_ORDER_COMMISSION_CAP_VND) < 1 && uncapped > shopee + 1;
}

const COL_ORDER_AMOUNT = "Giá trị đơn hàng (₫)";
const COL_COMMISSION = "Tổng hoa hồng sản phẩm(₫)";

/**
 * Cot thieu thi KHONG the ghi tien dung cho don nao (2026-11-13): thieu cot tien -> moi don loi ky thuat;
 * thieu Sub_id1 -> MOI don thanh "khong Sub_id" va chay sang bang Video cua chu bot. Tu choi ca file.
 */
const REQUIRED_COLUMNS = ["ID đơn hàng", COL_ORDER_AMOUNT, COL_COMMISSION, "Trạng thái sản phẩm liên kết", "Sub_id1"];

function parseShopeeReportRows(csvText: string): ShopeeReportRow[] {
  const rows = parseCsv(csvText);
  // File chi co header thi parseCsv tra [] - khong co don nao de ghi sai nen khong can kiem.
  if (rows.length > 0) {
    const missing = REQUIRED_COLUMNS.filter((c) => !(c in rows[0]));
    if (missing.length > 0) throw new InvalidShopeeReportError(missing);
  }
  return rows.map((row) => {
    const subIdParts = [row.Sub_id1, row.Sub_id2, row.Sub_id3, row.Sub_id4, row.Sub_id5]
      .map((p) => p?.trim())
      .filter((p): p is string => !!p);

    return {
      orderId: row["ID đơn hàng"]?.trim() ?? "",
      orderDate: parseShopeeReportDay(row["Thời Gian Đặt Hàng"]),
      orderTime: parseShopeeReportTime(row["Thời Gian Đặt Hàng"]),
      completedAt: parseShopeeReportDay(row["Thời gian hoàn thành"]),
      productName: row["Tên Item"]?.trim() ?? "",
      orderAmount: parseOptionalNumber(row[COL_ORDER_AMOUNT]) ?? NaN,
      commissionAmount: parseOptionalNumber(row[COL_COMMISSION]) ?? NaN,
      itemId: row["Item id"]?.trim() ?? "",
      modelId: row["ID Model"]?.trim() ?? "",
      quantity: Number(row["Số lượng"]),
      listPrice: parseOptionalNumber(row["Giá(₫)"]),
      shopeeCommission: parseOptionalNumber(row["Hoa hồng Shopee trên sản phẩm(₫)"]),
      xtraCommission: parseOptionalNumber(row["Hoa hồng Xtra trên sản phẩm(₫)"]),
      shopeeRatePercent: parseOptionalNumber(row["Tỷ lệ sản phẩm hoa hồng Shope"]?.replace("%", "")),
      linkedProductStatus: row["Trạng thái sản phẩm liên kết"]?.trim() ?? "",
      attribution: row["Loại thuộc tính"]?.trim() ?? "",
      channel: row["Kênh"]?.trim() ?? "",
      contentType: row["Content Type"]?.trim() ?? "",
      subId: subIdParts.length > 0 ? subIdParts.join("-") : null,
    };
  });
}

function groupRowsByOrderId(rows: ShopeeReportRow[]): Map<string, ShopeeReportRow[]> {
  const map = new Map<string, ShopeeReportRow[]>();
  for (const row of rows) {
    const existing = map.get(row.orderId);
    if (existing) {
      existing.push(row);
    } else {
      map.set(row.orderId, [row]);
    }
  }
  return map;
}

interface MergedOrder {
  orderId: string;
  /** Ngay dat SOM NHAT trong cac dong cua don - don gop nhieu san pham co the lech gio nhau. */
  orderDate: string | null;
  /** Gio cua CHINH dong dat som nhat (cung dong voi orderDate), 2026-10-10. */
  orderTime: string | null;
  /**
   * Ngay Shopee ghi don "Hoan thanh" = ngay giao hang, tu cot "Thời gian hoàn thành" (2026-10-08).
   * CHI dong "Hoàn thành" moi co gia tri nay - dong pending va dong huy deu de trong (da doi chieu
   * file bao cao that: 26 dong hoan thanh co, 8 dong pending va 12 dong huy khong co).
   */
  completedAt: string | null;
  subId: string | null;
  productName: string;
  /**
   * Chi tiet tung mon (2026-10-11), DA bo qua tang. Chi gom dong cung Sub_id voi don, co item_id.
   * Dong da huy van co mat (rowStatus 'reversed') nhung khong cong vao orderAmount/commissionAmount.
   */
  items: EntryItemInput[];
  orderAmount: number;
  commissionAmount: number;
  status: "confirmed" | "pending" | "reversed";
  /** Gia tri GOC cot "Trang thai san pham lien ket" dai dien cho don - chi dung cho canh bao/ly do. */
  rawStatusLabel: string;
  /** Truc tiep (tien cua user) hay gian tiep (tien cua chu bot) - xem classifyAttribution. */
  attribution: "direct" | "indirect";
  /** Cham tran 40k khong Xtra -> don moi khong bi tru truoc % (xem isCappedWithoutXtra). */
  cappedWithoutXtra: boolean;
  /** Cac gia tri KHAC NHAU cua cot "Kênh" trong cac dong duoc tinh, noi bang ", " - null khi khong co. */
  channel: string | null;
  /** Tuong tu cho cot "Content Type". */
  contentType: string | null;
  warnings: string[];
}

type MergeOutcome =
  | { kind: "unknown-status"; rawStatus: string }
  | { kind: "invalid-amount" }
  | { kind: "unknown-attribution"; rawValues: string[] }
  | { kind: "ok"; order: MergedOrder };

/** Ghi chu dinh kem khi huy/ghi no 1 don - dung chung cho ca 3 nhanh de admin doc log thong nhat. */
function reverseReason(rawStatusLabel: string): string {
  return `Bao cao Shopee ghi trang thai san pham lien ket = "${rawStatusLabel}"`;
}

/**
 * Gop N dong cung 1 "ID don hang" thanh 1 don. Quy tac chot voi user 2026-09-10:
 *  - Bat ky dong nao co trang thai LA -> bo qua CA DON (khong ghi mot phan, khong doan mo).
 *  - Bat ky dong nao co o gia tri/hoa hong trong hoac khong phai so -> bo qua CA DON (2026-11-13):
 *    ghi 0d thi don "Hoan thanh" vao Kha dung 0d va lan import sau KHONG sua lai duoc.
 *  - subId cua don = subId khac rong DAU TIEN. Dong nao co subId rong/khac bi LOAI khoi tong kem
 *    canh bao - giu dung quyet dinh 2026-08-23: hoa hong cua dong khong di qua link nao cua bot
 *    khong duoc gan cho user nao.
 *  - TAT CA dong deu huy -> ca don "reversed".
 *  - Nguoc lai: loai cac dong huy ra khoi tong (tra hang 1 phan), cong don "Gia tri don hang (d)" +
 *    "Tong hoa hong san pham(d)" cac dong con lai. Con dong "Dang cho xu ly" -> ca don pending;
 *    tat ca "Hoan thanh" -> confirmed (nguyen tac "chua chac chan het thi van pending").
 *  - Ten san pham = ten dong hoa hong CAO NHAT, them hau to "(+N san pham khac)" neu con nhieu dong.
 */
function mergeOrderRows(orderId: string, rows: ShopeeReportRow[]): MergeOutcome {
  const classified: Array<{ row: ShopeeReportRow; status: Exclude<RowStatus, "unknown"> }> = [];
  for (const row of rows) {
    const status = classifyRowStatus(row.linkedProductStatus);
    if (status === "unknown") return { kind: "unknown-status", rawStatus: row.linkedProductStatus };
    classified.push({ row, status });
  }
  if (rows.some((r) => !Number.isFinite(r.orderAmount) || !Number.isFinite(r.commissionAmount))) {
    return { kind: "invalid-amount" };
  }

  const warnings: string[] = [];
  const subId = rows.find((r) => r.subId)?.subId ?? null;
  const counted = classified.filter((c) => c.row.subId === subId);

  // Chi xet khi don CO Sub_id: don khong Sub_id la tien cua chu bot (bang video_commissions), khong can phan loai.
  let attribution: MergedOrder["attribution"] = "direct";
  if (subId !== null) {
    const kinds = new Set(counted.map((c) => classifyAttribution(c.row.attribution)));
    if (kinds.has("unknown") || kinds.size > 1) {
      return { kind: "unknown-attribution", rawValues: [...new Set(counted.map((c) => c.row.attribution))] };
    }
    if (kinds.has("indirect")) attribution = "indirect";
  }

  const excludedCount = classified.length - counted.length;
  if (excludedCount > 0) {
    warnings.push(
      `[${orderId}] ${excludedCount}/${classified.length} dong co Sub_id rong hoac khac Sub_id cua don ("${subId}") - da loai khoi tong, khong gan hoa hong cua dong do cho user nao.`
    );
  }

  // Ngay dat cua ca don = ngay SOM NHAT trong cac dong doc duoc (dong qua tang/mua kem co the ghi
  // gio khac). Lay tu TAT CA cac dong cua don, ke ca dong bi huy - don van duoc dat vao ngay do.
  // Gio lay tu CHINH dong do (khong tron gio dong khac). Cung ngay thi dong co gio xep truoc dong chi
  // co ngay, de khong bo mat gio khi chi mot trong cac dong co.
  const earliest =
    rows
      .filter((r): r is typeof r & { orderDate: string } => r.orderDate !== null)
      .sort((a, b) => `${a.orderDate} ${a.orderTime ?? "99:99:99"}`.localeCompare(`${b.orderDate} ${b.orderTime ?? "99:99:99"}`))[0] ??
    null;
  const orderDate = earliest?.orderDate ?? null;
  const orderTime = earliest?.orderTime ?? null;

  const active = counted.filter((c) => c.status !== "reversed");

  // Ngay giao hang cua ca don = MUON NHAT trong cac dong KHONG bi huy. Nguoc voi orderDate (lay som
  // nhat) va co chu dich: cua so tra hang cua ca don chi dong khi mon giao CUOI CUNG da het han tra.
  // Dong bi huy luon trong cot nay nen khong anh huong, nhung loc ra cho ro y.
  const completedAt =
    active
      .map((c) => c.row.completedAt)
      .filter((d): d is string => d !== null)
      .sort()
      .at(-1) ?? null;
  const status: MergedOrder["status"] =
    active.length === 0 ? "reversed" : active.some((c) => c.status === "pending") ? "pending" : "confirmed";

  // Dong bi huy khong duoc cong vao tong (tra hang 1 phan). Don huy toan bo thi khong ghi so lieu nao.
  const summed = active.length > 0 ? active : [];
  const orderAmount = summed.reduce((sum, c) => sum + c.row.orderAmount, 0);
  const commissionAmount = summed.reduce((sum, c) => sum + c.row.commissionAmount, 0);

  // Nhan "(+N san pham khac)" dem CUNG tieu chi voi khoi chi tiet tung mon (items ben duoi): bo qua tang.
  // Neu khong, hang ghi "(+2 san pham khac)" ma mo ra chi co 1 mon (2026-10-11).
  const visibleSummed = summed.filter((c) => !isGiftRow(c.row));
  const nameSource = summed.length > 0 ? summed : counted;
  const namePool = nameSource.filter((c) => !isGiftRow(c.row));
  const mainRow = [...(namePool.length > 0 ? namePool : nameSource)].sort(
    (a, b) => b.row.commissionAmount - a.row.commissionAmount
  )[0];
  let productName = mainRow?.row.productName ?? "";
  if (productName && visibleSummed.length > 1) {
    productName = `${productName} (+${visibleSummed.length - 1} sản phẩm khác)`;
  }

  // Chi tiet tung mon: dong cung Sub_id cua don (counted), bo qua tang, bo dong khong co item_id (khong
  // dinh danh duoc -> khong co khoa). Dong da huy VAN co mat voi
  // rowStatus 'reversed' (de sau nay hien "mon nay da tra") nhung khong cong vao tong cua don o tren.
  const items: EntryItemInput[] = [];
  for (const c of counted) {
    if (isGiftRow(c.row) || c.row.itemId === "") continue;
    items.push({
      itemId: c.row.itemId,
      modelId: c.row.modelId,
      productName: c.row.productName,
      quantity: Number.isFinite(c.row.quantity) ? c.row.quantity : 0,
      orderAmount: c.row.orderAmount,
      commissionAmount: c.row.commissionAmount,
      rowStatus: c.status,
    });
  }

  // Don thuong chi co 1 kenh; gap nhieu thi noi lai thay vi chon bua 1 gia tri.
  const distinctJoined = (values: string[]): string | null => {
    const unique = [...new Set(values.filter((v) => v !== ""))];
    return unique.length > 0 ? unique.join(", ") : null;
  };
  const channel = distinctJoined(counted.map((c) => c.row.channel));
  const contentType = distinctJoined(counted.map((c) => c.row.contentType));

  const labelSource = status === "reversed" ? counted : active;
  const rawStatusLabel = labelSource.find((c) => c.status === status)?.row.linkedProductStatus ?? "";

  return {
    kind: "ok",
    order: {
      orderId,
      orderDate,
      orderTime,
      completedAt,
      subId,
      productName,
      items,
      orderAmount,
      commissionAmount,
      status,
      rawStatusLabel,
      attribution,
      cappedWithoutXtra: isCappedWithoutXtra(summed.map((c) => c.row)),
      channel,
      contentType,
      warnings,
    },
  };
}

/** Bao cao Shopee luon la cua san Shopee - don gian tiep co the khong khop request nao de lay merchant. */
const SHOPEE_MERCHANT = "shopee" as const;

/**
 * So lieu ghi vao bang gian tiep/Video. Don huy KHONG co dong nao con hieu luc nen mergeOrderRows ra 0d -
 * ghi de thi tab admin hien don huy gach ngang "0d" va mat so goc de doi soat (2026-11-13). Giu so cua
 * lan ghi truoc, giong entry cua user khi bi huy. Moi tong tien deu loc `status != 'reversed'`.
 */
function amountsForUpsert(
  order: MergedOrder,
  prev: { orderAmount: number; commissionAmount: number } | null
): { orderAmount: number; commissionAmount: number } {
  if (order.status === "reversed" && prev) return { orderAmount: prev.orderAmount, commissionAmount: prev.commissionAmount };
  return { orderAmount: order.orderAmount, commissionAmount: order.commissionAmount };
}

/**
 * Xu ly 1 don hoa hong GIAN TIEP (2026-10-14). Tra `true` = da ghi vao bang gian tiep, caller bo qua
 * duong ghi cho user; `false` = don DA CO entry cua user trong DB -> caller chay duong cu y nhu truoc.
 *
 * Quyet dinh cua chu bot 2026-10-14: CHI CHAN DON MOI. Don da co trong DB giu nguyen cho user o moi trang
 * thai (ke ca "Cho xac nhan") - KHONG tu huy, KHONG chuyen sang bang gian tiep. Dung "sua" thanh huy entry
 * pending: phuong an do da duoc trinh bay va chu bot tu choi.
 */
function applyIndirectOrder(
  ledgerStore: LedgerStore,
  order: MergedOrder,
  subId: string,
  requestEntry: { platform: Platform; userId: string; merchant: MerchantId | null } | null,
  recordOrderConfig: RecordOrderConfig,
  result: ShopeeReportImportResult
): boolean {
  const merchant = requestEntry?.merchant ?? SHOPEE_MERCHANT;
  const orderId = order.orderId;
  const existing = ledgerStore.getEntryByOrderId(merchant, orderId);

  if (existing) {
    // Entry da huy khong liet ke: khong con tien nao cua user de admin phai biet.
    if (existing.status !== "reversed") result.indirectKeptForUser.push(orderId);
    return false;
  }

  // Don gian tiep chua tung thay ma da huy ngay tu dau: bo qua im lang, giong don truc tiep (reversed-unseen).
  const prev = ledgerStore.getIndirectCommission(merchant, orderId);
  if (order.status === "reversed" && !prev) return true;
  const amounts = amountsForUpsert(order, prev);

  ledgerStore.upsertIndirectCommission({
    merchant,
    orderId,
    subId,
    platform: requestEntry?.platform ?? null,
    userId: requestEntry?.userId ?? null,
    productName: order.productName || null,
    ...amounts,
    status: order.status,
    orderDate: order.orderDate,
    orderTime: order.orderTime,
    completedAt: order.completedAt,
    taxPercent: recordOrderConfig.taxPercent,
  });
  result.indirectCount += 1;
  return true;
}

/**
 * Ghi 1 don KHONG co Sub_id vao bang video_commissions (2026-11-08, yeu cau chu bot - truoc do chi dem
 * skippedNoSubId roi bo). Quyet dinh 2026-08-23 giu nguyen: tien nay KHONG gan cho user nao, la cua chu bot;
 * chi khac la gio duoc LUU de xem o tab "Video Affiliate". Chu bot chon ghi MOI don khong Sub_id (ca Kênh =
 * Zalo, thuong la khach bam link bot roi mua kem) va KHONG cong vao /admin/dashboard.
 *
 * Don khong Sub_id ma lai da co entry cua user (ghi tay bang subId cua user khac) -> giu nguyen entry do,
 * khong ghi trung sang bang video, ma don vao `keptForUser` (caller gom thanh 1 dong canh bao - bao cao
 * liet ke lai lich su nen ca nay lap lai moi ngay). Don chua tung thay ma da huy -> bo qua im lang.
 */
function applyVideoOrder(
  ledgerStore: LedgerStore,
  order: MergedOrder,
  recordOrderConfig: RecordOrderConfig,
  result: ShopeeReportImportResult,
  keptForUser: string[]
): void {
  const orderId = order.orderId;
  if (ledgerStore.getEntryByOrderId(SHOPEE_MERCHANT, orderId)) {
    keptForUser.push(orderId);
    return;
  }
  const prev = ledgerStore.getVideoCommission(SHOPEE_MERCHANT, orderId);
  if (order.status === "reversed" && !prev) return;

  ledgerStore.upsertVideoCommission({
    merchant: SHOPEE_MERCHANT,
    orderId,
    channel: order.channel,
    contentType: order.contentType,
    productName: order.productName || null,
    ...amountsForUpsert(order, prev),
    status: order.status,
    orderDate: order.orderDate,
    orderTime: order.orderTime,
    completedAt: order.completedAt,
    taxPercent: recordOrderConfig.taxPercent,
  });
  result.videoCount += 1;
}

export function importShopeeReport(
  logStore: LogStore,
  ledgerStore: LedgerStore,
  config: ShopeeReportImportConfig,
  csvText: string
): ShopeeReportImportResult {
  const rows = parseShopeeReportRows(csvText);
  const grouped = groupRowsByOrderId(rows);

  const result: ShopeeReportImportResult = {
    ordersScanned: grouped.size,
    confirmedNew: 0,
    confirmedDuplicate: 0,
    pendingNew: 0,
    pendingUpdated: 0,
    reversedCount: 0,
    mergedMultiItem: 0,
    videoCount: 0,
    skippedSubIdNotFound: 0,
    skippedUnknownStatus: 0,
    skippedUnknownAttribution: 0,
    indirectCount: 0,
    indirectKeptForUser: [],
    errors: [],
    confirmedByUser: [],
    pendingNewByUser: [],
    newOrderIds: [],
    statusTransitions: [],
    heldCount: 0,
    smallHoldDeferred: 0,
    debtCreatedCount: 0,
    debtsByUser: [],
    cancelledWithdrawals: [],
    cancellations: { fromPending: [], fromAvailable: [], fromWithdrawalPending: [], fromPaid: [] },
  };

  const confirmedRows: OrderRowResult[] = [];
  const pendingNewByUser = new Map<string, { platform: Platform; userId: string; count: number }>();
  const { recordOrderConfig } = config;
  // MOT ngay cho ca file: import chay qua nua dem thi cac don trong cung file khong bi ghi 2 ngay khac nhau.
  const importDay = todayVnIso();
  // Chup "don dang cho rut" TRUOC vong ghi - xem importCancellations.ts.
  const cancellationTracker = createImportCancellationTracker(ledgerStore);
  // 3 loai ca LAP LAI moi lan import (bao cao liet ke lai ca lich su) - gom thanh 1 dong/loai o cuoi ham
  // thay vi 1 dong/don/ngay, giong indirectKeptForUser.
  const videoKeptForUser: string[] = [];
  const confirmedButReversed: string[] = [];
  const confirmedAmountChanged: string[] = [];

  // Ghi theo thoi gian DAT tang dan (2026-12-04, "don dau tien hoan X%" - xem LedgerStore.resolveOrderShares):
  // Shopee xuat file MOI NHAT len dau (do tren file that 13/11: 839/839 cap dong lien nhau giam dan), giu thu
  // tu file thi don dat MUON nhat cua user moi lai duoc uu dai. Sap MOT lan trong bo nho (~0,3ms/630 don),
  // khong doc lai file, khong them truy van. Khong "dao nguoc file" vi thu tu xuat file khong phai cam ket cua
  // Shopee. Sort on dinh: don cung thoi diem giu thu tu file. Cac don doc lap nhau nen tien khong doi.
  const orderSortKey = (group: ShopeeReportRow[]): string => {
    let min = "9999-99-99";
    for (const r of group) {
      if (!r.orderDate) continue;
      const key = `${r.orderDate} ${r.orderTime ?? "99:99:99"}`;
      if (key < min) min = key;
    }
    return min;
  };
  const orderedGroups = [...grouped]
    .map(([orderId, group]) => ({ orderId, group, key: orderSortKey(group) }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

  for (const { orderId, group } of orderedGroups) {
    const merged = mergeOrderRows(orderId, group);
    if (merged.kind === "unknown-status") {
      result.skippedUnknownStatus += 1;
      result.errors.push(
        `[${orderId}] Gia tri cot "Trang thai san pham lien ket" la "${merged.rawStatus}" - khong khop gia tri nao da biet (${KNOWN_STATUS_LABELS.map((s) => `"${s}"`).join(", ")}), bo qua ca don de tranh doan sai.`
      );
      continue;
    }
    if (merged.kind === "unknown-attribution") {
      result.skippedUnknownAttribution += 1;
      result.errors.push(
        `[${orderId}] Cot "Loại thuộc tính" = ${merged.rawValues.map((v) => `"${v}"`).join(" + ")} - khong phai mot trong "${ATTRIBUTION_DIRECT}" / "${ATTRIBUTION_INDIRECT}", bo qua ca don de khong doan sai tien cua ai.`
      );
      continue;
    }
    if (merged.kind === "invalid-amount") {
      result.errors.push(
        `[${orderId}] O "${COL_ORDER_AMOUNT}" hoac "${COL_COMMISSION}" trong / khong phai so - bo qua ca don, khong ghi tien de tranh ghi sai (vd 0d).`
      );
      continue;
    }

    const order = merged.order;
    result.errors.push(...order.warnings);

    const targetStatus = order.status;
    const subId = order.subId;
    // Chi dem don thuc su duoc ghi vao dau do (user/gian tiep/Video), khong dem don bi bo qua.
    const countMerged = () => {
      if (group.length > 1) result.mergedMultiItem += 1;
    };

    if (!subId) {
      countMerged();
      applyVideoOrder(ledgerStore, order, recordOrderConfig, result, videoKeptForUser);
      continue;
    }

    const requestEntry = logStore.findBySubId(subId);

    if (order.attribution === "indirect" && applyIndirectOrder(ledgerStore, order, subId, requestEntry, recordOrderConfig, result)) {
      countMerged();
      continue;
    }

    if (!requestEntry || !requestEntry.merchant) {
      result.skippedSubIdNotFound += 1;
      continue;
    }
    countMerged();

    // Don DA Kha dung/da tra ma Shopee bao so KHAC (vd khach tra 1 mon sau khi hoan thanh): orderStatusApply
    // coi la trung lap va bo qua - KHONG tu sua tien (cham co che no/rut tien), chi bao admin. So sanh SAU
    // khi tru truoc theo % da chot cua don. Don admin sua tay da biet la lech nen bo qua. Don bi bao huy di
    // duong thu hoi rieng.
    const existing = ledgerStore.getEntryByOrderId(requestEntry.merchant, orderId);
    if (
      existing &&
      (existing.status === "confirmed" || existing.status === "paid") &&
      targetStatus !== "reversed" &&
      existing.commissionOverriddenAt === null
    ) {
      const reported = applyPreDeduct(order.commissionAmount, existing.preDeductPercent ?? 0);
      if (Math.abs(reported - existing.commissionAmount) > 0.5) {
        confirmedAmountChanged.push(`${orderId} (da ghi ${formatVnd(existing.commissionAmount)}, bao cao moi ${formatVnd(reported)})`);
      }
    }

    // Phan ap trang thai vao ledger dung CHUNG voi moi nguon don khac - xem orderStatusApply.ts.
    // Shopee chi con lai: gop dong, phan loai nhan tieng Viet, va map outcome ve result cu.
    const outcomes = applyOrderStatusToLedger(
      ledgerStore,
      {
        orderId,
        targetStatus,
        subId,
        requestEntry: { platform: requestEntry.platform, userId: requestEntry.userId, merchant: requestEntry.merchant },
        orderAmount: order.orderAmount,
        commissionAmount: order.commissionAmount,
        productName: order.productName || null,
        orderDate: order.orderDate,
        orderTime: order.orderTime,
        completedAt: order.completedAt,
        reverseReason: reverseReason(order.rawStatusLabel),
        notes: {
          confirmed: "Nhap tu bao cao Shopee (file CSV admin upload)",
          pending: "Nhap tu bao cao Shopee - dang cho xu ly",
        },
        sourceLabel: "Shopee",
        skipPreDeduct: order.cappedWithoutXtra,
      },
      recordOrderConfig,
      importDay
    );
    cancellationTracker.observe(requestEntry.merchant, orderId, outcomes);

    // Chi tiet tung san pham (2026-10-11) - thuan HIEN THI, nen o DAY chu KHONG nam trong
    // orderStatusApply.ts: module do la duong quyet dinh tien dung chung voi TikTok (huy, ghi no, huy
    // yeu cau rut). Chi ghi khi don that su co entry (don bi bo qua vi trang thai la / loi thi khong
    // co). Loi o day KHONG duoc chan viec ghi tien phia tren - chi vao danh sach canh bao.
    if (ledgerStore.getEntryByOrderId(requestEntry.merchant, orderId)) {
      try {
        ledgerStore.replaceEntryItems(requestEntry.merchant, orderId, order.items);
      } catch (err) {
        result.errors.push(`[${orderId}] Khong luu duoc chi tiet san pham: ${(err as Error).message}`);
      }
    }

    for (const o of outcomes) {
      switch (o.kind) {
        case "confirmed-duplicate":
          result.confirmedDuplicate += 1;
          break;
        case "warning":
        case "error":
          result.errors.push(o.message);
          break;
        case "confirmed-but-entry-reversed":
          confirmedButReversed.push(orderId);
          break;
        case "small-hold-deferred":
          // Don VAN nam trong newOrderIds khi vua duoc ghi moi: no that su vao ledger.
          if (o.newOrder) result.newOrderIds.push(orderId);
          result.smallHoldDeferred += 1;
          break;
        case "confirmed-new":
          if (o.newOrder) result.newOrderIds.push(orderId);
          if (o.wasPending) result.statusTransitions.push({ orderId, from: "pending", to: "confirmed" });
          result.confirmedNew += 1;
          if (o.held) result.heldCount += 1;
          confirmedRows.push({
            line: 0,
            subId,
            orderId,
            ok: true,
            detail: "shopee-report-import",
            platform: o.entry.platform,
            userId: o.entry.userId,
            userShareAmount: o.entry.userShareAmount,
            productName: o.entry.productName,
          });
          break;
        case "pending-new": {
          result.pendingNew += 1;
          result.newOrderIds.push(orderId);
          const key = `${requestEntry.platform}:${requestEntry.userId}`;
          const bucket = pendingNewByUser.get(key);
          if (bucket) bucket.count += 1;
          else pendingNewByUser.set(key, { platform: requestEntry.platform, userId: requestEntry.userId, count: 1 });
          break;
        }
        case "pending-updated":
          result.pendingUpdated += 1;
          break;
        case "reversed":
          result.reversedCount += 1;
          result.statusTransitions.push({ orderId, from: o.from, to: "reversed" });
          break;
        case "reversed-unseen":
          break;
        case "debt-created":
          result.debtCreatedCount += 1;
          result.debtsByUser.push({ platform: o.platform, userId: o.userId, orderId: o.orderId, amount: o.amount });
          break;
        case "withdrawal-cancelled":
          result.cancelledWithdrawals.push({
            platform: o.platform,
            userId: o.userId,
            withdrawalId: o.withdrawalId,
            amount: o.amount,
            orderId: o.orderId,
          });
          break;
      }
    }
  }

  if (confirmedAmountChanged.length > 0) {
    result.errors.push(
      `Don da Kha dung/da tra nhung bao cao Shopee bao hoa hong KHAC so da ghi - he thong KHONG tu sua tien, admin kiem tra tay (${confirmedAmountChanged.length} don): ${confirmedAmountChanged.join("; ")}`
    );
  }
  if (confirmedButReversed.length > 0) {
    result.errors.push(
      `Bao cao Shopee ghi "Hoan thanh" nhung entry noi bo da huy - khong tu dong ghi de, admin kiem tra tay (${confirmedButReversed.length} don): ${confirmedButReversed.join(", ")}`
    );
  }
  if (videoKeptForUser.length > 0) {
    result.errors.push(
      `Don khong co Sub_id nhung da co entry cua user - giu nguyen, khong ghi vao Video Affiliate (${videoKeptForUser.length} don): ${videoKeptForUser.join(", ")}`
    );
  }

  result.confirmedByUser = summarizeOrderResultsByUser(confirmedRows);
  result.pendingNewByUser = [...pendingNewByUser.values()];
  result.cancellations = cancellationTracker.summary;
  return result;
}
