import {
  CATALOG_IMPORT_MAX_LINKS,
  CATALOG_MAX_FAILS,
  catalogProductState,
  isCatalogProductVisible,
  type CatalogProduct,
  type CatalogProductState,
} from "../core/catalog.js";
import type { CatalogImportLineResult, CatalogImportOutcome } from "../core/catalogService.js";
import { FIELD_CLASS, SETTINGS_TAB_BTN_CLASS, icon } from "./adminHtml.js";
import { BTN_DANGER, BTN_PRIMARY, BTN_SECONDARY } from "./adminTipsHtml.js";
import { CATALOG_CSS, CATALOG_SUBTITLE, catalogThumbnailUrl, formatRatePercent, formatSoldCount, renderCatalogGrid } from "./catalogHtml.js";
import { escapeHtml, formatDateTime, formatVnd } from "./htmlHelpers.js";
import { buildSortableListScript } from "./sortableListScript.js";

/**
 * Trang /admin/san-pham (2026-11-04): THAN trang, route tu boc adminShell. Xem
 * docs/superpowers/specs/2026-11-04-san-pham-goi-y-design.md muc 8.
 *
 * Hang san pham dung LAI class .tip-* cua /admin/tips (tay nam, anh, cong tac, nut Xoa 2 buoc bang checkbox +
 * label - khong window.confirm()) va script keo-tha dung chung. Class rieng .cat-admin-* viet tay trong
 * admin.css - khong dung utility Tailwind tuy y (bay thu ba, xem admin-ui-nen-tang.md).
 */

export type AdminCatalogTab = "manage" | "preview";

export interface AdminCatalogPageInput {
  products: CatalogProduct[];
  tab: AdminCatalogTab;
  /** false = COMMISSION_LOOKUP_ENABLED tat / thieu key: khoa o nhap va nut lam moi, danh sach van hien. */
  lookupEnabled: boolean;
  refreshing: boolean;
  /** Cac dong CHUA them duoc cua lan nhap truoc - dien lai vao o de admin sua roi thu lai. */
  importText?: string;
  importResults?: CatalogImportLineResult[];
  errorMessage?: string;
}

const STATE_LABELS: Record<CatalogProductState, { label: string; tone: "on" | "off" | "warn" }> = {
  visible: { label: "Đang hiện", tone: "on" },
  hidden_by_admin: { label: "Đã ẩn", tone: "off" },
  auto_no_commission: { label: "Tự ẩn: shop tắt hoa hồng", tone: "warn" },
  auto_failing: { label: `Tự ẩn: tra lỗi ${CATALOG_MAX_FAILS} lần`, tone: "warn" },
};

const OUTCOME_TONES: Record<CatalogImportOutcome, "ok" | "warn" | "err"> = {
  added: "ok",
  duplicate: "warn",
  over_limit: "warn",
  invalid: "err",
  no_commission: "err",
  lookup_failed: "err",
};

function tabsBar(active: AdminCatalogTab): string {
  const tab = (target: AdminCatalogTab, href: string, iconName: "settings" | "users", label: string): string => {
    const on = active === target;
    return `<a href="${href}" role="tab" aria-selected="${on}"
    class="-mb-px flex shrink-0 items-center gap-2 whitespace-nowrap no-underline border-b-2 py-3 text-xs transition ${on ? SETTINGS_TAB_BTN_CLASS.active : SETTINGS_TAB_BTN_CLASS.inactive}">
    ${icon(iconName, "h-4 w-4")} ${label}
  </a>`;
  };
  return `<div class="mb-6 overflow-x-auto border-b border-slate-200">
  <div class="flex w-max min-w-full gap-7 font-semibold" role="tablist">
    ${tab("manage", "/admin/san-pham", "settings", "Quản lý")}
    ${tab("preview", "/admin/san-pham?tab=preview", "users", "Xem như user")}
  </div>
</div>`;
}

