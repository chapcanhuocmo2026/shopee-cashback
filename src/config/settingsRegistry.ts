import { BROADCAST_DAILY_LIMIT_DEFAULT } from "../core/broadcastStore.js";
import { NOTIFY_NOLINK_PERCENT_DEFAULT } from "../core/notifyLinkExperiment.js";
import { SETTINGS_KEYS, faqAnswerKey, faqTopicEnabledKey } from "../core/settingsKeys.js";
import {
  FAQ_TOPICS,
  FAQ_MUTE_MINUTES_DEFAULT,
  FAQ_ANSWER_PLACEHOLDERS,
  FAQ_OUT_OF_SCOPE_REPLY_DEFAULT,
} from "../core/faq/faqTopics.js";
import {
  USAGE_TEXT,
  WELCOME_MESSAGE_TEMPLATE_DEFAULT,
  SUCCESS_REPLY_TEMPLATE_DEFAULT,
  SUCCESS_REPLY_FOOD_TEMPLATE_DEFAULT,
  TIKTOK_PROVIDER_DOWN_TEMPLATE_DEFAULT,
  TIKTOK_NO_COMMISSION_TEMPLATE_DEFAULT,
  TIKTOK_ORDERS_CONFIRMED_TEMPLATE_DEFAULT,
  TIKTOK_ORDERS_PENDING_NEW_TEMPLATE_DEFAULT,
  TIKTOK_ORDERS_FOOTER_TEMPLATE_DEFAULT,
  GROUP_JOIN_WELCOME_TEMPLATE_DEFAULT,
  GROUP_JOIN_BLOCKED_REPLY_TEMPLATE_DEFAULT,
  GROUP_XEMHH_SENT_REPLY_DEFAULT,
  GROUP_XEMHH_FAILED_REPLY_DEFAULT,
  GROUP_REF_DM_ONLY_REPLY_DEFAULT,
  REF_SUCCESS_TEMPLATE_DEFAULT,
  REF_INVALID_CODE_TEMPLATE_DEFAULT,
  REF_ALREADY_REGISTERED_TEMPLATE_DEFAULT,
  REF_NO_JOIN_RECORD_TEMPLATE_DEFAULT,
  REF_NOT_NEW_USER_TEMPLATE_DEFAULT,
  FRIEND_REQUEST_MESSAGE_DEFAULT,
  DASHBOARD_LINK_REPLY_TEMPLATE_DEFAULT,
  ORDERS_CONFIRMED_TEMPLATE_DEFAULT,
  ORDERS_CONFIRMED_CAPTION_TEMPLATE_DEFAULT,
  ORDERS_PENDING_NEW_TEMPLATE_DEFAULT,
  ORDERS_PENDING_NEW_LINE_TEMPLATE_DEFAULT,
  WITHDRAWAL_REQUESTED_TEMPLATE_DEFAULT,
  PAYOUT_DEBT_NOTICE_TEMPLATE_DEFAULT,
  WITHDRAWAL_CANCELLED_TEMPLATE_DEFAULT,
  WITHDRAWAL_PAID_TEMPLATE_DEFAULT,
  WITHDRAWAL_RECEIPT_BRAND_NAME_DEFAULT,
  WITHDRAWAL_RECEIPT_NOTE_DEFAULT,
  WITHDRAWAL_REJECTED_TEMPLATE_DEFAULT,
  GROUP_REPORT_UPDATED_TEMPLATE_DEFAULT,
} from "../adapters/shared/replyText.js";
import { env } from "./env.js";
import { DEFAULT_BANNED_WORDS } from "../core/groupModeration.js";

/**
 * Danh sach khai bao 5 setting admin sua duoc qua /admin/settings - dung CHUNG boi ca route GET
 * (build gia tri hien tai + render form) lan POST (validate + luu). Day la noi DUY NHAT can sua
 * khi them 1 setting moi sau nay (xem "Nguyen tac mo rong" trong spec) - trang settings tu dong
 * hien field moi, khong phai sua adminHtml.ts thu cong.
 *
 * CHI dung boi src/api/* (trang settings) - KHONG import vao adapter (telegram/bot.ts, zalo/bot.ts)
 * hay core, giu nguyen pattern DI hien co (adapter nhan default qua constructor option tu index.ts,
 * khong tu import src/config/*).
 */
/** "toggle" = checkbox, luu "1"/"0" - form HTML khong gui checkbox bi bo tick nen POST coi "vang mat" la "0". */
export type SettingFieldType = "number" | "textarea" | "toggle";

export interface SettingFieldConfig {
  key: string;
  label: string;
  type: SettingFieldType;
  default: string;
  helpText?: string;
  min?: number;
  max?: number;
  /** Chi cho "textarea": true = duoc de trong (2026-11-17). Mac dinh moi o chu deu bat buoc co noi dung. */
  optional?: boolean;
}

/** Mac dinh % hoan cho don dau tien (2026-12-04). Khong co bien env - chi chinh o /admin/settings. */
export const FIRST_ORDER_SHARE_PERCENT_DEFAULT = 100;

