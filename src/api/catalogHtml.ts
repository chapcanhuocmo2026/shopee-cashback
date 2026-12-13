import type { CatalogProduct } from "../core/catalog.js";
import { escapeHtml, formatVnd } from "./htmlHelpers.js";

/**
 * Luoi the "San pham goi y" (2026-11-04) - DUNG CHUNG cho dashboard user (/d/:token) va tab "Xem nhu user"
 * cua /admin/san-pham, de admin thay dung cai user thay. Xem docs/superpowers/specs/2026-11-04-san-pham-goi-y-design.md
 * muc 7. CSS tu chua mau (khong dua vao bien :root cua dashboard) vi trang admin khong co cac bien do.
 */

/**
 * Dong phu duoi tieu de - cau chu cua chu bot (2026-11-04), dung CHUNG cho dashboard va tab xem truoc cua admin.
 * Thay cau ban dau "Hoa hong goc cua san, chua tru thue..." theo yeu cau chu bot.
 */
export const CATALOG_SUBTITLE =
  "Các sản phẩm có hoa hồng cao, lượt bán nhiều và được đánh giá tốt. Click vào sản phẩm và mua bạn sẽ được ghi nhận hoa hồng, không cần thao tác tạo link";

/**
 * So the hien san o tab "SP hoan cao" cua dashboard; nut "Xem them" mo them tung dot cung so nay (2026-11-15, chu
 * bot: 20 thay cho 6 - khoi gio la mot tab rieng, khong con chen duoi danh sach don).
 */
export const CATALOG_INITIAL_VISIBLE = 20;

const NUMBER_1 = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 1 });
const NUMBER_2 = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 2 });

/**
 * Anh thu nho: anh goc ~176KB, them hau to `_tn` vao URL cf.shopee.vn/file/<hash> duoc ban ~23KB (do that
 * 2026-11-04) - 6-12 the tren mang di dong thi khac biet rat lon. URL khong phai https thi bo han (khong cho
 * `javascript:`/http lot vao thuoc tinh src).
 */
export function catalogThumbnailUrl(url: string | null): string | null {
  if (!url || !url.startsWith("https://")) return null;
  if (/^https:\/\/cf\.shopee\.vn\/file\/[A-Za-z0-9_-]+$/.test(url) && !url.endsWith("_tn")) return `${url}_tn`;
  return url;
}

/** "Da ban" kieu Shopee. Lam tron XUONG de khong bao gio noi nhieu hon so that (999.999 -> "999,9k" chu khong "1tr"). */
export function formatSoldCount(n: number): string {
  if (n < 1000) return String(Math.round(n));
  if (n < 1_000_000) return `${NUMBER_1.format(Math.floor(n / 100) / 10)}k`;
  return `${NUMBER_1.format(Math.floor(n / 100_000) / 10)}tr`;
}

export function formatRatePercent(rate: number): string {
  return NUMBER_2.format(rate);
}

function metaLine(product: CatalogProduct): string {
  const parts: string[] = [];
  if (product.rating !== null && product.rating > 0) parts.push(`★ ${NUMBER_1.format(product.rating)}`);
  if (product.sales !== null && product.sales > 0) parts.push(`Đã bán ${formatSoldCount(product.sales)}`);
  return parts.length > 0 ? `<div class="cat-meta">${parts.join(" · ")}</div>` : "";
}

function card(product: CatalogProduct, href: string, newTab: boolean): string {
  const thumb = catalogThumbnailUrl(product.imageUrl);
  const image = thumb
    ? `<img src="${escapeHtml(thumb)}" alt="" loading="lazy" width="300" height="300">`
    : `<span class="cat-img-empty" aria-hidden="true">🛍️</span>`;
  const target = newTab ? ` target="_blank" rel="noopener nofollow"` : ` rel="nofollow"`;
  // So tien = commissionAmount (field `commission` cua API, da ap tran). KHONG tinh lai tu % x gia.
  return `<a class="cat-card" data-cat-card href="${escapeHtml(href)}"${target}>
  <div class="cat-img">${image}</div>
  <div class="cat-body">
    <div class="cat-name">${escapeHtml(product.productName)}</div>
    <div class="cat-price">${formatVnd(product.price)}</div>
    <div class="cat-comm"><span>HH ${formatRatePercent(product.ratePercent)}%</span><span class="cat-comm-amt">≈ ${formatVnd(product.commissionAmount)}</span></div>
    ${metaLine(product)}
  </div>
</a>`;
}

export function renderCatalogGrid(
  products: CatalogProduct[],
  opts: { hrefFor: (product: CatalogProduct) => string; newTab: boolean; gridId?: string }
): string {
  const id = opts.gridId ? ` id="${opts.gridId}"` : "";
  return `<div class="cat-grid"${id}>
${products.map((p) => card(p, opts.hrefFor(p), opts.newTab)).join("\n")}
</div>`;
}

