import Anthropic from "@anthropic-ai/sdk";
import { FAQ_SMALL_TALK, type FaqClassifier } from "../faqClassifier.js";
import type { FaqTopic } from "../faqTopics.js";

/** Toi da 2 chu de cho 1 cau hoi - nhieu hon la dau hieu model doc vet danh sach, xem parseTopicIds. */
const MAX_TOPICS = 2;

/**
 * Vi du mau dua vao prompt (few-shot) - `expected` rong nghia la KHONG_BIET. Tach thanh mang de test
 * kiem duoc moi id trong vi du deu CO THAT (doi ten chu de ma quen sua o day thi model hoc theo id
 * khong ton tai). CO Y khac cau trong faqEvalCases.ts: trung nhau thi bo cham diem chi do duoc model
 * thuoc vi du chu khong do duoc model hieu cau hoi.
 */
export const CLASSIFIER_EXAMPLES: { question: string; expected: string[] }[] = [
  { question: "bot nay co lua dao ko vay", expected: ["co_che_hoan_tien"] },
  { question: "mua qua link có bị đắt hơn không", expected: ["co_che_hoan_tien"] },
  { question: "dc bn % vay ad", expected: ["ty_le_hoa_hong"] },
  { question: "thuế 10% là thuế gì", expected: ["ty_le_hoa_hong"] },
  { question: "mua xong bao lâu mới có tiền", expected: ["khi_nao_nhan_tien"] },
  { question: "đơn chờ xác nhận là sao", expected: ["khi_nao_nhan_tien"] },
  { question: "mình có bao nhiêu tiền rồi", expected: ["xem_so_du"] },
  { question: "rút tiền sao bạn, tối thiểu bao nhiêu", expected: ["cach_rut_tien"] },
  { question: "gửi link cho bot ở đâu", expected: ["cach_dung_bot"] },
  { question: "mua rồi mà không thấy đơn", expected: ["don_khong_ghi_nhan"] },
  { question: "lazada có được không", expected: ["san_ho_tro"] },
  { question: "hoàn tiền là gì, rút thế nào", expected: ["co_che_hoan_tien", "cach_rut_tien"] },
  { question: "áp mã giảm giá có được hoa hồng không", expected: ["voucher_giam_gia"] },
  { question: "lỡ bỏ vào giỏ rồi giờ sao", expected: ["gio_hang"] },
  { question: "nếu mình trả hàng thì sao", expected: ["tra_hang"] },
  { question: "mua thêm món khác của shop đó có tính không", expected: ["mua_them_cung_shop"] },
  { question: "mua 2 shop khác nhau chung 1 đơn được không", expected: ["mua_khac_shop"] },
  { question: "đơn 2611079XYZ sao chưa thấy tiền", expected: [] },
  { question: "sao đơn của mình bị huỷ vậy", expected: [] },
  { question: "ad ơi có ai không", expected: [] },
  { question: "cảm ơn bạn nha", expected: [FAQ_SMALL_TALK] },
  { question: "oke em 👍", expected: [FAQ_SMALL_TALK] },
];

/** Chu model phai tra ve cho tung loai ket qua - dung chung cho vi du trong prompt va script cham diem. */
export function classifierOutputLabel(ids: string[]): string {
  if (ids.length === 0) return "KHONG_BIET";
  if (ids.includes(FAQ_SMALL_TALK)) return "XA_GIAO";
  return ids.join(", ");
}

