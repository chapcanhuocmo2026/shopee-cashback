/**
 * Ten cac key luu trong bang `settings` cua LedgerStore - tach rieng file nay (thay vi de thang
 * trong ledgerStore.ts) de src/config/settingsRegistry.ts (biet ca env lan UI) cung import duoc
 * ma khong keo LedgerStore phu thuoc nguoc lai config layer.
 */
export const SETTINGS_KEYS = {
  userSharePercent: "commission_user_share_percent",
  withdrawalThresholdVnd: "withdrawal_threshold_vnd",
  /** Nguong user_share bi giam truoc khi cho rut (2026-10-08, xem payoutHold.ts). 0 = tat han. */
  payoutHoldThresholdVnd: "payout_hold_threshold_vnd",
  /** So ngay giam don TO, dem tu ngay Shopee ghi don "Hoan thanh" (= ngay giao hang). */
  payoutHoldDays: "payout_hold_days",
  /** So ngay don NHO nam lai o "Cho xac nhan" truoc khi vao Kha dung (2026-10-11). 0 = khong cho. */
  payoutHoldSmallDays: "payout_hold_small_days",
  /** % hoan cho don DAU TIEN cua moi user (2026-12-04, xem LedgerStore.resolveOrderShares). */
  firstOrderSharePercent: "first_order_share_percent",
  /** So tin gui hang loat toi da moi ngay gio VN (2026-12-04, xem BroadcastService). 0 = khong gioi han. */
  broadcastDailyLimit: "broadcast_daily_limit",
  /** % tin bao chu dong (notifyUser, Zalo) bi go link - thu nghiem A/B 2026-12-13, xem notifyLinkExperiment.ts. 0 = giu link. */
  zaloNotifyNoLinkPercent: "zalo_notify_nolink_percent",
  /** Link moi vao group Zalo gan vao nut cua trang cong khai /tra-hoa-hong (2026-11-17). Rong = an nut. */
  zaloGroupInviteUrl: "zalo_group_invite_url",
  /** Link video huong dan dat hang tren dashboard user chua co don (2026-12-01). Rong = an nut. */
  orderGuideVideoUrl: "order_guide_video_url",
  /** Kiem duyet group khach hang (2026-12-02): "1"/"0", mac dinh BAT - xem groupModeration.ts. */
  groupModerationEnabled: "group_moderation_enabled",
  /** Tu cam trong group khach hang, moi dong 1 tu (2026-12-02). */
  groupBannedWords: "group_banned_words",
  /** DM khi phat sinh no hoan tra (khach tra hang SAU KHI tien da ra khoi tay, 2026-10-08). */
  payoutDebtNoticeTemplate: "payout_debt_notice_template",
  /** DM khi admin huy 1 yeu cau rut dang cho (2026-10-08). */
  withdrawalCancelledTemplate: "withdrawal_cancelled_template",
  /** DM khi admin bam "Tu choi" yeu cau rut dang cho (2026-11-28). */
  withdrawalRejectedTemplate: "withdrawal_rejected_template",
  usageText: "usage_text",
  welcomeMessageTemplate: "welcome_message_template",
  successReplyTemplate: "success_reply_template",
  /** Tin tra link ShopeeFood (2026-12-14) - rieng vi do an co luat hoa hong khac hang thuong. */
  successReplyFoodTemplate: "success_reply_food_template",
  /** Tin bao khi RioHub khong goi duoc (2026-10-09). */
  tiktokProviderDownTemplate: "tiktok_provider_down_template",
  /** Tin bao khi san pham TikTok chua bat hoa hong (422 product_not_promotable). */
  tiktokNoCommissionTemplate: "tiktok_no_commission_template",
  /** Tin bao don TikTok sau dong bo (2026-11-14) - 3 phan ghep thanh 1 tin, xem formatTiktokOrdersNotice. */
  tiktokOrdersConfirmedTemplate: "tiktok_orders_confirmed_template",
  tiktokOrdersPendingNewTemplate: "tiktok_orders_pending_new_template",
  tiktokOrdersFooterTemplate: "tiktok_orders_footer_template",
  groupJoinWelcomeTemplate: "group_join_welcome_template",
  /** Chao bu trong group khi DM chao mung bi user chan (2026-09-24) - xem zalo/bot.ts. */
  groupJoinBlockedReplyTemplate: "group_join_blocked_reply_template",
  /** Tra loi trong group khi user go "xemhh" va bot DA DM link dashboard (2026-11-12). */
  groupXemhhSentReply: "group_xemhh_sent_reply",
  /** Tra loi trong group khi user go "xemhh" ma DM link dashboard that bai (2026-11-12). */
  groupXemhhFailedReply: "group_xemhh_failed_reply",
  /** Tra loi trong group khi user go "ref <ma>" vao group: tin bi xoa, nhac nhan rieng (2026-12-10). */
  groupRefDmOnlyReply: "group_ref_dm_only_reply",
  /** Tra loi lenh "ref <ma>" trong Zalo DM (2026-11-17, doi tac). */
  refSuccessTemplate: "ref_success_template",
  refInvalidCodeTemplate: "ref_invalid_code_template",
  refAlreadyRegisteredTemplate: "ref_already_registered_template",
  refNoJoinRecordTemplate: "ref_no_join_record_template",
  refNotNewUserTemplate: "ref_not_new_user_template",
  /** Loi nhan kem loi moi ket ban gui cung luc voi tin chao bu o tren (2026-09-24). */
  friendRequestMessage: "friend_request_message",
  dashboardLinkReplyTemplate: "dashboard_link_reply_template",
  ordersConfirmedTemplate: "orders_confirmed_template",
  /** Caption di kem ANH bao don ve (2026-10-05) - xem ORDERS_CONFIRMED_CAPTION_TEMPLATE_DEFAULT. */
  ordersConfirmedCaptionTemplate: "orders_confirmed_caption_template",
  /** DM bao don MOI "Cho xac nhan" sau khi import bao cao Shopee (2026-11-13). */
  ordersPendingNewTemplate: "orders_pending_new_template",
  /** Cau "con N don dang giao" ghep vao tin don ve (2026-11-14) - xem ORDERS_PENDING_NEW_LINE_TEMPLATE_DEFAULT. */
  ordersPendingNewLineTemplate: "orders_pending_new_line_template",
  withdrawalRequestedTemplate: "withdrawal_requested_template",
  withdrawalPaidTemplate: "withdrawal_paid_template",
  /** Ten thuong hieu in tren phieu xac nhan chi tra bot tu ve (2026-11-28). */
  withdrawalReceiptBrandName: "withdrawal_receipt_brand_name",
  /** Dong "Noi dung" tren phieu xac nhan chi tra (2026-11-28) - moi dong 1 hang tren phieu. */
  withdrawalReceiptNote: "withdrawal_receipt_note",
  groupReportUpdatedTemplate: "group_report_updated_template",
  faqMuteMinutes: "faq_mute_minutes",
  /** Cau tra loi khi FAQ khong nhan ra chu de (2026-09-13) - xem FAQ_OUT_OF_SCOPE_REPLY_DEFAULT. */
  faqOutOfScopeReply: "faq_out_of_scope_reply",
  /**
   * Mat khau admin DA DOI o man dang nhap (2026-11-01) - JSON chua ban BAM scrypt, KHONG phai
   * setting sua o /admin/settings (khong co trong SETTINGS_REGISTRY). Xem core/adminAuth.ts.
   */
  adminPasswordHash: "admin_password_hash",
  /**
   * Ban bam scrypt cua ADMIN_PASSWORD luc cac phien admin dang luu duoc tao (2026-11-16). Env doi -> xoa moi phien.
   * Khong co trong SETTINGS_REGISTRY. Xem core/adminAuth.ts.
   */
  adminSessionsEnv: "admin_sessions_env",
  /**
   * uid cac tai khoan Zalo trong pool (bot chinh + tro li, 2026-12-05), JSON mang chuoi. Khong co trong
   * SETTINGS_REGISTRY. Xem src/adapters/zalo/accountPool.ts (persistedUids).
   */
  zaloPoolMemberUids: "zalo_pool_member_uids",
} as const;

/**
 * Key luu cau tra loi FAQ cua 1 chu de (2026-09-13). Tach ham thay vi liet ke tay trong SETTINGS_KEYS
 * vi danh sach chu de nam trong FAQ_TOPICS (core/faq/faqTopics.ts) - them chu de moi chi sua 1 noi.
 */
export function faqAnswerKey(topicId: string): string {
  return `faq_answer_${topicId}`;
}

/** Cong tac bat/tat 1 chu de FAQ (2026-11-12) - gia tri "1"/"0", mac dinh FaqTopic.enabledByDefault. */
export function faqTopicEnabledKey(topicId: string): string {
  return `faq_enabled_${topicId}`;
}
