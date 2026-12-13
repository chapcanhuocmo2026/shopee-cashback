/**
 * Lenh xem dashboard, dung chung Zalo + Telegram. "kiem tra" them 2026-12-02 (chu bot: user hay nhan
 * "Kiểm tra"/"kiemtra" de xem thong tin cua minh); Telegram nhan cung lenh tu 2026-12-13. So khop CA TIN
 * NHAN sau khi bo dau, hoa/thuong, khoang trang va dau cau - "Kiểm tra.", "kiem tra", "KIEMTRA" deu khop; cau
 * dai hon ("kiểm tra giúp đơn hôm qua") KHONG khop.
 */
const DASHBOARD_COMMANDS = new Set(["xemhh", "kiemtra"]);

export function isDashboardCommand(text: string): boolean {
  const normalized = text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  return DASHBOARD_COMMANDS.has(normalized);
}
