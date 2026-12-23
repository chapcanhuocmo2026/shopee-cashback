import { formatVnd } from "../../core/money.js";
import type { CommissionEstimate, PromotionItem } from "../../core/affiliateProvider.js";
import { computeCommissionBreakdown } from "../../core/commissionMath.js";
import { getMerchantConfig, supportedMerchantNames, type MerchantId } from "../../core/merchants.js";
import type { ConfirmedOrderItem } from "../../core/orderIngest.js";
import type { RefCommandResult } from "../../core/partnerReferral.js";
import { formatPartnerValidity } from "../../core/partnerStatus.js";

export const USAGE_TEXT =
  "👋 Gửi cho mình link sản phẩm {{san}} (ví dụ: https://vn.shp.ee/xxxxxxx), " +
  "mình sẽ trả về link áp mã cho bạn.";

/**
 * Render `{{san}}` = danh sach san DANG ho tro ("Shopee" / "Shopee va TikTok Shop").
 *
 * Vi sao la PLACEHOLDER chu khong phai noi thang ten san vao default (quyet dinh cua chu bot
 * 2026-10-09): gia tri trong DB de len default trong code, nen instance da bam Luu o
 * /admin/settings se KHONG nhan duoc ten san moi du da sua default. Co placeholder thi admin chi
 * phai sua tay DUNG MOT LAN de chen `{{san}}` vao, tu do ve sau bat/tat san nao cung tu dong dung.
 *
 * Template cu (chua co `{{san}}`) van chay binh thuong - renderTemplate bo qua key khong co mat.
 */
export function formatUsageText(template: string): string {
  return renderTemplate(template, { san: supportedMerchantNames() });
}

/**
 * Zalo DM voi noi dung khong khop lenh "xemhh" - truoc day IM LANG hoan toan (quyet dinh 2026-08-17,
 * tranh lo link dashboard neu lo tra loi nham trong group), nhung lam nguoi lan dau dung tuong bot loi.
 * phan-hoi-cai-thien-trai-nghiem-nguoi-dung.md muc 10 (2026-08-20): tra loi 1 cau huong dan co dinh,
 * KHONG lo bat ky thong tin ca nhan/link dashboard nao. Dat o day (dung chung style cac template
 * khac) du hien chi Zalo DM dung, de neu sau can dung lai cho noi khac thi co san.
 * Cu phap doi tu "idid" sang "xemhh" ngay 2026-08-20 (yeu cau truc tiep cua user, de nghia hon).
 */


/**
 * Thay moi `{{key}}` trong template bang vars[key] tuong ung - key khong khop (vd admin go sai
 * ten placeholder) thi GIU NGUYEN placeholder, khong throw, tranh crash luc gui tin that.
 */
export function renderTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => (key in vars ? vars[key] : match));
}

/**
 * Cau giai thich vi sao chua bao duoc so hoa hong ngay luc tra link - dung khi KHONG tra duoc
 * uoc tinh (chua bat COMMISSION_LOOKUP_ENABLED, link khong co item_id, hoac nguon loi/timeout).
 *
 * (2026-10-25, sau su co addlivetag "Database connection failed") Ban dau cau nay hua "se khoi phuc
 * lai som" - sai voi instance TAT COMMISSION_LOOKUP_ENABLED (loi hua khong bao gio den).
 * (2026-12-20, cau chu cua chu bot) Da bo moi loi hua "khoi phuc": cau chi noi chua bao truoc duoc
 * so tien, khong anh huong hoa hong that -> dung dung voi ca truong hop tinh nang bi tat.
 */
// (2026-11-30, cau chu cua chu bot) Bo cau "chot theo gia thuc tra khi <san> duyet", thay bang hen kiem tra
// khi don hien vao ngay mai - nen cau khong con nhac ten san nao (dung chung Shopee + TikTok).
const COMMISSION_PENDING_LINE =
  "Em chưa tính trước được số tiền hoàn của link này, nhưng không ảnh hưởng gì đến hoa hồng của bạn đâu. " +
  "Bạn cứ đặt hàng, ngày mai đơn lên hệ thống là kiểm tra được nhé.";

/**
 * Cau bao san pham khong co hoa hong - CHI dung khi da XAC MINH TU NGUON (xem `noCommission`
 * trong ProductCommission). Tuyet doi khong dung cho ca "khong tra duoc hoa hong": noi sai rang
 * mot san pham binh thuong khong duoc hoan tien se duoi user khoi don ma dang le ho co tien.
 */
const COMMISSION_NONE_LINE =
  "⚠️ Sản phẩm này shop chưa bật hoa hồng nên đơn sẽ không được hoàn tiền nha. " +
  "Link vẫn mua bình thường được — còn muốn có cashback thì bạn thử tìm sản phẩm tương tự ở shop khác xem sao!";

export interface CommissionReplyEstimate {
  /** So tien user THUC NHAN (da tru thue + phi san + chia % chu bot), khong phai hoa hong goc. */
  userReceiveAmount: number;
  /** Cham tran hoa hong san va shop khong bat Xtra - doi sang cau giai thich rieng. */
  cappedWithoutXtra?: boolean;
}

/**
 * (2026-11-10, cau chu NGUYEN VAN cua chu bot) Mon gia cao ma hoa hong cham tran san VA shop khong
 * bat Xtra: giai thich bang "chua bat Xtra" chu KHONG bang "san gioi han hoa hong" - shop co Xtra
 * thi mon gia cao van hoan nhieu binh thuong, noi "san gioi han" la sai voi nhung mon do. Khong
 * nhac ten san nen khong can merchantName. Van giu chu "uoc tinh".
 */
function commissionCappedLine(estimate: CommissionReplyEstimate): string {
  return (
    `💰 Đơn này ước tính hoàn ${highlightAmount(estimate.userReceiveAmount)} về ví bạn. ` +
    "Vì shop chưa bật hoa hồng Xtra nên mức hoàn tối đa chỉ được tới đây thôi ạ. " +
    "Bạn thử tìm sản phẩm này ở shop khác xem sao nhé 😉"
  );
}

/**
 * So tien uoc tinh trong tin tra link: XANH LA + DAM tren Zalo (2026-12-02, yeu cau chu bot) - cu phap
 * xem richText.ts, Telegram tu bo dinh dang.
 */
function highlightAmount(amount: number): string {
  return `[green]**~${formatVnd(amount)}**[/green]`;
}