/**
 * Prompt phan loai (viet lai 2026-11-08). Nhung diem da sua so voi ban dau - dung go lai khi rut gon:
 * - Ban cu ghi "cau hoi ve SO DU ca nhan LUON KHONG_BIET" trong khi chu de xem_so_du co cau tra loi
 *   la CHINH link dashboard rieng cua nguoi hoi -> "minh co bao nhieu tien" (cach hoi pho bien nhat)
 *   bi day sang "ngoai pham vi". Cung kieu: vi du "don hom qua cua toi dau" -> KHONG_BIET mau thuan
 *   voi mo ta don_khong_ghi_nhan ("mua roi ma khong thay don"). Gio KHONG_BIET chi danh cho ca can
 *   TRA DU LIEU/XU LY cu the (ma don, so tien, yeu cau rut da gui, khieu nai).
 * - Model chi thay mo ta, KHONG thay cau tra loi, nen phai noi ro: chi chon chu de khi cau tra loi
 *   soan san tra loi DUNG dieu khach hoi - khong phai vi cau hoi cham tu khoa "hoa hong"/"don".
 * - Cac cap chu de de nham duoc tach bang luat tuong minh (vd "bao lau co tien": sau khi MUA ->
 *   khi_nao_nhan_tien, sau khi RUT -> cach_rut_tien).
 * - Ket qua thu ba XA_GIAO (2026-11-08): cam on/"ok"/chao -> im lang, khong bao admin (FAQ_SMALL_TALK).
 */
