
/**
 * Bo chu de FAQ bot tu tra loi trong Zalo DM (2026-09-13).
 *
 * `description` KHONG gui cho user - day la text LLM doc de phan loai cau hoi.
 * `defaultAnswer` la text gui cho user khi admin chua tuy chinh; admin sua lai qua /admin/settings
 * (key `faq_answer_<id>`, xem settingsRegistry.ts) - noi dung sua se GHI DE defaultAnswer.
 *
 * Them chu de moi = them 1 entry o day; form /admin/settings tu sinh them 1 o textarea tuong ung.
 */
export interface FaqTopic {
  /** Chi dung [a-z0-9_] - parseTopicIds() do id trong text model tra ve bang regex nay. */
  id: string;
  /** Nhan hien thi tren form /admin/settings. */
  label: string;
  /**
   * Mo ta cho LLM phan loai, viet CO DAU (2026-11-08): khach go co dau la chu yeu, va cau nay con hien
   * cho admin o /admin/settings ("Bot nhan ra chu de nay khi:"). Chi liet ke nhung gi defaultAnswer
   * THAT SU tra loi - liet ke rong hon thi bot gui cau tra loi khong dung cau hoi. Luat phan biet giua
   * cac chu de nam o buildClassifierSystemPrompt (claudeClassifier.ts), khong lap lai o day.
   */
  description: string;
  defaultAnswer: string;
  /**
   * Bat/tat mac dinh khi admin chua bam Luu o /admin/settings (2026-11-12, yeu cau chu bot: cau hoi
   * kho bot hay tra loi lech ngu canh, chi giu 5 chu de de tra loi dung). Chu de TAT van nam trong
   * prompt phan loai - bo khoi prompt thi cau hoi ve tra hang co the bi ep vao chu de gan nhat dang
   * bat va bot lai tra loi lech. Chu de tat -> cau "ngoai pham vi" + bao admin (xem faqService.ts).
   */
  enabledByDefault: boolean;
}

/** Placeholder duoc phep dung trong defaultAnswer/cau tra loi admin sua - xem faqService.answerFor(). */
export const FAQ_ANSWER_PLACEHOLDERS = [
  "userSharePercent",
  "botSharePercent",
  "withdrawalThreshold",
  "dashboardUrl",
  // Danh sach san dang ho tro - xem formatUsageText() de biet vi sao phai la placeholder.
  "san",
  // Thue/phi san + vi du 10.000d tinh qua computeCommissionBreakdown (2026-11-09): cau "trừ 1% phí
  // sàn" tung go cung, doi phi sang 5% thi bot van noi 1%.
  "taxPercent",
  "platformFeePercent",
  "viDuSauThue",
  "viDuSauPhiSan",
];

/** So phut khoa FAQ mac dinh sau khi admin go tay trong thread (admin doi duoc tren /admin/settings). */
export const FAQ_MUTE_MINUTES_DEFAULT = 30;

/**
 * Cau tra loi mac dinh khi classifier KHONG nhan ra chu de nao (2026-09-13, yeu cau truc tiep cua
 * user) - thay vi im lang hoan toan, bao user biet la cau hoi ngoai pham vi bot tra loi duoc va admin
 * se vao xu ly, tranh cam giac bot bi loi khong phan hoi gi. Admin sua duoc qua /admin/settings (key
 * SETTINGS_KEYS.faqOutOfScopeReply). KHONG ap dung khi thread dang bi khoa (admin dang go tay / lenh
 * "/im") - resolve() van IM LANG trong 2 truong hop do, vi isFaqThreadMuted() la buoc kiem tra DAU
 * TIEN, truoc ca buoc goi classifier (xem faqService.ts).
 */
export const FAQ_OUT_OF_SCOPE_REPLY_DEFAULT =
  "Câu hỏi này ngoài phạm vi mà em có thể trả lời. Anh/Chị đợi xíu sẽ có Admin trả lời nha";

