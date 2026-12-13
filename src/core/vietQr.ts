import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";
import { VIETNAM_BANKS } from "./vietnamBanks.js";

/**
 * Sinh link anh QR chuyen khoan (VietQR) cho trang /admin/withdrawals (2026-10-04, yeu cau cua user).
 *
 * **ANH DUOC TAI TU MAY CHU BEN THU BA (img.vietqr.io)**, nghia la trinh duyet cua admin gui SANG
 * HO ngan hang + so tai khoan + so tien cua khach moi lan hien QR (ten chu TK KHONG con gui tu 2026-11-04). Danh doi nay da duoc user
 * chon co y (2026-10-04) sau khi duoc trinh bay ca phuong an sinh QR ngay tren server. Vi vay trang
 * admin dat anh QR trong <details> dong san: chi row nao admin BAM MO moi goi sang do, khong phai ca
 * 50 dong deu gui du lieu khach di ngay khi mo trang.
 *
 * Ma ngan hang lay tu danh sach chinh thuc cua VietQR (https://api.vietqr.io/v2/banks, tra ngay
 * 2026-10-04) chu KHONG phai tu doan: gan nham ma = QR tro sang ngan hang khac, admin quet xong
 * chuyen nham tien ma khong he biet.
 */

/**
 * Ten ngan hang trong VIETNAM_BANKS -> ma ngan hang cua VietQR.
 *
 * CHI chua ngan hang co `isTransfer = 1` trong danh sach VietQR. Ngan hang nao VietQR bao KHONG ho
 * tro chuyen khoan thi CO Y khong co mat o day (xem BANKS_WITHOUT_VIETQR) - tra ve null de UI an nut
 * QR di, tot hon la hien mot ma QR khong chuyen duoc.
 *
 * Giu DONG BO voi VIETNAM_BANKS: them ngan hang moi vao danh sach do thi phai them vao day HOAC vao
 * BANKS_WITHOUT_VIETQR. Co test chan (vietQr.test.ts) nen quen se do test chu khong am tham mat QR.
 */
const VIETQR_BANK_CODES: Readonly<Record<string, string>> = {
  Momo: "momo",
  Vietcombank: "VCB",
  VietinBank: "ICB",
  BIDV: "BIDV",
  Agribank: "VBA",
  Techcombank: "TCB",
  "MB Bank": "MB",
  ACB: "ACB",
  VPBank: "VPB",
  Sacombank: "STB",
  TPBank: "TPB",
  HDBank: "HDB",
  SHB: "SHB",
  VIB: "VIB",
  Eximbank: "EIB",
  OCB: "OCB",
  MSB: "MSB",
  SeABank: "SEAB",
  SCB: "SCB",
  "Bac A Bank": "BAB",
  PVcomBank: "PVCB",
  "Nam A Bank": "NAB",
  ABBANK: "ABB",
  // LienVietPostBank da doi ten thanh LPBank (Ngan hang TMCP Loc Phat Viet Nam) - ten cu van giu
  // trong VIETNAM_BANKS vi user da chon no khi gui yeu cau rut, doi ten se lam cac yeu cau cu mat khop.
  LienVietPostBank: "LPB",
  Kienlongbank: "KLB",
  BaoVietBank: "BVB",
  VietBank: "VIETBANK",
  PGBank: "PGB",
  NCB: "NCB",
  SaigonBank: "SGICB",
  "CIMB Việt Nam": "CIMB",
  "Shinhan Bank Việt Nam": "SHBVN",
  "Woori Bank Việt Nam": "WVN",
};

/**
 * Ngan hang trong VIETNAM_BANKS ma VietQR BAO KHONG ho tro chuyen khoan (`isTransfer = 0`), tra ngay
 * 2026-10-04. Liet ke tuong minh thay vi de thieu, de test phan biet duoc "da kiem, that su khong co"
 * voi "quen chua them".
 */
const BANKS_WITHOUT_VIETQR: ReadonlySet<string> = new Set([
  // DongA Bank da duoc chuyen giao bat buoc va doi thanh "Ngan hang So Vikki"; VietQR van liet ke
  // (bin 970406) nhung danh dau khong ho tro chuyen khoan.
  "DongA Bank",
  "Standard Chartered Việt Nam",
  "HSBC Việt Nam",
]);

/** Dung cho test dong bo - khong dung trong code chay that. */
export const VIETQR_COVERAGE = {
  codes: VIETQR_BANK_CODES,
  unsupported: BANKS_WITHOUT_VIETQR,
  allBanks: VIETNAM_BANKS,
};

export interface VietQrInput {
  bankName: string;
  accountNumber: string;
  // KHONG co `accountHolder` (2026-11-04, yeu cau chu bot): QR chi dua tren ngan hang + STK. Ten chu TK
  // chi la kenh DOI CHIEU cua admin (cot "Tai khoan thu huong"), khong duoc nam trong viec sinh QR.
  /** So tien VND. Lam tron ve so nguyen vi VietQR khong nhan phan thap phan. */
  amount: number;
  /**
   * Noi dung chuyen khoan - TUY CHON. Bo trong (mac dinh o /admin/withdrawals tu 2026-10-08, yeu cau
   * user) thi QR KHONG mang `addInfo`, app ngan hang tu dien noi dung mac dinh cua no. Neu truyen thi
   * giu NGAN va KHONG chua userId - chuoi nay di sang may chu ben thu ba.
   */
  note?: string;
}