function importCard(input: AdminCatalogPageInput): string {
  const disabled = input.lookupEnabled ? "" : " disabled";
  const results = input.importResults?.length
    ? `<ul class="cat-admin-results">${input.importResults
        .map(
          (r) =>
            `<li class="cat-admin-result cat-admin-result-${OUTCOME_TONES[r.outcome]}"><span class="cat-admin-result-msg">${escapeHtml(r.message)}</span>${
              r.productName ? ` <span class="cat-admin-result-name">${escapeHtml(r.productName)}</span>` : ""
            }<span class="cat-admin-result-link">${escapeHtml(r.input)}</span></li>`
        )
        .join("")}</ul>`
    : "";
  return `<form method="post" action="/admin/san-pham" class="cat-admin-card">
  <label for="catalog-links" class="cat-admin-label">Thêm sản phẩm — mỗi dòng một link Shopee (tối đa ${CATALOG_IMPORT_MAX_LINKS} link/lần)</label>
  <textarea id="catalog-links" name="links" rows="4" class="${FIELD_CLASS}" placeholder="https://s.shopee.vn/...&#10;https://shopee.vn/product/..."${disabled}>${escapeHtml(input.importText ?? "")}</textarea>
  <div class="cat-admin-actions"><button type="submit" class="${BTN_PRIMARY}"${disabled}>Thêm</button></div>
  ${results}
</form>`;
}

function refreshBar(input: AdminCatalogPageInput): string {
  const disabled = input.lookupEnabled ? "" : " disabled";
  const status = input.refreshing
    ? `<span class="cat-admin-refreshing">Đang làm mới… tải lại trang sau ít phút để xem số mới.</span>`
    : `<span class="cat-admin-hint">Hệ thống tự tra lại mỗi 8 giờ. Mở trang không tra API.</span>`;
  return `<div class="cat-admin-toolbar">
  <form method="post" action="/admin/san-pham/refresh"><button type="submit" class="${BTN_SECONDARY}"${disabled}>${icon("refresh-cw", "h-4 w-4")}&nbsp;Làm mới ngay</button></form>
  ${status}
</div>`;
}

function productRow(product: CatalogProduct): string {
  const state = STATE_LABELS[catalogProductState(product)];
  const thumb = catalogThumbnailUrl(product.imageUrl);
  const image = thumb
    ? `<img src="${escapeHtml(thumb)}" alt="" draggable="false" loading="lazy" class="tip-thumb">`
    : `<div class="tip-thumb-empty">${icon("image", "h-6 w-6")}</div>`;
  const meta: string[] = [];
  if (product.rating !== null && product.rating > 0) meta.push(`★ ${product.rating.toLocaleString("vi-VN")}`);
  if (product.sales !== null && product.sales > 0) meta.push(`Đã bán ${formatSoldCount(product.sales)}`);
  if (product.shopName) meta.push(escapeHtml(product.shopName));
  meta.push(`Cập nhật ${formatDateTime(product.refreshedAt)}`);
  const error =
    product.failCount > 0 && product.lastError
      ? `<p class="cat-admin-error">Lỗi ${product.failCount} lần liên tiếp: ${escapeHtml(product.lastError)}</p>`
      : "";
  const nextActive = product.isActive ? "0" : "1";
  const switchLabel = product.isActive ? "Ẩn sản phẩm này khỏi user" : "Hiện sản phẩm này cho user";
  return `<li class="tip-card" data-cat-id="${product.id}">
  <input type="checkbox" id="cat-del-${product.id}-toggle" class="tip-toggle tip-toggle-del">
  <div class="tip-row">
    <span class="tip-handle" draggable="true" role="button" tabindex="0" aria-label="Kéo để đổi thứ tự" title="Kéo để đổi thứ tự">${icon("grip-vertical", "h-5 w-5")}</span>
    ${image}
    <div class="tip-main">
      <div class="tip-heading"><a class="tip-title cat-admin-name" href="${escapeHtml(product.originUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(product.productName)}</a><span class="cat-admin-pill cat-admin-pill-${state.tone}">${state.label}</span></div>
      <p class="cat-admin-numbers"><b>${formatVnd(product.price)}</b> · HH ${formatRatePercent(product.ratePercent)}% · <b class="cat-admin-comm">≈ ${formatVnd(product.commissionAmount)}</b></p>
      <p class="cat-admin-meta">${meta.join(" · ")}</p>
      ${error}
    </div>
    <div class="tip-actions">
      <form method="post" action="/admin/san-pham/${product.id}/active">
        <input type="hidden" name="active" value="${nextActive}">
        <button type="submit" class="tip-switch" role="switch" aria-checked="${product.isActive ? "true" : "false"}" aria-label="${switchLabel}"></button>
      </form>
      <label for="cat-del-${product.id}-toggle" class="tip-btn tip-btn-del">${icon("trash-2", "h-3.5 w-3.5")} Xoá</label>
    </div>
  </div>
  <div class="tip-panel tip-panel-del">
    <form method="post" action="/admin/san-pham/${product.id}/delete" class="flex flex-wrap items-center gap-2">
      <span class="text-sm text-rose-700">Xoá sản phẩm này khỏi danh sách gợi ý?</span>
      <button type="submit" class="${BTN_DANGER}">Xác nhận xoá</button>
      <label for="cat-del-${product.id}-toggle" class="${BTN_SECONDARY}">Huỷ</label>
    </form>
  </div>
</li>`;
}

