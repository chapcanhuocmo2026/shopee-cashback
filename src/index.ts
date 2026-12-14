import { env } from "./config/env.js";
import { createServer } from "./api/server.js";
import { registerZaloLoginRoutes, type ZaloLoginAccount } from "./api/zaloLoginPage.js";
import { createTelegramBot } from "./adapters/telegram/bot.js";
import { runTelegramBot } from "./adapters/telegram/runner.js";
import { sendTelegramNotification } from "./adapters/telegram/notify.js";
import {
  createZaloGroupBot,
  isZaloAccountRestrictedError,
  isZaloStrangerBlockedError,
  uidProbeCandidates,
  type ZaloGroupBot,
  type ZaloGroupBotOptions,
} from "./adapters/zalo/bot.js";
import {
  DM_ECHO_TIMEOUT_MS,
  ZaloAccountPool,
  helperQrPath,
  parseHelperSessionPaths,
} from "./adapters/zalo/accountPool.js";
import { DeliveryIssueDigest } from "./adapters/zalo/deliveryIssueDigest.js";
import { NotificationQueue, USER_NOTIFY_MAX_GAP_MS, USER_NOTIFY_MIN_GAP_MS } from "./core/notificationQueue.js";
import { NOTIFY_NOLINK_PERCENT_DEFAULT, countLinks, pickNotifyLinkVariant, stripLinksForNotify } from "./core/notifyLinkExperiment.js";
import { createTiktokOrdersFetcher } from "./core/providers/riohubOrdersSource.js";
import { AdminSessionStore } from "./core/adminAuth.js";
import { LedgerStore } from "./core/ledgerStore.js";
import { LogStore } from "./core/logStore.js";
import { LinkResolverService } from "./core/linkResolverService.js";
import { RateLimiter } from "./core/rateLimiter.js";
import { createAffiliateProvider, createCommissionLookup } from "./core/providers/index.js";
import { CatalogService } from "./core/catalogService.js";
import { BROADCAST_DAILY_LIMIT_DEFAULT, BroadcastService, loadBroadcastImage } from "./core/broadcastService.js";
import { InvalidBroadcastError } from "./core/errors.js";
import type { BroadcastFeature } from "./api/broadcastRoutes.js";
import type { Platform } from "./core/types.js";
import type { NotifyUser } from "./core/notification.js";
import { createAdminNotifier } from "./adapters/shared/adminNotifier.js";
import { formatPartnerPayoutsCreatedNotice } from "./core/partnerPayouts.js";
import { todayVnIso } from "./core/vietnamDate.js";
import { FaqService } from "./core/faq/faqService.js";
import { createFaqClassifier } from "./core/faq/providers/index.js";
import { AlertThrottle } from "./core/alertThrottle.js";
import { registerReferralByCode } from "./core/partnerReferral.js";
import { SETTINGS_KEYS } from "./core/settingsKeys.js";

const logStore = new LogStore(env.databasePath);
const ledgerStore = new LedgerStore(env.ledgerDatabasePath);
const rateLimiter = new RateLimiter(env.rateLimit.maxRequests, env.rateLimit.windowMs);
const adminLoginRateLimiter = new RateLimiter(env.adminLoginRateLimit.maxRequests, env.adminLoginRateLimit.windowMs);
const affiliateProvider = createAffiliateProvider(logStore);
const resolver = new LinkResolverService(affiliateProvider, logStore, rateLimiter);
// Gop canh bao "nguon affiliate TikTok hong" theo ma loi: su co ~7 phut ngay 09/10/2026 se sinh
// hang chuc tin giong nhau neu khong gop. Dung chung cho Telegram va Zalo.
const providerAlertThrottle = new AlertThrottle(15 * 60_000);

if (env.affiliateProvider === "mock") {
  console.warn(
    "[warn] AFFILIATE_PROVIDER=mock - dang chay voi affiliate link gia. " +
      "Dat SHOPEE_AFFILIATE_ID + AFFILIATE_PROVIDER=shopee_direct de dung that."
  );
}

