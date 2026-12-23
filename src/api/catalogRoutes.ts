import { asyncRoute } from "./requestErrors.js";
import type { Express, Request, RequestHandler, Response } from "express";
import { isCatalogProductVisible } from "../core/catalog.js";
import type { CatalogService } from "../core/catalogService.js";
import { AppError, RateLimitedError } from "../core/errors.js";
import type { LedgerStore } from "../core/ledgerStore.js";
import type { LinkResolverService } from "../core/linkResolverService.js";
import { adminShell, type NavBadges } from "./adminHtml.js";
import { renderAdminCatalogPage, type AdminCatalogPageInput } from "./adminCatalogHtml.js";
import { pageShell, renderInvalidTokenPage } from "./dashboardHtml.js";
import { escapeHtml } from "./htmlHelpers.js";

/**
 * Route cua San pham goi y (2026-11-04), tach khoi server.ts (da qua dai). Xem
 * docs/superpowers/specs/2026-11-04-san-pham-goi-y-design.md muc 6 va 8.
 */

export interface CatalogRoutesDeps {
  ledgerStore: LedgerStore;
  resolver: LinkResolverService;
  /** null khi tra hoa hong (addlivetag) tat - user khong thay khoi nao, trang admin bao can bat. */
  catalogService: CatalogService | null;
  requireAdminAuth: RequestHandler;
  isAdminSession: (req: Request) => boolean;
  navPendingWithdrawals: () => NavBadges;
}

function parseId(raw: string): number | null {
  return /^[0-9]+$/.test(raw) ? Number(raw) : null;
}

function userErrorPage(token: string, message: string): string {
  return pageShell(
    "Không mở được sản phẩm",
    `<div class="card"><p>${escapeHtml(message)}</p>
<p><a href="/d/${encodeURIComponent(token)}#san-pham">← Quay lại trang của bạn</a></p></div>`
  );
}