const CATALOG_ADMIN_SCRIPT = buildSortableListScript({
  listId: "catalog-list",
  itemAttr: "data-cat-id",
  handleSelector: ".tip-handle",
  reorderUrl: "/admin/san-pham/reorder",
  errorId: "catalog-order-error",
  searchId: null,
  noMatchId: null,
});

function managePanel(input: AdminCatalogPageInput): string {
  const banner = input.lookupEnabled
    ? ""
    : `<div class="cat-admin-banner">Tính năng cần tra dữ liệu sản phẩm qua addlivetag. Bật <code>COMMISSION_LOOKUP_ENABLED=true</code> và điền <code>ADDLIVETAG_API_KEY</code> rồi khởi động lại. Khi chưa bật, user không thấy khối "Sản phẩm gợi ý".</div>`;
  const list =
    input.products.length === 0
      ? `<div class="cat-admin-empty">Chưa có sản phẩm nào. Dán link Shopee vào ô bên trên để thêm.</div>`
      : `<ul id="catalog-list" class="tip-list">
${input.products.map(productRow).join("\n")}
</ul>
<script>${CATALOG_ADMIN_SCRIPT}</script>`;
  return `${banner}
${importCard(input)}
${refreshBar(input)}
<div id="catalog-order-error" role="alert" class="cat-admin-banner" style="display:none"></div>
${list}`;
}

function previewPanel(products: CatalogProduct[]): string {
  const visible = products.filter(isCatalogProductVisible);
  const grid =
    visible.length === 0
      ? `<p class="cat-sub">Chưa có sản phẩm nào đang hiện cho user.</p>`
      : renderCatalogGrid(visible, { hrefFor: (p) => p.originUrl, newTab: true });
  // Nen toi + CSS y het dashboard user. The tro link Shopee GOC (khong tao link affiliate, khong ghi log).
  return `<style>${CATALOG_CSS}</style>
<p class="cat-admin-hint">Giống hệt khối user thấy dưới danh sách đơn (user chỉ thấy 6 thẻ đầu, bấm "Xem thêm" để mở tiếp). Bấm thẻ ở đây mở link Shopee gốc, không tạo link affiliate.</p>
<div class="cat-scope cat-admin-preview">
  <h2 class="cat-h2">🛍️ Sản phẩm gợi ý</h2>
  <p class="cat-sub">${CATALOG_SUBTITLE}</p>
  ${grid}
</div>`;
}

export function renderAdminCatalogPage(input: AdminCatalogPageInput): string {
  const visibleCount = input.products.filter(isCatalogProductVisible).length;
  const banner = input.errorMessage ? `<div class="cat-admin-banner">${escapeHtml(input.errorMessage)}</div>` : "";
  return `<div class="tip-page">
  <h1 class="tip-h1">Sản phẩm gợi ý</h1>
  <p class="tip-sub">${input.products.length} sản phẩm, ${visibleCount} đang hiện cho user. Kéo tay nắm ⋮⋮ để đổi thứ tự — đây cũng là thứ tự trên dashboard user.</p>
  ${banner}
  ${tabsBar(input.tab)}
  ${input.tab === "preview" ? previewPanel(input.products) : managePanel(input)}
</div>`;
}
