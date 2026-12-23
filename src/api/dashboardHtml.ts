import { entryItemsKey, entryItemsReconcile, type CommissionEntryItem } from "../core/entryItems.js";
import { getMerchantConfig } from "../core/merchants.js";
import type { CommissionEntry, Platform, UserWithdrawal, WithdrawalOrderLine, WithdrawalRequest } from "../core/types.js";
import { VIETNAM_BANKS } from "../core/vietnamBanks.js";
import { addDaysToVnIso, formatVnDateDdMm, formatVnDateIso, todayVnIso } from "../core/vietnamDate.js";
import type { SavedBankAccount } from "../core/ledgerStore.js";
import {
  copyButton,
  escapeHtml,
  FAVICON_LINK,
  formatDateTime,
  formatDateTimeParts,
  formatVnd,
  normalizeSearchText,
  statusBadge,
} from "./htmlHelpers.js";
import type { CatalogProduct } from "../core/catalog.js";
import { CATALOG_CSS, renderCatalogSection } from "./catalogHtml.js";
import {
  HANDBOOK_CONTENT_CSS,
  HANDBOOK_CONTENT_MOBILE_CSS,
  renderHandbookChips,
  renderHandbookContent,
  type HandbookPageData,
} from "./handbookHtml.js";
import { formatPartnerValidity } from "../core/partnerStatus.js";
import { GUIDE_VIDEO_CSS, GUIDE_VIDEO_SCRIPT, renderGuideVideo } from "./guideVideo.js";

/**
 * Trang dashboard viet tay bang HTML thuan (khong dung templating lib, giong cach
 * replyText.ts viet tay message chat). Khong co input tu do nao cua user duoc render
 * (merchant/status la enum, so tien la number, ngay thang duoc format server-side) nen
 * khong can them buoc escape HTML - NGOAI TRU productName, do admin tu go tay nen co the
 * chua ky tu dac biet, luon di qua escapeHtml() truoc khi render.
 * Theme toi/tim tham khao 1 template artifact user cung cap (2026-08-17); lam lai 2026-10-07 theo
 * anh tham chieu cua user: the so du to mau theo tong + "Kha dung" phat sang, hop thong bao co icon,
 * the don chia cot co duong ke giua, "Ban nhan" vang am lam diem nhan (2026-10-07: bo ngoi sao trang tri goc the theo yeu cau user).
 */

function receivedPercent(entry: CommissionEntry): string {
  // Ty le DA CHOT cua don (2026-10-01) - chinh xac tuyet doi. Suy nguoc chi la duong lui cho entry
  // ghi truoc khi co cot nay, xem taxPercentOf().
  if (entry.userSharePercent !== null) return `${entry.userSharePercent}%`;
  if (entry.afterTaxAmount <= 0) return "—";
  return `${Math.round((entry.userShareAmount / entry.afterTaxAmount) * 100)}%`;
}

/**
 * % thue cua don, uu tien ty le DA CHOT trong DB (2026-10-01). Chi suy nguoc tu so tien cho entry cu
 * chua co 3 cot % - va suy nguoc thi SAI khi hoa hong nho: thue 10% cua 7d lam tron con 1d, suy
 * nguoc ra 14%. Do la ly do uu tien so chot chu khong phai chi de cho gon.
 */
function taxPercentOf(entry: CommissionEntry): number {
  return (
    entry.taxPercent ??
    (entry.commissionAmount > 0 ? Math.round((entry.taxAmount / entry.commissionAmount) * 100) : 0)
  );
}

/**
 * Tach ly do huy tu note (dang "reversed: <ly do>" hoac "<note admin cu> | reversed: <ly do>",
 * xem reverseCommissionEntry() trong ledgerStore.ts) - chi user xem duoc khi don da "reversed"
 * (rui ro so 9 trong rui-ro-can-giai-quyet.md, quyet dinh 2026-08-19 dao nguoc lai quyet dinh
 * truoc do la khong hien thi ly do huy).
 */
function cancelReason(entry: CommissionEntry): string | null {
  if (entry.status !== "reversed" || !entry.note) return null;
  const marker = "reversed: ";
  const idx = entry.note.indexOf(marker);
  return idx === -1 ? entry.note : entry.note.slice(idx + marker.length);
}

/**
 * Che ID user tren dashboard: che 4 ky tu dau + 4 ky tu cuoi bang "****", chi hien phan o giua
 * (vd 1234567890123456789 -> ****56789012345****). ID tu 8 ky tu tro xuong thi khong con phan giua de hien -> che het.
 */
export function maskUserId(userId: string): string {
  const chars = Array.from(userId);
  if (chars.length <= 8) return "****";
  return `****${chars.slice(4, -4).join("")}****`;
}