export const FAQ_TOPICS: FaqTopic[] = [
  {
    id: "co_che_hoan_tien",
    label: "Cơ chế hoàn tiền",
    enabledByDefault: false,
    description:
      "Khách hỏi hoàn tiền là gì, bot hoạt động ra sao, tiền ở đâu ra, vì sao bot lại chia tiền cho mình, có thật không, có lừa đảo không, có mất phí hay phải nạp tiền không, mua qua link có bị đắt hơn mua thường không.",
    defaultAnswer:
      `Dạ để em giải thích nhanh nha 😊\n\n` +
      `Khi bạn mua hàng qua link em gửi, sàn trả cho em một khoản hoa hồng tiếp thị. ` +
      `Em chia lại cho bạn {{userSharePercent}}% khoản đó, em giữ {{botSharePercent}}% để vận hành.\n\n` +
      `Các bước rất đơn giản:\n` +
      `1️⃣ Bạn gửi link sản phẩm cho em\n` +
      `2️⃣ Em gửi lại link đã gắn mã hoàn tiền\n` +
      `3️⃣ Bạn mở link đó và đặt hàng ngay trong phiên\n` +
      `4️⃣ Đơn được sàn xác nhận là tiền vào số dư của bạn\n\n` +
      `Bạn không mất thêm đồng nào cả, giá vẫn y như bạn mua bình thường nha!`,
  },
  {
    id: "ty_le_hoa_hong",
    label: "Tỉ lệ hoa hồng",
    enabledByDefault: true,
    description:
      "Khách hỏi được bao nhiêu phần trăm, bot giữ bao nhiêu, chia thế nào, tiền hoàn tính ra sao, bị trừ những khoản gì (thuế, phí sàn), vì sao tiền nhận ít hơn hoa hồng gốc, vì sao sản phẩm này hoa hồng cao còn sản phẩm kia thấp.",
    defaultAnswer:
      `Bạn nhận {{userSharePercent}}% hoa hồng mỗi đơn nha 💰\n\n` +
      `Cách tính: hoa hồng sàn trả → trừ {{taxPercent}}% thuế → trừ {{platformFeePercent}}% phí sàn → phần còn lại bạn nhận {{userSharePercent}}%, em giữ {{botSharePercent}}%.\n\n` +
      `Ví dụ hoa hồng gốc 10.000đ: trừ thuế còn {{viDuSauThue}}, trừ phí sàn còn {{viDuSauPhiSan}}, bạn nhận {{userSharePercent}}% của {{viDuSauPhiSan}}.\n\n` +
      `Tỉ lệ hoa hồng gốc cao hay thấp là do từng sản phẩm và từng shop quy định, không phải em đặt nha.`,
  },
  {
    id: "khi_nao_nhan_tien",
    label: "Khi nào nhận được tiền",
    enabledByDefault: true,
    description:
      "Khách hỏi mua xong bao lâu thì có tiền, khi nào đơn được sàn xác nhận, vì sao phải chờ lâu, trạng thái \"Chờ xác nhận\" hay \"Đang tạm giữ\" nghĩa là gì, đơn được duyệt thì bot có báo không.",
    defaultAnswer:
      `Đơn cần thời gian để sàn xác nhận, thường vài ngày đến vài tuần tuỳ sàn và tuỳ đơn ạ ⏳\n\n` +
      `Lý do là sàn phải đợi bạn nhận hàng xong và hết hạn đổi trả mới chốt hoa hồng.\n\n` +
      `Bạn không cần hỏi lại đâu nha — cứ có đơn được xác nhận là em tự nhắn báo bạn liền 🔔`,
  },
  {
    id: "xem_so_du",
    label: "Xem số dư / dashboard",
    enabledByDefault: true,
    description:
      "Khách hỏi xem tiền, số dư, đơn hàng của mình ở đâu, mình có bao nhiêu tiền rồi, dashboard là gì, mất link dashboard thì lấy lại thế nào.",
    defaultAnswer:
      `Bạn xem ở dashboard riêng của mình nha 📊\n\n` +
      `{{dashboardUrl}}\n\n` +
      `Ở đó có đầy đủ từng đơn, số dư khả dụng và lịch sử rút tiền. Link này cố định, lưu lại xài hoài được.\n\n` +
      `Lỡ mất link thì nhắn "xemhh" cho em là em gửi lại ngay!`,
  },
  {
    id: "cach_rut_tien",
    label: "Cách rút tiền",
    enabledByDefault: true,
    description:
      "Khách hỏi cách rút tiền, rút tối thiểu bao nhiêu, rút về ngân hàng hay ví nào (Vietcombank, MoMo... có được không), cần điền thông tin gì, rút một phần được không, gửi yêu cầu rút rồi bao lâu tiền về tài khoản ngân hàng.",
    defaultAnswer:
      `Rút tiền dễ lắm nha 💸\n\n` +
      `Khi số dư khả dụng đạt từ {{withdrawalThreshold}} trở lên, dashboard sẽ hiện nút yêu cầu rút:\n` +
      `{{dashboardUrl}}\n\n` +
      `Vài lưu ý:\n` +
      `• Mỗi lần rút là rút TOÀN BỘ số dư khả dụng, chưa hỗ trợ rút một phần\n` +
      `• Bạn điền ngân hàng / số tài khoản / tên chủ tài khoản\n` +
      `• Admin sẽ nhắn riêng xác nhận lại với bạn trước khi chuyển khoản thật`,
  },
  {
    id: "cach_dung_bot",
    label: "Cách dùng bot",
    enabledByDefault: true,
    description:
      "Khách hỏi phải làm gì để được hoàn tiền: gửi link cho bot ở đâu, copy link sản phẩm thế nào, gửi trong group hay nhắn riêng, nhận link từ bot rồi làm gì tiếp, đặt hàng cần lưu ý gì.",
    defaultAnswer:
      `Đơn giản lắm ạ 🥳\n\n` +
      `Bạn copy link sản phẩm trên {{san}} rồi gửi cho em — gửi trong group hoặc nhắn riêng cho em đều được nha (nhắn riêng nếu bạn không muốn người khác thấy mình mua gì 😉).\n\n` +
      `Em sẽ gửi lại link đã gắn mã hoàn tiền. Bạn mở đúng link đó và đặt hàng luôn trong phiên là xong!\n\n` +
      `⚠️ Quan trọng: đừng xem video/livestream xen giữa lúc mở link và lúc đặt hàng, đơn sẽ không được ghi nhận đó.`,
  },
  {
    id: "don_khong_ghi_nhan",
    label: "Đơn không được ghi nhận",
    enabledByDefault: false,
    description:
      "Khách nói đã mua qua link mà không thấy đơn trên dashboard, đơn bị mất, bấm link rồi mà không được tính hoa hồng, lỡ xem video/livestream xen giữa rồi mới đặt; hỏi vì sao đơn không được ghi nhận hoặc làm sao để không bị mất đơn.",
    defaultAnswer:
      `Bạn kiểm tra giúp em mấy điểm này nha 🔍\n\n` +
      `• Có mở đúng link em gửi và đặt hàng ngay trong phiên đó không?\n` +
      `• Có lỡ xem video hoặc livestream xen giữa không? Đây là lý do phổ biến nhất khiến đơn không được ghi nhận\n` +
      `• Đơn mới đặt thường cần vài ngày mới hiện, không lên ngay đâu ạ\n\n` +
      `Nếu chắc chắn đã làm đúng mà vẫn không thấy, bạn nhắn em kèm mã đơn để em kiểm tra giúp nha!`,
  },
  {
    id: "san_ho_tro",
    label: "Sàn được hỗ trợ",
    enabledByDefault: false,
    description:
      "Khách hỏi bot hỗ trợ sàn (nơi mua hàng) nào, link Lazada / TikTok Shop / Tiki / Điện Máy Xanh... có dùng được không, mua ở đâu thì được hoàn tiền. Không phải câu hỏi về ngân hàng nhận tiền.",
    defaultAnswer:
      `Hiện em chỉ hỗ trợ **{{san}}** thôi ạ 🛒\n\n` +
      `Các sàn khác em chưa hỗ trợ, bạn gửi link vào em sẽ báo lại ngay nha.\n\n` +
      `Có thêm sàn mới em sẽ báo trong group liền!`,
  },
  // 4 chu de duoi them 2026-11-08 (yeu cau chu bot): truoc do 4 cau hoi nay roi vao "ngoai pham vi"
  // + bao admin. Cau tra loi bam theo /so-tay (handbookHtml.ts) - sua luat o Sổ tay thi ra soat o day.
  {
    id: "voucher_giam_gia",
    label: "Dùng voucher / mã giảm giá",
    enabledByDefault: false,
    description:
      "Khách hỏi dùng voucher, mã giảm giá, mã freeship hay xu khi đặt hàng thì có còn được hoàn tiền không, có bị giảm tiền hoàn không.",
    // "Hoa hong tinh tren gia sau voucher/xu" - do that o commissionLookup (xem tra-hoa-hong-truoc.md).
    defaultAnswer:
      `Bạn cứ dùng voucher, mã giảm giá hay xu bình thường nha 🎟️\n\n` +
      `Hoa hồng được tính trên số tiền bạn thực trả sau khi trừ voucher/xu, nên tiền hoàn có thể thấp hơn số ước tính em báo lúc gửi link một chút. ` +
      `Số chính xác sẽ chốt khi sàn duyệt đơn.`,
  },
  {
    id: "gio_hang",
    label: "Giỏ hàng",
    enabledByDefault: false,
    description:
      "Khách hỏi về giỏ hàng: thêm sản phẩm vào giỏ trước rồi mới bấm link có được không, sản phẩm đã có sẵn trong giỏ thì làm sao, đặt từ giỏ hàng có được tính không.",
    // Cau 1 = dieu kien bat buoc o /so-tay. Cau "xoa khoi gio roi bam link" la loi khuyen, Sổ tay chua ghi.
    defaultAnswer:
      `Bạn đừng thêm sản phẩm vào giỏ hàng trước khi bấm link em gửi nha 🛒\n\n` +
      `Cách chắc ăn nhất: bấm link em gửi rồi đặt hàng luôn trong phiên đó. ` +
      `Nếu sản phẩm đã nằm sẵn trong giỏ từ trước, bạn xoá nó khỏi giỏ rồi mới bấm link em gửi để đặt.`,
  },
  {
    id: "tra_hang",
    label: "Trả hàng / huỷ đơn",
    enabledByDefault: false,
    description:
      "Khách hỏi CHUNG nếu trả hàng, hoàn hàng, đổi trả hoặc huỷ đơn thì sao, có bị mất tiền hoàn không, đã rút tiền rồi mới trả hàng thì có phải trả lại không.",
    // "khong phai chuyen tien lai" la rang buoc NIEM TIN (giong payoutDebtNoticeTemplate), dung bo.
    // Don chua rut bi huy -> thu hoi tron khoi so du, khong no; don da rut -> ghi no (ledger-va-tien.md).
    defaultAnswer:
      `Nếu bạn trả hàng hoặc huỷ đơn thì sàn không trả hoa hồng cho đơn đó, nên đơn sẽ không được hoàn tiền nha 📦\n\n` +
      `• Tiền của đơn chưa rút: được trừ khỏi số dư của bạn.\n` +
      `• Tiền của đơn đã rút rồi: khoản đó ghi thành nợ, bạn không phải chuyển tiền lại. ` +
      `Nợ được tự trừ khi bạn gửi yêu cầu rút tiền lần sau, dashboard hiện rõ bạn đang nợ bao nhiêu.`,
  },
  {
    id: "mua_them_cung_shop",
    label: "Mua thêm món trong cùng shop",
    enabledByDefault: false,
    description:
      "Khách hỏi mua thêm sản phẩm khác trong cùng shop, cùng đơn (không gửi link món đó) thì có được tính hoa hồng không, mua nhiều món một lúc có được không.",
    // Cau 1 = nguyen y muc "Mua them san pham khac trong cung shop" cua /so-tay. Mon o shop KHAC khong
    // ve user (hoa hong gian tiep cua chu bot, import-bao-cao-shopee.md) - dung hua "nhieu shop".
    defaultAnswer:
      `Được nha 🛍️ Khi bạn mở link em gửi và đặt hàng, các sản phẩm mua thêm trong cùng đơn vẫn được tính hoa hồng, kể cả sản phẩm bạn không gửi link cho em.\n\n` +
      `Món ở shop khác thì bạn gửi link món đó cho em để lấy link riêng nha.`,
  },
];
