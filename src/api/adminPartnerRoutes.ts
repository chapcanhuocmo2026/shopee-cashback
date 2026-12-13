import type { Express, Request, RequestHandler, Response } from "express";
import type { NavBadges } from "./adminHtml.js";
import { hashPassword } from "../core/adminAuth.js";
import { InvalidPartnerError, PartnerPasswordError } from "../core/errors.js";
import type { LedgerStore } from "../core/ledgerStore.js";
import { PartnerAuth, validatePartnerPassword } from "../core/partnerAuth.js";
import type { Partner, PartnerInput } from "../core/partnerStore.js";
import { todayVnIso } from "../core/vietnamDate.js";
import type { PartnerPayoutStatus } from "../core/partnerPayouts.js";
import {
  markPaidAction,
  partnerFormValues,
  partnerOkToast,
  removeReferralAction,
  renderPartnerDetailPage,
  renderPartnerFormPage,
  renderPartnersListPage,
  renderPayoutAdminDetailPage,
  renderPayoutsAdminPage,
  type PartnerDetailTab,
  type PartnerFormValues,
} from "./adminPartnerHtml.js";
import { parseIsoDateParam } from "./htmlHelpers.js";
import { renderPartnerOverviewBlock, renderPartnerUsersBlock, renderPayoutsTable, type PartnerViewOptions } from "./partnerHtml.js";
import { parsePartnerOrderQuery, partnerOrdersBody, payoutDetailBody } from "./partnerRoutes.js";

export interface AdminPartnerRoutesDeps {
  ledgerStore: LedgerStore;
  requireAdminAuth: RequestHandler;
  navPendingWithdrawals: () => NavBadges;
}

/**
 * Route /admin/doi-tac/* (2026-11-17, spec doi-tac muc 8). Moi thao tac chi doi DU LIEU DOI TAC/REFERRAL - khong
 * cham don da ghi (% da chot theo don). `:id` khong ton tai -> 404.
 */
