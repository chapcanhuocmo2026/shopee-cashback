import { ADMIN_PASSWORD_MIN_LENGTH } from "../core/adminAuth.js";
import { getMerchantAdminName } from "../core/merchants.js";
import type { PartnerShareStatus } from "../core/partnerStatus.js";
import type { PartnerPayout } from "../core/partnerPayouts.js";
import type { PartnerOrderFilters, PartnerOrderRow, PartnerOverview, PartnerUserRow } from "../core/partnerStore.js";
import {
  consoleShell,
  type ConsoleNavItem,
  FIELD_CLASS,
  FIELD_LABEL_CLASS,
  SELECT_CHEVRON_CLASS,
  headAssets,
  icon,
  kpiCard,
  kpiGrid,
  merchantChipClass,
  paginationItems,
  statusPill,
} from "./adminHtml.js";
import { brandName, escapeHtml, formatDateTimeParts, formatVnd, type BadgeTone } from "./htmlHelpers.js";

/**
 * Trang doi tac /doi-tac (2026-11-17, spec doi-tac). Cac khoi Tong quan / Don hang / User la DUNG CHUNG voi trang
 * chi tiet doi tac cua admin (/admin/doi-tac/:id) de admin thay DUNG nhung gi doi tac thay - chi khac `view`.
 *
 * Doi tac KHONG BAO GIO duoc thay: uid Zalo cua user (`showUserIds: false`), so san bao, khoan tru truoc, phan cua
 * user/chu bot. "Hoa hong goc" o day = `after_tax_amount` (da tru thue + phi san).
 */
export interface PartnerViewOptions {
  /** "/doi-tac" cho doi tac, "/admin/doi-tac/<id>" cho admin. */
  basePath: string;
  /** Chi admin. false thi uid TUYET DOI khong co trong HTML. */
  showUserIds: boolean;
  /**
   * O chon user o trang Don hang - chi admin (chu bot an o trang doi tac 2026-11-17). An thi loc 1 user van di
   * qua link "Xem don" cua tab User (`?ref=`), giu bang input an + dong "Dang xem don cua ... · Bo loc".
   */
  showUserFilter: boolean;
}

const TH_CLASS = "px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500";
const CARD_CLASS = "overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(0,0,0,0.03)]";

