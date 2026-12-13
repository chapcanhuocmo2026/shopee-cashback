import type { ProductCommission } from "./commissionLookup.js";

/**
 * San pham goi y tren dashboard user (2026-11-04) - xem docs/superpowers/specs/2026-11-04-san-pham-goi-y-design.md
 * va .claude/rules/san-pham-goi-y.md. File nay THUAN (khong DB, khong mang): kieu du lieu + luat hien thi.
 *
 * KHONG thuoc duong tien: so hoa hong o day chi de hien tren the, khong tham gia phep chia nao.
 */

/** Moi san pham chi duoc tra lai sau 8 gio - mo trang KHONG BAO GIO goi addlivetag (quyet dinh chu bot). */
export const CATALOG_REFRESH_INTERVAL_MS = 8 * 60 * 60 * 1000;
/**
 * Tra loi LIEN TIEP bao nhieu lan thi tu an khoi user. API khong phan biet duoc "addlivetag dang loi" voi
 * "san pham da bi go" (ca hai deu ra null), 3 lan x 8 gio ~ 1 ngay la du chac khong phai loi tam thoi.
 */
export const CATALOG_MAX_FAILS = 3;
/** Tra lan luot tung link (moi link toi 5s) nen chan so link/lan de request cua admin khong treo qua lau. */
export const CATALOG_IMPORT_MAX_LINKS = 20;

/** Phan so lieu lay tu addlivetag - thay MOI lan lam moi thanh cong. */
export interface CatalogSnapshot {
  productName: string;
  imageUrl: string | null;
  /** Gia niem yet, khong phai gia sau voucher. */
  price: number;
  sales: number | null;
  rating: number | null;
  shopName: string | null;
  /**
   * Hoa hong GOC (chua thue/phi/chia %), lay THANG field `commission` cua API - da ap tran.
   * TUYET DOI khong tinh lai bang ratePercent x price (don cham tran se hua gap nhieu lan so that).
   */
  commissionAmount: number;
  ratePercent: number;
  isCapped: boolean;
}

export interface CatalogProduct extends CatalogSnapshot {
  id: number;
  itemId: string;
  shopId: string | null;
  /** Link san pham goc da chuan hoa - dich cua the tren trang admin, origin_link cua link affiliate. */
  originUrl: string;
  /** Cong tac cua admin. */
  isActive: boolean;
  sortOrder: number;
  /** So lan tra loi LIEN TIEP; ve 0 khi co mot lan thanh cong. */
  failCount: number;
  lastError: string | null;
  /** Lan TRA gan nhat (ke ca loi) - moc tinh 8 gio, de san pham dang loi khong bi tra lien tuc. */
  checkedAt: string;
  /** Lan co SO LIEU MOI gan nhat - hien cho admin biet so dang hien la cua luc nao. */
  refreshedAt: string;
  createdAt: string;
}

export type CatalogProductState = "visible" | "hidden_by_admin" | "auto_no_commission" | "auto_failing";

/** Xet theo THU TU: admin da an thi nhan la "Da an" bat ke ly do khac. */
export function catalogProductState(product: CatalogProduct): CatalogProductState {
  if (!product.isActive) return "hidden_by_admin";
  if (product.commissionAmount <= 0) return "auto_no_commission";
  if (product.failCount >= CATALOG_MAX_FAILS) return "auto_failing";
  return "visible";
}

/** Cho DUY NHAT quyet dinh user co thay san pham hay khong (dashboard, route bam the, tab xem truoc). */
export function isCatalogProductVisible(product: CatalogProduct): boolean {
  return catalogProductState(product) === "visible";
}

/**
 * Ket qua lookup -> snapshot. `null` khi khong tra duoc HOAC thieu ten (the khong ten thi khong hien duoc).
 * `commissionAmount = 0` duoc GIU NGUYEN: do la cau tra loi that "shop chua bat hoa hong" (lookup da ep
 * goi lai nguon truoc khi tin so 0), caller dung no de tu an san pham.
 */
export function snapshotFromLookup(found: ProductCommission | null): CatalogSnapshot | null {
  if (!found || found.productName === null) return null;
  return {
    productName: found.productName,
    imageUrl: found.imageUrl,
    price: found.price,
    sales: found.sales,
    rating: found.rating,
    shopName: found.shopName,
    commissionAmount: found.commissionAmount,
    ratePercent: found.ratePercent,
    isCapped: found.isCapped,
  };
}