// Dung truoc createServer (nhung .launch()/.start() sau khi server da listen, giu nguyen thu tu
// nhu cu) vi notifyAdmin/notifyUser can tham chieu telegramBot/zaloBot con song luc dang ky route
// trong createServer - closure chi doc gia tri luc GOI ham (sau khi ca 2 bot da khoi dong xong),
// khong phai luc dinh nghia, nen khai bao "let" truoc roi gan gia tri sau van an toan.
let telegramBot: ReturnType<typeof createTelegramBot> | null = null;
let zaloBot: ZaloGroupBot | null = null;
// Bot chinh + tai khoan tro li du phong (2026-12-05) chung 1 pool - moi DM chu dong va moi viec trong group di qua
// day (xem src/adapters/zalo/accountPool.ts). null khi Zalo tat.
let zaloPool: ZaloAccountPool<ZaloGroupBot> | null = null;
const zaloHelperBots: ZaloGroupBot[] = [];
/** Tai khoan Zalo + duong dan anh QR cho trang /admin/zalo-dang-nhap (thu tu = bot chinh, roi tro li). */
const zaloLoginAccounts: ZaloLoginAccount[] = [];
/** Tai khoan dung cho viec trong GROUP tu index.ts: con cam group, khong co thi bot chinh (se nem "chua dang nhap"). */
const zaloGroupBot = (): ZaloGroupBot | null => zaloPool?.groupLeader() ?? zaloBot;
// Thanh vien group (roster /admin/users, nguoi nhan tin hang loat) CHI lay bang bot chinh (2026-12-07): uid + group id
// cua he thong la theo goc nhin bot chinh; tro li thay ca hai bang id khac. Viec cua admin, khong gap nen doi Ad.
const zaloPrimaryForGroupData = (): ZaloGroupBot | null => (zaloBot?.isLoggedIn() ? zaloBot : null);
if (env.telegramBotToken === "") {
  console.warn(
    "[warn] Thieu TELEGRAM_BOT_TOKEN - bo qua khoi dong Telegram Adapter. " +
      "Hoan tat T0.2 va dien TELEGRAM_BOT_TOKEN vao .env de bat bot."
  );
} else {
  telegramBot = createTelegramBot(resolver, {
    commissionUserSharePercent: env.commission.userSharePercent,
    commissionTaxPercent: env.commission.taxPercent,
    commissionPlatformFeePercent: env.commission.platformFeePercent,
    token: env.telegramBotToken,
    maxLinksPerMessage: env.maxLinksPerMessage,
    promotionsLimit: env.promotionsDisplayLimit,
    ledgerStore,
    dashboardBaseUrl: env.dashboard.baseUrl,
    alertThrottle: providerAlertThrottle,
    // notifyAdmin khai bao SAU doan nay - boc lai de chi doc luc GOI, khong phai luc tao bot.
    notifyAdmin: (text) => notifyAdmin(text),
  });
}

// Thong bao cho chu bot: CHI qua Zalo DM toi ADMIN_ZALO_USER_ID (2026-11-12, bo Telegram).
// Xem createAdminNotifier.
if (env.adminZaloUserId === "") {
  console.warn(
    "[warn] Thieu ADMIN_ZALO_USER_ID - yeu cau rut tien se KHONG duoc bao o dau ca. " +
      'Dung "npx tsx src/scripts/ledgerAdmin.ts list-pending-withdrawals" de xem thu cong.'
  );
}

const notifyAdmin = createAdminNotifier({
  resolveZaloSender: () =>
    zaloPool && env.adminZaloUserId !== ""
      ? async (message: string) => {
          await zaloPool!.sendDirect(env.adminZaloUserId, { text: message });
        }
      : null,
});

