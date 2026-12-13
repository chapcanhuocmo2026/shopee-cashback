import { readFileSync } from "node:fs";
import satori from "satori";
import { Resvg } from "@resvg/resvg-js";
import { formatVnd } from "../money.js";
import type { WithdrawalRequest } from "../types.js";

/**
 * Phieu xac nhan chi tra (2026-11-28, chu bot): bot tu ve thay cho anh chup man hinh chuyen khoan admin
 * phai upload tay. Mang ten + mau cua CHINH bot, KHONG logo/mau cua ngan hang nao - day la phieu cua
 * bot xac nhan da chuyen, khong phai bien lai ngan hang (da tu choi phuong an ve lai bien lai OCB).
 *
 * Khung 9:16 (1080x1920, chu bot chon) de xem tron man hinh dien thoai. PNG (khong JPEG nhu anh "don
 * ve"): phieu toan mang mau phang + chu nen PNG vua nhe vua net hon.
 */
export const WITHDRAWAL_RECEIPT_WIDTH = 1080;
export const WITHDRAWAL_RECEIPT_HEIGHT = 1920;

export interface WithdrawalReceiptView {
  brandName: string;
  /** "27/11/2026 - 12:37" gio VN. */
  paidAtText: string;
  /** So admin THAT SU chuyen (`amount`, da tru no) - dung so tren QR. */
  amountText: string;
  holder: string;
  bankName: string;
  /** STK che con 4 so cuoi. */
  accountMasked: string;
  /** Moi phan tu la mot hang (admin tu ngat dong trong /admin/settings). */
  noteLines: string[];
  /** 8 ky tu dau cua id yeu cau (UUID), viet hoa - du de user/admin doi chieu trong tab Lich su Rut. */
  code: string;
}

export interface RenderedWithdrawalReceipt {
  data: Buffer;
  width: number;
  height: number;
}

export function maskAccountNumber(accountNumber: string): string {
  const digits = accountNumber.replace(/\s+/g, "");
  if (digits.length <= 4) return "****";
  return `****${digits.slice(-4)}`;
}

