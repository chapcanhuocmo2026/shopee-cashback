import { buildSortableListScript } from "./sortableListScript.js";

/**
 * JS client cua trang /admin/tips (2026-10-14), dang chuoi de test duoc bang node:vm (xem
 * tipsAdminScript.test.ts). Tu 2026-11-04 than script nam o sortableListScript.ts (dung chung voi
 * /admin/san-pham) - file nay chi con cau hinh cua Tips.
 *
 * Mo/dong form Sua/Xoa/Them khong can JS: dung checkbox an + label (xem adminTipsHtml.ts va admin.css).
 */
export const TIPS_ADMIN_SCRIPT = buildSortableListScript({
  listId: "tips-list",
  itemAttr: "data-tip-id",
  handleSelector: ".tip-handle",
  reorderUrl: "/admin/tips/reorder",
  errorId: "tips-order-error",
  searchId: "tips-search",
  noMatchId: "tips-no-match",
});