/** Khoi tren dashboard user. Chuoi rong khi khong co san pham nao hien duoc - khong de lai tieu de trong. */
export function renderCatalogSection(
  products: CatalogProduct[],
  token: string,
  opts: { showTitle?: boolean } = {}
): string {
  if (products.length === 0) return "";
  const base = `/d/${encodeURIComponent(token)}/sp/`;
  const more =
    products.length > CATALOG_INITIAL_VISIBLE
      ? `<button type="button" id="cat-more" class="cat-more" style="display:none">Xem thêm</button>`
      : "";
  return `<section id="san-pham" class="cat-scope cat-section">
  ${opts.showTitle === false ? "" : `<h2 class="cat-h2">🛍️ Sản phẩm gợi ý</h2>\n  `}<p class="cat-sub">${CATALOG_SUBTITLE}</p>
  ${renderCatalogGrid(products, { hrefFor: (p) => `${base}${p.id}`, newTab: false, gridId: "cat-grid" })}
  ${more}
</section>
${more ? `<script>${CATALOG_MORE_SCRIPT}</script>` : ""}`;
}

/**
 * "Xem them" (ES5 cho webview cu trong Zalo). Khong JS thi moi the deu hien va nut van an (style inline) -
 * nen JS chi co the THU GON danh sach, khong bao gio lam mat the. An bang style.display chu khong dua vao
 * thuoc tinh hidden.
 */
export const CATALOG_MORE_SCRIPT = `(function(){
  var grid = document.getElementById('cat-grid');
  var btn = document.getElementById('cat-more');
  if (!grid || !btn) return;
  var cards = grid.querySelectorAll('[data-cat-card]');
  var shown = ${CATALOG_INITIAL_VISIBLE};
  function apply() {
    for (var i = 0; i < cards.length; i++) cards[i].style.display = i < shown ? '' : 'none';
    btn.style.display = shown < cards.length ? '' : 'none';
  }
  btn.addEventListener('click', function () { shown += ${CATALOG_INITIAL_VISIBLE}; apply(); });
  apply();
})();`;

/**
 * Moi selector nam duoi `.cat-scope`. Luoi 2 cot tren dien thoai (khung 390px), 3 cot tu 561px, 4 cot tu 861px -
 * cung 2 moc 560/860 cua cac trang user khac.
 */
export const CATALOG_CSS = `
  .cat-section { margin-top: 1.75rem; }
  .cat-scope .cat-h2 { margin: 0; font-size: 1.125rem; font-weight: 700; color: #fff; }
  .cat-scope .cat-sub { margin: 0.25rem 0 0.875rem; font-size: 0.75rem; color: oklch(0.74 0.015 280); }
  .cat-scope .cat-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.625rem; }
  @media (min-width: 561px) { .cat-scope .cat-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.875rem; } }
  @media (min-width: 861px) { .cat-scope .cat-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
  .cat-scope .cat-card {
    display: flex; flex-direction: column; min-width: 0; overflow: hidden; text-decoration: none; color: inherit;
    background: oklch(0.27 0.035 290 / 0.55); border: 1px solid oklch(1 0 0 / 0.12); border-radius: 14px;
    transition: border-color .15s ease, transform .15s ease;
  }
  .cat-scope .cat-card:hover { border-color: oklch(1 0 0 / 0.3); transform: translateY(-2px); }
  .cat-scope .cat-img { aspect-ratio: 1 / 1; background: #fff; display: flex; align-items: center; justify-content: center; }
  .cat-scope .cat-img img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .cat-scope .cat-img-empty { font-size: 2rem; opacity: .5; }
  .cat-scope .cat-body { padding: 0.5rem 0.625rem 0.625rem; display: flex; flex-direction: column; gap: 0.25rem; }
  .cat-scope .cat-name {
    font-size: 0.8125rem; line-height: 1.3; color: oklch(0.95 0.01 280); min-height: 2.6em;
    display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; word-break: break-word;
  }
  .cat-scope .cat-price { font-size: 1rem; font-weight: 800; color: #ff7a45; }
  .cat-scope .cat-comm { display: flex; justify-content: space-between; align-items: baseline; gap: 0.25rem; font-size: 0.75rem; color: oklch(0.86 0.01 280); }
  .cat-scope .cat-comm-amt { font-weight: 700; color: oklch(0.8 0.15 150); white-space: nowrap; }
  .cat-scope .cat-meta { font-size: 0.6875rem; color: oklch(0.7 0.015 280); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .cat-scope .cat-more {
    display: block; margin: 0.875rem auto 0; padding: 0.5rem 1.5rem; font: inherit; font-size: 0.8125rem; font-weight: 600;
    color: #fff; background: oklch(1 0 0 / 0.08); border: 1px solid oklch(1 0 0 / 0.18); border-radius: 999px; cursor: pointer;
  }
`;
