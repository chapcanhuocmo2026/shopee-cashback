import { SETTINGS_KEYS } from "../core/settingsKeys.js";
import { escapeHtml } from "./htmlHelpers.js";

/**
 * Bo cuc "danh sach ben trai, o sua ben phai" cho 2 tab nhieu o nhat cua /admin/settings: FAQ va Mau tin nhan
 * (2026-12-24, chu bot: 48 the mo bung xep 1 cot, tim cho sua phai cuon rat lau). CHI doi giao dien: moi o nhap van nam
 * trong #settings-form voi dung `name` cu, nen route POST /admin/settings khong biet gi ve file nay.
 */

/** Nhom + ten ngan cua tung mau tin. Key moi quen khai bao o day van hien, o nhom "Khác" (co test nhac khai bao). */
export const MESSAGE_GROUPS: readonly { title: string; items: readonly (readonly [key: string, shortTitle: string])[] }[] = [
  {
    title: "Trả link",
    items: [
      [SETTINGS_KEYS.successReplyTemplate, "Trả link thành công"],
      [SETTINGS_KEYS.successReplyFoodTemplate, "Trả link ShopeeFood"],
      [SETTINGS_KEYS.tiktokNoCommissionTemplate, "TikTok chưa bật hoàn tiền"],
      [SETTINGS_KEYS.tiktokProviderDownTemplate, "TikTok đang bảo trì"],
      [SETTINGS_KEYS.usageText, "Hướng dẫn khi tin không có link"],
    ],
  },
  {
    title: "Chào mừng & kết bạn",
    items: [
      [SETTINGS_KEYS.groupJoinWelcomeTemplate, "Chào người mới vào group"],
      [SETTINGS_KEYS.groupJoinBlockedReplyTemplate, "Chào bù trong group (DM bị chặn)"],
      [SETTINGS_KEYS.welcomeMessageTemplate, "Chào khi gửi link đầu tiên"],
      [SETTINGS_KEYS.friendRequestMessage, "Lời mời kết bạn"],
    ],
  },
  {
    title: "Lệnh xemhh & mã giới thiệu",
    items: [
      [SETTINGS_KEYS.dashboardLinkReplyTemplate, "Trả link trang cá nhân"],
      [SETTINGS_KEYS.groupXemhhSentReply, "xemhh trong group: đã nhắn riêng"],
      [SETTINGS_KEYS.groupXemhhFailedReply, "xemhh trong group: không nhắn được"],
      [SETTINGS_KEYS.groupRefDmOnlyReply, "Gõ mã giới thiệu trong group"],
      [SETTINGS_KEYS.refSuccessTemplate, "Nhập mã thành công"],
      [SETTINGS_KEYS.refInvalidCodeTemplate, "Mã sai hoặc hết hạn"],
      [SETTINGS_KEYS.refAlreadyRegisteredTemplate, "Đã nhập mã trước đó"],
      [SETTINGS_KEYS.refNoJoinRecordTemplate, "Không rõ ngày vào group"],
      [SETTINGS_KEYS.refNotNewUserTemplate, "Không phải thành viên mới"],
    ],
  },
  {
    title: "Báo đơn hàng",
    items: [
      [SETTINGS_KEYS.ordersConfirmedCaptionTemplate, "Câu kèm ảnh báo đơn"],
      [SETTINGS_KEYS.ordersConfirmedTemplate, "Tin chữ báo đơn (không có ảnh)"],
      [SETTINGS_KEYS.ordersPendingNewTemplate, "Có đơn mới chờ xác nhận"],
      [SETTINGS_KEYS.ordersPendingNewLineTemplate, "Câu báo đơn đang giao"],
      [SETTINGS_KEYS.tiktokOrdersConfirmedTemplate, "TikTok: hoa hồng đã về"],
      [SETTINGS_KEYS.tiktokOrdersPendingNewTemplate, "TikTok: đơn mới"],
      [SETTINGS_KEYS.tiktokOrdersFooterTemplate, "TikTok: dòng link cuối tin"],
      [SETTINGS_KEYS.groupReportUpdatedTemplate, "Báo group sau khi import"],
    ],
  },
  {
    title: "Rút tiền & nợ",
    items: [
      [SETTINGS_KEYS.withdrawalRequestedTemplate, "Đã ghi nhận yêu cầu rút"],
      [SETTINGS_KEYS.withdrawalPaidTemplate, "Đã chuyển tiền rút"],
      [SETTINGS_KEYS.withdrawalRejectedTemplate, "Từ chối yêu cầu rút"],
      [SETTINGS_KEYS.withdrawalCancelledTemplate, "Huỷ yêu cầu rút"],
      [SETTINGS_KEYS.payoutDebtNoticeTemplate, "Đơn đã trả tiền bị trả hàng"],
    ],
  },
  {
    title: "Quản lý group",
    items: [
      [SETTINGS_KEYS.groupModerationEnabled, "Tự xoá tin vi phạm"],
      [SETTINGS_KEYS.groupBannedWords, "Từ cấm"],
      [SETTINGS_KEYS.zaloGroupInviteUrl, "Link mời vào group"],
    ],
  },
  {
    title: "Trang cá nhân của user",
    items: [
      [SETTINGS_KEYS.orderGuideVideoUrl, "Video hướng dẫn đặt hàng"],
    ],
  },
];

