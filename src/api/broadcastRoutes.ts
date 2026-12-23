import { asyncRoute } from "./requestErrors.js";
import multer from "multer";
import { existsSync } from "node:fs";
import { basename, extname, resolve } from "node:path";
import type { Express, NextFunction, Request, RequestHandler, Response } from "express";
import type { LedgerStore } from "../core/ledgerStore.js";
import { AppError, InvalidBroadcastError } from "../core/errors.js";
import { BROADCAST_START_COUNTDOWN_MS, broadcastVarsFor, toOutgoingImage } from "../core/broadcastService.js";
import type { OutgoingImage } from "../core/notification.js";
import { TIP_IMAGE_MAX_BYTES, deleteTipImage, saveTipImage } from "../core/tipImage.js";
import { parseVnDateTimeLocal } from "../core/vietnamDate.js";
import {
  classifyBroadcastActivity,
  parseBroadcastActivityFilter,
  type BroadcastActivity,
  type BroadcastActivityFilter,
} from "../core/broadcastAudience.js";
import { adminShell, type NavBadges } from "./adminHtml.js";
import {
  renderBroadcastComposePage,
  renderBroadcastDetailPage,
  renderBroadcastHistoryPage,
  type BroadcastDraft,
  type BroadcastMember,
} from "./adminBroadcastHtml.js";

/**
 * Route trang "Thong bao" - gui tin hang loat qua Zalo DM (2026-11-16). Tach khoi server.ts nhu tipsRoutes.ts.
 * Spec: docs/superpowers/specs/2026-11-16-thong-bao-gui-hang-loat-design.md.
 */

/** Phan phu thuoc Zalo, do index.ts dung. undefined = Zalo adapter tat. */
export interface BroadcastFeature {
  imageDir: string;
  dashboardBaseUrl: string;
  defaultUserSharePercent: number;
  /** Thanh vien HIEN TAI cua 1 group, hoi thang Zalo. Nem loi neu bot chua dang nhap. */
  getGroupMembers: (groupId: string) => Promise<string[]>;
  isZaloReady: () => boolean;
  /** Gui thu toi ADMIN_ZALO_USER_ID. Nem InvalidBroadcastError neu chua cau hinh. */
  sendPreview: (message: string, image: OutgoingImage | null) => Promise<void>;
  /**
   * Danh thuc vong gui (khong cho toi lan tick dinh ky). `delayMs` = danh thuc SAU khoang do - dung cho dem nguoc
   * 10s cua "Gui ngay" (chien dich chua duoc gui truoc moc nay du vong gui co chay).
   */
  wake: (delayMs?: number) => void;
  /** So tin gui hom nay (gio VN) + gioi han/ngay (0 = khong gioi han), 2026-12-04. */
  dailyUsage: () => { limit: number; used: number };
}

export interface BroadcastRoutesDeps {
  ledgerStore: LedgerStore;
  feature: BroadcastFeature | undefined;
  requireAdminAuth: RequestHandler;
  isAdminSession: (req: Request) => boolean;
  /** Ma phien admin cua request (cookie) - khoa cua cache danh sach thanh vien. */
  sessionKey: (req: Request) => string | null;
  navPendingWithdrawals: () => NavBadges;
  /** Trong userIds (Zalo), ai da co luot tao link thanh cong - doc tu logStore (DB khac ledger). */
  linkCreatorIds: (userIds: string[]) => Set<string>;
}

/**
 * Cache danh sach thanh vien THEO PHIEN DANG NHAP (2026-11-16, chu bot): hoi Zalo moi lan mo trang rat cham, ma chu
 * bot khong can so chinh xac tuyet doi. Dang nhap lai = phien moi = hoi Zalo lai; nut "Lam moi tu Zalo" bo qua cache.
 * Chi giu toi da MAX_SESSIONS phien (bot chi co 1 tai khoan admin), phien cu nhat bi bo truoc.
 */
class MemberCache {
  private static readonly MAX_SESSIONS = 20;
  private readonly sessions = new Map<string, Map<string, { ids: string[]; fetchedAt: Date }>>();

  get(sessionKey: string, groupId: string): { ids: string[]; fetchedAt: Date } | undefined {
    return this.sessions.get(sessionKey)?.get(groupId);
  }