// FAQ tu dong tra loi trong Zalo DM (2026-09-13). Dat SAU notifyAdmin vi FaqService can no de bao
// chu bot khi gap cau hoi khong nhan ra. Rate limiter RIENG cho FAQ - khong dung chung voi rate
// limit tao link, de 1 user hoi nhieu khong bi chan mat quyen tao link (va nguoc lai).
const faqRateLimiter = new RateLimiter(env.faq.rateLimit.maxRequests, env.faq.rateLimit.windowMs);
// createFaqClassifier tra `null` khi FAQ khong chay duoc (provider=off, mac dinh; hoac thieu
// ANTHROPIC_API_KEY) - luc do KHONG tao FaqService, va `faqService: undefined` lam adapter im lang
// tuyet doi y het hanh vi truoc khi co tinh nang FAQ (2026-10-01). Truoc day factory tra ve mot
// classifier "rong" luon tra mang rong, ma mang rong lai roi vao nhanh "khong nhan ra chu de" nen
// bot tra "Cau hoi nay ngoai pham vi..." cho MOI tin DM du FAQ dang tat - xem providers/index.ts.
const faqClassifier = createFaqClassifier({
  provider: env.faq.provider,
  apiKey: env.faq.apiKey,
  model: env.faq.model,
  geminiApiKey: env.faq.geminiApiKey,
  geminiModels: env.faq.geminiModels,
});
const faqService =
  faqClassifier === null
    ? undefined
    : new FaqService({
        classifier: faqClassifier,
        store: ledgerStore,
        rateLimiter: faqRateLimiter,
        notifyAdmin,
        defaultUserSharePercent: env.commission.userSharePercent,
        defaultWithdrawalThresholdVnd: env.withdrawal.thresholdVnd,
        taxPercent: env.commission.taxPercent,
        platformFeePercent: env.commission.platformFeePercent,
      });

// phan-hoi-cai-thien-trai-nghiem-nguoi-dung.md muc 1: bao user khi don duoc admin ghi nhan (qua
// /admin/record-orders hoac ledgerAdmin.ts). Chi dinh tuyen Telegram/Zalo - "http" khong co noi
// nhan (khong phai chat platform), rot xuong nhanh else cuoi (chi log).
// 2026-12-11 (chu bot, su co that: import ban ~37 tin bao don trong 5 giay, Zalo nhan lenh nhung khong giao ~24 tin
// cua bot chinh): moi tin rieng Zalo cho user di qua HANG DOI gian cach 10-20 giay, chay ngam (route import tra trang
// ngay), va duoc KIEM tieng vong - Zalo khong hien lai tin thi Tro li 1 gui lai, bao admin gom moi 5 phut.
// Tin bao ADMIN khong di qua day (notifyAdmin goi thang pool.sendDirect): khong cho hang doi, khong kiem.
const zaloUserNotifyQueue = new NotificationQueue({
  minGapMs: USER_NOTIFY_MIN_GAP_MS,
  maxGapMs: USER_NOTIFY_MAX_GAP_MS,
});
const zaloDeliveryDigest = new DeliveryIssueDigest({
  send: (text) => notifyAdmin(text),
  displayName: (userId) => ledgerStore.getDisplayName("zalo", userId),
});

const notifyUser: NotifyUser = async (platform, userId, notification) => {
  if (platform === "telegram" && telegramBot) {
    // Anh loi -> gui lai chi chu; chu qua dai cho chu thich anh -> tach rieng (2026-12-13, xem telegram/notify.ts).
    await sendTelegramNotification(telegramBot.telegram, userId, notification);
  } else if (platform === "zalo" && zaloPool) {
    const pool = zaloPool;
    await zaloUserNotifyQueue.enqueue(async () => {
      // 2026-12-13 thu nghiem A/B (chu bot): mot phan tin bi go link de do xem Zalo co loc ngam tin chu dong co link
      // khong. Chon nhom LUC GUI (doc setting moi nhat). Tin khong co link nao -> ghi "khong-co-link" de loai khi so.
      const variant = pickNotifyLinkVariant(ledgerStore.getZaloNotifyNoLinkPercent(NOTIFY_NOLINK_PERCENT_DEFAULT));
      let outgoing = notification;
      let linkCount = 0;
      if (variant === "nolink") {
        const stripped = stripLinksForNotify(notification.text);
        linkCount = stripped.removed;
        outgoing = { ...notification, text: stripped.text };
      } else {
        linkCount = countLinks(notification.text);
      }
      // `delivery` (cho tieng vong + gui lai) chay ngam - hang doi khong doi no moi gui tin ke tiep.
      await pool.sendDirectVerified(userId, outgoing, {
        echoTimeoutMs: DM_ECHO_TIMEOUT_MS,
        onIssue: (issue) => zaloDeliveryDigest.add(issue),
        onFirstEcho: ({ status, sentBy }) => {
          console.log(
            `[dm-ab] nhom=${linkCount === 0 ? "khong-co-link" : variant} tieng-vong=${status} ` +
              `tk="${sentBy}" anh=${notification.image ? "co" : "khong"} uid=${userId}`
          );
        },
      });
    });
  } else {
    console.warn(
      `[user-notify] khong the gui thong bao (${platform}/${userId} chua co bot tuong ung):`,
      notification.text
    );
  }
};

