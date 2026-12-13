import {
  BROADCAST_MESSAGE_MAX_LENGTH,
  type BroadcastCampaign,
  type BroadcastRecipient,
  type BroadcastRecipientStatus,
  type BroadcastStatus,
} from "../core/broadcastStore.js";
import { BROADCAST_PLACEHOLDERS } from "../core/broadcastService.js";
import { BroadcastStore } from "../core/broadcastStore.js";
import type { ZaloGroup } from "../core/types.js";
import {
  BROADCAST_ACTIVITIES,
  BROADCAST_ACTIVITY_LABELS,
  type BroadcastActivity,
  type BroadcastActivityFilter,
} from "../core/broadcastAudience.js";
import {
  FIELD_CLASS,
  FIELD_LABEL_CLASS,
  SETTINGS_TAB_BTN_CLASS,
  icon,
  statusPill,
  userAvatar,
} from "./adminHtml.js";
import { BTN_DANGER, BTN_PRIMARY, BTN_SECONDARY } from "./adminTipsHtml.js";
import { BROADCAST_COUNTDOWN_SCRIPT as COUNTDOWN_SCRIPT, BROADCAST_PAGE_SCRIPT } from "./broadcastPageScript.js";
import { escapeHtml, formatDateTime, normalizeSearchText } from "./htmlHelpers.js";

/**
 * Trang /admin/thong-bao (2026-11-16): THAN trang, server tu boc adminShell. Gui tin hang loat qua Zalo DM.
 * Spec: docs/superpowers/specs/2026-11-16-thong-bao-gui-hang-loat-design.md muc 3.4.
 *
 * Tab la LINK server-side (?tab=history) nhu /admin/san-pham. Chon group la form GET rieng (trang tai lai voi
 * danh sach thanh vien vua hoi Zalo), roi MOT form multipart chua nguoi nhan + noi dung + che do gui.
 */

export type BroadcastTab = "compose" | "history";

export interface BroadcastMember {
  userId: string;
  displayName: string | null;
  avatarUrl: string | null;
  groupNames: string[];
  excluded: boolean;
  activity: BroadcastActivity;
}

export interface BroadcastDraft {
  message: string;
  /** null = chua tung nop form -> tick theo mac dinh (tat ca tru nguoi bi loai tru). */
  recipients: string[] | null;
  mode: "now" | "schedule";
  scheduledAt: string;
}

export interface BroadcastComposeInput {
  /** false khi Zalo adapter tat: trang chi bao can bat. */
  available: boolean;
  zaloReady: boolean;
  /** Gioi han tin/ngay hien hanh (0 = khong gioi han) - hop xac nhan tinh so ngay gui (2026-12-04). */
  dailyLimit?: number;
  groups: ZaloGroup[];
  selectedGroupIds: string[];
  /** null = chua chon group nao (chua hoi Zalo). */
  members: BroadcastMember[] | null;
  membersError?: string;
  /** Luc lay danh sach tu Zalo (ISO) - danh sach duoc cache trong phien dang nhap. null = vua lay / chua lay. */
  membersFetchedAt?: string | null;
  /** Bo loc nguoi nhan theo muc do da dung bot (2026-12-03). `members` DA duoc loc san o server. */
  activityFilter?: BroadcastActivityFilter;
  /** So nguoi moi nhom tren danh sach DAY DU (truoc khi loc). null = chua lay danh sach. */
  activityCounts?: Record<BroadcastActivity, number> | null;
  /** So giay dem nguoc sau khi xac nhan "Gui ngay" (hien trong popup xac nhan). */
  countdownSeconds?: number;
  /** Gia tri bien cua nguoi dau danh sach, cho khung xem truoc. */
  previewVars: Record<string, string> | null;
  draft?: BroadcastDraft;
  errorMessage?: string;
}

const CARD = "mb-5 rounded-xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_3px_rgba(0,0,0,0.03)]";
const TABLE_CARD = "mb-5 overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(0,0,0,0.03)]";
const H2 = "mb-1 text-sm font-bold text-slate-800";
const HINT = "text-xs text-slate-500";

