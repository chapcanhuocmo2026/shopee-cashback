import { ADMIN_PASSWORD_MIN_LENGTH } from "../core/adminAuth.js";
import type { PartnerPayout, PartnerPayoutStatus } from "../core/partnerPayouts.js";
import type { Partner, PartnerUserRow } from "../core/partnerStore.js";
import { renderPayoutsTable } from "./partnerHtml.js";
import { FIELD_CLASS, FIELD_LABEL_CLASS, adminShell, statusPill, type NavBadges } from "./adminHtml.js";
import { escapeHtml, formatVnd, successToast, type BadgeTone } from "./htmlHelpers.js";

/**
 * Trang admin /admin/doi-tac (2026-11-17, spec doi-tac muc 8). Trang chi tiet = khoi CHI ADMIN (sua, dat lai mat
 * khau, ngung, gan/go user) + DUNG cac khoi cua partnerHtml.ts de admin thay y het doi tac thay (them uid).
 */

const CARD = "rounded-xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_3px_rgba(0,0,0,0.03)]";
const BTN_PRIMARY =
  "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border-0 bg-indigo-600 px-4 py-2 text-xs font-semibold text-white no-underline hover:bg-indigo-700";
const BTN_SECONDARY =
  "inline-flex cursor-pointer items-center justify-center rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 no-underline hover:bg-slate-50";
const BTN_DANGER =
  "inline-flex cursor-pointer items-center justify-center rounded-lg border border-rose-200 bg-white px-3 py-2 text-xs font-semibold text-rose-600 hover:bg-rose-50";
const TH = "px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500";

