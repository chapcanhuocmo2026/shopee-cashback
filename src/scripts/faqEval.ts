/**
 * Cham diem classifier FAQ voi model THAT tren bo cau hoi co dap an (faqEvalCases.ts):
 *
 *   ANTHROPIC_API_KEY=sk-... npm run faq:eval
 *   ANTHROPIC_API_KEY=sk-... FAQ_MODEL=claude-haiku-4-5 npm run faq:eval
 *   ANTHROPIC_API_KEY=sk-... FAQ_MODEL=claude-sonnet-5-5 npm run faq:eval
 *
 * Gemini (2026-12-14, free tier cua Google AI Studio):
 *   GEMINI_API_KEY=... npm run faq:eval -- --list-models          (in ma model that cua key - KIEM TRUOC)
 *   GEMINI_API_KEY=... FAQ_MODEL=gemini-3.1-flash-lite npm run faq:eval -- --provider=gemini
 * Free tier gioi han ~15 request/phut nen script gian cach 4500ms/cau (doi bang FAQ_EVAL_DELAY_MS)
 * va tu thu lai khi gap 429; 70 cau mat ~5 phut va ton ~70/500 request trong ngay cua model do.
 *
 * In ca so token THAT (usage cua API) + chi phi uoc tinh / 1.000 cau hoi (2026-12-02) - chay 1 lan moi
 * model de so sanh ca do chinh xac lan chi phi khi tinh doi model.
 *
 * Chay sau moi lan sua prompt (buildClassifierSystemPrompt) hoac mo ta chu de (faqTopics.ts), truoc
 * khi deploy. Ton ~80 luot goi model nho, vai xu.
 *
 * KHONG import src/config/env.ts (cung ly do zaloLogin.ts): khong doc .env, khong the vo tinh nap
 * token bot that. Key truyen qua bien moi truong cua lenh.
 *
 * Sai duoc chia 2 loai vi muc do khac han nhau:
 * - SAI CHU DE: bot gui cau tra loi khong dung cau hoi, tra loi khi le ra phai de admin, hoac IM LANG
 *   (XA_GIAO) voi nguoi dang hoi that - nguy hiem.
 * - BO SOT: ra KHONG_BIET -> bot noi "ngoai pham vi" + bao admin - an toan, chi mat tien loi.
 */
import Anthropic from "@anthropic-ai/sdk";
import type { FaqClassifier } from "../core/faq/faqClassifier.js";
import { ClaudeFaqClassifier, classifierOutputLabel } from "../core/faq/providers/claudeClassifier.js";
import { GeminiFaqClassifier } from "../core/faq/providers/geminiClassifier.js";
import { FAQ_TOPICS } from "../core/faq/faqTopics.js";
import { FAQ_EVAL_CASES } from "../core/faq/faqEvalCases.js";

/** Gia USD / 1 trieu token (input, output) - bang gia Anthropic 11/2026. Model khong co trong bang: khong in tien. */
const PRICE_PER_MTOK: Record<string, [number, number]> = {
  "claude-haiku-4-5": [1, 5],
  "claude-haiku-5-5": [0.1, 0.5],
  "claude-sonnet-5": [2, 10],
  "claude-sonnet-5-5": [2, 10],
  "claude-opus-5-5": [4, 20],
  // Gemini - gia TRA TIEN (free tier thi 0d), lay tu trang gia Google 12/2026, chua doc nguyen van tung dong.
  "gemini-3.1-flash-lite": [0.25, 1.5],
  "gemini-3.5-flash-lite": [0.3, 2.5],
  "gemini-2.5-flash-lite": [0.1, 0.4],
};

const EVAL_DELAY_MS = Number(process.env.FAQ_EVAL_DELAY_MS ?? "4500");
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** In cac model Gemini goi duoc generateContent - de lay DUNG ma truyen vao FAQ_MODEL / FAQ_GEMINI_MODELS. */
async function listGeminiModels(apiKey: string): Promise<void> {
  const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", {
    headers: { "x-goog-api-key": apiKey },
  });
  const data = (await res.json().catch(() => ({}))) as {
    models?: { name: string; displayName?: string; supportedGenerationMethods?: string[] }[];
    error?: { message?: string };
  };
  if (!res.ok) {
    console.error(`Gemini tra ${res.status}: ${data.error?.message ?? "khong ro ly do"}`);
    process.exit(1);
  }
  for (const m of data.models ?? []) {
    if (!m.supportedGenerationMethods?.includes("generateContent")) continue;
    console.log(`${m.name.replace(/^models\//, "")}\t${m.displayName ?? ""}`);
  }
}

/** Loi cau hinh (sai key / sai ma model) - cau dau da the thi 69 cau con lai chac chan cung loi. */
function isGeminiConfigError(message: string): boolean {
  return /Gemini \S+ tra (400|401|403|404):/.test(message);
}

function sameSet(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((id) => b.includes(id));
}

