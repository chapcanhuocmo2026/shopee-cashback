/**
 * Script phia trinh duyet cua /admin/thong-bao (2026-11-16). ES5 thuan, chay duoc tren trang da render san.
 * Lam 6 viec: tim nguoi nhan, chon/bo chon tat ca + bo dem, nut "Luon loai tru" (fetch JSON, khong tai lai trang
 * de khong mat chu dang soan), chen bien + xem truoc, gui thu (fetch FormData), va khung xac nhan truoc khi gui
 * (khong dung window.confirm - tung treo trinh duyet tu dong khi test).
 *
 * norm() PHAI cung quy tac voi normalizeSearchText() o htmlHelpers.ts (data-search sinh o server).
 */
export const BROADCAST_PAGE_SCRIPT = `(function () {
  // Nut "dang xu ly": lay danh sach tu Zalo co the mat vai giay, khong co dau hieu gi thi admin tuong trang bi do.
  // KHONG disable nut ngay trong su kien submit: nut bi disable se bi bo khoi du lieu form (mat refresh=1).
  function setBusy(btn, busy) {
    var idle = btn.querySelector("[data-idle]");
    var spin = btn.querySelector("[data-busy]");
    if (idle) idle.style.display = busy ? "none" : "";
    if (spin) spin.style.display = busy ? "" : "none";
    btn.disabled = busy;
  }
  Array.prototype.forEach.call(document.querySelectorAll("form"), function (f) {
    f.addEventListener("submit", function (e) {
      var btn = e.submitter && e.submitter.hasAttribute("data-busy-button") ? e.submitter : null;
      if (!btn) return;
      setTimeout(function () {
        Array.prototype.forEach.call(f.querySelectorAll("button"), function (b) { b.disabled = true; });
        setBusy(btn, true);
      }, 0);
    });
  });
  // Quay lai trang bang nut Back (bfcache) thi nut van dang "xoay" - tra ve trang thai thuong.
  window.addEventListener("pageshow", function (e) {
    if (!e.persisted) return;
    Array.prototype.forEach.call(document.querySelectorAll("[data-busy-button]"), function (b) { setBusy(b, false); });
    Array.prototype.forEach.call(document.querySelectorAll("form button"), function (b) { b.disabled = false; });
  });

  // The "Doi tuong" (2026-12-03): da co danh sach thi doi lua chon la tai lai ngay (danh sach lay tu cache phien,
  // khong hoi lai Zalo). Gui qua nut chinh de nut hien "dang xu ly" nhu bam tay.
  var seg = document.querySelector("[data-auto-submit]");
  var segForm = seg && seg.closest ? seg.closest("form") : null;
  if (seg && segForm) {
    seg.addEventListener("change", function () {
      var main = segForm.querySelector("[data-busy-button]:not([name])");
      if (segForm.requestSubmit) {
        if (main) segForm.requestSubmit(main); else segForm.requestSubmit();
      } else {
        segForm.submit();
      }
    });
  }

  var form = document.getElementById("bc-form");
  if (!form) return;

  function norm(s) {
    return String(s || "").normalize("NFD").replace(/[\\u0300-\\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "d").toLowerCase().trim();
  }
  function boxes() {
    return Array.prototype.slice.call(form.querySelectorAll('input[name="recipients"]'));
  }
  function show(el, visible) {
    if (el) el.style.display = visible ? "" : "none";
  }

  var countEl = document.getElementById("bc-count");
  function checkedCount() {
    return boxes().filter(function (b) { return b.checked; }).length;
  }
  function refreshCount() {
    if (countEl) countEl.textContent = "Đã chọn " + checkedCount() + "/" + boxes().length;
  }
  form.addEventListener("change", function (e) {
    if (e.target && e.target.name === "recipients") refreshCount();
  });

  var search = document.getElementById("bc-search");
  var noMatch = document.getElementById("bc-no-match");
  function visibleRows() {
    return Array.prototype.slice.call(form.querySelectorAll(".bc-member")).filter(function (row) {
      return row.style.display !== "none";
    });
  }
  if (search) {
    search.addEventListener("input", function () {
      var q = norm(search.value);
      var shown = 0;
      Array.prototype.forEach.call(form.querySelectorAll(".bc-member"), function (row) {
        var hit = q === "" || (row.getAttribute("data-search") || "").indexOf(q) !== -1;
        show(row, hit);
        if (hit) shown++;
      });
      show(noMatch, shown === 0);
    });
  }
  // Chon/bo chon CHI ap cho dong dang hien (dang tim kiem thi khong dong vao nguoi bi an).
  function setVisible(checked) {
    visibleRows().forEach(function (row) {
      var box = row.querySelector('input[name="recipients"]');
      if (box) box.checked = checked;
    });
    refreshCount();
  }
  var all = form.querySelector("[data-select-all]");
  var none = form.querySelector("[data-select-none]");
  if (all) all.addEventListener("click", function () { setVisible(true); });
  if (none) none.addEventListener("click", function () { setVisible(false); });

  var excludeError = document.getElementById("bc-exclude-error");
  Array.prototype.forEach.call(form.querySelectorAll("[data-exclude-toggle]"), function (btn) {
    btn.addEventListener("click", function () {
      var row = btn.closest(".bc-member");
      var userId = row.getAttribute("data-user-id");
      var excluded = btn.getAttribute("data-excluded") !== "1";
      btn.disabled = true;
      fetch("/admin/thong-bao/exclusions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: userId, excluded: excluded })
      })
        .then(function (res) { return res.json().then(function (body) { return { ok: res.ok, body: body }; }); })
        .then(function (r) {
          if (!r.ok || !r.body.ok) throw new Error((r.body && r.body.message) || "Không lưu được, hãy thử lại.");
          btn.setAttribute("data-excluded", excluded ? "1" : "0");
          btn.textContent = excluded ? "Bỏ loại trừ" : "Luôn loại trừ";
          var name = row.querySelector(".bc-member-name");
          var label = row.querySelector("[data-excluded-label]");
          if (excluded && !label && name) {
            label = document.createElement("span");
            label.className = "bc-pill bc-pill-muted";
            label.setAttribute("data-excluded-label", "");
            label.textContent = "Đã loại trừ";
            name.appendChild(document.createTextNode(" "));
            name.appendChild(label);
          } else if (!excluded && label) {
            label.parentNode.removeChild(label);
          }
          var box = row.querySelector('input[name="recipients"]');
          if (box) box.checked = !excluded;
          refreshCount();
          show(excludeError, false);
        })
        .catch(function (err) {
          if (excludeError) {
            excludeError.textContent = err.message;
            show(excludeError, true);
          }
        })
        .then(function () { btn.disabled = false; });
    });
  });

  var message = document.getElementById("bc-message");
  var previewText = document.getElementById("bc-preview-text");
  var previewImg = document.getElementById("bc-preview-img");
  var vars = {};
  try {
    vars = JSON.parse((document.getElementById("bc-preview-vars") || {}).textContent || "{}");
  } catch (e) { vars = {}; }
  function renderPreview() {
    if (!previewText || !message) return;
    previewText.textContent = message.value.replace(/\\{\\{(\\w+)\\}\\}/g, function (m, key) {
      return Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : m;
    }) || "(chưa có nội dung)";
  }
  if (message) message.addEventListener("input", renderPreview);
  Array.prototype.forEach.call(form.querySelectorAll("[data-insert]"), function (chip) {
    chip.addEventListener("click", function () {
      if (!message) return;
      var text = chip.getAttribute("data-insert");
      var start = message.selectionStart || 0;
      var end = message.selectionEnd || 0;
      message.value = message.value.slice(0, start) + text + message.value.slice(end);
      message.focus();
      message.selectionStart = message.selectionEnd = start + text.length;
      renderPreview();
    });
  });
  var imageInput = document.getElementById("bc-image");
  if (imageInput && previewImg) {
    imageInput.addEventListener("change", function () {
      var file = imageInput.files && imageInput.files[0];
      if (file && window.URL && URL.createObjectURL) {
        previewImg.src = URL.createObjectURL(file);
        show(previewImg, true);
      } else {
        previewImg.removeAttribute("src");
        show(previewImg, false);
      }
    });
  }

  var scheduleBox = document.getElementById("bc-schedule");
  Array.prototype.forEach.call(form.querySelectorAll('input[name="mode"]'), function (radio) {
    radio.addEventListener("change", function () {
      show(scheduleBox, form.querySelector('input[name="mode"]:checked').value === "schedule");
    });
  });

  var testBtn = form.querySelector("[data-test-send]");
  var testStatus = document.getElementById("bc-test-status");
  function setStatus(text, ok) {
    if (!testStatus) return;
    testStatus.textContent = text;
    testStatus.style.color = ok ? "#15803d" : "#b91c1c";
  }
  if (testBtn) {
    testBtn.addEventListener("click", function () {
      if (!message || message.value.trim() === "") { setStatus("Hãy soạn nội dung trước.", false); return; }
      testBtn.disabled = true;
      setStatus("Đang gửi thử…", true);
      fetch("/admin/thong-bao/test", { method: "POST", body: new FormData(form) })
        .then(function (res) { return res.json(); })
        .then(function (body) { setStatus(body.message, !!body.ok); })
        .catch(function () { setStatus("Không gửi được, hãy thử lại.", false); })
        .then(function () { testBtn.disabled = false; });
    });
  }

  // Popup xac nhan (<dialog>): tin da gui thi khong thu hoi duoc, nen ghi ro gui cho bao nhieu nguoi, luc nao, noi dung.
  var dialog = document.getElementById("bc-confirm");
  function text(id, value) {
    var el = document.getElementById(id);
    if (el) el.textContent = value;
  }
  function openDialog() {
    if (!dialog) return;
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
  }
  function closeDialog() {
    if (!dialog) return;
    if (typeof dialog.close === "function") dialog.close();
    else dialog.removeAttribute("open");
  }
  var openConfirm = form.querySelector("[data-open-confirm]");
  var closeConfirm = form.querySelector("[data-close-confirm]");
  if (openConfirm) {
    openConfirm.addEventListener("click", function () {
      var n = checkedCount();
      if (!message || message.value.trim() === "") { setStatus("Hãy soạn nội dung trước.", false); return; }
      if (n === 0) { setStatus("Hãy chọn ít nhất 1 người nhận.", false); return; }
      var mode = form.querySelector('input[name="mode"]:checked');
      var at = document.getElementById("bc-scheduled-at");
      var scheduled = mode && mode.value === "schedule";
      if (scheduled && !(at && at.value)) { setStatus("Hãy chọn thời điểm gửi.", false); return; }
      setStatus("", true);
      // Trung binh 45s/tin (40-50s, 2026-12-04).
      var minutes = Math.max(1, Math.ceil(n * 45 / 60));
      var seconds = dialog ? dialog.getAttribute("data-countdown") : "10";
      var limit = dialog ? parseInt(dialog.getAttribute("data-daily-limit") || "0", 10) : 0;
      text(
        "bc-confirm-count",
        limit > 0 && n > limit
          ? n + " người — giới hạn " + limit + " tin/ngày nên gửi trong khoảng " + Math.ceil(n / limit) + " ngày (mỗi ngày tự gửi tiếp từ 0h)"
          : n + " người (gửi xong trong khoảng " + minutes + " phút)"
      );
      text("bc-confirm-when", scheduled ? at.value.replace("T", " ") + " (giờ Việt Nam)" : "Ngay sau " + seconds + " giây đếm ngược");
      text("bc-confirm-image", imageInput && imageInput.files && imageInput.files[0] ? "Có, 1 ảnh" : "Không");
      text("bc-confirm-preview", previewText ? previewText.textContent : message.value);
      text("bc-confirm-warn", scheduled
        ? "Bạn có thể huỷ hẹn giờ trước giờ gửi. Tin đã gửi thì không thu hồi được."
        : "Sau khi xác nhận, bạn còn " + seconds + " giây để bấm Huỷ gửi. Tin đã gửi thì không thu hồi được.");
      openDialog();
    });
  }
  if (closeConfirm) closeConfirm.addEventListener("click", closeDialog);

  refreshCount();
  renderPreview();
})();`;

/**
 * Dem nguoc tren trang chi tiet (2026-11-16, chu bot): server khong gui truoc moc nay, admin bam "Huy gui" la khong
 * tin nao di ra. Dem tu so ms CON LAI do server tinh luc render, khong tu gio may admin. Het gio thi tai lai trang.
 */
export const BROADCAST_COUNTDOWN_SCRIPT = `(function () {
  var box = document.getElementById("bc-countdown");
  if (!box) return;
  var end = Date.now() + Number(box.getAttribute("data-remaining-ms") || 0);
  var sec = document.getElementById("bc-countdown-sec");
  var title = document.getElementById("bc-countdown-title");
  var cancel = document.getElementById("bc-countdown-cancel");
  var timer = setInterval(function () {
    var left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
    if (sec) sec.textContent = String(left);
    if (left === 0) {
      clearInterval(timer);
      if (title) title.textContent = "Đang bắt đầu gửi…";
      if (cancel) cancel.style.display = "none";
      setTimeout(function () { location.reload(); }, 1500);
    }
  }, 200);
})();`;
