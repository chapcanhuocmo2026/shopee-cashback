import type { Express } from "express";
import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Favicon cua MOI trang HTML (2026-12-06). Bo mac dinh la icon trung tinh - thay bang logo shop cua ban.
 *
 * 5 file PNG nam trong `src/api/assets/favicon/` (COMMIT vao git, KHONG phai san pham build) va phai duoc copy sang
 * `dist/api/assets/` qua `npm run build:assets` - quen buoc do thi local chay ngon ma Railway tra 404 cho icon (cung
 * bay voi font cua orderImage). Duong dan tinh theo `import.meta.url` nen dung ca khi chay tsx lan dist.
 *
 * **Chi phuc vu theo DANH SACH CO SAN, khong static ca thu muc**: URL la thu trinh duyet/Zalo tu doi (`/favicon.ico`,
 * `/apple-touch-icon.png`) nen phai o goc domain, va static ca thu muc se lo them moi file ai do bo vao do.
 * `/favicon.ico` tra ban PNG 32px (trinh duyet nhan theo noi dung, khong theo duoi file) cho nhung noi KHONG doc the
 * <link> - Safari, webview trong app, trinh doc RSS. Cache 1 ngay, KHONG immutable: ten file co dinh nen doi logo
 * thi phai toi duoc nguoi dung trong ngay.
 *
 * Doi logo = thay 5 file cung ten (16, 32, 180, 192, 512 px).
 *
 * **Bo icon theo instance (2026-12-09)**: bien `FAVICON_SET` (vd `shop-a`) chon thu muc con
 * `assets/favicon/<ten>/` chua DU 5 file cung ten; rong = bo mac dinh o goc `assets/favicon/`.
 * Ten la (khong phai `[a-z0-9-]`) hoac thu muc thieu file -> canh bao + dung bo mac dinh, KHONG crash bot vi cai icon.
 *
 * **Duong dan tuyet doi** (vd `/app/data/favicon`, bat dau bang `/`): thu muc tren VOLUME chua du 5 file (goi ban:
 * khach tu thay logo ma khong sua code, nen cap nhat ban moi khong ghi de logo cua ho).
 */
const FAVICON_ROOT = fileURLToPath(new URL("./assets/favicon/", import.meta.url));

/** URL cong khai -> ten file trong thu muc asset. */
export const FAVICON_ROUTES: Readonly<Record<string, string>> = {
  "/favicon.ico": "favicon-32x32.png",
  "/favicon-16x16.png": "favicon-16x16.png",
  "/favicon-32x32.png": "favicon-32x32.png",
  "/apple-touch-icon.png": "apple-touch-icon.png",
  "/icon-192x192.png": "icon-192x192.png",
  "/icon-512x512.png": "icon-512x512.png",
};

/** Thu muc chua bo icon cua instance; bo la/thieu file -> bo mac dinh (kem canh bao). */
export function resolveFaviconDir(faviconSet: string | undefined): string {
  const name = (faviconSet ?? "").trim();
  if (name === "") return FAVICON_ROOT;
  if (isAbsolute(name)) return dirWithAllFiles(name, name) ?? FAVICON_ROOT;
  if (!/^[a-z0-9-]+$/.test(name)) {
    console.warn(`[favicon] FAVICON_SET="${name}" khong hop le (chi a-z, 0-9, -), dung bo icon mac dinh`);
    return FAVICON_ROOT;
  }
  return dirWithAllFiles(join(FAVICON_ROOT, name), name) ?? FAVICON_ROOT;
}

function dirWithAllFiles(dir: string, label: string): string | null {
  const missing = [...new Set(Object.values(FAVICON_ROUTES))].filter((f) => !existsSync(join(dir, f)));
  if (missing.length > 0) {
    console.warn(`[favicon] Bo icon "${label}" thieu ${missing.join(", ")}, dung bo icon mac dinh`);
    return null;
  }
  return dir;
}

export function registerFaviconRoutes(app: Express, faviconSet?: string): void {
  const dir = resolveFaviconDir(faviconSet);
  for (const [urlPath, file] of Object.entries(FAVICON_ROUTES)) {
    app.get(urlPath, (_req, res) => {
      res.type("image/png");
      res.setHeader("Cache-Control", "public, max-age=86400");
      // sendFile loi (file thieu sau khi deploy loi) -> 404 thuong, khong lam sap request.
      res.sendFile(file, { root: dir }, (err) => {
        if (err && !res.headersSent) res.status(404).end();
      });
    });
  }
}
