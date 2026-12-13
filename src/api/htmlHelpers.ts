import type { CommissionEntry } from "../core/types.js";
import { todayVnIso } from "../core/vietnamDate.js";

/** Helper dung chung cho moi trang HTML viet tay trong src/api (dashboard user va admin). */

/**
 * Mot so tien hien thi tren web, LUON la so nguyen (yeu cau cua user 2026-10-01).
 *
 * Shopee tra hoa hong le toi phan nghin dong (vd 22.990,5d) nen commission_amount/after_tax_amount
 * trong DB la so thuc; khong lam tron thi cong nhieu don ra "146.457,765đ", trong nhu loi he thong.
 * Lam tron CHI o buoc hien thi - so trong DB giu nguyen do chinh xac, moi phep tinh tien van chay
 * tren so goc (xem commissionMath.ts).
 *
 * Chuoi bi tru di khong lech: thue/phi/phan user deu da duoc Math.round thanh so nguyen tu luc ghi,
 * nen phan thap phan cua "hoa hong goc" va "hoa hong sau thue" luon y het nhau - lam tron tung so
 * roi tru van ra dung bang tru truoc roi lam tron.
 *
 * maximumFractionDigits: 0 dung dung cach cua formatVnd trong adapters/shared/replyText.ts (tin
 * nhan bot) - 2 noi phai ra cung 1 con so cho cung 1 don.
 */
export { formatVnd } from "../core/money.js";

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });
}

/**
 * Cung moc thoi gian nhu formatDateTime() nhung tach lam 2 manh, de trang /admin/orders xep "gio •
 * ngay" tren 1 dong phu duoi ma don. Dinh dang CO DINH (2 chu so, 24h, dd/mm/yyyy) chu khong theo
 * mac dinh cua locale: hang nay nam duoi ma don o cot hep nhat cua bang, de locale tu chon thi
 * "9:05:55" va "09:05:55" lan nhau lam cac dong lech chieu ngang.
 */
export function formatDateTimeParts(iso: string): { time: string; date: string } {
  const value = new Date(iso);
  const timeZone = "Asia/Ho_Chi_Minh";
  return {
    time: value.toLocaleTimeString("vi-VN", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }),
    date: value.toLocaleDateString("vi-VN", { timeZone, day: "2-digit", month: "2-digit", year: "numeric" }),
  };
}

/**
 * Ten thuong hieu tren trang dang nhap + sidebar cua admin va doi tac: bien moi truong BRAND_NAME (rong -> "Hoàn Tiền").
 * Doc LUC GOI (khong phai luc nap module) de dotenv kip nap .env truoc. Goi ban: khach doi ten qua env, khong sua code.
 */
export function brandName(): string {
  return (process.env.BRAND_NAME ?? "").trim() || "Hoàn Tiền";
}

/**
 * Favicon cho MOI trang HTML (2026-12-06). The <link> tro toi cac file PNG do `faviconRoutes.ts` phuc vu o goc domain
 * (xem file do: 5 kich thuoc, phai copy sang dist qua build:assets). Moi trang tu chen chuoi nay
 * vao <head>: them trang HTML moi thi PHAI chen `FAVICON_LINK` (co test quet moi file render trang).
 */
export const FAVICON_LINK = [
  '<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">',
  '<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">',
  '<link rel="icon" type="image/png" sizes="192x192" href="/icon-192x192.png">',
  '<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">',
].join("\n");

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Link do admin nhap (2026-11-17, link group Zalo cua /tra-hoa-hong) truoc khi dua vao `href`: CHI nhan
 * `https://` doc duoc bang URL va khong chua nhay/khoang trang/ngoac nhon. Khong dat thi tra null - mat nut
 * chu khong de `javascript:` hay mot thuoc tinh la lot vao trang cong khai.
 */
