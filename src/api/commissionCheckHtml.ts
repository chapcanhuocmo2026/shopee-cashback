import type { CommissionCheckResult } from "../core/commissionCheck.js";
import { COMMISSION_CHECK_MAX_INPUT_LENGTH } from "../core/commissionCheck.js";
import { formatVnd } from "../core/money.js";
import { catalogThumbnailUrl } from "./catalogHtml.js";
import { escapeHtml, FAVICON_LINK, safeHttpsUrl } from "./htmlHelpers.js";

/**
 * Trang cong khai /tra-hoa-hong (2026-11-17, yeu cau chu bot): khach vang lai dan link Shopee, xem so tien hoan
 * uoc tinh, roi duoc moi vao group Zalo. KHONG tao link - xem commissionCheck.ts.
 *
 * Giao dien theo anh mock chu bot gui 2026-11-17 (ket qua nam TRONG cung the voi o nhap, 3 buoc ngang co icon,
 * nen co mang hong o hai goc), tren nen style cua trang tham chieu (font Be Vietnam Pro, mau nhan hong). CO Y khac
 * theme tim/toi cua dashboard user va /so-tay, nen khong dung pageShell.
 *
 * Cau chu trong mock KHONG chep nguyen: "hoan len den" (so la uoc tinh, co the thap hon), "an toan tuyet doi",
 * "uu dai hap dan" va "link mau" la noi qua hoac sai ngu canh. Anh tui Shopee trong mock la logo thuong hieu nen
 * thay bang anh san pham that.
 *
 * Mobile la man hinh CHINH (khach bam link tu bai dang/tin nhan tren dien thoai). Trang chay du khi khong co JS:
 * form POST thuong, script chi them nut "Dan" va trang thai "Dang tra...".
 *
 * Form POST ve "/tra-hoa-hong" KHONG kem "#ket-qua" (2026-11-17, chu bot bao loi): neo do cuon trang xuong ket qua,
 * day header, tieu de va o nhap ra khoi man hinh. Ket qua nam ngay duoi o nhap trong cung the nen khong can cuon.
 */

export interface CommissionCheckPageData {
  /** % chung khach nhan - doc LIVE tu settings nhu /so-tay, khong hardcode. */
  userSharePercent: number;
  /** Link moi vao group Zalo admin nhap o /admin/settings; khong hop le/rong thi an moi nut vao group. */
  zaloGroupUrl: string | null;
  /** false = tra hoa hong dang tat (thieu key/tat co): an form, chi con loi moi vao group. */
  lookupEnabled: boolean;
  /** Noi dung khach vua gui - dien lai vao o nhap. */
  submittedLink?: string;
  result?: CommissionCheckResult;
  /** Cau bao khi bi gioi han tan suat. */
  rateLimitMessage?: string;
}

/** Icon net manh kieu Lucide, ve tay (khong nap thu vien icon qua CDN). */
const ICON_PATHS = {
  logo: '<path d="M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z"/><path d="m15 9-6 6"/><path d="M9 9h.01"/><path d="M15 15h.01"/>',
  help: '<circle cx="12" cy="12" r="10"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
  sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/>',
  clipboard: '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>',
  check: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  cart: '<circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/>',
  gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5C10 3 12 8 12 8s2-5 4.5-5a2.5 2.5 0 0 1 0 5"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10"/><path d="m9 12 2 2 4-4"/>',
  alert: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
} as const;

function icon(name: keyof typeof ICON_PATHS, size = 20): string {
  return `<svg class="ic" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name]}</svg>`;
}