const CAMPAIGN_STATUS: Record<BroadcastStatus, { label: string; cls: string }> = {
  scheduled: { label: "Đã hẹn giờ", cls: "bc-pill bc-pill-info" },
  sending: { label: "Đang gửi", cls: "bc-pill bc-pill-warn" },
  done: { label: "Đã xong", cls: "bc-pill bc-pill-ok" },
  stopped: { label: "Đã dừng", cls: "bc-pill bc-pill-muted" },
  cancelled: { label: "Đã huỷ", cls: "bc-pill bc-pill-muted" },
};

const RECIPIENT_STATUS: Record<BroadcastRecipientStatus, () => string> = {
  pending: () => `<span class="bc-pill bc-pill-muted">Chờ gửi</span>`,
  sent: () => statusPill({ label: "Đã gửi", tone: "success" }),
  failed: () => statusPill({ label: "Lỗi", tone: "danger" }),
  blocked: () => statusPill({ label: "Không gửi được", tone: "warning" }),
};

function campaignPill(campaign: BroadcastCampaign, now: Date): string {
  if (BroadcastStore.isCountingDown(campaign, now)) return `<span class="bc-pill bc-pill-info">Đang đếm ngược</span>`;
  const s = CAMPAIGN_STATUS[campaign.status];
  return `<span class="${s.cls}">${s.label}</span>`;
}

/**
 * Nut submit co trang thai "dang xu ly" (2026-11-16, chu bot: bam "Lay danh sach" ma khong thay gi tuong trang bi do).
 * Script doi sang phan data-busy luc submit; khong JS thi van la nut thuong.
 */
function busyButton(cls: string, idle: string, busy: string, attrs = ""): string {
  return `<button type="submit" class="${cls}" data-busy-button${attrs}><span data-idle>${idle}</span><span data-busy style="display:none"><span class="bc-spinner" aria-hidden="true"></span> ${busy}</span></button>`;
}

function banner(message: string, tone: "error" | "warn" | "info"): string {
  const cls = {
    error: "border-rose-200 bg-rose-50 text-rose-700",
    warn: "border-amber-200 bg-amber-50 text-amber-800",
    info: "border-indigo-200 bg-indigo-50 text-indigo-800",
  }[tone];
  return `<div class="mb-4 rounded-lg border px-4 py-3 text-sm ${cls}">${message}</div>`;
}

function tabsBar(active: BroadcastTab): string {
  const tab = (target: BroadcastTab, href: string, iconName: "send" | "history", label: string): string => {
    const on = active === target;
    return `<a href="${href}" role="tab" aria-selected="${on}"
    class="-mb-px flex shrink-0 items-center gap-2 whitespace-nowrap no-underline border-b-2 py-3 text-xs transition ${on ? SETTINGS_TAB_BTN_CLASS.active : SETTINGS_TAB_BTN_CLASS.inactive}">
    ${icon(iconName, "h-4 w-4")} ${label}
  </a>`;
  };
  return `<div class="mb-6 overflow-x-auto border-b border-slate-200">
  <div class="flex w-max min-w-full gap-7 font-semibold" role="tablist">
    ${tab("compose", "/admin/thong-bao", "send", "Soạn tin")}
    ${tab("history", "/admin/thong-bao?tab=history", "history", "Lịch sử gửi")}
  </div>
</div>`;
}

function pageHead(): string {
  return `<h1 class="tip-h1">Thông báo</h1>
<p class="tip-sub">Gửi tin nhắn riêng (Zalo DM) tới thành viên các group khách hàng. Bot gửi chậm, mỗi tin cách nhau 40–50 giây và có giới hạn số tin mỗi ngày (chỉnh ở Cài đặt), để tài khoản Zalo không bị đánh dấu spam. Nhắn nhiều người chưa kết bạn liên tiếp có thể khiến Zalo cấm bot nhắn tin cho người lạ.</p>`;
}