export function safeHttpsUrl(value: string | null | undefined): string | null {
  const url = (value ?? "").trim();
  if (!url.startsWith("https://") || /["'<>\s]/.test(url) || !URL.canParse(url)) return null;
  return url;
}

/** Escape 1 chuoi de nhet an toan vao trong 1 JS string literal dung dau nhay don ('...'). */
function jsStringLiteral(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

/**
 * Toast thanh cong goc tren-phai, tu bien mat sau vai giay - dung THUAN CSS animation (class
 * .toast, dinh nghia keyframes trong <style> cua adminHtml.ts), KHONG can JS/setTimeout, giu dung
 * triet ly "HTML tay, JS toi thieu" cua thu muc nay. Dung cho cac action "import"/hang loat - khac
 * banner tinh <div class="success"> da co san cho form ghi 1 don le (van giu nguyen, khong doi).
 */
export function successToast(message: string): string {
  return `<div class="toast" role="status">${escapeHtml(message)}</div>`;
}

/**
 * Tra ve attribute `onsubmit="return confirm('...');"` de gan vao 1 the <form> - popup xac nhan
 * bat buoc cho MOI action lien quan den tien (rut tien, danh dau da tra, huy don, ghi nhan
 * don...). Day la 1 trong so RAT IT ngoai le dung JS phia client trong toan bo
 * src/api - chi la thuoc tinh inline dung API co san cua trinh duyet, khong them script/dependency.
 */
export function confirmOnSubmit(message: string): string {
  return `onsubmit="return confirm('${escapeHtml(jsStringLiteral(message))}');"`;
}

/**
 * Nut copy nhanh 1 gia tri (vd ma don hang) vao clipboard - dung navigator.clipboard.writeText()
 * co san cua trinh duyet, khong them thu vien nao. Ngoai le JS thu 2 (sau confirmOnSubmit), chi
 * 1 dong onclick inline, doi text nut tam thoi de bao da copy thanh cong roi tu doi lai sau 1.2s.
 */
export function copyButton(value: string, label = "Copy"): string {
  const safeValue = escapeHtml(jsStringLiteral(value));
  const safeLabel = escapeHtml(label);
  return (
    `<button type="button" class="copy-btn" onclick="navigator.clipboard.writeText('${safeValue}')` +
    `.then(()=>{this.textContent='Đã copy';setTimeout(()=>{this.textContent='${safeLabel}'},1200)})">${safeLabel}</button>`
  );
}

/**
 * Ban chi-co-icon cua copyButton(), dung trong o bang chat hep (ma don o /admin/orders) - nhan chu
 * "Copy" canh moi ma don lam cot do rong them ~4rem va keo mat khoi chinh no.
 *
 * Phan hoi "da copy" lam bang CACH DOI ICON (copy -> dau tich) chu khong chi doi mau: doi mau don
 * thuan thi nguoi mu mau khong thay gi xay ra. Hai icon nam san trong nut, CSS (.copy-icon /
 * .copy-icon.copied trong adminHtml.ts) chon hien cai nao - nho vay onclick khong phai nhoi mot
 * chuoi SVG vao trong attribute HTML.
 */
export function copyIconButton(value: string, ariaLabel: string): string {
  const safeValue = escapeHtml(jsStringLiteral(value));
  return (
    `<button type="button" class="copy-icon" title="${escapeHtml(ariaLabel)}" aria-label="${escapeHtml(ariaLabel)}"` +
    ` onclick="navigator.clipboard.writeText('${safeValue}')` +
    `.then(()=>{this.classList.add('copied');setTimeout(()=>this.classList.remove('copied'),1200)})">` +
    `<span class="i-copy" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg></span>` +
    `<span class="i-done" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg></span>` +
    `</button>`
  );
}

export type BadgeTone = "success" | "warning" | "danger";

/**
 * Nhan + mau badge cho 1 commission entry - dung chung boi dashboard user va admin.
 *
 * "Đang tạm giữ" (2026-10-08) la TRANG THAI HIEN THI, khong phai trang thai trong DB: entry van la
 * `confirmed`, chi khac o cho `available_from` con o tuong lai. Phai tach ra khoi "Khả dụng" vi 2
 * chu do nghia la RUT DUOC NGAY - de chung nhan voi don chua rut duoc la noi sai voi user ngay tren
 * dong cua don do.
 *
 * `todayVn` nhan tu caller de test chot duoc thoi diem; mac dinh la hom nay gio VN.
 */
export function statusBadge(
  entry: CommissionEntry,
  todayVn: string = todayVnIso()
): { label: string; tone: BadgeTone } {
  if (entry.status === "confirmed" && entry.withdrawalId) {
    return { label: "Đang chờ rút", tone: "warning" };
  }
  if (
    entry.status === "confirmed" &&
    entry.availableFrom !== null &&
    entry.availableFrom > todayVn
  ) {
    return { label: "Đang tạm giữ", tone: "warning" };
  }
  switch (entry.status) {
    case "pending":
      return { label: "Chờ xác nhận", tone: "warning" };
    case "confirmed":
      return { label: "Khả dụng", tone: "success" };
    case "paid":
      return { label: "Đã rút", tone: "success" };
    case "reversed":
      return { label: "Đã huỷ", tone: "danger" };
  }
}

/**
 * Chuan hoa chuoi de tim kiem phia trinh duyet: viet thuong, bo dau tieng Viet, "d gach" thanh "d". Dung cho
 * data-search sinh o server (Tips admin, o tim don cua dashboard user); script client phai chuan hoa tu khoa CUNG
 * quy tac (co test so 2 ban).
 */
export function normalizeSearchText(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .trim();
}

/**
 * Doc 1 tham so ngay "YYYY-MM-DD" tu query string. Tra `undefined` cho moi gia tri khong dung dinh
 * dang HOAC khong phai ngay co that ("2026-13-99") - day la chuoi admin go tay duoc, bo qua mot bo
 * loc sai van tot hon la loc ra bang rong roi de ho tuong he thong mat du lieu.
 */
export function parseIsoDateParam(value: unknown): string | undefined {
  // Nhan "YYYY-MM-DD" (link cu / go tay) hoac "YYYY-MM-DDTHH:mm" (o datetime-local, 2026-10-10).
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(value)) return undefined;
  const parsed = new Date(`${value.length === 10 ? `${value}T00:00` : value}:00.000Z`);
  // Date() tu "cuon" ngay/gio khong co that (31/02 -> 03/03, 25:00 -> 01:00 hom sau) nen phai doi
  // chieu lai chinh chuoi goc.
  if (Number.isNaN(parsed.getTime())) return undefined;
  return parsed.toISOString().slice(0, value.length) === value ? value : undefined;
}
