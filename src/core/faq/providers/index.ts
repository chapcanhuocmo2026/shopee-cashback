import type { FaqClassifier } from "../faqClassifier.js";
import { ClaudeFaqClassifier } from "./claudeClassifier.js";
import { FallbackFaqClassifier, type NamedFaqClassifier } from "./fallbackClassifier.js";
import { GeminiFaqClassifier } from "./geminiClassifier.js";

export interface FaqClassifierConfig {
  provider: string;
  /** ANTHROPIC_API_KEY - provider=claude: bat buoc; provider=gemini: co thi Claude la lop du phong cuoi. */
  apiKey: string;
  /** FAQ_MODEL - model Claude. */
  model: string;
  /** GEMINI_API_KEY - bat buoc khi provider=gemini. */
  geminiApiKey?: string;
  /** Ma cac model Gemini theo thu tu thu (FAQ_GEMINI_MODELS). Moi model co han muc free rieng. */
  geminiModels?: string[];
}

/**
 * Factory theo env.faq.provider - giong pattern createAffiliateProvider().
 * Thieu apiKey thi ROT VE null kem canh bao thay vi throw: bot van chay binh thuong (chi mat FAQ),
 * khong duoc chet ca process chi vi thieu 1 key cua tinh nang phu.
 * **Tra `null` chu KHONG tra mot classifier "rong"** (2026-10-01): truoc do tra OffFaqClassifier
 * voi classify() -> mang rong, ma mang rong lai roi dung vao nhanh "khong nhan ra chu de" cua
 * FaqService -> bot tra "Cau hoi nay ngoai pham vi..." cho MOI tin DM tren moi instance de
 * FAQ_PROVIDER=off (mac dinh!), trai han voi loi hua "bot im lang y het hanh vi truoc khi co tinh
 * nang nay". `null` buoc index.ts khong tao FaqService, va adapter da co san duong im lang khi
 * thieu faqService (co test chan o zaloBot.test.ts). Dung "tien ich hoa" lai thanh classifier rong.
 *
 * provider=gemini (2026-12-14): chuoi du phong cac model Gemini free theo thu tu FAQ_GEMINI_MODELS,
 * roi Claude (tra tien) neu co ANTHROPIC_API_KEY - xem fallbackClassifier.ts.
 */
export function createFaqClassifier(config: FaqClassifierConfig): FaqClassifier | null {
  if (config.provider === "claude") {
    if (config.apiKey === "") {
      console.warn("[faq] FAQ_PROVIDER=claude nhung thieu ANTHROPIC_API_KEY - tat FAQ, bot van chay binh thuong.");
      return null;
    }
    return new ClaudeFaqClassifier({ apiKey: config.apiKey, model: config.model });
  }

  if (config.provider === "gemini") {
    const geminiKey = config.geminiApiKey ?? "";
    if (geminiKey === "") {
      console.warn("[faq] FAQ_PROVIDER=gemini nhung thieu GEMINI_API_KEY - tat FAQ, bot van chay binh thuong.");
      return null;
    }
    const models = config.geminiModels ?? [];
    if (models.length === 0) {
      console.warn("[faq] FAQ_PROVIDER=gemini nhung FAQ_GEMINI_MODELS rong - tat FAQ, bot van chay binh thuong.");
      return null;
    }
    const chain: NamedFaqClassifier[] = models.map((model) => ({
      name: model,
      classifier: new GeminiFaqClassifier({ apiKey: geminiKey, model }),
    }));
    if (config.apiKey !== "") {
      chain.push({
        name: config.model,
        classifier: new ClaudeFaqClassifier({ apiKey: config.apiKey, model: config.model }),
      });
    }
    return new FallbackFaqClassifier(chain);
  }

  return null;
}