/** Mo ta ngan duoi moi lua chon "Doi tuong" (2026-12-03). */
const ACTIVITY_DESC: Record<BroadcastActivityFilter, string> = {
  all: "Mọi thành viên trong các group đã chọn",
  "no-link": "Chưa từng tạo link thành công",
  "link-no-order": "Có tạo link nhưng chưa mua qua bot",
  "has-order": "Có ít nhất 1 đơn, kể cả đơn đã huỷ",
};

/**
 * The buoc 1 (lam lai 2026-12-03, chu bot che ban dau "chap va"): 3 phan thang hang - Group (the chon), Doi tuong
 * (4 the radio kem so nguoi, loc o SERVER qua ?seg=), hang nut o chan the. Da co danh sach thi doi doi tuong la tu
 * tai lai (danh sach lay tu cache phien, khong hoi lai Zalo).
 */
function groupCard(input: BroadcastComposeInput): string {
  if (input.groups.length === 0) {
    return `<div class="${CARD}"><h2 class="${H2}">1. Chọn group và đối tượng</h2>
  <p class="${HINT}">Chưa có group khách hàng nào. Vào <a href="/admin/settings" class="text-indigo-600">Cấu hình → Thông báo nhóm Zalo</a> tick các group khách hàng trước.</p></div>`;
  }
  const selected = new Set(input.selectedGroupIds);
  const groupOptions = input.groups
    .map(
      (g) => `<label class="bc-option">
      <input type="checkbox" name="g" value="${escapeHtml(g.groupId)}"${selected.has(g.groupId) ? " checked" : ""}>
      <span class="bc-option-body"><span class="bc-option-title">${escapeHtml(g.name || g.groupId)}</span></span>
    </label>`
    )
    .join("\n");

  const current = input.activityFilter ?? "all";
  const counts = input.activityCounts ?? null;
  const countOf = (value: BroadcastActivityFilter): number | null =>
    counts === null
      ? null
      : value === "all"
        ? BROADCAST_ACTIVITIES.reduce((sum, a) => sum + counts[a], 0)
        : counts[value];
  const segOption = (value: BroadcastActivityFilter, label: string) => {
    const count = countOf(value);
    return `<label class="bc-option">
      <input type="radio" name="seg" value="${value}"${value === current ? " checked" : ""}>
      <span class="bc-option-body">
        <span class="bc-option-top"><span class="bc-option-title">${escapeHtml(label)}</span>${
          count === null ? "" : `<span class="bc-seg-count" data-seg-count="${value}">${count}</span>`
        }</span>
        <span class="bc-option-desc">${escapeHtml(ACTIVITY_DESC[value])}</span>
      </span>
    </label>`;
  };
  const segOptions = [
    segOption("all", "Tất cả thành viên"),
    ...BROADCAST_ACTIVITIES.map((a) => segOption(a, BROADCAST_ACTIVITY_LABELS[a])),
  ].join("\n");

  const loaded = input.members !== null && input.members !== undefined;
  const refreshBtn = loaded
    ? busyButton(BTN_SECONDARY, `${icon("refresh-cw", "mr-1.5 h-3.5 w-3.5")} Làm mới từ Zalo`, "Đang làm mới…", ` name="refresh" value="1"`)
    : "";
  const footNote =
    loaded && input.membersFetchedAt
      ? `Danh sách lấy từ Zalo lúc ${escapeHtml(formatDateTime(input.membersFetchedAt))}, được nhớ trong phiên đăng nhập này.`
      : "Lần đầu lấy danh sách từ Zalo có thể mất vài giây.";
  return `<form method="get" action="/admin/thong-bao" class="${CARD}" data-busy-form>
  <h2 class="${H2}">1. Chọn group và đối tượng</h2>
  <p class="${HINT}">Chỉ hiện group khách hàng (đã tick ở Cấu hình). Người ở nhiều group chỉ nhận 1 tin.</p>
  <div class="bc-field">
    <div class="bc-field-label">Group</div>
    <div class="bc-group-grid">${groupOptions}</div>
  </div>
  <div class="bc-field">
    <div class="bc-field-label">Đối tượng</div>
    <div class="bc-seg-grid" role="radiogroup" aria-label="Đối tượng"${loaded ? " data-auto-submit" : ""}>${segOptions}</div>
  </div>
  <div class="bc-step-foot">
    ${busyButton(BTN_PRIMARY, `${icon("users", "mr-1.5 h-3.5 w-3.5")} ${loaded ? "Cập nhật danh sách" : "Lấy danh sách thành viên"}`, "Đang lấy danh sách từ Zalo…")}
    ${refreshBtn}
    <span class="bc-foot-note">${footNote}</span>
  </div>
</form>`;
}

