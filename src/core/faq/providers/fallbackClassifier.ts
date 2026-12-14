import type { FaqClassifier } from "../faqClassifier.js";
import type { FaqTopic } from "../faqTopics.js";

export interface NamedFaqClassifier {
  /** Ten hien trong thong bao loi cho admin (thuong la ten model) - de biet cai nao het quota/sai key. */
  name: string;
  classifier: FaqClassifier;
}

/**
 * Chuoi du phong (2026-12-14): thu lan luot tung classifier, cai nao THROW (het quota 429, 5xx, mang,
 * key sai) thi chuyen sang cai ke tiep. Dung de xep cac model FREE truoc (moi model co han muc/ngay
 * rieng) va Claude tra tien o cuoi - bot khong im lang chi vi mot model het quota.
 *
 * **Chi throw moi chuyen tiep.** Mang rong ("da doc xong, khong khop chu de nao") la cau tra loi HOP LE
 * cua classifier dau: chuyen tiep se bien moi cau KHONG_BIET thanh 2-3 luot goi API, va 2 model bat dong
 * thi nguoi nao noi truoc thang - khong co co so de chon lai.
 * Tat ca cung loi thi throw 1 loi gop ten + ly do tung cai, de faqService im lang voi khach + bao admin
 * kem ly do (escalateClassifierFailure) - dung hop dong "khong doc duoc cau hoi thi phai THROW".
 */
export class FallbackFaqClassifier implements FaqClassifier {
  constructor(private readonly chain: NamedFaqClassifier[]) {
    if (chain.length === 0) {
      throw new Error("FallbackFaqClassifier can it nhat 1 classifier.");
    }
  }

  get names(): string[] {
    return this.chain.map((c) => c.name);
  }

  async classify(question: string, topics: FaqTopic[]): Promise<string[]> {
    const failures: string[] = [];
    for (const { name, classifier } of this.chain) {
      try {
        return await classifier.classify(question, topics);
      } catch (err: unknown) {
        const reason = err instanceof Error ? err.message : String(err);
        failures.push(`${name}: ${reason}`);
        console.warn(`[faq] ${name} loi (${reason}) - thu classifier ke tiep.`);
      }
    }
    throw new Error(`Tat ca classifier deu loi - ${failures.join(" | ")}`);
  }
}
