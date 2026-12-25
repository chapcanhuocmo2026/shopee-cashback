import { renderAsync } from "@resvg/resvg-js";
import jsqr from "jsqr";
import { detectImage } from "./withdrawalPaidNotification.js";

// jsqr la goi CommonJS: duoi NodeNext, kieu cua `import jsqr` la ca module nen phai lay `.default`.
const jsQR = jsqr.default;

/**
 * Thu anh ve toi da chung nay diem anh truoc khi do QR. jsQR chay dong bo va cham vot theo dien tich: anh
 * 12MP nhieu chi tiet mat ~17 giay (do 2026-12-25), du de treo ca bot lan web. O 1,2MP truong hop xau nhat
 * < 1 giay, the san pham Shopee ~50ms, va QR trong anh chup man hinh dien thoai 1080x2400 van doc duoc.
 */
const MAX_SCAN_PIXELS = 1_200_000;
/** Anh lon hon muc nay thi bo qua, khong giai ma (ton bo nho). */
const MAX_SOURCE_PIXELS = 40_000_000;

/**
 * Noi dung ma QR trong anh (2026-12-25). Dung cho anh khach gui trong Zalo: the san pham Shopee (bam "Chia se" tu
 * app Shopee gui mot ANH co QR chu khong gui link) va QR moi vao nhom Zalo khac (kiem duyet group).
 *
 * null khi khong co QR hoac file khong phai anh JPEG/PNG (resvg-js khong giai ma duoc WebP).
 */
export async function readQrText(image: Buffer): Promise<string | null> {
  const info = detectImage(image);
  if (info === null || info.ext === "webp") return null;
  const pixels = info.width * info.height;
  if (pixels > MAX_SOURCE_PIXELS) return null;

  const scale = Math.min(1, Math.sqrt(MAX_SCAN_PIXELS / pixels));
  const width = Math.max(1, Math.round(info.width * scale));
  const height = Math.max(1, Math.round(info.height * scale));
  const mime = info.ext === "jpg" ? "image/jpeg" : "image/png";
  // renderAsync giai ma + thu nho ngoai event loop, dung lai resvg da co san cho anh "don ve".
  const raster = await renderAsync(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
      `<image width="${width}" height="${height}" href="data:${mime};base64,${image.toString("base64")}"/></svg>`,
    { background: "#ffffff", font: { loadSystemFonts: false } }
  );
  const code = jsQR(new Uint8ClampedArray(raster.pixels), raster.width, raster.height, {
    inversionAttempts: "dontInvert",
  });
  return code === null || code.data === "" ? null : code.data;
}