if (env.admin.password === "") {
  console.warn(
    "[warn] Thieu ADMIN_PASSWORD - khong ai dang nhap duoc trang /admin. " +
      "Dat ADMIN_PASSWORD trong .env de bat."
  );
}
// Mat khau da doi o man dang nhap (2026-11-01) luu trong ledger DB va DE LEN ADMIN_PASSWORD; doi
// ADMIN_PASSWORD tren env la cach reset khi quen - xem core/adminAuth.ts.
// Phien admin luu trong ledger DB, het han sau 7 ngay (2026-11-16 la 24 gio, 2026-11-30 nang len 7 ngay): deploy khong con dang xuat admin.
const adminSessionStore = new AdminSessionStore(
  env.admin.password,
  ledgerStore.adminPasswordStorage(),
  ledgerStore.adminSessionPersistence()
);

// 2026-09-11: thong bao vao GROUP Zalo (khac notifyUser la DM cho 1 user) sau moi lan admin import
// bao cao Shopee tren web. Doc `zaloBot` LUC GOI, khong phai luc tao closure - giong notifyUser o
// tren, vi zaloBot chi duoc gan SAU loi goi createServer() ben duoi.
const notifyZaloGroup = async (groupId: string, message: string): Promise<void> => {
  const groupBot = zaloGroupBot();
  if (!groupBot) {
    console.warn(`[group-notify] Zalo adapter chua chay - bo qua thong bao vao group ${groupId}:`, message);
    return;
  }
  await groupBot.sendGroupMessage(groupId, message);
};

// 2026-10-09: admin vua tick 1 group la group khach hang -> lay danh sach thanh vien ngay de
// /admin/users co nguoi lien. Doc `zaloBot` LUC GOI, cung ly do nhu notifyZaloGroup o tren.
const syncZaloGroupMembers = async (groupId: string): Promise<void> => {
  const groupBot = zaloPrimaryForGroupData();
  if (!groupBot) {
    console.warn(`[group-sync] Bot chinh chua dang nhap - bo qua dong bo thanh vien group ${groupId}.`);
    return;
  }
  await groupBot.syncGroupMembers(groupId);
};

// 2026-10-11: dong bo don TikTok qua RioHub. null (TikTok tat / thieu key) -> undefined -> the va route
// khong ton tai. Cung dieu kien voi createTiktokProvider() nen hai duong TikTok bat/tat CUNG NHAU.
const syncTiktokOrders = createTiktokOrdersFetcher(env.tiktok) ?? undefined;

// 2026-11-04: San pham goi y dung CHUNG nguon addlivetag voi cau uoc tinh hoa hong. Tra hoa hong tat -> null ->
// trang admin bao can bat, dashboard user khong co khoi nay. Instance rieng (khong co state) nen tao lai o day.
const catalogLookup = createCommissionLookup();
const catalogService = catalogLookup ? new CatalogService({ store: ledgerStore, lookup: catalogLookup }) : null;