export function buildClassifierSystemPrompt(topics: FaqTopic[]): string {
  const list = topics.map((t) => `- ${t.id}: ${t.description}`).join("\n");
  const examples = CLASSIFIER_EXAMPLES.map((e) => `"${e.question}" → ${classifierOutputLabel(e.expected)}`).join(
    "\n"
  );
  return (
    `Bạn phân loại tin nhắn khách gửi riêng cho một bot hoàn tiền mua sắm trên Zalo. ` +
    `Mỗi chủ đề bên dưới có sẵn MỘT câu trả lời soạn trước; việc của bạn là chọn chủ đề mà câu trả lời ` +
    `soạn sẵn của nó trả lời ĐÚNG điều khách đang hỏi.\n\n` +
    `Bối cảnh: khách gửi link sản phẩm cho bot, bot gửi lại link đã gắn mã hoàn tiền; khách mua qua link đó ` +
    `thì sàn trả hoa hồng và bot chia lại phần lớn cho khách. Mỗi khách có một trang dashboard riêng để xem ` +
    `đơn, số dư và rút tiền.\n\n` +
    `Khách hay viết không dấu, viết tắt, sai chính tả: "ko"/"k" = không, "dc"/"đc" = được, "hh" = hoa hồng, ` +
    `"sp" = sản phẩm, "ad" = admin, "stk"/"tk" = số tài khoản/tài khoản, "bn" = bao nhiêu hoặc bạn. ` +
    `Hiểu theo nghĩa của cả câu, đừng bám từ khoá.\n\n` +
    `Chủ đề:\n${list}\n\n` +
    `Phân biệt các chủ đề dễ nhầm:\n` +
    `- Hỏi TẠI SAO có tiền, tiền từ đâu ra, có thật/lừa đảo không, có mất phí không → co_che_hoan_tien. ` +
    `Hỏi PHẢI LÀM GÌ (gửi link ở đâu, copy link sao, nhắn trong group hay nhắn riêng) → cach_dung_bot.\n` +
    `- Chờ bao lâu từ lúc MUA HÀNG tới lúc tiền vào số dư → khi_nao_nhan_tien. ` +
    `Hỏi cách rút, mức rút tối thiểu, hoặc gửi yêu cầu RÚT rồi bao lâu tiền về ngân hàng → cach_rut_tien.\n` +
    `- Hỏi XEM tiền/đơn ở đâu, mình có bao nhiêu tiền → xem_so_du. Hỏi LẤY tiền ra → cach_rut_tien.\n` +
    `- Đơn KHÔNG hiện, bị mất, không được tính → don_khong_ghi_nhan. ` +
    `Đơn CÓ hiện nhưng còn đang chờ duyệt → khi_nao_nhan_tien.\n` +
    `- Hỏi về giỏ hàng (thêm vào giỏ trước, đặt từ giỏ) → gio_hang, kể cả khi hỏi "vì sao không được tính" ` +
    `mà có nhắc tới giỏ hàng. Hỏi chung các bước dùng bot → cach_dung_bot.\n` +
    `- Hỏi CHUNG "nếu trả hàng / huỷ đơn thì sao" → tra_hang. Hỏi vì sao đơn CỦA MÌNH bị huỷ → KHONG_BIET.\n` +
    `- Dùng voucher/mã giảm giá/xu có ảnh hưởng tiền hoàn không → voucher_giam_gia, không phải ty_le_hoa_hong.\n` +
    `- Lỡ xem video/livestream rồi mới đặt → don_khong_ghi_nhan (không liên quan giỏ hàng).\n` +
    `- Tên ngân hàng/ví (Vietcombank, MoMo...) là nơi NHẬN TIỀN RÚT → cach_rut_tien. ` +
    `san_ho_tro chỉ dành cho sàn mua hàng (Shopee, Lazada, Tiki...).\n` +
    `- Mua ở NHIỀU SHOP / KHÁC SHOP (nhiều đơn, chung một đơn, chung một link) → chỉ mua_khac_shop. ` +
    `Mua thêm món trong CÙNG shop, hoặc mua nhiều món mà không nhắc tới shop khác → mua_them_cung_shop. ` +
    `Cả hai trường hợp này có nhắc giỏ hàng cũng KHÔNG kèm gio_hang.\n\n` +
    `Trả về KHONG_BIET khi:\n` +
    `- Câu hỏi chạm từ khoá (hoa hồng, đơn, rút tiền...) nhưng hỏi chuyện mà câu trả lời của chủ đề không nói tới, ` +
    `ví dụ mua hộ bằng tài khoản người khác, đơn đặt trước khi biết tới bot, đổi số tài khoản đã điền.\n` +
    `- Cần tra dữ liệu hoặc xử lý trường hợp cụ thể của riêng người này: nêu mã đơn, nêu số tiền cụ thể, ` +
    `yêu cầu rút đã gửi mà chưa nhận, đơn bị huỷ hoặc sai số, khiếu nại. Ví dụ "sao tôi chưa nhận được tiền", ` +
    `"mình rút hôm qua sao chưa thấy về", "bot báo 20k mà dashboard có 12k".\n` +
    `- Khách muốn gặp người thật ("ad ơi", "alo có ai không", "cho mình gặp admin"), ` +
    `hoặc tin nhắn không phải câu hỏi về các chủ đề trên.\n` +
    `Lưu ý: câu hỏi CHUNG mà chỉ xưng "mình/tôi" vẫn phân loại bình thường — "xem đơn của mình ở đâu" → xem_so_du ` +
    `(câu trả lời gửi đúng link dashboard riêng của họ), "mua rồi mà không thấy đơn đâu" → don_khong_ghi_nhan.\n\n` +
    `Trả về XA_GIAO khi tin nhắn CHỈ là xã giao, không hỏi gì và không nhờ gì: cảm ơn, "ok", "dạ", "vâng", ` +
    `chào, tạm biệt, khen, hoặc chỉ có biểu tượng cảm xúc. Có kèm câu hỏi ("cảm ơn, mà rút sao em") thì phân loại ` +
    `câu hỏi. Gọi admin / hỏi có ai không là muốn gặp người thật → KHONG_BIET, không phải XA_GIAO.\n\n` +
    `Định dạng:\n` +
    `- CHỈ trả về id chủ đề cách nhau bằng dấu phẩy, hoặc đúng chữ KHONG_BIET, hoặc đúng chữ XA_GIAO. ` +
    `Không viết câu trả lời, không giải thích.\n` +
    `- Tối đa ${MAX_TOPICS} id. Nếu câu hỏi hỏi nhiều hơn ${MAX_TOPICS} thứ, chọn ${MAX_TOPICS} ý chính nhất.\n` +
    `- Không chắc thì trả về đúng chữ KHONG_BIET. ` +
    `Thà không biết còn hơn đoán sai — người thật sẽ vào trả lời thay bạn.\n\n` +
    `Ví dụ:\n${examples}`
  );
}

/**
 * Chi chap nhan id CO THAT trong danh sach chu de - model tra ve gi khac deu bi bo qua, nen khong
 * co duong nao de model bia ra mot chu de moi. Qua MAX_TOPICS id thi coi nhu model doc vet ca danh
 * sach thay vi chon, tra rong (im lang + bao admin) thay vi doan 2 chu de dau tien.
 */