const PAGE_CSS = `
  *, *::before, *::after { box-sizing: border-box; }
  [hidden] { display: none !important; }
  :root {
    --ink: #1f2433; --muted: #6b7280; --line: #ece6ea; --field-line: #e3dde3;
    --accent: #f33465; --accent-deep: #e5175f; --accent-ink: #d6336c;
    --accent-soft: #fff1f5; --accent-soft-line: #f9c9d8; --page: #fff8fa;
  }
  html { -webkit-text-size-adjust: 100%; }
  body {
    margin: 0; color: var(--ink); background: var(--page);
    font-family: "Be Vietnam Pro", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    font-size: 16px; line-height: 1.5;
  }
  a { color: inherit; }
  .ic { flex-shrink: 0; }

  /* Mang hong o hai goc. overflow: hidden o .page de cac khoi tran ra ngoai khong tao cuon ngang. */
  .page { position: relative; overflow: hidden; min-height: 100vh; }
  .blob { position: absolute; z-index: 0; border-radius: 50%; pointer-events: none; }
  .blob-tl { width: 520px; height: 520px; left: -300px; top: -260px; background: radial-gradient(circle at 65% 65%, rgba(246, 120, 160, 0.30), rgba(255, 210, 225, 0.10) 70%); }
  .blob-tl-ring { width: 640px; height: 640px; left: -330px; top: -300px; border: 1.5px solid rgba(243, 52, 101, 0.10); }
  .blob-br { width: 560px; height: 560px; right: -320px; bottom: -280px; background: radial-gradient(circle at 35% 35%, rgba(246, 120, 160, 0.26), rgba(255, 210, 225, 0.08) 70%); }
  .blob-br-ring { width: 700px; height: 700px; right: -360px; bottom: -330px; border: 1.5px solid rgba(243, 52, 101, 0.10); }
  /* Man hep: hai vong tron vien mong cat ngang qua chu va nut, nhin nhu soi chi tren man hinh - chi giu o man rong. */
  .blob-tl-ring, .blob-br-ring { display: none; }
  .wrap { position: relative; z-index: 1; max-width: 1000px; margin: 0 auto; padding: 0 16px; }

  .top { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 16px 0; }
  .brand { display: inline-flex; align-items: center; gap: 10px; font-weight: 700; font-size: 15px; text-decoration: none; }
  .brand-mark {
    display: inline-flex; align-items: center; justify-content: center; width: 36px; height: 36px; border-radius: 10px;
    background: linear-gradient(135deg, var(--accent), var(--accent-deep)); color: #fff;
  }
  .top-link {
    display: inline-flex; align-items: center; gap: 6px; padding: 7px 14px; border-radius: 9999px;
    border: 1px solid var(--accent-soft-line); background: rgba(255, 255, 255, 0.7); color: var(--accent-ink);
    font-size: 13px; font-weight: 600; text-decoration: none;
  }

  .hero { padding: 8px 0 28px; text-align: center; }
  .pill {
    display: inline-flex; align-items: center; gap: 6px; margin-bottom: 14px; padding: 6px 14px; border-radius: 9999px;
    background: var(--accent-soft); color: var(--accent-ink); font-size: 12px; font-weight: 600;
  }
  h1 { margin: 0; font-size: clamp(1.5rem, 6.6vw, 3.125rem); font-weight: 800; line-height: 1.18; }
  h1 .line2 { display: block; color: var(--accent); }
  .hl { position: relative; display: inline-block; }
  .hl svg { position: absolute; left: -2%; bottom: -0.22em; width: 104%; height: 0.32em; }
  .sub { margin: 16px auto 22px; max-width: 34rem; color: var(--muted); font-size: 15px; }

  .card {
    background: #fff; border: 1px solid var(--line); border-radius: 20px; padding: 16px; text-align: left;
    box-shadow: 0 18px 40px -24px rgba(214, 51, 108, 0.35);
  }
  .check-row { display: flex; flex-wrap: wrap; gap: 10px; }
  .field {
    order: -1; flex: 1 1 100%; min-width: 0; height: 54px; padding: 0 16px; border: 1px solid var(--field-line);
    border-radius: 12px; background: #fff; color: var(--ink); font: inherit; font-size: 16px;
  }
  .field::placeholder { color: #a3a3ad; }
  .field:focus { outline: 2px solid rgba(243, 52, 101, 0.30); outline-offset: 1px; border-color: var(--accent); }
  .btn {
    display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 52px; padding: 8px 20px;
    border: 0; border-radius: 12px; font: inherit; font-weight: 600; line-height: 1.3; text-align: center;
    text-wrap: balance; cursor: pointer; text-decoration: none;
  }
  .btn-paste { flex: 0 0 auto; border: 1px solid var(--accent-soft-line); background: var(--accent-soft); color: var(--accent-ink); font-size: 15px; }
  .btn-primary {
    background: linear-gradient(to right, var(--accent), var(--accent-deep)); color: #fff; font-size: 16px;
    box-shadow: 0 10px 22px -12px rgba(229, 23, 95, 0.75);
  }
  .check-row .btn-primary { flex: 1 1 auto; }
  .btn-primary[disabled] { opacity: 0.6; cursor: progress; }
  .hint { margin: 10px 0 0; color: var(--muted); font-size: 13px; }

  .result { margin-top: 16px; padding-top: 16px; border-top: 1px solid var(--line); }
  .res-grid { display: grid; grid-template-columns: 88px 1fr; gap: 14px; align-items: center; }
  .res-tile {
    width: 88px; height: 88px; border-radius: 16px; overflow: hidden; display: flex; align-items: center; justify-content: center;
    background: linear-gradient(135deg, #fff1f5, #ffe1ea); color: var(--accent-ink); font-size: 34px;
  }
  .res-tile img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .res-tile.muted { background: #f4f4f6; color: #8b8b96; }
  .res-name {
    margin: 0 0 2px; color: var(--muted); font-size: 13px; overflow: hidden;
    display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical;
  }
  .res-label { margin: 0; font-size: 15px; font-weight: 600; }
  .amount { margin: 2px 0 6px; color: var(--accent); font-size: clamp(2rem, 9vw, 2.75rem); font-weight: 800; line-height: 1.1; }
  .res-check { display: flex; align-items: flex-start; gap: 6px; margin: 0; color: var(--muted); font-size: 13px; }
  .res-check .ic { color: var(--accent); margin-top: 1px; }
  .res-title { margin: 0 0 4px; font-size: 15px; font-weight: 700; }
  .res-text { margin: 0; color: var(--muted); font-size: 14px; }
  .res-cta { grid-column: 1 / -1; text-align: center; }
  .res-cta .btn { width: 100%; }
  .res-cta-note { margin: 8px 0 0; color: var(--muted); font-size: 12px; }
  .notice { margin: 0; font-weight: 500; }

  .steps { padding: 36px 0 12px; }
  .steps-title { display: flex; align-items: center; gap: 14px; margin: 0 0 22px; font-size: 1.25rem; font-weight: 800; text-align: center; justify-content: center; }
  .steps-title { white-space: nowrap; }
  .steps-title::before, .steps-title::after { content: ""; flex: 0 1 90px; min-width: 16px; height: 2px; border-radius: 2px; background: linear-gradient(to right, rgba(243, 52, 101, 0), rgba(243, 52, 101, 0.6)); }
  .steps-title::after { transform: scaleX(-1); }
  .steps ol { list-style: none; margin: 0; padding: 0; display: grid; gap: 16px; }
  .step { display: grid; grid-template-columns: 56px 1fr; gap: 14px; align-items: start; padding-left: 6px; }
  .step-icon {
    position: relative; width: 56px; height: 56px; border-radius: 16px; display: flex; align-items: center; justify-content: center;
    background: #fff; border: 1px solid var(--accent-soft-line); color: var(--accent); box-shadow: 0 8px 18px -12px rgba(214, 51, 108, 0.5);
  }
  .step-num {
    position: absolute; top: -8px; left: -8px; display: inline-flex; align-items: center; justify-content: center;
    width: 24px; height: 24px; border-radius: 9999px; background: var(--accent-soft); border: 1px solid var(--accent-soft-line);
    color: var(--accent-ink); font-size: 12px; font-weight: 800;
  }
  .step-title { margin: 2px 0 2px; font-size: 16px; font-weight: 700; }
  .step-text { margin: 0; color: var(--muted); font-size: 14px; }
  .step-arrow { display: none; }
  .cta-wrap { margin-top: 24px; text-align: center; }
  .cta-wrap .btn { width: 100%; }

  .foot { padding: 18px 0 28px; text-align: center; color: var(--muted); font-size: 12px; }
  .foot p { margin: 4px 0; display: flex; align-items: center; justify-content: center; gap: 6px; }

  @media (min-width: 720px) {
    .blob-tl-ring, .blob-br-ring { display: block; }
    .top { padding: 20px 0; }
    .hero { padding: 16px 0 36px; }
    .card { padding: 24px; }
    .check-row { flex-wrap: nowrap; }
    .field { order: 0; flex: 1 1 auto; height: 60px; }
    .btn { min-height: 60px; }
    .btn-paste { flex: 0 0 136px; }
    .check-row .btn-primary { flex: 0 0 200px; }
    .result { margin-top: 20px; padding-top: 20px; }
    .res-grid { grid-template-columns: 140px 1fr auto; gap: 22px; }
    .res-tile { width: 140px; height: 140px; font-size: 52px; }
    .res-cta { grid-column: auto; padding-left: 26px; border-left: 1px solid var(--line); min-width: 250px; }
    .steps ol { grid-template-columns: 1fr auto 1fr auto 1fr; gap: 8px; align-items: start; }
    .step { grid-template-columns: 1fr; justify-items: center; text-align: center; gap: 12px; padding-left: 0; }
    .step-icon { width: 64px; height: 64px; }
    .step-num { top: 18px; left: -46px; width: 34px; height: 34px; font-size: 14px; }
    .step-arrow { display: flex; align-self: center; margin-top: -24px; color: #b8b1bb; }
    .cta-wrap .btn { width: auto; min-width: 300px; }
  }
`;

