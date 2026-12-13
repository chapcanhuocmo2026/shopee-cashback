/**
 * Phep tinh chia hoa hong 1 don hang - tach ra day (thay vi de nguyen trong ledgerStore) vi CO HAI
 * noi can no: ledgerStore.recordConversion() ghi tien that vao DB, va trang So tay hoan tien
 * (/so-tay) hien vi du minh hoa cho user. Neu 2 noi tu tinh rieng thi So tay se hua 1 con so ma
 * dashboard tra 1 con so khac.
 *
 * Thu tu tru (tham khao theo cach 1 bot doi thu hien thi, chot 2026-08-17): thue tinh tren hoa hong
 * GOC -> phi san tinh tren phan DA TRU THUE (khong phai tren hoa hong goc) -> phan user nhan tinh
 * tren phan con lai sau ca thue va phi.
 */

export interface CommissionBreakdownInput {
  commissionAmount: number;
  taxPercent: number;
  platformFeePercent: number;
  userSharePercent: number;
  /**
   * % doi tac nhan (2026-11-17, xem partnerStore.ts), tinh tren CUNG goc voi phan user (afterTaxAmount).
   * Tuy chon, mac dinh 0: don khong co doi tac va moi cho goi cu giu nguyen ket qua.
   */
  partnerSharePercent?: number;
}

export interface CommissionBreakdown {
  /** Tien thue tru tren hoa hong goc. */
  taxAmount: number;
  /** Con lai sau khi tru thue, TRUOC khi tru phi san - la co so de tinh phi san. */
  afterTaxOnly: number;
  platformFeeAmount: number;
  /** Con lai sau ca thue lan phi san - la co so de chia cho user va chu bot. */
  afterTaxAmount: number;
  userShareAmount: number;
  /** Phan doi tac gioi thieu (2026-11-17) - 0 khi don khong co doi tac. */
  partnerShareAmount: number;
  /** Phan chu bot giu lai. */
  botShareAmount: number;
}

/**
 * Tru truoc % hoa hong san bao (2026-11-13, yeu cau chu bot): so con lai moi la "hoa hong" cua don,
 * dua vao computeCommissionBreakdown. KHONG lam tron - hoa hong Shopee le toi phan nghin dong, lam
 * tron chi o buoc hien thi (formatVnd). Dung CHUNG cho ghi ledger va chi tiet tung mon de 2 noi cong
 * lai khop nhau.
 */
export function applyPreDeduct(sourceAmount: number, preDeductPercent: number): number {
  if (preDeductPercent === 0) return sourceAmount;
  return (sourceAmount * (100 - preDeductPercent)) / 100;
}

export function computeCommissionBreakdown(input: CommissionBreakdownInput): CommissionBreakdown {
  const taxAmount = Math.round((input.commissionAmount * input.taxPercent) / 100);
  const afterTaxOnly = input.commissionAmount - taxAmount;
  const platformFeeAmount = Math.round((afterTaxOnly * input.platformFeePercent) / 100);
  const afterTaxAmount = afterTaxOnly - platformFeeAmount;
  const userShareAmount = Math.round((afterTaxAmount * input.userSharePercent) / 100);
  const partnerShareAmount = Math.round((afterTaxAmount * (input.partnerSharePercent ?? 0)) / 100);
  // Phan chu bot la PHAN CON LAI, khong lam tron rieng - lam tron ca 3 phia thi tong co the lech vai
  // dong so voi afterTaxAmount.
  const botShareAmount = afterTaxAmount - userShareAmount - partnerShareAmount;

  return { taxAmount, afterTaxOnly, platformFeeAmount, afterTaxAmount, userShareAmount, partnerShareAmount, botShareAmount };
}
