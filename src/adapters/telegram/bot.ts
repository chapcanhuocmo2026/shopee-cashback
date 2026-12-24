import { Telegraf } from "telegraf";
import { message } from "telegraf/filters";
import { AppError } from "../../core/errors.js";
import type { LedgerStore } from "../../core/ledgerStore.js";
import { dedupeProductUrls, extractProductUrls } from "../../core/linkValidator.js";
import type { LinkResolverService } from "../../core/linkResolverService.js";
import type { MerchantId } from "../../core/merchants.js";
import type { LinkSourceContext } from "../../core/types.js";
import {
  USAGE_TEXT,
  formatUsageText,
  SUCCESS_REPLY_TEMPLATE_DEFAULT,
  SUCCESS_REPLY_FOOD_TEMPLATE_DEFAULT,
  DASHBOARD_LINK_REPLY_TEMPLATE_DEFAULT,
  formatSuccessReply,
  formatFoodSuccessReply,
  formatSkippedReply,
  formatPromotionsReply,
  formatDashboardLinkReply,
  toCommissionReplyEstimate,
} from "../shared/replyText.js";
import { formatLinkErrorReply } from "../shared/providerErrorReply.js";
import { stripRichText } from "../shared/richText.js";
import { isDashboardCommand } from "../shared/dashboardCommand.js";
import type { AlertThrottle } from "../../core/alertThrottle.js";

export interface TelegramBotOptions {
  token: string;
  maxLinksPerMessage: number;
  promotionsLimit: number;
  ledgerStore: LedgerStore;
  dashboardBaseUrl: string;
  /** Dong bo voi COMMISSION_USER_SHARE_PERCENT - gia tri khoi tao, admin doi duoc qua /admin/settings. */
  commissionUserSharePercent: number;
  /**
   * Thue + phi san, dung de doi hoa hong GOC thanh so tien user THUC NHAN trong tin nhan tra link
   * (2026-10-01). Dong bo voi COMMISSION_TAX_PERCENT / COMMISSION_PLATFORM_FEE_PERCENT - phai
   * giong het gia tri ledgerStore dung luc ghi don that, neu khong bot hua mot dang ma dashboard
   * tra mot dang.
   */
  commissionTaxPercent: number;
  commissionPlatformFeePercent: number;
  /**
   * Canh bao admin khi nguon affiliate (RioHub) hong - gop theo ma loi, xem alertThrottle.ts.
   * Khong truyen thi van tra cau bao tri cho user, chi la khong bao admin.
   */
  alertThrottle?: AlertThrottle;
  notifyAdmin?: (text: string) => Promise<void>;
}