const ACTIVITY_PILL: Record<BroadcastActivity, string> = {
  "no-link": `<span class="bc-pill bc-pill-muted">Chưa tạo link</span>`,
  "link-no-order": `<span class="bc-pill bc-pill-warn">Chưa có đơn</span>`,
  "has-order": `<span class="bc-pill bc-pill-ok">Có đơn</span>`,
};

function memberRow(member: BroadcastMember, checked: boolean): string {
  const name = member.displayName && member.displayName.trim() !== "" ? member.displayName : "(chưa có tên)";
  const search = normalizeSearchText(`${member.displayName ?? ""} ${member.userId}`);
  return `<li class="bc-member" data-user-id="${escapeHtml(member.userId)}" data-search="${escapeHtml(search)}">
  <label class="bc-member-main">
    <input type="checkbox" name="recipients" value="${escapeHtml(member.userId)}"${checked ? " checked" : ""}>
    ${userAvatar(member.displayName, member.userId, member.avatarUrl)}
    <span class="bc-member-text">
      <span class="bc-member-name">${escapeHtml(name)} ${ACTIVITY_PILL[member.activity]}${
        member.excluded ? ` <span class="bc-pill bc-pill-muted" data-excluded-label>Đã loại trừ</span>` : ""
      }</span>
      <span class="bc-member-sub">${escapeHtml(member.userId)} · ${escapeHtml(member.groupNames.join(", "))}</span>
    </span>
  </label>
  <button type="button" class="bc-exclude-btn" data-exclude-toggle data-excluded="${member.excluded ? "1" : "0"}">${
    member.excluded ? "Bỏ loại trừ" : "Luôn loại trừ"
  }</button>
</li>`;
}

function recipientsCard(input: BroadcastComposeInput): string {
  if (input.membersError) {
    return `<div class="${CARD}"><h2 class="${H2}">2. Người nhận</h2>${banner(escapeHtml(input.membersError), "error")}</div>`;
  }
  const members = input.members ?? [];
  if (members.length === 0) {
    const empty =
      input.activityFilter && input.activityFilter !== "all"
        ? "Không có ai thuộc nhóm lọc này. Chọn đối tượng khác ở bước 1."
        : "Các group đã chọn chưa có thành viên nào (ngoài bot).";
    return `<div class="${CARD}"><h2 class="${H2}">2. Người nhận</h2><p class="${HINT}">${empty}</p></div>`;
  }
  const chosen = input.draft?.recipients ? new Set(input.draft.recipients) : null;
  const rows = members.map((m) => memberRow(m, chosen ? chosen.has(m.userId) : !m.excluded)).join("\n");
  return `<div class="${CARD}">
  <h2 class="${H2}">2. Người nhận</h2>
  <p class="${HINT} mb-3">${
    input.activityFilter && input.activityFilter !== "all"
      ? `Đang lọc: <b>${escapeHtml(BROADCAST_ACTIVITY_LABELS[input.activityFilter])}</b>. `
      : ""
  }Mặc định chọn tất cả, trừ người trong danh sách loại trừ.</p>
  <div class="mb-3 flex flex-wrap items-center gap-2">
    <div class="tip-search">
      ${icon("search", "pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400")}
      <label class="sr-only" for="bc-search">Tìm người nhận</label>
      <input type="search" id="bc-search" autocomplete="off" placeholder="Tìm theo tên hoặc ID..." class="${FIELD_CLASS} pl-8">
    </div>
    <button type="button" class="${BTN_SECONDARY}" data-select-all>Chọn tất cả</button>
    <button type="button" class="${BTN_SECONDARY}" data-select-none>Bỏ chọn tất cả</button>
    <span class="text-sm font-semibold text-slate-700" id="bc-count" aria-live="polite"></span>
  </div>
  <div id="bc-exclude-error" role="alert" class="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-700" style="display:none"></div>
  <ul class="bc-member-list" id="bc-members">
${rows}
  </ul>
  <p id="bc-no-match" class="${HINT} mt-2" style="display:none">Không có ai khớp từ khoá.</p>
</div>`;
}