/** Vo trang chung cua trang user (nen tim + glow). `extraCss` la CSS rieng cua tung trang (vd trang Tips). */
export function pageShell(title: string, body: string, extraCss = ""): string {
  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<title>${title}</title>
${FAVICON_LINK}
<style>
  :root {
    --bg: oklch(0.13 0.02 285);
    /* "Kinh" (glass) card dung chung cho .card/.order-card/.withdraw-form - nen mo + backdrop-filter
       blur. Ban 2026-10-07 (feedback UI cua user) sang + day hon ban cu de the noi ro khoi nen. */
    --card-bg: oklch(0.27 0.035 290 / 0.55);
    --card-border: oklch(1 0 0 / 0.12);
    --card-shadow: 0 10px 30px oklch(0 0 0 / 0.3), inset 0 1px 0 oklch(1 0 0 / 0.06);
    --text: oklch(0.95 0.01 280);
    --text-soft: oklch(0.86 0.01 280);
    --text-muted: oklch(0.74 0.015 280);
    --text-dim: oklch(0.66 0.015 280);
    --divider: oklch(1 0 0 / 0.1);
    --accent: oklch(0.76 0.16 310);
    --accent-soft: oklch(1 0 0 / 0.08);
    --success: oklch(0.8 0.15 150);
    --success-soft: oklch(0.45 0.12 150 / 0.28);
    --warning: oklch(0.8 0.14 65);
    --warning-soft: oklch(0.45 0.11 65 / 0.28);
    --info: oklch(0.88 0.04 250);
    --danger: oklch(0.8 0.14 25);
    --danger-soft: oklch(0.45 0.11 25 / 0.28);
    /* "Ban nhan" - ket qua cuoi cung cua moi don, mau vang am de la diem nhan mat dung dau tien. */
    --highlight: oklch(0.86 0.14 85);
    --shopee: #ee4d2d;
  }
  * { box-sizing: border-box; }
  html { background: var(--bg); }
  body {
    margin: 0;
    font-family: -apple-system, "Inter", system-ui, sans-serif;
    /* Nen gradient tim (tren) -> den sau (duoi) thay vi mau phang, cac khoi glow ben duoi phu len. */
    background: linear-gradient(180deg, oklch(0.22 0.07 295) 0%, oklch(0.15 0.035 288) 40%, var(--bg) 100%);
    color: var(--text);
    position: relative;
    min-height: 100vh;
    /* chi chan ngang (cac khoi glow tran ra ngoai canh trai/phai) - de nguyen cuon doc binh
       thuong, tranh loi cuon tren mobile Safari neu dung overflow:hidden ca 2 chieu tren body. */
    overflow-x: hidden;
  }
  /* Vung sang mo phia sau noi dung - 3 khoi tron blur + 1 lop hat sang, deu position:absolute so
     voi body nen khong choan layout. */
  .bg-glow { position: absolute; border-radius: 50%; pointer-events: none; }
  .bg-glow-1 {
    top: -200px; left: -150px; width: 600px; height: 600px;
    background: radial-gradient(circle, oklch(0.58 0.17 300 / 0.5), transparent 70%);
    filter: blur(40px); animation: glow1 6s ease-in-out infinite;
  }
  .bg-glow-2 {
    top: 20%; right: -200px; width: 650px; height: 650px;
    background: radial-gradient(circle, oklch(0.68 0.17 70 / 0.32), transparent 70%);
    filter: blur(50px); animation: glow2 7s ease-in-out infinite;
  }
  .bg-glow-3 {
    bottom: -250px; left: 20%; width: 700px; height: 700px;
    background: radial-gradient(circle, oklch(0.52 0.16 260 / 0.42), transparent 70%);
    filter: blur(50px); animation: glow1 8s ease-in-out infinite reverse;
  }
  /* "Hat min" tao do sau: 3 lop cham voi kich thuoc/khoang cach/do sang khac nhau, luoi lech nhau
     nen khong ra hoa van deu tap nhu 1 lop cham duy nhat. */
  .bg-dots {
    position: absolute; inset: 0; pointer-events: none;
    background-image:
      radial-gradient(oklch(1 0 0 / 0.05) 1px, transparent 1.5px),
      radial-gradient(oklch(0.9 0.08 300 / 0.35) 1px, transparent 1.6px),
      radial-gradient(oklch(1 0 0 / 0.45) 1.2px, transparent 2px);
    background-size: 26px 26px, 113px 97px, 241px 263px;
    background-position: 0 0, 37px 59px, 151px 23px;
  }
  @keyframes glow1 { 0%, 100% { transform: translate(0, 0) scale(1); } 50% { transform: translate(70px, -55px) scale(1.25); } }
  @keyframes glow2 { 0%, 100% { transform: translate(0, 0) scale(1); } 50% { transform: translate(-80px, 65px) scale(1.2); } }
  .page-content {
    position: relative;
    z-index: 1;
    max-width: 780px;
    margin: 0 auto;
    padding: 2rem 1rem 4rem;
  }
  h1 { font-size: 1.75rem; font-weight: 700; margin: 0; color: #fff; }
  .subtitle { color: var(--text-muted); font-size: 0.9375rem; margin: 0.35rem 0 0.3rem; }
  .identity-line { color: var(--text-dim); font-size: 0.75rem; margin: 0.25rem 0 0.875rem; overflow-wrap: anywhere; }
  .card, .order-card {
    background: var(--card-bg);
    -webkit-backdrop-filter: blur(16px);
    backdrop-filter: blur(16px);
    border: 1px solid var(--card-border);
    box-shadow: var(--card-shadow);
  }
  .card {
    border-radius: 18px;
    padding: 1.25rem;
    margin-bottom: 1.25rem;
  }
  /* (2026-11-04) Bo cuc COMPACT theo file tham chieu cua chu bot: muc tieu la man dien thoai dau tien
     thay duoc nhieu don nhat. Mau/nen giu nguyen, chi thu nho khoang cach + co chu.
     4 the so du: moi the 1 tong mau rieng (nen pha mau + vien + so cung tong) de phan biet ngay ca
     khi chua doc nhan. "Kha dung" la the DUY NHAT phat sang - con so user can thay dau tien. */
  .totals { display: grid; grid-template-columns: repeat(4, 1fr); gap: 0.5rem; margin-bottom: 0.625rem; }
  @media (max-width: 560px) { .totals { grid-template-columns: repeat(2, 1fr); } }
  .stat {
    --tone: oklch(1 0 0);
    border-radius: 14px; padding: 0.5rem 0.75rem 0.5625rem; min-width: 0;
    background: linear-gradient(160deg, color-mix(in oklch, var(--tone) 16%, transparent), color-mix(in oklch, var(--tone) 5%, transparent)), oklch(0.18 0.03 285 / 0.6);
    -webkit-backdrop-filter: blur(16px);
    backdrop-filter: blur(16px);
    border: 1px solid color-mix(in oklch, var(--tone) 38%, transparent);
    box-shadow: 0 4px 14px oklch(0 0 0 / 0.22);
  }
  .stat .label {
    font-size: 0.625rem; text-transform: uppercase; letter-spacing: 0.06em; font-weight: 700;
    color: color-mix(in oklch, var(--tone) 40%, var(--text-muted)); margin-bottom: 0.125rem;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  /* (2026-11-15, chu bot) So tien net mong hon cho gon: 800 -> 650. */
  .stat .value { font-size: 1.125rem; font-weight: 650; line-height: 1.25; color: var(--tone); overflow-wrap: anywhere; }
  .stat.accent { --tone: var(--accent); }
  .stat.warning { --tone: var(--warning); }
  .stat.info { --tone: var(--info); }
  .stat.success { --tone: var(--success); }
  .stat.accent {
    border: 1.5px solid color-mix(in oklch, var(--accent) 85%, white);
    box-shadow: 0 0 0 1px oklch(0.76 0.16 310 / 0.25), 0 0 18px oklch(0.7 0.2 310 / 0.4), inset 0 0 14px oklch(0.7 0.2 310 / 0.16);
  }
  .stat.accent .value { font-size: 1.25rem; color: oklch(0.82 0.15 320); text-shadow: 0 0 14px oklch(0.7 0.22 315 / 0.7); }
  /* The "Dang tam giu" (chi co khi > 0) la the thu 5: nam rieng 1 hang ngang duoi luoi, nhan trai - so phai,
     de luoi 2x2 khong bi le 1 o. */
  .stat-wide { grid-column: 1 / -1; display: flex; align-items: baseline; justify-content: space-between; gap: 0.75rem; }
  .stat-wide .label { margin-bottom: 0; }
  .order-list { display: flex; flex-direction: column; gap: 0.625rem; }
  .order-card { border-radius: 14px; padding: 0.625rem 0.75rem 0.5rem; }
  .order-card-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 0.5rem; margin-bottom: 0.375rem; }
  .order-head {
    display: flex; align-items: center; flex-wrap: wrap; gap: 0.25rem 0.4375rem; min-width: 0;
    color: var(--text-dim); font-size: 0.75rem;
  }
  .order-id {
    font-family: ui-monospace, "SF Mono", Menlo, monospace; font-weight: 700; font-size: 0.75rem; letter-spacing: -0.01em;
    color: var(--accent); background: oklch(0.76 0.16 310 / 0.14); padding: 0.125rem 0.375rem; border-radius: 6px;
    overflow-wrap: anywhere;
  }
  .order-meta { display: inline-flex; align-items: center; gap: 0.375rem; flex-wrap: wrap; white-space: nowrap; }
  /* Badge + ngay mo khoa xep doc, canh phai. */
  .badge-wrap { display: flex; flex-direction: column; align-items: flex-end; gap: 0.1875rem; flex-shrink: 0; }
  .unlock-date { font-size: 0.6875rem; color: var(--text-dim); white-space: nowrap; }
  .merchant { display: inline-flex; align-items: center; gap: 0.25rem; color: var(--text-muted); font-weight: 600; }
  .merchant-shopee { color: var(--shopee); }
  .merchant svg { width: 12px; height: 12px; flex-shrink: 0; }
  /* Ten san pham 1 dong, bam vao de xem du (ten Shopee rat dai, 2-3 dong moi the la ly do chinh man hinh chi thay 2 don). */
  .order-card-product {
    color: var(--text); font-size: 0.8125rem; font-weight: 600; line-height: 1.4; margin: 0 0 0.5rem;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer;
  }
  .order-card-product.is-open { white-space: normal; overflow-wrap: anywhere; }
  /* Hang 3 so chinh LA <summary> cua khoi chi tiet: bam bat ky dau tren hang (khong chi nut nho) deu mo/dong,
     va khong can JS. */
  .order-detail > summary {
    list-style: none; display: flex; align-items: center; gap: 0.5rem; cursor: pointer;
    padding-top: 0.5rem; border-top: 1px solid var(--divider);
  }
  .order-detail > summary::-webkit-details-marker { display: none; }
  .order-stats { flex: 1; min-width: 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.5rem; }
  .order-stats .label, .detail-grid .label {
    display: flex; align-items: center; gap: 0.25rem;
    font-size: 0.625rem; font-weight: 500; color: var(--text-muted); line-height: 1.2;
    margin-bottom: 0.1875rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .order-stats .value { font-size: 0.8125rem; font-weight: 600; color: var(--text); white-space: nowrap; }
  .order-stats .label-receive { color: color-mix(in oklch, var(--highlight) 70%, var(--text-muted)); font-weight: 700; }
  .order-stats .value.amount-highlight { font-size: 0.9375rem; font-weight: 650; line-height: 1.15; color: var(--highlight); }
  /* Don da huy: van hien so de doi chieu nhung gach ngang + mo - to vang "ket qua" se doc nham
     thanh tien da nhan (cung quy tac voi /admin/orders). */
  .order-stats .value.amount-void { font-size: 0.9375rem; line-height: 1.15; color: var(--text-dim); text-decoration: line-through; }
  .detail-toggle {
    flex-shrink: 0; font-size: 0.6875rem; font-weight: 600; white-space: nowrap; color: var(--text-soft);
    background: oklch(1 0 0 / 0.07); border: 1px solid oklch(1 0 0 / 0.16); border-radius: 8px; padding: 0.25rem 0.5rem;
  }
  .detail-toggle::after { content: " ▾"; }
  .order-detail[open] .detail-toggle::after { content: " ▴"; }
  .detail-panel {
    margin: 0.5rem -0.75rem -0.5rem; padding: 0.5rem 0.75rem 0.625rem;
    border-top: 1px dashed var(--card-border); background: oklch(0 0 0 / 0.18); border-radius: 0 0 14px 14px;
  }
  .detail-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0.5rem; }
  .detail-grid .value { font-size: 0.75rem; font-weight: 600; color: var(--text-soft); }
  .detail-extra { margin-top: 0.5rem; font-size: 0.75rem; color: var(--text-muted); }
  .order-items { margin: 0.375rem 0 0; }
  .order-items summary {
    cursor: pointer; list-style: none; color: var(--accent);
    font-size: 0.75rem; font-weight: 600; padding: 0.25rem 0;
  }
  .order-items summary::-webkit-details-marker { display: none; }
  .order-items summary::before { content: "▸ "; }
  .order-items[open] summary::before { content: "▾ "; }
  .order-items ul { list-style: none; margin: 0.25rem 0 0; padding: 0; }
  .order-item { border-top: 1px solid var(--card-border); padding: 0.5rem 0; }
  .item-name { font-size: 0.8125rem; line-height: 1.4; color: var(--text); overflow-wrap: anywhere; }
  .item-qty { color: var(--text-dim); font-weight: 400; }
  .item-figures {
    display: flex; flex-wrap: wrap; gap: 0.125rem 1rem; margin-top: 0.1875rem;
    font-size: 0.75rem; color: var(--text-muted);
  }
  .item-figures b { color: var(--text); font-weight: 600; }
  .order-item-void .item-name, .order-item-void .item-figures {
    color: var(--text-dim); text-decoration: line-through; opacity: 0.7;
  }
  .order-item-total .item-name { font-weight: 600; }
  .cancel-reason { color: var(--danger); font-size: 0.75rem; margin-top: 0.375rem; }
  .cancel-label { color: var(--text-muted); }
  .debt-note { color: var(--warning); font-size: 0.8125rem; margin: 0; line-height: 1.5; }
  /* Icon copy ve bang mask (khong nhoi SVG vao markup): copyButton() doi textContent thanh "Da copy"
     sau khi bam - neu icon la phan tu con thi se bi xoa mat theo. */
  .copy-btn {
    display: inline-flex; align-items: center; gap: 0.25rem;
    background: oklch(1 0 0 / 0.07); color: var(--text-soft); border: 1px solid oklch(1 0 0 / 0.16);
    border-radius: 6px; padding: 0.125rem 0.4375rem; font-size: 0.6875rem; font-weight: 600;
    font-family: inherit; cursor: pointer; box-shadow: none; line-height: 1.4;
  }
  .copy-btn::before {
    content: ""; width: 12px; height: 12px; flex-shrink: 0; background: currentColor;
    -webkit-mask: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'><rect width='14' height='14' x='8' y='8' rx='2'/><path d='M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2'/></svg>") center / contain no-repeat;
    mask: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'><rect width='14' height='14' x='8' y='8' rx='2'/><path d='M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2'/></svg>") center / contain no-repeat;
  }
  .copy-btn:hover { background: oklch(1 0 0 / 0.12); filter: none; }
  .proof-link { color: var(--accent); font-weight: 600; text-decoration: none; }
  .proof-link:hover { text-decoration: underline; }
  /* Thanh loc trang thai don (loc phia trinh duyet, xem ORDER_TABS_SCRIPT). Khong JS thi cac nut vo tac dung
     va moi don van hien - khong mat gi. (2026-11-15) Rong bang the don ben duoi (truoc la fit-content nen hut vai
     px), cac nut gian deu lap day hang; nut khong co lai nen man qua hep thi cuon ngang nhu cu. */
  .order-tabs {
    display: flex; gap: 0.25rem; padding: 0.25rem; margin: 0 0 0.625rem;
    overflow-x: auto; scrollbar-width: none;
    background: var(--card-bg); border: 1px solid var(--card-border); border-radius: 12px;
    -webkit-backdrop-filter: blur(16px); backdrop-filter: blur(16px);
  }
  .order-tabs::-webkit-scrollbar { display: none; }
  .order-tab {
    flex: 1 0 auto; white-space: nowrap; font-family: inherit; line-height: 1.2;
    background: transparent; color: var(--text-soft); border: 0; box-shadow: none;
    border-radius: 8px; padding: 0.375rem 0.625rem; font-size: 0.75rem; font-weight: 600;
  }
  .order-tab .count { margin-left: 0.25rem; color: var(--text-dim); font-weight: 700; }
  .order-tab[aria-pressed="true"] { background: var(--accent); color: #fff; }
  .order-tab[aria-pressed="true"] .count { color: oklch(1 0 0 / 0.85); }
  /* Thanh trang (script tu ve). 36px x toi da 9 o + khe 4px = 356px, vua khung 390px tru le trang. */
  .order-pager { display: flex; justify-content: center; align-items: center; flex-wrap: wrap; gap: 0.25rem; margin-top: 0.75rem; }
  .order-pager:empty { display: none; }
  .pager-btn {
    min-width: 36px; height: 36px; padding: 0 0.5rem; border-radius: 10px; font-family: inherit;
    font-size: 0.8125rem; font-weight: 700; line-height: 1; box-shadow: none;
    background: var(--card-bg); color: var(--text-soft); border: 1px solid var(--card-border);
    -webkit-backdrop-filter: blur(16px); backdrop-filter: blur(16px);
  }
  .pager-btn.is-current { background: var(--accent); color: #fff; border-color: transparent; }
  .pager-btn:disabled { opacity: 0.35; }
  .pager-gap { color: var(--text-dim); padding: 0 0.125rem; }
  .form-field { display: flex; flex-direction: column; gap: 0.375rem; }
  .form-field label {
    font-size: 0.75rem; font-weight: 600; letter-spacing: 0.02em; color: var(--text-muted);
  }
  .form-field input, .form-field select {
    background: oklch(0.2 0.02 280 / 0.6); color: var(--text); border: 1px solid var(--card-border);
    border-radius: 10px; padding: 0.625rem 0.75rem; font-size: 1rem; font-family: inherit;
  }
  .form-field input:focus, .form-field select:focus { outline: 2px solid var(--accent); outline-offset: 1px; }
  .muted { color: var(--text-dim); font-size: 0.8125rem; margin-top: 0.25rem; }
  .badge {
    display: inline-block;
    padding: 0.1875rem 0.5625rem;
    border-radius: 999px;
    font-size: 0.6875rem;
    font-weight: 700;
    white-space: nowrap;
    border: 1px solid transparent;
  }
  .badge-success { background: var(--success-soft); color: var(--success); border-color: oklch(0.8 0.15 150 / 0.3); }
  .badge-warning { background: var(--warning-soft); color: var(--warning); border-color: oklch(0.8 0.14 65 / 0.3); }
  .badge-danger { background: var(--danger-soft); color: var(--danger); border-color: oklch(0.8 0.14 25 / 0.3); }
  /* Hop thong bao (tich luy them / dang cho rut / loi): icon tron dac + chu, cung 1 cong thuc
     nen mo + vien theo tone, chi doi hue. */
  .notice {
    --tone: var(--warning);
    display: flex; align-items: flex-start; gap: 0.5rem;
    background: color-mix(in oklch, var(--tone) 10%, oklch(0.18 0.03 285 / 0.6));
    -webkit-backdrop-filter: blur(16px); backdrop-filter: blur(16px);
    color: color-mix(in oklch, var(--tone) 35%, white);
    border: 1px solid color-mix(in oklch, var(--tone) 45%, transparent);
    border-radius: 12px; padding: 0.5625rem 0.75rem; margin: 0 0 0.625rem; font-size: 0.8125rem; line-height: 1.45;
  }
  .notice-danger { --tone: var(--danger); }
  .notice-success { --tone: var(--success); }
  .notice-icon {
    flex-shrink: 0; width: 18px; height: 18px; margin-top: 0.0625rem; border-radius: 50%;
    background: var(--tone); color: oklch(0.2 0.03 60);
    display: inline-flex; align-items: center; justify-content: center;
    font-size: 0.75rem; font-weight: 800; line-height: 1;
  }
  /* Thong bao dieu kien rut + nut "Rut tien" chung 1 hang (giong file tham chieu). */
  .withdraw-bar { align-items: center; margin-bottom: 0.875rem; }
  .withdraw-bar > .notice-icon { margin-top: 0; }
  .withdraw-bar-body { flex: 1; min-width: 0; }
  /* Thanh tien do: doan dac = Kha dung, doan nhat = tien dang cho san duyet/dang tam giu (chua chac, nen nhat
     hon). Chi la minh hoa (aria-hidden) - con so that nam trong cau chu ngay phia tren. */
  .progress {
    display: flex; height: 6px; margin-top: 0.375rem; border-radius: 999px; overflow: hidden;
    background: oklch(1 0 0 / 0.12);
  }
  .progress-fill { background: linear-gradient(90deg, var(--accent), var(--warning)); }
  .progress-soft { background: color-mix(in oklch, var(--warning) 38%, transparent); }
  .withdraw-bar button { flex-shrink: 0; padding: 0.5rem 0.9375rem; font-size: 0.8125rem; border-radius: 10px; }
  .warning-note { color: var(--text-dim); font-size: 0.75rem; margin: 0 0 0.625rem; }
  .empty { color: var(--text-muted); font-size: 0.9375rem; padding: 1rem 0; text-align: center; }
  button {
    background: var(--accent);
    color: #fff;
    border: none;
    border-radius: 12px;
    padding: 0.75rem 1.5rem;
    font-size: 0.9375rem;
    font-weight: 600;
    cursor: pointer;
    box-shadow: 0 4px 14px oklch(0.75 0.13 300 / 0.35);
  }
  button:hover { filter: brightness(1.08); }
  button:disabled {
    cursor: not-allowed; opacity: 0.55; box-shadow: none; filter: none;
  }
  /* Popup rut tien (<dialog> goc cua trinh duyet): man hep la "bottom sheet" truot tu duoi len, man rong o giua. */
  .withdraw-dialog {
    width: min(440px, calc(100vw - 1.5rem)); max-height: calc(100vh - 2rem); overflow-y: auto;
    padding: 0; border-radius: 18px; border: 1px solid var(--card-border);
    background: oklch(0.21 0.04 290 / 0.98); color: var(--text);
    box-shadow: 0 24px 60px oklch(0 0 0 / 0.5);
  }
  .withdraw-dialog::backdrop { background: oklch(0.1 0.02 285 / 0.7); -webkit-backdrop-filter: blur(4px); backdrop-filter: blur(4px); }
  @media (max-width: 560px) {
    .withdraw-dialog { width: 100%; max-width: 100%; margin: auto 0 0; border-radius: 18px 18px 0 0; border-bottom: 0; }
  }
  .withdraw-form { display: flex; flex-direction: column; gap: 0.875rem; padding: 1rem 1.125rem 1.25rem; }
  .dialog-head { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; }
  .dialog-head h2 { margin: 0; font-size: 1.0625rem; font-weight: 700; color: #fff; }
  .dialog-close {
    background: oklch(1 0 0 / 0.08); color: var(--text-soft); border: 1px solid oklch(1 0 0 / 0.14); box-shadow: none;
    width: 32px; height: 32px; padding: 0; border-radius: 50%; font-size: 1.125rem; line-height: 1; font-family: inherit;
  }
  .dialog-amount {
    display: flex; align-items: baseline; justify-content: space-between; gap: 0.75rem;
    padding: 0.625rem 0.75rem; border-radius: 12px; font-size: 0.8125rem; color: var(--text-muted);
    background: oklch(0.76 0.16 310 / 0.12); border: 1px solid oklch(0.76 0.16 310 / 0.35);
  }
  .dialog-amount strong { font-size: 1.25rem; font-weight: 800; color: oklch(0.82 0.15 320); }
  .withdraw-form button[type="submit"] { width: 100%; }
  /* Hang tieu de: tieu de ben trai, nut Tips (pill) ben phai; man hep thi nut xuong dong chu khong day tieu de. */
  .page-head { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; flex-wrap: wrap; }
  .tips-pill {
    position: relative; isolation: isolate;
    display: inline-flex; align-items: center; gap: 0.4rem;
    min-height: 44px; padding: 0 1.1rem; border-radius: 999px;
    background: oklch(0.5 0.14 300 / 0.35);
    border: 1px solid oklch(1 0 0 / 0.22);
    box-shadow: 0 0 18px oklch(0.6 0.17 300 / 0.35), inset 0 1px 0 oklch(1 0 0 / 0.12);
    -webkit-backdrop-filter: blur(10px); backdrop-filter: blur(10px);
    color: var(--text); text-decoration: none; font-size: 0.9375rem; font-weight: 600;
    white-space: nowrap;
    animation: pill-breathe 2.4s ease-in-out infinite;
  }
  /* Hao quang toa ra: 2 vong lech pha nhau nua chu ky. Ve bang box-shadow chu KHONG bang transform: scale - phan
     phong to cua transform tinh vao vung cuon cua trang, nut nam sat mep phai se keo trang cuon ngang tren mobile. */
  .tips-pill::before, .tips-pill::after {
    content: ""; position: absolute; inset: -1px; border-radius: inherit; pointer-events: none; z-index: -1;
    animation: pill-halo 2.4s ease-out infinite;
  }
  .tips-pill::after { animation-delay: 1.2s; }
  @keyframes pill-halo {
    0% { box-shadow: 0 0 0 0 oklch(0.8 0.17 320 / 0.55); }
    100% { box-shadow: 0 0 0 16px oklch(0.8 0.17 320 / 0); }
  }
  @keyframes pill-breathe {
    0%, 100% { box-shadow: 0 0 18px oklch(0.6 0.17 300 / 0.35), inset 0 1px 0 oklch(1 0 0 / 0.12); }
    50% { box-shadow: 0 0 30px oklch(0.7 0.19 315 / 0.65), inset 0 1px 0 oklch(1 0 0 / 0.12); }
  }
  @media (prefers-reduced-motion: reduce) {
    .tips-pill, .tips-pill::before, .tips-pill::after { animation: none; }
  }
  .tips-pill:active { filter: brightness(1.15); }
  /* Chi khi co nut Tips: thu nho tieu de theo be rong man hinh de nut van nam CUNG HANG tren dien thoai ~360-430px
     (do that o khung 390px: tieu de 1.75rem + nut vuot 358px nen nut rot xuong dong). Khong co nut thi tieu de y nhu cu. */
  .page-head.has-tips h1 { font-size: clamp(1.35rem, 5.6vw, 1.75rem); }
  button:disabled:hover { filter: none; }
${extraCss}
</style>
</head>
<body>
<div class="bg-glow bg-glow-1"></div>
<div class="bg-glow bg-glow-2"></div>
<div class="bg-glow bg-glow-3"></div>
<div class="bg-dots"></div>
<div class="page-content">
${body}
</div>
</body>
</html>`;
}

export function renderInvalidTokenPage(): string {
  return pageShell(
    "Đường dẫn không hợp lệ",
    `<h1>Đường dẫn không hợp lệ hoặc đã hết hạn</h1>
<p class="subtitle">Vui lòng nhắn lại "xemhh" cho bot để lấy link mới.</p>`
  );
}

/** Tui mua sam (icon chung, khong phai logo thuong hieu) - chi to cam cho Shopee, xem merchantTag(). */
const BAG_ICON =
  '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 7V6a5 5 0 0 1 10 0v1h2.2a1 1 0 0 1 1 .92l.96 12A2 2 0 0 1 19.17 22H4.83a2 2 0 0 1-1.99-2.08l.96-12A1 1 0 0 1 4.8 7H7Zm2 0h6V6a3 3 0 0 0-6 0v1Z"/></svg>';

/** Ten san kem icon tui. Chi Shopee (san DANG ho tro) to cam; san da ngung (don cu) giu mau trung tinh. */
function merchantTag(merchant: CommissionEntry["merchant"]): string {
  const name = getMerchantConfig(merchant).displayName;
  const cls = merchant === "shopee" ? "merchant merchant-shopee" : "merchant";
  return `<span class="${cls}">${BAG_ICON}${escapeHtml(name)}</span>`;
}

function notice(content: string, icon = "!", tone: "warning" | "danger" = "warning"): string {
  const cls = tone === "danger" ? "notice notice-danger" : "notice";
  return `<div class="${cls}"><span class="notice-icon" aria-hidden="true">${icon}</span><div>${content}</div></div>`;
}

/**
 * Nhom cua 1 don cho thanh loc tren dashboard (2026-11-04, chu bot chon 4 tab gon). Gop theo cau hoi user
 * that su dat ra: "tien nay chac chua?" - Dang tam giu vao "Cho xac nhan" (chua rut duoc), Dang cho rut /
 * Da rut vao "Kha dung" (tien da chac). Nhom chi de LOC, khong doi nhan badge cua tung don.
 */
type OrderGroup = "pending" | "available" | "reversed";

function orderGroup(entry: CommissionEntry, badgeLabel: string): OrderGroup {
  if (entry.status === "reversed") return "reversed";
  if (entry.status === "pending" || badgeLabel === "Đang tạm giữ") return "pending";
  return "available";
}

/**
 * Khoi chi tiet tung san pham cua don nhieu mon (2026-10-11, yeu cau truc tiep cua chu bot). Chi ve
 * khi >= 2 mon VA cong lai KHOP dung "Gia tri don"/"Hoa hong" tren the: loi hua cua khoi nay la
 * "tu cong lai ra dung so tren the", khong khop (admin da sua tay hoa hong, don co dong khong doc
 * duoc) thi AN con hon hien so lech.
 *
 * KHONG hien "phan ban nhan" tung mon: chia thue/phi/% roi lam tron tung mon thi tong lech vai dong
 * so voi o "Ban nhan" - dung cai bay hai-nguon-tinh-tien ma money.ts da phai don mot lan.
 * Danh sach DOC (khong bang ngang): trang nay chu yeu mo tu dien thoai.
 */
function renderOrderItems(e: CommissionEntry, items: CommissionEntryItem[] | undefined): string {
  if (!items || items.length < 2 || !entryItemsReconcile(e, items)) return "";
  const active = items.filter((i) => i.rowStatus !== "reversed");
  const totalAmount = active.reduce((sum, i) => sum + i.orderAmount, 0);
  const totalCommission = active.reduce((sum, i) => sum + i.commissionAmount, 0);
  const rows = items
    .map((i) => {
      const reversed = i.rowStatus === "reversed";
      const qty = i.quantity > 1 ? ` <span class="item-qty">x${i.quantity}</span>` : "";
      const noCommission =
        !reversed && i.commissionAmount === 0 ? ` <span class="item-qty">(chưa có hoa hồng)</span>` : "";
      return `<li class="order-item${reversed ? " order-item-void" : ""}">
      <div class="item-name">${escapeHtml(i.productName)}${qty}</div>
      <div class="item-figures"><span>Giá trị <b>${formatVnd(i.orderAmount)}</b></span><span>Hoa hồng <b>${formatVnd(i.commissionAmount)}</b>${noCommission}</span></div>
    </li>`;
    })
    .join("\n");
  return `<details class="order-items">
    <summary>${items.length} sản phẩm trong đơn</summary>
    <ul>
    ${rows}
    <li class="order-item order-item-total">
      <div class="item-name">Tổng cộng</div>
      <div class="item-figures"><span>Giá trị <b>${formatVnd(totalAmount)}</b></span><span>Hoa hồng <b>${formatVnd(totalCommission)}</b></span></div>
    </li>
    </ul>
  </details>`;
}

/**
 * 5 tab cua dashboard, dung thu tu tren bottom bar (2026-11-15, chu bot). Key CUNG la gia tri `?tab=` tren URL:
 * server doc `?tab=` de render san dung tab (khong JS van chuyen tab duoc, tai lai trang), co JS thi chuyen tuc thi.
 */
export const DASHBOARD_TABS = ["vi", "don-hang", "sp-hoan-cao", "lich-su-rut", "huong-dan"] as const;
export type DashboardTab = (typeof DASHBOARD_TABS)[number];

/** `?tab=` la chuoi nguoi dung go tay duoc - gia tri la / thieu -> tab Vi. */
export function parseDashboardTab(value: unknown): DashboardTab {
  return typeof value === "string" && (DASHBOARD_TABS as readonly string[]).includes(value)
    ? (value as DashboardTab)
    : "vi";
}

/** Khoi "Don 30 ngay gan day" o tab Vi (2026-11-15, chu bot; doi 7 -> 30 ngay 2026-12-06): theo ngay DAT, toi da 10 don. */
export const RECENT_ORDERS_DAYS = 30;
export const RECENT_ORDERS_LIMIT = 10;

/** Ngay DAT don theo gio VN; don khong co order_date (ghi tay, bao cao cu) lui ve ngay import theo gio VN. */
function orderDayVn(e: CommissionEntry): string {
  return e.orderDate ?? formatVnDateIso(new Date(e.createdAt));
}

function ddmmyyyy(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

/**
 * Moc thoi gian tren the don = NGAY DAT (2026-11-15, chu bot), "HH:mm:ss dd/mm/yyyy" cung kieu /admin/orders. Co ngay
 * ma chua co gio thi chi ngay (KHONG bia 00:00:00); khong co ngay dat thi lui ve thoi diem import.
 */
function orderDateLabel(e: CommissionEntry): string {
  if (!e.orderDate) return formatDateTime(e.createdAt);
  return e.orderTime ? `${e.orderTime} ${ddmmyyyy(e.orderDate)}` : ddmmyyyy(e.orderDate);
}

/**
 * Don DAT trong RECENT_ORDERS_DAYS ngay gan nhat (hom nay + 29 ngay truoc, gio VN), moi nhat truoc, toi da
 * RECENT_ORDERS_LIMIT. Sap xep on dinh nen don cung ngay giu thu tu server (moi import truoc).
 */
export function recentOrders(entries: CommissionEntry[], todayVn: string): CommissionEntry[] {
  const from = addDaysToVnIso(todayVn, -(RECENT_ORDERS_DAYS - 1));
  return entries
    .filter((e) => {
      const day = orderDayVn(e);
      return day >= from && day <= todayVn;
    })
    .map((e, index) => ({ e, index, key: `${orderDayVn(e)} ${e.orderTime ?? ""}` }))
    .sort((a, b) => (a.key === b.key ? a.index - b.index : a.key < b.key ? 1 : -1))
    .slice(0, RECENT_ORDERS_LIMIT)
    .map((x) => x.e);
}

/**
 * 1 the don. `group` chi truyen cho the cua tab Don hang: script loc/phan trang chon the qua `[data-group]`, nen the
 * cua khoi 7 ngay o tab Vi (khong co data-group) khong bi dem trung. data-group dat TRUOC class: nhieu test cat the
 * bang chuoi 'order-card">'.
 *
 * (2026-11-04, bo cuc compact) Moi the chi con 3 so (Gia tri don / Hoa hong / Ban nhan); thue, phi, HH sau thue, %
 * nhan va danh sach mon nam trong khoi "Chi tiet" dong san. Ly do huy KHONG gap vao: do la dieu user can biet ngay.
 * (2026-11-15) Bo chip "% nhan" canh "Ban nhan" - khoi Chi tiet da co dong "% nhan".
 */
function renderOrderCard(
  e: CommissionEntry,
  items: CommissionEntryItem[] | undefined,
  group: OrderGroup | null
): string {
  const badge = statusBadge(e);
  const product = e.productName ? escapeHtml(e.productName) : null;
  const taxPercent = taxPercentOf(e);
  const rate = receivedPercent(e);
  const reason = cancelReason(e);
  const itemsBlock = renderOrderItems(e, items);
  const reasonLine = reason
    ? `<div class="cancel-reason"><span class="cancel-label">Lý do huỷ:</span> ${escapeHtml(reason)}</div>`
    : "";
  const attrs = group
    ? `data-group="${group}" data-search="${escapeHtml(normalizeSearchText(`${e.orderId} ${e.productName ?? ""}`))}" `
    : "";
  return `<div ${attrs}class="order-card">
  <div class="order-card-top">
    <div class="order-head">
      <span class="order-id">#${escapeHtml(e.orderId)}</span>${copyButton(e.orderId)}
      <span class="order-meta"><span>${orderDateLabel(e)}</span>${merchantTag(e.merchant)}</span>
    </div>
    <div class="badge-wrap">
      <span class="badge badge-${badge.tone}">${badge.label}</span>
      ${
        badge.label === "Đang tạm giữ" && e.availableFrom
          ? `<div class="unlock-date">mở khoá ${formatVnDateDdMm(new Date(`${e.availableFrom}T12:00:00Z`))}</div>`
          : ""
      }
    </div>
  </div>
  ${product ? `<div class="order-card-product" title="Bấm để xem đầy đủ tên sản phẩm" onclick="this.classList.toggle('is-open')">${product}</div>` : ""}
  <details class="order-detail">
    <summary>
      <div class="order-stats">
        <div><div class="label">Giá trị đơn</div><div class="value">${formatVnd(e.orderAmount)}</div></div>
        <div><div class="label">Hoa hồng</div><div class="value">${formatVnd(e.commissionAmount)}</div></div>
        <div><div class="label label-receive">Bạn nhận</div><div class="value ${e.status === "reversed" ? "amount-void" : "amount-highlight"}">${formatVnd(e.userShareAmount)}</div></div>
      </div>
      <span class="detail-toggle">Chi tiết</span>
    </summary>
    <div class="detail-panel">
      <div class="detail-grid">
        <div><div class="label">Thuế ${taxPercent}%</div><div class="value">${formatVnd(e.taxAmount)}</div></div>
        <div><div class="label">Phí sàn</div><div class="value">${formatVnd(e.platformFeeAmount)}</div></div>
        <div><div class="label">HH sau thuế</div><div class="value">${formatVnd(e.afterTaxAmount)}</div></div>
        <div><div class="label">% nhận</div><div class="value">${rate}</div></div>
      </div>
      ${itemsBlock}
    </div>
  </details>
  ${reasonLine}
</div>`;
}

/**
 * Dong "So don" cua the rut LA <summary> cua khoi chi tiet (bam ca dong de mo, khong JS - cung kieu the don). Moi don
 * 2 hang: ma don + so tien user nhan, roi ten san pham 1 dong (dai thi "…"; title giu ten day du).
 */
function renderWithdrawalOrders(orders: WithdrawalOrderLine[]): string {
  const items = orders
    .map((o) => {
      const name = o.productName ? escapeHtml(o.productName) : "";
      return `<li class="wd-order">
  <div class="wd-order-top"><span class="order-id">#${escapeHtml(o.orderId)}</span><span class="wd-order-amount">${formatVnd(o.userShareAmount)}</span></div>
  ${o.returned ? `<div class="wd-order-returned">↩ Đã trả hàng</div>` : ""}
  ${name ? `<div class="wd-order-name" title="${name}">${name}</div>` : ""}
</li>`;
    })
    .join("");
  return `<details class="wd-orders">
  <summary class="wd-row"><span>Số đơn</span><span>${orders.length} đơn <span class="detail-toggle">Chi tiết</span></span></summary>
  <ul class="wd-order-list">${items}</ul>
</details>`;
}

/** "dd/mm/yyyy HH:mm" gio VN - moc thoi gian cua tab Lich su Rut. */
function shortDateTime(iso: string): string {
  const { date, time } = formatDateTimeParts(iso);
  return `${date} ${time.slice(0, 5)}`;
}

/**
 * 1 the trong tab "Lich su Rut" (2026-11-15). So lon = so user YEU CAU rut (W = amount + debtApplied), cung quy tac
 * voi the "Dang cho rut"; "Thuc nhan" = amount (so ngan hang that su chuyen). Yeu cau tu dong tru no (paid, amount 0)
 * khong co tai khoan nhan nao vi khong co lenh chuyen khoan. Dong "So don" + nut "Chi tiet" (2026-11-24, chu bot)
 * an khi khong co don - yeu cau da huy luon rong (don da tha ve so du).
 */
function renderWithdrawalCard(w: UserWithdrawal, token: string): string {
  const requested = w.amount + w.debtApplied;
  const autoSettled = w.status === "paid" && w.amount === 0;
  const [tone, label] =
    w.status === "requested"
      ? ["warning", "Đang chờ"]
      : w.status === "cancelled"
        ? ["danger", "Đã huỷ"]
        : autoSettled
          ? ["info", "Đã trừ nợ"]
          : ["success", "Đã chuyển"];
  const row = (name: string, value: string) => `<div class="wd-row"><span>${name}</span><span>${value}</span></div>`;
  const rows: string[] = [];
  if (!autoSettled) {
    rows.push(
      row(
        "Tài khoản nhận",
        `${escapeHtml(w.bankName)} · ${escapeHtml(w.bankAccountNumber)} · ${escapeHtml(w.bankAccountHolder)}`
      )
    );
  }
  // Yeu cau da huy khong tru no nao (no chi bi tru luc duyet) - khong hien dong no.
  if (w.debtApplied > 0 && w.status !== "cancelled") rows.push(row("Trừ nợ hoàn trả", `−${formatVnd(w.debtApplied)}`));
  if (autoSettled) {
    rows.push(row("Thực nhận", "0đ — dùng hết để trả nợ, không chuyển khoản"));
  } else if (w.debtApplied > 0 && w.status !== "cancelled") {
    rows.push(row(w.status === "requested" ? "Sẽ nhận" : "Thực nhận", `<strong>${formatVnd(w.amount)}</strong>`));
  }
  if (w.status === "requested") rows.push(row("Dự kiến", "Nhận trong vòng 24h"));
  if (w.status === "paid" && !autoSettled && w.paidAt) rows.push(row("Đã chuyển lúc", shortDateTime(w.paidAt)));
  // Dong "So don" + nut "Chi tiet" luon o CUOI the (chu bot, 2026-11-24): mo ra thi danh sach khong chen giua cac dong.
  if (w.orders.length > 0) rows.push(renderWithdrawalOrders(w.orders));
  const proof = w.proofImagePath
    ? `<a class="wd-proof" href="/d/${encodeURIComponent(token)}/withdrawal-proofs/${encodeURIComponent(w.proofImagePath)}" target="_blank" rel="noopener">🧾 Xem ảnh chuyển khoản</a>`
    : "";
  // "Tien van nam nguyen trong so du" la rang buoc niem tin, cung cau voi template withdrawalCancelledTemplate:
  // cancelWithdrawal() tha entry ve 'confirmed' nen tien that su con nguyen.
  const reason =
    w.status === "cancelled"
      ? `<div class="wd-reason">${w.cancelReason ? `Lý do huỷ: ${escapeHtml(w.cancelReason)}. ` : ""}Tiền vẫn nằm nguyên trong số dư của bạn.</div>`
      : "";
  return `<div class="card wd-card">
  <div class="wd-top"><div><div class="wd-amount${w.status === "cancelled" ? " void" : ""}">${formatVnd(requested)}</div><div class="wd-date">Gửi ${shortDateTime(w.createdAt)}</div></div><span class="badge badge-${tone}">${label}</span></div>
  ${rows.length > 0 ? `<div class="wd-rows">${rows.join("")}</div>` : ""}
  ${proof}
  ${reason}
</div>`;
}

const navIcon = (d: string): string =>
  `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;

/** Icon theo hinh Lucide, ve tay inline (khong nap CDN). */
const NAV_ITEMS: Array<{ key: DashboardTab; label: string; icon: string }> = [
  {
    key: "vi",
    label: "Ví",
    icon: navIcon('<path d="M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h14a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>'),
  },
  {
    key: "don-hang",
    label: "Đơn hàng",
    icon: navIcon('<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>'),
  },
  {
    key: "sp-hoan-cao",
    label: "SP hoàn cao",
    icon: navIcon('<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>'),
  },
  {
    key: "lich-su-rut",
    label: "Lịch sử Rút",
    icon: navIcon('<path d="M3 3v5h5"/><path d="M3.05 13A9 9 0 1 0 6 5.3L3 8"/><path d="M12 7v5l4 2"/>'),
  },
  {
    key: "huong-dan",
    label: "Hướng dẫn",
    icon: navIcon('<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/>'),
  },
];

export function renderDashboardPage(input: {
  entries: CommissionEntry[];
  /** Chi tiet tung mon (2026-10-11) - optional de cac cho goi/test cu khong phai doi. Xem renderOrderItems. */
  entryItems?: Map<string, CommissionEntryItem[]>;
  /** KHONG tru no (mo hinh no 2026-10-08) - no chi bi tru luc yeu cau rut duoc duyet. */
  availableBalance: number;
  /** Tien da duoc Shopee duyet nhung con bi giam (2026-10-08, xem payoutHold.ts). */
  heldBalance: number;
  /**
   * (2026-10-08) KHONG con duoc DOC o file nay - ngay mo khoa hien truc tiep tu `e.availableFrom`
   * cua tung phan tu trong `entries`. Van giu field nay trong signature de khop voi UserLedgerSummary
   * (server.ts truyen qua `...summary`).
   */
  heldEntries: CommissionEntry[];
  /** No hoan tra con phai tru. */
  debtRemaining: number;
  /** Tung khoan no - de noi RO don nao bi tra hang, user doi chieu duoc. */
  debts: Array<{ orderId: string; remaining: number }>;
  pendingBalance: number;
  paidTotal: number;
  pendingWithdrawal: WithdrawalRequest | null;
  /**
   * Yeu cau rut VUA duoc tu dong xac nhan de tru no (W <= no) - chi co ngay sau khi user bam rut,
   * de trang noi ro chuyen gi vua xay ra thay vi Kha dung tu nhien ve 0 khong ly do.
   */
  settledWithdrawal?: WithdrawalRequest | null;
  thresholdVnd: number;
  token: string;
  platform: Platform;
  userId: string;
  /** Ten hien thi lay tu profile Telegram/Zalo (user_profiles) - null neu chua co du lieu. */
  displayName: string | null;
  errorMessage?: string;
  /** Co it nhat 1 Tip dang bat (2026-10-14) -> hien nut "✨ Co gi moi" (truoc 2026-11-28 la "💡 Meo"). Mac dinh false. */
  hasTips?: boolean;
  /**
   * Thuong % tu ma gioi thieu dang co hieu luc (2026-11-17) -> dong 🎁 duoi loi chao. Cau chu KHONG nhac chu
   * "doi tac" (user chi biet minh da nhap ma). null/vang = khong hien.
   */
  partnerBonus?: { code: string; bonusPercent: number; endDate: string | null } | null;
  /**
   * Link video huong dan dat hang (2026-12-01, setting `order_guide_video_url`) -> nut duoi cau "Don hang cua ban se
   * hien thi tai day", CHI khi user chua co don nao. Rong/vang = khong co nut. Xem guideVideo.ts.
   */
  guideVideoUrl?: string | null;
  /**
   * San pham goi y DA LOC (chi san pham hien duoc cho user) - tab "SP hoan cao". Rong -> an luon muc do tren
   * bottom bar (2026-11-15).
   */
  catalogProducts?: CatalogProduct[];
  /** Tab mo san (2026-11-15, doc tu `?tab=`). Mac dinh Vi. */
  activeTab?: DashboardTab;
  /** Moi yeu cau rut cua user, moi nhat truoc - tab "Lich su Rut" (2026-11-15). */
  withdrawals?: UserWithdrawal[];
  /** Tai khoan nhan tien da luu (2026-11-15) - popup cho chon "tai khoan da luu" hoac "nhap moi". */
  savedBankAccount?: SavedBankAccount | null;
  /** Du lieu So tay cho tab "Huong dan" (2026-11-15). Vang mat -> an tab do. */
  handbook?: HandbookPageData;
  /** "Hom nay" gio VN cho khoi 7 ngay - chi de test co dinh ngay; mac dinh todayVnIso(). */
  todayVn?: string;
}): string {
  // (2026-11-15, chu bot) Don "Da rut" (admin DA chuyen tien) khong con hien o bat ky dau tren dashboard. Anh chung
  // tu chuyen khoan cua chung gio xem o tab Lich su Rut. Don "Dang cho rut" van hien.
  const visibleEntries = input.entries.filter((e) => e.status !== "paid");
  const itemsOf = (e: CommissionEntry) => input.entryItems?.get(entryItemsKey(e.merchant, e.orderId));

  // The dang the xep doc (khong phai bang nhieu cot) - trang nay chu yeu mo tu dien thoai qua
  // Telegram/Zalo, bang ngang co nhieu cot se bi cat mat (can cuon ngang moi thay), day la nguyen
  // nhan user 2 lan bao "khong thay cot X" (trang thai, roi den thue/phi) du du lieu van co san.
  const groupCounts: Record<OrderGroup, number> = { pending: 0, available: 0, reversed: 0 };
  const cards = visibleEntries
    .map((e) => {
      const group = orderGroup(e, statusBadge(e).label);
      groupCounts[group] += 1;
      return renderOrderCard(e, itemsOf(e), group);
    })
    .join("\n");

  // Chi hien tab co it nhat 1 don (ngoai "Tat ca") - tab rong chi ton cho tren hang vua khit 390px.
  const tabDefs: Array<{ key: "all" | OrderGroup; label: string; count: number }> = [
    { key: "all", label: "Tất cả", count: visibleEntries.length },
    { key: "pending", label: "Chờ xác nhận", count: groupCounts.pending },
    { key: "available", label: "Khả dụng", count: groupCounts.available },
    { key: "reversed", label: "Đã huỷ", count: groupCounts.reversed },
  ];
  const orderTabs = `<div class="order-tabs" role="group" aria-label="Lọc đơn theo trạng thái">${tabDefs
    .filter((t) => t.key === "all" || t.count > 0)
    .map(
      (t) =>
        `<button type="button" class="order-tab" data-filter="${t.key}" aria-pressed="${t.key === "all"}">${t.label}<span class="count">${t.count}</span></button>`
    )
    .join("")}</div>`;

  // empty state nay hien khi user CHUA CO DON NAO (moi trang thai, ke ca pending) - khong phai
  // "chua co don hoan thanh": bang don o duoi liet ke ca don dang cho xac nhan (sua 2026-09-10).
  // Nut video huong dan (2026-12-01) nam NGAY duoi cau nay - chi co khi user chua co don va admin da dien link.
  const guideVideo = visibleEntries.length === 0 ? renderGuideVideo(input.guideVideoUrl) : "";
  // Tab Huong dan (2026-12-19): hien cho MOI user (khong chi user chua co don) - day la tab tra cuu, nguoi da co don
  // van co the muon xem lai. Nam giua 3 chip so lieu va "Cac buoc su dung".
  const guideVideoTab = input.handbook ? renderGuideVideo(input.guideVideoUrl, { wide: true }) : "";
  const noOrdersCard = `<div class="card"><p class="empty">Đơn hàng của bạn sẽ hiển thị tại đây. Hiện tại bạn chưa phát sinh đơn hàng nào.<br>Khi có đơn hoàn thành, Admin sẽ chủ động nhắn tin cho bạn để xem hoa hồng nhé.</p>${guideVideo}</div>`;
  // O tim (2026-11-15): data-search sinh san o server (normalizeSearchText), script chuan hoa tu khoa cung quy tac.
  // 16px: duoi nguong nay Safari iOS tu phong to ca trang khi focus.
  const table =
    visibleEntries.length > 0
      ? `<div class="order-search"><input type="search" id="order-search" placeholder="Tìm mã đơn hoặc tên sản phẩm" autocomplete="off" aria-label="Tìm đơn theo mã đơn hoặc tên sản phẩm"></div>
${orderTabs}<p class="empty" id="order-search-empty" style="display:none">Không tìm thấy đơn nào khớp.</p>
<div class="order-list">${cards}</div>
<nav id="order-pager" class="order-pager" aria-label="Phân trang đơn hàng"></nav>`
      : noOrdersCard;

  const recent = recentOrders(visibleEntries, input.todayVn ?? todayVnIso());
  const recentBlock =
    visibleEntries.length === 0
      ? noOrdersCard
      : `<section class="recent-orders">
  <h2 class="recent-title">📦 Đơn ${RECENT_ORDERS_DAYS} ngày gần đây</h2>
  ${
    recent.length > 0
      ? `<div class="order-list">${recent.map((e) => renderOrderCard(e, itemsOf(e), null)).join("\n")}</div>`
      : `<p class="empty recent-empty">Chưa có đơn mới trong ${RECENT_ORDERS_DAYS} ngày qua.</p>`
  }
  <a class="see-all" href="?tab=don-hang" data-goto="don-hang">Xem tất cả đơn ›</a>
</section>`;

  const errorBlock = input.errorMessage ? notice(escapeHtml(input.errorMessage), "!", "danger") : "";

  // phan-hoi-cai-thien-trai-nghiem-nguoi-dung.md muc 9 (2026-08-20): bat buoc nhap thong tin
  // ngan hang ngay luc gui yeu cau rut (thay vi admin tu lien he hoi sau) - admin van tu doi
  // chieu/xac nhan lai qua tin nhan rieng truoc khi chuyen khoan that, KHONG tu dong xac thuc.
  const bankOptions = VIETNAM_BANKS.map((b) => `<option value="${escapeHtml(b)}">${escapeHtml(b)}</option>`).join(
    "\n"
  );

  // 2026-08-20 (yeu cau truc tiep cua user): tong hoa hong cac don dang "pending" - CHI de hien thi, KHONG cong vao
  // availableBalance/pendingBalance nao ca. Tich luy con thieu tinh ca tren "Cho xac nhan" (2026-09-16).
  const pendingConfirmationTotal = input.entries
    .filter((e) => e.status === "pending")
    .reduce((sum, e) => sum + e.userShareAmount, 0);

  // Mo hinh no 2026-10-08 (yeu cau truc tiep cua user): Kha dung va no la HAI so tach bach, no chi
  // bi tru LUC yeu cau rut duoc duyet. Dieu kien rut = Kha dung >= nguong VA Kha dung >= no (chan ca
  // o ledgerStore.requestWithdrawal). Moc that su dang chan la so LON hon trong 2 so nay.
  // Phai noi ro TRUOC KHI user bam gui Admin se tru bao nhieu, neu khong ho gui yeu cau roi moi biet
  // nhan it hon. KHONG nhac lai "ban dang no X" - debtNotice ngay phia tren form da noi.
  const withdrawTargetVnd = Math.max(input.thresholdVnd, input.debtRemaining);
  // No >= nguong thi cau goi y noi theo NO va KHONG kem "(toi thieu ...)" - yeu cau truc tiep cua
  // user: luc do nguong khong phai thu dang chan, nhac no chi gay roi.
  const debtIsBinding = input.debtRemaining > 0 && input.debtRemaining >= input.thresholdVnd;
  const transferAfterDebt = input.availableBalance - input.debtRemaining;
  const debtDeductionNote =
    input.debtRemaining <= 0
      ? ""
      : transferAfterDebt > 0
        ? `<p class="debt-note">Khi yêu cầu được duyệt, Admin sẽ trừ ${formatVnd(input.debtRemaining)} nợ và chuyển cho bạn <strong>${formatVnd(transferAfterDebt)}</strong>.</p>`
        : // Kha dung DUNG BANG no: tru vua het no, khong co dong nao de chuyen (tu dong xac nhan).
          `<p class="debt-note">Số dư khả dụng vừa bằng số nợ, nên gửi yêu cầu thì toàn bộ ${formatVnd(input.availableBalance)} sẽ được dùng để trả hết nợ — lần này bạn sẽ <strong>không nhận tiền chuyển khoản</strong>.</p>`;
  const pending = input.pendingWithdrawal;
  const pendingDebtLine =
    pending && pending.debtApplied > 0
      ? ` Admin sẽ trừ ${formatVnd(pending.debtApplied)} nợ hoàn trả và chuyển cho bạn <strong>${formatVnd(pending.amount)}</strong>.`
      : "";

  // MOT bien duy nhat cho "da du dieu kien rut": form rut va nut mo ben duoi doc CUNG bien nay nen
  // khong the lech nhau (co form thi khong co nut mo, va nguoc lai).
  const meetsWithdrawTarget = input.availableBalance >= withdrawTargetVnd;
  // Ngay mo khoa muon nhat trong cac don dang bi giu ("YYYY-MM-DD", so sanh chuoi = so sanh ngay). null khi
  // khong tim duoc don nao (vd heldBalance tu nguon khac lech voi entries) -> cau lui ve "vai ngay".
  const heldUntilVn = input.entries.reduce<string | null>((latest, e) => {
    if (statusBadge(e).label !== "Đang tạm giữ" || !e.availableFrom) return latest;
    return latest === null || e.availableFrom > latest ? e.availableFrom : latest;
  }, null);

  // (2026-11-15, chu bot) Tai khoan nhan tien LUU SAN (toi da 1): co tai khoan da luu thi popup cho chon "tai khoan
  // da luu" (chon san) hoac "nhap tai khoan moi". 3 o cua nhanh moi bi `disabled` khi dang chon tai khoan da luu
  // (khong bi bat nhap, khong gui len) - server tu doc tai khoan da luu, khong tin gia tri client gui.
  const saved = input.savedBankAccount ?? null;
  const offWhenSaved = saved ? " disabled" : "";
  const accountChoice = saved
    ? `<fieldset class="acct-choice" id="acct-choice">
    <legend>Chuyển tiền về đâu?</legend>
    <label class="acct-option">
      <input type="radio" name="accountChoice" value="saved" checked>
      <div><div class="acct-title">Tài khoản đã lưu</div>
      <div class="acct-detail">${escapeHtml(saved.bankName)} · <span class="num">${escapeHtml(saved.bankAccountNumber)}</span> · ${escapeHtml(saved.bankAccountHolder)}</div></div>
    </label>
    <label class="acct-option">
      <input type="radio" name="accountChoice" value="new">
      <div><div class="acct-title">Nhập tài khoản mới</div><div class="acct-detail">Chuyển về một tài khoản khác</div></div>
    </label>
  </fieldset>`
    : "";

  // (2026-11-04, yeu cau chu bot) Form KHONG hien san tren trang: bam "Rut tien" moi mo popup.
  // Popup ghi ro so tien + so no bi tru NGAY TREN nut gui, nen bo hop window.confirm() cu (xac nhan 2 lan).
  // showModal thieu (webview qua cu) thi mo kieu thuong bang thuoc tinh open - van nhap va gui duoc.
  const withdrawDialog = meetsWithdrawTarget && !input.pendingWithdrawal
    ? `<dialog id="withdraw-dialog" class="withdraw-dialog" aria-labelledby="withdraw-dialog-title">
<form method="POST" action="/d/${input.token}/withdraw" class="withdraw-form">
  <div class="dialog-head">
    <h2 id="withdraw-dialog-title">Rút tiền</h2>
    <button type="button" class="dialog-close" aria-label="Đóng" onclick="this.closest('dialog').close()">×</button>
  </div>
  <div class="dialog-amount"><span>Số dư khả dụng</span><strong>${formatVnd(input.availableBalance)}</strong></div>
  ${debtDeductionNote}
  ${accountChoice}
  <div class="new-acct" id="new-acct"${saved ? " hidden" : ""}>
    <div class="form-field">
      <label for="bankName">Ngân hàng / Ví điện tử</label>
      <select id="bankName" name="bankName" required${offWhenSaved}>
        <option value="" disabled selected>-- Chọn ngân hàng / ví điện tử --</option>
        ${bankOptions}
      </select>
    </div>
    <div class="form-field">
      <label for="bankAccountNumber">Số tài khoản / Số điện thoại</label>
      <input type="text" id="bankAccountNumber" name="bankAccountNumber" required autocomplete="off"${offWhenSaved}>
    </div>
    <div class="form-field">
      <label for="bankAccountHolder">Tên chủ tài khoản</label>
      <input type="text" id="bankAccountHolder" name="bankAccountHolder" required autocomplete="off"${offWhenSaved}>
    </div>
    <label class="save-check"><input type="checkbox" name="saveAccount" value="1" checked${offWhenSaved}>
      <span>Lưu tài khoản này cho lần sau${saved ? "<small>Sẽ thay cho tài khoản đã lưu trước đó.</small>" : ""}</span></label>
  </div>
  <button type="submit">Yêu cầu rút ${formatVnd(input.availableBalance)}</button>
</form>
</dialog>
${saved ? `<script>${ACCOUNT_CHOICE_SCRIPT}</script>` : ""}`
    : "";

  // Thanh tien do: doan dac = Kha dung, doan nhat = cho xac nhan + dang tam giu - cung BA tui tien voi cau
  // goi y ben duoi, de hinh va chu khong noi hai dieu khac nhau.
  const progressBar = (): string => {
    const availablePct = Math.min(100, Math.max(0, (input.availableBalance / withdrawTargetVnd) * 100));
    const softPct = Math.min(
      100 - availablePct,
      Math.max(0, ((pendingConfirmationTotal + input.heldBalance) / withdrawTargetVnd) * 100)
    );
    return `<div class="progress" aria-hidden="true"><div class="progress-fill" style="width:${availablePct.toFixed(1)}%"></div><div class="progress-soft" style="width:${softPct.toFixed(1)}%"></div></div>`;
  };

  // Thong bao dieu kien rut + nut "Rut tien" tren CUNG 1 hang.
  const withdrawBar = (content: string, icon: string, action: string, tone: "warning" | "success" = "warning"): string =>
    `<div class="notice withdraw-bar${tone === "success" ? " notice-success" : ""}"><span class="notice-icon" aria-hidden="true">${icon}</span><div class="withdraw-bar-body">${content}</div>${action}</div>`;
  // (2026-10-11, yeu cau chu bot) Nut MO o 3 trang thai chua du dieu kien (tam giu / cho san xac nhan / chua
  // du nguong). CHI nut, KHONG nam trong <form> nao nen khong co duong gui. Ly do chua rut duoc nam ngay ben
  // canh (khong nhet vao title: dien thoai khong hover duoc). Backend khong doi: POST /d/:token/withdraw van
  // tu chan o ledger. "Da gui yeu cau, dang cho Admin" KHONG co nut - user o do DU dieu kien, chi la da gui roi.
  const disabledWithdrawButton = `<button type="button" class="withdraw-disabled" disabled aria-disabled="true">Rút tiền</button>`;
  const notReady = (content: string, icon = "!"): string =>
    withdrawBar(`<div>${content}</div>${progressBar()}`, icon, disabledWithdrawButton);

  const withdrawBlock = input.pendingWithdrawal
    ? // (2026-11-04) Cau chu NGUYEN VAN chu bot dua (bo gio gui + cau "Admin xac nhan qua tin nhan rieng", them
      // hen 24h). Dong tru no (pendingDebtLine) van giu khi co no - thieu no user tuong se nhan du so da rut.
      notice(`Yêu cầu rút ${formatVnd(input.pendingWithdrawal.amount + input.pendingWithdrawal.debtApplied)} đang chờ xử lý tới tài khoản ${escapeHtml(input.pendingWithdrawal.bankAccountNumber)} - ${escapeHtml(input.pendingWithdrawal.bankAccountHolder)} (${escapeHtml(input.pendingWithdrawal.bankName)}).${pendingDebtLine} Bạn sẽ nhận được tiền trong vòng 24h.`, "i")
    : meetsWithdrawTarget
      ? withdrawBar(
          `Bạn đã đủ điều kiện rút <strong>${formatVnd(input.availableBalance)}</strong>`,
          "✓",
          `<button type="button" class="withdraw-open" onclick="var d=document.getElementById('withdraw-dialog');d.showModal?d.showModal():d.setAttribute('open','')">Rút tiền</button>`,
          "success"
        )
      : // 2026-10-08 (bug that, user bao cao kem anh chup): Kha dung 0d + Cho xac nhan 48.114d,
        // nguong 20.000d -> trang hien "Tich luy them 0d nua". Gio chia dung tinh huong, va "con
        // thieu" tru CA BA tui tien user da co:
        //   - bi giam (Dang tam giu) -> cho toi ngay mo khoa, khong can mua them gi
        //   - cho xac nhan            -> cho Shopee duyet
        //   - chua du                 -> moi noi con thieu bao nhieu (luon > 0, co test chan "them 0d")
        // Moc so sanh la withdrawTargetVnd = max(nguong, no) (yeu cau truc tiep cua user 2026-10-08):
        // Kha dung < no thi chua rut duoc, so con thieu = no - Kha dung (tru them tien dang cho/giu).
        // KHONG cong no VAO nguong (ban truoc ra "Tich luy them 48.512d" = no + nguong - Kha dung,
        // user thay "nghe sai sai") - lay so LON hon, khong phai TONG.
        input.availableBalance + input.heldBalance >= withdrawTargetVnd && input.heldBalance > 0
        ? notReady(
            // (2026-11-04, cau chu cua chu bot) Noi thang NGAY mo khoa. Nhieu don bi giu khac ngay -> lay ngay
            // MUON NHAT: la ngay TOAN BO so tien trong cau chac chan mo khoa, nen cau luon dung. Ngay doc tu
            // cung cac don dang hien badge "Dang tam giu" nen khop dong "mo khoa dd/mm" duoi tung don.
            heldUntilVn
              ? `Bạn đang có ${formatVnd(input.heldBalance)} (thuộc đơn hàng giá trị cao) được giữ đến ngày ${formatVnDateDdMm(new Date(`${heldUntilVn}T12:00:00Z`))}. Vui lòng đợi đến ngày đó là bạn sẽ rút được nhé`
              : `Bạn đang có ${formatVnd(input.heldBalance)} (thuộc đơn hàng giá trị cao) được giữ thêm vài ngày. Vui lòng đợi đến ngày đó là bạn sẽ rút được nhé`,
            "i"
          )
        : input.availableBalance + pendingConfirmationTotal + input.heldBalance >= withdrawTargetVnd
        ? notReady(
            // (2026-11-04, chu bot bao doc gay) "(toi thieu X)" CHI noi khi duyet xong van chua cham nguong - Kha
            // dung + cho xac nhan da >= nguong thi nguong khong con la thu dang chan, nhac them chi lam cau gay.
            `Bạn đang có ${formatVnd(pendingConfirmationTotal)} chờ sàn xác nhận. Khi đơn được duyệt và chuyển sang "Khả dụng"${
              debtIsBinding || input.availableBalance + pendingConfirmationTotal >= input.thresholdVnd
                ? ""
                : ` (tối thiểu ${formatVnd(input.thresholdVnd)})`
            } là bạn rút được ngay.`,
            "i"
          )
        : notReady(
            `Tích luỹ thêm ${formatVnd(withdrawTargetVnd - input.availableBalance - pendingConfirmationTotal - input.heldBalance)} nữa để đủ điều kiện rút tiền${
              debtIsBinding ? "." : ` (tối thiểu ${formatVnd(input.thresholdVnd)}).`
            }`
          );

  // phan-hoi-cai-thien-trai-nghiem-nguoi-dung.md muc 5 (2026-08-20): canh bao chi con dung neu con dang "pending" -
  // "confirmed"/"paid" la trang thai CUOI CUNG, khong con bi huy nguoc duoc nua.
  const hasPendingEntry = input.entries.some((e) => e.status === "pending");
  const reversalWarning = hasPendingEntry
    ? `<p class="warning-note">⚠️ Đơn đang "Chờ xác nhận" có thể bị huỷ nếu không đạt yêu cầu đối soát của sàn.</p>`
    : "";

  // Ca 2 dong CHI hien khi > 0: hien "0d" cho user chua bao gio bi giam/bi tru la tao lo lang ve mot
  // luat khong ap dung cho ho. The thu 5 nam rieng 1 hang duoi luoi 2x2 (stat-wide).
  const heldRow =
    input.heldBalance > 0
      ? `<div class="stat info stat-wide"><div class="label">Đang tạm giữ</div><div class="value">${formatVnd(input.heldBalance)}</div></div>`
      : "";
  // No KHONG phai 1 the trong hang nay: hang nay la "tien ban co", con no la mot khoan SE BI TRU -
  // dat chung vao nhau thi user doc ra nhu mot loai so du nua (feedback that cua user 2026-10-08).
  // Cau chu lay NGUYEN VAN theo yeu cau cua user (2026-10-08) - Kha dung o tren KHONG tru no, nen
  // cau nay phai noi ro no se bi tru o dau (lan rut sau), khong phai "da tru roi".
  //
  // Phan no DA nam trong yeu cau rut dang cho duyet (debtApplied) thi khong nhac lai o day - thong
  // bao yeu cau rut da noi so do se bi tru, nhac 2 lan doc ra thanh bi tru 2 lan.
  const uncoveredDebt = Math.max(0, input.debtRemaining - (pending?.debtApplied ?? 0));
  const debtNotice =
    uncoveredDebt > 0
      ? notice(
          `${
            input.debts.length === 1
              ? `Đơn <code>${escapeHtml(input.debts[0].orderId)}</code> đã được trả hàng`
              : `${input.debts.length} đơn (${input.debts
                  .map((d) => `<code>${escapeHtml(d.orderId)}</code>`)
                  .join(", ")}) đã được trả hàng`
          } sau khi bạn đã nhận tiền, nên sàn thu lại hoa hồng của ${
            input.debts.length === 1 ? "đơn đó" : "những đơn đó"
          }. Hiện bạn đang nợ <strong>${formatVnd(uncoveredDebt)}</strong>, số tiền này sẽ được Admin tự trừ khi bạn gửi yêu cầu Rút tiền lần sau.`,
          "↩"
        )
      : "";

  // Ngay sau khi 1 yeu cau rut duoc TU DONG xac nhan de tru no: Kha dung ve 0 ma khong co tien nao
  // vao tai khoan - khong noi ra thi user tuong tien bien mat.
  const settled = input.settledWithdrawal;
  const settledNotice = settled
    ? notice(
        // So no CON LAI khong nhac o day - debtNotice ngay ben duoi da noi, nhac 2 lan la thua.
        `Đã dùng ${formatVnd(settled.debtApplied)} số dư khả dụng để trừ nợ hoàn trả, lần này không có tiền chuyển khoản.${
          input.debtRemaining > 0 ? "" : " Bạn đã trả hết nợ."
        }`,
        "✓"
      )
    : "";

  const tipsPill = input.hasTips
    ? `<a class="tips-pill" href="/d/${encodeURIComponent(input.token)}/tips"><span aria-hidden="true">✨</span> Có gì mới</a>`
    : "";

  const catalogSection = renderCatalogSection(input.catalogProducts ?? [], input.token, { showTitle: false });
  const handbook = input.handbook;
  // Tab khong co noi dung (khong co san pham / khong truyen So tay) thi an ca muc tren bottom bar - cung nguyen tac
  // "khong hien thu khong ap dung". `?tab=` tro vao tab bi an -> Vi.
  const available = new Set<DashboardTab>(
    DASHBOARD_TABS.filter((t) => (t !== "sp-hoan-cao" || catalogSection !== "") && (t !== "huong-dan" || !!handbook))
  );
  const active: DashboardTab = input.activeTab && available.has(input.activeTab) ? input.activeTab : "vi";
  const panel = (key: DashboardTab, content: string, extraClass = ""): string =>
    available.has(key)
      ? `<section class="tab-panel${extraClass}" id="tab-${key}" data-panel="${key}"${key === active ? "" : " hidden"}>
${content}
</section>`
      : "";
  const tabHead = (title: string, subtitle = ""): string =>
    `<div class="tab-head"><h1>${title}</h1>${subtitle ? `<p class="subtitle">${subtitle}</p>` : ""}</div>`;

  // (2026-11-15, chu bot) Loi chao thay tieu de "💰 Hoa hong cua ban" + bo dong dinh danh "👤 ten · Zalo · ID ****".
  // Ten to hon "Xin chao"; chua biet ten thi "ban".
  const greetName = input.displayName?.trim() ? escapeHtml(input.displayName.trim()) : "bạn";
  const walletTab = `<div class="page-head greet-head${input.hasTips ? " has-tips" : ""}"><h1 class="greet"><span class="greet-hi">Xin chào</span><span class="greet-name">${greetName}</span></h1>${tipsPill}</div>
${
  input.partnerBonus
    ? `<p class="partner-bonus">🎁 Bạn đang được hoàn thêm ${input.partnerBonus.bonusPercent}% hoa hồng từ mã ${escapeHtml(
        input.partnerBonus.code.toUpperCase()
      )} ${formatPartnerValidity(input.partnerBonus.endDate)}</p>`
    : ""
}
${errorBlock}
${settledNotice}
<div class="totals">
  <div class="stat warning"><div class="label">Chờ xác nhận</div><div class="value">${formatVnd(pendingConfirmationTotal)}</div></div>
  <div class="stat accent"><div class="label">Khả dụng</div><div class="value">${formatVnd(input.availableBalance)}</div></div>
  <div class="stat info"><div class="label">Đang chờ rút</div><div class="value">${formatVnd(input.pendingBalance)}</div></div>
  <div class="stat success"><div class="label">Đã nhận</div><div class="value">${formatVnd(input.paidTotal)}</div></div>
  ${heldRow}
</div>
${debtNotice}
${withdrawBlock}
${recentBlock}`;

  const withdrawals = input.withdrawals ?? [];
  // "So lan rut" = yeu cau da HOAN TAT (ke ca lan tu tru no); khong tinh yeu cau dang cho va da huy.
  const completedCount = withdrawals.filter((w) => w.status === "paid").length;
  const historyTab = `${tabHead("🧾 Lịch sử rút tiền", "Mọi yêu cầu rút của bạn, mới nhất ở trên.")}
<div class="wd-summary">
  <div class="stat success"><div class="label">Đã nhận về tài khoản</div><div class="value">${formatVnd(input.paidTotal)}</div></div>
  <div class="stat info"><div class="label">Số lần rút</div><div class="value">${completedCount}</div></div>
</div>
${
  withdrawals.length > 0
    ? `<div class="wd-list">${withdrawals.map((w) => renderWithdrawalCard(w, input.token)).join("\n")}</div>`
    : `<div class="card"><p class="empty">Bạn chưa có yêu cầu rút tiền nào.</p></div>`
}`;

  const nav = `<nav class="bottom-nav" aria-label="Điều hướng">${NAV_ITEMS.filter((item) => available.has(item.key))
    .map(
      (item) =>
        `<a class="nav-item" href="?tab=${item.key}" data-tab="${item.key}"${item.key === active ? ' aria-current="page"' : ""}>${item.icon}<span>${item.label}</span></a>`
    )
    .join("")}</nav>`;

  const body = `${panel("vi", walletTab)}
${panel("don-hang", `${tabHead("📦 Đơn hàng của bạn")}\n${reversalWarning}\n${table}`)}
${panel("sp-hoan-cao", `${tabHead("🛍️ Sản phẩm hoàn cao")}\n${catalogSection}`)}
${panel("lich-su-rut", historyTab)}
${panel(
  "huong-dan",
  handbook ? `${tabHead("📒 Sổ tay hoàn tiền")}\n${renderHandbookChips(handbook)}\n${guideVideoTab}${renderHandbookContent(handbook)}` : "",
  " hb"
)}
${nav}
${withdrawDialog}
${visibleEntries.length > 0 ? `<script>${ORDER_TABS_SCRIPT}</script>` : ""}
<script>${DASHBOARD_TABS_SCRIPT}</script>
${guideVideo || guideVideoTab ? `<script>${GUIDE_VIDEO_SCRIPT}</script>` : ""}`;

  return pageShell(
    "Hoa hồng của bạn",
    body,
    DASHBOARD_EXTRA_CSS + (catalogSection ? CATALOG_CSS : "") + (handbook ? HANDBOOK_TAB_CSS : "") + (guideVideo || guideVideoTab ? GUIDE_VIDEO_CSS : "")
  );
}

/**
 * CSS rieng cua dashboard (trang Tips dung chung pageShell nen khong dat o do): le trang hep tren dien thoai, bottom
 * bar, loi chao, khoi 7 ngay, o tim don, popup chon tai khoan, tab Lich su Rut.
 */
const DASHBOARD_EXTRA_CSS = `  @media (max-width: 560px) { .page-content { padding: 1.25rem 0.75rem 3rem; } }
  /* Cho trong cho bottom bar co dinh. */
  body { padding-bottom: calc(76px + env(safe-area-inset-bottom)); }
  .tab-panel[hidden] { display: none !important; }
  .tab-head { margin-bottom: 0.875rem; }
  .tab-head h1 { font-size: clamp(1.35rem, 5.6vw, 1.75rem); }
  .tab-head .subtitle { font-size: 0.8125rem; }
  /* Loi chao: ten to hon "Xin chao", ten dai thi xuong dong chu khong day nut "Co gi moi". */
  .greet-head { margin-bottom: 0.875rem; flex-wrap: nowrap; }
  .greet { display: flex; flex-direction: column; min-width: 0; line-height: 1.2; }
  .greet-hi { font-size: 0.875rem; font-weight: 500; color: var(--text-muted); }
  .greet-name { font-size: clamp(1.5rem, 7vw, 1.875rem); font-weight: 600; color: #fff; overflow-wrap: anywhere; }
  .greet-head .tips-pill { flex-shrink: 0; }
  .partner-bonus { margin: -0.375rem 0 0.875rem; font-size: 0.875rem; color: var(--text-muted); }
  /* Bottom bar: khoang trong GIUA cac muc bang nhau (space-evenly) - chia 5 cot deu thi nhan ngan/dai lam khe lech. */
  .bottom-nav {
    position: fixed; left: 0; right: 0; bottom: 0; z-index: 20;
    display: flex; justify-content: space-evenly;
    padding: 0.375rem 0 calc(0.375rem + env(safe-area-inset-bottom));
    background: oklch(0.17 0.03 288 / 0.88);
    -webkit-backdrop-filter: blur(18px); backdrop-filter: blur(18px);
    border-top: 1px solid var(--card-border);
    box-shadow: 0 -8px 24px oklch(0 0 0 / 0.35);
  }
  /* Man rong (laptop): bar chi rong bang cot noi dung (.page-content 780px tru padding 1rem 2 ben), khong trai het man. */
  @media (min-width: 781px) {
    .bottom-nav {
      left: calc((100% - 780px) / 2 + 1rem); right: calc((100% - 780px) / 2 + 1rem);
      border: 1px solid var(--card-border); border-bottom: 0; border-radius: 18px 18px 0 0;
    }
  }
  .nav-item {
    position: relative; flex: 0 0 auto; display: flex; flex-direction: column; align-items: center; justify-content: center;
    gap: 0.2rem; min-height: 52px; padding: 0 0.125rem; text-decoration: none;
    color: var(--text-dim); font-size: 0.6875rem; font-weight: 600; -webkit-tap-highlight-color: transparent;
  }
  .nav-item span { white-space: nowrap; }
  /* Vung bam vo hinh rong them 2 ben: muc "Vi" chi ~20px chu, ngon tay van trung. */
  .nav-item::after { content: ""; position: absolute; top: 0; bottom: 0; left: -10px; right: -10px; }
  .nav-item[aria-current="page"] { color: oklch(0.85 0.13 320); }
  .nav-item[aria-current="page"]::before {
    content: ""; position: absolute; top: -0.375rem; width: 28px; height: 3px; border-radius: 0 0 3px 3px;
    background: var(--accent); box-shadow: 0 0 12px var(--accent);
  }
  .nav-item[aria-current="page"] svg { filter: drop-shadow(0 0 8px oklch(0.7 0.2 310 / 0.7)); }
  /* Khoi "Don 30 ngay gan day" o tab Vi. */
  .recent-orders { margin-top: 0.25rem; }
  .recent-title { margin: 0; font-size: 0.9375rem; font-weight: 600; color: var(--text-soft); }
  .recent-orders .order-list { margin-top: 0.5rem; }
  .recent-empty { padding: 0.5rem 0 0; }
  .see-all {
    display: block; margin-top: 0.625rem; padding: 0.6875rem; border-radius: 12px; text-align: center;
    background: oklch(1 0 0 / 0.06); border: 1px solid var(--card-border);
    color: var(--text); font-size: 0.875rem; font-weight: 600; text-decoration: none;
  }
  .order-search { margin-bottom: 0.625rem; }
  .order-search input {
    width: 100%; background: oklch(0.2 0.02 280 / 0.6); color: var(--text); border: 1px solid var(--card-border);
    border-radius: 12px; padding: 0.6875rem 0.875rem; font-size: 1rem; font-family: inherit;
  }
  .order-search input::placeholder { color: var(--text-dim); }
  .order-search input:focus { outline: 2px solid var(--accent); outline-offset: 1px; }
  /* Popup: chon tai khoan da luu / nhap moi. */
  .acct-choice { display: flex; flex-direction: column; gap: 0.5rem; border: 0; padding: 0; margin: 0; min-width: 0; }
  .acct-choice legend { font-size: 0.75rem; font-weight: 600; color: var(--text-muted); margin-bottom: 0.375rem; padding: 0; }
  .acct-option {
    display: flex; gap: 0.625rem; align-items: flex-start; padding: 0.6875rem 0.75rem; border-radius: 12px; cursor: pointer;
    background: oklch(0.2 0.02 280 / 0.6); border: 1px solid var(--card-border);
  }
  .acct-option:has(input:checked) { border-color: var(--accent); background: oklch(0.76 0.16 310 / 0.12); }
  .acct-option input { margin-top: 0.2rem; accent-color: oklch(0.7 0.2 310); width: 18px; height: 18px; flex-shrink: 0; }
  .acct-title { font-size: 0.875rem; font-weight: 700; color: #fff; }
  .acct-detail { font-size: 0.8125rem; color: var(--text-soft); margin-top: 0.125rem; overflow-wrap: anywhere; }
  .acct-detail .num { font-variant-numeric: tabular-nums; letter-spacing: 0.02em; color: #fff; font-weight: 600; }
  .new-acct { display: flex; flex-direction: column; gap: 0.875rem; }
  /* .new-acct dat display:flex nen thuoc tinh hidden khong tu an duoc - phai co quy tac rieng. */
  .new-acct[hidden] { display: none; }
  .save-check { display: flex; gap: 0.5rem; align-items: flex-start; font-size: 0.8125rem; color: var(--text-soft); cursor: pointer; }
  .save-check input { width: 18px; height: 18px; margin: 0.0625rem 0 0; accent-color: oklch(0.7 0.2 310); flex-shrink: 0; }
  .save-check small { display: block; color: var(--text-dim); font-size: 0.75rem; }
  /* Tab Lich su Rut. */
  .wd-summary { display: grid; grid-template-columns: 1fr 1fr; gap: 0.5rem; margin-bottom: 0.875rem; }
  .wd-list { display: flex; flex-direction: column; gap: 0.625rem; }
  .wd-card { border-radius: 14px; padding: 0.75rem 0.875rem; margin-bottom: 0; }
  .wd-top { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; }
  .wd-amount { font-size: 1.125rem; font-weight: 650; color: #fff; }
  .wd-amount.void { text-decoration: line-through; color: var(--text-dim); }
  .wd-date { font-size: 0.75rem; color: var(--text-dim); margin-top: 0.125rem; }
  .wd-rows { margin-top: 0.5rem; padding-top: 0.5rem; border-top: 1px solid var(--divider); display: flex; flex-direction: column; gap: 0.3rem; }
  .wd-row { display: flex; justify-content: space-between; gap: 0.75rem; font-size: 0.8125rem; color: var(--text-soft); }
  .wd-row > span:first-child { color: var(--text-dim); flex-shrink: 0; }
  .wd-row > span:last-child { text-align: right; overflow-wrap: anywhere; }
  .wd-row strong { color: var(--highlight); }
  .wd-orders > summary { list-style: none; cursor: pointer; align-items: center; }
  .wd-orders > summary::-webkit-details-marker { display: none; }
  .wd-orders[open] .detail-toggle::after { content: " ▴"; }
  .wd-orders .detail-toggle { margin-left: 0.375rem; }
  .wd-order-list {
    list-style: none; margin: 0.375rem 0 0; padding: 0.25rem 0.625rem; border-radius: 10px;
    background: oklch(0 0 0 / 0.18); border: 1px dashed var(--card-border);
  }
  .wd-order { padding: 0.4375rem 0; min-width: 0; }
  .wd-order + .wd-order { border-top: 1px solid var(--divider); }
  .wd-order-top { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; }
  .wd-order-amount { font-size: 0.8125rem; font-weight: 650; color: var(--highlight); white-space: nowrap; }
  .wd-order-returned { margin-top: 0.15rem; font-size: 0.75rem; font-weight: 600; color: var(--warning); }
  .wd-order-name {
    margin-top: 0.1875rem; font-size: 0.75rem; color: var(--text-soft);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .wd-reason { margin-top: 0.5rem; font-size: 0.8125rem; color: color-mix(in oklch, var(--danger) 45%, white); }
  .wd-proof { display: inline-block; margin-top: 0.5rem; font-size: 0.8125rem; color: var(--accent); font-weight: 600; text-decoration: none; }
  .badge-info { background: oklch(0.45 0.08 250 / 0.3); color: var(--info); border-color: oklch(0.88 0.04 250 / 0.3); }
`;

/** Tab "Huong dan": noi dung So tay ve theo mau dashboard (CSS noi dung dung chung voi /so-tay). */
const HANDBOOK_TAB_CSS = `  .hb { line-height: 1.6; }
  .hb .chips { display: grid; grid-template-columns: 1fr 1fr; gap: 0.5rem; margin: 0 0 1.25rem; }
  .hb .chip { min-width: 0; border-radius: 14px; padding: 0.5rem 0.75rem; background: var(--card-bg); border: 1px solid var(--card-border); }
  .hb .chip:last-child { grid-column: 1 / -1; }
  .hb .chip-label { font-size: 0.625rem; text-transform: uppercase; letter-spacing: 0.06em; font-weight: 700; color: var(--text-dim); }
  .hb .chip-value { font-size: 1.125rem; font-weight: 650; color: var(--accent); }
  .hb .chip.chip-plain .chip-value { color: var(--text); font-size: 1rem; }
  .hb footer.page-footer {
    margin-top: 2rem; padding-top: 1.25rem; border-top: 1px solid var(--card-border);
    color: var(--text-dim); font-size: 0.8125rem; font-style: italic;
  }
${HANDBOOK_CONTENT_CSS}
  @media (max-width: 560px) {
${HANDBOOK_CONTENT_MOBILE_CSS}
  }
`;

/** So don moi trang cua danh sach don (2026-11-04 la 6, 2026-11-23 doi 10 - yeu cau chu bot). */
export const ORDERS_PER_PAGE = 10;

/**
 * Loc the don theo tab + o tim + phan trang trong tung tab (2026-11-04, o tim 2026-11-15). Chi an/hien bang
 * style.display - khong JS thi moi don van hien, tab vo tac dung, thanh trang de trong. Doi tab hoac go tim thi ve
 * trang 1. The phai khop CA tab dang chon LAN tu khoa. Tu khoa chuan hoa cung quy tac voi data-search server sinh
 * (normalizeSearchText). Viet ES5 (khong arrow/const) cho webview cu trong Zalo. Thanh trang: 1, trang cuoi, trang
 * hien tai +-1, cho trong la "…" - toi da 9 o x 36px vua khit khung 390px.
 */
export const ORDER_TABS_SCRIPT = `(function(){
  var PAGE_SIZE = ${ORDERS_PER_PAGE};
  var tabs = document.querySelectorAll('.order-tab');
  var cards = document.querySelectorAll('.order-card[data-group]');
  var pager = document.getElementById('order-pager');
  var tabBar = document.querySelector('.order-tabs');
  var searchBox = document.getElementById('order-search');
  var searchEmpty = document.getElementById('order-search-empty');
  var filter = 'all';
  var query = '';
  var page = 1;
  function each(list, fn) { Array.prototype.forEach.call(list, fn); }
  function norm(s) {
    s = String(s).toLowerCase();
    if (s.normalize) s = s.normalize('NFD');
    return s.replace(/[\\u0300-\\u036f]/g, '').replace(/đ/g, 'd').replace(/^\\s+|\\s+$/g, '');
  }
  function pagerItems(current, total) {
    var items = [];
    for (var p = 1; p <= total; p++) {
      if (p === 1 || p === total || Math.abs(p - current) <= 1) items.push(p);
      else if (items[items.length - 1] !== '…') items.push('…');
    }
    return items;
  }
  function pagerButton(target, label, aria, disabled, current) {
    return '<button type="button" class="pager-btn' + (current ? ' is-current' : '') + '" data-page="' + target +
      '" aria-label="' + aria + '"' + (current ? ' aria-current="page"' : '') + (disabled ? ' disabled' : '') + '>' + label + '</button>';
  }
  function render() {
    var matched = [];
    each(cards, function (card) {
      var inTab = filter === 'all' || card.getAttribute('data-group') === filter;
      var inSearch = !query || (card.getAttribute('data-search') || '').indexOf(query) !== -1;
      if (inTab && inSearch) matched.push(card);
      card.style.display = 'none';
    });
    if (searchEmpty) searchEmpty.style.display = query && matched.length === 0 ? '' : 'none';
    var total = Math.max(1, Math.ceil(matched.length / PAGE_SIZE));
    if (page > total) page = total;
    each(matched.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), function (card) { card.style.display = ''; });
    if (total <= 1) { pager.innerHTML = ''; return; }
    var html = pagerButton(page - 1, '‹', 'Trang trước', page === 1, false);
    each(pagerItems(page, total), function (p) {
      html += p === '…' ? '<span class="pager-gap" aria-hidden="true">…</span>' : pagerButton(p, String(p), 'Trang ' + p, false, p === page);
    });
    html += pagerButton(page + 1, '›', 'Trang sau', page === total, false);
    pager.innerHTML = html;
  }
  each(tabs, function (tab) {
    tab.addEventListener('click', function () {
      filter = tab.getAttribute('data-filter');
      page = 1;
      each(tabs, function (t) { t.setAttribute('aria-pressed', t === tab ? 'true' : 'false'); });
      render();
    });
  });
  if (searchBox) {
    searchBox.addEventListener('input', function () {
      query = norm(searchBox.value);
      page = 1;
      render();
    });
  }
  pager.addEventListener('click', function (event) {
    var target = event.target;
    while (target && target !== pager && !(target.getAttribute && target.getAttribute('data-page'))) target = target.parentNode;
    if (!target || target === pager || target.disabled) return;
    page = Number(target.getAttribute('data-page'));
    render();
    // Dang o cuoi danh sach ma bam sang trang: dua thanh tab len dau man hinh de doc tu don dau tien.
    if (tabBar && tabBar.getBoundingClientRect && tabBar.getBoundingClientRect().top < 0 && tabBar.scrollIntoView) {
      tabBar.scrollIntoView({ block: 'start' });
    }
  });
  render();
})();`;

/**
 * Chuyen tab tuc thi bang bottom bar + nut "Xem tat ca don" (2026-11-15). Server da render san dung tab theo `?tab=`
 * (cac tab khac co thuoc tinh hidden), nen script chi la tang cuong: khong JS thi moi muc van la link `?tab=`, bam la
 * tai lai trang o dung tab. URL giu `?tab=` qua replaceState (tab Vi bo han tham so). ES5 cho webview cu trong Zalo.
 */
export const DASHBOARD_TABS_SCRIPT = `(function(){
  var panels = document.querySelectorAll('[data-panel]');
  var items = document.querySelectorAll('.nav-item');
  function show(key) {
    var found = false;
    for (var i = 0; i < panels.length; i++) if (panels[i].getAttribute('data-panel') === key) found = true;
    if (!found) key = 'vi';
    for (var j = 0; j < panels.length; j++) panels[j].hidden = panels[j].getAttribute('data-panel') !== key;
    for (var k = 0; k < items.length; k++) {
      if (items[k].getAttribute('data-tab') === key) items[k].setAttribute('aria-current', 'page');
      else items[k].removeAttribute('aria-current');
    }
    if (window.history && history.replaceState) history.replaceState(null, '', key === 'vi' ? location.pathname : '?tab=' + key);
    window.scrollTo(0, 0);
  }
  function bind(list, attr) {
    for (var i = 0; i < list.length; i++) {
      list[i].addEventListener('click', function (event) {
        event.preventDefault();
        show(this.getAttribute(attr));
      });
    }
  }
  bind(items, 'data-tab');
  bind(document.querySelectorAll('[data-goto]'), 'data-goto');
})();`;

/**
 * Popup rut tien khi user DA co tai khoan luu san (2026-11-15): chon "Nhap tai khoan moi" thi hien 3 o + o tick va bat
 * lai cac o (required co hieu luc); chon "Tai khoan da luu" thi an + `disabled` (khong bi bat nhap, khong gui len).
 * An bang thuoc tinh hidden - `.new-acct[hidden]` co quy tac CSS rieng vi `.new-acct` dat display:flex.
 */
export const ACCOUNT_CHOICE_SCRIPT = `(function(){
  var dialog = document.getElementById('withdraw-dialog');
  var box = document.getElementById('new-acct');
  if (!dialog || !box) return;
  function sync() {
    var picked = dialog.querySelector('input[name="accountChoice"]:checked');
    var useNew = !picked || picked.value === 'new';
    box.hidden = !useNew;
    var fields = box.querySelectorAll('input, select');
    for (var i = 0; i < fields.length; i++) fields[i].disabled = !useNew;
  }
  var radios = dialog.querySelectorAll('input[name="accountChoice"]');
  for (var i = 0; i < radios.length; i++) radios[i].addEventListener('change', sync);
  sync();
})();`;
