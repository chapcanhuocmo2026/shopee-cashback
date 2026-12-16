/**
 * Thanh tien trinh cho import bao cao Shopee + dong bo TikTok tren /admin/record-orders (2026-12-16, chu bot:
 * "import lau qua, can biet chay den dau"). Dang chuoi de test bang node:vm (importProgressScript.test.ts).
 * KHONG chua the <script>, backtick hay "${" de nhung an toan vao template string.
 *
 * TRUNG THUC VE TIEN DO: chi % TAI FILE LEN la so that (XHR upload progress). Server xu ly trong MOT request
 * dong bo, chua bao tien do tung don - nen giai doan do la thanh chay lien tuc + dong ho giay, KHONG bia %.
 * Muon % tung don that thi phai cho import chay nen (xem import-bao-cao-shopee.md) - chua lam.
 *
 * Form danh dau `data-import-progress-form="upload"` (gui bang XHR) hoac "native" (de trinh duyet tu submit,
 * vd dong bo TikTok khong co file - chi hien trang thai dang chay). confirmOnSubmit inline chay TRUOC listener
 * nay: bam Huy thi defaultPrevented = true va script khong lam gi. Khong JS -> form gui kieu cu.
 * An/hien bang style.display (bay thu tu trong admin-ui-nen-tang.md: thuoc tinh hidden thua class "flex").
 */
export const IMPORT_PROGRESS_SCRIPT = `
(function () {
  function show(el, on) { if (el) el.style.display = on ? "" : "none"; }
  function setup(form) {
    var panel = form.querySelector("[data-import-progress]");
    var text = form.querySelector("[data-import-progress-text]");
    var bar = form.querySelector("[data-import-progress-bar]");
    var clock = form.querySelector("[data-import-progress-time]");
    var errorBox = form.querySelector("[data-import-progress-error]");
    var button = form.querySelector('button[type="submit"]');
    if (!panel || !text || !bar) return;
    var useXhr = form.getAttribute("data-import-progress-form") === "upload";
    var timer = null;
    var phase = "idle";
    var rows = null;

    function startClock() {
      var startedAt = Date.now();
      if (clock) clock.textContent = "0 giây";
      timer = setInterval(function () {
        if (clock) clock.textContent = Math.floor((Date.now() - startedAt) / 1000) + " giây";
      }, 1000);
    }
    function stopClock() { if (timer !== null) clearInterval(timer); timer = null; }
    function processingText() {
      var label = form.getAttribute("data-import-progress-label") || "Đang xử lý trên máy chủ…";
      return rows ? label + " (~" + rows + " dòng báo cáo)" : label;
    }
    function setProcessing() {
      phase = "processing";
      bar.style.width = "";
      bar.classList.add("is-indeterminate");
      text.textContent = processingText();
    }

    form.addEventListener("submit", function (e) {
      if (e.defaultPrevented || phase !== "idle") return;
      if (button) button.disabled = true;
      show(errorBox, false);
      show(panel, true);
      startClock();
      if (!useXhr || typeof XMLHttpRequest === "undefined" || typeof FormData === "undefined") {
        setProcessing();
        return;
      }
      e.preventDefault();
      phase = "uploading";
      bar.classList.remove("is-indeterminate");
      bar.style.width = "0%";
      text.textContent = "Đang tải file lên… 0%";

      var input = form.querySelector('input[type="file"]');
      var file = input && input.files && input.files[0];
      if (file && typeof file.text === "function") {
        file.text().then(function (content) {
          var lines = content.split("\\n").filter(function (l) { return l.trim() !== ""; }).length;
          rows = lines > 1 ? lines - 1 : null;
          if (phase === "processing") text.textContent = processingText();
        }, function () {});
      }

      var xhr = new XMLHttpRequest();
      xhr.open("POST", form.getAttribute("action"));
      xhr.upload.onprogress = function (ev) {
        if (!ev.lengthComputable || phase !== "uploading") return;
        var pct = Math.round((ev.loaded * 100) / ev.total);
        bar.style.width = pct + "%";
        text.textContent = "Đang tải file lên… " + pct + "%";
      };
      xhr.upload.onload = setProcessing;
      xhr.onload = function () {
        stopClock();
        phase = "done";
        // Bi chuyen huong (vd phien dang nhap het han -> /admin/login): di toi do thay vi ve trang la vao day.
        var action = form.getAttribute("action");
        if (xhr.responseURL && xhr.responseURL.indexOf(action) === -1) {
          window.location.href = xhr.responseURL;
          return;
        }
        // Trang ket qua (ke ca loi 422 "file thieu cot") la mot trang HTML day du - ve thay trang hien tai.
        document.open();
        document.write(xhr.responseText);
        document.close();
      };
      xhr.onerror = function () {
        stopClock();
        phase = "idle";
        show(panel, false);
        if (button) button.disabled = false;
        if (errorBox) {
          errorBox.textContent =
            "Mất kết nối trong lúc import. Kiểm tra mạng rồi bấm import lại - import lại cùng file là an toàn (đơn đã ghi sẽ không bị ghi trùng).";
          show(errorBox, true);
        }
      };
      xhr.send(new FormData(form));
    });
  }
  var forms = document.querySelectorAll("[data-import-progress-form]");
  for (var i = 0; i < forms.length; i++) setup(forms[i]);
})();
`;