/** Gemini free tier: 429 la tam thoi (het nhip/phut) - doi roi thu lai toi 2 lan, khong coi la loi cau hoi. */
async function classifyWithRetry(classifier: FaqClassifier, question: string, retry429: boolean): Promise<string[]> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await classifier.classify(question, FAQ_TOPICS);
    } catch (err: unknown) {
      const is429 = err instanceof Error && / tra 429:/.test(err.message);
      if (!retry429 || !is429 || attempt >= 2) throw err;
      await sleep(30_000);
    }
  }
}

async function main(): Promise<void> {
  const useGemini = process.argv.includes("--provider=gemini");
  let inputTokens = 0;
  let outputTokens = 0;
  let calls = 0;
  const onUsage = (u: { inputTokens: number; outputTokens: number }): void => {
    inputTokens += u.inputTokens;
    outputTokens += u.outputTokens;
    calls += 1;
  };

  let classifier: FaqClassifier;
  let model: string;
  if (process.argv.includes("--list-models") || useGemini) {
    const geminiKey = process.env.GEMINI_API_KEY ?? "";
    if (geminiKey === "") {
      console.error("Thieu GEMINI_API_KEY. Chay: GEMINI_API_KEY=... npm run faq:eval -- --provider=gemini");
      process.exit(1);
    }
    if (process.argv.includes("--list-models")) {
      await listGeminiModels(geminiKey);
      return;
    }
    model = process.env.FAQ_MODEL ?? "gemini-3.1-flash-lite";
    classifier = new GeminiFaqClassifier({ apiKey: geminiKey, model, onUsage });
  } else {
    const apiKey = process.env.ANTHROPIC_API_KEY ?? "";
    if (apiKey === "") {
      console.error("Thieu ANTHROPIC_API_KEY. Chay: ANTHROPIC_API_KEY=sk-... npm run faq:eval");
      process.exit(1);
    }
    model = process.env.FAQ_MODEL ?? "claude-haiku-4-5";
    classifier = new ClaudeFaqClassifier({ apiKey, model, onUsage });
  }

  let correct = 0;
  const wrong: string[] = [];
  const missed: string[] = [];
  const errors: string[] = [];

  for (const c of FAQ_EVAL_CASES) {
    try {
      if (useGemini) await sleep(EVAL_DELAY_MS);
      const got = await classifyWithRetry(classifier, c.question, useGemini);
      if (sameSet(got, c.expected)) {
        correct += 1;
        continue;
      }
      const line = `"${c.question}"\n    can: ${classifierOutputLabel(c.expected)}\n    ra:  ${classifierOutputLabel(got)}`;
      // Ra KHONG_BIET = bo sot (an toan); moi truong hop khac (ke ca XA_GIAO nham) = sai chu de.
      if (got.length === 0) missed.push(line);
      else wrong.push(line);
    } catch (err: unknown) {
      // Key sai/het han: 69 cau con lai chac chan cung loi - dung ngay, noi ro cach sua.
      if (err instanceof Anthropic.AuthenticationError) {
        console.error(
          "Anthropic tu choi API key (401). Kiem tra: key bat dau bang sk-ant-, khong dinh dau cach/ngoac kep, key chua bi xoa/vo hieu tren console.anthropic.com."
        );
        process.exit(1);
      }
      const message = err instanceof Error ? err.message : String(err);
      if (useGemini && errors.length === 0 && isGeminiConfigError(message)) {
        console.error(
          `${message}\nKiem tra: GEMINI_API_KEY dung chua, va ma model "${model}" co that khong (chay lai voi --list-models).`
        );
        process.exit(1);
      }
      errors.push(`"${c.question}": ${message}`);
    }
  }

  console.log(`Model: ${model}`);
  console.log(`Dung: ${correct}/${FAQ_EVAL_CASES.length}`);
  console.log(`Sai chu de (nguy hiem): ${wrong.length}`);
  for (const line of wrong) console.log(`  ${line}`);
  console.log(`Bo sot -> "ngoai pham vi" (an toan): ${missed.length}`);
  for (const line of missed) console.log(`  ${line}`);
  if (errors.length > 0) {
    console.log(`Loi goi API: ${errors.length}`);
    for (const line of errors) console.log(`  ${line}`);
  }
  if (calls > 0) {
    const avgIn = inputTokens / calls;
    const avgOut = outputTokens / calls;
    console.log(
      `Token: input ${inputTokens} (TB ${avgIn.toFixed(0)}/cau), output ${outputTokens} (TB ${avgOut.toFixed(1)}/cau), ${calls} luot goi`
    );
    const price = PRICE_PER_MTOK[model];
    if (price) {
      const per1000 = ((avgIn * price[0] + avgOut * price[1]) / 1_000_000) * 1000;
      console.log(`Chi phi: ~$${per1000.toFixed(3)} / 1.000 cau hoi (~${Math.round(per1000 * 26_000).toLocaleString("vi-VN")}d, ti gia 26.000)`);
    }
  }
  process.exit(wrong.length > 0 || errors.length > 0 ? 1 : 0);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