/** "YYYY-MM-DD" -> "dd/mm/yyyy". */
function ddmmyyyy(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

/** "YYYY-MM[-DD]" -> "mm/yyyy". */
function mmyyyy(iso: string): string {
  return `${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

function percentText(n: number): string {
  return `${Number.isInteger(n) ? n : n.toFixed(1)}%`;
}

function nameOf(displayName: string | null): string {
  return displayName && displayName.trim() !== "" ? escapeHtml(displayName) : `<span class="text-slate-400">Chưa có tên</span>`;
}

export function partnerStatusLabel(status: PartnerShareStatus): { label: string; tone: BadgeTone } {
  if (status === "available") return { label: "Khả dụng", tone: "success" };
  if (status === "cancelled") return { label: "Đã huỷ", tone: "danger" };
  return { label: "Chờ xác nhận", tone: "warning" };
}

const NAV: ConsoleNavItem[] = [
  { key: "overview", label: "Tổng quan", href: "/doi-tac", icon: "layout-dashboard" },
  { key: "orders", label: "Đơn hàng", href: "/doi-tac/don-hang", icon: "shopping-cart" },
  { key: "users", label: "User giới thiệu", href: "/doi-tac/user", icon: "users" },
  { key: "payouts", label: "Lịch sử thanh toán", href: "/doi-tac/thanh-toan", icon: "history" },
  { key: "password", label: "Đổi mật khẩu", href: "/doi-tac/doi-mat-khau", icon: "key-round" },
];

/** Chu cai dau + cuoi cua ten, bo phan trong ngoac ("Nguyễn Thị Hoa (KOL)" -> "NH"). */
function initialsOf(name: string): string {
  const words = name.replace(/\(.*?\)/g, " ").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "ĐT";
  const first = words[0][0];
  const last = words.length > 1 ? words[words.length - 1][0] : "";
  return (first + last).toUpperCase();
}

/**
 * Vo trang doi tac: CUNG khung sidebar trai + menu mobile voi admin (consoleShell, 2026-11-17 chu bot yeu cau) nhung
 * menu CHI co 4 muc cua doi tac - khong co link nao sang /admin. Viewport KHONG khoa zoom.
 */
export function partnerShell(
  active: "overview" | "orders" | "users" | "payouts" | "password",
  title: string,
  partnerName: string,
  body: string
): string {
  return consoleShell({
    brandSub: "Trang đối tác",
    titleSuffix: "Đối tác",
    navLabel: "Menu đối tác",
    navItems: NAV,
    activeNav: active,
    pageTitle: escapeHtml(title),
    bodyHtml: body,
    homeHref: "/doi-tac",
    account: { initials: escapeHtml(initialsOf(partnerName)), name: escapeHtml(partnerName), sub: "Đối tác" },
    logoutAction: "/doi-tac/logout",
    lockZoom: false,
  });
}

/** Vo cua man dang nhap/doi mat khau doi tac - cung khung .login-card voi admin, KHONG khoa zoom. */
function partnerAuthPage(title: string, cardBody: string): string {
  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
${headAssets()}
</head>
<body>
<div class="login-wrap">
  <div class="login-card">
    <div class="login-brand">
      <div class="brand-mark" aria-hidden="true">${escapeHtml(brandName().charAt(0))}</div>
      <div>
        <div class="login-brand-name">${escapeHtml(brandName())}</div>
        <div class="login-brand-sub">Trang đối tác</div>
      </div>
    </div>
    ${cardBody}
  </div>
</div>
</body>
</html>`;
}

export function renderPartnerLoginPage(error?: string, success?: string): string {
  const errorBlock = error ? `<div class="error">${escapeHtml(error)}</div>` : "";
  const successBlock = success ? `<div class="success">${escapeHtml(success)}</div>` : "";
  return partnerAuthPage(
    "Đăng nhập đối tác",
    `${successBlock}${errorBlock}
    <form method="POST" action="/doi-tac/login">
      <input type="text" name="username" placeholder="Tên đăng nhập" aria-label="Tên đăng nhập" autocomplete="username" autocapitalize="none" spellcheck="false" required autofocus>
      <input type="password" name="password" placeholder="Mật khẩu" aria-label="Mật khẩu" autocomplete="current-password" required>
      <button type="submit" class="primary">Đăng nhập</button>
    </form>`
  );
}

/**
 * Trang doi mat khau NAM TRONG khung sidebar nhu 3 tab kia (2026-11-17). Khong bao gio dien lai gia tri da go vao cac
 * o mat khau khi bao loi (giong trang admin).
 */
export function renderPartnerChangePasswordPage(partnerName: string, error?: string): string {
  const errorBlock = error ? `<div class="error">${escapeHtml(error)}</div>` : "";
  const input = (name: string, label: string, autocomplete: string, extra = "") =>
    `<div>
    <label class="${FIELD_LABEL_CLASS}" for="pw-${name}">${label}</label>
    <input type="password" id="pw-${name}" name="${name}" autocomplete="${autocomplete}" class="${FIELD_CLASS} text-base sm:text-xs" required ${extra}>
  </div>`;
  const body = `${errorBlock}
<form method="POST" action="/doi-tac/doi-mat-khau" class="flex max-w-md flex-col gap-4 rounded-xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_3px_rgba(0,0,0,0.03)]">
  ${input("currentPassword", "Mật khẩu hiện tại", "current-password")}
  ${input("newPassword", `Mật khẩu mới (ít nhất ${ADMIN_PASSWORD_MIN_LENGTH} ký tự)`, "new-password", `minlength="${ADMIN_PASSWORD_MIN_LENGTH}"`)}
  ${input("confirmPassword", "Nhập lại mật khẩu mới", "new-password", `minlength="${ADMIN_PASSWORD_MIN_LENGTH}"`)}
  <button type="submit" class="inline-flex w-full cursor-pointer items-center justify-center rounded-lg border-0 bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 sm:w-auto sm:self-start">Đổi mật khẩu</button>
  <p class="m-0 text-[11px] text-slate-500">Đổi xong bạn sẽ được đăng xuất khỏi mọi thiết bị và đăng nhập lại bằng mật khẩu mới.</p>
</form>`;
  return partnerShell("password", "Đổi mật khẩu", partnerName, body);
}

function emptyBox(text: string): string {
  return `<div class="${CARD_CLASS} px-5 py-12 text-center text-sm text-slate-500">${text}</div>`;
}

export function renderPartnerOverviewBlock(o: PartnerOverview, todayVn: string): string {
  const cards = kpiGrid(
    [
      kpiCard({
        label: "Chờ xác nhận",
        value: formatVnd(o.pendingTotal),
        note: "Toàn thời gian",
        icon: "clock",
        valueClass: "text-amber-700",
        iconClass: "bg-amber-50 text-amber-700",
      }),
      kpiCard({
        label: `Khả dụng tháng này (${mmyyyy(todayVn)})`,
        value: formatVnd(o.thisMonthAvailable),
        note: "Tạm tính, còn tăng tới hết tháng",
        icon: "wallet",
        valueClass: "text-emerald-700",
        iconClass: "bg-emerald-50 text-emerald-700",
      }),
      kpiCard({
        label: "Khả dụng tháng trước",
        value: formatVnd(o.lastMonthAvailable),
        icon: "history",
        valueClass: "text-slate-800",
        iconClass: "bg-slate-100 text-slate-600",
      }),
    ],
    3
  );
  if (o.months.length === 0) return `${cards}${emptyBox("Chưa có đơn nào vào Khả dụng.")}`;
  const rows = o.months
    .map((m) => {
      // % chot theo tung don: thuong mot gia tri; admin doi % giua thang thi hien khoang.
      const pct =
        m.partnerSharePercentMin === m.partnerSharePercentMax
          ? percentText(m.partnerSharePercentMin)
          : `${percentText(m.partnerSharePercentMin)}–${percentText(m.partnerSharePercentMax)}`;
      return `<tr>
  <td class="px-4 py-3 font-semibold text-slate-800">${mmyyyy(m.month)}</td>
  <td class="px-4 py-3 text-right tabular-nums">${m.availableCount}</td>
  <td class="px-4 py-3 text-right tabular-nums text-slate-600">${formatVnd(m.afterTaxTotal)}</td>
  <td class="px-4 py-3 text-right tabular-nums"><span class="font-semibold text-emerald-700">${formatVnd(m.partnerShareTotal)}</span> <span class="text-slate-400">(${pct})</span></td>
</tr>`;
    })
    .join("\n");
  return `${cards}
<p class="mb-3 mt-0 text-xs text-slate-500">Hoa hồng gốc là hoa hồng của đơn sau khi trừ thuế và phí sàn. Đơn bị huỷ không được tính.</p>
<div class="${CARD_CLASS}"><div class="table-scroll">
  <table class="w-full border-collapse whitespace-nowrap text-xs">
    <thead class="border-b border-slate-200 bg-slate-50"><tr>
      <th class="${TH_CLASS}">Tháng</th>
      <th class="${TH_CLASS} !text-right">Số đơn Khả dụng</th>
      <th class="${TH_CLASS} !text-right">Hoa hồng gốc</th>
      <th class="${TH_CLASS} !text-right">Đối tác nhận</th>
    </tr></thead>
    <tbody class="divide-y divide-slate-100">${rows}</tbody>
  </table>
</div></div>`;
}

/** Link trang don GIU NGUYEN moi bo loc (bai hoc /admin/orders: sang trang 2 ma mat bo loc). */
function ordersHref(view: PartnerViewOptions, filters: PartnerOrderFilters & { ref?: string }, page: number): string {
  const params = new URLSearchParams();
  if (filters.fromDate) params.set("from", filters.fromDate);
  if (filters.toDate) params.set("to", filters.toDate);
  if (filters.ref) params.set("ref", filters.ref);
  if (filters.status) params.set("status", filters.status);
  if (page > 1) params.set("page", String(page));
  const q = params.toString();
  return `${view.basePath}/don-hang${q ? `?${q}` : ""}`;
}

function pager(view: PartnerViewOptions, filters: PartnerOrderFilters & { ref?: string }, page: number, totalPages: number): string {
  if (totalPages <= 1) return "";
  const href = (p: number) => escapeHtml(ordersHref(view, filters, p));
  const prev =
    page > 1
      ? `<a href="${href(page - 1)}" aria-label="Trang trước">${icon("chevron-left")}</a>`
      : `<span class="disabled" aria-hidden="true">${icon("chevron-left")}</span>`;
  const next =
    page < totalPages
      ? `<a href="${href(page + 1)}" aria-label="Trang sau">${icon("chevron-right")}</a>`
      : `<span class="disabled" aria-hidden="true">${icon("chevron-right")}</span>`;
  const middle = paginationItems(page, totalPages)
    .map((item) =>
      item === "gap"
        ? `<span class="gap">…</span>`
        : item === page
          ? `<span class="current" aria-current="page">${item}</span>`
          : `<a href="${href(item)}">${item}</a>`
    )
    .join("");
  return `<div class="px-4 pb-4"><nav class="pagination" aria-label="Phân trang đơn hàng">${prev}${middle}${next}</nav></div>`;
}

const STATUS_FILTER_OPTIONS: Array<[PartnerShareStatus, string]> = [
  ["pending", "Chờ xác nhận"],
  ["available", "Khả dụng"],
  ["cancelled", "Đã huỷ"],
];

export function renderPartnerOrdersBlock(input: {
  rows: PartnerOrderRow[];
  filters: PartnerOrderFilters & { ref?: string };
  users: PartnerUserRow[];
  shareTotal: number;
  page: number;
  totalPages: number;
  totalRows: number;
  view: PartnerViewOptions;
  /** Moc so sanh "du kien Kha dung" - mac dinh khong hien dong du kien. */
  todayVn?: string;
}): string {
  const { rows, filters, users, view } = input;
  const userOptions = users
    .map((u) => {
      const label = (u.displayName && u.displayName.trim() !== "" ? u.displayName : "Chưa có tên") + (view.showUserIds ? ` (${u.userId})` : "");
      return `<option value="${escapeHtml(u.referralId)}"${filters.ref === u.referralId ? " selected" : ""}>${escapeHtml(label)}</option>`;
    })
    .join("");
  const statusOptions = STATUS_FILTER_OPTIONS.map(
    ([value, label]) => `<option value="${value}"${filters.status === value ? " selected" : ""}>${label}</option>`
  ).join("");
  const refUser = filters.ref ? users.find((u) => u.referralId === filters.ref) : undefined;
  const userFilter = view.showUserFilter
    ? `<div class="w-full sm:w-52">
    <label class="${FIELD_LABEL_CLASS}" for="p-ref">User</label>
    <select id="p-ref" name="ref" class="${FIELD_CLASS} ${SELECT_CHEVRON_CLASS}"><option value="">Tất cả user</option>${userOptions}</select>
  </div>`
    : filters.ref
      ? `<input type="hidden" name="ref" value="${escapeHtml(filters.ref)}">`
      : "";
  const refNotice =
    !view.showUserFilter && filters.ref
      ? `<p class="mb-3 mt-0 text-sm text-slate-600">Đang xem đơn của <b>${refUser ? nameOf(refUser.displayName) : "user này"}</b> · <a href="${escapeHtml(
          ordersHref(view, { ...filters, ref: undefined }, 1)
        )}" class="font-semibold text-indigo-600 no-underline hover:text-indigo-800">Bỏ lọc</a></p>`
      : "";
  // text-base (16px) cho o ngay: nho hon thi Safari iOS tu phong to ca trang khi focus.
  const form = `${refNotice}<form method="GET" action="${escapeHtml(view.basePath)}/don-hang" class="mb-4 flex flex-wrap items-end gap-3 rounded-xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_3px_rgba(0,0,0,0.03)]">
  <div class="w-[calc(50%-0.375rem)] sm:w-40">
    <label class="${FIELD_LABEL_CLASS}" for="p-from">Từ ngày</label>
    <input type="date" id="p-from" name="from" value="${escapeHtml(filters.fromDate ?? "")}" class="${FIELD_CLASS} text-base sm:text-xs">
  </div>
  <div class="w-[calc(50%-0.375rem)] sm:w-40">
    <label class="${FIELD_LABEL_CLASS}" for="p-to">Đến ngày</label>
    <input type="date" id="p-to" name="to" value="${escapeHtml(filters.toDate ?? "")}" class="${FIELD_CLASS} text-base sm:text-xs">
  </div>
  ${userFilter}
  <div class="w-full sm:w-40">
    <label class="${FIELD_LABEL_CLASS}" for="p-status">Trạng thái</label>
    <select id="p-status" name="status" class="${FIELD_CLASS} ${SELECT_CHEVRON_CLASS}"><option value="">Tất cả</option>${statusOptions}</select>
  </div>
  <button type="submit" class="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border-0 bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 sm:w-auto">${icon("search", "h-3.5 w-3.5")} Lọc</button>
</form>
<p class="mb-3 mt-0 text-sm text-slate-600">Đối tác nhận trong bộ lọc: <b class="text-emerald-700">${formatVnd(input.shareTotal)}</b> <span class="text-xs text-slate-400">(không tính đơn đã huỷ · ${input.totalRows} đơn)</span></p>`;

  if (rows.length === 0) return `${form}${emptyBox("Không có đơn nào khớp bộ lọc.")}`;
  return `${form}
<div class="${CARD_CLASS}">${ordersTable(rows, view, input.todayVn)}
${pager(view, filters, input.page, input.totalPages)}
</div>`;
}

/** Bang don (khong khung) - dung chung cho trang Don hang va chi tiet lenh thanh toan. */
function ordersTable(rows: PartnerOrderRow[], view: PartnerViewOptions, todayVn?: string): string {
  const tableRows = rows
    .map((r) => {
      const voided = r.status === "cancelled";
      const money = voided ? "text-slate-400 line-through" : "";
      let statusSub = "";
      if (r.status === "available") statusSub = `<div class="mt-1 text-[11px] text-slate-400">Khả dụng tháng ${mmyyyy(r.availableDay)}</div>`;
      else if (r.status === "pending" && todayVn && r.availableDay > todayVn)
        statusSub = `<div class="mt-1 text-[11px] text-slate-400">dự kiến ${r.availableDay.slice(8, 10)}/${r.availableDay.slice(5, 7)}</div>`;
      const uid = view.showUserIds ? `<div class="mt-0.5 text-[11px] text-slate-400">${escapeHtml(r.userId)}</div>` : "";
      const product = r.productName
        ? `<span class="block max-w-[220px] truncate" title="${escapeHtml(r.productName)}">${escapeHtml(r.productName)}</span>`
        : `<span class="text-slate-400">—</span>`;
      return `<tr>
  <td class="px-4 py-3 tabular-nums text-slate-600">${ddmmyyyy(r.orderDay)}</td>
  <td class="px-4 py-3"><div class="font-medium text-slate-800">${nameOf(r.displayName)}</div>${uid}</td>
  <td class="px-4 py-3 text-slate-700">${product}</td>
  <td class="px-4 py-3"><span class="inline-flex rounded border px-1.5 py-0.5 text-[10px] font-semibold ${merchantChipClass(r.merchant)}">${escapeHtml(getMerchantAdminName(r.merchant))}</span></td>
  <td class="px-4 py-3 text-right tabular-nums text-slate-600 ${money}">${formatVnd(r.orderAmount)}</td>
  <td class="px-4 py-3 text-right tabular-nums text-slate-600 ${money}">${formatVnd(r.afterTaxAmount)}</td>
  <td class="px-4 py-3 text-right font-semibold tabular-nums ${voided ? money : "text-emerald-700"}">${formatVnd(r.partnerShareAmount)}</td>
  <td class="px-4 py-3">${statusPill(partnerStatusLabel(r.status))}${statusSub}</td>
</tr>`;
    })
    .join("\n");
  return `<div class="table-scroll">
  <table class="w-full border-collapse whitespace-nowrap text-xs">
    <thead class="border-b border-slate-200 bg-slate-50"><tr>
      <th class="${TH_CLASS}">Ngày đặt</th>
      <th class="${TH_CLASS}">User</th>
      <th class="${TH_CLASS}">Sản phẩm</th>
      <th class="${TH_CLASS}">Sàn</th>
      <th class="${TH_CLASS} !text-right">Giá trị đơn</th>
      <th class="${TH_CLASS} !text-right">Hoa hồng gốc</th>
      <th class="${TH_CLASS} !text-right">Đối tác nhận</th>
      <th class="${TH_CLASS}">Trạng thái</th>
    </tr></thead>
    <tbody class="divide-y divide-slate-100">${tableRows}</tbody>
  </table>
</div>`;
}

// --- Lenh thanh toan hang thang (2026-11-17) - dung chung trang doi tac + admin. ---

export function payoutStatusLabel(p: PartnerPayout): { label: string; tone: BadgeTone } {
  if (p.status === "paid") return { label: "Đã chuyển", tone: "success" };
  if (p.status === "nothing") return { label: "Không phải chuyển", tone: "danger" };
  return { label: "Chờ chuyển", tone: "warning" };
}

function lockedDay(p: PartnerPayout): string {
  return p.lockedAt ? formatDateTimeParts(p.lockedAt).date : "";
}

/** "− 4.455đ (1 đơn huỷ)" + phan am chuyen tiep; 0 thi lam mo. */
function deductionText(p: PartnerPayout): string {
  const parts: string[] = [];
  if (p.clawbackAmount > 0) parts.push(`− ${formatVnd(p.clawbackAmount)} <span class="text-slate-400">(${p.clawbackCount} đơn huỷ)</span>`);
  if (p.carryInAmount < 0) parts.push(`− ${formatVnd(-p.carryInAmount)} <span class="text-slate-400">(tháng trước)</span>`);
  return parts.length > 0 ? `<span class="text-rose-600">${parts.join("<br>")}</span>` : `<span class="text-slate-400">${formatVnd(0)}</span>`;
}

/**
 * Bang lenh thanh toan. `detailHref` = link chi tiet; `showPartner` = cot doi tac (chi tab Thanh toan cua admin);
 * `actions` = cot nut (chi admin).
 */
export function renderPayoutsTable(
  payouts: PartnerPayout[],
  opts: { detailHref: (p: PartnerPayout) => string; showPartner: boolean; actions?: (p: PartnerPayout) => string; empty: string }
): string {
  if (payouts.length === 0) return emptyBox(opts.empty);
  const rows = payouts
    .map((p) => {
      const sub =
        p.status === "paid"
          ? `<div class="mt-1 text-[11px] text-slate-400">ngày ${lockedDay(p)}</div>`
          : p.status === "nothing" && p.amount < 0
            ? `<div class="mt-1 text-[11px] text-slate-400">còn trừ ${formatVnd(-p.amount)} tháng sau</div>`
            : "";
      return `<tr>
  <td class="px-4 py-3"><a href="${escapeHtml(opts.detailHref(p))}" class="font-semibold text-indigo-600 no-underline hover:text-indigo-800">Tháng ${mmyyyy(p.month)}</a></td>
  ${opts.showPartner ? `<td class="px-4 py-3 font-medium text-slate-800">${escapeHtml(p.partnerName)}</td>` : ""}
  <td class="px-4 py-3 text-right tabular-nums">${p.orderCount}</td>
  <td class="px-4 py-3 text-right tabular-nums text-slate-700">${formatVnd(p.grossAmount)}</td>
  <td class="px-4 py-3 text-right tabular-nums">${deductionText(p)}</td>
  <td class="px-4 py-3 text-right font-semibold tabular-nums ${p.amount > 0 ? "text-emerald-700" : "text-slate-400"}">${formatVnd(Math.max(p.amount, 0))}</td>
  <td class="px-4 py-3">${statusPill(payoutStatusLabel(p))}${sub}</td>
  ${opts.actions ? `<td class="px-4 py-3 text-right">${opts.actions(p)}</td>` : ""}
</tr>`;
    })
    .join("\n");
  return `<div class="${CARD_CLASS}"><div class="table-scroll relative">
  <table class="w-full border-collapse whitespace-nowrap text-xs">
    <thead class="border-b border-slate-200 bg-slate-50"><tr>
      <th class="${TH_CLASS}">Kỳ</th>
      ${opts.showPartner ? `<th class="${TH_CLASS}">Đối tác</th>` : ""}
      <th class="${TH_CLASS} !text-right">Số đơn</th>
      <th class="${TH_CLASS} !text-right">Phần đối tác</th>
      <th class="${TH_CLASS} !text-right">Trừ</th>
      <th class="${TH_CLASS} !text-right">Thực nhận</th>
      <th class="${TH_CLASS}">Trạng thái</th>
      ${opts.actions ? `<th class="${TH_CLASS}"><span class="sr-only">Thao tác</span></th>` : ""}
    </tr></thead>
    <tbody class="divide-y divide-slate-100">${rows}</tbody>
  </table>
</div></div>`;
}

/** Chi tiet 1 lenh: tom tat so + don trong lenh + don bi tru. */
export function renderPayoutDetailBlock(input: {
  payout: PartnerPayout;
  orders: PartnerOrderRow[];
  clawbacks: PartnerOrderRow[];
  view: PartnerViewOptions;
  todayVn: string;
  backHref: string;
}): string {
  const p = input.payout;
  const line = (label: string, value: string, strong = false) =>
    `<div class="flex items-baseline justify-between gap-4 py-1.5"><span class="text-slate-500">${label}</span><span class="tabular-nums ${
      strong ? "text-base font-bold text-slate-800" : "font-medium text-slate-700"
    }">${value}</span></div>`;
  const summary = `<div class="mb-5 max-w-md rounded-xl border border-slate-200/80 bg-white p-4 text-sm shadow-[0_1px_3px_rgba(0,0,0,0.03)]">
  <div class="mb-2 flex items-center justify-between gap-2"><span class="font-semibold text-slate-800">Tháng ${mmyyyy(p.month)}</span>${statusPill(
    payoutStatusLabel(p)
  )}</div>
  ${line(`Phần đối tác (${p.orderCount} đơn)`, formatVnd(p.grossAmount))}
  ${p.clawbackAmount > 0 ? line(`Trừ đơn huỷ (${p.clawbackCount} đơn)`, `− ${formatVnd(p.clawbackAmount)}`) : ""}
  ${p.carryInAmount < 0 ? line("Trừ còn lại từ tháng trước", `− ${formatVnd(-p.carryInAmount)}`) : ""}
  <div class="mt-1 border-t border-slate-100 pt-1">${line(p.amount > 0 ? "Thực nhận" : "Không phải chuyển", formatVnd(Math.max(p.amount, 0)), true)}</div>
  ${p.amount < 0 ? `<p class="mb-0 mt-2 text-[11px] text-slate-500">Còn ${formatVnd(-p.amount)} sẽ được trừ ở tháng sau.</p>` : ""}
  ${p.status === "paid" ? `<p class="mb-0 mt-2 text-[11px] text-slate-500">Đã chuyển ngày ${lockedDay(p)}.</p>` : ""}
  ${p.status === "pending" ? `<p class="mb-0 mt-2 text-[11px] text-slate-500">Số tiền còn thay đổi nếu có đơn bị huỷ trước khi chuyển.</p>` : ""}
</div>`;
  const section = (title: string, rows: PartnerOrderRow[], note: string) =>
    rows.length === 0
      ? ""
      : `<h2 class="mb-2 mt-6 text-sm font-semibold text-slate-800">${title}</h2>
<p class="mb-3 mt-0 text-xs text-slate-500">${note}</p>
<div class="${CARD_CLASS}">${ordersTable(rows, input.view, input.todayVn)}</div>`;
  return `<a href="${escapeHtml(input.backHref)}" class="mb-4 inline-block text-xs font-semibold text-indigo-600 no-underline hover:text-indigo-800">‹ Lịch sử thanh toán</a>
${summary}
${section("Đơn trong lệnh này", input.orders, "Các đơn vào Khả dụng trong tháng. Đơn huỷ sau khi đã chuyển tiền sẽ bị trừ ở lệnh tháng sau.")}
${section("Đơn bị trừ", input.clawbacks, "Đơn thuộc lệnh đã chuyển trước đó nhưng khách trả hàng sau khi chuyển.")}`;
}

/**
 * "dd/mm/yyyy HH:mm" (chu bot 2026-11-17). Ngay lay tu registered_date (moc tinh don), gio tu updated_at; hai cai
 * lech ngay (chi xay ra khi ghi tay registered_date) thi chi hien ngay, khong ghep gio cua ngay khac.
 */
function registeredText(u: PartnerUserRow): string {
  const day = ddmmyyyy(u.registeredDate);
  const at = formatDateTimeParts(u.registeredAt);
  return at.date === day ? `${day} ${at.time.slice(0, 5)}` : day;
}

/** `extraActions` chi trang admin truyen (nut "Gỡ"); trang doi tac khong truyen. */
export function renderPartnerUsersBlock(
  users: PartnerUserRow[],
  view: PartnerViewOptions,
  extraActions?: (u: PartnerUserRow) => string
): string {
  if (users.length === 0) return emptyBox("Chưa có user nào nhập mã của bạn.");
  const rows = users
    .map((u) => {
      const uid = view.showUserIds ? `<div class="mt-0.5 text-[11px] text-slate-400">${escapeHtml(u.platform)}/${escapeHtml(u.userId)}</div>` : "";
      const href = `${view.basePath}/don-hang?ref=${encodeURIComponent(u.referralId)}`;
      return `<tr>
  <td class="px-4 py-3"><div class="font-medium text-slate-800">${nameOf(u.displayName)}</div>${uid}</td>
  <td class="px-4 py-3 tabular-nums text-slate-600">${registeredText(u)}</td>
  <td class="px-4 py-3 text-right tabular-nums">${u.orderCount}</td>
  <td class="px-4 py-3 text-right tabular-nums ${u.availableTotal === 0 ? "text-slate-400" : "font-semibold text-emerald-700"}">${formatVnd(u.availableTotal)}</td>
  <td class="px-4 py-3 text-right tabular-nums ${u.pendingTotal === 0 ? "text-slate-400" : "font-medium text-amber-700"}">${formatVnd(u.pendingTotal)}</td>
  <td class="px-4 py-3 text-right"><div class="flex items-center justify-end gap-3"><a href="${escapeHtml(href)}" class="font-semibold text-indigo-600 no-underline hover:text-indigo-800">Xem đơn</a>${extraActions ? extraActions(u) : ""}</div></td>
</tr>`;
    })
    .join("\n");
  // `relative` BAT BUOC: nhan .sr-only o cot cuoi la position:absolute, thieu to tien relative thi no thoat khoi
  // .table-scroll va keo ca trang cuon ngang tren mobile (cung bay voi /admin/withdrawals, do that 2026-11-17).
  return `<p class="mb-3 mt-0 text-xs text-slate-500">${users.length} user đã nhập mã của bạn. Số tiền là phần đối tác nhận, không tính đơn đã huỷ.</p>
<div class="${CARD_CLASS}"><div class="table-scroll relative">
  <table class="w-full border-collapse whitespace-nowrap text-xs">
    <thead class="border-b border-slate-200 bg-slate-50"><tr>
      <th class="${TH_CLASS}">Tên</th>
      <th class="${TH_CLASS}">Ngày nhập mã</th>
      <th class="${TH_CLASS} !text-right">Số đơn</th>
      <th class="${TH_CLASS} !text-right">Đã Khả dụng</th>
      <th class="${TH_CLASS} !text-right">Đang chờ</th>
      <th class="${TH_CLASS}"><span class="sr-only">Thao tác</span></th>
    </tr></thead>
    <tbody class="divide-y divide-slate-100">${rows}</tbody>
  </table>
</div></div>`;
}
