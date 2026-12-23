import { formatVnd } from "./money.js";
import { supportedMerchantNames } from "./merchants.js";
export type ErrorCode =
  | "INVALID_LINK"
  | "UNSUPPORTED_MERCHANT_LINK"
  | "RETIRED_MERCHANT_LINK"
  | "MERCHANT_NOT_CONFIGURED"
  | "AFFILIATE_API_ERROR"
  | "PROVIDER_UNAVAILABLE"
  | "AFFILIATE_API_TIMEOUT"
  | "RATE_LIMITED"
  | "INSUFFICIENT_BALANCE"
  | "DEBT_NOT_COVERED"
  | "INVALID_DASHBOARD_TOKEN"
  | "WITHDRAWAL_ALREADY_PENDING"
  | "DUPLICATE_CONVERSION"
  | "SUB_ID_NOT_FOUND"
  | "NOT_A_PRODUCT_LINK"
  | "SHOPEEFOOD_WRONG_LINK"
  | "PRODUCT_NOT_AFFILIATE_ELIGIBLE"
  | "ENTRY_ALREADY_WITHDRAWN"
  | "IMPLAUSIBLE_COMMISSION_AMOUNT"
  | "MISSING_WITHDRAWAL_PROOF"
  | "MISSING_BANK_INFO"
  | "ENTRY_NOT_PENDING"
  | "WITHDRAWAL_NOT_CANCELLABLE"
  | "WITHDRAWAL_NOT_PAYABLE"
  | "INVALID_TIP"
  | "INVALID_BROADCAST"
  | "INVALID_CATALOG"
  | "INVALID_SHOPEE_REPORT"
  | "ADMIN_PASSWORD_CHANGE_REJECTED"
  | "INVALID_PARTNER"
  | "PARTNER_PASSWORD_REJECTED";

export class AppError extends Error {
  readonly code: ErrorCode;
  /** thong bao than thien, an toan de hien thi truc tiep cho user cuoi */
  readonly userMessage: string;

  constructor(code: ErrorCode, userMessage: string, cause?: unknown) {
    super(userMessage);
    this.name = "AppError";
    this.code = code;
    this.userMessage = userMessage;
    if (cause !== undefined) this.cause = cause;
  }
}

export class InvalidLinkError extends AppError {
  constructor(reason: string) {
    super("INVALID_LINK", `Link không hợp lệ: ${reason}`);
  }
}

export class UnsupportedMerchantLinkError extends AppError {
  constructor() {
    super(
      "UNSUPPORTED_MERCHANT_LINK",
      "Sàn này em chưa hỗ trợ được á, để em báo admin cập nhật thêm nha 🙏"
    );
  }
}

/**
 * Link cua san TUNG duoc ho tro nhung da ngung (TikTok Shop, Lazada - 2026-09-29).
 * KHONG dung lai UnsupportedMerchantLinkError: message cua no hua "de em bao admin cap nhat
 * them", ma 2 san nay se khong bao gio duoc them lai - hua sai con te hon khong noi gi.
 */
export class RetiredMerchantLinkError extends AppError {
  constructor() {
    super(
      "RETIRED_MERCHANT_LINK",
      `Hiện em chỉ hỗ trợ ${supportedMerchantNames()} thôi ạ 🛒 Bạn gửi link sản phẩm bên đó giúp em nha!`
    );
  }
}

export class MerchantNotConfiguredError extends AppError {
  constructor(merchantDisplayName: string) {
    super(
      "MERCHANT_NOT_CONFIGURED",
      `Hệ thống chưa được cấu hình để tạo link affiliate cho ${merchantDisplayName}, vui lòng thử lại sau.`
    );
  }
}

export class AffiliateApiError extends AppError {
  constructor(detail: string, cause?: unknown) {
    super(
      "AFFILIATE_API_ERROR",
      "Hệ thống affiliate đang gặp sự cố, vui lòng thử lại sau ít phút.",
      cause
    );
    this.message = `Affiliate API error: ${detail}`;
  }
}