export interface SettingsEditorItem {
  key: string;
  /** Ten ngan trong danh sach. */
  title: string;
  /** Ten day du o dau o sua (cung duoc tim kiem). */
  heading: string;
  /** HTML ruot o sua: o nhap, chip chen bien, ghi chu. */
  bodyHtml: string;
  /** Cong tac bat/tat ngay tren danh sach: nut nay chi BAM HO checkbox that (id = checkboxId) nam trong o sua. */
  toggle?: { checkboxId: string; enabled: boolean };
}

export interface SettingsEditorGroup {
  title: string;
  items: SettingsEditorItem[];
}

/** Xep cac mau tin vao MESSAGE_GROUPS; key chua khai bao roi vao "Khác" chu khong bien mat khoi trang. */
export function groupMessageItems(items: SettingsEditorItem[]): SettingsEditorGroup[] {
  const byKey = new Map(items.map((item) => [item.key, item]));
  const groups = MESSAGE_GROUPS.map((group) => ({
    title: group.title,
    items: group.items.flatMap(([key, title]) => {
      const item = byKey.get(key);
      byKey.delete(key);
      return item ? [{ ...item, title }] : [];
    }),
  }));
  groups.push({ title: "Khác", items: [...byKey.values()] });
  return groups.filter((group) => group.items.length > 0);
}

export function renderSettingsEditor(input: {
  /** Trung voi data-settings-tab cua tab chua no. */
  id: string;
  tabLabel: string;
  searchPlaceholder: string;
  groups: SettingsEditorGroup[];
  icons: { search: string; back: string };
}): string {
  const first = input.groups[0]?.items[0]?.key;
  const list = input.groups
    .map(
      (group) => `<div class="set-group" data-set-group>
        <h3 class="set-group-title">${escapeHtml(group.title)}</h3>
        ${group.items
          .map((item) => {
            const toggle = item.toggle
              ? `<button type="button" role="switch" class="set-switch" data-set-toggle="${item.toggle.checkboxId}" aria-checked="${item.toggle.enabled}" aria-label="Bật/tắt: ${escapeHtml(item.title)}"></button>`
              : "";
            return `<div class="set-item" data-set-item="${item.key}">
          <button type="button" class="set-item-btn" data-set-open="${item.key}"${item.key === first ? ' aria-current="true"' : ""}><span class="set-item-title">${escapeHtml(item.title)}</span><span class="set-dot" title="Đã sửa, chưa lưu"></span></button>
          ${toggle}
        </div>`;
          })
          .join("\n        ")}
      </div>`
    )
    .join("\n      ");
  const panes = input.groups
    .flatMap((group) => group.items)
    .map(
      (item) => `<section class="set-pane" data-set-pane="${item.key}" aria-label="${escapeHtml(item.heading)}"${item.key === first ? "" : " hidden"}>
      <button type="button" class="set-back" data-set-back>${input.icons.back} Danh sách</button>
      <h2 class="set-pane-title">${escapeHtml(item.heading)}</h2>
      ${item.bodyHtml}
    </section>`
    )
    .join("\n    ");
  // O tim CO Y khong co `name`: khong duoc nop len server va khong tinh vao "thay doi chua luu".
  return `<div class="set-editor" data-settings-editor="${input.id}" data-set-label="${escapeHtml(input.tabLabel)}">
  <div class="set-grid">
    <div class="set-list" data-set-list>
      <div class="set-search">${input.icons.search}<input type="search" data-set-search autocomplete="off" placeholder="${escapeHtml(input.searchPlaceholder)}" aria-label="${escapeHtml(input.searchPlaceholder)}"></div>
      ${list}
      <div class="set-empty" data-set-empty hidden>
        <p>Không có mục nào khớp.</p>
        <button type="button" class="set-other" data-set-other hidden></button>
      </div>
    </div>
    <div class="set-detail" data-set-detail>
    ${panes}
    </div>
  </div>
</div>`;
}