export function registerCatalogRoutes(app: Express, deps: CatalogRoutesDeps): void {
  const { ledgerStore, resolver, catalogService, requireAdminAuth, navPendingWithdrawals } = deps;

  function sendAdminPage(
    res: Response,
    status: number,
    extra: Partial<Pick<AdminCatalogPageInput, "tab" | "importText" | "importResults" | "errorMessage">> = {}
  ): void {
    res
      .status(status)
      .type("html")
      .send(
        adminShell(
          "catalog",
          "Sản phẩm gợi ý",
          renderAdminCatalogPage({
            products: ledgerStore.listCatalogProducts(),
            tab: extra.tab ?? "manage",
            lookupEnabled: catalogService !== null,
            refreshing: catalogService?.isRefreshing() ?? false,
            importText: extra.importText,
            importResults: extra.importResults,
            errorMessage: extra.errorMessage,
          }),
          navPendingWithdrawals()
        )
      );
  }

  const NOT_FOUND_MESSAGE = "Không tìm thấy sản phẩm này (có thể đã bị xoá).";
  const DISABLED_MESSAGE = "Tính năng chưa bật: cần COMMISSION_LOOKUP_ENABLED=true và ADDLIVETAG_API_KEY.";

  // --- Route ADMIN ---

  app.get("/admin/san-pham", requireAdminAuth, (req: Request, res: Response) => {
    sendAdminPage(res, 200, { tab: req.query.tab === "preview" ? "preview" : "manage" });
  });

  /**
   * Nhap link: tra LAN LUOT tung link nen request co the mat vai chuc giay voi 20 link (moi link toi
   * COMMISSION_LOOKUP_TIMEOUT_MS). Dong chua them duoc (tru "da co") dien lai vao o de admin sua roi thu lai.
   */
  app.post("/admin/san-pham", requireAdminAuth, asyncRoute(async (req: Request, res: Response) => {
    const text = typeof req.body?.links === "string" ? req.body.links : "";
    if (!catalogService) {
      sendAdminPage(res, 409, { errorMessage: DISABLED_MESSAGE, importText: text });
      return;
    }
    const results = await catalogService.importLinks(text);
    const retry = results.filter((r) => r.outcome !== "added" && r.outcome !== "duplicate").map((r) => r.input);
    sendAdminPage(res, 200, { importResults: results, importText: retry.join("\n") });
  }));

  /** Chay NGAM roi quay ve trang ngay - tra lai ca danh sach co the mat vai phut. */
  app.post("/admin/san-pham/refresh", requireAdminAuth, (_req: Request, res: Response) => {
    if (!catalogService) {
      sendAdminPage(res, 409, { errorMessage: DISABLED_MESSAGE });
      return;
    }
    void catalogService.refreshAll();
    res.redirect(303, "/admin/san-pham");
  });

  // PHAI khai bao TRUOC "/admin/san-pham/:id/..." de "reorder" khong bi hieu la mot :id. Route JSON tu kiem tra
  // dang nhap de tra 401 JSON (fetch khong xu ly duoc redirect ve trang login). Cung khuon /admin/tips/reorder.
  app.post("/admin/san-pham/reorder", (req: Request, res: Response) => {
    if (!deps.isAdminSession(req)) {
      res.status(401).json({ ok: false, message: "Chưa đăng nhập hoặc phiên đã hết hạn, hãy tải lại trang." });
      return;
    }
    const ids = req.body?.ids;
    if (!Array.isArray(ids)) {
      res.status(422).json({ ok: false, message: "Danh sách thứ tự không hợp lệ." });
      return;
    }
    try {
      ledgerStore.reorderCatalogProducts(ids as number[]);
      res.json({ ok: true });
    } catch (err) {
      if (err instanceof AppError) {
        res.status(422).json({ ok: false, message: err.userMessage });
        return;
      }
      throw err;
    }
  });

  app.post("/admin/san-pham/:id/active", requireAdminAuth, (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    if (id === null || !ledgerStore.setCatalogProductActive(id, req.body?.active === "1")) {
      sendAdminPage(res, 404, { errorMessage: NOT_FOUND_MESSAGE });
      return;
    }
    res.redirect(303, "/admin/san-pham");
  });

  app.post("/admin/san-pham/:id/delete", requireAdminAuth, (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    if (id === null || !ledgerStore.deleteCatalogProduct(id)) {
      sendAdminPage(res, 404, { errorMessage: NOT_FOUND_MESSAGE });
      return;
    }
    res.redirect(303, "/admin/san-pham");
  });

  // --- Route cho USER ---

  /**
   * Bam the -> link affiliate gan subId cua CHINH user so huu token. Tao link luc bam (khong tao san luc mo
   * trang) de /admin/links chi co luot user that su bam. KHONG goi addlivetag, KHONG giai redirect: so lieu
   * da co trong DB (resolveKnownProduct). 302 THAT sang link rut gon - khong proxy, giu nguyen tracking.
   */
  app.get("/d/:token/sp/:id", asyncRoute(async (req: Request, res: Response) => {
    const token = req.params.token;
    const identity = ledgerStore.getUserByToken(token);
    if (!identity) {
      res.status(404).type("html").send(renderInvalidTokenPage());
      return;
    }
    const id = parseId(req.params.id);
    const product = id === null || !catalogService ? null : ledgerStore.getCatalogProduct(id);
    // San pham da an/xoa (user mo lai trang cu) -> ve lai dashboard thay vi trang loi.
    if (!product || !isCatalogProductVisible(product)) {
      res.redirect(302, `/d/${encodeURIComponent(token)}#san-pham`);
      return;
    }
    try {
      const result = await resolver.resolveKnownProduct({
        platform: identity.platform,
        userId: identity.userId,
        merchant: "shopee",
        productUrl: product.originUrl,
        shopId: product.shopId,
        itemId: product.itemId,
        productName: product.productName,
        commissionAmount: product.commissionAmount,
        sourceContext: "web",
      });
      res.setHeader("Cache-Control", "no-store");
      res.redirect(302, result.affiliateUrl);
    } catch (err) {
      const message = err instanceof AppError ? err.userMessage : "Lỗi không xác định, vui lòng thử lại sau.";
      if (!(err instanceof AppError)) console.error("[catalog] tao link the san pham loi:", err);
      res
        .status(err instanceof RateLimitedError ? 429 : 502)
        .type("html")
        .send(userErrorPage(token, message));
    }
  }));
}