export class AffiliateApiTimeoutError extends AppError {
  constructor() {
    super(
      "AFFILIATE_API_TIMEOUT",
      "Hệ thống affiliate phản hồi quá chậm, vui lòng thử lại."
    );
  }
}

export class RateLimitedError extends AppError {
  constructor(retryAfterSeconds: number) {
    super(
      "RATE_LIMITED",
      `Bạn gửi yêu cầu quá nhanh, vui lòng thử lại sau ${retryAfterSeconds} giây.`
    );
  }
}

export class InsufficientBalanceError extends AppError {
  constructor(currentBalanceVnd: number, thresholdVnd: number) {
    super(
      "INSUFFICIENT_BALANCE",
      `Số dư khả dụng của bạn (${formatVnd(currentBalanceVnd)}) chưa đạt mức tối thiểu để rút (${formatVnd(thresholdVnd)}).`
    );
  }
}

/**
 * Kha dung < no hoan tra (2026-10-08, yeu cau truc tiep cua user): chua cho rut cho toi khi Kha dung
 * bu du no. Cau chu KHONG kem "(toi thieu ...)" - moc that su dang chan la so no, khong phai nguong.
 */
export class DebtNotCoveredError extends AppError {
  constructor(availableVnd: number, debtVnd: number) {
    super(
      "DEBT_NOT_COVERED",
      `Bạn đang nợ ${formatVnd(debtVnd)} hoàn trả. Tích luỹ thêm ${formatVnd(debtVnd - availableVnd)} nữa để đủ điều kiện rút tiền.`
    );
  }
}

export class InvalidDashboardTokenError extends AppError {
  constructor() {
    super("INVALID_DASHBOARD_TOKEN", "Đường dẫn không hợp lệ hoặc đã hết hạn.");
  }
}

export class WithdrawalAlreadyPendingError extends AppError {
  constructor() {
    super(
      "WITHDRAWAL_ALREADY_PENDING",
      "Bạn đã có 1 yêu cầu rút tiền đang chờ xử lý, vui lòng đợi admin xử lý xong."
    );
  }
}

export class DuplicateConversionError extends AppError {
  constructor(orderId: string) {
    super("DUPLICATE_CONVERSION", `Đơn hàng "${orderId}" đã được ghi nhận trước đó.`);
  }
}

export class SubIdNotFoundError extends AppError {
  constructor(subId: string) {
    super("SUB_ID_NOT_FOUND", `Không tìm thấy request nào ứng với subId "${subId}".`);
  }
}

/**
 * Link ShopeeFood o domain shopeefood.vn (2026-12-14, chu bot): an_redir voi origin_link tro vao domain nay
 * KHONG mo duoc tren dien thoai (chu bot test that), trong khi shopeefood.shopee.vn mo dung app + dung quan.
 * Cau chu la cua chu bot; "**...**" la cu phap dam cua richText.ts (adapter parse/bo khi gui).
 */
export class ShopeeFoodWrongLinkError extends AppError {
  constructor() {
    super(
      "SHOPEEFOOD_WRONG_LINK",
      "Link này có vẻ chưa đúng 😅\n👉 Bạn mở quán/món trong app Shopee → bấm **Chia sẻ** → **Sao chép liên kết** rồi gửi lại em nha"
    );
  }
}
/**
 * Dung chung cho Shopee Video va URL TikTok khong doc duoc - cau chu KHONG duoc nhac "video"
 * (2026-11-15: cau cu "Cai nay la video..." noi sai voi link ShopeeFood; ShopeeFood da duoc MO LAI 2026-12-14
 * nhung cau van giu chung vi Shopee Video van dung no).
 *
 * (2026-12-20, cau chu cua chu bot) Cung cau voi tin "khong tim thay link" admin da sua o /admin/settings.
 * Ten san di qua supportedMerchantNames (KHONG viet thang "Shopee hoac TikTok Shop"): instance tat TikTok
 * se khong bi nhac toi san khong ho tro.
 */