  set(sessionKey: string, groupId: string, ids: string[], fetchedAt: Date): void {
    let groups = this.sessions.get(sessionKey);
    if (!groups) {
      if (this.sessions.size >= MemberCache.MAX_SESSIONS) {
        const oldest = this.sessions.keys().next().value;
        if (oldest !== undefined) this.sessions.delete(oldest);
      }
      groups = new Map();
      this.sessions.set(sessionKey, groups);
    }
    groups.set(groupId, { ids, fetchedAt });
  }
}

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: TIP_IMAGE_MAX_BYTES } });

function parseUpload(req: Request, res: Response, next: NextFunction): void {
  upload.single("image")(req, res, (err: unknown) => {
    if (err) {
      res.locals.broadcastUploadError =
        err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE"
          ? "Ảnh quá lớn, tối đa 5MB."
          : "Không đọc được file tải lên, hãy thử lại.";
    }
    next();
  });
}

/** Gia tri form co the la chuoi hoac mang (nhieu checkbox cung ten). */
function asArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === "string");
  return typeof value === "string" && value !== "" ? [value] : [];
}

function userMessageOf(err: unknown): string {
  if (err instanceof AppError) return err.userMessage;
  console.error("[broadcast] loi khong xac dinh:", err);
  return "Lỗi không xác định, vui lòng thử lại sau.";
}

function parseId(raw: string): number | null {
  return /^[0-9]+$/.test(raw) ? Number(raw) : null;
}

const IMAGE_EXTS = new Set([".jpg", ".png", ".webp"]);

