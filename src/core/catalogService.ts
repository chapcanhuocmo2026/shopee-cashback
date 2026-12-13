import {
  CATALOG_IMPORT_MAX_LINKS,
  CATALOG_REFRESH_INTERVAL_MS,
  snapshotFromLookup,
  type CatalogProduct,
} from "./catalog.js";
import type { CommissionLookup } from "./commissionLookup.js";
import { AppError } from "./errors.js";
import type { LedgerStore } from "./ledgerStore.js";
import { parseProductLink } from "./linkValidator.js";
import type { ParsedProductLink } from "./types.js";

/**
 * Nhap link + lam moi San pham goi y (2026-11-04). Xem docs/superpowers/specs/2026-11-04-san-pham-goi-y-design.md
 * muc 5. Khong biet gi ve express; lookup va parser duoc tiem de test khong goi mang.
 *
 * Moi lan tra deu LAN LUOT (khong song song): so san pham nho, va ban song song de vuot han muc addlivetag.
 */

export type CatalogImportOutcome = "added" | "duplicate" | "invalid" | "no_commission" | "lookup_failed" | "over_limit";

export interface CatalogImportLineResult {
  /** Dong admin dan vao (da cat khoang trang). */
  input: string;
  outcome: CatalogImportOutcome;
  message: string;
  productName: string | null;
}

export interface CatalogServiceDeps {
  store: LedgerStore;
  lookup: CommissionLookup;
  parseLink?: (url: string) => Promise<ParsedProductLink>;
  now?: () => Date;
}

const MESSAGES: Record<Exclude<CatalogImportOutcome, "invalid">, string> = {
  added: "Đã thêm",
  duplicate: "Sản phẩm này đã có trong danh sách",
  no_commission: "Shop chưa bật hoa hồng cho sản phẩm này",
  lookup_failed: "Chưa tra được thông tin sản phẩm, thử lại sau",
  over_limit: `Quá ${CATALOG_IMPORT_MAX_LINKS} link mỗi lần, hãy dán phần còn lại ở lần sau`,
};

const REFRESH_FAILED_MESSAGE = "Không tra được (API lỗi hoặc sản phẩm đã bị gỡ)";

function result(
  input: string,
  outcome: CatalogImportOutcome,
  message?: string,
  productName: string | null = null
): CatalogImportLineResult {
  return {
    input,
    outcome,
    message: message ?? MESSAGES[outcome as Exclude<CatalogImportOutcome, "invalid">],
    productName,
  };
}

export class CatalogService {
  private readonly parseLink: (url: string) => Promise<ParsedProductLink>;
  private readonly now: () => Date;
  private running = false;

  constructor(private readonly deps: CatalogServiceDeps) {
    this.parseLink = deps.parseLink ?? parseProductLink;
    this.now = deps.now ?? (() => new Date());
  }

  /** Trang admin hien "Dang lam moi..." khi true. */
  isRefreshing(): boolean {
    return this.running;
  }

  async importLinks(text: string): Promise<CatalogImportLineResult[]> {
    const lines = text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== "");
    const results: CatalogImportLineResult[] = [];
    // Trung trong CUNG lan dan: dong sau phai bao "da co" thay vi tra lai lan nua.
    const seen = new Set<string>();
    for (const [index, input] of lines.entries()) {
      // Dong vuot gioi han van co ket qua rieng, khong bi bo im lang - admin can biet dong nao chua duoc them.
      if (index >= CATALOG_IMPORT_MAX_LINKS) {
        results.push(result(input, "over_limit"));
        continue;
      }
      results.push(await this.importOne(input, seen));
    }
    return results;
  }

  private async importOne(input: string, seen: Set<string>): Promise<CatalogImportLineResult> {
    let parsed: ParsedProductLink;
    try {
      parsed = await this.parseLink(input);
    } catch (err) {
      const message = err instanceof AppError ? err.userMessage : "Link không hợp lệ";
      return result(input, "invalid", message);
    }
    if (parsed.merchant !== "shopee") return result(input, "invalid", "Chỉ hỗ trợ link sản phẩm Shopee");
    const itemId = parsed.itemId;
    if (!itemId) return result(input, "invalid", "Link này không phải trang sản phẩm (không có mã sản phẩm)");
    if (seen.has(itemId) || this.deps.store.hasCatalogItem(itemId)) return result(input, "duplicate");
    seen.add(itemId);

    // Link bi tu choi thi KHONG luu - khong de the thieu ten/anh nam tren dashboard user.
    const snapshot = snapshotFromLookup(await this.deps.lookup.lookup(itemId));
    if (snapshot === null) return result(input, "lookup_failed");
    if (snapshot.commissionAmount <= 0) return result(input, "no_commission", undefined, snapshot.productName);

    // Cung dang origin_link gon ma ShopeeAffiliateProvider dung - the admin va link affiliate tro cung 1 trang.
    const originUrl = parsed.shopId ? `https://shopee.vn/product/${parsed.shopId}/${itemId}` : parsed.canonicalUrl;
    const saved = this.deps.store.addCatalogProduct({
      itemId,
      shopId: parsed.shopId,
      originUrl,
      snapshot,
      now: this.now().toISOString(),
    });
    if (saved === null) return result(input, "duplicate");
    return result(input, "added", undefined, saved.productName);
  }

  /** Bo hen gio goi moi 30 phut: chi tra san pham da qua 8 gio ke tu lan tra truoc. KHONG BAO GIO reject. */
  async refreshDue(): Promise<void> {
    const cutoff = new Date(this.now().getTime() - CATALOG_REFRESH_INTERVAL_MS).toISOString();
    await this.refresh(() => this.deps.store.listCatalogProductsCheckedBefore(cutoff));
  }

  /** Nut "Lam moi ngay" cua admin: tra lai TAT CA bat ke moc gio. KHONG BAO GIO reject. */
  async refreshAll(): Promise<void> {
    await this.refresh(() => this.deps.store.listCatalogProducts());
  }

  /**
   * Co `running` bat TRUOC await dau tien: lan goi thu hai (bo hen gio trung luc admin bam nut) tra ve ngay
   * thay vi tra chong len, vua ton han muc vua ghi de ket qua cua nhau.
   */
  private async refresh(load: () => CatalogProduct[]): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (const product of load()) {
        try {
          const snapshot = snapshotFromLookup(await this.deps.lookup.lookup(product.itemId));
          this.deps.store.recordCatalogRefresh(
            product.id,
            snapshot,
            snapshot ? null : REFRESH_FAILED_MESSAGE,
            this.now().toISOString()
          );
        } catch (err) {
          // Lookup khong bao gio throw; loi o day den tu store - log roi lam tiep san pham khac.
          console.warn(`[catalog] lam moi san pham ${product.itemId} that bai:`, err);
        }
      }
    } catch (err) {
      console.warn("[catalog] khong doc duoc danh sach san pham de lam moi:", err);
    } finally {
      this.running = false;
    }
  }
}