export class NotAProductLinkError extends AppError {
  constructor(_merchantDisplayName: string) {
    super(
      "NOT_A_PRODUCT_LINK",
      "Em chưa thấy link sản phẩm nào trong tin nhắn này ạ 👀 " +
        `Bạn mở sản phẩm trên ${supportedMerchantNames(undefined, "hoặc")}, bấm Chia sẻ ➔ Sao chép liên kết ` +
        "rồi dán vào đây, em tạo link hoàn tiền cho bạn ngay nha!"
    );
  }
}

/**
 * San pham co that va link hop le, nhung nguoi ban CHUA bat tiep thi lien ket cho no (hoa hong 0%,
 * khong co trong Affiliate Center) - nguon affiliate tu choi tao link. Tach rieng khoi
 * AffiliateApiError vi day KHONG phai su co he thong: thu lai bao nhieu lan cung cho ket qua y het,
 * nen tuyet doi khong duoc noi voi user "vui long thu lai sau" (phat hien 2026-09-02).
 */
export class ProductNotAffiliateEligibleError extends AppError {
  constructor(detail: string) {
    super(
      "PRODUCT_NOT_AFFILIATE_ELIGIBLE",
      "⚠️ Sản phẩm này shop chưa bật hoa hồng nên đơn sẽ không được hoàn tiền nha. " +
        "Muốn có cashback thì bạn thử tìm sản phẩm tương tự ở shop khác xem sao!"
    );
    this.message = `Product not affiliate eligible: ${detail}`;
  }
}

/**
 * Admin bam "Huy yeu cau" tren 1 yeu cau khong con o trang thai 'requested' (da tra, hoac da huy roi)
 * - 2026-10-08. Huy mot yeu cau DA TRA se tha entry ve "confirmed" trong khi tien that da ra khoi
 * ngan hang, tuc tao ra tien khong co that.
 */
export class WithdrawalNotCancellableError extends AppError {
  constructor() {
    super(
      "WITHDRAWAL_NOT_CANCELLABLE",
      "Chỉ huỷ được yêu cầu rút đang chờ thanh toán."
    );
  }
}

/**
 * Danh dau "da tra" cho yeu cau KHONG con dang cho (2026-12-09): da huy (tien da ve Kha dung, duyet tiep la tra 2 lan)
 * hoac da tra roi (bam 2 lan / F5 -> tru no them lan nua).
 */
export class WithdrawalNotPayableError extends AppError {
  constructor() {
    super(
      "WITHDRAWAL_NOT_PAYABLE",
      "Yêu cầu rút này không còn ở trạng thái chờ thanh toán (đã huỷ hoặc đã đánh dấu trả). Hãy tải lại trang trước khi chuyển khoản."
    );
  }
}

export class EntryNotPendingError extends AppError {
  constructor() {
    super(
      "ENTRY_NOT_PENDING",
      "Chỉ huỷ được đơn đang ở trạng thái \"Chờ xác nhận\" - đơn đã \"Khả dụng\" được xem là đã hoàn tất, không thể huỷ qua đây nữa."
    );
  }
}

/**
 * Rieng cho reverseCommissionEntry() khi goi voi allowNonPending=true (chi CLI reverse-entry dung -
 * loi thoat duy nhat cho Shopee ghi tay, vi duong nay khong co giai doan "pending") - van
 * chan neu entry da gan vao 1 yeu cau rut tien, vi tien co the da chuyen that.
 */
export class EntryAlreadyWithdrawnError extends AppError {
  constructor() {
    super(
      "ENTRY_ALREADY_WITHDRAWN",
      "Đơn hàng này đã nằm trong 1 yêu cầu rút tiền (đang chờ hoặc đã trả), không thể huỷ trực tiếp qua đây."
    );
  }
}

