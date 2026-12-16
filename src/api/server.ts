import { registerFaviconRoutes } from "./faviconRoutes.js";
import express, { type Request, type Response, type NextFunction } from "express";
import multer from "multer";
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { computeDashboardStats, parseDashboardRange } from "../core/dashboardStats.js";
import {
  adminShell,
  ORDERS_PAGE_SIZE,
  renderAdminLoginPage,
  renderAdminChangePasswordPage,
  renderOrdersPage,
  renderIndirectOrdersPage,
  renderVideoOrdersPage,
  renderRecordOrdersPage,
  type RecordOrdersTab,
  type TiktokCardState,
  renderReverseConfirmPage,
  renderSettingsPage,
  renderUserCommissionPage,
  renderUsersPage,
  renderWithdrawalsPage,
  WITHDRAWAL_REJECT_REASON_MAX_LENGTH,
  type OrdersFilters,
  type NavBadges,
} from "./adminHtml.js";
import { renderAdminDashboardPage } from "./adminDashboardHtml.js";
import { DEFAULT_ORDERS_DATE_RANGE, parseOrdersDateRange, resolveOrdersDateRange } from "../core/ordersDateRange.js";
import { parseDashboardTab, renderDashboardPage, renderInvalidTokenPage } from "./dashboardHtml.js";
import { renderHandbookPage } from "./handbookHtml.js";
import { registerTipsRoutes } from "./tipsRoutes.js";
import { registerPartnerRoutes } from "./partnerRoutes.js";
import { registerAdminPartnerRoutes } from "./adminPartnerRoutes.js";
import { parseIsoDateParam, safeHttpsUrl } from "./htmlHelpers.js";
import { registerCatalogRoutes } from "./catalogRoutes.js";
import { registerCommissionCheckRoutes, type CommissionCheckFeature } from "./commissionCheckRoutes.js";
import { registerBroadcastRoutes, type BroadcastFeature } from "./broadcastRoutes.js";
import type { CatalogService } from "../core/catalogService.js";
import { isCatalogProductVisible } from "../core/catalog.js";
import { LINKS_PAGE_SIZE, renderLinksPage } from "./adminLinksHtml.js";
import { ADMIN_SESSION_TTL_MS, AdminPasswordChangeError, type AdminSessionStore } from "../core/adminAuth.js";
import { AppError, InvalidShopeeReportError, WithdrawalNotPayableError } from "../core/errors.js";
import { buildWithdrawalPaidNotification } from "../core/withdrawalPaidNotification.js";
import {
  type IndirectCommissionFilters,
  type IndirectCommissionStatus,
  type VideoCommissionFilters,
  type LedgerStore,
} from "../core/ledgerStore.js";
import type { LinkResolverService } from "../core/linkResolverService.js";
import type { CreatedLinkFilters, LogStore } from "../core/logStore.js";
import { MERCHANTS, getMerchantAdminName, type MerchantId } from "../core/merchants.js";
import { formatImportCancellationsAdminNotice, type ImportCancellations } from "../core/importCancellations.js";
import {
  recordSingleOrder,
  type RecordOrderConfig,
  type RecordableOrderStatus,
  type UserOrderSummary,
} from "../core/orderIngest.js";
import type { RateLimiter } from "../core/rateLimiter.js";
import { importShopeeReport, type ShopeeReportImportResult } from "../core/shopeeReportImport.js";
import { AlertThrottle } from "../core/alertThrottle.js";
import { describeRiohubSyncError } from "../core/providers/riohubOrdersSource.js";
import { importTiktokOrders, type RiohubOrderRecord, type TiktokOrderImportResult } from "../core/tiktokOrderImport.js";
import type { CommissionEntry, CommissionStatus, Platform, RequestOutcome } from "../core/types.js";
import type { NotifyUser } from "../core/notification.js";
import { buildOrdersConfirmedNotification } from "../core/orderImage/ordersConfirmedNotification.js";
import { buildWithdrawalReceiptView, renderWithdrawalReceipt } from "../core/orderImage/withdrawalReceipt.js";
import {
  formatGroupReportUpdatedReply,
  formatOrdersConfirmedReply,
  formatPayoutDebtNotice,
  formatWithdrawalCancelledReply,
  formatWithdrawalRejectedReply,
  formatWithdrawalDebtSettledReply,
  formatWithdrawalPaidReply,
  formatWithdrawalRequestedReply,
  GROUP_REPORT_UPDATED_TEMPLATE_DEFAULT,
  ORDERS_CONFIRMED_TEMPLATE_DEFAULT,
  ORDERS_CONFIRMED_CAPTION_TEMPLATE_DEFAULT,
  formatOrdersConfirmedCaption,
  ORDERS_PENDING_NEW_TEMPLATE_DEFAULT,
  formatOrdersPendingNewReply,
  ORDERS_PENDING_NEW_LINE_TEMPLATE_DEFAULT,
  formatOrdersPendingNewLine,
  TIKTOK_ORDERS_CONFIRMED_TEMPLATE_DEFAULT,
  TIKTOK_ORDERS_PENDING_NEW_TEMPLATE_DEFAULT,
  TIKTOK_ORDERS_FOOTER_TEMPLATE_DEFAULT,
  formatTiktokOrdersNotice,
  PAYOUT_DEBT_NOTICE_TEMPLATE_DEFAULT,
  WITHDRAWAL_CANCELLED_TEMPLATE_DEFAULT,
  WITHDRAWAL_REJECTED_TEMPLATE_DEFAULT,
  WITHDRAWAL_PAID_TEMPLATE_DEFAULT,
  WITHDRAWAL_RECEIPT_BRAND_NAME_DEFAULT,
  WITHDRAWAL_RECEIPT_NOTE_DEFAULT,
  WITHDRAWAL_REQUESTED_TEMPLATE_DEFAULT,
} from "../adapters/shared/replyText.js";
import { FIRST_ORDER_SHARE_PERCENT_DEFAULT, SETTINGS_REGISTRY } from "../config/settingsRegistry.js";
import { SETTINGS_KEYS } from "../core/settingsKeys.js";
import { normalizeNewlines } from "../core/textNormalize.js";
import { formatVnDateDdMm, todayVnIso, yesterdayVnDdMm } from "../core/vietnamDate.js";
import { formatVnd } from "../core/money.js";
import { fetchVietQrPng, withdrawalVietQrUrl } from "../core/vietQr.js";

const VALID_PLATFORMS: Platform[] = ["telegram", "zalo", "http"];
/** Tran do dai `url` cua POST /api/v1/resolve (2026-12-09) - link loi van duoc ghi nguyen van vao requests.db. */
const RESOLVE_API_MAX_URL_LENGTH = 2048;

/** HSTS 180 ngay - chi gui khi request den qua HTTPS (trinh duyet bo qua HSTS tren http). */
const HSTS_HEADER = "max-age=15552000";

/**
 * Header bao mat chung (2026-12-09, ra soat bao mat). Railway cham dut TLS o proxy va bao giao thuc goc qua
 * X-Forwarded-Proto; voi "trust proxy" = 1 thi `req.secure` doc dung header do.
 * - http that (X-Forwarded-Proto: http) + GET/HEAD -> 301 sang https. POST khong chuyen (trinh duyet bo body).
 *   Chay local (khong co header) thi khong chuyen.
 * - /d/* (dashboard user - link chua token la chia khoa vi tien): no-store (khong luu tren may dung chung),
 *   noindex (link lo len web khong bi Google giu), va Referrer-Policy TUONG MINH = mac dinh cua trinh duyet moi:
 *   webview Android cu mac dinh "no-referrer-when-downgrade" se gui NGUYEN URL co token sang cf.shopee.vn/YouTube.
 *   KHONG dung "no-referrer": the san pham chuyen sang Shopee, chua biet Shopee co xet Referer khi ghi hoa hong.
 * - Co y KHONG dat X-Frame-Options/frame-ancestors: cookie SameSite=Lax khong di vao iframe khac trang nen trang
 *   admin bi nhung chi ra man dang nhap; dat DENY con lam hong cach xem giao dien 390px bang iframe khi phat trien.
 */
function securityHeaders(req: Request, res: Response, next: NextFunction): void {
  if (req.headers["x-forwarded-proto"] === "http" && (req.method === "GET" || req.method === "HEAD")) {
    const host = req.get("host");
    if (host) {
      res.redirect(301, `https://${host}${req.originalUrl}`);
      return;
    }
  }
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.secure) res.setHeader("Strict-Transport-Security", HSTS_HEADER);
  if (req.path.startsWith("/d/")) {
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  } else if (req.path === "/admin" || req.path.startsWith("/admin/") || req.path === "/doi-tac" || req.path.startsWith("/doi-tac/")) {
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
  }
  next();
}
const VALID_MERCHANTS: MerchantId[] = MERCHANTS.map((m) => m.id);
const VALID_STATUSES: CommissionStatus[] = ["pending", "confirmed", "paid", "reversed"];
const ADMIN_SESSION_COOKIE = "admin_session";

/**
 * Doc bo loc trang thai tu query /admin/orders. Form dung checkbox nen Express tra ve string khi tick
 * 1 o va MANG khi tick nhieu o - phai nhan ca 2 dang. Gia tri la/trung lap bi loai bo (query do nguoi
 * dung go tay), mang rong = khong loc.
 */
function parseStatusFilter(raw: unknown): CommissionStatus[] {
  const values = Array.isArray(raw) ? raw : [raw];
  const valid = values.filter(
    (v): v is CommissionStatus => typeof v === "string" && VALID_STATUSES.includes(v as CommissionStatus)
  );
  return [...new Set(valid)];
}

/** So trang tu query: chi nhan so nguyen duong, moi gia tri khac (rac, 0, am, so le) ve trang 1. */
function parsePageParam(raw: unknown): number {
  if (typeof raw !== "string") return 1;
  const page = Number(raw);
  return Number.isInteger(page) && page >= 1 ? page : 1;
}

/** Doc tay tu header Cookie - khong them dependency cookie-parser chi de doc 1 cookie. */
function parseCookies(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key) result[key] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return result;
}

// 5MB la du rong rai cho file CSV doi soat hang tuan (vai tram dong), khong can lon hon.
const csvUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

// 5MB du cho 1 anh chup man hinh chuyen khoan. Chi nhan image/* - fileFilter goi next(err) neu sai
// loai, roi loi nay roi xuong error handler chung o cuoi file (giong cach csvUpload dang xu ly).
const proofUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!file.mimetype.startsWith("image/")) {
      cb(new Error("File dinh kem phai la anh (jpg/png/webp...)."));
      return;
    }
    cb(null, true);
  },
});

/**
 * Thu muc chua CSS da build cua khu /admin (src/api/styles/admin.css -> public/admin.css).
 *
 * Duong dan tinh theo cwd, giong cach `./data/...` cua env.ts - app luon duoc chay tu goc repo
 * (`npm run dev`, `npm start`, va Railway cung dat cwd o goc). KHONG tinh theo import.meta.url vi
 * ban TS chay tai src/api/ con ban build chay tai dist/api/, hai cho cach `public/` khac nhau.
 *
 * File nay la san pham build nen KHONG co trong git (xem .gitignore) - thieu no thi moi trang
 * /admin hien ra tran trui, vi vay co canh bao luc khoi dong trong createServer().
 */
const adminAssetsDir = resolve(process.cwd(), "public");

/** Khoa (platform, userId) de doi chieu user giua cac danh sach thong bao sau import. */
function notifyUserKey(platform: Platform, userId: string): string {
  return `${platform}:${userId}`;
}

/** Phan cua ket qua dong bo don (Shopee hoac TikTok) can de gui thong bao cho user - xem notifyImportOutcomes. */
interface ImportOutcomesToNotify {
  debtsByUser: Array<{ platform: Platform; userId: string; orderId: string; amount: number }>;
  cancelledWithdrawals: Array<{ platform: Platform; userId: string; withdrawalId: string; amount: number; orderId: string }>;
  cancellations: ImportCancellations;
}

