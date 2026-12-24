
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
      `Dạ để em giải thích nhanh cơ chế hoàn tiền cho mình dễ hiểu nha 😊\n\n` +
      `Khi bạn mua sắm qua link của em, {{san}} sẽ trích một khoản hoa hồng tiếp thị. Sau khi trừ thuế và phí sàn, em gửi lại cho bạn {{userSharePercent}}%, chỉ giữ {{botSharePercent}}% để duy trì hệ thống.\n\n` +
      `4 bước nhận hoàn tiền cực đơn giản:\n` +
      `1️⃣ Gửi link sản phẩm bạn muốn mua cho em\n` +
      `2️⃣ Nhận lại link ưu đãi đã gắn mã hoàn tiền\n` +
      `3️⃣ Bấm vào link và đặt hàng ngay trong phiên đó\n` +
      `4️⃣ Chờ sàn duyệt đơn thành công là tiền tự động cộng vào số dư của bạn\n\n` +
      `💡 Cam kết: Giá sản phẩm giữ nguyên 100% như lúc bạn tự mua, không hề phát sinh thêm bất kỳ chi phí nào nha!`,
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
      `Đơn hàng cần khoảng 5–7 ngày kể từ lúc bạn nhận hàng thành công để Sàn đối soát và xác nhận hoàn tiền ạ ⏳\n\n` +
      `Riêng đơn có tiền hoàn lớn sẽ hiện "Đang tạm giữ" thêm một thời gian rồi mới chuyển sang "Khả dụng", ngày mở khoá ghi ngay trên đơn trong trang cá nhân của bạn.\n\n` +
      `Bạn cứ yên tâm nhé — ngay khi Sàn duyệt đơn, hệ thống sẽ tự động nhắn báo cho bạn liền mà không cần phải canh hay hỏi lại đâu nha! 🔔`,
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
      `Rút tiền hoàn đơn giản lắm nha 💸\n\n` +
      `Khi số dư khả dụng đạt từ {{withdrawalThreshold}} trở lên, nút Yêu cầu rút tiền trên trang cá nhân sẽ tự động mở khóa:\n` +
      `🔗 {{dashboardUrl}}\n\n` +
      `Lưu ý nhanh khi rút tiền:\n` +
      `• Hệ thống mặc định rút toàn bộ số dư khả dụng (không hỗ trợ rút lẻ một phần).\n` +
      `• Bạn điền chính xác: Tên ngân hàng (hoặc ví Momo, ZaloPay) – Số tài khoản – Tên chủ tài khoản.\n` +
      `• Admin sẽ đối soát và chuyển khoản cho bạn trong vòng 24h ạ!`,
  },
  {
    id: "cach_dung_bot",
    label: "Cách dùng bot",
    enabledByDefault: true,
    description:
      "Khách hỏi phải làm gì để được hoàn tiền: gửi link cho bot ở đâu, copy link sản phẩm thế nào, gửi trong group hay nhắn riêng, nhận link từ bot rồi làm gì tiếp, đặt hàng cần lưu ý gì.",
    defaultAnswer:
      `Cách săn hoàn tiền đơn giản lắm ạ 🥳\n\n` +
      `Bạn chỉ cần copy link sản phẩm trên {{san}} rồi gửi cho em — gửi trong group hoặc nhắn riêng đều được nha (nhắn riêng cho kín đáo nếu bạn ngại người khác thấy món mình mua 😉).\n\n` +
      `Em sẽ trả lại link đã gắn mã hoàn tiền. Bạn bấm mở đúng link đó và đặt hàng ngay là xong!\n\n` +
      `⚠️ Lưu ý quan trọng:\n` +
      `• Món đã nằm sẵn trong giỏ thì bạn xoá khỏi giỏ trước, rồi mới bấm link em gửi.\n` +
      `• Sau khi mở link, bạn vui lòng đặt hàng liền, không bấm xem video hay livestream xen giữa vì sẽ làm mất mã ghi nhận đơn của Sàn nha!`,
  },
  {
    id: "don_khong_ghi_nhan",
    label: "Đơn không được ghi nhận",
    enabledByDefault: false,
    description:
      "Khách nói đã mua qua link mà không thấy đơn trên dashboard, đơn bị mất, bấm link rồi mà không được tính hoa hồng, lỡ xem video/livestream xen giữa rồi mới đặt; hỏi vì sao đơn không được ghi nhận hoặc làm sao để không bị mất đơn.",
    defaultAnswer:
      `Bạn kiểm tra giúp em 4 lý do phổ biến khiến đơn chưa hiển thị hoàn tiền nha 🔍\n\n` +
      `• Chưa chốt đơn liền: Bạn có mở đúng link em gửi và đặt hàng ngay lúc đó không?\n` +
      `• Thêm giỏ hàng từ trước: Sản phẩm đã nằm sẵn trong giỏ trước khi bấm link sẽ không được Sàn tính hoa hồng.\n` +
      `• Xem video / livestream xen giữa: Lướt xem video hoặc live ngay trước khi thanh toán sẽ làm đè mất mã ghi nhận đơn.\n` +
      `• Thời gian cập nhật: Đơn đặt hôm nay thì ngày mai mới lên hệ thống (do Sàn chốt dữ liệu cuối ngày).\n\n` +
      `Nếu đã đúng hết các bước trên và qua hôm sau vẫn chưa thấy đơn, bạn gửi giúp em mã đơn hàng để em kiểm tra hỗ trợ liền nha!`,
  },
  {
    id: "san_ho_tro",
    label: "Sàn được hỗ trợ",
    enabledByDefault: false,
    description:
      "Khách hỏi bot hỗ trợ sàn (nơi mua hàng) nào, link Lazada / TikTok Shop / Tiki / Điện Máy Xanh... có dùng được không, mua ở đâu thì được hoàn tiền. Không phải câu hỏi về ngân hàng nhận tiền.",
    defaultAnswer:
      `Hiện tại em chỉ hỗ trợ hoàn tiền cho {{san}} thôi ạ 🛒\n\n` +
      `Các sàn khác hệ thống chưa tích hợp nên nếu bạn gửi link vào, em sẽ chưa nhận diện và chuyển đổi được nha.\n\n` +
      `Khi nào mở rộng thêm sàn mới, em sẽ thông báo ngay trong group để cả nhà cùng săn hoàn tiền nhé! 🥰`,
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
      `Nếu món đó đã nằm sẵn trong giỏ, bạn xoá khỏi giỏ rồi mới bấm link. Mở link xong thì bạn thêm vào giỏ hay bấm mua ngay đều được, miễn là đặt hàng luôn trong phiên đó nha.`,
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
      `Được nha 🛍️ Bạn mở link em gửi trước, rồi chọn thêm các món khác của cùng shop đó và đặt chung trong cùng đơn là vẫn được tính hoa hồng, kể cả món bạn không gửi link cho em.\n\n` +
      `Món ở shop khác thì bạn gửi link món đó cho em để lấy link riêng, đặt xong đơn của shop này rồi mới mở link của shop kia nha.`,
  },
  // Khach hay hoi (chu bot 2026-12-24). Bat mac dinh, khac mua_them_cung_shop: "khac shop" la dau hieu phan biet.
  {
    id: "mua_khac_shop",
    label: "Mua hàng ở nhiều shop khác nhau",
    enabledByDefault: true,
    description:
      "Khách hỏi mua hàng của NHIỀU SHOP KHÁC NHAU: mua nhiều đơn khác shop được không, một đơn gồm nhiều sản phẩm khác shop được không, gộp sản phẩm của nhiều shop vào một link hay thanh toán chung một lần được không.",
    defaultAnswer:
      `Bạn mua ở nhiều shop khác nhau được nha, nhưng em không gộp chung vào một link được, mỗi shop cần một link riêng ạ 🛍️\n\n` +
      `Bạn làm lần lượt từng shop giúp em:\n` +
      `1️⃣ Gửi em link sản phẩm của từng shop, em tạo cho mỗi shop một link\n` +
      `2️⃣ Mở link của shop thứ nhất, đặt hàng và thanh toán xong\n` +
      `3️⃣ Rồi mới mở link của shop tiếp theo và làm tương tự\n\n` +
      `⚠️ Bạn đừng gom sản phẩm của nhiều shop vào giỏ rồi thanh toán một lần nha, đơn có thể không được ghi nhận đủ hoa hồng đó.`,
  },
];