function composeCard(input: BroadcastComposeInput): string {
  const draft = input.draft;
  const chips = BROADCAST_PLACEHOLDERS.map(
    (key) => `<button type="button" class="bc-chip" data-insert="{{${key}}}">{{${key}}}</button>`
  ).join(" ");
  const schedule = draft?.mode === "schedule";
  return `<div class="${CARD}">
  <h2 class="${H2}">3. Nội dung</h2>
  <p class="${HINT} mb-3">Bấm để chèn biến: <b>name</b> = tên người nhận, <b>dashboardUrl</b> = link trang cá nhân, <b>soDuKhaDung</b> = số dư khả dụng, <b>userSharePercent</b> = % hoàn riêng (chỉ con số, tự gõ thêm “%”).</p>
  <div class="mb-2 flex flex-wrap gap-1.5">${chips}</div>
  <textarea name="message" id="bc-message" rows="7" maxlength="${BROADCAST_MESSAGE_MAX_LENGTH}" required class="${FIELD_CLASS} text-sm">${escapeHtml(
    draft?.message ?? ""
  )}</textarea>
  <div class="mt-4"><label class="${FIELD_LABEL_CLASS}" for="bc-image">Ảnh gửi kèm (không bắt buộc)</label>
    <input type="file" id="bc-image" name="image" accept="image/jpeg,image/png,image/webp" class="block w-full text-sm text-slate-600">
    <p class="mt-1 ${HINT}">JPG / PNG / WebP, tối đa 5MB.${draft ? " Gửi lỗi thì phải chọn lại ảnh." : ""}</p></div>
  <div class="mt-4">
    <div class="${FIELD_LABEL_CLASS}">Xem trước${input.previewVars ? " (theo dữ liệu người đầu danh sách)" : ""}</div>
    <div class="bc-preview" id="bc-preview"><img id="bc-preview-img" alt="" style="display:none"><div id="bc-preview-text"></div></div>
  </div>
  <script type="application/json" id="bc-preview-vars">${embedJson(input.previewVars ?? {})}</script>
</div>
<div class="${CARD}">
  <h2 class="${H2}">4. Gửi</h2>
  <div class="mb-3 flex flex-wrap gap-x-5 gap-y-2">
    <label class="bc-check"><input type="radio" name="mode" value="now"${schedule ? "" : " checked"}> <span>Gửi ngay</span></label>
    <label class="bc-check"><input type="radio" name="mode" value="schedule"${schedule ? " checked" : ""}> <span>Hẹn giờ</span></label>
  </div>
  <div id="bc-schedule" class="mb-4" style="${schedule ? "" : "display:none"}">
    <label class="${FIELD_LABEL_CLASS}" for="bc-scheduled-at">Thời điểm gửi (giờ Việt Nam)</label>
    <input type="datetime-local" id="bc-scheduled-at" name="scheduledAt" value="${escapeHtml(draft?.scheduledAt ?? "")}" class="${FIELD_CLASS} max-w-xs text-sm">
  </div>
  <div class="flex flex-wrap items-center gap-2">
    <button type="button" class="${BTN_SECONDARY}" data-test-send>${icon("send", "mr-1.5 h-3.5 w-3.5")} Gửi thử cho tôi</button>
    <button type="button" class="${BTN_PRIMARY}" data-open-confirm>Gửi tin…</button>
    <span id="bc-test-status" class="text-sm" aria-live="polite"></span>
  </div>
</div>
<dialog id="bc-confirm" class="bc-dialog" aria-labelledby="bc-confirm-title" data-countdown="${input.countdownSeconds ?? 10}" data-daily-limit="${input.dailyLimit ?? 0}">
  <h3 id="bc-confirm-title" class="bc-dialog-title">Xác nhận gửi tin</h3>
  <dl class="bc-dialog-facts">
    <dt>Người nhận</dt><dd id="bc-confirm-count"></dd>
    <dt>Thời điểm</dt><dd id="bc-confirm-when"></dd>
    <dt>Ảnh</dt><dd id="bc-confirm-image"></dd>
  </dl>
  <div class="bc-preview bc-dialog-preview" id="bc-confirm-preview"></div>
  <p class="bc-dialog-warn" id="bc-confirm-warn"></p>
  <div class="bc-dialog-actions">
    <button type="button" class="${BTN_SECONDARY}" data-close-confirm>Quay lại</button>
    ${busyButton(BTN_PRIMARY, "Xác nhận gửi", "Đang tạo…")}
  </div>
</dialog>`;
}