export function parseTopicIds(raw: string, topics: FaqTopic[]): string[] {
  const valid = new Set(topics.map((t) => t.id));
  const found: string[] = [];
  for (const match of raw.matchAll(/[a-z0-9_]+/g)) {
    const token = match[0];
    if (valid.has(token) && !found.includes(token)) found.push(token);
  }
  // XA_GIAO chi duoc tin khi KHONG kem chu de nao: lo model tra "XA_GIAO, cach_rut_tien" thi cau hoi
  // that thang - im lang voi nguoi dang hoi la loi te hon tra loi thua.
  if (found.length === 0 && /\bxa_giao\b/i.test(raw)) return [FAQ_SMALL_TALK];
  return found.length <= MAX_TOPICS ? found : [];
}

export interface ClaudeFaqClassifierOptions {
  apiKey: string;
  model: string;
  timeoutMs?: number;
  /** Bao so token that cua moi luot goi - chi `npm run faq:eval` dung de do chi phi theo model. */
  onUsage?: (usage: { inputTokens: number; outputTokens: number }) => void;
}

/**
 * Tham so sinh phu thuoc model (2026-12-02). Model doi cu (Haiku 4.5, Sonnet/Opus 4.x truoc 4.7, Claude 3)
 * giu y nguyen request goc: `temperature: 0` + `max_tokens: 64`. Model doi moi TU CHOI `temperature` khac
 * mac dinh (400 - doi FAQ_MODEL ma khong sua cho nay la MOI cau hoi deu loi, bot im lang + bao admin) va
 * tu bat "suy nghi" - suy nghi tinh vao max_tokens nen 64 co the het truoc khi ra chu nao. Vi vay:
 *  - Sonnet 5.5: tat suy nghi bang `between_tools` (chi model nay nhan), effort `low` (muc tai lieu
 *    Anthropic khuyen cho phan loai).
 *  - Model moi khac (Haiku 5.5, Opus 5.x...): suy nghi thich ung o effort `low`, chua du cho cho suy nghi.
 */
export function classifierGenerationParams(model: string): Record<string, unknown> {
  if (/^claude-(3|haiku-4|sonnet-4|opus-4-[0-6](\b|-))/.test(model)) {
    return { max_tokens: 64, temperature: 0 };
  }
  if (model === "claude-sonnet-5-5") {
    return { max_tokens: 256, thinking: { type: "between_tools" }, output_config: { effort: "low" } };
  }
  return { max_tokens: 2048, output_config: { effort: "low" } };
}

/**
 * Goi Claude de PHAN LOAI cau hoi, KHONG de sinh cau tra loi - text gui user luon la chuoi admin
 * soan san (xem faqService.answerFor). Day la ly do bot khong the bia thong tin ve tien.
 */
export class ClaudeFaqClassifier implements FaqClassifier {
  private readonly client: Anthropic;

  constructor(private readonly options: ClaudeFaqClassifierOptions) {
    this.client = new Anthropic({
      apiKey: options.apiKey,
      timeout: options.timeoutMs ?? 10_000,
    });
  }

  async classify(question: string, topics: FaqTopic[]): Promise<string[]> {
    // Phan loai can ON DINH: model cu dung temperature 0; model moi khong nhan tham so nay (xem
    // classifierGenerationParams). Ep kieu vi SDK dang cai chua co kieu cho thinking "between_tools".
    const params = {
      model: this.options.model,
      ...classifierGenerationParams(this.options.model),
      system: buildClassifierSystemPrompt(topics),
      // Cau hoi cua user di trong messages, KHONG nhet vao system - giu ranh gioi prompt injection.
      messages: [{ role: "user", content: question }],
    } as unknown as Anthropic.MessageCreateParamsNonStreaming;
    const response = await this.client.messages.create(params);
    this.options.onUsage?.({
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
    });

    const text = response.content
      .filter((block): block is Anthropic.TextBlock => block.type === "text")
      .map((block) => block.text)
      .join(" ");

    return parseTopicIds(text, topics);
  }
}