export function formatReceiptTime(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("day")}/${get("month")}/${get("year")} - ${get("hour")}:${get("minute")}`;
}

/** Ham THUAN: dung view tu yeu cau rut + 2 setting. Dong rong trong noi dung bi bo. */
export function buildWithdrawalReceiptView(params: {
  withdrawal: Pick<WithdrawalRequest, "id" | "amount" | "bankName" | "bankAccountNumber" | "bankAccountHolder">;
  paidAt: Date;
  brandName: string;
  note: string;
}): WithdrawalReceiptView {
  const { withdrawal } = params;
  return {
    brandName: params.brandName.trim(),
    paidAtText: formatReceiptTime(params.paidAt),
    amountText: formatVnd(withdrawal.amount),
    holder: withdrawal.bankAccountHolder.trim().toLocaleUpperCase("vi-VN"),
    bankName: withdrawal.bankName.trim(),
    accountMasked: maskAccountNumber(withdrawal.bankAccountNumber),
    noteLines: params.note
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== ""),
    code: withdrawal.id.replace(/-/g, "").slice(0, 8).toUpperCase(),
  };
}

type SatoriNode = Parameters<typeof satori>[0];

const ASSETS = new URL("./assets/", import.meta.url);
const readAsset = (file: string): Buffer => readFileSync(new URL(file, ASSETS));
const FONTS = [
  { name: "M", data: readAsset("Montserrat-Bold.ttf"), weight: 700 as const, style: "normal" as const },
  { name: "M", data: readAsset("Montserrat-ExtraBold.ttf"), weight: 800 as const, style: "normal" as const },
];

const PURPLE = "#6a3fd0";
const GREEN = "#16a34a";
const INK = "#1f1a33";
const MUTED = "#7a7391";
const LINE = "#e7e2f3";

const box = (style: Record<string, unknown>, ...children: unknown[]): SatoriNode =>
  ({
    type: "div",
    props: { style: { display: "flex", ...style }, children: children.length === 1 ? children[0] : children },
  }) as unknown as SatoriNode;

function row(label: string, lines: string[], sub: string | null, last: boolean): SatoriNode {
  return box(
    {
      justifyContent: "space-between",
      alignItems: "flex-start",
      gap: 30,
      padding: last ? "40px 0 8px" : "40px 0",
      borderBottom: last ? "none" : `2px solid ${LINE}`,
    },
    box({ fontSize: 34, color: MUTED, fontWeight: 700, flexShrink: 0 }, label),
    box(
      { flex: 1, minWidth: 0, flexDirection: "column", alignItems: "flex-end", textAlign: "right" },
      box(
        { flexDirection: "column", alignItems: "flex-end", fontSize: 35, color: INK, fontWeight: 800, lineHeight: 1.3 },
        ...lines.map((line) => box({}, line))
      ),
      ...(sub ? [box({ fontSize: 32, color: MUTED, fontWeight: 700, marginTop: 10 }, sub)] : [])
    )
  );
}

function buildTree(view: WithdrawalReceiptView): SatoriNode {
  const check = {
    type: "svg",
    props: {
      width: 110,
      height: 110,
      viewBox: "0 0 24 24",
      children: {
        type: "path",
        props: {
          d: "M5 12.5l4.5 4.5L19 7.5",
          fill: "none",
          stroke: "#fff",
          "stroke-width": 2.6,
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        },
      },
    },
  };
  const rows: [string, string[], string | null][] = [
    ["Người nhận", [view.holder], null],
    ["Ngân hàng", [view.bankName], `STK ${view.accountMasked}`],
    ...(view.noteLines.length > 0 ? ([["Nội dung", view.noteLines, null]] as [string, string[], null][]) : []),
    ["Mã yêu cầu rút", [`#${view.code}`], null],
  ];
  return box(
    {
      width: WITHDRAWAL_RECEIPT_WIDTH,
      height: WITHDRAWAL_RECEIPT_HEIGHT,
      flexDirection: "column",
      alignItems: "center",
      justifyContent: "center",
      fontFamily: "M",
      backgroundImage: "linear-gradient(180deg, #2a1a5e 0%, #4b2c9c 50%, #f3effb 50%, #f3effb 100%)",
    },
    box({ fontSize: 52, fontWeight: 800, color: "#fff", letterSpacing: 1 }, view.brandName),
    box({ marginTop: 14, fontSize: 34, fontWeight: 700, color: "#d9ccff" }, "Phiếu xác nhận chi trả"),
    box(
      {
        marginTop: 160,
        width: 940,
        flexDirection: "column",
        alignItems: "center",
        backgroundColor: "#fff",
        borderRadius: 48,
        padding: "0 52px 56px",
        boxShadow: "0 24px 70px rgba(40,20,90,0.18)",
      },
      box(
        {
          marginTop: -95,
          width: 190,
          height: 190,
          borderRadius: 95,
          backgroundColor: GREEN,
          alignItems: "center",
          justifyContent: "center",
          border: "12px solid #fff",
        },
        check
      ),
      box({ marginTop: 40, fontSize: 56, fontWeight: 800, color: GREEN }, "Đã chuyển tiền cho bạn"),
      box({ marginTop: 20, fontSize: 36, fontWeight: 700, color: MUTED }, view.paidAtText),
      box({ marginTop: 36, fontSize: 128, fontWeight: 800, color: PURPLE }, view.amountText),
      box(
        { marginTop: 48, width: "100%", flexDirection: "column", borderTop: `2px solid ${LINE}` },
        ...rows.map(([label, lines, sub], index) => row(label, lines, sub, index === rows.length - 1))
      )
    )
  );
}

export async function renderWithdrawalReceipt(view: WithdrawalReceiptView): Promise<RenderedWithdrawalReceipt> {
  const svg = await satori(buildTree(view), {
    width: WITHDRAWAL_RECEIPT_WIDTH,
    height: WITHDRAWAL_RECEIPT_HEIGHT,
    fonts: FONTS,
  });
  const png = new Resvg(svg, { fitTo: { mode: "width", value: WITHDRAWAL_RECEIPT_WIDTH } }).render().asPng();
  return { data: Buffer.from(png), width: WITHDRAWAL_RECEIPT_WIDTH, height: WITHDRAWAL_RECEIPT_HEIGHT };
}
