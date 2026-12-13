import type { Express, NextFunction, Request, Response } from "express";
import type { LedgerStore } from "../core/ledgerStore.js";
import { PartnerAuth, PARTNER_SESSION_TTL_MS } from "../core/partnerAuth.js";
import { PartnerPasswordError } from "../core/errors.js";
import type { Partner, PartnerOrderFilters } from "../core/partnerStore.js";
import type { PartnerShareStatus } from "../core/partnerStatus.js";
import { RateLimiter } from "../core/rateLimiter.js";
import { todayVnIso } from "../core/vietnamDate.js";
import { parseIsoDateParam } from "./htmlHelpers.js";
import {
  partnerShell,
  renderPartnerChangePasswordPage,
  renderPartnerLoginPage,
  renderPartnerOrdersBlock,
  renderPartnerOverviewBlock,
  renderPartnerUsersBlock,
  renderPayoutDetailBlock,
  renderPayoutsTable,
  type PartnerViewOptions,
} from "./partnerHtml.js";
import type { PartnerPayout } from "../core/partnerPayouts.js";

/**
 * Trang doi tac /doi-tac/* (2026-11-17, spec doi-tac muc 7). TACH HAN khoi /admin: cookie rieng (Path=/doi-tac),
 * bang phien rieng, rate limiter rieng. MOI truy van loc theo partner_id LAY TU PHIEN - khong bao gio tu query
 * string; `ref` khong thuoc doi tac dang dang nhap -> 404 (khong lo la ref do co ton tai).
 */
export const PARTNER_SESSION_COOKIE = "partner_session";
export const PARTNER_ORDERS_PER_PAGE = 50;
const VALID_STATUSES: PartnerShareStatus[] = ["pending", "available", "cancelled"];
// 5 lan / 15 phut moi IP - cung muc voi admin nhung DEM RIENG (key "partner:<ip>", limiter rieng).
const LOGIN_MAX_ATTEMPTS = 5;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

/** Doc bo loc trang don - dung chung voi trang chi tiet doi tac cua admin. null = ref khong thuoc doi tac nay. */
export function parsePartnerOrderQuery(
  query: Request["query"],
  ledgerStore: LedgerStore,
  partnerId: string
): { filters: PartnerOrderFilters & { ref?: string }; page: number } | null {
  const filters: PartnerOrderFilters & { ref?: string } = {
    fromDate: parseIsoDateParam(query.from),
    toDate: parseIsoDateParam(query.to),
  };
  // Chi nhan dang ngay (o datetime-local cua parseIsoDateParam khong co y nghia o day).
  if (filters.fromDate && filters.fromDate.length !== 10) filters.fromDate = undefined;
  if (filters.toDate && filters.toDate.length !== 10) filters.toDate = undefined;
  if (typeof query.status === "string" && VALID_STATUSES.includes(query.status as PartnerShareStatus)) {
    filters.status = query.status as PartnerShareStatus;
  }
  if (typeof query.ref === "string" && query.ref !== "") {
    const referral = ledgerStore.partners.getReferralById(query.ref);
    if (!referral || referral.partnerId !== partnerId) return null;
    filters.ref = referral.id;
    filters.platform = referral.platform;
    filters.userId = referral.userId;
  }
  const rawPage = typeof query.page === "string" ? Number(query.page) : 1;
  const page = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;
  return { filters, page };
}

/**
 * Than trang Don hang cho 1 doi tac - dung chung voi admin (/admin/doi-tac/:id/don-hang). Trang vuot qua trang cuoi
 * thi ve trang cuoi.
 */
export function partnerOrdersBody(
  ledgerStore: LedgerStore,
  partner: Partner,
  parsed: { filters: PartnerOrderFilters & { ref?: string }; page: number },
  view: PartnerViewOptions
): string {
  const today = todayVnIso();
  const totalRows = ledgerStore.partners.countOrders(partner.id, parsed.filters, today);
  const totalPages = Math.max(1, Math.ceil(totalRows / PARTNER_ORDERS_PER_PAGE));
  const page = Math.min(parsed.page, totalPages);
  return renderPartnerOrdersBlock({
    rows: ledgerStore.partners.listOrders(partner.id, parsed.filters, today, {
      limit: PARTNER_ORDERS_PER_PAGE,
      offset: (page - 1) * PARTNER_ORDERS_PER_PAGE,
    }),
    filters: parsed.filters,
    users: ledgerStore.partners.listUsers(partner.id, today),
    shareTotal: ledgerStore.partners.sumOrdersShare(partner.id, parsed.filters, today),
    page,
    totalPages,
    totalRows,
    view,
    todayVn: today,
  });
}

