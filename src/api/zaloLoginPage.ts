import type { Express, Request } from "express";
import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { FAVICON_LINK, escapeHtml } from "./htmlHelpers.js";

/**
 * Trang /admin/zalo-dang-nhap (goi ban, 2026-12-13): quet QR dang nhap Zalo NGAY TREN WEB.
 *
 * Bot chua co session thi `loginWithQr` (zalo/bot.ts) luu anh QR ra `qrPath` tren volume va tu tao lai khi het han
 * (~100 giay). Truoc day muon xem anh do phai `railway ssh` + base64, hoac quet tren laptop roi chep file session
 * len volume - nguoi khong lap trinh khong lam duoc. Trang nay chi DOC file anh do + trang thai dang nhap, khong
 * dung toi luong dang nhap. Anh QR la quyen dang nhap tai khoan Zalo -> bat buoc phien admin, `no-store`.
 */
export interface ZaloLoginAccount {
  label: string;
  qrPath: string;
  isLoggedIn(): boolean;
}

/** QR cu hon moc nay coi nhu da het han (zca-js tao lai moi ~100 giay) - khong hien de khach khong quet ma chet. */
export const ZALO_QR_FRESH_MS = 3 * 60_000;

function freshQrMtime(account: ZaloLoginAccount): number | null {
  try {
    if (!existsSync(account.qrPath)) return null;
    const mtime = statSync(account.qrPath).mtimeMs;
    return Date.now() - mtime <= ZALO_QR_FRESH_MS ? mtime : null;
  } catch {
    return null;
  }
}

function renderPage(accounts: ZaloLoginAccount[]): string {
  let anyPending = false;
  const cards = accounts
    .map((account, index) => {
      const label = escapeHtml(account.label);
      if (account.isLoggedIn()) {
        return `<section class="card"><h2>${label}</h2><p class="ok">✅ Đã đăng nhập</p></section>`;
      }
      anyPending = true;
      const mtime = freshQrMtime(account);
      if (mtime === null) {
        return `<section class="card"><h2>${label}</h2><p class="wait">Đang chờ bot tạo mã QR… Trang tự tải lại sau vài giây.</p></section>`;
      }
      return `<section class="card"><h2>${label}</h2>
<img class="qr" src="/admin/zalo-dang-nhap/qr/${index}.png?v=${Math.floor(mtime)}" alt="Mã QR đăng nhập Zalo cho ${label}">
<p>Mở Zalo trên điện thoại <b>bằng đúng tài khoản dành cho “${label}”</b> → biểu tượng quét mã → quét mã trên, rồi bấm Đăng nhập trên điện thoại.</p></section>`;
    })
    .join("\n");
  const body =
    accounts.length === 0
      ? `<section class="card"><p>Bot Zalo đang tắt. Đặt biến môi trường <code>ZALO_GROUP_ENABLED=true</code> rồi deploy lại.</p></section>`
      : cards;
  return `<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
${anyPending ? '<meta http-equiv="refresh" content="5">' : ""}
<title>Đăng nhập Zalo cho bot</title>
${FAVICON_LINK}
<style>
body{font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#f1f5f9;color:#0f172a;margin:0;padding:24px}
main{max-width:720px;margin:0 auto}h1{font-size:1.4rem;margin:0 0 4px}.sub{color:#475569;margin:0 0 20px}
.card{background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:16px 20px;margin-bottom:16px}
.card h2{font-size:1.05rem;margin:0 0 8px}.ok{color:#16a34a;font-weight:600;margin:0}.wait{color:#b45309;margin:0}
.qr{display:block;width:260px;max-width:100%;height:auto;image-rendering:pixelated;margin:8px 0}
a{color:#4f46e5}code{background:#f1f5f9;padding:1px 4px;border-radius:4px}
</style></head>
<body><main>
<h1>Đăng nhập Zalo cho bot</h1>
<p class="sub">Mã QR tự đổi khoảng 100 giây một lần, trang tự tải lại. Đăng nhập xong thì bot nhớ phiên, lần deploy sau không phải quét lại. <a href="/admin/dashboard">← Về trang quản trị</a></p>
${body}
</main></body></html>`;
}

export function registerZaloLoginRoutes(
  app: Express,
  deps: { isAdmin(req: Request): boolean; accounts(): ZaloLoginAccount[] }
): void {
  app.get("/admin/zalo-dang-nhap", (req, res) => {
    if (!deps.isAdmin(req)) {
      res.redirect("/admin/login");
      return;
    }
    res.setHeader("Cache-Control", "private, no-store");
    res.type("html").send(renderPage(deps.accounts()));
  });

  app.get("/admin/zalo-dang-nhap/qr/:index.png", (req, res) => {
    if (!deps.isAdmin(req)) {
      res.status(401).type("text").send("Chưa đăng nhập.");
      return;
    }
    const account = deps.accounts()[Number(req.params.index)];
    if (!/^\d+$/.test(req.params.index) || !account || account.isLoggedIn() || freshQrMtime(account) === null) {
      res.status(404).type("text").send("Không có mã QR.");
      return;
    }
    res.setHeader("Cache-Control", "private, no-store");
    res.type("image/png");
    res.sendFile(resolve(account.qrPath), (err) => {
      if (err && !res.headersSent) res.status(404).end();
    });
  });
}