// 2026-11-16: gui tin hang loat qua Zalo DM (/admin/thong-bao). Hang doi nam trong ledger DB; vong gui doc `zaloBot`
// LUC GOI (cung ly do notifyUser). Zalo tat -> khong co feature, trang chi bao can bat.
// 2026-12-05 (chu bot): tin hang loat (ke ca gui thu) CHI gui bang tai khoan tro li - bot chinh chi lo tra loi
// link/tin nhan cua khach. Instance khong cau hinh tro li thi van gui bang bot chinh (`helpersIfAny`).
const BROADCAST_ACCOUNTS = { helpersIfAny: true } as const;
const broadcastReady = () => zaloPool?.isAnyLoggedIn(BROADCAST_ACCOUNTS) ?? false;
const broadcastService = new BroadcastService({
  store: ledgerStore,
  // Qua pool: tro li nay bi cam voi 1 nguoi thi tro li ke tiep gui; moi tro li deu bi cam thi pool nem loi 120 ->
  // classifyError ra "account-restricted" -> chien dich tu dung nhu cu. Gioi han tin/ngay tinh CHUNG moi tai khoan.
  sendDirect: async (userId, notification) => {
    if (!zaloPool) throw new Error("Zalo adapter chua chay.");
    await zaloPool.sendDirect(userId, notification, BROADCAST_ACCOUNTS);
  },
  isReady: broadcastReady,
  // Loi TAI KHOAN BOT bi cam xet TRUOC (2026-12-04): cau cua no cung chua "người lạ".
  classifyError: (err) =>
    isZaloAccountRestrictedError(err) ? "account-restricted" : isZaloStrangerBlockedError(err) ? "blocked" : "failed",
  dailyLimit: () => ledgerStore.getBroadcastDailyLimit(BROADCAST_DAILY_LIMIT_DEFAULT),
  onAccountRestricted: (campaignId, errorMessage) => {
    const viaHelpers = zaloHelperBots.length > 0;
    notifyAdmin(
      (viaHelpers
        ? `⚠️ Zalo đang CẤM mọi tài khoản trợ lí nhắn tin cho người lạ ("${errorMessage}"). Bot đã tự dừng chiến dịch thông báo #${campaignId} (tin hàng loạt chỉ gửi bằng trợ lí, không dùng bot chính).\n`
        : `⚠️ Zalo đang CẤM tài khoản bot nhắn tin cho người lạ ("${errorMessage}"). Bot đã tự dừng chiến dịch thông báo #${campaignId}.\n` +
          `Trong lúc bị cấm, mọi tin riêng tới người CHƯA kết bạn (chào mừng, xemhh, báo đơn) đều không tới.\n`) +
        `Đừng bấm "Tiếp tục gửi" cho tới khi gửi thử tới một tài khoản chưa kết bạn thành công: ${env.dashboard.baseUrl}/admin/thong-bao/${campaignId}`
    ).catch((err: unknown) => console.warn("[broadcast] Khong bao duoc admin vu bi cam:", (err as Error).message));
  },
  loadImage: (filename) => loadBroadcastImage(env.broadcast.imageDir, filename),
  dashboardBaseUrl: env.dashboard.baseUrl,
  defaultUserSharePercent: env.commission.userSharePercent,
});
const wakeBroadcast = () => void broadcastService.tick().catch((err: unknown) => console.error("[broadcast] loi vong gui:", err));
const broadcastFeature: BroadcastFeature | undefined = env.zaloGroup.enabled
  ? {
      imageDir: env.broadcast.imageDir,
      dashboardBaseUrl: env.dashboard.baseUrl,
      defaultUserSharePercent: env.commission.userSharePercent,
      getGroupMembers: async (groupId) => {
        const groupBot = zaloPrimaryForGroupData();
        if (!groupBot) throw new Error("Bot chính đang mất kết nối Zalo, thử lại sau ít phút.");
        return groupBot.getGroupMembers(groupId);
      },
      isZaloReady: broadcastReady,
      sendPreview: async (message, image) => {
        if (env.adminZaloUserId === "") {
          throw new InvalidBroadcastError("Chưa cấu hình ADMIN_ZALO_USER_ID nên không biết gửi thử tới đâu.");
        }
        await broadcastService.sendPreview(env.adminZaloUserId, message, image);
      },
      dailyUsage: () => broadcastService.dailyUsage(),
      wake: (delayMs) => {
        if (delayMs && delayMs > 0) setTimeout(wakeBroadcast, delayMs).unref();
        else wakeBroadcast();
      },
    }
  : undefined;