export function registerAdminPartnerRoutes(app: Express, deps: AdminPartnerRoutesDeps): void {
  const { ledgerStore, requireAdminAuth, navPendingWithdrawals } = deps;
  const auth = new PartnerAuth(ledgerStore.partners);
  const str = (v: unknown): string => (typeof v === "string" ? v : "");
  const num = (v: unknown): number => (typeof v === "string" && v.trim() !== "" ? Number(v) : NaN);

  function formValues(body: Record<string, unknown> | undefined): PartnerFormValues {
    return {
      name: str(body?.name),
      code: str(body?.code),
      username: str(body?.username),
      partnerSharePercent: str(body?.partnerSharePercent),
      userBonusPercent: str(body?.userBonusPercent),
      endDate: str(body?.endDate),
    };
  }

  function toInput(v: PartnerFormValues): PartnerInput {
    const rawEnd = v.endDate.trim();
    return {
      name: v.name,
      code: v.code,
      username: v.username,
      partnerSharePercent: num(v.partnerSharePercent),
      userBonusPercent: num(v.userBonusPercent),
      // Ngay sai dinh dang truyen THANG chuoi de PartnerStore bao "Ngày kết thúc không hợp lệ."
      endDate: rawEnd === "" ? null : (parseIsoDateParam(rawEnd) ?? rawEnd),
    };
  }

  function loadPartner(req: Request, res: Response): Partner | null {
    const partner = ledgerStore.partners.getPartner(String(req.params.id));
    if (!partner) {
      res.status(404).type("html").send("Không tìm thấy đối tác.");
      return null;
    }
    return partner;
  }

  const adminView = (partner: Partner): PartnerViewOptions => ({
    basePath: `/admin/doi-tac/${partner.id}`,
    showUserIds: true,
    showUserFilter: true,
  });

  function sendDetail(
    res: Response,
    status: number,
    partner: Partner,
    tab: PartnerDetailTab,
    sharedBlock: string,
    extra: { notice?: string; error?: string; moveCandidate?: { uid: string; partnerName: string } } = {}
  ): void {
    res
      .status(status)
      .type("html")
      .send(renderPartnerDetailPage({ partner, todayVn: todayVnIso(), tab, sharedBlock, ...extra }, navPendingWithdrawals()));
  }

  const overviewBlock = (partner: Partner) => {
    const today = todayVnIso();
    return renderPartnerOverviewBlock(ledgerStore.partners.getOverview(partner.id, today), today);
  };
  const usersBlock = (partner: Partner) =>
    renderPartnerUsersBlock(ledgerStore.partners.listUsers(partner.id, todayVnIso()), adminView(partner), removeReferralAction(partner.id));

  app.get("/admin/doi-tac", requireAdminAuth, (_req, res) => {
    const today = todayVnIso();
    res.type("html").send(renderPartnersListPage(ledgerStore.partners.listSummaries(today), today, navPendingWithdrawals()));
  });

  // Khai bao TRUOC /:id - neu khong "moi" bi hieu la mot :id.
  app.get("/admin/doi-tac/moi", requireAdminAuth, (_req, res) => {
    const empty: PartnerFormValues = { name: "", code: "", username: "", partnerSharePercent: "", userBonusPercent: "", endDate: "" };
    res.type("html").send(renderPartnerFormPage({ mode: "create", values: empty }, navPendingWithdrawals()));
  });

  app.post("/admin/doi-tac", requireAdminAuth, (req, res) => {
    const values = formValues(req.body);
    const fail = (message: string) =>
      res.status(422).type("html").send(renderPartnerFormPage({ mode: "create", values, error: message }, navPendingWithdrawals()));
    const password = str(req.body?.password);
    const invalidPassword = validatePartnerPassword(password);
    if (invalidPassword) {
      fail(invalidPassword);
      return;
    }
    try {
      const partner = ledgerStore.partners.createPartner({ ...toInput(values), passwordHash: hashPassword(password) });
      res.redirect(303, `/admin/doi-tac/${partner.id}?ok=tao`);
    } catch (err) {
      if (err instanceof InvalidPartnerError) {
        fail(err.userMessage);
        return;
      }
      throw err;
    }
  });

  // --- Lenh thanh toan (2026-11-17). Khai bao TRUOC /:id - neu khong "thanh-toan" bi hieu la mot :id. ---
  const PAYOUT_STATUSES: PartnerPayoutStatus[] = ["pending", "paid", "nothing"];
  const sendPayoutsPage = (res: Response, status: number, query: Request["query"], error?: string) => {
    const filter = PAYOUT_STATUSES.find((s) => s === query.status);
    res
      .status(status)
      .type("html")
      .send(
        renderPayoutsAdminPage(
          { payouts: ledgerStore.partnerPayouts.listPayouts({ status: filter }), status: filter, error, notice: partnerOkToast(query.ok) },
          navPendingWithdrawals()
        )
      );
  };

  app.get("/admin/doi-tac/thanh-toan", requireAdminAuth, (req, res) => {
    sendPayoutsPage(res, 200, req.query);
  });

  app.get("/admin/doi-tac/thanh-toan/:payoutId", requireAdminAuth, (req, res) => {
    const payout = ledgerStore.partnerPayouts.getPayout(String(req.params.payoutId));
    if (!payout) {
      res.status(404).type("html").send("Không tìm thấy lệnh thanh toán.");
      return;
    }
    const view: PartnerViewOptions = { basePath: `/admin/doi-tac/${payout.partnerId}`, showUserIds: true, showUserFilter: true };
    res.type("html").send(
      renderPayoutAdminDetailPage(
        {
          payout,
          detailBlock: payoutDetailBody(ledgerStore, payout, view, `/admin/doi-tac/${payout.partnerId}/thanh-toan`),
          notice: partnerOkToast(req.query.ok),
        },
        navPendingWithdrawals()
      )
    );
  });

  app.post("/admin/doi-tac/thanh-toan/:payoutId/da-chuyen", requireAdminAuth, (req, res) => {
    const id = String(req.params.payoutId);
    if (!ledgerStore.partnerPayouts.getPayout(id)) {
      res.status(404).type("html").send("Không tìm thấy lệnh thanh toán.");
      return;
    }
    try {
      ledgerStore.partnerPayouts.markPaid(id);
    } catch (err) {
      if (err instanceof InvalidPartnerError) {
        sendPayoutsPage(res, 409, {}, err.userMessage);
        return;
      }
      throw err;
    }
    res.redirect(303, `/admin/doi-tac/thanh-toan/${id}?ok=da-chuyen`);
  });

  app.get("/admin/doi-tac/:id/thanh-toan", requireAdminAuth, (req, res) => {
    const partner = loadPartner(req, res);
    if (!partner) return;
    const table = renderPayoutsTable(ledgerStore.partnerPayouts.listPayouts({ partnerId: partner.id }), {
      detailHref: (p) => `/admin/doi-tac/thanh-toan/${p.id}`,
      showPartner: false,
      actions: markPaidAction,
      empty: "Chưa có lệnh thanh toán nào. Lệnh của mỗi tháng được tạo vào ngày 1 tháng sau.",
    });
    sendDetail(res, 200, partner, "payouts", table);
  });

  app.get("/admin/doi-tac/:id", requireAdminAuth, (req, res) => {
    const partner = loadPartner(req, res);
    if (!partner) return;
    sendDetail(res, 200, partner, "overview", overviewBlock(partner), { notice: partnerOkToast(req.query.ok) });
  });

  app.get("/admin/doi-tac/:id/don-hang", requireAdminAuth, (req, res) => {
    const partner = loadPartner(req, res);
    if (!partner) return;
    const parsed = parsePartnerOrderQuery(req.query, ledgerStore, partner.id);
    if (!parsed) {
      res.status(404).type("html").send("Không tìm thấy user này trong đối tác.");
      return;
    }
    sendDetail(res, 200, partner, "orders", partnerOrdersBody(ledgerStore, partner, parsed, adminView(partner)));
  });

  app.get("/admin/doi-tac/:id/user", requireAdminAuth, (req, res) => {
    const partner = loadPartner(req, res);
    if (!partner) return;
    sendDetail(res, 200, partner, "users", usersBlock(partner), { notice: partnerOkToast(req.query.ok) });
  });

  app.get("/admin/doi-tac/:id/sua", requireAdminAuth, (req, res) => {
    const partner = loadPartner(req, res);
    if (!partner) return;
    res
      .type("html")
      .send(renderPartnerFormPage({ mode: "edit", values: partnerFormValues(partner), partnerId: partner.id }, navPendingWithdrawals()));
  });

  app.post("/admin/doi-tac/:id/sua", requireAdminAuth, (req, res) => {
    const partner = loadPartner(req, res);
    if (!partner) return;
    const values = formValues(req.body);
    try {
      ledgerStore.partners.updatePartner(partner.id, toInput(values));
      res.redirect(303, `/admin/doi-tac/${partner.id}?ok=sua`);
    } catch (err) {
      if (err instanceof InvalidPartnerError) {
        res
          .status(422)
          .type("html")
          .send(renderPartnerFormPage({ mode: "edit", values, error: err.userMessage, partnerId: partner.id }, navPendingWithdrawals()));
        return;
      }
      throw err;
    }
  });

  app.post("/admin/doi-tac/:id/mat-khau", requireAdminAuth, (req, res) => {
    const partner = loadPartner(req, res);
    if (!partner) return;
    try {
      auth.resetPassword(partner.id, str(req.body?.password));
      res.redirect(303, `/admin/doi-tac/${partner.id}?ok=mat-khau`);
    } catch (err) {
      if (err instanceof PartnerPasswordError) {
        sendDetail(res, 422, partner, "overview", overviewBlock(partner), { error: err.userMessage });
        return;
      }
      throw err;
    }
  });

  app.post("/admin/doi-tac/:id/ngung", requireAdminAuth, (req, res) => {
    const partner = loadPartner(req, res);
    if (!partner) return;
    ledgerStore.partners.stopPartner(partner.id);
    res.redirect(303, `/admin/doi-tac/${partner.id}?ok=ngung`);
  });

  app.post("/admin/doi-tac/:id/mo-lai", requireAdminAuth, (req, res) => {
    const partner = loadPartner(req, res);
    if (!partner) return;
    ledgerStore.partners.reopenPartner(partner.id);
    res.redirect(303, `/admin/doi-tac/${partner.id}?ok=mo-lai`);
  });

  app.post("/admin/doi-tac/:id/gan-user", requireAdminAuth, (req, res) => {
    const partner = loadPartner(req, res);
    if (!partner) return;
    const uid = str(req.body?.uid).trim();
    if (uid === "") {
      sendDetail(res, 422, partner, "users", usersBlock(partner), { error: "Hãy nhập Zalo uid của user." });
      return;
    }
    const existing = ledgerStore.partners.getReferral("zalo", uid);
    if (existing && existing.partnerId !== partner.id && str(req.body?.move) !== "1") {
      const other = ledgerStore.partners.getPartner(existing.partnerId);
      sendDetail(res, 409, partner, "users", usersBlock(partner), {
        moveCandidate: { uid, partnerName: other?.name ?? "khác" },
      });
      return;
    }
    ledgerStore.partners.assignReferral("zalo", uid, partner.id);
    res.redirect(303, `/admin/doi-tac/${partner.id}/user?ok=gan`);
  });

  app.post("/admin/doi-tac/:id/go-user", requireAdminAuth, (req, res) => {
    const partner = loadPartner(req, res);
    if (!partner) return;
    const referral = ledgerStore.partners.getReferralById(str(req.body?.referralId));
    if (!referral || referral.partnerId !== partner.id) {
      res.status(404).type("html").send("Không tìm thấy user này trong đối tác.");
      return;
    }
    ledgerStore.partners.removeReferral(referral.platform, referral.userId);
    res.redirect(303, `/admin/doi-tac/${partner.id}/user?ok=go`);
  });
}
