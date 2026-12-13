/**
 * Script keo-tha sap xep danh sach DUNG CHUNG (2026-11-04): /admin/tips va /admin/san-pham. Tach tu
 * tipsAdminScript.ts - logic giu nguyen, chi thay id/selector/url cung bang cau hinh `CFG`.
 *
 * Keo-tha dung HTML5 Drag and Drop GOC (khong thu vien): chi TAY NAM co draggable, vi the chua <input>/nut nen
 * keo ca the se lam khong boi chon duoc chu trong o nhap. Tha xong TU LUU qua POST `reorderUrl` (JSON
 * `{ids}`); luu loi thi tra the ve cho cu va bao loi de man hinh khong lech voi DB. Han che da chap nhan:
 * drag goc khong chay bang cam ung tren dien thoai (admin dung may tinh).
 *
 * Tim kiem (tuy chon, `searchId`) loc ngay tren trinh duyet theo data-search (da bo dau o server). DANG TIM
 * KIEM thi KHONG cho keo: the bi an co toa do 0 nen phep tinh cho chen se sai.
 *
 * Chuoi tra ve KHONG chua the <script>, backtick hay "${" de nhung an toan vao template string.
 * Luu y: trong template string TS, "\\u0300" moi ra "\u0300" trong JS.
 */
export interface SortableListConfig {
  listId: string;
  /** Thuoc tinh mang id so tren tung the, vd "data-tip-id". */
  itemAttr: string;
  handleSelector: string;
  reorderUrl: string;
  errorId: string;
  searchId: string | null;
  noMatchId: string | null;
}

export function buildSortableListScript(cfg: SortableListConfig): string {
  // JSON.stringify an toan trong <script>: cac gia tri la hang so trong code, khong co "<".
  return `
var CFG = ${JSON.stringify(cfg)};
function computeDropIndex(midpoints, clientY) {
  var index = 0;
  for (var i = 0; i < midpoints.length; i++) {
    if (clientY > midpoints[i]) index = i + 1;
  }
  return index;
}
function restoreOrder(list, cardsById, ids) {
  for (var i = 0; i < ids.length; i++) {
    if (cardsById[ids[i]]) list.appendChild(cardsById[ids[i]]);
  }
}
// PHAI giong normalizeTipSearch() trong adminTipsHtml.ts (co test chan 2 ban lech nhau).
function normalizeSearch(text) {
  return String(text).toLowerCase().normalize("NFD").replace(/[\\u0300-\\u036f]/g, "").replace(/đ/g, "d").trim();
}
(function () {
  var list = document.getElementById(CFG.listId);
  if (!list) return;
  var errorBox = document.getElementById(CFG.errorId);
  var searchBox = CFG.searchId ? document.getElementById(CFG.searchId) : null;
  var noMatch = CFG.noMatchId ? document.getElementById(CFG.noMatchId) : null;
  var searching = false;
  var dragged = null;
  var previous = [];
  var line = document.createElement("li");
  line.className = "tip-drop-line";
  line.setAttribute("aria-hidden", "true");

  function cards() {
    return Array.prototype.slice.call(list.querySelectorAll("[" + CFG.itemAttr + "]"));
  }
  function ids() {
    return cards().map(function (card) { return Number(card.getAttribute(CFG.itemAttr)); });
  }
  function setError(message) {
    if (!errorBox) return;
    errorBox.textContent = message || "";
    errorBox.style.display = message ? "block" : "none";
  }
  function cleanup() {
    if (line.parentNode) line.parentNode.removeChild(line);
    if (dragged) dragged.classList.remove("is-dragging");
  }
  function persist(before) {
    var now = ids();
    if (now.join(",") === before.join(",")) return;
    fetch(CFG.reorderUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ ids: now })
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) {
        if (!res.ok || body.ok === false) {
          throw { userMessage: body && body.message ? body.message : "Không lưu được thứ tự." };
        }
        setError("");
      });
    }).catch(function (err) {
      var byId = {};
      cards().forEach(function (card) { byId[card.getAttribute(CFG.itemAttr)] = card; });
      restoreOrder(list, byId, before);
      setError(err && err.userMessage ? err.userMessage : "Không lưu được thứ tự, kiểm tra kết nối rồi thử lại.");
    });
  }

  if (searchBox) {
    searchBox.addEventListener("input", function () {
      var query = normalizeSearch(searchBox.value);
      searching = query !== "";
      var shown = 0;
      cards().forEach(function (card) {
        var hit = !query || normalizeSearch(card.getAttribute("data-search") || "").indexOf(query) !== -1;
        card.style.display = hit ? "" : "none";
        if (hit) shown++;
      });
      if (noMatch) noMatch.style.display = searching && shown === 0 ? "block" : "none";
    });
  }

  list.addEventListener("dragstart", function (event) {
    if (searching) { event.preventDefault(); return; }
    var handle = event.target && event.target.closest ? event.target.closest(CFG.handleSelector) : null;
    if (!handle) return;
    dragged = handle.closest("[" + CFG.itemAttr + "]");
    if (!dragged) return;
    previous = ids();
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", dragged.getAttribute(CFG.itemAttr));
    if (event.dataTransfer.setDragImage) event.dataTransfer.setDragImage(dragged, 24, 24);
    // Them class SAU 1 nhip de anh keo (drag image) duoc chup luc the con ro net.
    setTimeout(function () { if (dragged) dragged.classList.add("is-dragging"); }, 0);
  });
  list.addEventListener("dragenter", function (event) {
    if (dragged) event.preventDefault();
  });
  list.addEventListener("dragover", function (event) {
    if (!dragged) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    var others = cards().filter(function (card) { return card !== dragged; });
    var midpoints = others.map(function (card) {
      var rect = card.getBoundingClientRect();
      return rect.top + rect.height / 2;
    });
    var ref = others[computeDropIndex(midpoints, event.clientY)] || null;
    list.insertBefore(line, ref);
  });
  list.addEventListener("drop", function (event) {
    if (!dragged) return;
    event.preventDefault();
    if (line.parentNode) list.insertBefore(dragged, line);
    cleanup();
    persist(previous);
  });
  list.addEventListener("dragend", function () {
    cleanup();
    dragged = null;
  });
})();
`;
}