const app = createServer(
  resolver,
  logStore,
  ledgerStore,
  notifyAdmin,
  env.withdrawal.thresholdVnd,
  adminSessionStore,
  {
    taxPercent: env.commission.taxPercent,
    platformFeePercent: env.commission.platformFeePercent,
    userSharePercent: env.commission.userSharePercent,
    maxCommissionRatioPercent: env.commission.maxRatioPercent,
    holdConfig: env.payoutHold,
    preDeductPercent: env.commission.preDeductPercent,
  },
  env.withdrawal.proofDir,
  adminLoginRateLimiter,
  env.dashboard.baseUrl,
  notifyUser,
  notifyZaloGroup,
  env.orderImage.enabled,
  syncZaloGroupMembers,
  syncTiktokOrders,
  env.tips.imageDir,
  catalogService,
  broadcastFeature,
  // 2026-11-17: trang cong khai /tra-hoa-hong dung CHUNG nguon addlivetag voi San pham goi y.
  catalogLookup ? { lookup: catalogLookup } : null,
  env.faviconSet
);

// 2026-12-05 chan doan: uid Zalo KHAC NHAU theo tai khoan nhin (tro li gui toi uid Ad thay -> "Tham số không hợp lệ").
// body {"userId": "<uid theo goc nhin cua Ad>"}. Ad tra uid do (getUserInfo/encryptGlobalID/decryptGlobalID), roi moi
// tro li dang dang nhap tra lai CAC "ID chung" rut ra duoc. CHI DOC, khong gui tin, chay trong chinh process bot (dang
// nhap song song bang script rieng co the bi Zalo da 3003).
app.post("/admin/api/zalo/uid-probe", (req, res) => {
  const cookie = /(?:^|;\s*)admin_session=([^;]+)/.exec(req.headers.cookie ?? "")?.[1];
  if (!adminSessionStore.isValid(cookie ? decodeURIComponent(cookie) : undefined)) {
    res.status(401).json({ ok: false, message: "Chưa đăng nhập: gọi POST /admin/login trước để lấy cookie phiên." });
    return;
  }
  const userId = String(req.body?.userId ?? "").trim();
  if (!/^\d{5,25}$/.test(userId)) {
    res.status(400).json({ ok: false, message: 'Cần "userId" (dãy số) theo góc nhìn của bot chính.' });
    return;
  }
  if (!zaloBot || !zaloBot.isLoggedIn()) {
    res.status(409).json({ ok: false, message: "Bot chính chưa đăng nhập." });
    return;
  }
  const primary = zaloBot;
  (async () => {
    const main = await primary.probeUserIds([userId]);
    const candidates = uidProbeCandidates(main);
    const helpers = [];
    for (const helper of zaloHelperBots) {
      if (!helper.isLoggedIn()) {
        helpers.push({ account: helper.label, ownUid: null, results: [], skipped: "chưa đăng nhập" });
        continue;
      }
      helpers.push(await helper.probeUserIds(candidates.length > 0 ? candidates : [userId]));
    }
    return { ok: true, main, candidates, helpers };
  })().then(
    (body) => res.json(body),
    (err: unknown) => res.status(502).json({ ok: false, message: (err as Error).message })
  );
});

// Goi ban (2026-12-13): quet QR dang nhap Zalo ngay tren web, khong can railway ssh / chep file session len volume.
registerZaloLoginRoutes(app, {
  isAdmin: (req) => {
    const cookie = /(?:^|;\s*)admin_session=([^;]+)/.exec(req.headers.cookie ?? "")?.[1];
    return adminSessionStore.isValid(cookie ? decodeURIComponent(cookie) : undefined);
  },
  accounts: () => zaloLoginAccounts,
});