/**
 * Cau bao so tien uoc tinh. Luon co chu "uoc tinh" va luon noi ro so that chot theo gia thuc tra:
 * nguon du lieu tinh tren GIA NIEM YET, con hoa hong that tinh tren gia sau voucher/xu cua user,
 * nen so thuc te gan nhu luon THAP HON con so nay. Hua chac so tien la tu tao khieu nai.
 *
 * (2026-12-02, cau chu NGUYEN VAN cua chu bot) Dong 🌟 nam TRONG slot chu khong trong template: no noi
 * "Số trên" nen chi duoc hien khi co so - de trong template thi nhanh "chua tinh duoc"/"chua bat hoa
 * hong" cung mang theo cau chu thich cho mot con so khong ton tai. Cau khong nhac ten san.
 */
function commissionEstimateLine(estimate: CommissionReplyEstimate): string {
  if (estimate.cappedWithoutXtra) return commissionCappedLine(estimate);
  return (
    `💰 Hoàn tiền ước tính: ${highlightAmount(estimate.userReceiveAmount)}\n` +
    "🌟 Số tiền hoàn thực tế sẽ chốt theo giá sau khi áp mã giảm giá nha ạ."
  );
}

/** Ten san pham dai hon muc nay bi cat o ranh gioi tu + "…" (dong 🛍️ chi de nhan ra mon, khong can du). */
const PRODUCT_NAME_MAX_LENGTH = 50;

/**
 * Dong "🛍️ <ten san pham>" cho {{productLine}}. Ten den tu nguon ngoai (addlivetag/RioHub) nen bo moi
 * cu phap dinh dang cua richText.ts - khong de ten san pham tu to dam/to mau tin nhan.
 */