export const SETTINGS_REGISTRY: SettingFieldConfig[] = [
  {
    key: SETTINGS_KEYS.userSharePercent,
    label: "% hoa hồng user nhận",
    type: "number",
    default: String(env.commission.userSharePercent),
    min: 0,
    max: 100,
    helpText: "Phần trăm user nhận trên hoa hồng sau khi trừ thuế/phí sàn (0-100). Phần còn lại thuộc về chủ bot. Số này chỉ áp dụng cho đơn được ghi nhận TỪ ĐÂY TRỞ ĐI: mỗi đơn chốt tỉ lệ ngay lúc ghi nhận, nên đổi số này KHÔNG tính lại tiền cho đơn đã ghi — kể cả đơn đang \"Chờ xác nhận\" (pending), vì đó là đơn user đã mua, chỉ chờ Shopee duyệt. Đổi sai thì các đơn đã ghi trong lần import đó giữ luôn tỉ lệ sai, không tự chữa được bằng cách sửa lại số này.",
  },
  {
    key: SETTINGS_KEYS.withdrawalThresholdVnd,
    label: "Ngưỡng rút tiền tối thiểu (VNĐ)",
    type: "number",
    default: String(env.withdrawal.thresholdVnd),
    min: 1,
    helpText: "Số dư khả dụng tối thiểu để user gửi được yêu cầu rút tiền.",
  },
  {
    key: SETTINGS_KEYS.usageText,
    label: "Hướng dẫn khi chưa gửi link sản phẩm",
    type: "textarea",
    default: USAGE_TEXT,
    helpText:
      "Placeholder hợp lệ: {{san}} (danh sách sàn bot đang hỗ trợ, tự đổi theo cấu hình — "
      + "ví dụ \"Shopee\" hoặc \"Shopee và TikTok Shop\"). Giữ placeholder này thay vì gõ thẳng tên sàn, "
      + "để bật thêm sàn mới không phải sửa lại câu này.",
  },
  {
    key: SETTINGS_KEYS.welcomeMessageTemplate,
    label: "Tin nhắn chào mừng khi gửi link đầu tiên (Zalo DM, gửi 1 lần/user)",
    type: "textarea",
    default: WELCOME_MESSAGE_TEMPLATE_DEFAULT,
    helpText:
      "Placeholder hợp lệ: {{userSharePercent}}, {{botSharePercent}}, {{withdrawalThreshold}}, {{dashboardUrl}}.",
  },
  {
    key: SETTINGS_KEYS.groupJoinWelcomeTemplate,
    label: "Tin nhắn chào mừng khi vừa được thêm vào group (Zalo DM, gửi 1 lần/user)",
    type: "textarea",
    default: GROUP_JOIN_WELCOME_TEMPLATE_DEFAULT,
    helpText:
      "Placeholder hợp lệ: {{handbookUrl}} (link trang Sổ tay hoàn tiền của bot, /so-tay), "
      + "{{dashboardUrl}} (link trang xem hoa hồng riêng của người vừa vào group) và "
      + "{{san}} (danh sách sàn bot đang hỗ trợ, tự đổi theo cấu hình).",
  },
  {
    key: SETTINGS_KEYS.groupJoinBlockedReplyTemplate,
    label: "Tin nhắn chào bù trong group khi user chặn tin nhắn từ người lạ (Zalo)",
    type: "textarea",
    default: GROUP_JOIN_BLOCKED_REPLY_TEMPLATE_DEFAULT,
    helpText:
      "Dùng khi DM chào mừng bị Zalo từ chối vì user bật 'không nhận tin nhắn từ người lạ' — bot nhắn vào group và gửi luôn lời mời kết bạn. Placeholder hợp lệ: {{name}} (tên người mới, bot tự tag @, đừng tự thêm dấu @), {{handbookUrl}} (link trang Sổ tay hoàn tiền của bot, /so-tay) và {{san}} (danh sách sàn bot đang hỗ trợ, tự đổi theo cấu hình).",
  },
  {
    key: SETTINGS_KEYS.groupXemhhSentReply,
    label: 'Trả lời trong group khi user gõ "xemhh" (đã nhắn riêng link)',
    type: "textarea",
    default: GROUP_XEMHH_SENT_REPLY_DEFAULT,
    helpText:
      'Link xem hoa hồng là thông tin cá nhân nên bot không bao giờ gửi trong group: bot nhắn riêng link cho user rồi trả lời câu này trong group, tự tag @tên ở đầu (đừng tự thêm dấu @). Không có placeholder động.',
  },
  {
    key: SETTINGS_KEYS.groupXemhhFailedReply,
    label: 'Trả lời trong group khi user gõ "xemhh" nhưng không nhắn riêng được',
    type: "textarea",
    default: GROUP_XEMHH_FAILED_REPLY_DEFAULT,
    helpText:
      "Dùng khi Zalo từ chối tin nhắn riêng (thường do user chặn tin nhắn từ người lạ). Gửi vào group, tự tag @tên ở đầu (đừng tự thêm dấu @). Không có placeholder động.",
  },
  {
    key: SETTINGS_KEYS.groupRefDmOnlyReply,
    label: 'Trả lời trong group khi user gõ "ref <mã>" vào group',
    type: "textarea",
    default: GROUP_REF_DM_ONLY_REPLY_DEFAULT,
    helpText:
      'Mã giới thiệu chỉ nhập được qua tin nhắn riêng. Gõ "ref <mã>" trong group khách hàng thì bot xoá tin đó (không tính là vi phạm) rồi trả lời câu này trong group, tự tag @tên ở đầu (đừng tự thêm dấu @). Không có placeholder động.',
  },
  {
    key: SETTINGS_KEYS.refSuccessTemplate,
    label: 'Trả lời khi user nhập mã giới thiệu thành công ("ref <mã>")',
    type: "textarea",
    default: REF_SUCCESS_TEMPLATE_DEFAULT,
    helpText:
      'Gửi trong tin nhắn riêng. Placeholder hợp lệ: {{code}}, {{bonusPercent}}, {{userSharePercent}}, {{hanSuDung}}. {{userSharePercent}} là % thực nhận sau khi cộng thưởng; {{hanSuDung}} tự ra "trong thời gian chương trình còn hiệu lực" (kèm "dự kiến đến hết ngày dd/mm/yyyy" nếu đối tác có ngày kết thúc) — cố ý không hứa "không giới hạn" vì ngừng hợp tác sớm thì user mất thưởng.',
  },
  {
    key: SETTINGS_KEYS.refInvalidCodeTemplate,
    label: "Trả lời khi mã giới thiệu sai, đã ngừng hoặc hết hạn",
    type: "textarea",
    default: REF_INVALID_CODE_TEMPLATE_DEFAULT,
    helpText: "{{code}} là mã user vừa gõ (in hoa). Placeholder hợp lệ: {{code}}.",
  },
  {
    key: SETTINGS_KEYS.refAlreadyRegisteredTemplate,
    label: "Trả lời khi user đã nhập mã giới thiệu trước đó",
    type: "textarea",
    default: REF_ALREADY_REGISTERED_TEMPLATE_DEFAULT,
    helpText: "{{code}} là mã user ĐÃ đăng ký (in hoa). Placeholder hợp lệ: {{code}}.",
  },
  {
    key: SETTINGS_KEYS.refNoJoinRecordTemplate,
    label: "Trả lời khi bot không có mốc user vào group (admin gắn tay ở trang Đối tác)",
    type: "textarea",
    default: REF_NO_JOIN_RECORD_TEMPLATE_DEFAULT,
    helpText: "Thường xảy ra khi bot đang tắt lúc user vào group. Không có placeholder động.",
  },
  {
    key: SETTINGS_KEYS.refNotNewUserTemplate,
    label: "Trả lời khi user không phải thành viên mới",
    type: "textarea",
    default: REF_NOT_NEW_USER_TEMPLATE_DEFAULT,
    helpText: "Mã giới thiệu chỉ dành cho người vào group từ ngày đối tác được tạo. Không có placeholder động.",
  },
  {
    key: SETTINGS_KEYS.friendRequestMessage,
    label: "Lời nhắn kèm lời mời kết bạn (Zalo)",
    type: "textarea",
    default: FRIEND_REQUEST_MESSAGE_DEFAULT,
    helpText: "Không có placeholder động. Nên viết ngắn — Zalo giới hạn độ dài lời nhắn kết bạn.",
  },
  {
    key: SETTINGS_KEYS.successReplyTemplate,
    label: "Tin nhắn trả link mua hàng thành công",
    type: "textarea",
    default: SUCCESS_REPLY_TEMPLATE_DEFAULT,
    helpText:
      "Placeholder hợp lệ: {{link}}, {{commissionLine}}, {{productLine}} và {{sanDon}}. "
      + "{{commissionLine}} tự đổi theo tình huống: tra được hoa hồng thì thành câu báo số tiền ước tính "
      + "user nhận được (số tiền tô xanh), không tra được thì thành câu hẹn báo sau. "
      + "GIỮ placeholder này trong template — viết thẳng câu hoa hồng vào đây thì bot sẽ không bao giờ "
      + "hiện được số tiền ước tính nữa. {{productLine}} là dòng \"🛍️ tên sản phẩm\" — đặt trên một dòng "
      + "riêng, không tra được tên thì cả dòng tự biến mất. {{sanDon}} là tên sàn của chính link vừa gửi "
      + "(Shopee / TikTok Shop). Định dạng trên Zalo: **chữ đậm**, [red]chữ đỏ[/red], [green]chữ xanh[/green] "
      + "(Telegram hiện chữ thường).",
  },
  {
    key: SETTINGS_KEYS.successReplyFoodTemplate,
    label: "Tin nhắn trả link ShopeeFood (đồ ăn)",
    type: "textarea",
    default: SUCCESS_REPLY_FOOD_TEMPLATE_DEFAULT,
    helpText:
      "Dùng khi khách gửi link shopeefood.shopee.vn. Placeholder hợp lệ: {{link}}. Không có dòng hoa hồng "
      + "ước tính vì link ShopeeFood không tra được số tiền trước. Hai điều kiện trong mẫu là luật của Shopee "
      + "(chỉ tính đơn ShopeeFood đầu tiên trong 7 ngày sau khi bấm link; quán phải tham gia chương trình) — "
      + "nếu sửa, đừng hứa số tiền cụ thể. Định dạng trên Zalo: **chữ đậm**, [red]chữ đỏ[/red], "
      + "[green]chữ xanh[/green] (Telegram hiện chữ thường).",
  },
  {
    key: SETTINGS_KEYS.tiktokProviderDownTemplate,
    label: "Tin nhắn khi hệ thống Affiliate TikTok bảo trì",
    type: "textarea",
    default: TIKTOK_PROVIDER_DOWN_TEMPLATE_DEFAULT,
    helpText: "Không có placeholder động. Gửi khi RioHub không gọi được (sập, hết hạn mức, key sai).",
  },
  {
    key: SETTINGS_KEYS.tiktokNoCommissionTemplate,
    label: "Tin nhắn khi sản phẩm TikTok chưa bật hoàn tiền",
    type: "textarea",
    default: TIKTOK_NO_COMMISSION_TEMPLATE_DEFAULT,
    helpText: "Không có placeholder động. Đừng hẹn thử lại sau — sản phẩm này sẽ vẫn không có hoa hồng.",
  },
  {
    key: SETTINGS_KEYS.tiktokOrdersConfirmedTemplate,
    label: "Tin báo đơn TikTok — phần tiền hoa hồng đã về",
    type: "textarea",
    default: TIKTOK_ORDERS_CONFIRMED_TEMPLATE_DEFAULT,
    helpText:
      "Sau mỗi lần đồng bộ TikTok, mỗi user có đơn MỚI vào Khả dụng nhận 1 tin chữ (không ảnh) gồm: phần này + phần \"đơn mới\" bên dưới (nếu có) + dòng link. Placeholder hợp lệ: {{itemLines}} (mỗi đơn 1 dòng \"<tên sản phẩm> hoàn <số tiền>\"), {{count}} (số đơn), {{heldLine}} (câu giải thích phần tiền đơn giá trị cao đang tạm giữ, rỗng nếu không có), {{debtLine}} (câu nhắc nợ hoàn trả, rỗng nếu không có nợ).",
  },
  {
    key: SETTINGS_KEYS.tiktokOrdersPendingNewTemplate,
    label: "Tin báo đơn TikTok — phần đơn mới",
    type: "textarea",
    default: TIKTOK_ORDERS_PENDING_NEW_TEMPLATE_DEFAULT,
    helpText:
      "Dùng khi đồng bộ TikTok thấy đơn MỚI chưa vào Khả dụng (đồng bộ lại cùng đơn không báo lại). User có cả đơn mới lẫn tiền đã về thì 2 phần nằm chung 1 tin. Placeholder hợp lệ: {{itemLines}} (mỗi đơn 1 dòng tên sản phẩm), {{count}} (số đơn).",
  },
  {
    key: SETTINGS_KEYS.tiktokOrdersFooterTemplate,
    label: "Tin báo đơn TikTok — dòng link cuối tin",
    type: "textarea",
    default: TIKTOK_ORDERS_FOOTER_TEMPLATE_DEFAULT,
    helpText: "Dòng cuối của tin báo đơn TikTok, luôn có 1 lần dù tin gồm 1 hay 2 phần. Placeholder hợp lệ: {{dashboardUrl}}.",
  },
  {
    key: SETTINGS_KEYS.dashboardLinkReplyTemplate,
    label: 'Tin nhắn trả link dashboard (lệnh "xemhh")',
    type: "textarea",
    default: DASHBOARD_LINK_REPLY_TEMPLATE_DEFAULT,
    helpText: "Placeholder hợp lệ: {{userId}}, {{dashboardUrl}}.",
  },
  {
    key: SETTINGS_KEYS.ordersConfirmedTemplate,
    label: "Tin nhắn báo đơn hàng được xác nhận",
    type: "textarea",
    default: ORDERS_CONFIRMED_TEMPLATE_DEFAULT,
    helpText:
      "Placeholder hợp lệ: {{summaryLine}} (tự tính tên đơn/số tiền, khác nhau khi 1 đơn hay gộp nhiều đơn), {{heldLine}} (câu giải thích phần tiền đang bị giam, rỗng nếu không có đơn nào bị giam), {{debtLine}} (câu nhắc khoản nợ hoàn trả sẽ bị trừ khi user rút tiền, rỗng nếu không có nợ), {{pendingLine}} (câu \"còn N đơn đang giao\", đặt ở đầu một dòng; rỗng nếu user không có đơn mới chờ xác nhận - thiếu placeholder này thì bot tự thêm câu đó vào cuối tin), {{dashboardUrl}}.",
  },
  {
    key: SETTINGS_KEYS.ordersConfirmedCaptionTemplate,
    label: "Caption đi kèm ảnh báo đơn về",
    type: "textarea",
    default: ORDERS_CONFIRMED_CAPTION_TEMPLATE_DEFAULT,
    helpText:
      "Placeholder hợp lệ: {{dashboardUrl}}, {{pendingLine}} (câu \"còn N đơn đang giao\", đặt ở đầu một dòng; rỗng nếu user không có đơn mới chờ xác nhận - thiếu placeholder này thì bot tự thêm câu đó lên đầu caption), {{heldLine}}, {{debtLine}} (2 câu sau mặc định KHÔNG có trong caption vì ảnh đã tự vẽ hai điều này - chỉ thêm vào nếu bạn muốn nhắc lại bằng chữ). Dùng khi gửi được ảnh. Nếu render ảnh lỗi thì bot gửi mẫu tin ở ô trên thay thế.",
  },
  {
    key: SETTINGS_KEYS.ordersPendingNewTemplate,
    label: "Tin nhắn báo có đơn mới chờ xác nhận",
    type: "textarea",
    default: ORDERS_PENDING_NEW_TEMPLATE_DEFAULT,
    helpText:
      "Gửi riêng cho từng user sau mỗi lần import báo cáo Shopee, khi user có đơn MỚI ở trạng thái \"Chờ xác nhận\" (chỉ tin chữ, không có ảnh; import lại cùng báo cáo không gửi lại). Nếu cùng lần import user đó cũng có đơn về Khả dụng thì KHÔNG gửi tin này - bot ghép câu ở ô \"Câu báo đơn đang giao, ghép vào tin báo đơn về\" vào tin đơn về. Placeholder hợp lệ: {{count}} (số đơn mới của user đó), {{dashboardUrl}}.",
  },
  {
    key: SETTINGS_KEYS.ordersPendingNewLineTemplate,
    label: "Câu báo đơn đang giao, ghép vào tin báo đơn về",
    type: "textarea",
    default: ORDERS_PENDING_NEW_LINE_TEMPLATE_DEFAULT,
    helpText:
      "Dùng khi cùng một lần import user vừa có đơn về Khả dụng vừa có đơn MỚI chờ xác nhận: thay vì 2 tin riêng, câu này được ghép vào caption ảnh báo đơn về (chỗ {{pendingLine}}). Placeholder hợp lệ: {{count}} (số đơn mới chờ xác nhận của user đó).",
  },
  {
    key: SETTINGS_KEYS.withdrawalRequestedTemplate,
    label: "Tin nhắn báo đã ghi nhận yêu cầu rút tiền",
    type: "textarea",
    default: WITHDRAWAL_REQUESTED_TEMPLATE_DEFAULT,
    helpText: "Placeholder hợp lệ: {{amount}} (số tiền đã format VNĐ).",
  },
  {
    key: SETTINGS_KEYS.withdrawalPaidTemplate,
    label: "Tin nhắn báo đã chuyển tiền rút",
    type: "textarea",
    default: WITHDRAWAL_PAID_TEMPLATE_DEFAULT,
    helpText: "Placeholder hợp lệ: {{dashboardUrl}}.",
  },
  {
    // 2026-11-28 (chu bot): phieu bot tu ve thay anh chup chuyen khoan. Moi instance la mot chu bot khac.
    key: SETTINGS_KEYS.withdrawalReceiptBrandName,
    label: "Tên thương hiệu trên phiếu xác nhận chi trả",
    type: "textarea",
    default: WITHDRAWAL_RECEIPT_BRAND_NAME_DEFAULT,
    helpText:
      'In ở đầu phiếu bot tự vẽ gửi user khi bạn bấm "Đánh dấu đã trả" ở /admin/withdrawals. Không có placeholder động.',
  },
  {
    key: SETTINGS_KEYS.withdrawalReceiptNote,
    label: "Nội dung chuyển khoản trên phiếu xác nhận chi trả",
    type: "textarea",
    default: WITHDRAWAL_RECEIPT_NOTE_DEFAULT,
    optional: true,
    helpText:
      'Dòng "Nội dung" trên phiếu. Mỗi dòng ở ô này là một hàng trên phiếu. Để trống thì phiếu không có dòng "Nội dung". Không có placeholder động.',
  },
  {
    key: SETTINGS_KEYS.payoutHoldThresholdVnd,
    label: "Ngưỡng giam đơn to (đ)",
    type: "number",
    default: String(env.payoutHold.thresholdVnd),
    min: 0,
    helpText:
      "Đơn có tiền hoàn của user từ mức này trở lên sẽ bị giam một thời gian trước khi cho rút, để kịp phát hiện khách trả hàng. Đặt 0 để tắt hẳn việc giam. Không có placeholder động.",
  },
  {
    key: SETTINGS_KEYS.payoutHoldDays,
    label: "Số ngày giam đơn to",
    type: "number",
    default: String(env.payoutHold.holdDays),
    min: 0,
    max: 60,
    helpText:
      "Đếm từ ngày giao hàng (Shopee: ngày báo cáo ghi đơn là Hoàn thành; TikTok Shop: ngày RioHub ghi đơn đã giao). Đó là mốc sàn bắt đầu đếm cửa sổ được trả hàng: Shopee 15 ngày, TikTok Shop 10 ngày. Ngày mở khoá được CHỐT lúc đơn chuyển Khả dụng — đổi số này không dịch ngày của đơn đã chốt trước đó. Không có placeholder động.",
  },
  {
    key: SETTINGS_KEYS.payoutHoldSmallDays,
    label: "Số ngày chờ thêm với đơn nhỏ",
    type: "number",
    default: String(env.payoutHold.smallHoldDays),
    min: 0,
    max: 60,
    helpText:
      'Đơn DƯỚI ngưỡng trên nằm lại ở trạng thái "Chờ xác nhận" thêm số ngày này rồi mới vào Khả dụng. Người dùng KHÔNG thấy chữ "đang tạm giữ" hay ngày mở khoá nào — với họ chỉ là sàn chưa cập nhật kịp, nên không ai thấy tiền mình bị giam vì một khoản nhỏ. Đếm từ ngày giao hàng như trên. Đặt 0 để đơn nhỏ vào Khả dụng ngay. Ngày vào Khả dụng được CHỐT lúc báo cáo ghi đơn Hoàn thành — đổi số này không dịch ngày của đơn đã chốt trước đó. Không có placeholder động.',
  },
  {
    // 2026-12-04 (su co that): Zalo cam tai khoan bot nhan nguoi la sau khi gui hang loat ~300 tin.
    key: SETTINGS_KEYS.broadcastDailyLimit,
    label: "Số tin gửi hàng loạt tối đa mỗi ngày",
    type: "number",
    default: String(BROADCAST_DAILY_LIMIT_DEFAULT),
    min: 0,
    max: 2000,
    helpText:
      "Áp cho trang Thông báo (gửi tin riêng hàng loạt), tính chung mọi chiến dịch theo ngày giờ Việt Nam, đếm cả tin gửi lỗi. Đủ số thì bot tạm ngưng, 0h hôm sau tự gửi tiếp. Nhắn nhiều người chưa kết bạn liên tiếp dễ bị Zalo cấm tài khoản bot nhắn tin cho người lạ (đã xảy ra 04/12/2026 khi gửi ~300 tin). Đặt 0 = không giới hạn (không khuyến khích). Không có placeholder động.",
  },
  {
    // 2026-12-13 (chu bot): thu nghiem A/B - Zalo co loc ngam tin chu dong co link khong (xem notifyLinkExperiment.ts).
    key: SETTINGS_KEYS.zaloNotifyNoLinkPercent,
    label: "% tin báo đơn Zalo gửi KHÔNG kèm link (thử nghiệm)",
    type: "number",
    default: String(NOTIFY_NOLINK_PERCENT_DEFAULT),
    min: 0,
    max: 100,
    helpText:
      "Áp cho tin bot TỰ nhắn trước qua Zalo (báo đơn mới, đơn về, TikTok, rút tiền, nợ). Mỗi tin được chọn ngẫu nhiên: với tỉ lệ này, link (và câu dẫn tới link như \"Xem chi tiết:\") được thay bằng câu: Nhắn \"xemhh\" cho em để nhận link xem hoa hồng nhé! 0 = giữ link như cũ, 50 = thử A/B (một nửa có link, một nửa không — mặc định), 100 = bỏ link ở mọi tin. Tin trả lời khách (trả link sản phẩm, xemhh) không bị ảnh hưởng. Kết quả từng tin ghi vào log dạng [dm-ab]. Không có placeholder động.",
  },
  {
    // 2026-12-04 (chu bot): don dau tien cua moi user hoan X% - xem LedgerStore.resolveOrderShares.
    key: SETTINGS_KEYS.firstOrderSharePercent,
    label: "% hoàn cho đơn đầu tiên của user",
    type: "number",
    default: String(FIRST_ORDER_SHARE_PERCENT_DEFAULT),
    min: 0,
    max: 100,
    helpText:
      "Đơn ĐẦU TIÊN được ghi nhận của mỗi user (user chưa từng có đơn nào, kể cả đơn đã huỷ; tính chung Shopee + TikTok) nhận % này của phần hoa hồng sau thuế + phí sàn, KHÔNG bị trừ trước và đối tác không nhận phần nào. Trong một lần import, đơn đặt sớm nhất được chọn. Chỉ áp khi % này cao hơn % user đang được hưởng; đơn bị huỷ là mất lượt. % được CHỐT lúc ghi đơn — đổi số này không đổi đơn đã ghi. Đặt 0 để tắt. Không có placeholder động.",
  },
  {
    // 2026-11-17 (chu bot): moi instance co group rieng nen link nam o day, khong hardcode.
    key: SETTINGS_KEYS.zaloGroupInviteUrl,
    label: "Link mời vào group Zalo (trang Tra hoa hồng)",
    type: "textarea",
    default: "",
    optional: true,
    helpText:
      'Link mời vào group Zalo của bạn, bắt đầu bằng https:// (ví dụ https://zalo.me/g/abcdef123). Trang công khai /tra-hoa-hong gắn link này vào nút "Vào group Zalo". Để trống thì trang không hiện nút đó. Không có placeholder động.',
  },
  {
    // 2026-12-02 (chu bot, su co that: user go "npc", "cút", "pornhub.com" vao group) - xem groupModeration.ts.
    key: SETTINGS_KEYS.groupModerationEnabled,
    label: "Tự xoá tin vi phạm trong group khách hàng",
    type: "toggle",
    default: "1",
    helpText:
      'Chỉ áp dụng cho group đã tick ở tab "Thông báo nhóm Zalo". Tin có từ cấm (ô bên dưới) hoặc có link KHÔNG phải Shopee/TikTok/link của bot sẽ bị bot xoá ngay, bot không trả lời gì trong group, và nhắn báo admin kèm tên + nội dung tin. Gửi link mời vào nhóm Zalo khác (zalo.me/g/...) thì bot kick và chặn vào lại NGAY lần đầu (trừ link mời của chính group ở ô "Link mời vào group Zalo"). Vi phạm khác lần thứ 3 trong 24 giờ thì bot kick khỏi group và chặn vào lại (bắt nhầm thì gỡ chặn trong Zalo: group → Quản lý nhóm → Chặn khỏi nhóm). Trưởng/phó nhóm không bị xét. Tài khoản bot phải là trưởng hoặc phó nhóm thì mới xoá/kick được — không được thì bot chỉ báo admin.',
  },
  {
    key: SETTINGS_KEYS.groupBannedWords,
    label: "Từ cấm trong group khách hàng",
    type: "textarea",
    default: DEFAULT_BANNED_WORDS.join("\n"),
    optional: true,
    helpText:
      'Mỗi dòng 1 từ hoặc cụm từ. So khớp GIỮ NGUYÊN DẤU và theo NGUYÊN TỪ, không phân biệt hoa/thường: "ngu" không bắt "ngủ", "cút" không bắt "cụt", "porn" không bắt "pornhub" (muốn chặn thì thêm cả "pornhub"). Tránh từ có nghĩa thường gặp khi mua hàng (vd "óc chó" = hạt óc chó, "dm" = nhắn riêng) vì khách bị xoá tin và có thể bị kick oan. Để trống = chỉ chặn link lạ. Không có placeholder động.',
  },
  {
    // 2026-12-01 (chu bot): video dang tren YouTube, khong nam trong repo; moi instance tu dan link cua minh.
    key: SETTINGS_KEYS.orderGuideVideoUrl,
    label: "Link video hướng dẫn đặt hàng (trang cá nhân của user)",
    type: "textarea",
    default: "",
    optional: true,
    helpText:
      'Link video hướng dẫn đặt hàng nhận hoa hồng, bắt đầu bằng https://. Trang cá nhân của user CHƯA có đơn nào hiện nút "Xem video hướng dẫn đặt hàng nhận hoa hồng" ngay dưới dòng "Đơn hàng của bạn sẽ hiển thị tại đây". Link YouTube (kể cả Shorts, ví dụ https://www.youtube.com/shorts/abc123XYZ_0) thì bấm là phát ngay trong trang, khung dọc 9:16 — video phải để Công khai hoặc Không công khai và không tắt quyền nhúng. Link khác (TikTok, Facebook...) thì mở sang tab mới. Để trống thì không có nút. Không có placeholder động.',
  },
  {
    key: SETTINGS_KEYS.payoutDebtNoticeTemplate,
    label: "Tin nhắn khi đơn đã trả tiền bị trả hàng",
    type: "textarea",
    default: PAYOUT_DEBT_NOTICE_TEMPLATE_DEFAULT,
    helpText:
      "Gửi 1 lần cho mỗi đơn, khi sàn (báo cáo Shopee hoặc đồng bộ TikTok) ghi đơn đã huỷ/trả hàng mà tiền đã chuyển cho user rồi. Khoản đó thành nợ và được trừ khi user gửi yêu cầu rút tiền lần sau. Placeholder hợp lệ: {{orderId}}, {{amount}}, {{dashboardUrl}}, {{sanDon}} (tên sàn của CHÍNH đơn bị trả, vd \"Shopee\" hoặc \"TikTok Shop\"). Dùng {{sanDon}} thay vì gõ thẳng tên sàn; template đã lưu từ trước còn chữ \"Shopee\" cứng thì phải sửa tay một lần.",
  },
  {
    // 2026-11-28 (chu bot): nut "Tu choi" o /admin/withdrawals - cau mac dinh nguyen van cua chu bot.
    key: SETTINGS_KEYS.withdrawalRejectedTemplate,
    label: "Tin nhắn khi admin từ chối yêu cầu rút tiền",
    type: "textarea",
    default: WITHDRAWAL_REJECTED_TEMPLATE_DEFAULT,
    helpText:
      'Gửi cho user khi bạn bấm "Từ chối" ở /admin/withdrawals (thường vì user nhập sai số tài khoản). Tiền trở lại số dư khả dụng và user gửi lại yêu cầu được. Placeholder hợp lệ: {{reason}} (lý do bạn nhập), {{amount}} (số tiền user yêu cầu rút), {{dashboardUrl}}.',
  },
  {
    key: SETTINGS_KEYS.withdrawalCancelledTemplate,
    label: "Tin nhắn khi huỷ yêu cầu rút",
    type: "textarea",
    default: WITHDRAWAL_CANCELLED_TEMPLATE_DEFAULT,
    helpText: "Placeholder hợp lệ: {{amount}}, {{reason}}, {{dashboardUrl}}.",
  },
  {
    key: SETTINGS_KEYS.groupReportUpdatedTemplate,
    label: "Tin nhắn vào group sau khi import báo cáo Shopee",
    type: "textarea",
    default: GROUP_REPORT_UPDATED_TEMPLATE_DEFAULT,
    helpText:
      'Gửi vào các group Zalo được tick ở mục "Group Zalo nhận thông báo" bên dưới, mỗi lần import báo cáo Shopee thành công (kể cả khi không có đơn mới). Placeholder hợp lệ: {{date}} (ngày hôm qua theo giờ VN, dạng dd/mm). Đây là tin nhắn CHUNG cho cả group — đừng đưa số tiền/tên đơn của cá nhân vào đây.',
  },
  {
    key: SETTINGS_KEYS.faqMuteMinutes,
    label: "Số phút bot im lặng sau khi admin nhắn tay",
    type: "number",
    default: String(FAQ_MUTE_MINUTES_DEFAULT),
    min: 1,
    max: 1440,
    helpText:
      'Khi admin tự nhắn tay cho user trong Zalo DM, bot ngừng trả lời FAQ trong thread đó bằng đúng số phút này (không ảnh hưởng việc xử lý link sản phẩm và lệnh "xemhh" — 2 thứ đó luôn chạy). Gõ "/im" trong thread để khoá vô thời hạn, "/noi" để mở lại.',
  },
  {
    key: SETTINGS_KEYS.faqOutOfScopeReply,
    label: "FAQ — Câu trả lời khi ngoài phạm vi",
    type: "textarea",
    default: FAQ_OUT_OF_SCOPE_REPLY_DEFAULT,
    helpText:
      `Bot gửi câu này (và báo Admin) khi KHÔNG nhận ra chủ đề của câu hỏi, hoặc câu hỏi thuộc một chủ đề đang TẮT bên dưới ` +
      `— kể cả khi cùng tin nhắn còn hỏi thêm một chủ đề đang bật. ` +
      `Placeholder dùng được: ${FAQ_ANSWER_PLACEHOLDERS.map((p) => `{{${p}}}`).join(", ")}. ` +
      `Không áp dụng khi thread đang bị khoá (admin đang tự nhắn tay, hoặc đã gõ "/im") — lúc đó bot vẫn im lặng như cũ.`,
  },
  // Cong tac bat/tat tung chu de FAQ (2026-11-12) - trang settings ve o nay NGAY TRONG the cau tra
  // loi cua chu de do chu khong thanh the rieng (xem renderSettingsPage).
  ...FAQ_TOPICS.map((topic) => ({
    key: faqTopicEnabledKey(topic.id),
    label: `FAQ — Bật chủ đề "${topic.label}"`,
    type: "toggle" as const,
    default: topic.enabledByDefault ? "1" : "0",
  })),
  // Moi chu de FAQ 1 o textarea - sinh tu FAQ_TOPICS thay vi liet ke tay, de them chu de moi chi
  // phai sua faqTopics.ts (form /admin/settings tu hien them o tuong ung).
  ...FAQ_TOPICS.map((topic) => ({
    key: faqAnswerKey(topic.id),
    label: `FAQ — ${topic.label}`,
    type: "textarea" as const,
    default: topic.defaultAnswer,
    helpText:
      `Câu trả lời bot gửi khi nhận ra user đang hỏi về: ${topic.description}. ` +
      `Placeholder dùng được: ${FAQ_ANSWER_PLACEHOLDERS.map((p) => `{{${p}}}`).join(", ")}. ` +
      `Lưu ý: sửa nội dung thì giữ đúng chủ đề — phần mô tả để AI nhận diện câu hỏi nằm trong code, không đổi theo ô này.`,
  })),
];