/**
 * Link anh QR, hoac `null` khi khong the sinh duoc (ngan hang chua co ma, ngan hang khong ho tro
 * chuyen khoan, so tai khoan rong, so tien khong hop le).
 *
 * Tra `null` thay vi nem loi: day nam tren duong RENDER mot trang admin - mot yeu cau rut co du lieu
 * ngan hang la khong duoc phep lam sap ca trang danh sach tien.
 */
export function vietQrImageUrl(input: VietQrInput): string | null {
  const bankName = input.bankName.trim();
  const accountNumber = input.accountNumber.trim();
  if (bankName === "" || accountNumber === "") return null;
  if (BANKS_WITHOUT_VIETQR.has(bankName)) return null;

  const code = VIETQR_BANK_CODES[bankName];
  if (!code) return null;

  // So tien phai la so nguyen duong; 0 hoac am thi bo tham so di (QR van quet duoc, admin tu nhap tien)
  // chu khong gui "NaN"/"-5" sang cho ho.
  const amount = Math.round(input.amount);
  const params = new URLSearchParams();
  if (Number.isFinite(amount) && amount > 0) params.set("amount", String(amount));
  const note = input.note?.trim() ?? "";
  if (note !== "") params.set("addInfo", note);
  // KHONG gui `accountName` (2026-11-04, yeu cau chu bot). Do that ngay do: bitmap QR GIONG HET TUNG BYTE
  // co hay khong co tham so nay (ca khi ten co them dau cham) - no chi in them 1 dong chu len anh, nen
  // gui sang may chu ben thu ba chi them du lieu ca nhan ma khong them gi cho viec quet. Ten user tu nhap
  // co the sai/thua ky tu; dong chu do khong duoc phep tro thanh ly do QR kho dung. Co test chan.

  // Mau "compact2" = QR kem ten ngan hang + STK + so tien in san, de admin doi chieu bang mat truoc khi quet.
  // Duoi `.svg` chu KHONG `.png` (do that 2026-11-03): img.vietqr.io gio tra 301 moi `.png`/`.jpg`
  // sang `.svg`, nen admin luu ve dien thoai la file SVG ma thu vien anh khong mo duoc. Trang admin
  // vi vay KHONG dua link nay thang vao <img> nua ma di qua route cua minh, doi sang PNG o server
  // (xem fetchVietQrPng ben duoi).
  const query = params.toString();
  return `https://img.vietqr.io/image/${encodeURIComponent(code)}-${encodeURIComponent(
    accountNumber
  )}-compact2.svg${query === "" ? "" : `?${query}`}`;
}

/**
 * Link VietQR cua MOT yeu cau rut tien. Trang /admin/withdrawals (quyet dinh co hien nut QR hay khong)
 * va route anh PNG (sinh anh that) PHAI dung chung ham nay - lech nhau thi trang hien nut ma route
 * tra 404, hoac anh in so tien khac so tren hang.
 *
 * So tien la `amount` = so admin PHAI CHUYEN (da tru no), khong phai so user yeu cau. KHONG truyen
 * noi dung chuyen khoan (yeu cau user 2026-10-08): de trong cho app ngan hang tu lay mac dinh.
 */
export function withdrawalVietQrUrl(w: { bankName: string; bankAccountNumber: string; amount: number }): string | null {
  return vietQrImageUrl({
    bankName: w.bankName,
    accountNumber: w.bankAccountNumber,
    amount: w.amount,
  });
}

// Font cho cac dong chu (STK / so tien) ma SVG cua VietQR khai bao "Arial": may chu
// Railway khong co Arial, nen nap font co san cua anh "don ve" (ho tro tieng Viet) lam font mac dinh.
// Dung chung thu muc assets da duoc `npm run build:assets` copy sang dist/.
const QR_FONT_FILES = [fileURLToPath(new URL("./orderImage/assets/Montserrat-Bold.ttf", import.meta.url))];

export interface FetchVietQrPngOptions {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/**
 * Tai SVG tu VietQR roi doi sang PNG bang resvg (cung thu vien voi anh "don ve", khong goi them dich
 * vu nao). Tra `null` cho MOI duong that bai (mang loi, timeout, VietQR tra khong phai SVG, SVG hong)
 * thay vi nem: caller la mot route anh, tra 502 la du.
 *
 * Danh doi so voi truoc: du lieu ngan hang van di sang img.vietqr.io (dung lua chon 2026-10-04 cua
 * user), chi khac la do MAY CHU gui chu khong phai trinh duyet cua admin.
 */
export async function fetchVietQrPng(svgUrl: string, options: FetchVietQrPngOptions = {}): Promise<Buffer | null> {
  const { timeoutMs = 8000, fetchImpl = fetch } = options;
  try {
    const res = await fetchImpl(svgUrl, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const svg = await res.text();
    if (!/<svg[\s>]/.test(svg)) return null;
    const png = new Resvg(svg, {
      font: { loadSystemFonts: false, fontFiles: QR_FONT_FILES, defaultFontFamily: "Montserrat" },
    })
      .render()
      .asPng();
    return png.length > 0 ? png : null;
  } catch (err) {
    console.warn("[vietqr] khong tao duoc anh PNG:", err instanceof Error ? err.message : err);
    return null;
  }
}