/** JSON nhung vao <script type="application/json">: doi "<" de chuoi "</script" trong ten nguoi khong dong the som. */
function embedJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

export function renderBroadcastComposePage(input: BroadcastComposeInput): string {
  const head = `${pageHead()}${tabsBar("compose")}`;
  if (!input.available) {
    return `<div class="tip-page">${head}${banner(
      "Tính năng cần Zalo adapter đang chạy (ZALO_GROUP_ENABLED=true).",
      "warn"
    )}</div>`;
  }
  const notReady = input.zaloReady
    ? ""
    : banner(
        "Chưa có tài khoản Zalo nào gửi tin được (bot chưa đăng nhập; instance có trợ lí thì chỉ trợ lí gửi tin hàng loạt): các lượt gửi đang tạm dừng.",
        "warn"
      );
  const error = input.errorMessage ? banner(escapeHtml(input.errorMessage), "error") : "";
  const hidden = input.selectedGroupIds
    .map((id) => `<input type="hidden" name="groupIds" value="${escapeHtml(id)}">`)
    .join("") + `<input type="hidden" name="seg" value="${escapeHtml(input.activityFilter ?? "all")}">`;
  const composeForm =
    input.members === null && !input.membersError
      ? ""
      : `<form method="post" action="/admin/thong-bao" enctype="multipart/form-data" id="bc-form">
  ${hidden}
  ${recipientsCard(input)}
  ${input.members && input.members.length > 0 ? composeCard(input) : ""}
</form>`;
  return `<div class="tip-page">
  ${head}
  ${notReady}
  ${error}
  ${groupCard(input)}
  ${composeForm}
</div>
<script>${BROADCAST_PAGE_SCRIPT}</script>`;
}

function countsLine(c: BroadcastCampaign["counts"]): string {
  const part = (n: number, label: string, cls: string) => (n > 0 ? `<span class="${cls}">${n} ${label}</span>` : "");
  return [
    `<span class="font-semibold text-slate-700">${c.sent}/${c.total} đã gửi</span>`,
    part(c.failed, "lỗi", "text-rose-600"),
    part(c.blocked, "không gửi được", "text-amber-700"),
    part(c.pending, "chờ gửi", "text-slate-500"),
  ]
    .filter((s) => s !== "")
    .join(" · ");
}

function whenLine(c: BroadcastCampaign): string {
  if (c.status === "scheduled" && c.scheduledAt) return `Hẹn ${formatDateTime(c.scheduledAt)}`;
  return `Tạo ${formatDateTime(c.createdAt)}${c.scheduledAt ? ` · hẹn ${formatDateTime(c.scheduledAt)}` : ""}`;
}

function groupNamesOf(c: BroadcastCampaign, groupNames: Map<string, string>): string {
  return c.groupIds.map((id) => groupNames.get(id) || id).join(", ");
}

