import {
  InvalidLinkError,
  NotAProductLinkError,
  RetiredMerchantLinkError,
  ShopeeFoodWrongLinkError,
  UnsupportedMerchantLinkError,
} from "./errors.js";
import { detectMerchantByHost, detectRetiredMerchantByHost, type MerchantConfig } from "./merchants.js";
import type { ParsedProductLink } from "./types.js";

const URL_IN_TEXT_PATTERN = /https?:\/\/[^\s<>"']+/gi;
/** Host ShopeeFood DUNG: khop hostPattern cua Shopee nen di qua an_redir nhu link Shopee thuong (mo dung quan, chu bot test 2026-12-14). */
const SHOPEE_FOOD_HOST = "shopeefood.shopee.vn";
/** shopeefood.vn: an_redir tro vao domain nay khong mo duoc tren dien thoai (chu bot test 2026-12-14) -> tra loi huong dan, khong tao link. */
const SHOPEE_FOOD_WRONG_HOST_PATTERN = /(^|\.)shopeefood\.vn$/i;
/** true = link cua ShopeeFood (host shopeefood.shopee.vn). Dung de chon tin nhan rieng cho do an, xem ResolveLinkResult.isFood. */
export function isShopeeFoodUrl(rawUrl: string): boolean {
  try {
    return new URL(rawUrl).hostname.toLowerCase() === SHOPEE_FOOD_HOST;
  } catch {
    return false;
  }
}

/**
 * Tim tat ca URL bot can PHAN HOI trong 1 doan text: ca merchant dang ho tro lan san da ngung.
 * San da ngung van phai duoc nhat ra, neu khong adapter se coi nhu tin nhan khong co link va
 * IM LANG (xem RETIRED_MERCHANTS trong merchants.ts).
 */
export function extractProductUrls(text: string): string[] {
  const matches = text.match(URL_IN_TEXT_PATTERN) ?? [];
  return matches.filter((raw) => {
    try {
      const host = new URL(raw).hostname;
      return (
        detectMerchantByHost(host) !== null ||
        detectRetiredMerchantByHost(host) !== null ||
        // shopeefood.vn khong phai merchant, nhung phai nhat ra de tra cau huong dan thay vi im lang.
        SHOPEE_FOOD_WRONG_HOST_PATTERN.test(host)
      );
    } catch {
      return false;
    }
  });
}

// Khong co timeout truoc day khien 1 short link (vd vt.tiktok.com) cham/khong phan hoi lam
// treo VO THOI HAN ca luong xu ly tin nhan (khong loi, khong tra loi, khong log gi) - phat
// hien qua Zalo Group Adapter "im lang" du listener nhan dung tin nhan (2026-08-19).
const SHORT_LINK_TIMEOUT_MS = 8000;

/** Chan vong redirect vo han (A -> B -> A). Short link Shopee that chi co 1 hop (do 2026-11-06). */
const MAX_REDIRECT_HOPS = 10;

/**
 * Short link (vi du s.shopee.vn, shp.ee) khong chua shop_id/item_id truc tiep trong URL,
 * can theo redirect de lay URL that.
 *
 * Di TUNG hop (`redirect: "manual"`) va DUNG NGAY o hop dau tien da tach duoc item_id
 * (2026-11-06, toi uu toc do): bot chi can 2 so id, khong can trang dich. Do that voi
 * vn.shp.ee/96LnuADA: 1 hop 301 la ra shopee.vn/product/{shop}/{item}; theo redirect den het
 * (`redirect: "follow"`, cach cu) phai cho chinh trang san pham Shopee tra ve - 470-840ms so voi
 * 150-400ms. Link khong ra id (shop/category/Shopee Video) thi van di toi hop cuoi nhu cu, nen
 * ket qua y het cach cu. Ngan sach thoi gian la TONG cho ca chuoi hop, khong phai moi hop.
 * Loi giua chung -> thu lai MOT lan theo kieu cu (GET follow) truoc khi bao link hong.
 */
async function resolveRedirect(
  shortUrl: string,
  hasProductId: (url: URL) => boolean = hasExtractableItemId
): Promise<string> {
  try {
    return await followUntilProductIds(shortUrl, hasProductId);
  } catch {
    // fallthrough to GET follow
  }
  try {
    const res = await fetch(shortUrl, {
      method: "GET",
      redirect: "follow",
      signal: AbortSignal.timeout(SHORT_LINK_TIMEOUT_MS),
    });
    await res.body?.cancel();
    if (res.url) return res.url;
  } catch (err) {
    throw new InvalidLinkError("không thể mở short link (có thể đã hết hạn hoặc mạng lỗi)");
  }
  throw new InvalidLinkError("khong the mo short link (co the da het han hoac mang loi)");
}

function hasExtractableItemId(url: URL): boolean {
  const merchant = detectMerchantByHost(url.hostname);
  return merchant !== null && extractIds(merchant, url).itemId !== null;
}

async function followUntilProductIds(
  shortUrl: string,
  hasProductId: (url: URL) => boolean,
  timeoutMs: number = SHORT_LINK_TIMEOUT_MS
): Promise<string> {
  const signal = AbortSignal.timeout(timeoutMs);
  let current = new URL(shortUrl);
  for (let hop = 0; hop < MAX_REDIRECT_HOPS; hop++) {
    const res = await fetch(current, { method: "GET", redirect: "manual", signal });
    await res.body?.cancel();
    const location = res.headers.get("location");
    if (res.status < 300 || res.status >= 400 || !location) return current.toString();
    current = new URL(location, current);
    if (hasProductId(current)) return current.toString();
  }
  return current.toString();
}

/**
 * Tach shop_id/item_id tu URL - hien chi xac minh pattern cho Shopee. Khong tach duoc id KHONG
 * phai loi: metadata nay la optional (xem ResolveLinkResult), khong doan mo regex cho merchant
 * chua co pattern duoc kiem chung.
 */
function extractIds(merchant: MerchantConfig, url: URL): { shopId: string | null; itemId: string | null } {
  if (merchant.id === "shopee") {
    // Dang: /ten-san-pham-i.{shopId}.{itemId}
    const iPatternMatch = url.pathname.match(/-i\.(\d+)\.(\d+)(?:$|[/?])/);
    if (iPatternMatch) {
      return { shopId: iPatternMatch[1], itemId: iPatternMatch[2] };
    }
    // Dang: /product/{shopId}/{itemId} va /opaanlp/{shopId}/{itemId}.
    // "opaanlp" la segment CO DINH (khong phai slug ten san pham) app Shopee dung khi nguoi dung
    // bam "Chia se" - do tren du lieu that 2026-09-29: 58/90 link trong short_links la dang nay,
    // /product/ chi 30. Chi khop dung 2 segment DA XAC MINH, KHONG dung /{bat-ky}/{id}/{id} (xem
    // "khong doan mo regex" trong CLAUDE.md) vi trang shop/category cung co dang 2 so tuong tu.
    // Tach duoc id la quan trong hon metadata: ShopeeAffiliateProvider dung chung de rut origin_link
    // ve shopee.vn/product/{shop}/{item}, bo query string ~700 ky tu cua link goc (credential_token,
    // gads_t_sig, uls_trackid, va ca tham so affiliate cua NGUOI KHAC neu link duoc chia se lai).
    const productPatternMatch = url.pathname.match(/\/(?:product|opaanlp)\/(\d+)\/(\d+)/);
    if (productPatternMatch) {
      return { shopId: productPatternMatch[1], itemId: productPatternMatch[2] };
    }
    return { shopId: null, itemId: null };
  }

  return { shopId: null, itemId: null };
}

/**
 * sv.shopee.vn la subdomain rieng cho Shopee Video (link dang /share-video/...), khong co noi
 * dung san pham nao o day - khac voi cac trang shopee.vn khac (shop/category/campaign...) van
 * hop le du khong tach duoc shopId/itemId. Phat hien qua bug that (2026-08-28): bot tung tao
 * link an_redir voi origin_link tro thang toi trang video nay, nhung phien click dung o trang
 * video/live la truong hop Shopee KHONG tinh hoa hong (xem canh bao "Khong xem video/live trong
 * phien" da co san trong SUCCESS_REPLY_TEMPLATE_DEFAULT, replyText.ts) - nen link tao ra vo ich,
 * tu choi ngay tu dau thay vi tao 1 link chac chan khong ra hoa hong.
 *
 * ShopeeFood (shopeefood.shopee.vn) tung nam o day (2026-11-15, chu bot chon tu choi vi chua co bang chung an_redir ghi nhan don)
 * va da duoc GO ra 2026-12-14 (chu bot yeu cau mo lai; mo link bang an_redir vao dung app + dung quan, hoa hong
 * do Shopee tinh theo chuong trinh ShopeeFood Affiliate - xem .claude/rules/luong-tao-link.md).
 */
const NON_PRODUCT_SHOPEE_HOSTS = new Set(["sv.shopee.vn"]);

function isNonProductShopeeLink(url: URL): boolean {
  return NON_PRODUCT_SHOPEE_HOSTS.has(url.hostname.toLowerCase());
}

/**
 * Ghep merchant + canonical URL thanh ParsedProductLink, kem validate rieng cho Shopee Video: bi tu choi
 * bang NotAProductLinkError thay vi coi id rong la optional metadata (khac cac URL Shopee khac, xem extractIds()).
 */
function buildParsedLink(merchant: MerchantConfig, canonicalUrl: URL): ParsedProductLink {
  if (merchant.id === "shopee" && isNonProductShopeeLink(canonicalUrl)) {
    throw new NotAProductLinkError(merchant.displayName);
  }
  const { shopId, itemId } = extractIds(merchant, canonicalUrl);
  return { merchant: merchant.id, canonicalUrl: canonicalUrl.toString(), shopId, itemId };
}

/**
 * Link rut gon `shop.tiktok.com/std/t/<ma>` (app TikTok chia se kem link vt.tiktok.com, thay lan dau
 * 2026-12-23): RioHub KHONG tu doc duoc dang nay ("Unrecognized TikTok product URL format"), khac
 * vt.tiktok.com va www.tiktok.com/t/. Nen rieng dang nay bot tu mo de lay product_id.
 */
function isTiktokShopShareLink(url: URL): boolean {
  return url.hostname.toLowerCase() === "shop.tiktok.com" && url.pathname.startsWith("/std/t/");
}

/** Chi 2 dang DA THAY THAT: /view/product/<id> va /pdp/<id> (gom /vn/pdp/, /std/vn/pdp/). */
function extractTiktokProductId(url: URL): string | null {
  if (detectMerchantByHost(url.hostname)?.id !== "tiktokshop") return null;
  return url.pathname.match(/\/(?:view\/product|pdp)\/(\d+)(?:\/|$)/)?.[1] ?? null;
}

/** Doi ve /view/product/<id> - dang RioHub nhan on dinh nhat (hon 260 link that tinh toi 2026-12-23). */
async function resolveTiktokShopShareLink(rawUrl: string, merchant: MerchantConfig): Promise<URL> {
  const resolved = new URL(await resolveRedirect(rawUrl, (url) => extractTiktokProductId(url) !== null));
  const productId = extractTiktokProductId(resolved);
  if (productId === null) throw new NotAProductLinkError(merchant.displayName);
  return new URL(`https://www.tiktok.com/view/product/${productId}`);
}

/** Gop link trung chi la buoc phu: qua han thi thoi, tra loi tung link nhu cu chu khong bat khach doi. */
const DEDUPE_TIMEOUT_MS = 3000;
/** Tran so link TikTok mo thu trong 1 tin - tin dan hang chuc link khong keo theo hang chuc request. */
const MAX_DEDUPE_LOOKUPS = 10;

/**
 * Bo link trung SAN PHAM trong CUNG 1 tin nhan, giu link xuat hien dau tien (2026-12-24, yeu cau chu bot):
 * app TikTok copy 1 san pham ra 2 link (vt.tiktok.com + shop.tiktok.com/std/t/), bot tung tra 2 link hoan tien.
 *
 * - TikTok: mo link rut gon de lay product_id, CHI khi tin co tu 2 link TikTok tro len (1 link thi khong co gi
 *   de so, khong ton them request nao).
 * - Shopee: chi so khi doc duoc shop/item ngay tren URL - khong mo them link rut gon.
 * - Khong biet id (link video, loi mang, qua han) -> GIU LAI. Thua 1 tin tra loi con hon nuot mat link cua khach.
 */
export async function dedupeProductUrls(urls: readonly string[]): Promise<string[]> {
  const unique = [...new Set(urls)];
  if (unique.length < 2) return unique;

  const tiktokUrls = unique.filter((raw) => detectMerchantByHost(new URL(raw).hostname)?.id === "tiktokshop");
  const lookups = new Set(tiktokUrls.length >= 2 ? tiktokUrls.slice(0, MAX_DEDUPE_LOOKUPS) : []);
  const keys = await Promise.all(unique.map((raw) => productKey(raw, lookups.has(raw))));

  const seen = new Set<string>();
  return unique.filter((_, i) => {
    const key = keys[i];
    if (key === null) return true;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function productKey(rawUrl: string, canOpenLink: boolean): Promise<string | null> {
  const url = new URL(rawUrl);
  const merchant = detectMerchantByHost(url.hostname);
  if (!merchant) return null;
  if (merchant.id !== "tiktokshop") {
    const { shopId, itemId } = extractIds(merchant, url);
    return itemId === null ? null : `${merchant.id}:${shopId}:${itemId}`;
  }

  let productId = extractTiktokProductId(url);
  if (productId === null && canOpenLink) {
    try {
      const opened = await followUntilProductIds(rawUrl, (u) => extractTiktokProductId(u) !== null, DEDUPE_TIMEOUT_MS);
      productId = extractTiktokProductId(new URL(opened));
    } catch {
      return null;
    }
  }
  return productId === null ? null : `${merchant.id}:${productId}`;
}

/**
 * Validate + chuan hoa 1 link san pham tho thanh canonical URL kem merchant + shop_id/item_id (neu tach duoc).
 */
export async function parseProductLink(rawUrl: string): Promise<ParsedProductLink> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new InvalidLinkError("không phải URL hợp lệ");
  }

  // Chan truoc khi resolve redirect: short link cua san da ngung (vd vt.tiktok.com) khong can
  // goi mang lam gi, ket qua da biet truoc.
  if (detectRetiredMerchantByHost(url.hostname)) {
    throw new RetiredMerchantLinkError();
  }
  if (SHOPEE_FOOD_WRONG_HOST_PATTERN.test(url.hostname)) {
    throw new ShopeeFoodWrongLinkError();
  }

  const merchant = detectMerchantByHost(url.hostname);
  if (!merchant) {
    throw new UnsupportedMerchantLinkError();
  }

  if (merchant.resolveShortLinks !== false && merchant.shortHosts.has(url.hostname.toLowerCase())) {
    const resolvedUrl = await resolveRedirect(rawUrl);
    let resolved: URL;
    try {
      resolved = new URL(resolvedUrl);
    } catch {
      throw new InvalidLinkError("short link trả về URL không hợp lệ");
    }
    if (SHOPEE_FOOD_WRONG_HOST_PATTERN.test(resolved.hostname)) {
      throw new ShopeeFoodWrongLinkError();
    }
    const resolvedMerchant = detectMerchantByHost(resolved.hostname);
    if (!resolvedMerchant) {
      throw new UnsupportedMerchantLinkError();
    }
    return buildParsedLink(resolvedMerchant, resolved);
  }

  if (merchant.id === "tiktokshop" && isTiktokShopShareLink(url)) {
    return buildParsedLink(merchant, await resolveTiktokShopShareLink(rawUrl, merchant));
  }

  return buildParsedLink(merchant, url);
}