export function createTelegramBot(resolver: LinkResolverService, options: TelegramBotOptions) {
  const { token, maxLinksPerMessage, promotionsLimit, ledgerStore, dashboardBaseUrl } = options;
  const bot = new Telegraf(token);

  // Bo xu ly loi MAC DINH cua telegraf NEM lai loi -> polling dung + promise cua launch() bi tu choi (truoc
  // 2026-12-13 khong ai bat -> sap ca process). Loi pho bien nhat: tra loi khach da chan bot (403). Chi log.
  bot.catch((err, ctx) => {
    console.warn(`[telegram] loi khi xu ly update ${ctx.update.update_id}:`, (err as Error)?.message ?? err);
  });

  // Bot Telegram CHI dung trong DM (chu bot 2026-12-13): tin trong group/kenh bi bo qua hoan toan - khong tra
  // loi, khong tao link. Ly do: Telegram chan bot nhan rieng cho nguoi chua tung bam Start, nen khach chi gui link
  // trong group se khong bao gio nhan duoc tin bao don.
  bot.use((ctx, next) => (ctx.chat?.type === "private" ? next() : undefined));

  bot.start((ctx) => ctx.reply(formatUsageText(ledgerStore.getUsageText(USAGE_TEXT))));
  bot.help((ctx) => ctx.reply(formatUsageText(ledgerStore.getUsageText(USAGE_TEXT))));

  bot.on(message("text"), async (ctx) => {
    const text = ctx.message.text;
    const userId = String(ctx.from.id);
    const displayName =
      [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(" ").trim() ||
      (ctx.from.username ? `@${ctx.from.username}` : "");
    ledgerStore.upsertUserProfile("telegram", userId, displayName);

    // "xemhh" / "Kiểm tra" (cung lenh voi Zalo, 2026-12-13) -> link trang ca nhan. Bot chi chay trong DM
    // (xem bot.use o tren) nen link ca nhan khong bao gio lot vao group.
    if (isDashboardCommand(text)) {
      const { token: dashboardToken } = ledgerStore.findOrCreateDashboardToken("telegram", userId);
      const dashboardLinkTemplate = ledgerStore.getDashboardLinkReplyTemplate(DASHBOARD_LINK_REPLY_TEMPLATE_DEFAULT);
      await ctx.reply(
        formatDashboardLinkReply(dashboardLinkTemplate, `${dashboardBaseUrl}/d/${dashboardToken}`, userId)
      );
      return;
    }

    // Noi gui, chi de ghi log cho /admin/links. Bot chi chay trong DM (chat "private").
    const sourceContext: LinkSourceContext = "dm";

    const links = extractProductUrls(text);

    if (links.length === 0) {
      await ctx.reply(formatUsageText(ledgerStore.getUsageText(USAGE_TEXT)));
      return;
    }

    // Gop TRUOC khi cat theo maxLinksPerMessage: link trung khong duoc chiem cho cua san pham khac.
    const uniqueLinks = await dedupeProductUrls(links);
    const linksToProcess = uniqueLinks.slice(0, maxLinksPerMessage);
    const skippedCount = uniqueLinks.length - linksToProcess.length;
    const successMerchants = new Set<MerchantId>();

    for (const rawUrl of linksToProcess) {
      try {
        const result = await resolver.resolve({ url: rawUrl, platform: "telegram", userId, sourceContext });
        successMerchants.add(result.merchant);
        // 2026-12-14: link ShopeeFood dung tin RIENG (khong hua so tien) - xem SUCCESS_REPLY_FOOD_TEMPLATE_DEFAULT.
        if (result.isFood) {
          await ctx.reply(
            stripRichText(
              formatFoodSuccessReply(
                ledgerStore.getSuccessReplyFoodTemplate(SUCCESS_REPLY_FOOD_TEMPLATE_DEFAULT),
                result.affiliateUrl
              )
            ),
            { reply_parameters: { message_id: ctx.message.message_id } }
          );
          continue;
        }
        const successTemplate = ledgerStore.getSuccessReplyTemplate(SUCCESS_REPLY_TEMPLATE_DEFAULT);
        const replyEstimate = toCommissionReplyEstimate(result.commissionEstimate, {
          taxPercent: options.commissionTaxPercent,
          platformFeePercent: options.commissionPlatformFeePercent,
          // Doc tu ledgerStore: admin doi % ngay tren /admin/settings khong can restart. % rieng
          // cua user (neu con han) thang % chung - xem getUserSharePercentFor.
          userSharePercent: ledgerStore.getUserSharePercentFor("telegram", userId, options.commissionUserSharePercent),
        });
        // Template co cu phap dam/mau cua Zalo (richText.ts) - Telegram khong ve mau nen bo cu phap di.
        await ctx.reply(
          stripRichText(
            formatSuccessReply(
              successTemplate,
              result.affiliateUrl,
              result.merchant,
              replyEstimate,
              result.noCommission,
              result.productName
            )
          ),
          { reply_parameters: { message_id: ctx.message.message_id } }
        );
      } catch (err) {
        // Giong zalo/bot.ts: log chi tiet chan doan truoc khi tra ve cau chung chung cho user.
        const detail = err instanceof Error ? err.message : String(err);
        const code = err instanceof AppError ? err.code : "UNKNOWN";
        console.warn(`[telegram] tao link that bai (${code}) cho ${rawUrl}: ${detail}`);
        const reply = formatLinkErrorReply(err, {
          ledgerStore,
          alertThrottle: options.alertThrottle,
          notifyAdmin: options.notifyAdmin,
        });
        // Cau loi co the mang cu phap dam cua richText.ts (ShopeeFoodWrongLinkError) - Telegram khong ve dam nen bo di.
        await ctx.reply(stripRichText(reply.text), {
          reply_parameters: { message_id: ctx.message.message_id },
        });
      }
    }

    if (skippedCount > 0) {
      await ctx.reply(formatSkippedReply(linksToProcess.length, skippedCount));
    }

    if (promotionsLimit > 0) {
      for (const merchant of successMerchants) {
        try {
          const promotions = await resolver.getPromotions(merchant, promotionsLimit);
          if (promotions.length > 0) {
            await ctx.reply(formatPromotionsReply(merchant, promotions));
          }
        } catch (err) {
          console.warn(
            `[telegram] khong lay duoc danh sach khuyen mai (${merchant}):`,
            (err as Error).message
          );
        }
      }
    }
  });

  return bot;
}