/**
 * Script ES5 nho, chi la tang cuong: (1) nut "Dan" chi hien khi trinh duyet cho doc clipboard (can https), doc
 * loi thi dua con tro vao o nhap de khach tu dan; (2) khoa nut gui trong luc cho - mot luot tra co the mat vai
 * giay, bam lai lien tuc la ton han muc.
 */
const PAGE_SCRIPT = `
(function () {
  var form = document.getElementById("check-form");
  if (!form) return;
  var field = document.getElementById("link");
  var paste = document.getElementById("paste-btn");
  var submit = document.getElementById("check-submit");
  if (paste && navigator.clipboard && navigator.clipboard.readText) {
    paste.hidden = false;
    paste.addEventListener("click", function () {
      navigator.clipboard.readText().then(function (text) {
        if (text) field.value = text.trim();
        field.focus();
      }, function () { field.focus(); });
    });
  }
  form.addEventListener("submit", function () {
    if (!submit) return;
    submit.disabled = true;
    submit.textContent = "Đang tra…";
  });
})();
`;

/** Gach chan cong duoi chu cuoi cua tieu de (theo mock). */
const SWOOSH = `<svg viewBox="0 0 200 20" preserveAspectRatio="none" aria-hidden="true"><path d="M3 15 C 60 4, 140 4, 197 11" fill="none" stroke="#f33465" stroke-width="4" stroke-linecap="round" opacity=".55"/></svg>`;