// Lam moi San pham goi y: moi 30 phut kiem tra, CHI tra san pham da qua 8 gio (moc luu trong DB nen restart
// khong lam tra don dap). Lan dau sau khoi dong 60s de khong chen vao luc bot dang dang nhap. unref() de
// bo hen gio khong giu process song luc shutdown.
const backgroundTimers: NodeJS.Timeout[] = [];
if (catalogService) {
  const runDue = () => void catalogService.refreshDue();
  backgroundTimers.push(setTimeout(runDue, 60_000).unref(), setInterval(runDue, 30 * 60_000).unref());
}
// Vong gui tin hang loat: tick moi 15s (chien dich hen gio toi han, hoac gui tiep sau restart). Lan dau sau 60s de
// bot kip dang nhap Zalo; tick khi bot chua dang nhap chi tra ve, khong danh dau ai that bai.
if (broadcastFeature) {
  backgroundTimers.push(setTimeout(wakeBroadcast, 60_000).unref(), setInterval(wakeBroadcast, 15_000).unref());
}
// Lenh thanh toan doi tac (2026-11-17): moi gio thu tao lenh cho THANG TRUOC - idempotent, nen ngay 1 bot dang tat thi
// lan chay sau tao bu. Chi bao admin khi THAT SU co lenh moi.
const runPartnerPayouts = () => {
  try {
    const created = ledgerStore.partnerPayouts.createMonthlyPayouts(todayVnIso());
    if (created.length > 0) {
      notifyAdmin(formatPartnerPayoutsCreatedNotice(created, env.dashboard.baseUrl)).catch((err: unknown) => {
        console.warn("[partner-payouts] khong bao duoc admin:", (err as Error).message);
      });
    }
  } catch (err) {
    console.warn("[partner-payouts] tao lenh thanh toan doi tac that bai:", (err as Error).message);
  }
};
backgroundTimers.push(setTimeout(runPartnerPayouts, 60_000).unref(), setInterval(runPartnerPayouts, 60 * 60_000).unref());

// 2026-12-07 (chu bot): Ad rot thi tro li cam group NGAY - luc do khong con ai doi uid khach duoc, nen doi SAN uid cua
// moi thanh vien group khach hang sang goc nhin tung tro li khi Ad con song (chi uid moi, theo lo 100), va hoc uid cac
// tai khoan bot theo goc nhin tung con (bot khong tra loi nhau). Xem accountPool.ts.
let zaloUidPrewarmRunning = false;
const runZaloUidPrewarm = async (): Promise<void> => {
  if (!zaloPool || zaloHelperBots.length === 0 || zaloUidPrewarmRunning) return;
  zaloUidPrewarmRunning = true;
  try {
    await zaloPool.learnMemberViews();
    const roster = ledgerStore.listCustomerRosterUserIds();
    for (const helper of zaloHelperBots) {
      const result = await zaloPool.prewarmUidMap(helper, roster);
      if (result.translated > 0 || result.failed > 0) {
        console.log(
          `[zalo] Doi san uid cho ${helper.label}: ${result.translated} moi, ${result.cached} da co, ` +
            `${result.failed} loi (tong ${roster.length} thanh vien group khach hang).`
        );
      }
    }
  } catch (err) {
    console.warn("[zalo] doi san uid that bai:", (err as Error).message);
  } finally {
    zaloUidPrewarmRunning = false;
  }
};
backgroundTimers.push(
  setTimeout(() => void runZaloUidPrewarm(), 60_000).unref(),
  setInterval(() => void runZaloUidPrewarm(), 5 * 60_000).unref()
);
const httpServer = app.listen(env.port, () => {
  console.log(`[http] Core Service dang chay tai http://localhost:${env.port}`);
});

// Khong goi telegramBot.launch() truc tiep: loi mang luc getMe (su co that 11/12/2026) tung lam sap CA process.
// runTelegramBot bat loi, tu khoi dong lai, token sai thi tat rieng Telegram - xem telegram/runner.ts.
const telegramRunner = telegramBot ? runTelegramBot(telegramBot) : null;