/** Than trang chi tiet 1 lenh thanh toan - dung chung voi admin. */
export function payoutDetailBody(ledgerStore: LedgerStore, payout: PartnerPayout, view: PartnerViewOptions, backHref: string): string {
  const today = todayVnIso();
  return renderPayoutDetailBlock({
    payout,
    orders: ledgerStore.partners.listOrders(payout.partnerId, { payoutId: payout.id }, today),
    clawbacks: ledgerStore.partners.listOrders(payout.partnerId, { clawbackPayoutId: payout.id }, today),
    view,
    todayVn: today,
    backHref,
  });
}

export function registerPartnerRoutes(
  app: Express,
  deps: { ledgerStore: LedgerStore; readCookie: (req: Request, name: string) => string | undefined }
): void {
  const { ledgerStore } = deps;
  const auth = new PartnerAuth(ledgerStore.partners);
  const loginLimiter = new RateLimiter(LOGIN_MAX_ATTEMPTS, LOGIN_WINDOW_MS);
  const cookieOptions = { httpOnly: true, sameSite: "lax" as const, path: "/doi-tac" };
  const view: PartnerViewOptions = { basePath: "/doi-tac", showUserIds: false, showUserFilter: false };

  // Doi tac dang dang nhap nam o res.locals.partner (khong mo rong kieu Request cua Express).
  function requirePartner(req: Request, res: Response, next: NextFunction): void {
    const partnerId = auth.partnerIdFor(deps.readCookie(req, PARTNER_SESSION_COOKIE));
    const partner = partnerId ? ledgerStore.partners.getPartner(partnerId) : null;
    if (!partner) {
      res.redirect(303, "/doi-tac/login");
      return;
    }
    res.locals.partner = partner;
    next();
  }
  const current = (res: Response): Partner => res.locals.partner as Partner;

  const tooMany = (retryAfterSeconds: number) =>
    `Thử sai quá nhiều lần, vui lòng đợi ${Math.ceil(retryAfterSeconds / 60)} phút rồi thử lại.`;
  const rateKey = (req: Request) => `partner:${req.ip ?? "unknown"}`;

  app.get("/doi-tac/login", (req, res) => {
    const ok = req.query["doi-mat-khau"] === "ok";
    res
      .type("html")
      .send(renderPartnerLoginPage(undefined, ok ? "Đã đổi mật khẩu. Hãy đăng nhập lại bằng mật khẩu mới." : undefined));
  });

  app.post("/doi-tac/login", (req, res) => {
    const rate = loginLimiter.checkAndRecord(rateKey(req));
    if (!rate.allowed) {
      res.status(429).type("html").send(renderPartnerLoginPage(tooMany(rate.retryAfterSeconds)));
      return;
    }
    const username = typeof req.body?.username === "string" ? req.body.username : "";
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    const session = auth.login(username, password);
    if (!session) {
      res.status(401).type("html").send(renderPartnerLoginPage("Sai tên đăng nhập hoặc mật khẩu."));
      return;
    }
    // Secure khi request den qua HTTPS (2026-12-09) - chay local qua http van dang nhap duoc.
    res.cookie(PARTNER_SESSION_COOKIE, session.token, { ...cookieOptions, secure: req.secure, maxAge: PARTNER_SESSION_TTL_MS });
    res.redirect(303, "/doi-tac");
  });

  app.post("/doi-tac/logout", (req, res) => {
    auth.logout(deps.readCookie(req, PARTNER_SESSION_COOKIE));
    res.clearCookie(PARTNER_SESSION_COOKIE, cookieOptions);
    res.redirect(303, "/doi-tac/login");
  });

  app.get("/doi-tac", requirePartner, (_req, res) => {
    const partner = current(res);
    const today = todayVnIso();
    res
      .type("html")
      .send(
        partnerShell(
          "overview",
          "Tổng quan",
          partner.name,
          renderPartnerOverviewBlock(ledgerStore.partners.getOverview(partner.id, today), today)
        )
      );
  });

  app.get("/doi-tac/don-hang", requirePartner, (req, res) => {
    const partner = current(res);
    const parsed = parsePartnerOrderQuery(req.query, ledgerStore, partner.id);
    if (!parsed) {
      res
        .status(404)
        .type("html")
        .send(partnerShell("orders", "Đơn hàng", partner.name, `<p class="text-sm text-slate-600">Không tìm thấy user này.</p>`));
      return;
    }
    res.type("html").send(partnerShell("orders", "Đơn hàng", partner.name, partnerOrdersBody(ledgerStore, partner, parsed, view)));
  });

  app.get("/doi-tac/user", requirePartner, (_req, res) => {
    const partner = current(res);
    const users = ledgerStore.partners.listUsers(partner.id, todayVnIso());
    res.type("html").send(partnerShell("users", "User giới thiệu", partner.name, renderPartnerUsersBlock(users, view)));
  });

  app.get("/doi-tac/thanh-toan", requirePartner, (_req, res) => {
    const partner = current(res);
    const table = renderPayoutsTable(ledgerStore.partnerPayouts.listPayouts({ partnerId: partner.id }), {
      detailHref: (p) => `/doi-tac/thanh-toan/${p.id}`,
      showPartner: false,
      empty: "Chưa có lệnh thanh toán nào. Lệnh của mỗi tháng được tạo vào ngày 1 tháng sau.",
    });
    const intro = `<p class="mb-3 mt-0 text-xs text-slate-500">Ngày 1 mỗi tháng hệ thống tổng hợp phần của bạn từ các đơn vào Khả dụng trong tháng trước. Đơn khách trả hàng sau khi đã chuyển tiền sẽ được trừ ở lệnh tháng sau.</p>`;
    res.type("html").send(partnerShell("payouts", "Lịch sử thanh toán", partner.name, intro + table));
  });

  app.get("/doi-tac/thanh-toan/:payoutId", requirePartner, (req, res) => {
    const partner = current(res);
    const payout = ledgerStore.partnerPayouts.getPayout(String(req.params.payoutId));
    // Lenh cua doi tac khac tra 404 y nhu lenh khong ton tai (khong lo la id do co that).
    if (!payout || payout.partnerId !== partner.id) {
      res
        .status(404)
        .type("html")
        .send(partnerShell("payouts", "Lịch sử thanh toán", partner.name, `<p class="text-sm text-slate-600">Không tìm thấy lệnh thanh toán này.</p>`));
      return;
    }
    res.type("html").send(partnerShell("payouts", "Lịch sử thanh toán", partner.name, payoutDetailBody(ledgerStore, payout, view, "/doi-tac/thanh-toan")));
  });

  app.get("/doi-tac/doi-mat-khau", requirePartner, (_req, res) => {
    res.type("html").send(renderPartnerChangePasswordPage(current(res).name));
  });

  app.post("/doi-tac/doi-mat-khau", requirePartner, (req, res) => {
    const partner = current(res);
    // Cung limiter voi dang nhap: limiter rieng se nhan doi so lan doan mat khau moi IP (bai hoc cua admin).
    const rate = loginLimiter.checkAndRecord(rateKey(req));
    if (!rate.allowed) {
      res.status(429).type("html").send(renderPartnerChangePasswordPage(partner.name, tooMany(rate.retryAfterSeconds)));
      return;
    }
    const field = (name: string): string => (typeof req.body?.[name] === "string" ? req.body[name] : "");
    try {
      auth.changePassword(partner.id, field("currentPassword"), field("newPassword"), field("confirmPassword"));
    } catch (err) {
      if (err instanceof PartnerPasswordError) {
        res
          .status(err.wrongCurrentPassword ? 401 : 422)
          .type("html")
          .send(renderPartnerChangePasswordPage(partner.name, err.userMessage));
        return;
      }
      throw err;
    }
    res.clearCookie(PARTNER_SESSION_COOKIE, cookieOptions);
    res.redirect(303, "/doi-tac/login?doi-mat-khau=ok");
  });
}
