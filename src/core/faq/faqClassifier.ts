import type { FaqTopic } from "./faqTopics.js";

/**
 * Ket qua thu BA cua classify() (2026-11-08, yeu cau chu bot): tin nhan chi la xa giao (cam on, "ok",
 * "da", chao, tam biet, chi co emoji) -> classify() tra ve DUNG `[FAQ_SMALL_TALK]` va FaqService IM
 * LANG, KHONG bao admin. Truoc do loai tin nay ra mang rong nen khach noi "cam on em" lai nhan cau
 * "ngoai pham vi" va admin bi ping vo ich. Khach muon GAP NGUOI ("ad oi", "alo co ai khong") KHONG
 * phai xa giao - van di nhanh mang rong de admin duoc bao. Khong phai id chu de (co test chan trung).
 */
export const FAQ_SMALL_TALK = "xa_giao";

/**
 * Diem noi de doi nha cung cap LLM (Claude, Gemini...) ma khong dung toi logic nghiep vu.
 * classify() tra ve danh sach topic id KHOP (toi da 2), TUYET DOI khong doan bua mot chu de gan dung,
 * hoac `[FAQ_SMALL_TALK]` khi tin nhan chi la xa giao (xem FAQ_SMALL_TALK).
 * Mang RONG nghia la "da doc cau hoi nhung khong khop chu de nao" -> FaqService gui cau "ngoai pham
 * vi" + bao admin (KHONG phai im lang - doc comment cu noi "im lang" da sai tu 2026-09-13).
 * **Khong doc duoc cau hoi thi phai THROW**, dung tra mang rong: 2 tinh huong nay duoc xu ly khac
 * nhau han (throw -> im lang voi khach + bao admin kem ly do, xem faqService.ts). Vi vay cung
 * KHONG con class "off" nao implement interface nay - FAQ tat thi createFaqClassifier tra `null`
 * va FaqService khong duoc tao.
 */
export interface FaqClassifier {
  classify(question: string, topics: FaqTopic[]): Promise<string[]>;
}