export function registerBroadcastRoutes(app: Express, deps: BroadcastRoutesDeps): void {
  const { ledgerStore, feature, requireAdminAuth, navPendingWithdrawals } = deps;
  const broadcasts = ledgerStore.broadcasts;
  const memberCache = new MemberCache();

  function send(res: Response, status: number, title: string, body: string): void {
    res.status(status).type("html").send(adminShell("broadcast", title, body, navPendingWithdrawals()));
  }

  /** Group khach hang da chon (chi nhan id thuoc danh sach group khach hang - query string go tay duoc). */
  function selectedCustomerGroups(ids: string[]) {
    const wanted = new Set(ids);
    return ledgerStore.listNotifyEnabledZaloGroups().filter((g) => wanted.has(g.groupId));
  }

  /**
   * Hoi Zalo thanh vien cua tung group roi gop: nguoi o nhieu group chi 1 dong (kem ten moi group). Loi 1 group
   * -> bao loi ca khung, khong hien danh sach thieu (admin se tuong group kia khong co ai).
   */
  async function loadMembers(
    groupIds: string[],
    sessionKey: string | null,
    refresh: boolean
  ): Promise<{ members: BroadcastMember[] | null; error?: string; fetchedAt?: Date }> {
    const groups = selectedCustomerGroups(groupIds);
    if (groups.length === 0) return { members: null };
    if (!feature) return { members: null };
    const byUser = new Map<string, string[]>();
    let oldest: Date | undefined;
    for (const group of groups) {
      let ids: string[];
      try {
        const cached = sessionKey !== null && !refresh ? memberCache.get(sessionKey, group.groupId) : undefined;
        if (cached) {
          ids = cached.ids;
          if (oldest === undefined || cached.fetchedAt < oldest) oldest = cached.fetchedAt;
        } else {
          ids = await feature.getGroupMembers(group.groupId);
          const now = new Date();
          if (sessionKey !== null) memberCache.set(sessionKey, group.groupId, ids, now);
          if (oldest === undefined || now < oldest) oldest = now;
        }
      } catch (err) {
        console.warn(`[broadcast] khong lay duoc thanh vien group ${group.groupId}:`, (err as Error).message);
        return {
          members: null,
          error: feature.isZaloReady()
            ? `Không lấy được danh sách thành viên của group “${group.name || group.groupId}” từ Zalo, hãy thử lại.`
            : "Bot Zalo chưa đăng nhập nên chưa lấy được danh sách thành viên.",
        };
      }
      for (const id of ids) byUser.set(id, [...(byUser.get(id) ?? []), group.name || group.groupId]);
    }
    const userIds = [...byUser.keys()];
    const profiles = ledgerStore.getUserProfiles("zalo", userIds);
    const excluded = broadcasts.listExcludedUserIds();
    const withLinks = deps.linkCreatorIds(userIds);
    const withOrders = ledgerStore.userIdsWithOrders("zalo", userIds);
    const members = userIds.map((userId) => ({
      userId,
      displayName: profiles.get(userId)?.displayName ?? null,
      avatarUrl: profiles.get(userId)?.avatarUrl ?? null,
      groupNames: byUser.get(userId) ?? [],
      excluded: excluded.has(userId),
      activity: classifyBroadcastActivity(withLinks.has(userId), withOrders.has(userId)),
    }));
    // Nguoi duoc tick san len truoc, roi theo ten - danh sach dai thi nguoi bi loai tru nam cuoi.
    members.sort(
      (a, b) =>
        Number(a.excluded) - Number(b.excluded) ||
        (a.displayName ?? "\uffff").localeCompare(b.displayName ?? "\uffff", "vi")
    );
    return { members, fetchedAt: oldest };
  }

  async function renderCompose(
    req: Request,
    res: Response,
    status: number,
    groupIds: string[],
    activityFilter: BroadcastActivityFilter,
    extra: { draft?: BroadcastDraft; errorMessage?: string } = {},
    refresh = false
  ): Promise<void> {
    const loaded = await loadMembers(groupIds, deps.sessionKey(req), refresh);
    const { error, fetchedAt } = loaded;
    // Dem theo TUNG nhom tren danh sach DAY DU (truoc khi loc) de o chon hien "(N)" cho moi lua chon.
    let activityCounts: Record<BroadcastActivity, number> | null = null;
    if (loaded.members) {
      activityCounts = { "no-link": 0, "link-no-order": 0, "has-order": 0 };
      for (const m of loaded.members) activityCounts[m.activity] += 1;
    }
    const members =
      loaded.members && activityFilter !== "all"
        ? loaded.members.filter((m) => m.activity === activityFilter)
        : loaded.members;
    const firstChosen =
      members?.find((m) => (extra.draft?.recipients ? extra.draft.recipients.includes(m.userId) : !m.excluded)) ??
      members?.[0];
    const previewVars =
      feature && firstChosen
        ? broadcastVarsFor(ledgerStore, firstChosen.userId, feature.dashboardBaseUrl, feature.defaultUserSharePercent)
        : null;
    send(
      res,
      status,
      "Thông báo",
      renderBroadcastComposePage({
        available: feature !== undefined,
        zaloReady: feature?.isZaloReady() ?? false,
        dailyLimit: feature?.dailyUsage().limit ?? 0,
        groups: ledgerStore.listNotifyEnabledZaloGroups(),
        selectedGroupIds: selectedCustomerGroups(groupIds).map((g) => g.groupId),
        members,
        membersError: error,
        membersFetchedAt: fetchedAt?.toISOString() ?? null,
        activityFilter,
        activityCounts,
        countdownSeconds: BROADCAST_START_COUNTDOWN_MS / 1000,
        previewVars,
        ...extra,
      })
    );
  }

  function groupNamesMap(): Map<string, string> {
    return new Map(ledgerStore.listZaloGroups().map((g) => [g.groupId, g.name]));
  }

  app.get("/admin/thong-bao", requireAdminAuth, asyncRoute(async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (req.query.tab === "history") {
        send(
          res,
          200,
          "Thông báo",
          renderBroadcastHistoryPage({ campaigns: broadcasts.listCampaigns(), groupNames: groupNamesMap() })
        );
        return;
      }
      await renderCompose(
        req,
        res,
        200,
        asArray(req.query.g),
        parseBroadcastActivityFilter(req.query.seg),
        {},
        req.query.refresh === "1"
      );
    } catch (err) {
      next(err);
    }
  }));

  app.post("/admin/thong-bao", requireAdminAuth, parseUpload, asyncRoute(async (req: Request, res: Response, next: NextFunction) => {
    const groupIds = asArray(req.body?.groupIds);
    const draft: BroadcastDraft = {
      message: typeof req.body?.message === "string" ? req.body.message : "",
      recipients: asArray(req.body?.recipients),
      mode: req.body?.mode === "schedule" ? "schedule" : "now",
      scheduledAt: typeof req.body?.scheduledAt === "string" ? req.body.scheduledAt : "",
    };
    if (!feature) {
      res.status(409).type("text").send("Tính năng cần Zalo adapter đang chạy.");
      return;
    }
    let savedImage: string | null = null;
    try {
      if (typeof res.locals.broadcastUploadError === "string") {
        throw new InvalidBroadcastError(res.locals.broadcastUploadError);
      }
      let scheduledAt: string | null = null;
      if (draft.mode === "schedule") {
        const at = parseVnDateTimeLocal(draft.scheduledAt);
        if (at === null) throw new InvalidBroadcastError("Hãy chọn ngày giờ gửi hợp lệ.");
        if (at.getTime() <= Date.now()) throw new InvalidBroadcastError("Giờ hẹn phải ở tương lai.");
        scheduledAt = at.toISOString();
      }
      if (req.file) savedImage = saveTipImage(feature.imageDir, req.file.buffer);
      const profiles = ledgerStore.getUserProfiles("zalo", draft.recipients ?? []);
      const campaign = broadcasts.createCampaign({
        message: draft.message,
        imagePath: savedImage,
        groupIds: selectedCustomerGroups(groupIds).map((g) => g.groupId),
        scheduledAt,
        recipients: (draft.recipients ?? []).map((userId) => ({
          userId,
          displayName: profiles.get(userId)?.displayName ?? "",
        })),
        // "Gui ngay" van dem nguoc 10s O SERVER: trong khoang do vong gui khong dong toi, huy la khong tin nao di ra.
        startDelayMs: BROADCAST_START_COUNTDOWN_MS,
      });
      // Danh thuc NGAY sau moc dem nguoc (khong cho tick 15s) - wake som hon cung vo hai, vong gui tu bo qua.
      if (campaign.status === "sending") feature.wake(BROADCAST_START_COUNTDOWN_MS + 500);
      res.redirect(303, `/admin/thong-bao/${campaign.id}?created=1`);
    } catch (err) {
      deleteTipImage(feature.imageDir, savedImage);
      try {
        await renderCompose(req, res, 422, groupIds, parseBroadcastActivityFilter(req.body?.seg), {
          draft,
          errorMessage: userMessageOf(err),
        });
      } catch (renderErr) {
        next(renderErr);
      }
    }
  }));

  // JSON (fetch tu trang) - tu kiem tra dang nhap de tra 401 JSON thay vi redirect. Kiem TRUOC parseUpload
  // (2026-12-09, ra soat bao mat): de multer doc file truoc thi nguoi chua dang nhap van giu duoc ket noi va bat server
  // dem upload toi 5MB vao RAM.
  const requireAdminJson = (req: Request, res: Response, next: NextFunction): void => {
    if (!deps.isAdminSession(req)) {
      res.status(401).json({ ok: false, message: "Phiên đăng nhập đã hết hạn, hãy tải lại trang." });
      return;
    }
    next();
  };
  app.post("/admin/thong-bao/test", requireAdminJson, parseUpload, asyncRoute(async (req: Request, res: Response) => {
    if (!feature) {
      res.status(409).json({ ok: false, message: "Tính năng cần Zalo adapter đang chạy." });
      return;
    }
    try {
      if (typeof res.locals.broadcastUploadError === "string") {
        throw new InvalidBroadcastError(res.locals.broadcastUploadError);
      }
      const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
      if (message === "") throw new InvalidBroadcastError("Hãy soạn nội dung trước.");
      let image: OutgoingImage | null = null;
      if (req.file) {
        image = toOutgoingImage(req.file.buffer);
        if (image === null) throw new InvalidBroadcastError("Ảnh phải là JPG, PNG hoặc WebP.");
      }
      if (!feature.isZaloReady()) throw new InvalidBroadcastError("Bot Zalo chưa đăng nhập.");
      await feature.sendPreview(message, image);
      res.json({ ok: true, message: "Đã gửi thử tới Zalo của bạn." });
    } catch (err) {
      const status = err instanceof AppError ? 422 : 502;
      const text =
        err instanceof AppError ? err.userMessage : `Zalo không nhận tin gửi thử: ${(err as Error).message}`;
      if (!(err instanceof AppError)) console.warn("[broadcast] gui thu that bai:", (err as Error).message);
      res.status(status).json({ ok: false, message: text });
    }
  }));

  app.post("/admin/thong-bao/exclusions", (req: Request, res: Response) => {
    if (!deps.isAdminSession(req)) {
      res.status(401).json({ ok: false, message: "Phiên đăng nhập đã hết hạn, hãy tải lại trang." });
      return;
    }
    const userId = typeof req.body?.userId === "string" ? req.body.userId.trim() : "";
    if (userId === "" || typeof req.body?.excluded !== "boolean") {
      res.status(422).json({ ok: false, message: "Dữ liệu không hợp lệ." });
      return;
    }
    broadcasts.setExcluded(userId, req.body.excluded);
    res.json({ ok: true });
  });

  // Anh cua chien dich: can dang nhap (tin co the chua noi dung chua cong bo). basename() chan '../'.
  app.get("/admin/thong-bao/images/:filename", requireAdminAuth, (req: Request, res: Response) => {
    const filename = basename(req.params.filename);
    if (!feature || !IMAGE_EXTS.has(extname(filename).toLowerCase())) {
      res.status(404).send("Not found");
      return;
    }
    const fullPath = resolve(feature.imageDir, filename);
    if (!existsSync(fullPath)) {
      res.status(404).send("Not found");
      return;
    }
    res.setHeader("Cache-Control", "private, max-age=86400");
    res.sendFile(fullPath);
  });

  app.get("/admin/thong-bao/:id", requireAdminAuth, (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    const campaign = id === null ? null : broadcasts.getCampaign(id);
    if (campaign === null) {
      res.redirect(303, "/admin/thong-bao?tab=history");
      return;
    }
    // "Gui ngay" vua tao thi khung dem nguoc tu giai thich, khong can them thong bao.
    const notice =
      req.query.created === "1"
        ? campaign.status === "scheduled"
          ? "Đã hẹn giờ gửi."
          : undefined
        : typeof req.query.notice === "string"
          ? req.query.notice
          : undefined;
    send(
      res,
      200,
      "Thông báo",
      renderBroadcastDetailPage({
        campaign,
        recipients: broadcasts.listRecipients(campaign.id),
        groupNames: groupNamesMap(),
        zaloReady: feature?.isZaloReady() ?? false,
        dailyUsage: feature?.dailyUsage(),
        notice,
      })
    );
  });

  const ACTIONS: Record<string, (id: number) => string | null> = {
    stop: (id) => (broadcasts.stopCampaign(id) ? "Đã dừng. Người chưa nhận vẫn nằm trong hàng đợi, bấm “Tiếp tục gửi” để gửi nốt." : null),
    resume: (id) => {
      if (!broadcasts.resumeCampaign(id)) return null;
      feature?.wake();
      return "Đã tiếp tục gửi.";
    },
    cancel: (id) => {
      if (broadcasts.cancelSchedule(id)) return "Đã huỷ hẹn giờ.";
      if (broadcasts.cancelBeforeStart(id)) return "Đã huỷ. Không tin nhắn nào được gửi đi.";
      return null;
    },
    retry: (id) => {
      const count = broadcasts.retryUndelivered(id);
      if (count === 0) return null;
      feature?.wake();
      return `Đang gửi lại cho ${count} người.`;
    },
  };

  app.post("/admin/thong-bao/:id/:action", requireAdminAuth, (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    const run = Object.hasOwn(ACTIONS, req.params.action) ? ACTIONS[req.params.action] : undefined;
    if (id === null || run === undefined || broadcasts.getCampaign(id) === null) {
      res.redirect(303, "/admin/thong-bao?tab=history");
      return;
    }
    const notice = run(id) ?? "Trạng thái đã thay đổi trước đó, hãy xem lại.";
    res.redirect(303, `/admin/thong-bao/${id}?notice=${encodeURIComponent(notice)}`);
  });
}