if (!env.zaloGroup.enabled) {
  console.warn(
    "[warn] ZALO_GROUP_ENABLED khac true - bo qua khoi dong Zalo Adapter. " +
      "Day la tinh nang tu dong hoa tai khoan Zalo ca nhan (khong chinh thuc), dat true trong .env neu muon bat."
  );
} else {
  zaloPool = new ZaloAccountPool<ZaloGroupBot>({
    store: ledgerStore,
    notifyAdmin: (text) => notifyAdmin(text),
    persistedUids: {
      load: () => {
        try {
          const parsed: unknown = JSON.parse(ledgerStore.getSetting(SETTINGS_KEYS.zaloPoolMemberUids, "[]"));
          return Array.isArray(parsed) ? parsed.filter((uid): uid is string => typeof uid === "string") : [];
        } catch {
          return [];
        }
      },
      save: (uids) => ledgerStore.setSetting(SETTINGS_KEYS.zaloPoolMemberUids, JSON.stringify(uids)),
    },
  });
  const zaloBotOptions: Omit<ZaloGroupBotOptions, "sessionPath" | "qrPath"> = {
    maxLinksPerMessage: env.maxLinksPerMessage,
    promotionsLimit: env.promotionsDisplayLimit,
    ledgerStore,
    dashboardBaseUrl: env.dashboard.baseUrl,
    commissionUserSharePercent: env.commission.userSharePercent,
    commissionTaxPercent: env.commission.taxPercent,
    commissionPlatformFeePercent: env.commission.platformFeePercent,
    withdrawalThresholdVnd: env.withdrawal.thresholdVnd,
    faqService,
    alertThrottle: providerAlertThrottle,
    notifyAdmin,
    // Lenh "ref <ma>" (2026-11-17, doi tac) - logic o core, bot chi gui cau tra loi.
    registerPartnerReferral: (userId, code) =>
      registerReferralByCode(
        { ledgerStore, logStore, defaultUserSharePercent: env.commission.userSharePercent },
        "zalo",
        userId,
        code
      ),
    pool: zaloPool,
  };
  // Thu tu tao = thu tu uu tien trong pool: bot chinh truoc, roi tro li theo thu tu trong ZALO_HELPER_SESSION_PATHS.
  zaloBot = createZaloGroupBot(resolver, {
    ...zaloBotOptions,
    sessionPath: env.zaloGroup.sessionPath,
    qrPath: env.zaloGroup.qrPath,
    role: "primary",
    label: "Bot chính",
  });
  const primaryBot = zaloBot;
  zaloLoginAccounts.push({ label: "Bot chính", qrPath: env.zaloGroup.qrPath, isLoggedIn: () => primaryBot.isLoggedIn() });
  parseHelperSessionPaths(env.zaloGroup.helperSessionPaths, env.zaloGroup.sessionPath).forEach((sessionPath, index) => {
    const helper = createZaloGroupBot(resolver, {
      ...zaloBotOptions,
      sessionPath,
      qrPath: helperQrPath(sessionPath),
      role: "helper",
      label: `Trợ lí ${index + 1}`,
    });
    zaloHelperBots.push(helper);
    zaloLoginAccounts.push({ label: `Trợ lí ${index + 1}`, qrPath: helperQrPath(sessionPath), isLoggedIn: () => helper.isLoggedIn() });
  });
  zaloBot.start().then(
    () => console.log("[zalo] Bot dang chay"),
    (err: unknown) => console.error("[zalo] Khong the khoi dong Zalo Adapter:", err)
  );
  // Tro li khoi dong DOC LAP: loi (session hong, cho quet QR) khong keo bot chinh theo.
  for (const helper of zaloHelperBots) {
    helper.start().then(
      () => console.log(`[zalo] ${helper.label} dang chay`),
      (err: unknown) => console.error(`[zalo] Khong the khoi dong ${helper.label}:`, err)
    );
  }
}

async function shutdown(signal: string): Promise<void> {
  console.log(`\n[shutdown] Nhan ${signal}, dang dong service...`);
  telegramRunner?.stop(signal);
  zaloBot?.stop();
  for (const helper of zaloHelperBots) helper.stop();
  rateLimiter.stop();
  adminLoginRateLimiter.stop();
  faqRateLimiter.stop();
  for (const timer of backgroundTimers) clearTimeout(timer);
  await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  logStore.close();
  ledgerStore.close();
  process.exit(0);
}

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));
