import type { AffiliateProvider, CommissionEstimate, PromotionItem } from "./affiliateProvider.js";
import { AppError, RateLimitedError } from "./errors.js";
import { LogStore } from "./logStore.js";
import { isShopeeFoodUrl, parseProductLink } from "./linkValidator.js";
import type { MerchantId } from "./merchants.js";
import { RateLimiter } from "./rateLimiter.js";
import { generateSubId } from "./subId.js";
import type { ResolveKnownProductRequest, ResolveLinkRequest, ResolveLinkResult } from "./types.js";

/**
 * So hoa hong GOC ghi vao log. BA trang thai loai tru nhau, dung gop lai:
 * - co uoc tinh    -> so tien that
 * - noCommission   -> 0 (da XAC MINH tu nguon la san pham chua bat hoa hong)
 * - con lai        -> null (khong tra duoc: tat tinh nang, link khong co item_id, nguon loi)
 */
function toLoggedCommission(
  estimate: CommissionEstimate | null | undefined,
  noCommission: boolean | undefined
): number | null {
  if (estimate) return estimate.estimatedAmount;
  return noCommission === true ? 0 : null;
}

function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  return new AppError(
    "AFFILIATE_API_ERROR",
    "Da co loi khong xac dinh xay ra, vui long thu lai sau.",
    err
  );
}

export class LinkResolverService {
  constructor(
    private readonly provider: AffiliateProvider,
    private readonly logStore: LogStore,
    private readonly rateLimiter: RateLimiter
  ) {}

  async resolve(request: ResolveLinkRequest): Promise<ResolveLinkResult> {
    const rateLimitKey = request.rateLimitKey ?? `${request.platform}:${request.userId}`;
    const rateCheck = this.rateLimiter.checkAndRecord(rateLimitKey);
    if (!rateCheck.allowed) {
      throw new RateLimitedError(rateCheck.retryAfterSeconds);
    }

    try {
      const startedAt = Date.now();
      const parsed = await parseProductLink(request.url);
      const parsedAt = Date.now();
      const subId = generateSubId(request.platform, request.userId);
      const { affiliateUrl, commissionEstimate, noCommission, productName } = await this.provider.createAffiliateLink({
        merchant: parsed.merchant,
        productUrl: parsed.canonicalUrl,
        subId,
        shopId: parsed.shopId,
        itemId: parsed.itemId,
      });
      // Do toc do tren bot that (2026-11-06): parse = nhan dien + mo short link, provider = tao
      // link + tra hoa hong (addlivetag). Khong log URL/userId - chi can con so.
      console.log(
        `[link-timing] ${parsed.merchant} parse=${parsedAt - startedAt}ms provider=${Date.now() - parsedAt}ms`
      );

      this.logStore.record({
        platform: request.platform,
        merchant: parsed.merchant,
        userId: request.userId,
        originalUrl: request.url,
        subId,
        outcome: "success",
        errorCode: null,
        affiliateUrl,
        productName: productName ?? null,
        commissionEstimate: toLoggedCommission(commissionEstimate, noCommission),
        sourceContext: request.sourceContext ?? null,
      });

      return {
        merchant: parsed.merchant,
        originalUrl: request.url,
        canonicalUrl: parsed.canonicalUrl,
        affiliateUrl,
        shopId: parsed.shopId,
        itemId: parsed.itemId,
        subId,
        commissionEstimate: commissionEstimate ?? null,
        noCommission: noCommission === true,
        productName: productName ?? null,
        isFood: isShopeeFoodUrl(parsed.canonicalUrl),
      };
    } catch (err) {
      const appError = toAppError(err);
      this.logStore.record({
        platform: request.platform,
        // Loi thuong xay ra truoc/trong luc xac dinh merchant (URL sai, khong ho tro...) nen chua biet merchant.
        merchant: null,
        userId: request.userId,
        originalUrl: request.url,
        subId: null,
        outcome: "error",
        errorCode: appError.code,
        affiliateUrl: null,
        // Loi xay ra truoc khi biet merchant/san pham, nhung noi gui thi adapter LUON biet.
        sourceContext: request.sourceContext ?? null,
      });
      throw appError;
    }
  }

  /**
   * Tao link cho san pham DA BIET - the "San pham goi y" tren dashboard (2026-11-04). Khac resolve() o DUNG
   * hai cho: khong parseProductLink (link da chuan hoa luc admin nhap, khong giai redirect lai) va bao
   * provider bo qua lookup hoa hong. Van giu nguyen rate limit, subId rieng cua user va log - nen don mua
   * qua the di vao luong doi soat nhu moi link user tu gui.
   */
  async resolveKnownProduct(request: ResolveKnownProductRequest): Promise<ResolveLinkResult> {
    const rateCheck = this.rateLimiter.checkAndRecord(`${request.platform}:${request.userId}`);
    if (!rateCheck.allowed) {
      throw new RateLimitedError(rateCheck.retryAfterSeconds);
    }

    try {
      const subId = generateSubId(request.platform, request.userId);
      const { affiliateUrl } = await this.provider.createAffiliateLink({
        merchant: request.merchant,
        productUrl: request.productUrl,
        subId,
        shopId: request.shopId,
        itemId: request.itemId,
        skipCommissionLookup: true,
      });

      this.logStore.record({
        platform: request.platform,
        merchant: request.merchant,
        userId: request.userId,
        originalUrl: request.productUrl,
        subId,
        outcome: "success",
        errorCode: null,
        affiliateUrl,
        productName: request.productName,
        commissionEstimate: request.commissionAmount,
        sourceContext: request.sourceContext ?? null,
      });

      return {
        merchant: request.merchant,
        originalUrl: request.productUrl,
        canonicalUrl: request.productUrl,
        affiliateUrl,
        shopId: request.shopId,
        itemId: request.itemId,
        subId,
        commissionEstimate: null,
        noCommission: false,
        productName: request.productName ?? null,
        // The "San pham goi y" khong bao gio la do an (admin nhap san pham Shopee thuong).
        isFood: false,
      };
    } catch (err) {
      const appError = toAppError(err);
      this.logStore.record({
        platform: request.platform,
        merchant: request.merchant,
        userId: request.userId,
        originalUrl: request.productUrl,
        subId: null,
        outcome: "error",
        errorCode: appError.code,
        affiliateUrl: null,
        sourceContext: request.sourceContext ?? null,
      });
      throw appError;
    }
  }

  /** Danh sach khuyen mai dang chay chung cua 1 merchant (khong gan voi 1 san pham cu the). */
  async getPromotions(merchant: MerchantId, limit: number): Promise<PromotionItem[]> {
    return this.provider.getPromotions(merchant, limit);
  }
}