function groupButton(groupUrl: string | null, label: string): string {
  if (!groupUrl) return "";
  return `<a class="btn btn-primary" href="${escapeHtml(groupUrl)}" target="_blank" rel="noopener">${icon("users")}${label}${icon("chevron", 18)}</a>`;
}

function productTile(imageUrl: string | null): string {
  const thumb = catalogThumbnailUrl(imageUrl);
  if (!thumb) return `<div class="res-tile" aria-hidden="true">🛍️</div>`;
  return `<div class="res-tile"><img src="${escapeHtml(thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer"></div>`;
}

function productName(name: string | null): string {
  return name ? `<p class="res-name" title="${escapeHtml(name)}">${escapeHtml(name)}</p>` : "";
}

function renderResult(result: CommissionCheckResult, groupUrl: string | null): string {
  if (result.kind === "estimate") {
    const cta = groupUrl
      ? `<div class="res-cta">${groupButton(groupUrl, "Vào group Zalo")}<p class="res-cta-note">Gửi link này cho bot để nhận link hoàn tiền</p></div>`
      : "";
    return `<div class="result" id="ket-qua"><div class="res-grid">
${productTile(result.imageUrl)}
<div>${productName(result.productName)}<p class="res-label">Ước tính được hoàn</p>
<p class="amount">~${formatVnd(result.userAmount)}</p>
<p class="res-check">${icon("check", 16)}<span>Số chốt theo giá bạn thực trả khi Shopee duyệt đơn.</span></p></div>
${cta}
</div>
<p class="res-cta-note" style="text-align:center;margin-top:14px">Trang này chỉ tra số tiền. Để được hoàn, bạn cần lấy link mua từ bot trong group.</p>
</div>`;
  }
  if (result.kind === "no_commission") {
    return `<div class="result" id="ket-qua"><div class="res-grid">
${productTile(result.imageUrl)}
<div>${productName(result.productName)}<p class="res-title">⚠️ Sản phẩm này shop chưa bật hoa hồng nên đơn sẽ không được hoàn tiền.</p>
<p class="res-text">Bạn thử tìm sản phẩm tương tự ở shop khác rồi dán link vào ô bên trên nhé.</p></div>
</div></div>`;
  }
  if (result.kind === "unavailable") {
    const cta = groupUrl ? `<div class="res-cta">${groupButton(groupUrl, "Vào group Zalo")}</div>` : "";
    return `<div class="result" id="ket-qua"><div class="res-grid">
<div class="res-tile muted">${icon("clock", 40)}</div>
<div><p class="res-title">Mình chưa tra được số tiền hoàn của sản phẩm này lúc này.</p>
<p class="res-text">Bạn thử lại sau ít phút, hoặc gửi link vào group để bot báo.</p></div>
${cta}
</div></div>`;
  }
  return messageResult(result.message);
}

function messageResult(message: string): string {
  return `<div class="result" id="ket-qua"><p class="res-check notice">${icon("alert", 18)}<span>${escapeHtml(message)}</span></p></div>`;
}