/** Du lieu Tips (tieu de rong/qua dai, anh sai dinh dang, danh sach sap xep loi thoi...) - 2026-10-14. */
export class InvalidTipError extends AppError {
  constructor(userMessage: string) {
    super("INVALID_TIP", userMessage);
  }
}

/** Du lieu chien dich gui tin hang loat (tin rong, khong co nguoi nhan, gio hen sai...) - 2026-11-16. */
export class InvalidBroadcastError extends AppError {
  constructor(userMessage: string) {
    super("INVALID_BROADCAST", userMessage);
  }
}

/**
 * File bao cao Shopee thieu cot bat buoc (2026-11-13) - tu choi CA file thay vi de moi don bao mot loi
 * ky thuat (hoac te hon: ghi tien 0d) khi Shopee doi ten cot.
 */
export class InvalidShopeeReportError extends AppError {
  constructor(missingColumns: readonly string[]) {
    super(
      "INVALID_SHOPEE_REPORT",
      `File không phải báo cáo hoa hồng Shopee Affiliate hoặc Shopee đã đổi tên cột - thiếu cột: ${missingColumns.map((c) => `"${c}"`).join(", ")}. Chưa ghi đơn nào.`
    );
  }
}

/** Danh sach San pham goi y loi thoi luc sap xep (2026-11-04). */
export class InvalidCatalogError extends AppError {
  constructor(userMessage: string) {
    super("INVALID_CATALOG", userMessage);
  }
}

export class MissingBankInfoError extends AppError {
  constructor() {
    super("MISSING_BANK_INFO", "Vui lòng điền đầy đủ số tài khoản, tên chủ tài khoản và ngân hàng.");
  }
}

export class ImplausibleCommissionAmountError extends AppError {
  constructor(commissionAmount: number, orderAmount: number, maxRatioPercent: number) {
    super(
      "IMPLAUSIBLE_COMMISSION_AMOUNT",
      `Hoa hồng ${formatVnd(commissionAmount)} vượt quá ${maxRatioPercent}% giá trị đơn ` +
        `(${formatVnd(orderAmount)}), có thể gõ nhầm. Kiểm tra lại hoặc tăng ` +
        `COMMISSION_MAX_RATIO_PERCENT nếu đúng.`
    );
  }
}

/**
 * Nguon affiliate khong goi duoc (RioHub sap, het han muc, key sai, khong voi toi duoc ten mien
 * nao). KHAC HAN ProductNotAffiliateEligibleError: ca do thu lai bao nhieu lan cung the, con ca
 * nay thu lai sau co the chay.
 *
 * MOI loi loai nay deu phai BAO ADMIN - day la ly do no la mot lop rieng thay vi dung chung
 * AffiliateApiError: adapter nhin `instanceof` la biet co phai canh bao hay khong.
 *
 * userMessage o day chi la DU PHONG - adapter se thay bang template
 * `tiktokProviderDownTemplate` admin sua duoc tren /admin/settings.
 */
export class ProviderUnavailableError extends AppError {
  constructor(
    readonly providerErrorCode: string,
    detail: string
  ) {
    super("PROVIDER_UNAVAILABLE", "Hệ thống affiliate đang bảo trì, bạn thử lại sau ít phút nhé.");
    this.message = `Provider unavailable (${providerErrorCode}): ${detail}`;
  }
}

/** Du lieu doi tac khong hop le (2026-11-17) - userMessage hien thang tren form /admin/doi-tac. */
export class InvalidPartnerError extends AppError {
  constructor(userMessage: string) {
    super("INVALID_PARTNER", userMessage);
  }
}

/** Doi/dat lai mat khau doi tac bi tu choi. wrongCurrentPassword = sai mat khau hien tai (route tra 401). */
export class PartnerPasswordError extends AppError {
  readonly wrongCurrentPassword: boolean;
  constructor(userMessage: string, wrongCurrentPassword = false) {
    super("PARTNER_PASSWORD_REJECTED", userMessage);
    this.wrongCurrentPassword = wrongCurrentPassword;
  }
}