function formatProductLine(productName: string | null | undefined): string {
  const name = (productName ?? "")
    .replace(/\*\*/g, "*")
    .replace(/\[\/?(red|green)\]/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  if (name === "") return "";
  if (name.length <= PRODUCT_NAME_MAX_LENGTH) return `🛍️ ${name}`;
  const cut = name.slice(0, PRODUCT_NAME_MAX_LENGTH + 1);
  const lastSpace = cut.lastIndexOf(" ");
  const short = (lastSpace > 0 ? cut.slice(0, lastSpace) : name.slice(0, PRODUCT_NAME_MAX_LENGTH))
    .trim()
    // Khong de dau cau treo truoc "…" ("iPhone 17/16/15,…").
    .replace(/[\s,.;:\-–—/|+&(]+$/u, "");
  return `🛍️ ${short}…`;
}

/**
 * Default cho setting "success_reply_template" (xem SETTINGS_KEYS) - dung khi admin chua tuy chinh.
 *
 * LICH SU cua {{commissionLine}} - doc truoc khi dinh gop cau hoa hong thang vao day lan nua:
 * - 2026-09-30 (5f86f18): gop THANG cau hoa hong vao template, bo placeholder. Ly do luc do dung:
 *   Shopee tu choi Open API cho tai khoan ca nhan, nen khong co cach nao biet hoa hong cua 1 san
 *   pham -> nhanh "uoc tinh" la code chet vinh vien.
 * - 2026-10-01: tim duoc nguon du lieu that (xem src/core/commissionLookup.ts), nhanh uoc tinh
 *   SONG LAI, nen placeholder quay lai. Cau hoa hong gio la MOT SLOT co HAI trang thai: co uoc
 *   tinh -> bao so tien; khong co -> cau cho Shopee xac nhan. Gop thang vao template lan nua se
 *   lam so uoc tinh khong bao gio hien duoc (co test chan viec nay).
 *
 * CANH BAO VAN HANH: instance da bam Luu o /admin/settings TRONG khoang 30/09-01/10 co the dang
 * giu template KHONG CO {{commissionLine}} trong DB, ma gia tri DB de len default trong code
 * (xem CLAUDE.md muc "Doi default cua template..."). Nhung instance do phai vao sua tay, neu
 * khong se khong bao gio thay so uoc tinh du da bat COMMISSION_LOOKUP_ENABLED.
 *
 * BO CUC 2026-12-02 (cau chu NGUYEN VAN cua chu bot, hoc theo mot group cashback khac): noi dung chinh
 * (ten SP, link, so tien) o tren, vach ke, roi 3 meo. Zalo tu gap tin dai thanh "Xem them" nen phan
 * meo nam duoi nep gap - CO Y, user tap trung vao link + so tien. Ngoai le duy nhat so voi ban chu bot:
 * "thoát hẳn app Shopee/TikTok" doi thanh {{sanDon}} (ten san cua CHINH link) - viet thang ca hai ten
 * thi instance tat TikTok van nhac TikTok, va link Shopee bi nhac app TikTok (xem muc "Khong viet thang
 * ten san" trong .claude/rules/settings-va-template.md). Cu phap dam/mau: xem richText.ts.
 */
export const SUCCESS_REPLY_TEMPLATE_DEFAULT =
  `Link hoàn tiền đây ạ ✨\n` +
  `{{productLine}}\n` +
  `🔗 {{link}}\n` +
  `{{commissionLine}}\n` +
  `————————————\n` +
  `⚠️ Mẹo nhỏ để không bị rớt hoàn tiền:\n` +
  `1️⃣ **Làm sạch giỏ:** Nếu đã có sẵn món này trong giỏ, nhớ xoá đi và thoát hẳn app {{sanDon}} trước khi bấm link.\n` +
  `2️⃣ **Mua liền tay:** Bấm link → Thêm vào giỏ hoặc Mua ngay và thanh toán luôn (tránh lướt sang Live hay Video khác trước khi chốt đơn).\n` +
  `3️⃣ **Chờ lên đơn:** Đơn hôm nay sẽ cập nhật vào ngày mai, có đơn là em nhắn báo liền ạ!\n` +
  `\n` +
  `📊 Nhắn riêng cho em cú pháp "[red]xemhh[/red]" để kiểm tra đơn và số dư nha!`;

/**
 * Doi hoa hong GOC tu provider thanh so tien user THUC NHAN de bao trong tin nhan.
 *
 * Dat o day (khong phai trong tung adapter) vi CA Telegram lan Zalo deu can y het - lap lai o hai
 * noi la mo duong cho hai noi tinh lech nhau. Va bat buoc di qua computeCommissionBreakdown -
 * cung ham ma ledgerStore dung luc ghi tien that va trang /so-tay dung luc nem vi du: ba noi
 * phai ra cung mot con so, neu khong bot se hua mot dang con dashboard tra mot dang.
 */
export function toCommissionReplyEstimate(
  estimate: CommissionEstimate | null | undefined,
  rates: { taxPercent: number; platformFeePercent: number; userSharePercent: number }
): CommissionReplyEstimate | null {
  if (!estimate) return null;
  const breakdown = computeCommissionBreakdown({
    commissionAmount: estimate.estimatedAmount,
    taxPercent: rates.taxPercent,
    platformFeePercent: rates.platformFeePercent,
    userSharePercent: rates.userSharePercent,
  });
  // Lam tron xuong con 0d thi thoi khong khoe - bao "hoan ~0d" con te hon khong bao gi.
  if (breakdown.userShareAmount <= 0) return null;
  return {
    userReceiveAmount: breakdown.userShareAmount,
    ...(estimate.cappedWithoutXtra ? { cappedWithoutXtra: true } : {}),
  };
}

export function formatSuccessReply(
  template: string,
  affiliateUrl: string,
  /**
   * San cua CHINH link vua tra. Tham so BAT BUOC co chu dich: 2 cau hoa hong nhac ten san ra, de
   * tham so tuy chon thi cho nao quen truyen se am tham noi "Shopee" tren mot link TikTok - dung
   * cai loi da gap 2026-10-09. Bat buoc thi trinh bien dich bat het moi cho goi.
   */
  merchant: MerchantId,
  estimate?: CommissionReplyEstimate | null,
  noCommission?: boolean,
  /** Ten san pham tu nguon tra hoa hong - null/rong thi dong {{productLine}} bi bo HAN (ca dau xuong dong). */
  productName?: string | null
): string {
  // Mot slot, BA trang thai loai tru nhau - khong bao gio hien hai cau cung luc:
  //   co so tien      -> bao so
  //   chua bat hoa hong (DA XAC MINH tu nguon) -> bao thang, dung hen suong
  //   khong biet      -> cau hen nhu cu
  // Thu tu uu tien quan trong: estimate truoc, vi neu co so tien that thi noCommission chac chan
  // la false, con nguoc lai thi khong.
  const commissionLine = estimate
    ? commissionEstimateLine(estimate)
    : noCommission
      ? COMMISSION_NONE_LINE
      : COMMISSION_PENDING_LINE;
  const productLine = formatProductLine(productName);
  // Khong co ten: bo ca DONG chua {{productLine}} - de chuoi rong thi tin co mot dong trong lac giua.
  const effectiveTemplate =
    productLine === "" ? template.replace(/^[ \t]*\{\{productLine\}\}[ \t]*(\r?\n)?/m, "") : template;
  return renderTemplate(effectiveTemplate, {
    link: affiliateUrl,
    commissionLine,
    productLine,
    sanDon: getMerchantConfig(merchant).displayName,
  });
}

/**
 * Tin tra link ShopeeFood (2026-12-14, nguyen van chu bot). RIENG khoi SUCCESS_REPLY_TEMPLATE_DEFAULT vi tin
 * hang thuong noi ve "gio hang", "Live/Video" va co dong hoa hong uoc tinh - khong dung voi do an, ma link
 * ShopeeFood khong co item_id nen khong tra duoc hoa hong. KHONG hua so tien. Hai dieu kien la LUAT cua Shopee
 * (help.shopee.vn/portal/10/article/174171): chi don ShopeeFood dau tien trong 7 ngay sau khi bam link duoc tinh,
 * va quan phai tham gia chuong trinh. Cu phap dam/mau: xem richText.ts.
 */
export const SUCCESS_REPLY_FOOD_TEMPLATE_DEFAULT =
  `Link ShopeeFood đây ạ 🍜\n` +
  `🔗 {{link}}\n` +
  `————————————\n` +
  `⚠️ **Nhớ kỹ 2 điều này kẻo rớt đơn nha:**\n` +
  `1️⃣ Chỉ tính **đơn đầu tiên** trong 7 ngày từ lúc bấm link.\n` +
  `2️⃣ Chỉ áp dụng với quán có tham gia chương trình của Shopee (quán ngoài danh sách sẽ không có hoàn tiền).\n` +
  `👉 Bấm link xong chốt đơn luôn, đừng bấm sang link khác giữa chừng nhé!\n` +
  `\n` +
  `📊 Cần xem đơn và số dư thì nhắn riêng [red]xemhh[/red] cho em nha!`;
export function formatFoodSuccessReply(template: string, affiliateUrl: string): string {
  return renderTemplate(template, { link: affiliateUrl });
}
/**
 * Cau bao loi gui user. 2026-12-04 (chu bot): BO dau "❌ " tung chen o dau moi cau loi - nhin "ki",
 * va moi userMessage da tu co emoji rieng. Dung chen lai.
 */
export function formatErrorReply(userMessage: string): string {
  return userMessage;
}

export function formatSkippedReply(processedCount: number, skippedCount: number): string {
  return `⚠️ Chỉ xử lý ${processedCount} link đầu tiên, bỏ qua ${skippedCount} link còn lại.`;
}

export function formatPromotionsReply(merchant: MerchantId, items: PromotionItem[]): string {
  const displayName = getMerchantConfig(merchant).displayName;
  const lines = items.map((item) => `- [${item.couponCode}] ${item.description}`);
  return (
    `🎟️ Mã giảm giá ${displayName} đang chạy (chung, không đảm bảo áp dụng cho sản phẩm này):\n` +
    lines.join("\n")
  );
}

/**
 * userId tra ve kem theo de admin sau nay tim lai dung cuoc tro chuyen (vi du go thang userId
 * vao o tim kiem cua Zalo/Telegram de nhay toi dung nguoi, khi can nhan tin hoi STK luc xu ly rut tien).
 */
/** Default cho setting "dashboard_link_reply_template" (xem SETTINGS_KEYS) - dung khi admin chua tuy chinh. */
export const DASHBOARD_LINK_REPLY_TEMPLATE_DEFAULT =
  `Đây nè 👇\n` +
  `🆔 ID: {{userId}}\n` +
  `🎁 Dashboard của bạn: {{dashboardUrl}} — bấm vào coi hoa hồng/đơn hàng bất cứ lúc nào nha, link này xài hoài không đổi.`;

export function formatDashboardLinkReply(template: string, dashboardUrl: string, userId: string): string {
  return renderTemplate(template, { dashboardUrl, userId });
}

/**
 * phan-hoi-cai-thien-trai-nghiem-nguoi-dung.md muc 1 (Option B, 2026-08-20): thong bao gop theo
 * lot ghi nhan don (record-conversion/record-conversions-csv), khong gui real-time tung don rieng.
 * 1 phan tu trong items dung chung cho ca 2 case (ghi 1 don le cung goi ham nay voi items co 1 phan tu).
 * 2026-08-20 (yeu cau truc tiep cua user sau khi test that): liet ke ten san pham + so tien tung don
 * thay vi chi tong so tien, tone gan gui/de thuong hon. productName null (admin bo trong luc ghi
 * nhan) fallback ve "Đơn <orderId>" de khong hien "null" tho trong tin nhan.
 */
/** Default cho setting "orders_confirmed_template" (xem SETTINGS_KEYS) - dung khi admin chua tuy chinh. */
export const ORDERS_CONFIRMED_TEMPLATE_DEFAULT = `{{summaryLine}}{{heldLine}}{{debtLine}}\n\n{{pendingLine}}Xem chi tiết: {{dashboardUrl}}`;

/**
 * DM bao user co don MOI "Cho xac nhan" sau khi admin import bao cao Shopee (2026-11-13, cau chu cua
 * chu bot). CHI la tin van ban, khong ve anh - DOC LAP voi tin "don ve" (don Kha dung) o tren, cung
 * 1 user co the nhan ca hai trong 1 lan import. Khong co placeholder ngay (chu bot bo {{date}}
 * 2026-11-13, dung chu "Hôm nay").
 */
/** Default cho setting "orders_pending_new_template" (xem SETTINGS_KEYS) - dung khi admin chua tuy chinh. */
export const ORDERS_PENDING_NEW_TEMPLATE_DEFAULT =
  `Hôm nay bạn có {{count}} đơn mới đang được giao hàng. Theo dõi từng đơn tại trang cá nhân của bạn:\n{{dashboardUrl}}`;

export function formatOrdersPendingNewReply(
  template: string,
  params: { count: number; dashboardUrl: string }
): string {
  return renderTemplate(template, { count: String(params.count), dashboardUrl: params.dashboardUrl });
}

/**
 * Cau "con N don dang giao" GHEP vao tin "don ve" (2026-11-14, chu bot chon): user co CA don moi
 * "Cho xac nhan" LAN don moi Kha dung trong cung 1 lan import thi chi nhan 1 tin (anh + caption)
 * thay vi 2 tin roi. Key setting MOI nen khong dinh bay DB de default.
 */
/** Default cho setting "orders_pending_new_line_template" (xem SETTINGS_KEYS). */
export const ORDERS_PENDING_NEW_LINE_TEMPLATE_DEFAULT =
  `📦 Ngoài ra hôm nay bạn có {{count}} đơn mới đang được giao hàng.`;

/**
 * Gia tri cua slot `{{pendingLine}}`: cau da render + xuong dong, hoac chuoi RONG khi khong co don
 * cho xac nhan moi (tin y nhu cu). Slot dat o DAU mot dong trong template.
 */
export function formatOrdersPendingNewLine(template: string, count: number): string {
  return count > 0 ? `${renderTemplate(template, { count: String(count) })}\n` : "";
}

/**
 * Template da luu trong DB tu truoc 2026-11-14 khong co `{{pendingLine}}` (DB de default) - khi do
 * code tu chen cau vao, KHONG de mat thong tin vi tin chu rieng da bi bo cho user nay.
 */
function renderWithPendingLine(
  template: string,
  vars: Record<string, string>,
  pendingLine: string,
  fallback: "prepend" | "append"
): string {
  if (template.includes("{{pendingLine}}")) return renderTemplate(template, { ...vars, pendingLine });
  const body = renderTemplate(template, vars);
  if (!pendingLine) return body;
  return fallback === "prepend" ? `${pendingLine}${body}` : `${body}\n\n${pendingLine.trimEnd()}`;
}

/**
 * Caption di kem ANH bao don ve (2026-10-05). Khac ORDERS_CONFIRMED_TEMPLATE_DEFAULT o cho anh
 * da hien ten don + so tien + tong roi, nen caption chi con viec chi duong vao dashboard.
 * Template cu van duoc giu nguyen lam TEXT DU PHONG khi render anh that bai.
 */
export const ORDERS_CONFIRMED_CAPTION_TEMPLATE_DEFAULT =
  `{{pendingLine}}Xem chi tiết từng đơn ở dashboard của bạn nha: {{dashboardUrl}}`;

/**
 * Cau giai thich phan tien trong lo dang bi giam (2026-10-08). MOT SLOT, hai trang thai loai tru
 * nhau: co don bi giam -> cau nay; khong co -> chuoi RONG, tin nhan y nhu cu.
 *
 * Can thiet vi tin nhan in tong cua lo CANH so du kha dung: don bi giam vao tong nhung khong vao so
 * du -> user doi chieu thay 2 so khong khop (giong het bay tren ANH bao don ve).
 */
function heldLineText(held: { amountVnd: number; unlockDayText: string } | null): string {
  return held ? `\n(Trong đó ${formatVnd(held.amountVnd)} mở khoá từ ${held.unlockDayText})` : "";
}

/**
 * Nhac khoan NO HOAN TRA user dang co (2026-10-08) - DOC LAP voi heldLineText(): no co the den tu
 * mot lan import HOAN TOAN KHAC (don bi tra hang tu truoc), khong lien quan gi toi cac don dang duoc
 * bao trong tin nhan nay. Kha dung KHONG tru no (mo hinh no 2026-10-08), nen dong nay bao TRUOC
 * lan rut toi se bi tru - de user khong rut roi moi thay nhan it hon so du da thay.
 */
function debtLineText(debtVnd: number): string {
  return debtVnd > 0 ? `\n(Bạn đang nợ ${formatVnd(debtVnd)} hoàn trả, Admin sẽ trừ khi bạn rút tiền)` : "";
}

export function formatOrdersConfirmedCaption(
  template: string,
  dashboardUrl: string,
  held: { amountVnd: number; unlockDayText: string } | null = null,
  debtVnd = 0,
  /** Ket qua cua formatOrdersPendingNewLine() - rong khi user khong co don moi cho xac nhan. */
  pendingLine = ""
): string {
  return renderWithPendingLine(
    template,
    { dashboardUrl, heldLine: heldLineText(held), debtLine: debtLineText(debtVnd) },
    pendingLine,
    // Caption mac dinh chi la 1 dong chi duong vao dashboard -> cau don dang giao dung TRUOC no.
    "prepend"
  );
}

export function formatOrdersConfirmedReply(
  template: string,
  items: ConfirmedOrderItem[],
  dashboardUrl: string,
  held: { amountVnd: number; unlockDayText: string } | null = null,
  debtVnd = 0,
  pendingLine = ""
): string {
  const total = items.reduce((sum, item) => sum + item.userShareAmount, 0);
  const label = (item: ConfirmedOrderItem) => (item.productName ? item.productName : `Đơn ${item.orderId}`);

  const summaryLine =
    items.length === 1
      ? `Yayyy 🎉 đơn "${label(items[0])}" của bạn confirm rồi nè, về túi bạn ${formatVnd(items[0].userShareAmount)} 💸`
      : `Chốt đợt này bạn có ${items.length} đơn về luôn nè 🥳\n` +
        `${items.map((item) => `${label(item)}: ${formatVnd(item.userShareAmount)}`).join(" / ")}\n` +
        `Tổng cộng: ${formatVnd(total)} 💰`;

  return renderWithPendingLine(
    template,
    { summaryLine, dashboardUrl, heldLine: heldLineText(held), debtLine: debtLineText(debtVnd) },
    pendingLine,
    // Tin nay mo dau bang "Yayyy don ... confirm roi" - cau "Ngoai ra ..." dat len dau se doc nguoc.
    "append"
  );
}

/**
 * 2026-08-20 (yeu cau truc tiep cua user, viet lai toan bo noi dung lan 2 cung ngay): DM chao
 * mung gui 1 LAN DUY NHAT toi user vua gui link san pham DAU TIEN trong group (xem
 * LedgerStore.tryClaimWelcomeMessage - dam bao khong gui lai lan 2). userSharePercent/
 * withdrawalThresholdVnd truyen vao thay vi hard-code - dong bo voi COMMISSION_USER_SHARE_PERCENT/
 * WITHDRAWAL_THRESHOLD_VND trong .env, tranh phai sua tay text nay moi lan doi ty le/nguong.
 * CHI dung boi Zalo (zca-js DM duoc bat ky user nao) - Telegram Bot API chan DM toi user chua tung
 * tu nhan tin cho bot truoc (loi "Forbidden: bot can't initiate conversation"), nen khong ap dung
 * cho Telegram (quyet dinh 2026-08-20, xem zalo/bot.ts).
 * 2026-09-07 (yeu cau truc tiep cua user): doan "Theo doi hoa hong" doi tu huong dan nhan "xemhh"
 * sang hien THANG link dashboard (tham so dashboardUrl moi, lay qua findOrCreateDashboardToken
 * trong zalo/bot.ts) - "xemhh" van con nhung chi con la cach lay LAI link neu lo mat.
 * 2026-09-07 (rut gon lan 2, cung ngay - yeu cau truc tiep cua user sau khi thay 2 DM chao lien
 * tiep qua dai dong): bo han cac doan "cach dung"/luu y Shopee/link So tay - da co du o
 * GROUP_JOIN_WELCOME_TEMPLATE_DEFAULT (DM chao luc vua join group, gui truoc do). Template nay
 * gio CHI tap trung % hoa hong + link dashboard, xung "em" dong bo voi cac template khac (formatSuccessReply
 * nhanh shopee cung xung "em").
 */
/** Default cho setting "welcome_message_template" (xem SETTINGS_KEYS) - dung khi admin chua tuy chinh. */
export const WELCOME_MESSAGE_TEMPLATE_DEFAULT =
  `Gửi link đầu tiên rồi nè, em chào lại phát cho chắc kèo luôn nha! 🎉\n\n` +
  `💰 Bạn nhận {{userSharePercent}}% hoa hồng mỗi đơn (sau thuế/phí sàn), em giữ lại {{botSharePercent}}% để vận hành thôi. Đơn cần vài ngày đến 1 tuần để sàn xác nhận, có đơn mới là em tự nhắn báo liền, khỏi cần hỏi lại đâu.\n\n` +
  `📊 Đây là dashboard riêng của bạn nè, bấm vào xem chi tiết từng đơn/số dư bất cứ lúc nào, link xài hoài không đổi: {{dashboardUrl}}\n\n` +
  `💵 Đủ từ {{withdrawalThreshold}} là rút được liền trên dashboard luôn. Lỡ mất link thì nhắn "xemhh" cho em để lấy lại nha!`;

/** Default cho setting "withdrawal_requested_template" (xem SETTINGS_KEYS) - dung khi admin chua tuy chinh. */
export const WITHDRAWAL_REQUESTED_TEMPLATE_DEFAULT =
  `Đã ghi nhận yêu cầu rút {{amount}} nha 💸 Admin check thông tin xong sẽ nhắn riêng xác nhận trước khi chuyển khoản, chờ chút xíu nhen!`;

/**
 * DM tu dong khi user gui yeu cau rut tien thanh cong tren dashboard (POST /d/:token/withdraw).
 * amountVnd la so user YEU CAU rut (W). Khi co no, dong tru no duoc NOI THEM ngoai template (khong
 * them placeholder moi): template da luu trong DB cua instance cu se khong co placeholder do, ma DB
 * de len default - them placeholder thi instance cu khong bao gio thay dong nay.
 */
export function formatWithdrawalRequestedReply(
  template: string,
  amountVnd: number,
  debt: { debtAppliedVnd: number; transferVnd: number } | null = null
): string {
  const base = renderTemplate(template, { amount: formatVnd(amountVnd) });
  if (!debt || debt.debtAppliedVnd <= 0) return base;
  return `${base}\n(Admin sẽ trừ ${formatVnd(debt.debtAppliedVnd)} nợ hoàn trả, số tiền chuyển khoản cho bạn là ${formatVnd(debt.transferVnd)}.)`;
}

/**
 * DM khi yeu cau rut duoc TU DONG xac nhan vi so rut <= no (mo hinh no 2026-10-08): khong co dong
 * nao duoc chuyen, toan bo so du dung de tru no. Cau "khong co tien chuyen khoan" la BAT BUOC - thieu
 * no user se ngoi cho admin chuyen tien.
 */
export function formatWithdrawalDebtSettledReply(params: {
  debtAppliedVnd: number;
  debtRemainingVnd: number;
  dashboardUrl: string;
}): string {
  const tail =
    params.debtRemainingVnd > 0
      ? `Bạn còn nợ ${formatVnd(params.debtRemainingVnd)}, số này sẽ được trừ khi bạn gửi yêu cầu Rút tiền lần sau.`
      : "Bạn đã trả hết nợ rồi nha.";
  return `Em đã dùng ${formatVnd(params.debtAppliedVnd)} số dư khả dụng để trừ nợ hoàn trả, nên lần này không có tiền chuyển khoản nhé. ${tail}
Xem chi tiết: ${params.dashboardUrl}`;
}

/** Phieu xac nhan chi tra bot tu ve khi admin khong dinh kem anh (2026-11-28) - xem orderImage/withdrawalReceipt.ts. */
export const WITHDRAWAL_RECEIPT_BRAND_NAME_DEFAULT = "Hoàn Tiền";
export const WITHDRAWAL_RECEIPT_NOTE_DEFAULT = "";

/** Default cho setting "withdrawal_paid_template" (xem SETTINGS_KEYS) - dung khi admin chua tuy chinh. */
export const WITHDRAWAL_PAID_TEMPLATE_DEFAULT =
  `Tiền đã bay về bạn rồi đó 🥰 Vô dashboard xem ảnh chuyển khoản nếu cần đối chiếu nha: {{dashboardUrl}}`;

/** DM tu dong khi admin danh dau 1 yeu cau rut tien la "da tra" (POST /admin/withdrawals/:id/mark-paid). */
export function formatWithdrawalPaidReply(template: string, dashboardUrl: string): string {
  return renderTemplate(template, { dashboardUrl });
}

/**
 * Default cho setting "payout_debt_notice_template" (2026-10-08).
 *
 * Cau "khong phai chuyen tien lai" la BAT BUOC chu khong phai cho lich su: nhan tin "ban dang no
 * 40.000d" ma khong co cau do thi user tuong phai tra tien ra ngoai.
 *
 * Ten san la `{{sanDon}}` = ten day du cua san cua CHINH DON bi tra (2026-10-11). Truoc do cau go cung
 * "Shopee" vi no hoan tra chi sinh tu import Shopee; doi soat TikTok sinh them no tu don TikTok nen
 * ten san phai di theo don. Day KHAC `{{san}}` (danh sach moi san bot ho tro): tin nay noi ve MOT don.
 * Instance da luu template cu (go cung "Shopee") phai vao /admin/settings thay bang {{sanDon}} - neu
 * khong user TikTok van doc "Shopee thu lai".
 */
export const PAYOUT_DEBT_NOTICE_TEMPLATE_DEFAULT =
  `Đơn {{orderId}} đã được trả hàng sau khi bạn đã nhận tiền, nên {{sanDon}} thu lại {{amount}} hoa hồng của đơn đó.
Số tiền này sẽ được Admin tự trừ khi bạn gửi yêu cầu Rút tiền lần sau — bạn không phải chuyển tiền lại cho em nhé.
Xem chi tiết: {{dashboardUrl}}`;

/**
 * Default cho setting "withdrawal_cancelled_template" (2026-10-08).
 *
 * Cau "tien van nam nguyen trong so du" la BAT BUOC: cancelWithdrawal() tha entry ve 'confirmed' nen
 * cau do dung, va khong noi ra thi user doc "yeu cau bi huy" thanh "mat tien".
 */
export const WITHDRAWAL_CANCELLED_TEMPLATE_DEFAULT =
  `Yêu cầu rút {{amount}} của bạn đã được huỷ, lí do: {{reason}}
Tiền vẫn nằm nguyên trong số dư của bạn, bạn gửi lại yêu cầu rút được nhé: {{dashboardUrl}}`;

/**
 * DM khi ADMIN bam "Tu choi" mot yeu cau rut dang cho (2026-11-28, cau chu NGUYEN VAN cua chu bot) - thuong vi
 * user nhap sai STK. Tien ve lai Kha dung (cancelWithdrawal), user gui lai yeu cau duoc.
 * Placeholder: {{reason}} (ly do admin nhap), {{amount}}, {{dashboardUrl}}.
 */
export const WITHDRAWAL_REJECTED_TEMPLATE_DEFAULT = `Yêu cầu rút tiền của bạn đã bị trả lại với lý do: {{reason}}`;

export function formatWithdrawalRejectedReply(
  template: string,
  params: { amount: number; reason: string; dashboardUrl: string }
): string {
  return renderTemplate(template, {
    amount: formatVnd(params.amount),
    reason: params.reason,
    dashboardUrl: params.dashboardUrl,
  });
}

/** DM khi 1 don da tra tien bi khach tra hang -> sinh no hoan tra (xem payout_debts). */
export function formatPayoutDebtNotice(
  template: string,
  params: {
    orderId: string;
    amount: number;
    dashboardUrl: string;
    /**
     * San cua DON bi tra - BAT BUOC chu khong optional: de tuy chon thi cho nao quen truyen se am tham
     * dien san sai tren mot don khac san (cung ly do voi formatSuccessReply). Bat buoc thi trinh bien dich
     * bat het moi cho goi.
     */
    merchant: MerchantId;
  }
): string {
  return renderTemplate(template, {
    orderId: params.orderId,
    amount: formatVnd(params.amount),
    dashboardUrl: params.dashboardUrl,
    sanDon: getMerchantConfig(params.merchant).displayName,
  });
}

/** DM khi import TU DONG huy 1 yeu cau rut dang cho vi co don trong do bi huy (xem shopeeReportImport.ts). */
export function formatWithdrawalCancelledReply(
  template: string,
  params: { amount: number; reason: string; dashboardUrl: string }
): string {
  return renderTemplate(template, {
    amount: formatVnd(params.amount),
    reason: params.reason,
    dashboardUrl: params.dashboardUrl,
  });
}

export function formatWelcomeReply(
  template: string,
  userSharePercent: number,
  withdrawalThresholdVnd: number,
  dashboardUrl: string
): string {
  const botSharePercent = 100 - userSharePercent;
  return renderTemplate(template, {
    userSharePercent: String(userSharePercent),
    botSharePercent: String(botSharePercent),
    withdrawalThreshold: formatVnd(withdrawalThresholdVnd),
    dashboardUrl,
  });
}

/**
 * DM chao mung gui 1 LAN DUY NHAT toi user NGAY LUC vua duoc ADD vao group (2026-09-07, yeu cau
 * truc tiep cua user - truoc do phai doi den khi user tu gui link san pham dau tien moi co
 * formatWelcomeReply o tren, khien user moi khong biet cach dung phai nhan tin rieng hoi admin).
 * Ngan gon, tone GenZ, default chi kem link So tay hoan tien. Tu 2026-11-12 (yeu cau chu bot) admin
 * chen duoc {{dashboardUrl}} (link dashboard rieng cua CHINH nguoi vua join) - default KHONG co de
 * khong doi van phong cua instance nao. Xung "em" (sua 2026-09-07 cung ngay, dong
 * bo voi WELCOME_MESSAGE_TEMPLATE_DEFAULT) - rieng "nha tụi mình" giu nguyen vi la so nhieu (chao
 * vao khong gian chung), khong phai bot tu xung ngoi thu nhat so it.
 */
/** Default cho setting "group_join_welcome_template" (xem SETTINGS_KEYS) - dung khi admin chua tuy chinh. */
export const GROUP_JOIN_WELCOME_TEMPLATE_DEFAULT =
  `Ơ hi bạn mới toanh 👋🎉 Chào mừng vào nhà tụi mình nha!\n\n` +
  `Em là bot săn sale hoàn tiền nè — cứ thả link sản phẩm {{san}} vào group, em trả lại link mua hàng gắn mã hoàn tiền liền, mua xong là có tiền về túi 💸\n\n` +
  `Chưa rành cách chơi thì đọc lẹ Sổ tay hoàn tiền ở đây nè: {{handbookUrl}}\n\n` +
  `Nhớ bấm chấp nhận lời mời kết bạn của em nha 🤝 Có đơn hoàn tiền là em nhắn báo riêng cho mình liền!\n\n` +
  `Có gì cứ hỏi riêng em, đừng ngại nha! 🥳`;

/** dashboardUrl BAT BUOC (cung ly do merchant cua formatSuccessReply): tuy chon thi cho goi quen truyen se de lai chu "{{dashboardUrl}}" tho cho user. */
export function formatGroupJoinWelcomeReply(template: string, handbookUrl: string, dashboardUrl: string): string {
  return renderTemplate(template, { handbookUrl, dashboardUrl, san: supportedMerchantNames() });
}

/**
 * Chao bu NGAY TRONG GROUP khi DM chao mung o tren bi Zalo tu choi vi user bat "khong nhan tin nhan
 * tu nguoi la" (2026-09-24, yeu cau truc tiep cua user sau su co that: mot khach join group
 * nhung khong nhan duoc DM nao - rat nhieu nguoi bat cai dat nay nen day khong phai edge case).
 * Khac moi template khac: {{name}} duoc thay bang chuoi mention "@ten" o zalo/bot.ts de tag bam
 * duoc, nen TUYET DOI khong tu them "@" vao template - se thanh "@@ten" va lech offset mention.
 * Noi dung phai xin user chap nhan loi moi ket ban: do la cach DUY NHAT de bot DM bao don hang
 * cho ho ve sau (bot gui loi moi ket ban ngay cung luc voi tin nay, xem maybeSendGroupJoinWelcome).
 */
/**
 * User go "xemhh" TRONG GROUP (2026-11-12, cau chu cua chu bot): link dashboard la thong tin ca nhan
 * nen bot KHONG BAO GIO tra trong group - gui qua DM roi bao 1 cau trong group. Ca 2 cau deu kem
 * @ten (sendGroupReply tu them, template khong tu viet "@"). Cau that bai dung cho MOI loi DM (khong
 * chi "chan nguoi la"): no chi nho user nhan rieng, khong khang dinh ly do nen khong noi sai voi loi mang.
 */
/** Default 5 cau tra loi lenh "ref <ma>" (2026-11-17) - chu bot sua o /admin/settings. Key moi nen khong dinh bay DB de default. */
export const REF_SUCCESS_TEMPLATE_DEFAULT =
  "🎉 Bạn đã đăng ký mã {{code}} thành công! Từ hôm nay bạn được hoàn thêm {{bonusPercent}}% hoa hồng (tổng {{userSharePercent}}%) cho các đơn mua qua bot, {{hanSuDung}}.";
export const REF_INVALID_CODE_TEMPLATE_DEFAULT =
  "Mã {{code}} không đúng hoặc đã hết hạn rồi, bạn kiểm tra lại giúp em nha.";
export const REF_ALREADY_REGISTERED_TEMPLATE_DEFAULT =
  "Bạn đã đăng ký mã {{code}} rồi nha, mỗi người chỉ nhập mã được 1 lần thôi.";
export const REF_NO_JOIN_RECORD_TEMPLATE_DEFAULT =
  "Em chưa xác nhận được bạn là thành viên mới của group, bạn nhắn admin để được hỗ trợ nhé.";
export const REF_NOT_NEW_USER_TEMPLATE_DEFAULT =
  "Mã giới thiệu chỉ dành cho thành viên mới vào group thôi bạn ơi. Cần hỗ trợ thì nhắn admin nhé.";

export interface RefReplyTemplates {
  success: string;
  invalidCode: string;
  alreadyRegistered: string;
  noJoinRecord: string;
  notNewUser: string;
}

/** {{code}} in HOA cho de doc (ma luu chu thuong). {{hanSuDung}} la slot 2 trang thai, xem formatPartnerValidity. */
export function formatRefReply(result: RefCommandResult, t: RefReplyTemplates): string {
  switch (result.kind) {
    case "success":
      return renderTemplate(t.success, {
        code: result.code.toUpperCase(),
        bonusPercent: String(result.bonusPercent),
        userSharePercent: String(result.userSharePercent),
        hanSuDung: formatPartnerValidity(result.endDate),
      });
    case "invalid-code":
      return renderTemplate(t.invalidCode, { code: result.code.toUpperCase() });
    case "already-registered":
      return renderTemplate(t.alreadyRegistered, { code: result.code.toUpperCase() });
    case "no-join-record":
      return renderTemplate(t.noJoinRecord, {});
    case "not-new-user":
      return renderTemplate(t.notNewUser, {});
  }
}

export const GROUP_XEMHH_SENT_REPLY_DEFAULT = "Mình đã nhắn link xem hoa hồng cho bạn qua tin nhắn rồi nha";
export const GROUP_REF_DM_ONLY_REPLY_DEFAULT = "Bạn vui lòng nhắn mã giới thiệu đối tác riêng cho em nhé!";
export const GROUP_XEMHH_FAILED_REPLY_DEFAULT =
  `Vui lòng nhắn "xemhh" riêng cho em, không nhắn trong group được đâu nha, bị lộ thông tin í`;

/** Default cho setting "group_join_blocked_reply_template" (xem SETTINGS_KEYS) - dung khi admin chua tuy chinh. */
export const GROUP_JOIN_BLOCKED_REPLY_TEMPLATE_DEFAULT =
  `Chào {{name}} nha,\n` +
  `Em là Bot săn sale hoàn tiền. Do bạn đang cài đặt không nhận tin nhắn từ người lạ nên em không nhắn tin được nên chào luôn ở đây.\n` +
  `Do việc chăm sóc khách hàng em cần nhắn tin để thông báo khi có đơn hàng thành công nên bạn vui lòng chấp nhận lời mời kết bạn với em nha.\n` +
  `Bạn có thể xem qua Sổ tay hoàn tiền ở đây có ghi rõ chính sách và cách sử dụng nhen: {{handbookUrl}}`;

export function formatGroupJoinBlockedGroupReply(template: string, name: string, handbookUrl: string): string {
  return renderTemplate(template, { name, handbookUrl, san: supportedMerchantNames() });
}

/**
 * Loi nhan kem LOI MOI KET BAN gui cung luc voi tin chao trong group o tren. Tach rieng khoi
 * template kia vi Zalo gioi han do dai loi nhan ket ban - khong nhet ca doan dai vao day duoc.
 */
/** Default cho setting "friend_request_message" (xem SETTINGS_KEYS) - dung khi admin chua tuy chinh. */
export const FRIEND_REQUEST_MESSAGE_DEFAULT =
  `Em là Bot săn sale hoàn tiền nè, kết bạn để em báo đơn hoàn tiền cho mình nha!`;

/**
 * Tin nhan bot gui VAO GROUP sau khi admin import xong file bao cao Shopee tren /admin/record-orders
 * (2026-09-11, yeu cau truc tiep cua user) - khac moi template khac trong file nay o cho day la tin
 * gui cho CA GROUP, khong phai DM cho 1 user, nen tuyet doi khong chua so lieu ca nhan (so tien,
 * ten don) - chi bao "du lieu da cap nhat" + chi duong vao dashboard rieng.
 * Gui MOI lan import thanh cong, ke ca khi 0 don moi (quyet dinh cua user: giu nhip thong bao deu
 * dan hang ngay), nen noi dung co chu dich khong noi gi ve so luong don.
 * {{date}} la ngay HOM QUA theo gio VN, dinh dang dd/mm - xem src/core/vietnamDate.ts.
 *
 * Chu "Shopee" o day la CO Y (xem PAYOUT_DEBT_NOTICE_TEMPLATE_DEFAULT): tin nay chi gui sau khi
 * import file bao cao Shopee, dung ten san khac se la noi sai ve nguon du lieu vua cap nhat.
 */
/** Default cho setting "group_report_updated_template" (xem SETTINGS_KEYS) - dung khi admin chua tuy chinh. */
export const GROUP_REPORT_UPDATED_TEMPLATE_DEFAULT =
  `Đơn hàng Shopee ngày {{date}} đã được cập nhật lên hệ thống. ` +
  `Anh/Chị vào link dashboard của mình để xem nhé. ` +
  `Nếu chưa nhận được link, anh/chị nhắn "xemhh" để xem nhé.`;

export function formatGroupReportUpdatedReply(template: string, date: string): string {
  return renderTemplate(template, { date });
}

/**
 * RioHub (nguon affiliate TikTok) khong goi duoc - quyet dinh cua chu bot 2026-10-09: bao bao tri,
 * KHONG tra link goc thay the. Nguyen van cau chu do chu bot dat, co test chan viec sua tuy tien.
 */
export const TIKTOK_PROVIDER_DOWN_TEMPLATE_DEFAULT =
  "Hệ thống Affiliate của Tiktok đang bảo trì, hãy thử lại sau 30 phút nữa";

/**
 * San pham co that nhung shop chua bat hoa hong (`422 product_not_promotable`). TUYET DOI khong
 * gop vao cau bao tri: 30 phut nua san pham do van khong co hoa hong, hua thu lai la noi sai.
 * Cau chu GIONG cau `COMMISSION_NONE_LINE` cua Shopee (2026-11-10, yeu cau chu bot), chi bo y
 * "Link van mua binh thuong duoc" vi TikTok bao 422 thi KHONG co link nao de tra (co test chan).
 */
export const TIKTOK_NO_COMMISSION_TEMPLATE_DEFAULT =
  "⚠️ Sản phẩm này shop chưa bật hoa hồng nên đơn sẽ không được hoàn tiền nha. " +
  "Muốn có cashback thì bạn thử tìm sản phẩm tương tự ở shop khác xem sao!";

/**
 * Tin bao don TikTok sau moi lan dong bo (2026-11-14, cau chu cua chu bot): CHI chu, KHONG anh nhu
 * Shopee. Ba template ghep thanh MOT tin/user: [khoi tien da ve] + [khoi don moi] + dong link. Tach
 * dong link ra template rieng de user co CA hai loai don van chi thay 1 link (bai hoc 2026-11-14 cua
 * Shopee: 2 tin roi cho cung 1 lan import la trai nghiem te). Key moi nen khong dinh bay DB de default.
 */
/** Default cho setting "tiktok_orders_confirmed_template". */
export const TIKTOK_ORDERS_CONFIRMED_TEMPLATE_DEFAULT =
  `🎉 [Tiktok] Tiền hoa hồng đã về rồi:\n{{itemLines}}{{heldLine}}{{debtLine}}`;
/** Default cho setting "tiktok_orders_pending_new_template". */
export const TIKTOK_ORDERS_PENDING_NEW_TEMPLATE_DEFAULT = `🎉 [Tiktok] Có {{count}} đơn mới về!\n{{itemLines}}`;
/** Default cho setting "tiktok_orders_footer_template". */
export const TIKTOK_ORDERS_FOOTER_TEMPLATE_DEFAULT = `Xem ngay: {{dashboardUrl}}`;

export interface TiktokOrdersNoticeTemplates {
  confirmed: string;
  pendingNew: string;
  footer: string;
}

/**
 * null khi user khong co gi de bao. Khoi tien da ve dung TRUOC (tin vui nhat), khoi don moi sau.
 * `held`/`debtVnd` dung chung cau voi tin "don ve" Shopee: noi "tien da ve" ma khong noi phan dang
 * bi giam thi user rut khong duoc se tuong bi lua.
 */
export function formatTiktokOrdersNotice(
  templates: TiktokOrdersNoticeTemplates,
  params: {
    confirmed: ConfirmedOrderItem[];
    pendingNew: Array<{ orderId: string; productName: string | null }>;
    dashboardUrl: string;
    held: { amountVnd: number; unlockDayText: string } | null;
    debtVnd: number;
  }
): string | null {
  const label = (item: { orderId: string; productName: string | null }) =>
    item.productName ? item.productName : `Đơn ${item.orderId}`;
  const blocks: string[] = [];
  if (params.confirmed.length > 0) {
    blocks.push(
      renderTemplate(templates.confirmed, {
        count: String(params.confirmed.length),
        itemLines: params.confirmed.map((item) => `${label(item)} hoàn ${formatVnd(item.userShareAmount)}`).join("\n"),
        heldLine: heldLineText(params.held),
        debtLine: debtLineText(params.debtVnd),
      })
    );
  }
  if (params.pendingNew.length > 0) {
    blocks.push(
      renderTemplate(templates.pendingNew, {
        count: String(params.pendingNew.length),
        itemLines: params.pendingNew.map(label).join("\n"),
      })
    );
  }
  if (blocks.length === 0) return null;
  return `${blocks.join("\n\n")}\n${renderTemplate(templates.footer, { dashboardUrl: params.dashboardUrl })}`;
}