export function renderBroadcastHistoryPage(input: {
  campaigns: BroadcastCampaign[];
  groupNames: Map<string, string>;
  now?: Date;
}): string {
  const rows =
    input.campaigns.length === 0
      ? `<div class="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">Chưa gửi lần nào.</div>`
      : `<ul class="bc-history">${input.campaigns
          .map(
            (c) => `<li><a class="bc-history-item no-underline" href="/admin/thong-bao/${c.id}">
  <div class="bc-history-top">${campaignPill(c, input.now ?? new Date())}<span class="${HINT}">${escapeHtml(whenLine(c))}</span></div>
  <div class="bc-history-msg">${escapeHtml(c.message)}</div>
  <div class="bc-history-meta">${countsLine(c.counts)}<span class="text-slate-400"> · ${escapeHtml(groupNamesOf(c, input.groupNames))}</span>${
    c.imagePath ? `<span class="text-slate-400"> · có ảnh</span>` : ""
  }</div>
</a></li>`
          )
          .join("\n")}</ul>`;
  return `<div class="tip-page">${pageHead()}${tabsBar("history")}${rows}</div>`;
}

export function renderBroadcastDetailPage(input: {
  campaign: BroadcastCampaign;
  recipients: BroadcastRecipient[];
  groupNames: Map<string, string>;
  zaloReady: boolean;
  /** So tin gui hom nay + gioi han/ngay (2026-12-04). Vang = khong hien banner gioi han. */
  dailyUsage?: { limit: number; used: number };
  notice?: string;
  now?: Date;
}): string {
  const { campaign: c } = input;
  const now = input.now ?? new Date();
  const countingDown = BroadcastStore.isCountingDown(c, now);
  const actions: string[] = [];
  const action = (path: string, label: string, cls: string) =>
    `<form method="post" action="/admin/thong-bao/${c.id}/${path}"><button type="submit" class="${cls}">${label}</button></form>`;
  if (c.status === "sending" && !countingDown) actions.push(action("stop", "Dừng gửi", BTN_DANGER));
  if (c.status === "stopped") actions.push(action("resume", "Tiếp tục gửi", BTN_PRIMARY));
  if (c.status === "scheduled") actions.push(action("cancel", "Huỷ hẹn giờ", BTN_DANGER));
  const undelivered = c.counts.failed + c.counts.blocked;
  if ((c.status === "done" || c.status === "stopped") && undelivered > 0) {
    actions.push(action("retry", `Gửi lại cho ${undelivered} người chưa nhận được`, BTN_SECONDARY));
  }
  const paused =
    c.status === "sending" && !countingDown && !input.zaloReady
      ? banner(
          "Đang tạm dừng vì chưa có tài khoản Zalo gửi tin nào đăng nhập (instance có trợ lí thì chỉ trợ lí gửi). Đăng nhập lại là bot tự gửi tiếp.",
          "warn"
        )
      : "";
  // 2026-12-04 (su co that): bot TU dung vi Zalo cam tai khoan bot nhan nguoi la.
  const restricted =
    c.status === "stopped" && c.stopReason === "account-restricted"
      ? banner(
          "Bot đã tự dừng vì Zalo đang <strong>cấm tài khoản bot nhắn tin cho người lạ</strong>. Người chưa nhận vẫn nằm trong hàng đợi. " +
            "Gửi tiếp lúc này dễ bị khoá nặng hơn: hãy đợi, rồi bấm “Gửi thử” tới một tài khoản <strong>chưa kết bạn</strong> với bot — gửi thử được thì mới bấm “Tiếp tục gửi”.",
          "error"
        )
      : "";
  const usage = input.dailyUsage;
  const dailyCapped =
    c.status === "sending" && !countingDown && usage !== undefined && usage.limit > 0 && usage.used >= usage.limit
      ? banner(
          `Hôm nay bot đã gửi đủ ${usage.limit} tin (giới hạn mỗi ngày, chỉnh ở Cài đặt). Bot tạm ngưng và tự gửi tiếp từ 0h ngày mai (giờ Việt Nam).`,
          "warn"
        )
      : "";
  const notice = input.notice ? banner(escapeHtml(input.notice), "info") : "";
  const image = c.imagePath
    ? `<img src="/admin/thong-bao/images/${encodeURIComponent(c.imagePath)}" alt="Ảnh gửi kèm" class="bc-detail-img">`
    : "";
  const recipientRows = input.recipients
    .map(
      (r) => `<tr>
  <td class="px-4 py-2.5"><div class="font-medium text-slate-800">${escapeHtml(r.displayName || "(chưa có tên)")}</div><div class="text-[11px] text-slate-400">${escapeHtml(r.userId)}</div></td>
  <td class="px-4 py-2.5">${RECIPIENT_STATUS[r.status]()}${r.error ? `<div class="mt-1 text-[11px] text-slate-500">${escapeHtml(r.error)}</div>` : ""}</td>
  <td class="px-4 py-2.5 text-xs text-slate-500 whitespace-nowrap">${r.sentAt ? escapeHtml(formatDateTime(r.sentAt)) : "—"}</td>
</tr>`
    )
    .join("\n");
  // Dem nguoc: khung lon + nut Huy. Moc ket thuc tinh tu SO MS CON LAI do server tinh (khong so gio may admin voi
  // gio server - lech dong ho se dem sai). Het gio thi tai lai trang de thay dang gui.
  const remainingMs = c.startedAt ? Math.max(0, Date.parse(c.startedAt) - now.getTime()) : 0;
  const countdown = countingDown
    ? `<div class="bc-countdown" id="bc-countdown" data-remaining-ms="${remainingMs}">
  <div class="bc-countdown-num"><span id="bc-countdown-sec">${Math.ceil(remainingMs / 1000)}</span><small>giây</small></div>
  <div class="bc-countdown-text">
    <p class="bc-countdown-title" id="bc-countdown-title">Sắp bắt đầu gửi tới ${c.counts.total} người</p>
    <p class="${HINT}">Đổi ý thì bấm “Huỷ gửi”, sẽ không có tin nào được gửi đi.</p>
  </div>
  <form method="post" action="/admin/thong-bao/${c.id}/cancel" id="bc-countdown-cancel"><button type="submit" class="${BTN_DANGER}">Huỷ gửi</button></form>
</div>`
    : "";
  // Tu tai lai khi dang gui de thay tien do (khong can JS phuc tap, khong websocket).
  const refresh = countingDown
    ? `<script>${COUNTDOWN_SCRIPT}</script>`
    : c.status === "sending"
      ? `<script>setTimeout(function(){location.reload();},10000);</script>`
      : "";
  return `<div class="tip-page">
  ${pageHead()}${tabsBar("history")}
  <p class="mb-3"><a href="/admin/thong-bao?tab=history" class="text-sm text-indigo-600">← Lịch sử gửi</a></p>
  ${notice}${restricted}${dailyCapped}${paused}${countdown}
  <div class="${CARD}">
    <div class="mb-2 flex flex-wrap items-center gap-2">${campaignPill(c, now)}<span class="${HINT}">${escapeHtml(whenLine(c))}</span></div>
    <div class="mb-1 text-sm">${countsLine(c.counts)}</div>
    <div class="mb-3 ${HINT}">Group: ${escapeHtml(groupNamesOf(c, input.groupNames))}</div>
    <div class="bc-preview">${image}<div class="bc-preview-text">${escapeHtml(c.message)}</div></div>
    ${actions.length > 0 ? `<div class="mt-4 flex flex-wrap gap-2">${actions.join("")}</div>` : ""}
  </div>
  <div class="${TABLE_CARD}">
    <div class="table-scroll"><table class="w-full text-left text-sm">
      <thead><tr class="border-b border-slate-200 text-[11px] uppercase tracking-wide text-slate-500">
        <th class="px-4 py-3 font-semibold">Người nhận</th><th class="px-4 py-3 font-semibold">Trạng thái</th><th class="px-4 py-3 font-semibold">Giờ gửi</th>
      </tr></thead>
      <tbody class="divide-y divide-slate-100">${recipientRows}</tbody>
    </table></div>
  </div>
</div>${refresh}`;
}
