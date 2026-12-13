import type { CommissionLookup } from "./commissionLookup.js";
import { computeCommissionBreakdown } from "./commissionMath.js";
import { AppError } from "./errors.js";
import { extractProductUrls, parseProductLink } from "./linkValidator.js";
import { getMerchantConfig } from "./merchants.js";
import type { ParsedProductLink } from "./types.js";

/**
 * Tra so tien hoan uoc tinh cho KHACH VANG LAI tren trang cong khai /tra-hoa-hong (2026-11-17, yeu cau chu bot).
 *
 * CHI TRA SO, KHONG TAO LINK: khach vang lai khong co userId nen khong co ai de ghi nhan hoa hong. Tao link
 * affiliate o day thi tien ve het cho chu bot trong khi trang dang noi ve hoan tien - khach se tuong minh duoc
 * hoan. Muon duoc hoan, khach phai vao group lay link tu bot.
 *
 * Khong biet gi ve express; lookup va parser duoc tiem de test khong goi mang.
 */

/** Dai hon muc nay chac chan khong phai mot link/doan chia se - chan truoc khi dua vao regex va parser. */
export const COMMISSION_CHECK_MAX_INPUT_LENGTH = 2000;

export type CommissionCheckResult =
  /** Tra duoc: `userAmount` la so khach THUC NHAN (da qua computeCommissionBreakdown), luon > 0. */
  | { kind: "estimate"; userAmount: number; productName: string | null; imageUrl: string | null }
  /** So 0 da XAC MINH tu nguon - khac han "unavailable" (xem commissionLookup.ts). */
  | { kind: "no_commission"; productName: string | null; imageUrl: string | null }
  /** KHONG BIET (nguon loi/timeout/het han muc). Tuyet doi khong noi "chua bat hoa hong" o nhanh nay. */
  | { kind: "unavailable" }
  /** Dau vao khong tra duoc; `message` an toan de hien thang cho khach. */
  | { kind: "invalid"; message: string };

export interface CommissionCheckRates {
  taxPercent: number;
  platformFeePercent: number;
  userSharePercent: number;
}

export interface CommissionCheckDeps {
  lookup: CommissionLookup;
  rates: CommissionCheckRates;
  parseLink?: (url: string) => Promise<ParsedProductLink>;
}

const EMPTY_MESSAGE = "Bạn dán link sản phẩm vào ô bên trên rồi bấm tra nhé.";
const NOT_A_LINK_MESSAGE = "Mình chưa thấy link sản phẩm nào trong nội dung bạn dán. Bạn thử dán lại link nhé.";
const NOT_A_PRODUCT_MESSAGE = "Link này không phải trang sản phẩm nên mình chưa tra được. Bạn thử link của một sản phẩm cụ thể nhé.";

export async function checkCommission(input: string, deps: CommissionCheckDeps): Promise<CommissionCheckResult> {
  const text = input.trim();
  if (text === "") return { kind: "invalid", message: EMPTY_MESSAGE };
  if (text.length > COMMISSION_CHECK_MAX_INPUT_LENGTH) return { kind: "invalid", message: NOT_A_LINK_MESSAGE };

  // Nut "Chia se" cua app dan ca cau gioi thieu kem link - nhat link dau tien ra thay vi bat khach tu cat.
  const url = extractProductUrls(text)[0] ?? text;
  // Khach go chu thuong (ten san pham, cau hoi): cau "khong phai URL hop le" cua parser kho hieu voi ho.
  if (!URL.canParse(url)) return { kind: "invalid", message: NOT_A_LINK_MESSAGE };

  let parsed: ParsedProductLink;
  try {
    parsed = await (deps.parseLink ?? parseProductLink)(url);
  } catch (err) {
    return { kind: "invalid", message: err instanceof AppError ? err.userMessage : NOT_A_LINK_MESSAGE };
  }

  // Nguon tra hoa hong chi biet san pham Shopee (xem commissionLookup.ts).
  if (parsed.merchant !== "shopee") {
    const merchantName = getMerchantConfig(parsed.merchant).displayName;
    return {
      kind: "invalid",
      message: `Trang này mới tra được link Shopee. Với link ${merchantName}, bạn gửi vào group để bot báo số tiền hoàn nhé.`,
    };
  }
  if (!parsed.itemId) return { kind: "invalid", message: NOT_A_PRODUCT_MESSAGE };

  const found = await deps.lookup.lookup(parsed.itemId);
  if (found === null) return { kind: "unavailable" };
  if (found.commissionAmount <= 0) {
    return { kind: "no_commission", productName: found.productName, imageUrl: found.imageUrl };
  }

  // LAY THANG so hoa hong da ap tran cua nguon - khong nhan ratePercent voi price (xem commissionLookup.ts).
  const { userShareAmount } = computeCommissionBreakdown({
    commissionAmount: found.commissionAmount,
    taxPercent: deps.rates.taxPercent,
    platformFeePercent: deps.rates.platformFeePercent,
    userSharePercent: deps.rates.userSharePercent,
  });
  // Lam tron xuong con 0d thi khong khoe "hoan ~0d", va cung khong duoc noi "shop chua bat hoa hong".
  if (userShareAmount <= 0) return { kind: "unavailable" };

  return { kind: "estimate", userAmount: userShareAmount, productName: found.productName, imageUrl: found.imageUrl };
}