export function createServer(
  resolver: LinkResolverService,
  logStore: LogStore,
  ledgerStore: LedgerStore,
  notifyAdmin: (message: string) => Promise<void>,
  withdrawalThresholdVnd: number,
  adminSessionStore: AdminSessionStore,
  orderConfig: RecordOrderConfig,
  withdrawalProofDir: string,
  adminLoginRateLimiter: RateLimiter,
  dashboardBaseUrl: string,
  notifyUser: NotifyUser,
  /**
   * Gui 1 tin nhan vao 1 GROUP Zalo (2026-09-11) - khac notifyUser (DM cho 1 user cuoi). Do index.ts
   * truyen vao, tro vao ZaloGroupBot.sendGroupMessage(). undefined khi ZALO_GROUP_ENABLED=false (hoac
   * trong test khong quan tam) - route import bao cao bo qua buoc thong bao group, khong loi.
   */
  notifyZaloGroup?: (groupId: string, message: string) => Promise<void>,
  /**
   * Co ORDER_IMAGE_ENABLED (2026-10-05). Tat thi 2 nhanh bao don confirmed quay ve gui tin van
   * ban thuan nhu truoc. Mac dinh true de cac cho goi cu (test) khong phai sua.
   */
  orderImageEnabled = true,
  /**
   * Lay danh sach thanh vien cua 1 group Zalo vua duoc admin tick (2026-10-09) - do index.ts truyen
   * vao, tro vao ZaloGroupBot.syncGroupMembers(). undefined khi ZALO_GROUP_ENABLED=false: luc do
   * khong co bot nao de hoi, roster se duoc dong bo o lan dang nhap ke tiep.
   */
  syncZaloGroupMembers?: (groupId: string) => Promise<void>,
  /**
   * Keo toan bo don TikTok tu RioHub (2026-10-11). undefined khi TikTok tat/thieu cau hinh: luc do the
   * "Dong bo don TikTok" khong hien va route tra 404 - duong TikTok TRO HOAN TOAN (spec 6, chot 3).
   */
  syncTiktokOrders?: () => Promise<RiohubOrderRecord[]>,
  /**
   * Thu muc luu anh cua Tips (2026-10-14, env TIPS_IMAGE_DIR). Tham so CUOI co mac dinh de cac cho goi cu
   * (test) khong phai sua.
   */
  tipsImageDir = "./data/tips-images",
  /**
   * San pham goi y (2026-11-04). null khi tra hoa hong (addlivetag) tat: luc do trang admin bao can bat va
   * dashboard user KHONG co khoi nay. Tham so CUOI co mac dinh de cac cho goi cu (test) khong phai sua.
   */
  catalogService: CatalogService | null = null,
  /**
   * Gui tin hang loat qua Zalo DM (2026-11-16, /admin/thong-bao). undefined khi Zalo adapter tat: trang bao can
   * bat, route POST tra 409. Tham so CUOI co mac dinh de cac cho goi cu (test) khong phai sua.
   */
  broadcastFeature: BroadcastFeature | undefined = undefined,
  /**
   * Trang cong khai /tra-hoa-hong (2026-11-17). null khi tra hoa hong (addlivetag) tat: trang van mo nhung an
   * form, POST tra 503. Tham so CUOI co mac dinh de cac cho goi cu (test) khong phai sua.
   */
  commissionCheckFeature: CommissionCheckFeature | null = null,
  /**
   * Bo favicon cua instance (2026-12-09, env FAVICON_SET, vd "shop-a"). Rong = bo mac dinh. Tham so CUOI co
   * mac dinh de cac cho goi cu (test) khong phai sua.
   */
  faviconSet = ""
) {
  const app = express();
  // Can de doc dung IP that cua client tu header X-Forwarded-For - Railway (va da so PaaS) dat app
  // sau 1 reverse proxy, khong bat cai nay thi req.ip luon la IP noi bo cua proxy, rate limit theo
  // IP se vo nghia (moi client bi gop chung 1 "IP").
  //
  // BAO MAT (2026-09-13): dat = SO HOP proxy (1 = chi Railway proxy), KHONG dat = true. Voi "true"
  // Express tin TOAN BO chuoi X-Forwarded-For va lay entry TRAI NHAT lam req.ip - ma entry do do
  // CLIENT tu dat, nen ke tan cong doi header moi request de vuot rate-limit login (da chung minh:
  // 50 lan doan mat khau, 0 lan bi chan). Voi "1", Express chi tin 1 hop cuoi (Railway proxy) va
  // dung dung IP client ma proxy that ghi lai, bo qua header gia cua client. Neu sau nay dat them
  // proxy phia truoc (vd Cloudflare -> Railway = 2 hop), tang so nay len cho khop so tang proxy.
  app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use(securityHeaders);
  app.use(express.json());
  app.use(express.urlencoded({ extended: false }));

  function requireAdminAuth(req: Request, res: Response, next: NextFunction): void {
    const cookies = parseCookies(req.headers.cookie);
    if (!adminSessionStore.isValid(cookies[ADMIN_SESSION_COOKIE])) {
      res.redirect(303, "/admin/login");
      return;
    }
    next();
  }

  /** Chi hoi "da dang nhap admin chua" - dung cho route JSON can tra 401 thay vi redirect. */
  const isAdminSession = (req: Request): boolean =>
    adminSessionStore.isValid(parseCookies(req.headers.cookie)[ADMIN_SESSION_COOKIE]);

  /**
   * Badge "co bao nhieu yeu cau rut dang cho" tren muc nav cua MOI trang /admin (2026-10-04).
   *
   * Doc lai o tung request chu khong cache: day la con so duy nhat trong nav mang nghia "co viec
   * phai lam ngay", hien so cu la te hon khong hien. Truy van dem tren bang nho (withdrawal_requests
   * dang cho) nen chi phi khong dang ke.
   */
  /** Badge menu admin: yeu cau rut dang cho + lenh thanh toan doi tac dang cho chuyen (2026-11-17). */
  function navPendingWithdrawals(): NavBadges {
    return {
      withdrawals: ledgerStore.listPendingWithdrawals().length,
      partnerPayouts: ledgerStore.partnerPayouts.countPending(),
    };
  }

  /**
   * CSS cua khu /admin, sinh boi `npm run build:css` tu src/api/styles/admin.css.
   *
   * Cache DAI + immutable an toan vi duong dan trong HTML mang "van" theo mtime cua file (xem
   * adminAssets.ts): deploy moi -> URL moi -> trinh duyet tai lai. Khong co van thi sau moi lan
   * deploy admin se dung CSS cu cho den khi cache het han.
   * File NAY la san pham build nen khong co trong git - thieu no thi moi trang /admin hien ra tran
   * trui. Vi vay co canh bao luc khoi dong ben duoi, va `npm run build`/`npm run dev` da chay
   * build:css truoc.
   */
  if (!existsSync(join(adminAssetsDir, "admin.css"))) {
    console.warn(
      `[admin] Khong thay ${join(adminAssetsDir, "admin.css")} - cac trang /admin se hien ra tran trui. ` +
        `Chay "npm run build:css" de sinh lai.`
    );
  }
  app.use("/admin/assets", express.static(adminAssetsDir, { fallthrough: false, maxAge: "1y", immutable: true }));

  registerFaviconRoutes(app, faviconSet);

  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  // T3.2: rut gon link an_redir tu build (ShopeeAffiliateProvider). QUAN TRONG: PHAI la 302
  // redirect THAT sang target_url (res.redirect), KHONG duoc fetch/proxy noi dung trang dich roi
  // tra ve - proxy se lam mat toan bo cookie/uls_trackid Shopee tu sinh phia ho khi trinh duyet
  // that cua user tu nhay tiep, pha tracking hoa hong. Code khong ton tai -> 404 HTML don gian,
  // khong redirect ve dau (tranh open-redirect toi 1 URL mac dinh khong ro rang).
  app.get("/s/:code", (req: Request, res: Response) => {
    const targetUrl = logStore.resolveShortLink(req.params.code);
    if (!targetUrl) {
      res.status(404).type("html").send("Không tìm thấy link.");
      return;
    }
    res.redirect(302, targetUrl);
  });

  // T1.1 acceptance: POST link Shopee hop le -> short link; link khong hop le -> loi ro rang, khong crash.
  //
  // BAO MAT (2026-12-09, ra soat): BAT BUOC phien admin (JSON 401). Khong tinh nang nao cua bot goi endpoint nay, ma
  // de cong khai thi ai cung (1) gia danh `platform: "zalo", userId: <uid bat ky>`; (2) ghi link loi toi ~100KB/lan vao
  // requests.db - do that ~288MB/ngay moi IP, volume 5GB CHUNG voi ledger.db (o day = hong ca duong tien); (3) luu
  // link `javascript:` ma /admin/links ve thanh href; (4) dot han muc addlivetag. Chan TRUOC rate limit/log.
  app.post("/api/v1/resolve", async (req: Request, res: Response) => {
    if (!isAdminSession(req)) {
      res.status(401).json({
        success: false,
        error: { code: "UNAUTHORIZED", message: "Chua dang nhap: goi POST /admin/login truoc de lay cookie phien." },
      });
      return;
    }
    const { url, platform, userId } = req.body ?? {};

    if (typeof url !== "string" || url.trim() === "") {
      res.status(400).json({ success: false, error: { code: "INVALID_LINK", message: "Thieu truong 'url'." } });
      return;
    }
    // Link Shopee that dai nhat da gap ~860 ky tu (link "Chia se" kem query, xem luong-tao-link.md).
    if (url.length > RESOLVE_API_MAX_URL_LENGTH) {
      res.status(400).json({
        success: false,
        error: { code: "INVALID_LINK", message: `Link qua dai (toi da ${RESOLVE_API_MAX_URL_LENGTH} ky tu).` },
      });
      return;
    }
    const resolvedPlatform: Platform =
      typeof platform === "string" && VALID_PLATFORMS.includes(platform as Platform)
        ? (platform as Platform)
        : "http";
    const resolvedUserId = typeof userId === "string" && userId.trim() !== "" ? userId : "anonymous";

    // BAO MAT (2026-09-13): rate-limit theo IP that (req.ip, dung sau khi "trust proxy" da dat dung
    // so hop) chu KHONG theo userId - userId o endpoint HTTP nay do client tu gui trong body nen
    // xoay vong duoc de vuot rate-limit (da chung minh: 40 request userId khac nhau deu qua du gioi
    // han 10). Telegram/Zalo van rate-limit theo userId that cua ho (khong truyen rateLimitKey).
    try {
      const result = await resolver.resolve({
        url,
        platform: resolvedPlatform,
        userId: resolvedUserId,
        rateLimitKey: `http-ip:${req.ip ?? "unknown"}`,
        // Endpoint HTTP khong co khai niem group/DM - xem LinkSourceContext.
        sourceContext: "api",
      });
      res.status(200).json({ success: true, data: result });
    } catch (err) {
      if (err instanceof AppError) {
        res.status(422).json({ success: false, error: { code: err.code, message: err.userMessage } });
        return;
      }
      res.status(500).json({
        success: false,
        error: { code: "INTERNAL_ERROR", message: "Loi khong xac dinh, vui long thu lai sau." },
      });
    }
  });

  // T1.4 acceptance: query lai lich su theo ngay/platform/merchant.
  // BAO MAT (2026-09-13): bat buoc dang nhap admin - log chua userId (Telegram/Zalo), link san
  // pham user da gui (originalUrl), subId, affiliateUrl. Truoc day route nay mo cong khai, bat ky
  // ai biet domain deu tai ve toan bo lich su request cua moi user (da chung minh: HTTP 200, 40
  // entries khong can cookie). Day la du lieu hanh vi/danh tinh, phai sau requireAdminAuth.
  app.get("/api/v1/logs", requireAdminAuth, (req: Request, res: Response) => {
    const from = typeof req.query.from === "string" ? req.query.from : undefined;
    const to = typeof req.query.to === "string" ? req.query.to : undefined;
    const platform =
      typeof req.query.platform === "string" && VALID_PLATFORMS.includes(req.query.platform as Platform)
        ? (req.query.platform as Platform)
        : undefined;
    const merchant =
      typeof req.query.merchant === "string" && VALID_MERCHANTS.includes(req.query.merchant as MerchantId)
        ? (req.query.merchant as MerchantId)
        : undefined;

    if (!from || !to) {
      res.status(400).json({
        success: false,
        error: { code: "INVALID_QUERY", message: "Can query param 'from' va 'to' (YYYY-MM-DD)." },
      });
      return;
    }

    const entries = logStore.queryByDateRange(from, to, platform, merchant);
    res.status(200).json({ success: true, data: entries });
  });

  // T2.3: dashboard ca nhan xem theo token. Token sai/khong ton tai -> 404 HTML, khong lo user khac.
  // So tay hoan tien - trang CONG KHAI (khong requireAdminAuth, khong can token): bot gui link
  // tran nay vao group Zalo cho user moi, ho chua tung dang nhap gi ca. Thay cho file Google Docs
  // cu (2026-09-28) - moi con so tren trang doc LIVE tai day tu settings/env, nen admin doi % o
  // /admin/settings la trang doi ngay, khong can sua tai lieu tay va khong can restart.
  app.get("/so-tay", (_req: Request, res: Response) => {
    res.type("html").send(
      renderHandbookPage({
        userSharePercent: ledgerStore.getUserSharePercent(orderConfig.userSharePercent),
        taxPercent: orderConfig.taxPercent,
        platformFeePercent: orderConfig.platformFeePercent,
        withdrawalThresholdVnd: ledgerStore.getWithdrawalThresholdVnd(withdrawalThresholdVnd),
        payoutHoldThresholdVnd: ledgerStore.getPayoutHoldThresholdVnd(orderConfig.holdConfig.thresholdVnd),
        payoutHoldDays: ledgerStore.getPayoutHoldDays(orderConfig.holdConfig.holdDays),
      })
    );
  });

  /**
   * San pham goi y user thay duoc. Rong khi tinh nang tat (catalogService null) DU DB con san pham cu - cung
   * dieu kien voi trang admin, de bat/tat COMMISSION_LOOKUP_ENABLED la bat/tat ca tinh nang mot luc.
   * PHAI truyen o CA HAI cho goi renderDashboardPage (bai hoc hasTips).
   */
  const visibleCatalogProducts = () =>
    catalogService ? ledgerStore.listCatalogProducts().filter(isCatalogProductVisible) : [];

  /**
   * Phan du lieu dashboard dung CHUNG cho GET /d/:token va nhanh loi cua POST /withdraw (2026-11-15) - them field moi
   * thi them o DAY, khong phai nho sua ca 2 cho goi (bai hoc hasTips/catalogProducts).
   * So tay trong tab "Huong dan" dung % RIENG con han hom nay cua chinh user (cung cach FAQ trong DM); /so-tay cong
   * khai van la % chung.
   */
  const dashboardCommon = (platform: Platform, userId: string) => {
    const generalPercent = ledgerStore.getUserSharePercent(orderConfig.userSharePercent);
    return {
      thresholdVnd: ledgerStore.getWithdrawalThresholdVnd(withdrawalThresholdVnd),
      displayName: ledgerStore.getDisplayName(platform, userId),
      hasTips: ledgerStore.countActiveTips() > 0,
      catalogProducts: visibleCatalogProducts(),
      withdrawals: ledgerStore.listUserWithdrawals(platform, userId),
      savedBankAccount: ledgerStore.getSavedBankAccount(platform, userId),
      // Dong 🎁 tab Vi (2026-11-17): null khi khong co doi tac con hieu luc HOAC user co % rieng con han.
      partnerBonus: ledgerStore.getActivePartnerBonusFor(platform, userId),
      guideVideoUrl: ledgerStore.getSetting(SETTINGS_KEYS.orderGuideVideoUrl, ""),
      handbook: {
        userSharePercent: ledgerStore.getUserSharePercentFor(platform, userId, generalPercent),
        taxPercent: orderConfig.taxPercent,
        platformFeePercent: orderConfig.platformFeePercent,
        withdrawalThresholdVnd: ledgerStore.getWithdrawalThresholdVnd(withdrawalThresholdVnd),
        payoutHoldThresholdVnd: ledgerStore.getPayoutHoldThresholdVnd(orderConfig.holdConfig.thresholdVnd),
        payoutHoldDays: ledgerStore.getPayoutHoldDays(orderConfig.holdConfig.holdDays),
      },
    };
  };

  app.get("/d/:token", (req: Request, res: Response) => {
    const identity = ledgerStore.getUserByToken(req.params.token);
    if (!identity) {
      res.status(404).type("html").send(renderInvalidTokenPage());
      return;
    }

    const summary = ledgerStore.getUserSummary(identity.platform, identity.userId);
    const pendingWithdrawal = ledgerStore.getPendingWithdrawal(identity.platform, identity.userId);
    // ?tru-no=<id> do POST /withdraw gan vao khi yeu cau vua duoc tu dong xac nhan de tru no. Phai
    // kiem tra yeu cau thuoc DUNG user nay (query string ai cung go tay duoc) va dung la loai tu dong.
    const settledId = typeof req.query["tru-no"] === "string" ? req.query["tru-no"] : null;
    const settledCandidate = settledId ? ledgerStore.getWithdrawalById(settledId) : null;
    const settledWithdrawal =
      settledCandidate &&
      settledCandidate.platform === identity.platform &&
      settledCandidate.userId === identity.userId &&
      settledCandidate.status === "paid" &&
      settledCandidate.amount === 0 &&
      settledCandidate.debtApplied > 0
        ? settledCandidate
        : null;
    res.type("html").send(
      renderDashboardPage({
        ...summary,
        ...dashboardCommon(identity.platform, identity.userId),
        pendingWithdrawal,
        settledWithdrawal,
        token: req.params.token,
        platform: identity.platform,
        userId: identity.userId,
        activeTab: parseDashboardTab(req.query.tab),
      })
    );
  });

  // Xem lai anh bang chung da chuyen khoan cua CHINH MINH - khong dung requireAdminAuth (day la trang cong khai qua
  // token), nen phai tu kiem tra filename thuoc ve 1 yeu cau rut cua dung user nay truoc khi tra file, tranh 1 user
  // xem duoc anh chuyen khoan cua user khac neu doan/thu ten file. (2026-11-15) Kiem theo YEU CAU RUT chu khong theo
  // entry nua: link anh gio nam o tab "Lich su Rut", ke ca yeu cau tu tru no / don da bi huy ve sau.
  app.get("/d/:token/withdrawal-proofs/:filename", (req: Request, res: Response) => {
    const identity = ledgerStore.getUserByToken(req.params.token);
    if (!identity) {
      res.status(404).type("html").send(renderInvalidTokenPage());
      return;
    }
    const owned = ledgerStore
      .listUserWithdrawals(identity.platform, identity.userId)
      .some((w) => w.proofImagePath !== null && w.proofImagePath === req.params.filename);
    if (!owned) {
      res.status(404).type("html").send("Không tìm thấy ảnh.");
      return;
    }
    res.sendFile(resolve(withdrawalProofDir, basename(req.params.filename)), (err) => {
      if (err) res.status(404).type("html").send("Không tìm thấy ảnh.");
    });
  });

  // T2.4: gui yeu cau rut toan bo so du kha dung. Loi (chua du nguong / da co yeu cau cho) ->
  // render lai dashboard kem errorMessage thay vi tra JSON, vi day la 1 form HTML thuan.
  app.post("/d/:token/withdraw", async (req: Request, res: Response) => {
    const identity = ledgerStore.getUserByToken(req.params.token);
    if (!identity) {
      res.status(404).type("html").send(renderInvalidTokenPage());
      return;
    }

    try {
      // (2026-11-15) Tai khoan nhan tien luu san: chon "Tai khoan da luu" thi server TU DOC tai khoan da luu (khong tin
      // gia tri client gui); chua co tai khoan da luu -> 3 truong rong -> MissingBankInfoError nhu cu.
      const field = (name: string): string => (typeof req.body?.[name] === "string" ? req.body[name] : "");
      const useSaved = field("accountChoice") === "saved";
      const saved = useSaved ? ledgerStore.getSavedBankAccount(identity.platform, identity.userId) : null;
      const bankInfo = useSaved
        ? {
            bankName: saved?.bankName ?? "",
            bankAccountNumber: saved?.bankAccountNumber ?? "",
            bankAccountHolder: saved?.bankAccountHolder ?? "",
          }
        : {
            bankName: field("bankName"),
            bankAccountNumber: field("bankAccountNumber"),
            bankAccountHolder: field("bankAccountHolder"),
          };
      const currentThresholdVnd = ledgerStore.getWithdrawalThresholdVnd(withdrawalThresholdVnd);
      const withdrawal = ledgerStore.requestWithdrawal(
        identity.platform,
        identity.userId,
        currentThresholdVnd,
        bankInfo
      );
      // Tick "Luu tai khoan nay cho lan sau" -> ghi de tai khoan da luu, CHI sau khi yeu cau thanh cong (ke ca nhanh
      // tu tru no). Yeu cau that bai thi khong luu gi.
      if (!useSaved && field("saveAccount") === "1") {
        ledgerStore.saveBankAccount(identity.platform, identity.userId, bankInfo);
      }
      const requestedVnd = withdrawal.amount + withdrawal.debtApplied;

      // Mo hinh no 2026-10-08: so rut <= no -> requestWithdrawal() da TU DONG xac nhan (khong co
      // dong nao phai chuyen). KHONG bao admin "yeu cau rut moi" - khong co viec gi cho admin lam,
      // bao ra thi admin vao /admin/withdrawals tim mot yeu cau khong ton tai trong tab dang cho.
      if (withdrawal.status === "paid") {
        notifyUser(identity.platform, identity.userId, {
          text: formatWithdrawalDebtSettledReply({
            debtAppliedVnd: withdrawal.debtApplied,
            debtRemainingVnd: ledgerStore.getOutstandingDebtTotal(identity.platform, identity.userId),
            dashboardUrl: `${dashboardBaseUrl}/d/${req.params.token}`,
          }),
        }).catch((notifyErr) => {
          console.warn("[user-notify] gui thong bao tu dong tru no that bai:", notifyErr);
        });
        res.redirect(303, `/d/${req.params.token}?tru-no=${encodeURIComponent(withdrawal.id)}`);
        return;
      }

      // Best-effort: loi gui thong bao khong duoc lam fail response, yeu cau rut tien da luu DB roi.
      // Kem ten hien thi (2026-10-25, yeu cau chu bot: chi co uid thi khong biet la ai) nhung VAN giu
      // platform/userId - 2 user co the trung ten. Chua co ho so/ten rong -> dang cu, chi uid.
      const userKey = `${identity.platform}/${identity.userId}`;
      const displayName = ledgerStore.getDisplayName(identity.platform, identity.userId)?.trim();
      const userLabel = displayName ? `${displayName} (${userKey})` : userKey;
      notifyAdmin(
        withdrawal.debtApplied > 0
          ? `💸 Yêu cầu rút tiền mới: ${userLabel} - rút ${formatVnd(requestedVnd)}, trừ nợ ${formatVnd(withdrawal.debtApplied)}, cần chuyển ${formatVnd(withdrawal.amount)}`
          : `💸 Yêu cầu rút tiền mới: ${userLabel} - ${formatVnd(withdrawal.amount)}`
      ).catch((notifyErr) => {
        console.warn("[admin-notify] gui thong bao yeu cau rut tien that bai:", notifyErr);
      });
      const withdrawalRequestedTemplate = ledgerStore.getWithdrawalRequestedTemplate(
        WITHDRAWAL_REQUESTED_TEMPLATE_DEFAULT
      );
      notifyUser(identity.platform, identity.userId, {
        text: formatWithdrawalRequestedReply(withdrawalRequestedTemplate, requestedVnd, {
          debtAppliedVnd: withdrawal.debtApplied,
          transferVnd: withdrawal.amount,
        }),
      }).catch((notifyErr) => {
          console.warn("[user-notify] gui thong bao xac nhan yeu cau rut tien that bai:", notifyErr);
        }
      );
      res.redirect(303, `/d/${req.params.token}`);
    } catch (err) {
      const summary = ledgerStore.getUserSummary(identity.platform, identity.userId);
      const pendingWithdrawal = ledgerStore.getPendingWithdrawal(identity.platform, identity.userId);
      const errorMessage = err instanceof AppError ? err.userMessage : "Loi khong xac dinh, vui long thu lai sau.";
      // Loi hien o tab Vi (mac dinh) - noi user vua bam rut.
      res.status(422).type("html").send(
        renderDashboardPage({
          ...summary,
          ...dashboardCommon(identity.platform, identity.userId),
          pendingWithdrawal,
          token: req.params.token,
          platform: identity.platform,
          userId: identity.userId,
          errorMessage,
        })
      );
    }
  });

  // --- Admin ("/admin/*"): xem yeu cau rut tien / user / don hang, dang nhap 1 tai khoan mac
  // dinh (ADMIN_PASSWORD trong env). Khong co form tao/sua don hang - viec do van qua CSV/CLI
  // (ledgerAdmin.ts), xem quy-trinh-van-hanh-cashback.md.

  app.get("/admin/login", (req: Request, res: Response) => {
    const changed = req.query["doi-mat-khau"] === "ok";
    res
      .type("html")
      .send(
        renderAdminLoginPage(
          undefined,
          changed ? "Đã đổi mật khẩu. Hãy đăng nhập lại bằng mật khẩu mới." : undefined
        )
      );
  });

  // Rui ro so 1 (rui-ro-can-giai-quyet.md): chan brute-force ADMIN_PASSWORD - toi da
  // ADMIN_LOGIN_RATE_LIMIT_MAX_REQUESTS lan thu (mac dinh 5) MOI IP trong 1 khoang thoi gian (mac
  // dinh 15 phut), tinh CA lan dung lan sai (don gian, khop voi RateLimiter san co - admin dang
  // nhap that hiem khi can hon vai lan). Key theo req.ip (can "trust proxy" o tren de dung voi
  // client that phia sau reverse proxy cua Railway).
  app.post("/admin/login", (req: Request, res: Response) => {
    const rateCheck = adminLoginRateLimiter.checkAndRecord(req.ip ?? "unknown");
    if (!rateCheck.allowed) {
      res
        .status(429)
        .type("html")
        .send(
          renderAdminLoginPage(
            `Thử sai quá nhiều lần, vui lòng đợi ${Math.ceil(rateCheck.retryAfterSeconds / 60)} phút rồi thử lại.`
          )
        );
      return;
    }

    const password = typeof req.body?.password === "string" ? req.body.password : "";
    const token = adminSessionStore.login(password);
    if (!token) {
      res.status(401).type("html").send(renderAdminLoginPage("Sai mật khẩu."));
      return;
    }
    // Cookie het han sau ADMIN_SESSION_TTL_MS = 7 ngay (cung han voi phien o server) - truoc day la cookie tam, dong trinh duyet la mat.
    // Secure khi request den qua HTTPS (2026-12-09) - chay local qua http van dang nhap duoc.
    res.cookie(ADMIN_SESSION_COOKIE, token, { httpOnly: true, sameSite: "lax", secure: req.secure, maxAge: ADMIN_SESSION_TTL_MS });
    res.redirect(303, "/admin");
  });

  // Doi mat khau admin (2026-11-01) ngay o man dang nhap - KHONG nam sau requireAdminAuth (nguoi doi
  // co the chua dang nhap), nen o "mat khau hien tai" chinh la lop bao ve: dung CHUNG
  // adminLoginRateLimiter voi /admin/login (cung key IP) - limiter rieng se nhan doi so lan doan mat
  // khau moi IP duoc thu. Thanh cong thi moi phien dang mo bi dang xuat (xem AdminSessionStore).
  app.get("/admin/change-password", (_req: Request, res: Response) => {
    res.type("html").send(renderAdminChangePasswordPage());
  });

  app.post("/admin/change-password", (req: Request, res: Response) => {
    const rateCheck = adminLoginRateLimiter.checkAndRecord(req.ip ?? "unknown");
    if (!rateCheck.allowed) {
      res
        .status(429)
        .type("html")
        .send(
          renderAdminChangePasswordPage(
            `Thử sai quá nhiều lần, vui lòng đợi ${Math.ceil(rateCheck.retryAfterSeconds / 60)} phút rồi thử lại.`
          )
        );
      return;
    }

    const field = (name: string): string => (typeof req.body?.[name] === "string" ? req.body[name] : "");
    try {
      adminSessionStore.changePassword(field("currentPassword"), field("newPassword"), field("confirmPassword"));
    } catch (err) {
      if (err instanceof AdminPasswordChangeError) {
        res
          .status(err.wrongCurrentPassword ? 401 : 422)
          .type("html")
          .send(renderAdminChangePasswordPage(err.userMessage));
        return;
      }
      throw err;
    }
    res.clearCookie(ADMIN_SESSION_COOKIE);
    res.redirect(303, "/admin/login?doi-mat-khau=ok");
  });

  app.post("/admin/logout", (req: Request, res: Response) => {
    const cookies = parseCookies(req.headers.cookie);
    adminSessionStore.logout(cookies[ADMIN_SESSION_COOKIE]);
    res.clearCookie(ADMIN_SESSION_COOKIE);
    res.redirect(303, "/admin/login");
  });

  app.get("/admin", requireAdminAuth, (_req: Request, res: Response) => {
    res.redirect(303, "/admin/dashboard");
  });

  /**
   * Trang tong quan (2026-10-01). Khac cac trang /admin con lai o cho: renderDashboardPage() tra ve
   * PHAN THAN, server tu boc adminShell - de adminDashboardHtml.ts khong phai import nguoc lai
   * adminHtml.ts (adminHtml.ts da import dashboardStyles() tu do, boc 2 chieu se thanh vong tron).
   */
  app.get("/admin/dashboard", requireAdminAuth, (req: Request, res: Response) => {
    const range = parseDashboardRange(req.query.range);
    const stats = computeDashboardStats(ledgerStore, logStore, range);
    res.type("html").send(adminShell("dashboard", "Tổng quan", renderAdminDashboardPage(stats), navPendingWithdrawals()));
  });

  app.get("/admin/withdrawals", requireAdminAuth, (req: Request, res: Response) => {
    res.type("html").send(
      withdrawalsPage()
    );
  });

  /**
   * Anh QR chuyen khoan dang PNG (2026-11-03). img.vietqr.io gio chi tra SVG (`.png` bi 301 sang
   * `.svg`) ma dien thoai luu SVG ve thi khong mo duoc - server tai SVG roi doi sang PNG.
   * `private, no-store`: anh in so tai khoan + ten chu TK cua khach, khong de proxy/trinh duyet giu lai.
   */
  app.get("/admin/withdrawals/:id/qr.png", requireAdminAuth, async (req: Request, res: Response) => {
    const withdrawal = ledgerStore.getWithdrawalById(String(req.params.id));
    const svgUrl = withdrawal ? withdrawalVietQrUrl(withdrawal) : null;
    if (!withdrawal || !svgUrl) {
      res.status(404).type("text").send("Không có mã QR cho yêu cầu này.");
      return;
    }
    const png = await fetchVietQrPng(svgUrl);
    if (!png) {
      res.status(502).type("text").send("Không tải được mã QR từ VietQR, vui lòng thử lại sau.");
      return;
    }
    res
      .set("Cache-Control", "private, no-store")
      .set("Content-Disposition", `inline; filename="qr-rut-tien-${withdrawal.id.replace(/[^\w-]/g, "")}.png"`)
      .type("png")
      .send(png);
  });

  /**
   * Ve "Phieu xac nhan chi tra" cho 1 yeu cau DANG CHO (2026-11-28). Khong bao gio nem loi: ve hong thi
   * tra null va route gui chi chu nhu truoc - tin bao tien khong duoc mat vi anh.
   */
  async function renderReceiptFor(withdrawalId: string): Promise<Buffer | null> {
    const withdrawal = ledgerStore.getWithdrawalById(withdrawalId);
    if (!withdrawal || withdrawal.status !== "requested") return null;
    try {
      const view = buildWithdrawalReceiptView({
        withdrawal,
        paidAt: new Date(),
        brandName: ledgerStore.getSetting(SETTINGS_KEYS.withdrawalReceiptBrandName, WITHDRAWAL_RECEIPT_BRAND_NAME_DEFAULT),
        note: ledgerStore.getSetting(SETTINGS_KEYS.withdrawalReceiptNote, WITHDRAWAL_RECEIPT_NOTE_DEFAULT),
      });
      return (await renderWithdrawalReceipt(view)).data;
    } catch (err) {
      console.warn("[withdrawal-receipt] ve phieu xac nhan chi tra that bai, chi gui chu:", err);
      return null;
    }
  }

  app.post(
    "/admin/withdrawals/:id/mark-paid",
    requireAdminAuth,
    proofUpload.single("proofImage"),
    async (req: Request, res: Response) => {
      // File chung tu vua ghi (anh admin dinh kem HOAC phieu bot ve) - markWithdrawalPaid loi thi xoa lai, khong de
      // file mo coi.
      let writtenFile: string | null = null;
      try {
        // Kiem trang thai TRUOC khi ghi file (2026-12-09, ra soat bao mat): yeu cau da huy / da tra thi bao loi ngay.
        // ledgerStore.markWithdrawalPaid van kiem lai (chot cuoi, vi giua day con await ve phieu). Tim thay trong DB
        // cung bao dam req.params.id la id that (UUID) truoc khi no duoc ghep vao ten file.
        const current = ledgerStore.getWithdrawalById(req.params.id);
        if (!current || current.status !== "requested") {
          throw new WithdrawalNotPayableError();
        }
        // Anh chuyen khoan TUY CHON tu 2026-10-01 (yeu cau cua user). Tu 2026-11-28 khong co anh thi bot
        // tu ve "Phieu xac nhan chi tra" (o upload tren trang dang tam an) va luu no lam chung tu.
        let filename: string | null = null;
        let proof: Buffer | undefined = req.file?.buffer;
        if (req.file) {
          mkdirSync(withdrawalProofDir, { recursive: true });
          const ext = extname(req.file.originalname) || ".png";
          filename = `${req.params.id}-${Date.now()}${ext}`;
          writeFileSync(join(withdrawalProofDir, filename), req.file.buffer);
          writtenFile = filename;
        } else {
          const receipt = await renderReceiptFor(req.params.id);
          if (receipt) {
            mkdirSync(withdrawalProofDir, { recursive: true });
            filename = `${req.params.id}-${Date.now()}-phieu.png`;
            writeFileSync(join(withdrawalProofDir, filename), receipt);
            writtenFile = filename;
            proof = receipt;
          }
        }
        const paid = ledgerStore.markWithdrawalPaid(req.params.id, filename);
        // Best-effort: loi gui thong bao khong duoc lam fail response, da danh dau "paid" trong DB roi.
        const { token } = ledgerStore.findOrCreateDashboardToken(paid.platform, paid.userId);
        const withdrawalPaidTemplate = ledgerStore.getWithdrawalPaidTemplate(WITHDRAWAL_PAID_TEMPLATE_DEFAULT);
        // Anh chung tu (neu admin dinh kem) gui kem tin nhan (2026-10-23, yeu cau cua chu bot).
        const paidNotification = buildWithdrawalPaidNotification({
          text: formatWithdrawalPaidReply(withdrawalPaidTemplate, `${dashboardBaseUrl}/d/${token}`),
          proof,
        });
        notifyUser(paid.platform, paid.userId, paidNotification).catch((notifyErr) => {
          console.warn("[user-notify] gui thong bao da chuyen khoan that bai:", notifyErr);
          // Gui kem anh loi (anh qua kho/Telegram tu choi kich thuoc...) thi gui lai CHI text: tin bao
          // tien khong duoc mat chi vi anh. Neu nguyen nhan la user chan bot thi lan 2 cung loi, chi log.
          if (!paidNotification.image) return;
          notifyUser(paid.platform, paid.userId, { text: paidNotification.text }).catch((retryErr) => {
            console.warn("[user-notify] gui lai thong bao (khong anh) cung that bai:", retryErr);
          });
        });
        res.redirect(303, "/admin/withdrawals");
      } catch (err) {
        if (writtenFile) {
          try {
            unlinkSync(join(withdrawalProofDir, writtenFile));
          } catch {
            // File mo coi khong anh huong gi toi tien, chi ton cho trong volume.
          }
        }
        const message = err instanceof AppError ? err.userMessage : "Lỗi không xác định, vui lòng thử lại sau.";
        res
          .status(422)
          .type("html")
          .send(
            withdrawalsPage(message)
          );
      }
    }
  );

  /**
   * Tu choi 1 yeu cau rut DANG CHO (2026-11-28, chu bot) - thuong vi user nhap sai STK. Dung lai
   * cancelWithdrawal(): tien ve lai Kha dung, no khong bi tru (no chi tru luc duyet), user gui lai yeu cau duoc.
   * Ly do bat buoc (di thang vao tin nhan cho user). Tick "xoa tai khoan da luu" thi lan sau popup rut cua
   * user khong chon san STK sai nua.
   */
  app.post("/admin/withdrawals/:id/reject", requireAdminAuth, (req: Request, res: Response) => {
    const reason = typeof req.body?.reason === "string" ? normalizeNewlines(req.body.reason).trim() : "";
    if (reason === "") {
      res.status(422).type("html").send(withdrawalsPage("Vui lòng nhập lý do từ chối."));
      return;
    }
    if (reason.length > WITHDRAWAL_REJECT_REASON_MAX_LENGTH) {
      res
        .status(422)
        .type("html")
        .send(withdrawalsPage(`Lý do từ chối tối đa ${WITHDRAWAL_REJECT_REASON_MAX_LENGTH} ký tự.`));
      return;
    }
    try {
      const rejected = ledgerStore.cancelWithdrawal(req.params.id, reason);
      if (req.body?.clearSavedAccount === "1") {
        ledgerStore.deleteSavedBankAccount(rejected.platform, rejected.userId);
      }
      const { token } = ledgerStore.findOrCreateDashboardToken(rejected.platform, rejected.userId);
      const template = ledgerStore.getWithdrawalRejectedTemplate(WITHDRAWAL_REJECTED_TEMPLATE_DEFAULT);
      // So user YEU CAU (W = amount + debtApplied), cung quy tac voi tin huy tu dong.
      notifyUser(rejected.platform, rejected.userId, {
        text: formatWithdrawalRejectedReply(template, {
          amount: rejected.amount + rejected.debtApplied,
          reason,
          dashboardUrl: `${dashboardBaseUrl}/d/${token}`,
        }),
      }).catch((notifyErr) => {
        console.warn("[user-notify] gui thong bao tu choi yeu cau rut that bai:", notifyErr);
      });
      res.redirect(303, "/admin/withdrawals");
    } catch (err) {
      const message =
        err instanceof AppError ? err.userMessage : "Không tìm thấy yêu cầu rút tiền này, vui lòng tải lại trang.";
      res.status(422).type("html").send(withdrawalsPage(message));
    }
  });

  /**
   * Huy 1 yeu cau rut dang cho (2026-10-08) - dung khi bao cao Shopee ghi don trong yeu cau nay da bi
   * tra hang va admin CHUA chuyen khoan.
   *
   * Tu 2026-10-08 withdrawal_requests co trang thai thu 3 'cancelled'; truoc do bang chi di MOT CHIEU
   * requested -> paid.
   */
  /**
   * Phan tien TRONG MOT LO don vua ghi dang bi giam (2026-10-08) + ngay mo khoa SOM NHAT cua lo.
   *
   * Can cho ca anh lan text bao "don ve": tin nhan in TONG cua lo canh SO DU KHA DUNG, ma don bi giam
   * vao tong nhung khong vao so du -> user doi chieu trong cung mot tin thay 2 so khong khop.
   */
  function heldInBatch(
    platform: Platform,
    userId: string,
    orderIds: Set<string>
  ): { amountVnd: number; unlockDayText: string } | null {
    const held = ledgerStore
      .getHeldEntries(platform, userId)
      .filter((e) => orderIds.has(e.orderId) && e.availableFrom !== null);
    if (held.length === 0) return null;
    const amountVnd = held.reduce((sum, e) => sum + e.userShareAmount, 0);
    // getHeldEntries sap theo available_from ASC nen phan tu dau la ngay mo khoa SOM NHAT.
    // T12:00:00Z de khong bi lech ngay khi format lai theo gio VN (+07).
    const unlockDayText = formatVnDateDdMm(new Date(`${held[0].availableFrom}T12:00:00Z`));
    return { amountVnd, unlockDayText };
  }

  /**
   * Bao user "don ve" cho 1 entry VUA chuyen sang Kha dung - dung chung cho form "Ghi 1 don le" va
   * API xac nhan thu cong. Best-effort: loi gui khong duoc lam fail response, don da ghi vao ledger roi.
   */
  function notifyOrderConfirmed(entry: CommissionEntry): void {
    const { token } = ledgerStore.findOrCreateDashboardToken(entry.platform, entry.userId);
    const dashboardUrl = `${dashboardBaseUrl}/d/${token}`;
    const ordersConfirmedTemplate = ledgerStore.getOrdersConfirmedTemplate(ORDERS_CONFIRMED_TEMPLATE_DEFAULT);
    const captionTemplate = ledgerStore.getOrdersConfirmedCaptionTemplate(ORDERS_CONFIRMED_CAPTION_TEMPLATE_DEFAULT);
    const confirmedItems = [
      { orderId: entry.orderId, productName: entry.productName, userShareAmount: entry.userShareAmount },
    ];
    // So du doc SAU khi don da ghi vao ledger - doc truoc thi anh bao thieu dung don vua ghi.
    const held = heldInBatch(entry.platform, entry.userId, new Set([entry.orderId]));
    // No DOC LAP voi lo don nay - co the den tu mot lan import KHAC (don bi tra hang tu truoc).
    // Doc CUNG luc voi availableVnd (sau khi ghi xong) de 2 so nhat quan voi nhau.
    const debtVnd = ledgerStore.getOutstandingDebtTotal(entry.platform, entry.userId);
    buildOrdersConfirmedNotification({
      items: confirmedItems,
      availableVnd: ledgerStore.getAvailableBalance(entry.platform, entry.userId),
      withdrawalThresholdVnd: ledgerStore.getWithdrawalThresholdVnd(withdrawalThresholdVnd),
      heldVnd: held?.amountVnd ?? 0,
      heldUnlockDayText: held?.unlockDayText ?? null,
      debtVnd,
      fallbackText: formatOrdersConfirmedReply(ordersConfirmedTemplate, confirmedItems, dashboardUrl, held, debtVnd),
      captionText: formatOrdersConfirmedCaption(captionTemplate, dashboardUrl, held, debtVnd),
      imageEnabled: orderImageEnabled,
    })
      .then((notification) => notifyUser(entry.platform, entry.userId, notification))
      .catch((notifyErr) => {
        console.warn("[user-notify] gui thong bao don moi that bai:", notifyErr);
      });
  }

  /**
   * Trang /admin/withdrawals - gom lai 1 cho vi co 3 noi render no (GET, 2 nhanh loi 422), de 3 noi
   * khong lech nhau ve du lieu canh bao / tab "Da huy".
   */
  function withdrawalsPage(errorMessage?: string | null): string {
    const pending = ledgerStore.listPendingWithdrawals();
    return renderWithdrawalsPage(
      pending,
      ledgerStore.listPaidWithdrawals(),
      ledgerStore.getDisplayNamesMap(),
      errorMessage,
      ledgerStore.listCancelledWithdrawals()
    );
  }

  // Xem lai anh chup bang chung da luu - basename() chan path traversal tu :filename. sendFile can
  // duong dan tuyet doi (resolve tu withdrawalProofDir co the la relative, vd "./data/...").
  app.get("/admin/withdrawal-proofs/:filename", requireAdminAuth, (req: Request, res: Response) => {
    res.sendFile(resolve(withdrawalProofDir, basename(req.params.filename)), (err) => {
      if (err) res.status(404).type("html").send("Không tìm thấy ảnh.");
    });
  });

  app.get("/admin/users", requireAdminAuth, (req: Request, res: Response) => {
    const generalSharePercent = ledgerStore.getUserSharePercent(orderConfig.userSharePercent);
    const users = ledgerStore.listUsers();
    // Chi lay chi tiet no cho user THAT SU dang no - khong quet het danh sach.
    const userDebts = new Map<string, Array<{ id: string; orderId: string; amount: number }>>();
    for (const u of users) {
      if (u.debtRemaining <= 0) continue;
      userDebts.set(
        `${u.platform}:${u.userId}`,
        ledgerStore
          .listOutstandingDebts(u.platform, u.userId)
          .map((d) => ({ id: d.id, orderId: d.orderId, amount: d.remaining }))
      );
    }
    res
      .type("html")
      .send(
        renderUsersPage(
          users,
          generalSharePercent,
          todayVnIso(),
          navPendingWithdrawals(),
          userDebts,
          ledgerStore.partners.listReferralPartnerNames()
        )
      );
  });

  // --- % hoa hong RIENG tung user (2026-10-01) ---------------------------------------------------
  // Ai duoc muc nao do admin quyet dinh tay o day; he thong khong tu chon, khong tu gia han.
  // Ty le duoc ap LUC GHI NHAN don roi chot vao entry, nen sua/xoa o day khong hoi to don da ghi.

  /** Tra ve null (va tu tra 404) neu platform khong nam trong danh sach hop le. */
  function readUserRouteParams(req: Request, res: Response): { platform: Platform; userId: string } | null {
    const platform = req.params.platform;
    const userId = req.params.userId;
    if (!VALID_PLATFORMS.includes(platform as Platform) || !userId) {
      res.status(404).type("html").send("<p>Không tìm thấy user.</p>");
      return null;
    }
    return { platform: platform as Platform, userId };
  }

  /** Doi tac dang ap cho user hom nay (canh bao o trang % rieng, 2026-11-17). */
  const activePartnerOf = (platform: Platform, userId: string) => {
    const shares = ledgerStore.resolveOrderShares(platform, userId, todayVnIso(), 0);
    if (!shares.partner) return null;
    const partner = ledgerStore.partners.getPartner(shares.partner.partnerId);
    return partner
      ? { name: partner.name, sharePercent: partner.partnerSharePercent, bonusPercent: partner.userBonusPercent }
      : null;
  };

  app.get("/admin/users/:platform/:userId/commission", requireAdminAuth, (req: Request, res: Response) => {
    const params = readUserRouteParams(req, res);
    if (!params) return;
    res.type("html").send(
      renderUserCommissionPage({
        platform: params.platform,
        userId: params.userId,
        displayName: ledgerStore.getDisplayName(params.platform, params.userId),
        override: ledgerStore.getUserCommissionOverride(params.platform, params.userId),
        generalSharePercent: ledgerStore.getUserSharePercent(orderConfig.userSharePercent),
        todayVn: todayVnIso(),
        pendingWithdrawals: navPendingWithdrawals(),
        partner: activePartnerOf(params.platform, params.userId),
      })
    );
  });

  app.post("/admin/users/:platform/:userId/commission", requireAdminAuth, (req: Request, res: Response) => {
    const params = readUserRouteParams(req, res);
    if (!params) return;

    const todayVn = todayVnIso();
    const generalSharePercent = ledgerStore.getUserSharePercent(orderConfig.userSharePercent);
    const renderError = (message: string): void => {
      res.status(422).type("html").send(
        renderUserCommissionPage({
          platform: params.platform,
          userId: params.userId,
          displayName: ledgerStore.getDisplayName(params.platform, params.userId),
          override: ledgerStore.getUserCommissionOverride(params.platform, params.userId),
          generalSharePercent,
          todayVn,
          errorMessage: message,
          pendingWithdrawals: navPendingWithdrawals(),
          partner: activePartnerOf(params.platform, params.userId),
        })
      );
    };

    const rawPercent = typeof req.body.userSharePercent === "string" ? req.body.userSharePercent.trim() : "";
    // Number("") = 0 nen phai chan chuoi rong TRUOC khi doi so, khong thi bo trong o nay se luu thanh 0%.
    if (rawPercent === "") {
      renderError("Vui lòng nhập % hoa hồng user nhận.");
      return;
    }
    const percent = Number(rawPercent);
    if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
      renderError("% hoa hồng phải là số trong khoảng 0 đến 100.");
      return;
    }

    const rawEndDate = typeof req.body.endDate === "string" ? req.body.endDate.trim() : "";
    let endDate: string | null = null;
    if (rawEndDate !== "") {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(rawEndDate)) {
        renderError("Ngày kết thúc không đúng định dạng.");
        return;
      }
      // Luu 1 uu dai het han san thi khong ap dung cho don nao ca - im lang nhan vao la bay.
      if (rawEndDate < todayVn) {
        renderError("Ngày kết thúc đã ở quá khứ nên ưu đãi sẽ không áp dụng cho đơn nào. Chọn hôm nay trở đi.");
        return;
      }
      endDate = rawEndDate;
    }

    ledgerStore.setUserCommissionOverride({
      platform: params.platform,
      userId: params.userId,
      userSharePercent: percent,
      startDate: todayVn,
      endDate,
    });
    res.redirect(303, "/admin/users");
  });

  app.post("/admin/users/:platform/:userId/commission/delete", requireAdminAuth, (req: Request, res: Response) => {
    const params = readUserRouteParams(req, res);
    if (!params) return;
    ledgerStore.deleteUserCommissionOverride(params.platform, params.userId);
    res.redirect(303, "/admin/users");
  });

  /**
   * Admin xoa 1 khoan no hoan tra (2026-10-08) - user bo di, no treo vinh vien lam meo moi con so
   * tong. Dong no duoc GIU LAI (chi dien written_off_at) de con doi soat.
   */
  app.post(
    "/admin/users/:platform/:userId/debts/:debtId/write-off",
    requireAdminAuth,
    (req: Request, res: Response) => {
      const params = readUserRouteParams(req, res);
      if (!params) return;
      ledgerStore.writeOffDebt(req.params.debtId);
      res.redirect(303, "/admin/users");
    }
  );

  app.get("/admin/orders", requireAdminAuth, (req: Request, res: Response) => {
    // Tab "Video Affiliate" (2026-11-08) - bang RIENG (video_commissions): don bao cao Shopee khong co Sub_id.
    if (req.query.view === "video") {
      const rawStatuses = Array.isArray(req.query.status) ? req.query.status : [req.query.status];
      const videoFilters: VideoCommissionFilters = {
        statuses: rawStatuses.filter(
          (s): s is IndirectCommissionStatus => s === "pending" || s === "confirmed" || s === "reversed"
        ),
        channel: typeof req.query.channel === "string" && req.query.channel !== "" ? req.query.channel : undefined,
        search: typeof req.query.q === "string" && req.query.q.trim() !== "" ? req.query.q.trim() : undefined,
      };
      const videoTotals = ledgerStore.getVideoCommissionTotals(videoFilters);
      const videoPages = Math.max(1, Math.ceil(videoTotals.totalEntries / ORDERS_PAGE_SIZE));
      const videoPage = Math.min(parsePageParam(req.query.page), videoPages);
      const videoRows = ledgerStore.listVideoCommissions(videoFilters, {
        limit: ORDERS_PAGE_SIZE,
        offset: (videoPage - 1) * ORDERS_PAGE_SIZE,
      });
      res.type("html").send(
        renderVideoOrdersPage(
          videoRows,
          videoFilters,
          ledgerStore.listVideoChannels(),
          { page: videoPage, totalPages: videoPages, totalEntries: videoTotals.totalEntries },
          videoTotals,
          navPendingWithdrawals()
        )
      );
      return;
    }

    // Tab "Hoa hong gian tiep" (2026-10-14) - bang RIENG (indirect_commissions), khong phai don cua user.
    if (req.query.view === "indirect") {
      const rawStatuses = Array.isArray(req.query.status) ? req.query.status : [req.query.status];
      const indirectFilters: IndirectCommissionFilters = {
        statuses: rawStatuses.filter(
          (s): s is IndirectCommissionStatus => s === "pending" || s === "confirmed" || s === "reversed"
        ),
        search: typeof req.query.q === "string" && req.query.q.trim() !== "" ? req.query.q.trim() : undefined,
      };
      const indirectTotals = ledgerStore.getIndirectCommissionTotals(indirectFilters);
      const indirectPages = Math.max(1, Math.ceil(indirectTotals.totalEntries / ORDERS_PAGE_SIZE));
      const indirectPage = Math.min(parsePageParam(req.query.page), indirectPages);
      const indirectRows = ledgerStore.listIndirectCommissions(indirectFilters, {
        limit: ORDERS_PAGE_SIZE,
        offset: (indirectPage - 1) * ORDERS_PAGE_SIZE,
      });
      res.type("html").send(
        renderIndirectOrdersPage(
          indirectRows,
          indirectFilters,
          ledgerStore.getDisplayNamesMap(),
          { page: indirectPage, totalPages: indirectPages, totalEntries: indirectTotals.totalEntries },
          indirectTotals,
          navPendingWithdrawals()
        )
      );
      return;
    }

    const filters: OrdersFilters = {
      platform:
        typeof req.query.platform === "string" && VALID_PLATFORMS.includes(req.query.platform as Platform)
          ? (req.query.platform as Platform)
          : undefined,
      userId: typeof req.query.userId === "string" && req.query.userId !== "" ? req.query.userId : undefined,
      merchant:
        typeof req.query.merchant === "string" && VALID_MERCHANTS.includes(req.query.merchant as MerchantId)
          ? (req.query.merchant as MerchantId)
          : undefined,
      statuses: parseStatusFilter(req.query.status),
      // O tim 1 dong (2026-10-04). Cat bot khoang trang va bo qua chuoi rong de "?q=" khong bi hieu
      // la mot dieu kien loc - neu khong thi bam Loc voi o tim de trong se them menh de LIKE '%%'
      // vao moi truy van (van dung ket qua, nhung lam trang bao "dang co bo loc" trong o danh sach rong).
      search: typeof req.query.q === "string" && req.query.q.trim() !== "" ? req.query.q.trim() : undefined,
      // Toggle cot thoi gian (2026-10-10): gia tri la -> mac dinh (import). Chi la cach hien thi.
      timeMode: req.query.time === "order" ? "order" : undefined,
      // Bo loc khoang ngay (2026-11-10) - mac dinh "Tat ca thoi gian", gia tri la cung ve mac dinh.
      range: parseOrdersDateRange(req.query.range),
    };
    // Doi "range" thanh fromDate/toDate CHI cho truy van - trang render doc lai "range" de chon dung option.
    const ledgerFilters = { ...filters, ...(resolveOrdersDateRange(filters.range ?? DEFAULT_ORDERS_DATE_RANGE) ?? {}) };

    // Tong so don + 3 so cua the KPI lay trong MOT truy van dung CHUNG bo loc voi bang (xem
    // LedgerStore.getOrdersFilterTotals) - truoc day la countCommissionEntries() rieng. Mot bo so,
    // khong the venh nhau. Phai co TRUOC khi lay trang, vi so trang quyet dinh viec kep "page" ve
    // khoang hop le (vd admin dang o trang 5 roi doi bo loc con 1 trang -> ?page=5 phai ve trang 1,
    // khong duoc tra bang rong).
    const totals = ledgerStore.getOrdersFilterTotals(ledgerFilters);
    const totalPages = Math.max(1, Math.ceil(totals.totalEntries / ORDERS_PAGE_SIZE));
    const page = Math.min(parsePageParam(req.query.page), totalPages);
    const entries = ledgerStore.listCommissionEntries(ledgerFilters, {
      limit: ORDERS_PAGE_SIZE,
      offset: (page - 1) * ORDERS_PAGE_SIZE,
    });
    res.type("html").send(
      renderOrdersPage(
        entries,
        filters,
        ledgerStore.getDisplayNamesMap(),
        { page, totalPages, totalEntries: totals.totalEntries },
        totals,
        navPendingWithdrawals(),
        // Chi tra no cho dung cac don DANG hien tren trang nay (50 don/trang), khong quet ca bang.
        new Set(
          entries
            .filter((e) => ledgerStore.getDebtByOrder(e.merchant, e.orderId) !== null)
            .map((e) => e.orderId)
        ),
        // Chi tiet tung mon cua 50 don tren trang - MOT query, khong N+1 (2026-10-11).
        ledgerStore.listEntryItemsFor(entries),
        new Map(ledgerStore.partners.listPartners().map((p) => [p.id, p.name]))
      )
    );
  });

  /**
   * Danh sach MOI luot tao link (2026-10-08). Ten hien thi cua user nam o DB KHAC (user_profiles
   * ben ledgerStore) nen phai gop trong JS - khong JOIN duoc qua 2 ket noi SQLite.
   */
  app.get("/admin/links", requireAdminAuth, (req: Request, res: Response) => {
    // Khong con loc theo kenh (2026-10-10, yeu cau user: chi kinh doanh tren Zalo) - ?platform= cu bi bo qua.
    const filters: CreatedLinkFilters = {
      outcome:
        req.query.outcome === "success" || req.query.outcome === "error"
          ? (req.query.outcome as RequestOutcome)
          : undefined,
      userId: typeof req.query.userId === "string" && req.query.userId !== "" ? req.query.userId : undefined,
      // Chuoi rong bi bo qua de "?q=" khong bi tinh la mot dieu kien loc (trang se bao "dang loc"
      // trong o danh sach rong).
      search: typeof req.query.q === "string" && req.query.q.trim() !== "" ? req.query.q.trim() : undefined,
      fromDate: parseIsoDateParam(req.query.from),
      toDate: parseIsoDateParam(req.query.to),
    };
    // O tim kiem cung khop TEN HIEN THI cua user (2026-10-10): ten nam o ledger.db, bang requests o
    // log.db -> tra khoa user o day roi dua xuong logStore.
    if (filters.search) filters.searchUserKeys = ledgerStore.findUserKeysByDisplayName(filters.search);

    // Tong so + 4 the KPI lay trong MOT truy van dung CHUNG bo loc voi bang. Phai co TRUOC khi lay
    // trang vi so trang quyet dinh viec kep "page" ve khoang hop le (admin dang o trang 5 roi doi
    // bo loc con 1 trang -> ?page=5 phai ve trang 1, khong duoc tra bang rong).
    const totals = logStore.getCreatedLinksTotals(filters);
    const totalPages = Math.max(1, Math.ceil(totals.total / LINKS_PAGE_SIZE));
    const page = Math.min(parsePageParam(req.query.page), totalPages);
    const entries = logStore.listCreatedLinks(filters, {
      limit: LINKS_PAGE_SIZE,
      offset: (page - 1) * LINKS_PAGE_SIZE,
    });
    res.type("html").send(
      renderLinksPage(
        entries,
        filters,
        ledgerStore.getDisplayNamesMap(),
        { page, totalPages, totalEntries: totals.total },
        totals,
        navPendingWithdrawals()
      )
    );
  });

  app.get("/admin/orders/:id/reverse", requireAdminAuth, (req: Request, res: Response) => {
    const entry = ledgerStore.getEntryById(req.params.id);
    if (!entry) {
      res.redirect(303, "/admin/orders");
      return;
    }
    const displayName = ledgerStore.getDisplayNamesMap().get(`${entry.platform}:${entry.userId}`) ?? null;
    // Chan tu truoc neu entry khong con "pending" - khong de admin dien ly do roi moi bao loi
    // (2026-08-20: chi huy duoc don dang "Cho xac nhan", "Kha dung" xem la da hoan tat).
    const blockedMessage =
      entry.status !== "pending"
        ? "Chỉ huỷ được đơn đang ở trạng thái \"Chờ xác nhận\" - đơn này đã \"Khả dụng\" (hoặc đã rút/đã huỷ), được xem là đã hoàn tất, không thể huỷ qua đây nữa."
        : null;
    res.type("html").send(renderReverseConfirmPage(entry, displayName, blockedMessage, navPendingWithdrawals()));
  });

  app.post("/admin/orders/:id/reverse", requireAdminAuth, (req: Request, res: Response) => {
    const entry = ledgerStore.getEntryById(req.params.id);
    if (!entry) {
      res.redirect(303, "/admin/orders");
      return;
    }
    const displayName = ledgerStore.getDisplayNamesMap().get(`${entry.platform}:${entry.userId}`) ?? null;
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
    if (reason === "") {
      res.status(422).type("html").send(renderReverseConfirmPage(entry, displayName, null, navPendingWithdrawals()));
      return;
    }
    try {
      ledgerStore.reverseCommissionEntry(req.params.id, reason);
      res.redirect(303, "/admin/orders");
    } catch (err) {
      const message = err instanceof AppError ? err.userMessage : "Lỗi không xác định, vui lòng thử lại sau.";
      res.status(422).type("html").send(renderReverseConfirmPage(entry, displayName, message, navPendingWithdrawals()));
    }
  });

  // Ty le du phong cho don ghi truoc khi he thong chot ty le theo don (dung boi API xac nhan don ben duoi).
  const commissionFallbackPercents = () => ({
    taxPercent: orderConfig.taxPercent,
    platformFeePercent: orderConfig.platformFeePercent,
    userSharePercent: ledgerStore.getUserSharePercent(orderConfig.userSharePercent),
  });

  // Ghi nhan don hang tren web - THEM lua chon ngoai CLI ledgerAdmin.ts record-conversion /
  // record-shopee-report. Dung chung logic qua core/orderIngest.ts
  // de khong lap lai (tra subId -> platform/userId/merchant -> ledgerStore.recordConversion).
  app.get("/admin/record-orders", requireAdminAuth, (req: Request, res: Response) => {
    // ?tab=tiktok chi co hieu luc khi TikTok bat; sai/thieu -> tab Shopee.
    const tab: RecordOrdersTab = req.query.tab === "tiktok" && syncTiktokOrders ? "tiktok" : "shopee";
    res
      .type("html")
      .send(
        renderRecordOrdersPage(
          tab === "tiktok" ? tiktokHistory() : shopeeHistory(),
          null,
          null,
          null,
          navPendingWithdrawals(),
          tiktokView(),
          tab
        )
      );
  });

  app.post("/admin/record-orders/single", requireAdminAuth, (req: Request, res: Response) => {
    const subId = typeof req.body?.subId === "string" ? req.body.subId.trim() : "";
    const orderId = typeof req.body?.orderId === "string" ? req.body.orderId.trim() : "";
    const orderAmount = Number(req.body?.orderAmount);
    const commissionAmount = Number(req.body?.commissionAmount);
    const productName =
      typeof req.body?.productName === "string" && req.body.productName.trim() !== ""
        ? req.body.productName.trim()
        : undefined;
    const note = typeof req.body?.note === "string" && req.body.note.trim() !== "" ? req.body.note.trim() : undefined;
    const status: RecordableOrderStatus = req.body?.status === "pending" ? "pending" : "confirmed";

    if (!subId || !orderId || !Number.isFinite(orderAmount) || !Number.isFinite(commissionAmount)) {
      res.status(422).type("html").send(
        renderRecordOrdersPage(
          shopeeHistory(),
          { ok: false, message: "Thiếu subId/orderId hoặc orderAmount/commissionAmount không phải số." },
          null,
          null,
          navPendingWithdrawals(),
          tiktokView()
        )
      );
      return;
    }

    try {
      const requestOrderConfig = currentOrderConfig();
      const entry = recordSingleOrder(logStore, ledgerStore, requestOrderConfig, {
        subId,
        orderId,
        productName,
        orderAmount,
        commissionAmount,
        note,
        status,
      });
      // phan-hoi-cai-thien-trai-nghiem-nguoi-dung.md muc 1: ghi 1 don le -> bao ngay, khong gop lot.
      // CHI bao khi da "confirmed" (Kha dung) - don "pending" (Cho xac nhan) chua chac chan, dong
      // nhat voi shopeeReportImport.ts (khong DM cho entry pending). Best-effort - loi gui khong duoc
      // lam fail response, don da ghi vao ledger roi.
      if (entry.status === "confirmed") {
        notifyOrderConfirmed(entry);
      }
      // Lich su (2026-08-23): form "Ghi 1 don le" luon tao 1 entry MOI (recordSingleOrder
      // chi INSERT, khong bao gio UPDATE entry co san) - vi vay khong bao gio co statusTransitions.
      ledgerStore.recordImportHistory({ actionType: "single", newOrderIds: [entry.orderId], statusTransitions: [] });

      // Don NHO admin chon "Kha dung" co the bi hoan sang "Cho xac nhan" them vai ngay (2026-10-11,
      // xem payoutHold.ts) - noi ro ngay vao Kha dung, neu khong admin tuong minh bam sai o chon.
      const deferred = entry.status === "pending" && status === "confirmed" && entry.availableFrom !== null;
      const statusLabel = deferred
        ? `Chờ xác nhận - đơn nhỏ, vào Khả dụng ${formatVnDateDdMm(new Date(`${entry.availableFrom}T12:00:00Z`))}`
        : entry.status === "pending"
          ? "Chờ xác nhận"
          : "Khả dụng";
      const amountHint =
        entry.status === "pending"
          ? `dự kiến user nhận ~${formatVnd(entry.userShareAmount)} khi được xác nhận`
          : `user nhận ${formatVnd(entry.userShareAmount)}`;
      res.type("html").send(
        renderRecordOrdersPage(
          shopeeHistory(),
          { ok: true, message: `Đã ghi nhận đơn "${entry.orderId}" (${statusLabel}) - ${amountHint}.` },
          null,
          null,
          navPendingWithdrawals(),
          tiktokView()
        )
      );
    } catch (err) {
      const message = err instanceof AppError ? err.userMessage : "Lỗi không xác định, vui lòng thử lại sau.";
      res.status(422).type("html").send(renderRecordOrdersPage(shopeeHistory(), { ok: false, message }, null, null, navPendingWithdrawals(), tiktokView()));
    }
  });

  /**
   * API xac nhan THU CONG 1 don "Cho xac nhan" -> "Kha dung" (2026-10-13), goi bang cURL/Postman cho
   * vai truong hop hiem (don ghi tay ma bao cao Shopee chua ghi "Hoan thanh"). KHONG co nut tren web.
   *
   * Dung lai confirmPendingEntry nen luat giu tien chay NGUYEN: don to bi giam theo payout_hold_days,
   * don NHO co the van o "pending" them vai ngay (tra 200 kem status="pending" + availableFrom, bam
   * lai sau ngay do de vao Kha dung). CO Y khong kiem nguon cua don: goi cho don tu bao cao Shopee la
   * tra tien user TRUOC khi Shopee xac nhan - nguoi goi API tu chiu trach nhiem chon dung orderId.
   * Tra JSON 401 (khong redirect ve trang login) vi caller la cong cu API.
   */
  app.post("/admin/api/orders/confirm", (req: Request, res: Response) => {
    const cookies = parseCookies(req.headers.cookie);
    if (!adminSessionStore.isValid(cookies[ADMIN_SESSION_COOKIE])) {
      res.status(401).json({ ok: false, message: "Chưa đăng nhập: gọi POST /admin/login trước để lấy cookie phiên." });
      return;
    }
    const orderId = typeof req.body?.orderId === "string" ? req.body.orderId.trim() : "";
    if (orderId === "") {
      res.status(400).json({ ok: false, message: 'Thiếu "orderId" (chuỗi, JSON body).' });
      return;
    }

    const matches = ledgerStore.findEntriesByOrderId(orderId);
    if (matches.length === 0) {
      res.status(404).json({ ok: false, message: `Không tìm thấy đơn "${orderId}" trong ledger.` });
      return;
    }
    if (matches.length > 1) {
      res.status(409).json({
        ok: false,
        message: `Mã đơn "${orderId}" trùng ở nhiều sàn (${matches.map((m) => m.merchant).join(", ")}), không biết xác nhận đơn nào.`,
      });
      return;
    }
    const existing = matches[0];
    if (existing.status !== "pending") {
      res.status(409).json({
        ok: false,
        currentStatus: existing.status,
        message: `Đơn "${orderId}" đang ở trạng thái "${existing.status}", chỉ xác nhận được đơn "pending".`,
      });
      return;
    }

    try {
      const entry = ledgerStore.confirmPendingEntry(existing.id, {
        // Dung chinh so da luu cua don, khong co nguon nao khac de lay. Truyen so SAN BAO (ham se tru
        // truoc theo % da chot) - truyen commissionAmount da tru thi don bi tru chong lan nua.
        orderAmount: existing.orderAmount,
        commissionAmount: existing.sourceCommissionAmount ?? existing.commissionAmount,
        fallbackPercents: commissionFallbackPercents(),
        maxCommissionRatioPercent: orderConfig.maxCommissionRatioPercent,
        holdConfig: currentOrderConfig().holdConfig,
      });

      if (entry.status === "confirmed") {
        ledgerStore.recordOrderStatusEvent(entry.merchant, entry.orderId, "confirmed", todayVnIso());
        ledgerStore.recordImportHistory({
          actionType: "single",
          newOrderIds: [],
          statusTransitions: [{ orderId: entry.orderId, from: "pending", to: "confirmed" }],
        });
        notifyOrderConfirmed(entry);
      }

      const deferred = entry.status === "pending";
      res.json({
        ok: true,
        orderId: entry.orderId,
        merchant: entry.merchant,
        status: entry.status,
        availableFrom: entry.availableFrom,
        userShareAmount: entry.userShareAmount,
        message: deferred
          ? `Đơn nhỏ: vẫn "Chờ xác nhận" tới ${entry.availableFrom}. Gọi lại API này từ ngày đó để vào Khả dụng.`
          : entry.availableFrom !== null && entry.availableFrom > todayVnIso()
            ? `Đã xác nhận, nhưng đơn lớn bị giữ tới ${entry.availableFrom} mới rút được.`
            : "Đã xác nhận, user có thể rút ngay.",
      });
    } catch (err) {
      const message = err instanceof AppError ? err.userMessage : "Lỗi không xác định, vui lòng thử lại sau.";
      res.status(422).json({ ok: false, message });
    }
  });

  /**
   * Gui tin "don hang ngay <hom qua> da duoc cap nhat" vao cac group Zalo admin da tick tren
   * /admin/settings (bang zalo_groups). Best-effort tung group: loi gui 1 group chi log canh bao,
   * khong chan group con lai va khong lam fail response upload cua admin (giong pattern notifyUser).
   * Khong lam gi khi chay ma khong co notifyZaloGroup (ZALO_GROUP_ENABLED=false) hoac admin chua
   * tick group nao.
   */
  function notifyEnabledZaloGroups(): void {
    if (!notifyZaloGroup) return;
    const groups = ledgerStore.listNotifyEnabledZaloGroups();
    if (groups.length === 0) return;

    const template = ledgerStore.getGroupReportUpdatedTemplate(GROUP_REPORT_UPDATED_TEMPLATE_DEFAULT);
    const message = formatGroupReportUpdatedReply(template, yesterdayVnDdMm());
    for (const group of groups) {
      notifyZaloGroup(group.groupId, message).catch((err: unknown) => {
        console.warn(`[group-notify] gui thong bao vao group ${group.groupId} (${group.name}) that bai:`, err);
      });
    }
  }

  /**
   * DM "co N don moi dang duoc giao hang" cho user co don MOI "Cho xac nhan" sau khi import bao cao
   * Shopee (2026-11-13, yeu cau chu bot). Chi tin van ban. Chi route import Shopee goi - dong bo TikTok
   * khong gui. Best-effort nhu moi thong bao khac: loi gui khong lam fail response upload.
   *
   * (2026-11-14, chu bot) User co CA tin "don ve" trong cung lan import thi KHONG gui tin nay - cau
   * "con N don dang giao" da duoc ghep vao tin don ve (xem notifyImportOutcomes), 2 tin roi la trai
   * nghiem te. `confirmedUsers` = tap user da nhan tin don ve.
   */
  function notifyNewPendingOrders(
    pendingNewByUser: ShopeeReportImportResult["pendingNewByUser"],
    confirmedUsers: ReadonlySet<string>
  ): void {
    const template = ledgerStore.getOrdersPendingNewTemplate(ORDERS_PENDING_NEW_TEMPLATE_DEFAULT);
    for (const { platform, userId, count } of pendingNewByUser) {
      if (confirmedUsers.has(notifyUserKey(platform, userId))) continue;
      const { token } = ledgerStore.findOrCreateDashboardToken(platform, userId);
      notifyUser(platform, userId, {
        text: formatOrdersPendingNewReply(template, { count, dashboardUrl: `${dashboardBaseUrl}/d/${token}` }),
      }).catch((notifyErr) => {
        console.warn("[user-notify] gui thong bao don moi cho xac nhan (bao cao Shopee) that bai:", notifyErr);
      });
    }
  }

  /**
   * Cau hinh ghi don DOC LUC XU LI (khong dung gia tri env dong bang luc khoi dong): admin doi
   * %/nguong/so ngay giam o /admin/settings phai co hieu luc ngay, khong can restart. Dung chung
   * cho form don le, import Shopee va dong bo TikTok - moi noi tu dung rieng thi se co noi quen
   * truyen smallHoldDays.
   */
  function currentOrderConfig(): RecordOrderConfig {
    return {
      ...orderConfig,
      userSharePercent: ledgerStore.getUserSharePercent(orderConfig.userSharePercent),
      firstOrderSharePercent: ledgerStore.getFirstOrderSharePercent(FIRST_ORDER_SHARE_PERCENT_DEFAULT),
      // Doc LUC XU LI chu khong dung gia tri env dong bang luc khoi dong: admin doi nguong/so ngay
      // giam o /admin/settings phai co hieu luc ngay, khong can restart.
      holdConfig: {
        thresholdVnd: ledgerStore.getPayoutHoldThresholdVnd(orderConfig.holdConfig.thresholdVnd),
        holdDays: ledgerStore.getPayoutHoldDays(orderConfig.holdConfig.holdDays),
        smallHoldDays: ledgerStore.getPayoutHoldSmallDays(orderConfig.holdConfig.smallHoldDays ?? 0),
      },
    };
  }

  /**
   * DM 'don ve' (anh + caption) gop theo user sau khi import bao cao Shopee. CHI Shopee: TikTok co tin
   * chu rieng (notifyTiktokOrders, 2026-11-14 chu bot chon "gon hon, khong can anh").
   *
   * `pendingNewByUser`: user co tin don ve VA co don moi cho xac nhan thi cau "con N don dang giao"
   * duoc ghep vao caption/tin du phong cua tin don ve (2026-11-14).
   */
  function notifyShopeeOrdersConfirmed(
    confirmedByUser: UserOrderSummary[],
    pendingNewByUser: ShopeeReportImportResult["pendingNewByUser"]
  ): void {
    const pendingCounts = new Map(pendingNewByUser.map((p) => [notifyUserKey(p.platform, p.userId), p.count]));
    const pendingLineTemplate = ledgerStore.getOrdersPendingNewLineTemplate(ORDERS_PENDING_NEW_LINE_TEMPLATE_DEFAULT);
    for (const summary of confirmedByUser) {
      const pendingLine = formatOrdersPendingNewLine(
        pendingLineTemplate,
        pendingCounts.get(notifyUserKey(summary.platform, summary.userId)) ?? 0
      );
      const { token } = ledgerStore.findOrCreateDashboardToken(summary.platform, summary.userId);
      const dashboardUrl = `${dashboardBaseUrl}/d/${token}`;
      const ordersConfirmedTemplate = ledgerStore.getOrdersConfirmedTemplate(ORDERS_CONFIRMED_TEMPLATE_DEFAULT);
      const captionTemplate = ledgerStore.getOrdersConfirmedCaptionTemplate(
        ORDERS_CONFIRMED_CAPTION_TEMPLATE_DEFAULT
      );
      // So du doc SAU khi importShopeeReport da ghi xong - doc truoc thi anh bao thieu dung
      // cac don vua import.
      const held = heldInBatch(
        summary.platform,
        summary.userId,
        new Set(summary.items.map((i) => i.orderId))
      );
      // No DOC LAP voi lo don nay - co the den tu mot ma don KHAC trong CUNG lan import nay, hoac tu
      // mot lan import TRUOC do. Doc CUNG luc voi availableVnd (sau khi ghi xong) de 2 so nhat quan.
      const debtVnd = ledgerStore.getOutstandingDebtTotal(summary.platform, summary.userId);
      buildOrdersConfirmedNotification({
        items: summary.items,
        availableVnd: ledgerStore.getAvailableBalance(summary.platform, summary.userId),
        withdrawalThresholdVnd: ledgerStore.getWithdrawalThresholdVnd(withdrawalThresholdVnd),
        heldVnd: held?.amountVnd ?? 0,
        heldUnlockDayText: held?.unlockDayText ?? null,
        debtVnd,
        fallbackText: formatOrdersConfirmedReply(
          ordersConfirmedTemplate,
          summary.items,
          dashboardUrl,
          held,
          debtVnd,
          pendingLine
        ),
        captionText: formatOrdersConfirmedCaption(captionTemplate, dashboardUrl, held, debtVnd, pendingLine),
        imageEnabled: orderImageEnabled,
      })
        .then((notification) => notifyUser(summary.platform, summary.userId, notification))
        .catch((notifyErr) => {
          console.warn("[user-notify] gui thong bao gop don moi (bao cao Shopee) that bai:", notifyErr);
        });
    }
  }

  /**
   * Tin bao don TikTok sau moi lan dong bo (2026-11-14, chu bot): MOT tin chu/user gom don moi vao Kha
   * dung + don moi chua vao Kha dung, KHONG anh. Truoc do TikTok dung chung tin anh "don ve" cua Shopee
   * va khong bao gi bao don moi chua giao. Best-effort: loi gui khong lam fail response dong bo.
   */
  function notifyTiktokOrders(result: TiktokOrderImportResult): void {
    const users = new Map<string, { platform: Platform; userId: string }>();
    for (const u of [...result.confirmedByUser, ...result.pendingNewByUser]) {
      users.set(notifyUserKey(u.platform, u.userId), { platform: u.platform, userId: u.userId });
    }
    if (users.size === 0) return;
    const templates = {
      confirmed: ledgerStore.getTiktokOrdersConfirmedTemplate(TIKTOK_ORDERS_CONFIRMED_TEMPLATE_DEFAULT),
      pendingNew: ledgerStore.getTiktokOrdersPendingNewTemplate(TIKTOK_ORDERS_PENDING_NEW_TEMPLATE_DEFAULT),
      footer: ledgerStore.getTiktokOrdersFooterTemplate(TIKTOK_ORDERS_FOOTER_TEMPLATE_DEFAULT),
    };
    for (const [key, { platform, userId }] of users) {
      const confirmed = result.confirmedByUser.find((s) => notifyUserKey(s.platform, s.userId) === key)?.items ?? [];
      const pendingNew = result.pendingNewByUser.find((s) => notifyUserKey(s.platform, s.userId) === key)?.items ?? [];
      const { token } = ledgerStore.findOrCreateDashboardToken(platform, userId);
      // Doc SAU khi importTiktokOrders da ghi xong, giong tin don ve Shopee.
      const held = heldInBatch(platform, userId, new Set(confirmed.map((i) => i.orderId)));
      const text = formatTiktokOrdersNotice(templates, {
        confirmed,
        pendingNew,
        dashboardUrl: `${dashboardBaseUrl}/d/${token}`,
        held,
        debtVnd: confirmed.length > 0 ? ledgerStore.getOutstandingDebtTotal(platform, userId) : 0,
      });
      if (text === null) continue;
      notifyUser(platform, userId, { text }).catch((notifyErr) => {
        console.warn("[user-notify] gui thong bao don TikTok that bai:", notifyErr);
      });
    }
  }

  /**
   * Thong bao no hoan tra + yeu cau rut bi tu huy sau khi mot lan dong bo ghi don xong. Dung CHUNG cho
   * import Shopee va dong bo TikTok - cung mot cau cho cung mot su kien. KHONG gui vao group Zalo: tin
   * hang ngay thuoc nhip import Shopee 9h30.
   */
  function notifyImportOutcomes(result: ImportOutcomesToNotify, merchant: MerchantId): void {
    // Don bi tra hang SAU KHI da tra tien -> no hoan tra. Gui 1 lan cho moi don (bang payout_debts
    // co UNIQUE(merchant, order_id) nen import lai cung bao cao khong sinh no moi -> khong DM lai).
    // Best-effort: loi gui khong duoc lam fail response upload, no da ghi trong DB roi.
    const debtNoticeTemplate = ledgerStore.getPayoutDebtNoticeTemplate(PAYOUT_DEBT_NOTICE_TEMPLATE_DEFAULT);
    for (const debt of result.debtsByUser) {
      const { token } = ledgerStore.findOrCreateDashboardToken(debt.platform, debt.userId);
      notifyUser(debt.platform, debt.userId, {
        text: formatPayoutDebtNotice(debtNoticeTemplate, {
          orderId: debt.orderId,
          amount: debt.amount,
          dashboardUrl: `${dashboardBaseUrl}/d/${token}`,
          // San cua don bi tra: ca lan dong bo deu thuoc MOT san nen nhan tu route goi (xem 2 cho goi).
          merchant,
        }),
      }).catch((notifyErr) => {
        console.warn("[user-notify] gui thong bao don bi tra hang that bai:", notifyErr);
      });
    }
    // Yeu cau rut BI TU DONG HUY vi mot don trong do bao "Da huy" (2026-10-08, yeu cau truc tiep
    // cua user - DAO NGUOC quyet dinh brainstorm ban dau "canh bao admin, admin tu quyet"). Dung
    // LAI dung template/ham da xay cho route huy THU CONG tren /admin/withdrawals (Task 7/12), chi
    // khac nguon goc (import tu dong thay vi admin bam nut) - cung 1 cau cho user doc, khong tao
    // thanh 2 kieu tin nhan rieng cho cung 1 su kien "yeu cau rut cua ban bi huy".
    //
    // RUI RO DA DUOC NGUOI DUNG CHAP NHAN (xem doc comment cua ShopeeReportImportResult.cancelledWithdrawals):
    // neu admin DA chuyen khoan tay nhung CHUA bam "Danh dau da tra" truoc khi import nay chay, tien
    // se bi tinh la "chua chuyen" va quay lai Kha dung cua user - khong co cach nao he thong tu phat
    // hien duoc dieu nay.
    const withdrawalCancelledTemplate = ledgerStore.getWithdrawalCancelledTemplate(
      WITHDRAWAL_CANCELLED_TEMPLATE_DEFAULT
    );
    for (const cancelled of result.cancelledWithdrawals) {
      const { token } = ledgerStore.findOrCreateDashboardToken(cancelled.platform, cancelled.userId);
      notifyUser(cancelled.platform, cancelled.userId, {
        text: formatWithdrawalCancelledReply(withdrawalCancelledTemplate, {
          amount: cancelled.amount,
          reason: "bạn có đơn hàng bị trả lại",
          dashboardUrl: `${dashboardBaseUrl}/d/${token}`,
        }),
      }).catch((notifyErr) => {
        console.warn("[user-notify] gui thong bao tu dong huy yeu cau rut that bai:", notifyErr);
      });
    }
    // Bao CHU BOT (2026-12-16, chu bot chon): truoc do 2 su kien tren CHI DM user, admin khong biet gi -
    // ke ca ca rui ro "da chuyen khoan tay ma chua bam Da tra" o tren. MOT tin gop moi lan, chi khi co
    // don "Dang cho rut -> huy"/"Da rut -> huy". Import lai cung bao cao khong gui lai: ca 2 danh sach
    // rong o lan sau (yeu cau da huy / no UNIQUE theo don).
    const adminNotice = formatImportCancellationsAdminNotice(result.cancellations, getMerchantAdminName(merchant));
    if (adminNotice) {
      notifyAdmin(adminNotice).catch((notifyErr) => {
        console.warn("[admin-notify] gui canh bao don bi huy sau khi vao vi that bai:", notifyErr);
      });
    }
  }

  // Canh bao admin cua duong TikTok: gop theo key trong 15 phut (xem AlertThrottle). Tin DAU luon gui.
  const tiktokAlertThrottle = new AlertThrottle(15 * 60 * 1000);

  /** Lich su moi tab: loc TRONG SQL de moi tab du 20 dong cua minh (xem LedgerStore.listImportHistory). */
  function shopeeHistory() {
    return ledgerStore.listImportHistory(20, ["csv", "single"]);
  }
  function tiktokHistory() {
    return ledgerStore.listImportHistory(20, ["tiktok"]);
  }

  /** undefined khi TikTok tat → renderRecordOrdersPage khong ve the. */
  function tiktokView(result: TiktokOrderImportResult | null = null, error: string | null = null): TiktokCardState | undefined {
    return syncTiktokOrders ? { result, error } : undefined;
  }

  app.post("/admin/record-orders/tiktok-sync", requireAdminAuth, async (_req: Request, res: Response) => {
    if (!syncTiktokOrders) {
      res.status(404).type("text").send("TikTok chua duoc bat (TIKTOK_ENABLED, RIOHUB_API_KEY, RIOHUB_CREATOR_USERNAME).");
      return;
    }

    let result: TiktokOrderImportResult;
    try {
      const fetchStartedAt = performance.now();
      const orders = await syncTiktokOrders();
      const importStartedAt = performance.now();
      result = importTiktokOrders(logStore, ledgerStore, { recordOrderConfig: currentOrderConfig() }, orders);
      console.log(
        `[import] tiktok: ${result.ordersScanned} don, goi RioHub ${Math.round(importStartedAt - fetchStartedAt)} ms, ghi ledger ${Math.round(performance.now() - importStartedAt)} ms`
      );
    } catch (err) {
      console.warn("[tiktok-sync] dong bo don that bai:", err);
      res
        .status(502)
        .type("html")
        .send(
          renderRecordOrdersPage(
            tiktokHistory(),
            null,
            null,
            null,
            navPendingWithdrawals(),
            tiktokView(null, describeRiohubSyncError(err)),
            "tiktok"
          )
        );
      return;
    }

    notifyTiktokOrders(result);
    notifyImportOutcomes(result, "tiktokshop");
    for (const alert of result.alerts) {
      if (tiktokAlertThrottle.shouldSend(alert.key)) {
        notifyAdmin(alert.message).catch((alertErr) => {
          console.warn("[tiktok-sync] gui canh bao admin that bai:", alertErr);
        });
      }
    }
    ledgerStore.recordImportHistory({
      actionType: "tiktok",
      newOrderIds: result.newOrderIds,
      statusTransitions: result.statusTransitions,
    });
    res
      .type("html")
      .send(
        renderRecordOrdersPage(tiktokHistory(), null, null, null, navPendingWithdrawals(), tiktokView(result), "tiktok")
      );
  });

  app.post(
    "/admin/record-orders/shopee-report",
    requireAdminAuth,
    csvUpload.single("file"),
    (req: Request, res: Response) => {
      if (!req.file) {
        res
          .status(422)
          .type("html")
          .send(
            renderRecordOrdersPage(shopeeHistory(), null, null, "Chưa chọn file báo cáo Shopee nào.", navPendingWithdrawals(), tiktokView())
          );
        return;
      }

      const requestOrderConfig = currentOrderConfig();
      // Log thoi gian (2026-12-16): import chay DONG BO, chan ca bot trong luc chay - so that tren Railway
      // la can cu duy nhat de biet co can lam import chay nen hay khong (xem import-bao-cao-shopee.md).
      const importStartedAt = performance.now();
      let result: ReturnType<typeof importShopeeReport>;
      try {
        result = importShopeeReport(
          logStore,
          ledgerStore,
          { recordOrderConfig: requestOrderConfig },
          req.file.buffer.toString("utf8")
        );
      } catch (err) {
        // File thieu cot bat buoc: chua ghi don nao, khong bao group/user, khong ghi lich su.
        if (!(err instanceof InvalidShopeeReportError)) throw err;
        res
          .status(422)
          .type("html")
          .send(renderRecordOrdersPage(shopeeHistory(), null, null, err.userMessage, navPendingWithdrawals(), tiktokView()));
        return;
      }
      console.log(
        `[import] shopee: ${result.ordersScanned} don, ${result.newOrderIds.length} moi, ${Math.round(performance.now() - importStartedAt)} ms, file ${req.file.size} byte`
      );
      notifyShopeeOrdersConfirmed(result.confirmedByUser, result.pendingNewByUser);
      notifyImportOutcomes(result, "shopee");
      notifyNewPendingOrders(
        result.pendingNewByUser,
        new Set(result.confirmedByUser.map((s) => notifyUserKey(s.platform, s.userId)))
      );

      // 2026-09-11 (yeu cau truc tiep cua user): bao CA GROUP biet du lieu hoa hong vua duoc cap nhat,
      // thay vi chi DM rieng tung user co don moi. Gui MOI lan import thanh cong - ke ca khi 0 don moi
      // (quyet dinh cua user: giu nhip thong bao hang ngay) - nen noi dung khong noi gi ve so luong don.
      // Best-effort nhu notifyUser o tren: loi gui khong duoc lam fail response upload cua admin.
      notifyEnabledZaloGroups();

      // Ghi lich su du ket qua co gi thay doi hay khong (0 don moi/0 doi trang thai) - de admin thay
      // "da chay luc nay" thay vi khong thay gi ca, xem comment LedgerStore.recordImportHistory().
      ledgerStore.recordImportHistory({
        actionType: "csv",
        newOrderIds: result.newOrderIds,
        statusTransitions: result.statusTransitions,
      });
      res.type("html").send(renderRecordOrdersPage(shopeeHistory(), null, result, null, navPendingWithdrawals(), tiktokView()));
    }
  );

  app.get("/admin/settings", requireAdminAuth, (req: Request, res: Response) => {
    const currentValues: Record<string, string> = {};
    for (const entry of SETTINGS_REGISTRY) {
      currentValues[entry.key] = ledgerStore.getSetting(entry.key, entry.default);
    }
    const successMessage =
      req.query.saved === "1"
        ? "Đã lưu thay đổi cấu hình thành công."
        : req.query.groupsSaved === "1"
          ? "Đã lưu danh sách group Zalo nhận thông báo."
          : null;
    res.type("html").send(renderSettingsPage(currentValues, null, successMessage, ledgerStore.listZaloGroups(), navPendingWithdrawals()));
  });

  app.post("/admin/settings", requireAdminAuth, (req: Request, res: Response) => {
    const submitted: Record<string, string> = {};
    const errors: string[] = [];

    for (const entry of SETTINGS_REGISTRY) {
      // normalizeNewlines: trinh duyet nop <textarea> len dang CRLF, luu nguyen se lam Zalo desktop
      // hien thi moi dong trong thanh gap doi - xem textNormalize.ts.
      const raw = typeof req.body?.[entry.key] === "string" ? normalizeNewlines(req.body[entry.key]) : "";
      const trimmed = raw.trim();

      if (entry.type === "number") {
        const num = Number(trimmed);
        const outOfRange =
          (entry.min !== undefined && num < entry.min) || (entry.max !== undefined && num > entry.max);
        if (trimmed === "" || !Number.isFinite(num) || outOfRange) {
          const rangeHint =
            entry.min !== undefined && entry.max !== undefined
              ? ` (${entry.min}-${entry.max})`
              : entry.min !== undefined
                ? ` (>= ${entry.min})`
                : "";
          errors.push(`"${entry.label}" phải là số hợp lệ${rangeHint}.`);
        } else {
          submitted[entry.key] = String(Math.round(num));
        }
      } else if (entry.type === "toggle") {
        // Checkbox bi bo tick khong duoc trinh duyet gui len -> vang mat = tat.
        submitted[entry.key] = trimmed === "1" ? "1" : "0";
      } else {
        if (trimmed === "") {
          if (entry.optional) submitted[entry.key] = "";
          else errors.push(`"${entry.label}" không được để trống.`);
        } else if (
          (entry.key === SETTINGS_KEYS.zaloGroupInviteUrl || entry.key === SETTINGS_KEYS.orderGuideVideoUrl) &&
          safeHttpsUrl(trimmed) === null
        ) {
          // Link di thang vao href (trang cong khai /tra-hoa-hong, dashboard user) - chi nhan https://.
          errors.push(`"${entry.label}" phải là một link bắt đầu bằng https://.`);
        } else {
          submitted[entry.key] = trimmed;
        }
      }
    }

    if (errors.length > 0) {
      const previewValues: Record<string, string> = {};
      for (const entry of SETTINGS_REGISTRY) {
        const raw = typeof req.body?.[entry.key] === "string" ? normalizeNewlines(req.body[entry.key]) : "";
        previewValues[entry.key] = submitted[entry.key] ?? raw;
      }
      res
        .status(422)
        .type("html")
        .send(renderSettingsPage(previewValues, errors.join(" "), null, ledgerStore.listZaloGroups(), navPendingWithdrawals()));
      return;
    }

    for (const entry of SETTINGS_REGISTRY) {
      ledgerStore.setSetting(entry.key, submitted[entry.key]);
    }
    res.redirect(303, "/admin/settings?saved=1");
  });

  /**
   * Luu lua chon "group Zalo nhan thong bao" (2026-09-11) - route RIENG voi POST /admin/settings vi
   * danh sach group la du lieu dong tu bang zalo_groups, khong khai bao duoc trong SETTINGS_REGISTRY
   * (xem renderZaloGroupsCard trong adminHtml.ts). Form HTML khong gui ve checkbox bi bo tick, nen
   * body rong = "tat het" - setZaloGroupNotifySelection ghi lai ca danh sach theo dung y nghia do.
   */
  app.post("/admin/settings/zalo-groups", requireAdminAuth, (req: Request, res: Response) => {
    const raw = req.body?.groupIds;
    // express.urlencoded tra ve string khi chi tick 1 group, array khi tick nhieu, undefined khi khong tick gi.
    const groupIds = Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string") : typeof raw === "string" ? [raw] : [];
    // Group VUA duoc tick (chua bat truoc do) = admin vua khai "day la group khach hang" -> lay
    // danh sach thanh vien ngay, de /admin/users co nguoi lien ma khong phai cho restart bot.
    // Doc truoc khi ghi: sau setZaloGroupNotifySelection thi khong con biet group nao la MOI.
    const alreadyEnabled = new Set(ledgerStore.listNotifyEnabledZaloGroups().map((group) => group.groupId));
    const newlyEnabled = groupIds.filter((groupId) => !alreadyEnabled.has(groupId));
    ledgerStore.setZaloGroupNotifySelection(groupIds);
    // Best-effort, KHONG await: bot chua dang nhap hoac Zalo loi khong duoc lam that bai viec luu
    // lua chon cua admin (roster se duoc dong bo o lan dang nhap ke tiep).
    if (syncZaloGroupMembers !== undefined) {
      for (const groupId of newlyEnabled) {
        syncZaloGroupMembers(groupId).catch((err: unknown) => {
          console.warn(`[admin] khong dong bo duoc thanh vien group ${groupId}:`, (err as Error).message);
        });
      }
    }
    res.redirect(303, "/admin/settings?groupsSaved=1");
  });

  registerPartnerRoutes(app, {
    ledgerStore,
    readCookie: (req, name) => parseCookies(req.headers.cookie)[name],
  });
  registerAdminPartnerRoutes(app, { ledgerStore, requireAdminAuth, navPendingWithdrawals });

  registerTipsRoutes(app, {
    ledgerStore,
    tipsImageDir,
    requireAdminAuth,
    isAdminSession,
    navPendingWithdrawals,
  });

  registerCatalogRoutes(app, {
    ledgerStore,
    resolver,
    catalogService,
    requireAdminAuth,
    isAdminSession,
    navPendingWithdrawals,
  });

  registerBroadcastRoutes(app, {
    ledgerStore,
    feature: broadcastFeature,
    requireAdminAuth,
    isAdminSession,
    sessionKey: (req) => parseCookies(req.headers.cookie)[ADMIN_SESSION_COOKIE] ?? null,
    navPendingWithdrawals,
    linkCreatorIds: (userIds) => logStore.userIdsWithSuccessfulLinks("zalo", userIds),
  });

  registerCommissionCheckRoutes(app, {
    ...commissionCheckFeature,
    ledgerStore,
    lookup: commissionCheckFeature?.lookup ?? null,
    rates: {
      taxPercent: orderConfig.taxPercent,
      platformFeePercent: orderConfig.platformFeePercent,
      userSharePercent: orderConfig.userSharePercent,
    },
  });

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    res.status(500).json({
      success: false,
      error: { code: "INTERNAL_ERROR", message: "Loi khong xac dinh, vui long thu lai sau." },
    });
  });

  return app;
}