const STEPS: Array<{ icon: keyof typeof ICON_PATHS; title: string; text: (percent: number) => string }> = [
  { icon: "link", title: "Gửi link vào group", text: () => "Vào group Zalo, gửi link sản phẩm bạn muốn mua cho bot." },
  {
    icon: "cart",
    title: "Đặt hàng qua link bot",
    text: () => "Bấm link bot gửi lại rồi mua như bình thường, mã giảm giá vẫn dùng được.",
  },
  {
    icon: "gift",
    title: "Nhận hoàn tiền",
    text: (p) => `Đơn hoàn thành, bạn nhận ${p}% hoa hồng sau thuế và phí, rút về ngân hàng.`,
  },
];

function renderSteps(percent: number): string {
  const arrow = `<li class="step-arrow" aria-hidden="true">${icon("chevron", 26)}</li>`;
  const items = STEPS.map(
    (s, i) => `<li class="step"><div class="step-icon">${icon(s.icon, 28)}<span class="step-num">${i + 1}</span></div>
<div><p class="step-title">${s.title}</p><p class="step-text">${s.text(percent)}</p></div></li>`
  );
  return items.join(arrow);
}

export function renderCommissionCheckPage(data: CommissionCheckPageData): string {
  const groupUrl = safeHttpsUrl(data.zaloGroupUrl);
  const outcome = data.rateLimitMessage
    ? messageResult(data.rateLimitMessage)
    : data.result
      ? renderResult(data.result, groupUrl)
      : "";
  const card = data.lookupEnabled
    ? `<div class="card">
<form id="check-form" method="post" action="/tra-hoa-hong">
<div class="check-row">
<button type="button" class="btn btn-paste" id="paste-btn" hidden>${icon("clipboard")}Dán</button>
<input class="field" id="link" name="link" type="text" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="${COMMISSION_CHECK_MAX_INPUT_LENGTH}" required placeholder="Dán link sản phẩm Shopee…" aria-label="Link sản phẩm Shopee" value="${escapeHtml(data.submittedLink ?? "")}">
<button type="submit" class="btn btn-primary" id="check-submit">${icon("search")}Tra hoàn tiền</button>
</div>
<p class="hint">Mở sản phẩm trong app Shopee, bấm Chia sẻ, chọn Sao chép liên kết rồi dán vào đây.</p>
</form>
${outcome}
</div>`
    : `<div class="card"><div class="res-grid">
<div class="res-tile muted">${icon("clock", 40)}</div>
<div><p class="res-title">Trang tra hoàn tiền đang tạm nghỉ.</p>
<p class="res-text">Bạn vẫn có thể gửi link sản phẩm vào group để bot báo số tiền hoàn.</p></div>
${groupUrl ? `<div class="res-cta">${groupButton(groupUrl, "Vào group Zalo")}</div>` : ""}
</div></div>`;

  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Tra hoàn tiền Shopee</title>
${FAVICON_LINK}
<meta name="description" content="Dán link sản phẩm Shopee để xem trước số tiền hoàn ước tính khi mua qua group hoàn tiền.">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:wght@400;500;600;700;800&display=swap" rel="stylesheet">
<style>${PAGE_CSS}</style>
</head>
<body>
<div class="page">
<div class="blob blob-tl"></div><div class="blob blob-tl-ring"></div>
<div class="blob blob-br"></div><div class="blob blob-br-ring"></div>
<div class="wrap">
<header class="top">
<a class="brand" href="/tra-hoa-hong"><span class="brand-mark">${icon("logo", 20)}</span>Tra hoàn tiền</a>
<a class="top-link" href="/so-tay">${icon("help", 16)}Hướng dẫn</a>
</header>
<main>
<section class="hero">
<span class="pill">${icon("sparkle", 14)}Hoàn tiền đơn Shopee qua group Zalo</span>
<h1>Dán link sản phẩm<span class="line2">Xem được hoàn bao <span class="hl">nhiêu${SWOOSH}</span></span></h1>
<p class="sub">Tra trước số tiền hoàn ước tính cho món Shopee bạn sắp mua, miễn phí và không cần đăng nhập.</p>
${card}
</section>
<section class="steps">
<h2 class="steps-title">Nhận hoàn tiền thế nào?</h2>
<ol>${renderSteps(data.userSharePercent)}</ol>
${groupUrl ? `<div class="cta-wrap">${groupButton(groupUrl, "Vào group Zalo")}</div>` : ""}
</section>
</main>
<footer class="foot">
<p>${icon("shield", 14)}Không cần đăng nhập, trang không lưu link bạn tra.</p>
<p>Số tiền trên trang là ước tính, có thể thay đổi theo giá thực trả và chính sách của sàn.</p>
</footer>
</div>
</div>
<script>${PAGE_SCRIPT}</script>
</body>
</html>`;
}