/**
 * Script cua bo cuc tren (ES5, chay SAU script chinh cua trang). Test: settingsEditor.test.ts.
 * Muc dang mo nho trong sessionStorage: bam Luu la trang tai lai, khong nho thi lai phai tim lai tu dau.
 */
export const SETTINGS_EDITOR_SCRIPT = `
(function () {
  var STORE_KEY = "admin-settings-items";
  var form = document.getElementById("settings-form");
  function all(root, selector) { return Array.prototype.slice.call(root.querySelectorAll(selector)); }
  function norm(s) {
    return String(s).toLowerCase().normalize("NFD").replace(/[\\u0300-\\u036f]/g, "").replace(/đ/g, "d").replace(/\\s+/g, " ").trim();
  }
  function readStore() {
    try { return JSON.parse(window.sessionStorage.getItem(STORE_KEY)) || {}; } catch (e) { return {}; }
  }
  function writeStore(id, value) {
    try {
      var s = readStore();
      s[id] = value;
      window.sessionStorage.setItem(STORE_KEY, JSON.stringify(s));
    } catch (e) {}
  }
  function isChanged(f) {
    return f.type === "checkbox" ? f.checked !== f.defaultChecked : f.value !== f.defaultValue;
  }
  function goTab(id) {
    var tab = document.querySelector('[data-settings-tab="' + id + '"]');
    if (tab) tab.click();
  }

  var editors = all(document, "[data-settings-editor]").map(function (root) {
    var list = root.querySelector("[data-set-list]");
    var ed = {
      id: root.getAttribute("data-settings-editor"),
      label: root.getAttribute("data-set-label"),
      root: root,
      list: list,
      detail: root.querySelector("[data-set-detail]"),
      search: root.querySelector("[data-set-search]"),
      empty: root.querySelector("[data-set-empty]"),
      other: root.querySelector("[data-set-other]"),
      groups: all(root, "[data-set-group]"),
      current: null,
      hits: 0
    };
    ed.items = all(root, "[data-set-item]").map(function (el) {
      var key = el.getAttribute("data-set-item");
      var pane = root.querySelector('[data-set-pane="' + key + '"]');
      return {
        key: key,
        el: el,
        btn: el.querySelector("[data-set-open]"),
        toggle: el.querySelector("[data-set-toggle]"),
        pane: pane,
        fields: all(pane, "input[name], textarea[name]")
      };
    });
    return ed;
  });

  // Cuon RIENG danh sach toi muc dang mo (scrollIntoView se cuon ca trang).
  function reveal(ed) {
    ed.items.forEach(function (it) {
      if (it.key !== ed.current || !ed.list.clientHeight) return;
      var top = it.el.offsetTop, bottom = top + it.el.offsetHeight;
      if (top < ed.list.scrollTop + 60 || bottom > ed.list.scrollTop + ed.list.clientHeight) {
        ed.list.scrollTop = top - ed.list.clientHeight / 2;
      }
    });
  }

  // showPane: man hep chi hien 1 trong 2 cot, true = chuyen sang o sua.
  function open(ed, key, showPane) {
    if (!ed.items.some(function (it) { return it.key === key; })) return;
    ed.current = key;
    ed.items.forEach(function (it) {
      var on = it.key === key;
      it.pane.hidden = !on;
      if (on) it.btn.setAttribute("aria-current", "true");
      else it.btn.removeAttribute("aria-current");
    });
    ed.detail.scrollTop = 0;
    ed.root.classList.toggle("is-open", !!showPane);
    writeStore(ed.id, { key: key, open: !!showPane });
  }

  function refreshState() {
    editors.forEach(function (ed) {
      ed.items.forEach(function (it) {
        it.el.classList.toggle("is-dirty", it.fields.some(isChanged));
        if (it.toggle) {
          var box = document.getElementById(it.toggle.getAttribute("data-set-toggle"));
          if (box) it.toggle.setAttribute("aria-checked", String(box.checked));
        }
      });
    });
  }

  // Tim theo ten ngan + ten day du + noi dung DANG CO trong o (ke ca chua luu); bo dau, khong phan biet hoa thuong.
  function filter(query) {
    var q = norm(query);
    editors.forEach(function (ed) {
      ed.hits = 0;
      ed.items.forEach(function (it) {
        var text = it.btn.textContent + " " + (it.pane.getAttribute("aria-label") || "") + " " +
          it.fields.map(function (f) { return f.type === "checkbox" ? "" : f.value; }).join(" ");
        var hit = q === "" || norm(text).indexOf(q) !== -1;
        it.el.hidden = !hit;
        if (hit) ed.hits++;
      });
      ed.groups.forEach(function (g) {
        g.hidden = !all(g, "[data-set-item]").some(function (el) { return !el.hidden; });
      });
    });
    editors.forEach(function (ed) {
      if (ed.search.value !== query) ed.search.value = query;
      ed.empty.hidden = ed.hits > 0;
      var next = editors.filter(function (o) { return o !== ed && o.hits > 0; })[0];
      ed.other.hidden = !next;
      if (next) {
        ed.other.textContent = "Có " + next.hits + " mục ở tab " + next.label;
        ed.other.setAttribute("data-set-other", next.id);
      }
    });
  }

  function isNarrow(ed) { return !!ed.root.querySelector("[data-set-pane]:not([hidden]) [data-set-back]").offsetParent || !ed.detail.offsetParent; }

  editors.forEach(function (ed) {
    ed.items.forEach(function (it) {
      it.btn.addEventListener("click", function () {
        open(ed, it.key, true);
        if (isNarrow(ed)) ed.root.scrollIntoView({ block: "start" });
      });
      if (it.toggle) {
        it.toggle.addEventListener("click", function () {
          var box = document.getElementById(it.toggle.getAttribute("data-set-toggle"));
          if (box) box.click(); // tu ban input/change nen bo dem "chua luu" va cham danh dau tu cap nhat
        });
      }
    });
    all(ed.root, "[data-set-back]").forEach(function (b) {
      b.addEventListener("click", function () {
        ed.root.classList.remove("is-open");
        writeStore(ed.id, { key: ed.current, open: false });
        reveal(ed);
      });
    });
    ed.search.addEventListener("input", function () { filter(ed.search.value); });
    ed.search.addEventListener("keydown", function (e) {
      if (e.key === "Enter") {
        e.preventDefault(); // khong thi Enter nop ca form
        var hit = ed.items.filter(function (it) { return !it.el.hidden; })[0];
        if (hit) open(ed, hit.key, true);
      } else if (e.key === "Escape") {
        filter("");
      }
    });
    ed.other.addEventListener("click", function () { goTab(ed.other.getAttribute("data-set-other")); });

    var saved = readStore()[ed.id];
    if (ed.items.length) {
      ed.current = ed.items[0].key;
      if (saved) open(ed, saved.key, saved.open);
    }
  });

  all(document, "[data-settings-tab]").forEach(function (t) {
    t.addEventListener("click", function () { editors.forEach(reveal); });
  });

  if (form) {
    form.addEventListener("input", refreshState);
    form.addEventListener("change", refreshState);
    // O bat buoc bi bo trong ma dang AN thi trinh duyet chan nop form trong IM LANG (khong focus duoc) - phai mo no ra.
    var handling = false;
    form.addEventListener("invalid", function (e) {
      if (handling) return;
      handling = true;
      setTimeout(function () { handling = false; }, 0);
      var panel = e.target.closest("[data-settings-panel]");
      if (panel) goTab(panel.getAttribute("data-settings-panel"));
      var pane = e.target.closest("[data-set-pane]");
      if (!pane) return;
      editors.forEach(function (ed) {
        if (ed.root.contains(pane)) open(ed, pane.getAttribute("data-set-pane"), true);
      });
    }, true);
  }
  refreshState();
  editors.forEach(reveal);
})();
`;