function ddmmyyyy(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

function percentText(n: number): string {
  return `${Number.isInteger(n) ? n : n.toFixed(1)}%`;
}

export function partnerStatePill(partner: Partner, todayVn: string): string {
  let badge: { label: string; tone: BadgeTone };
  if (partner.stoppedAt) badge = { label: "Đã ngừng", tone: "danger" };
  else if (partner.endDate !== null && partner.endDate < todayVn) badge = { label: "Hết hạn", tone: "warning" };
  else badge = { label: "Đang hợp tác", tone: "success" };
  return statusPill(badge);
}

/** Tab dau muc Doi tac: Danh sach | Thanh toan (kem so lenh dang cho chuyen). */
function partnerSectionTabs(active: "list" | "payouts", nav?: NavBadges): string {
  const pending = typeof nav === "object" ? nav.partnerPayouts : 0;
  const tab = (key: "list" | "payouts", href: string, label: string) => {
    const on = key === active;
    return `<a href="${href}"${on ? ` aria-current="page"` : ""} class="-mb-px flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 py-3 text-xs font-semibold no-underline ${
      on ? "border-indigo-600 text-indigo-600" : "border-transparent text-slate-500 hover:text-slate-800"
    }">${label}</a>`;
  };
  const badge = pending > 0 ? ` <span class="rounded-full bg-amber-100 px-1.5 text-[10px] font-bold text-amber-700">${pending}</span>` : "";
  return `<div class="mb-5 overflow-x-auto border-b border-slate-200"><div class="flex w-max min-w-full gap-7">
  ${tab("list", "/admin/doi-tac", "Danh sách đối tác")}${tab("payouts", "/admin/doi-tac/thanh-toan", `Thanh toán${badge}`)}
</div></div>`;
}

/** Nut "Danh dau da chuyen" xac nhan 2 buoc tai cho (khong window.confirm) - chi lenh dang cho. */
export function markPaidAction(p: PartnerPayout): string {
  if (p.status !== "pending") return "";
  return `<details class="details-plain">
  <summary class="${BTN_PRIMARY} list-none px-3 py-1.5">Đánh dấu đã chuyển</summary>
  <form method="POST" action="/admin/doi-tac/thanh-toan/${escapeHtml(p.id)}/da-chuyen" class="mt-2 flex flex-col items-end gap-2 whitespace-normal">
    <span class="max-w-[260px] text-left text-[11px] text-slate-600">Xác nhận đã chuyển <b>${formatVnd(p.amount)}</b> cho <b>${escapeHtml(
      p.partnerName
    )}</b>? Số tiền được khoá lại, không hoàn tác được.</span>
    <button type="submit" class="${BTN_PRIMARY} px-3 py-1.5">Xác nhận đã chuyển</button>
  </form>
</details>`;
}

const PAYOUT_STATUS_OPTIONS: Array<[PartnerPayoutStatus, string]> = [
  ["pending", "Chờ chuyển"],
  ["paid", "Đã chuyển"],
  ["nothing", "Không phải chuyển"],
];

/** Tab "Thanh toan" cua muc Doi tac: lenh cua MOI doi tac, loc theo trang thai. */
export function renderPayoutsAdminPage(
  input: { payouts: PartnerPayout[]; status?: PartnerPayoutStatus; error?: string; notice?: string },
  nav?: NavBadges
): string {
  const options = PAYOUT_STATUS_OPTIONS.map(
    ([v, label]) => `<option value="${v}"${input.status === v ? " selected" : ""}>${label}</option>`
  ).join("");
  const filter = `<form method="GET" action="/admin/doi-tac/thanh-toan" class="mb-4 flex flex-wrap items-end gap-3">
  <div class="w-full sm:w-52">
    <label class="${FIELD_LABEL_CLASS}" for="payout-status">Trạng thái</label>
    <select id="payout-status" name="status" class="${FIELD_CLASS} field-select"><option value="">Tất cả</option>${options}</select>
  </div>
  <button type="submit" class="${BTN_SECONDARY}">Lọc</button>
</form>`;
  const body = `${input.notice ?? ""}${partnerSectionTabs("payouts", nav)}
${input.error ? `<div class="error">${escapeHtml(input.error)}</div>` : ""}
<p class="mb-3 mt-0 text-xs text-slate-500">Ngày 1 mỗi tháng hệ thống tự tạo 1 lệnh cho mỗi đối tác có tiền của tháng trước và nhắn Zalo cho admin. Lệnh chờ chuyển còn tự giảm nếu có đơn bị huỷ; bấm "Đánh dấu đã chuyển" sau khi chuyển khoản để khoá số. Đơn huỷ sau đó sẽ bị trừ ở lệnh tháng sau.</p>
${filter}
${renderPayoutsTable(input.payouts, {
  detailHref: (p) => `/admin/doi-tac/thanh-toan/${p.id}`,
  showPartner: true,
  actions: markPaidAction,
  empty: "Chưa có lệnh thanh toán nào.",
})}`;
  return adminShell("partners", "Thanh toán đối tác", body, nav);
}

/** Chi tiet 1 lenh ben admin: nut danh dau + khoi dung chung (co uid). */
export function renderPayoutAdminDetailPage(
  input: { payout: PartnerPayout; detailBlock: string; notice?: string },
  nav?: NavBadges
): string {
  const p = input.payout;
  const body = `${input.notice ?? ""}
<div class="mb-3 flex flex-wrap items-center justify-between gap-3">
  <a href="/admin/doi-tac/${escapeHtml(p.partnerId)}/thanh-toan" class="text-sm font-semibold text-slate-800 no-underline hover:text-indigo-700">${escapeHtml(p.partnerName)}</a>
  ${markPaidAction(p)}
</div>
${input.detailBlock}`;
  return adminShell("partners", "Lệnh thanh toán", body, nav);
}

export function renderPartnersListPage(
  summaries: Array<{ partner: Partner; userCount: number; pendingTotal: number; thisMonthAvailable: number }>,
  todayVn: string,
  pendingWithdrawals?: NavBadges
): string {
  const head = `${partnerSectionTabs("list", pendingWithdrawals)}<div class="mb-4 flex flex-wrap items-center justify-between gap-3">
  <p class="m-0 text-xs text-slate-500">Đối tác giới thiệu user mới bằng mã <b>ref &lt;mã&gt;</b>. Phần của đối tác trích từ phần chủ bot; ngày 1 mỗi tháng hệ thống tạo lệnh thanh toán ở tab "Thanh toán".</p>
  <a href="/admin/doi-tac/moi" class="${BTN_PRIMARY}">+ Thêm đối tác</a>
</div>`;
  if (summaries.length === 0) {
    return adminShell(
      "partners",
      "Đối tác",
      `${head}<div class="${CARD} py-12 text-center text-sm text-slate-500">Chưa có đối tác nào.</div>`,
      pendingWithdrawals
    );
  }
  const rows = summaries
    .map(({ partner: p, userCount, pendingTotal, thisMonthAvailable }) => `<tr class="transition hover:bg-slate-50/80">
  <td class="px-4 py-3"><a href="/admin/doi-tac/${escapeHtml(p.id)}" class="font-semibold text-indigo-600 no-underline hover:text-indigo-800">${escapeHtml(p.name)}</a></td>
  <td class="px-4 py-3 font-mono font-semibold text-slate-700">${escapeHtml(p.code.toUpperCase())}</td>
  <td class="px-4 py-3 text-right tabular-nums">${percentText(p.partnerSharePercent)}</td>
  <td class="px-4 py-3 text-right tabular-nums">${percentText(p.userBonusPercent)}</td>
  <td class="px-4 py-3 tabular-nums text-slate-600">${p.endDate ? ddmmyyyy(p.endDate) : "Không hạn"}</td>
  <td class="px-4 py-3">${partnerStatePill(p, todayVn)}</td>
  <td class="px-4 py-3 text-right tabular-nums">${userCount}</td>
  <td class="px-4 py-3 text-right tabular-nums ${pendingTotal === 0 ? "text-slate-400" : "font-medium text-amber-700"}">${formatVnd(pendingTotal)}</td>
  <td class="px-4 py-3 text-right tabular-nums ${thisMonthAvailable === 0 ? "text-slate-400" : "font-semibold text-emerald-700"}">${formatVnd(thisMonthAvailable)}</td>
</tr>`)
    .join("\n");
  const table = `<div class="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(0,0,0,0.03)]"><div class="table-scroll">
  <table class="w-full border-collapse whitespace-nowrap text-xs">
    <thead class="border-b border-slate-200 bg-slate-50"><tr>
      <th class="${TH}">Tên</th><th class="${TH}">Mã</th>
      <th class="${TH} !text-right">% đối tác</th><th class="${TH} !text-right">% thưởng user</th>
      <th class="${TH}">Ngày kết thúc</th><th class="${TH}">Trạng thái</th>
      <th class="${TH} !text-right">Số user</th><th class="${TH} !text-right">Chờ xác nhận</th>
      <th class="${TH} !text-right">Khả dụng tháng này</th>
    </tr></thead>
    <tbody class="divide-y divide-slate-100">${rows}</tbody>
  </table>
</div></div>`;
  return adminShell("partners", "Đối tác", `${head}${table}`, pendingWithdrawals);
}

export interface PartnerFormValues {
  name: string;
  code: string;
  username: string;
  partnerSharePercent: string;
  userBonusPercent: string;
  endDate: string;
}

export function partnerFormValues(p: Partner): PartnerFormValues {
  return {
    name: p.name,
    code: p.code,
    username: p.username,
    partnerSharePercent: String(p.partnerSharePercent),
    userBonusPercent: String(p.userBonusPercent),
    endDate: p.endDate ?? "",
  };
}

function field(label: string, id: string, input: string, hint?: string): string {
  return `<div>
  <label class="${FIELD_LABEL_CLASS}" for="${id}">${label}</label>
  ${input}
  ${hint ? `<p class="mb-0 mt-1 text-[11px] text-slate-500">${hint}</p>` : ""}
</div>`;
}

/** Mat khau CHI co o form tao va KHONG BAO GIO dien lai khi bao loi. */
export function renderPartnerFormPage(
  input: { mode: "create" | "edit"; values: PartnerFormValues; error?: string; partnerId?: string },
  pendingWithdrawals?: NavBadges
): string {
  const v = input.values;
  const action = input.mode === "create" ? "/admin/doi-tac" : `/admin/doi-tac/${escapeHtml(input.partnerId ?? "")}/sua`;
  const text = (name: keyof PartnerFormValues, extra = "") =>
    `<input type="text" id="f-${name}" name="${name}" value="${escapeHtml(v[name])}" class="${FIELD_CLASS}" ${extra}>`;
  const pct = (name: "partnerSharePercent" | "userBonusPercent") =>
    `<input type="number" id="f-${name}" name="${name}" value="${escapeHtml(v[name])}" step="0.1" min="0" max="100" class="${FIELD_CLASS}" required>`;
  const password =
    input.mode === "create"
      ? field(
          "Mật khẩu",
          "f-password",
          `<input type="password" id="f-password" name="password" minlength="${ADMIN_PASSWORD_MIN_LENGTH}" autocomplete="new-password" class="${FIELD_CLASS}" required>`,
          `Ít nhất ${ADMIN_PASSWORD_MIN_LENGTH} ký tự. Đối tác tự đổi được sau khi đăng nhập ở /doi-tac.`
        )
      : "";
  const back = input.mode === "create" ? "/admin/doi-tac" : `/admin/doi-tac/${escapeHtml(input.partnerId ?? "")}`;
  const body = `${input.error ? `<div class="error">${escapeHtml(input.error)}</div>` : ""}
<form method="POST" action="${action}" class="${CARD} grid max-w-2xl grid-cols-1 gap-4 sm:grid-cols-2">
  ${field("Tên đối tác", "f-name", text("name", "required"))}
  ${field("Mã giới thiệu", "f-code", text("code", `required autocapitalize="none" spellcheck="false"`), "Chỉ chữ thường không dấu, số, - và _. User nhắn bot: ref &lt;mã&gt;.")}
  ${field("Tên đăng nhập", "f-username", text("username", `required autocapitalize="none" spellcheck="false" autocomplete="off"`))}
  ${password}
  ${field("% đối tác nhận", "f-partnerSharePercent", pct("partnerSharePercent"), "Đổi % chỉ áp cho đơn ghi từ lúc lưu. Đơn đã ghi giữ % cũ.")}
  ${field("% thưởng cho user", "f-userBonusPercent", pct("userBonusPercent"), "Đổi % chỉ áp cho đơn ghi từ lúc lưu. Đơn đã ghi giữ % cũ.")}
  ${field("Ngày kết thúc", "f-endDate", `<input type="date" id="f-endDate" name="endDate" value="${escapeHtml(v.endDate)}" class="${FIELD_CLASS}">`, "Để trống = không giới hạn thời gian. Tính cả ngày này.")}
  <div class="flex items-end gap-2 sm:col-span-2">
    <button type="submit" class="${BTN_PRIMARY}">${input.mode === "create" ? "Tạo đối tác" : "Lưu thay đổi"}</button>
    <a href="${back}" class="${BTN_SECONDARY}">Huỷ</a>
  </div>
</form>`;
  return adminShell("partners", input.mode === "create" ? "Thêm đối tác" : "Sửa đối tác", body, pendingWithdrawals);
}

export type PartnerDetailTab = "overview" | "orders" | "users" | "payouts";

const OK_MESSAGES: Record<string, string> = {
  tao: "Đã tạo đối tác.",
  sua: "Đã lưu thông tin đối tác.",
  "mat-khau": "Đã đặt lại mật khẩu. Đối tác bị đăng xuất khỏi mọi phiên đang mở.",
  ngung: "Đã ngừng hợp tác.",
  "mo-lai": "Đã mở lại hợp tác.",
  "da-chuyen": "Đã đánh dấu lệnh là đã chuyển.",
  gan: "Đã gắn user cho đối tác.",
  go: "Đã gỡ user khỏi đối tác.",
};

/** Cau toast cho `?ok=...` - gia tri la thi khong hien gi. */
export function partnerOkToast(ok: unknown): string {
  return typeof ok === "string" && OK_MESSAGES[ok] ? successToast(OK_MESSAGES[ok]) : "";
}

function adminBlock(
  partner: Partner,
  todayVn: string,
  opts: { error?: string; moveCandidate?: { uid: string; partnerName: string } }
): string {
  const id = escapeHtml(partner.id);
  const base = `/admin/doi-tac/${id}`;
  const row = (label: string, value: string) =>
    `<div><div class="text-[11px] font-semibold uppercase tracking-wide text-slate-400">${label}</div><div class="mt-0.5 text-sm font-medium text-slate-800">${value}</div></div>`;
  const summary = `<div class="${CARD}">
  <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
    <div class="flex items-center gap-2">${partnerStatePill(partner, todayVn)}</div>
    <a href="${base}/sua" class="${BTN_SECONDARY}">Sửa thông tin</a>
  </div>
  <div class="grid grid-cols-2 gap-3 sm:grid-cols-3">
    ${row("Mã", `<span class="font-mono">${escapeHtml(partner.code.toUpperCase())}</span>`)}
    ${row("Tên đăng nhập", escapeHtml(partner.username))}
    ${row("% đối tác / % thưởng user", `${percentText(partner.partnerSharePercent)} / ${percentText(partner.userBonusPercent)}`)}
    ${row("Ngày bắt đầu", ddmmyyyy(partner.startDate))}
    ${row("Ngày kết thúc", partner.endDate ? ddmmyyyy(partner.endDate) : "Không hạn")}
  </div>
  <p class="mb-0 mt-3 text-[11px] text-slate-500">Mọi thay đổi ở đây chỉ áp cho đơn ghi sau đó.</p>
</div>`;

  const password = `<form method="POST" action="${base}/mat-khau" class="${CARD} flex flex-col gap-2">
  <label class="${FIELD_LABEL_CLASS}" for="reset-password">Đặt lại mật khẩu</label>
  <input type="password" id="reset-password" name="password" minlength="${ADMIN_PASSWORD_MIN_LENGTH}" autocomplete="new-password" placeholder="Mật khẩu mới (ít nhất ${ADMIN_PASSWORD_MIN_LENGTH} ký tự)" class="${FIELD_CLASS}" required>
  <button type="submit" class="${BTN_SECONDARY} self-start">Đặt lại</button>
  <p class="m-0 text-[11px] text-slate-500">Đối tác bị đăng xuất khỏi mọi phiên đang mở.</p>
</form>`;

  const stop = partner.stoppedAt
    ? `<form method="POST" action="${base}/mo-lai" class="${CARD} flex flex-col gap-2">
  <div class="${FIELD_LABEL_CLASS}">Đã ngừng hợp tác</div>
  <button type="submit" class="${BTN_SECONDARY} self-start">Mở lại hợp tác</button>
  <p class="m-0 text-[11px] text-slate-500">Nhớ sửa ngày kết thúc nếu cần.</p>
</form>`
    : `<div class="${CARD}">
  <div class="${FIELD_LABEL_CLASS}">Ngừng hợp tác</div>
  <details class="details-plain">
    <summary class="${BTN_DANGER} list-none">Ngừng hợp tác…</summary>
    <p class="mb-2 mt-2 text-xs text-slate-600">Mã sẽ không nhận user mới. Ngày kết thúc chuyển về hôm nay nên đơn đặt từ ngày mai không tính cho đối tác. Đối tác vẫn đăng nhập xem được.</p>
    <form method="POST" action="${base}/ngung" class="m-0"><button type="submit" class="${BTN_DANGER}">Xác nhận ngừng</button></form>
  </details>
</div>`;

  const move = opts.moveCandidate
    ? `<div class="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
  User này đang thuộc đối tác <b>${escapeHtml(opts.moveCandidate.partnerName)}</b>. Chuyển sang đối tác này? Đơn đã ghi vẫn giữ đối tác cũ.
  <form method="POST" action="${base}/gan-user" class="mt-2 flex gap-2">
    <input type="hidden" name="uid" value="${escapeHtml(opts.moveCandidate.uid)}">
    <input type="hidden" name="move" value="1">
    <button type="submit" class="${BTN_PRIMARY}">Xác nhận chuyển</button>
  </form>
</div>`
    : "";
  const assign = `<div class="${CARD}">
  <form method="POST" action="${base}/gan-user" class="flex flex-col gap-2">
    <label class="${FIELD_LABEL_CLASS}" for="assign-uid">Gắn user (Zalo uid)</label>
    <input type="text" id="assign-uid" name="uid" placeholder="Ví dụ 1234567890123456789" class="${FIELD_CLASS}" autocomplete="off" required>
    <button type="submit" class="${BTN_SECONDARY} self-start">Gắn user</button>
    <p class="m-0 text-[11px] text-slate-500">Đơn ghi từ hôm nay của user này tính cho đối tác. Không kiểm tra "user mới".</p>
  </form>
  ${move}
</div>`;

  return `${opts.error ? `<div class="error">${escapeHtml(opts.error)}</div>` : ""}
<div class="mb-4">${summary}</div>
<div class="mb-6 grid grid-cols-1 gap-4 md:grid-cols-3">${password}${stop}${assign}</div>`;
}

function detailTabs(partnerId: string, active: PartnerDetailTab): string {
  const base = `/admin/doi-tac/${escapeHtml(partnerId)}`;
  const tab = (key: PartnerDetailTab, href: string, label: string) => {
    const on = key === active;
    return `<a href="${href}"${on ? ` aria-current="page"` : ""} class="-mb-px shrink-0 whitespace-nowrap border-b-2 py-3 text-xs font-semibold no-underline ${
      on ? "border-indigo-600 text-indigo-600" : "border-transparent text-slate-500 hover:text-slate-800"
    }">${label}</a>`;
  };
  return `<div class="mb-5 overflow-x-auto border-b border-slate-200"><div class="flex w-max min-w-full gap-7">
  ${tab("overview", base, "Tổng quan")}${tab("orders", `${base}/don-hang`, "Đơn hàng")}${tab("users", `${base}/user`, "User")}${tab(
    "payouts",
    `${base}/thanh-toan`,
    "Thanh toán"
  )}
</div></div>`;
}

/** Trang chi tiet: khoi chi-admin + 3 tab, `sharedBlock` la khoi dung chung cua partnerHtml.ts. */
export function renderPartnerDetailPage(
  input: {
    partner: Partner;
    todayVn: string;
    tab: PartnerDetailTab;
    sharedBlock: string;
    notice?: string;
    error?: string;
    moveCandidate?: { uid: string; partnerName: string };
  },
  pendingWithdrawals?: NavBadges
): string {
  const body = `${input.notice ?? ""}
${adminBlock(input.partner, input.todayVn, { error: input.error, moveCandidate: input.moveCandidate })}
${detailTabs(input.partner.id, input.tab)}
<p class="mb-3 mt-0 text-[11px] text-slate-500">Phần dưới đây là đúng những gì đối tác thấy ở /doi-tac (admin thấy thêm uid).</p>
${input.sharedBlock}`;
  // adminShell chen pageTitle THO - ten doi tac do admin go nen phai escape.
  return adminShell("partners", escapeHtml(input.partner.name), body, pendingWithdrawals);
}

/** Nut "Gỡ" cho tung user o tab User cua admin. */
export function removeReferralAction(partnerId: string): (u: PartnerUserRow) => string {
  return (u) => `<details class="details-plain relative">
  <summary class="cursor-pointer list-none text-xs font-semibold text-rose-600">Gỡ</summary>
  <form method="POST" action="/admin/doi-tac/${escapeHtml(partnerId)}/go-user" class="mt-1 flex items-center gap-2 whitespace-normal">
    <input type="hidden" name="referralId" value="${escapeHtml(u.referralId)}">
    <span class="text-[11px] text-slate-500">Đơn đã ghi vẫn giữ đối tác.</span>
    <button type="submit" class="${BTN_DANGER} px-2 py-1">Xác nhận gỡ</button>
  </form>
</details>`;
}
