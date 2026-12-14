import type { FaqClassifier } from "../faqClassifier.js";
import type { FaqTopic } from "../faqTopics.js";
import { buildClassifierSystemPrompt, parseTopicIds } from "./claudeClassifier.js";

const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

/**
 * Du cho phan suy nghi (neu model co suy nghi) + vai chu cau tra loi: suy nghi tinh vao maxOutputTokens
 * nen 64 nhu Haiku co the het truoc khi ra chu nao -> text rong -> bi hieu nham la "khong khop".
 */
const MAX_OUTPUT_TOKENS = 256;

export interface GeminiFaqClassifierOptions {
  apiKey: string;
  /** Ma model theo Google AI Studio, vd gemini-3.1-flash-lite. */
  model: string;
  timeoutMs?: number;
  /** Bao so token that moi luot goi - chi `npm run faq:eval` dung. outputTokens gom ca token suy nghi. */
  onUsage?: (usage: { inputTokens: number; outputTokens: number }) => void;
  /** Chi test dung de thay fetch that. */
  fetchImpl?: typeof fetch;
}

interface GeminiResponse {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
  error?: { message?: string };
}

/**
 * Phan loai cau hoi FAQ bang Gemini qua REST (generateContent) - goi thang bang fetch, khong them thu
 * vien. Dung CHUNG prompt + parseTopicIds voi ClaudeFaqClassifier nen ket qua so sanh duoc bang
 * `npm run faq:eval`. Giong Claude: **khong doc duoc cau hoi thi THROW**, khong tra mang rong.
 *
 * CO Y khong gui `temperature` (tai lieu Gemini 3.x khuyen de mac dinh, ha thap co the lam model lap)
 * va khong gui `thinkingConfig` (muc mac dinh cua dong Flash-Lite da la toi thieu; ten tham so/gia tri
 * hop le khac nhau theo model nen gui sai la 400 cho MOI cau hoi). Chat luong do bang faq:eval.
 */
export class GeminiFaqClassifier implements FaqClassifier {
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: GeminiFaqClassifierOptions) {
    this.fetchImpl = options.fetchImpl ?? ((...args) => fetch(...args));
  }

  async classify(question: string, topics: FaqTopic[]): Promise<string[]> {
    const model = this.options.model;
    const response = await this.fetchImpl(`${GEMINI_BASE_URL}/models/${model}:generateContent`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        // Key o header chu khong o query string: URL hay bi in vao log/loi.
        "x-goog-api-key": this.options.apiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: buildClassifierSystemPrompt(topics) }] },
        // Cau hoi cua user di trong contents, KHONG nhet vao systemInstruction - giu ranh gioi prompt injection.
        contents: [{ role: "user", parts: [{ text: question }] }],
        generationConfig: { maxOutputTokens: MAX_OUTPUT_TOKENS },
      }),
      signal: AbortSignal.timeout(this.options.timeoutMs ?? 10_000),
    });

    const data = (await response.json().catch(() => ({}))) as GeminiResponse;
    if (!response.ok) {
      throw new Error(`Gemini ${model} tra ${response.status}: ${data.error?.message ?? "khong ro ly do"}`);
    }

    const parts = data.candidates?.[0]?.content?.parts;
    if (!parts) {
      // Khong co candidate (thuong do bo loc an toan): bot CHUA doc duoc cau hoi nen phai throw -
      // tra mang rong se thanh cau "ngoai pham vi" gui cho khach, la noi sai.
      const reason = data.promptFeedback?.blockReason ?? "khong co candidate";
      throw new Error(`Gemini ${model} khong co ket qua (${reason})`);
    }

    const usage = data.usageMetadata;
    if (usage) {
      this.options.onUsage?.({
        inputTokens: usage.promptTokenCount ?? 0,
        outputTokens: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0),
      });
    }

    // Phan `thought: true` la suy nghi noi bo cua model, khong phai cau tra loi.
    const text = parts
      .filter((p) => p.thought !== true && typeof p.text === "string")
      .map((p) => p.text)
      .join(" ");
    return parseTopicIds(text, topics);
  }
}
