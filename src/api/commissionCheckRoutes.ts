import { asyncRoute } from "./requestErrors.js";
import type { Express, Request, Response } from "express";
import { checkCommission, type CommissionCheckRates } from "../core/commissionCheck.js";
import type { CommissionLookup } from "../core/commissionLookup.js";
import type { LedgerStore } from "../core/ledgerStore.js";
import { RateLimiter } from "../core/rateLimiter.js";
import { SETTINGS_KEYS } from "../core/settingsKeys.js";
import type { ParsedProductLink } from "../core/types.js";
import { renderCommissionCheckPage, type CommissionCheckPageData } from "./commissionCheckHtml.js";

/**
 * Route cua trang cong khai /tra-hoa-hong (2026-11-17), tach khoi server.ts (da qua dai).
 *
 * Trang KHONG can dang nhap va moi luot tra la mot luot goi API tra phi cua ben thu ba (addlivetag), nen co HAI
 * lop gioi han: theo IP (mot nguoi bam lien tuc) va tong toan trang (nhieu IP cung quet) - het han muc addlivetag
 * thi tin tra link cua bot trong group cung mat so uoc tinh.
 */

/** Moi IP: 10 luot / 10 phut. */
const PER_IP_MAX = 10;
const PER_IP_WINDOW_MS = 10 * 60_000;
/** Toan trang: 300 luot / gio. */
const GLOBAL_MAX = 300;
const GLOBAL_WINDOW_MS = 60 * 60_000;

/** Phan index.ts (hoac test) truyen vao createServer. */
export interface CommissionCheckFeature {
  lookup: CommissionLookup;
  /** Chi de test tiem vao. */
  parseLink?: (url: string) => Promise<ParsedProductLink>;
  perIpLimiter?: RateLimiter;
  globalLimiter?: RateLimiter;
}

export interface CommissionCheckRoutesDeps extends Omit<CommissionCheckFeature, "lookup"> {
  ledgerStore: LedgerStore;
  /** null khi tra hoa hong tat (COMMISSION_LOOKUP_ENABLED=false hoac thieu key) - trang an form, POST tra 503. */
  lookup: CommissionLookup | null;
  /** Thue/phi tu env; % user doc LIVE tu settings moi request (giong /so-tay). */
  rates: CommissionCheckRates;
}

export function registerCommissionCheckRoutes(app: Express, deps: CommissionCheckRoutesDeps): void {
  const { ledgerStore, lookup } = deps;
  const perIpLimiter = deps.perIpLimiter ?? new RateLimiter(PER_IP_MAX, PER_IP_WINDOW_MS);
  const globalLimiter = deps.globalLimiter ?? new RateLimiter(GLOBAL_MAX, GLOBAL_WINDOW_MS);

  const pageData = (): CommissionCheckPageData => ({
    userSharePercent: ledgerStore.getUserSharePercent(deps.rates.userSharePercent),
    zaloGroupUrl: ledgerStore.getSetting(SETTINGS_KEYS.zaloGroupInviteUrl, ""),
    lookupEnabled: lookup !== null,
  });

  const send = (res: Response, status: number, extra: Partial<CommissionCheckPageData> = {}): void => {
    // Ket qua phu thuoc link vua gui va so lieu doi theo gio - khong de proxy/trinh duyet giu lai.
    res.setHeader("Cache-Control", "no-store");
    res
      .status(status)
      .type("html")
      .send(renderCommissionCheckPage({ ...pageData(), ...extra }));
  };

  app.get("/tra-hoa-hong", (_req: Request, res: Response) => {
    send(res, 200);
  });

  app.post("/tra-hoa-hong", asyncRoute(async (req: Request, res: Response) => {
    const submittedLink = typeof req.body?.link === "string" ? req.body.link : "";
    if (!lookup) {
      send(res, 503);
      return;
    }
    // Theo IP TRUOC: IP da bi chan khong duoc an vao han muc chung cua moi nguoi.
    const ipCheck = perIpLimiter.checkAndRecord(req.ip ?? "unknown");
    if (!ipCheck.allowed) {
      const minutes = Math.ceil(ipCheck.retryAfterSeconds / 60);
      send(res, 429, {
        submittedLink,
        rateLimitMessage: `Bạn tra hơi nhiều rồi, thử lại sau khoảng ${minutes} phút nhé. Trong lúc chờ, bạn gửi link vào group để bot báo cũng được.`,
      });
      return;
    }
    if (!globalLimiter.checkAndRecord("all").allowed) {
      send(res, 429, {
        submittedLink,
        rateLimitMessage: "Trang đang có nhiều người tra cùng lúc, bạn thử lại sau ít phút nhé.",
      });
      return;
    }

    const result = await checkCommission(submittedLink, {
      lookup,
      parseLink: deps.parseLink,
      rates: { ...deps.rates, userSharePercent: pageData().userSharePercent },
    });
    // Khong in link (co the mang tham so theo doi cua khach) - chi ket qua, de biet trang co ai dung khong.
    console.log(`[tra-hoa-hong] kind=${result.kind}`);
    send(res, 200, { submittedLink, result });
  }));
}
