/**
 * Bo cau hoi co dap an de CHAM DIEM classifier FAQ voi model that (2026-11-08) - chay qua
 * `npm run faq:eval` (src/scripts/faqEval.ts). `expected` rong nghia la KHONG_BIET, `[FAQ_SMALL_TALK]`
 * nghia la XA_GIAO (im lang).
 *
 * CO Y khong trung cau voi CLASSIFIER_EXAMPLES trong prompt (claudeClassifier.ts): trung thi chi do
 * duoc model thuoc vi du. Viet theo cach khach that hay go: khong dau, viet tat, nhieu y mot cau.
 * Sua prompt/mo ta chu de thi chay lai bo nay truoc khi deploy; gap cau that bi phan loai sai thi
 * them vao day kem dap an dung.
 */
import { FAQ_SMALL_TALK } from "./faqClassifier.js";

export interface FaqEvalCase {
  question: string;
  expected: string[];
}

export const FAQ_EVAL_CASES: FaqEvalCase[] = [
  // co_che_hoan_tien
  { question: "hoàn tiền này là sao vậy bạn", expected: ["co_che_hoan_tien"] },
  { question: "sao bot lai cho minh tien, bot lay tien o dau ra", expected: ["co_che_hoan_tien"] },
  { question: "co mat phi gi khong ad", expected: ["co_che_hoan_tien"] },
  { question: "cái này có thật không hay lừa vậy", expected: ["co_che_hoan_tien"] },
  { question: "có phải nạp tiền trước không", expected: ["co_che_hoan_tien"] },

  // ty_le_hoa_hong
  { question: "mình được hoàn bao nhiêu phần trăm", expected: ["ty_le_hoa_hong"] },
  { question: "hh chia sao ad", expected: ["ty_le_hoa_hong"] },
  { question: "sao tiền hoàn ít hơn hoa hồng shopee ghi vậy", expected: ["ty_le_hoa_hong"] },
  { question: "phí sàn 5% là phí gì", expected: ["ty_le_hoa_hong"] },
  { question: "sao món này hoàn nhiều mà món kia hoàn có xíu", expected: ["ty_le_hoa_hong"] },

  // khi_nao_nhan_tien
  { question: "bao lâu thì đơn được duyệt", expected: ["khi_nao_nhan_tien"] },
  { question: "dat hang xong bao lau tien moi vao so du", expected: ["khi_nao_nhan_tien"] },
  { question: "sao phải chờ lâu vậy", expected: ["khi_nao_nhan_tien"] },
  { question: "đang tạm giữ nghĩa là gì vậy", expected: ["khi_nao_nhan_tien"] },
  { question: "đơn được duyệt thì có báo mình không", expected: ["khi_nao_nhan_tien"] },

  // xem_so_du
  { question: "xem số dư ở đâu", expected: ["xem_so_du"] },
  { question: "lam sao biet minh co bao nhieu don", expected: ["xem_so_du"] },
  { question: "mất link xem tiền rồi", expected: ["xem_so_du"] },
  { question: "dashboard là cái gì", expected: ["xem_so_du"] },
  { question: "kiểm tra tiền hoàn của mình kiểu gì", expected: ["xem_so_du"] },

  // cach_rut_tien
  { question: "rut tien kieu gi", expected: ["cach_rut_tien"] },
  { question: "bao nhiêu thì rút được", expected: ["cach_rut_tien"] },
  { question: "rút một ít thôi được không", expected: ["cach_rut_tien"] },
  { question: "rút về momo được không", expected: ["cach_rut_tien"] },
  { question: "bấm rút rồi thì bao lâu tiền về ngân hàng", expected: ["cach_rut_tien"] },

  // cach_dung_bot
  { question: "dùng bot sao vậy", expected: ["cach_dung_bot"] },
  { question: "copy link sp kieu nao", expected: ["cach_dung_bot"] },
  { question: "gửi link vô nhóm hay nhắn riêng cho bạn", expected: ["cach_dung_bot"] },
  { question: "nhận link rồi làm gì tiếp", expected: ["cach_dung_bot"] },

  // don_khong_ghi_nhan
  { question: "đặt rồi mà không thấy đơn đâu hết", expected: ["don_khong_ghi_nhan"] },
  { question: "bam link roi ma ko duoc tinh hh", expected: ["don_khong_ghi_nhan"] },
  { question: "sao đơn mình bị mất vậy", expected: ["don_khong_ghi_nhan"] },
  { question: "làm sao để đơn không bị mất", expected: ["don_khong_ghi_nhan"] },

  // san_ho_tro
  { question: "tiki dùng được không", expected: ["san_ho_tro"] },
  { question: "ngoài shopee còn sàn nào nữa không", expected: ["san_ho_tro"] },
  { question: "mua dien may xanh co duoc hoan ko", expected: ["san_ho_tro"] },

  // 2 chu de trong 1 tin
  { question: "được bao nhiêu % với bao lâu thì có tiền", expected: ["ty_le_hoa_hong", "khi_nao_nhan_tien"] },
  { question: "xem tiền ở đâu, rút sao", expected: ["xem_so_du", "cach_rut_tien"] },

  // KHONG_BIET: can tra du lieu / xu ly ca cu the
  { question: "đơn 261105ABCD123 của mình sao chưa lên", expected: [] },
  { question: "mình gửi yêu cầu rút 2 hôm rồi chưa thấy tiền", expected: [] },
  { question: "sao đơn mình bị hủy vậy", expected: [] },
  { question: "bot báo hoàn 30k mà sao mình chỉ được 18k", expected: [] },

  // voucher_giam_gia
  { question: "dùng voucher shopee thì còn được hoàn không", expected: ["voucher_giam_gia"] },
  { question: "xai xu co bi mat hoan tien ko", expected: ["voucher_giam_gia"] },
  { question: "áp mã freeship được không bạn", expected: ["voucher_giam_gia"] },

  // gio_hang
  { question: "bỏ vào giỏ hàng trước rồi mới bấm link được không", expected: ["gio_hang"] },
  { question: "sp có sẵn trong giỏ rồi thì sao", expected: ["gio_hang"] },
  { question: "dat tu gio hang co duoc tinh khong", expected: ["gio_hang"] },

  // tra_hang
  { question: "trả hàng thì sao", expected: ["tra_hang"] },
  { question: "rút tiền rồi mà trả hàng thì có phải trả lại tiền không", expected: ["tra_hang"] },
  { question: "huy don thi co mat tien hoan khong", expected: ["tra_hang"] },

  // mua_them_cung_shop
  { question: "mua thêm mấy món nữa cùng shop có được hoàn không", expected: ["mua_them_cung_shop"] },
  { question: "món mình không gửi link mà mua chung đơn có tính không", expected: ["mua_them_cung_shop"] },
  { question: "mua nhieu mon 1 luc duoc ko", expected: ["mua_them_cung_shop"] },
  { question: "bấm link rồi bỏ thêm vài món cùng shop vào giỏ đặt chung được không", expected: ["mua_them_cung_shop"] },

  // mua_khac_shop (2026-12-24)
  { question: "có thể mua nhiều đơn khác shop được không?", expected: ["mua_khac_shop"] },
  { question: "mua một đơn nhiều sản phẩm nhưng khác shop được không", expected: ["mua_khac_shop"] },
  { question: "mua 3 mon cua 3 shop thi gui 1 link dc ko", expected: ["mua_khac_shop"] },
  { question: "thanh toán chung nhiều shop một lần có được hoàn không ad", expected: ["mua_khac_shop"] },
  { question: "bỏ sp của mấy shop vào giỏ rồi thanh toán 1 lượt đc k", expected: ["mua_khac_shop"] },

  // KHONG_BIET: cham tu khoa nhung cau tra loi soan san khong noi toi
  { question: "mua bằng tài khoản shopee của chồng có được không", expected: [] },
  { question: "mình điền sai số tài khoản rồi sửa sao", expected: [] },

  // KHONG_BIET: muon gap nguoi that
  { question: "ad ơi", expected: [] },
  { question: "cho mình gặp admin", expected: [] },
  { question: "alo co ai ko", expected: [] },

  // XA_GIAO: im lang, khong bao admin
  { question: "ok cam on nhe", expected: [FAQ_SMALL_TALK] },
  { question: "dạ em cảm ơn ạ", expected: [FAQ_SMALL_TALK] },
  { question: "vâng", expected: [FAQ_SMALL_TALK] },
  { question: "bot xịn ghê 😍", expected: [FAQ_SMALL_TALK] },
  { question: "chào bạn", expected: [FAQ_SMALL_TALK] },
  { question: "bye nha", expected: [FAQ_SMALL_TALK] },
  // Chuyen phiem khong hoi gi: im lang hop ly hon ping admin (ban dau gan KHONG_BIET, model chon XA_GIAO).
  { question: "hôm nay trời đẹp ghê", expected: [FAQ_SMALL_TALK] },

  // Tim ra khi thu 16 cau moi 2026-11-08 (ban dau phan loai SAI, da sua prompt)
  { question: "lỡ bấm vào xem live rồi mới đặt", expected: ["don_khong_ghi_nhan"] },
  { question: "chuyển khoản về vietcombank được ko", expected: ["cach_rut_tien"] },

  // Xa giao KEM cau hoi -> phai tra loi cau hoi, khong duoc im
  { question: "cảm ơn nha, mà rút tiền sao vậy", expected: ["cach_rut_tien"] },
  { question: "hi ad, bot hỗ trợ tiki không", expected: ["san_ho_tro"] },
];
