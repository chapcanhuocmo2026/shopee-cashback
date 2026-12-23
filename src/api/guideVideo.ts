import { escapeHtml, safeHttpsUrl } from "./htmlHelpers.js";

/**
 * Video huong dan dat hang tren dashboard user (2026-12-01, chu bot): nguoi moi vao group hoi rat nhieu ve cach
 * dung, nen dashboard CHUA CO DON hien nut ngay duoi cau "Don hang cua ban se hien thi tai day". Link la setting
 * `order_guide_video_url` cua TUNG instance (rong = khong co nut), video dang tren YouTube chu khong nam trong repo.
 *
 * - Link YouTube: bam nut la phat NGAY TRONG TRANG, khung DOC 9:16 (video Shorts). Trinh phat CHI tai luc bam (nang
 *   ~1MB, user mo trang tren 4G trong Zalo); dung youtube-nocookie.com de YouTube khong gan cookie theo doi user.
 *   Khong JS thi nut van la link `href` mo YouTube.
 * - Link khac (TikTok/Facebook...): chi mo tab moi - nhung cac nen tang do phai nap script cua ho, nang va hay loi
 *   trong webview Zalo.
 */

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "youtube-nocookie.com", "www.youtube-nocookie.com"]);

/** Tach id video tu cac dang link YouTube pho bien. Khong phai YouTube / id sai dinh dang -> null. */
export function youtubeVideoId(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  let candidate: string | null = null;
  if (host === "youtu.be") {
    candidate = parsed.pathname.split("/")[1] ?? null;
  } else if (YOUTUBE_HOSTS.has(host)) {
    const parts = parsed.pathname.split("/");
    if (parts[1] === "watch") candidate = parsed.searchParams.get("v");
    else if (parts[1] === "shorts" || parts[1] === "embed" || parts[1] === "live") candidate = parts[2] ?? null;
  }
  return candidate && YOUTUBE_ID.test(candidate) ? candidate : null;
}

const BUTTON_LABEL = `<span aria-hidden="true">▶</span> Xem video hướng dẫn đặt hàng nhận hoa hồng`;

/**
 * Markup nut (va cho chua trinh phat). Link rong/khong phai https:// -> chuoi rong.
 * `wide` (tab Huong dan, 2026-12-19): nut tran ngang the, nam giua cac chip so lieu va "Cac buoc su dung".
 */
export function renderGuideVideo(url: string | null | undefined, options: { wide?: boolean } = {}): string {
  const safe = safeHttpsUrl(url);
  if (!safe) return "";
  const id = youtubeVideoId(safe);
  const boxClass = options.wide ? "guide-video guide-video-wide" : "guide-video";
  if (id) {
    return `<div class="${boxClass}"><a class="guide-video-btn" href="https://www.youtube.com/shorts/${id}" target="_blank" rel="noopener" data-video-id="${id}">${BUTTON_LABEL}</a></div>`;
  }
  return `<div class="${boxClass}"><a class="guide-video-btn" href="${escapeHtml(safe)}" target="_blank" rel="noopener">${BUTTON_LABEL}</a></div>`;
}

/**
 * Bam nut co `data-video-id` -> chen iframe ngay sau nut va an nut. Khoi "chua co don" xuat hien o CA tab Vi lan tab
 * Don hang, nen moi nut tu quan ly hop cua minh (khong dung id). Chuyen tab (bottom bar / "Xem tat ca don") -> go
 * iframe va hien lai nut: tab bi an bang `hidden` nhung iframe van phat tieng. ES5 cho webview cu trong Zalo.
 */
export const GUIDE_VIDEO_SCRIPT = `(function(){
  var buttons = document.querySelectorAll('.guide-video-btn');
  function closeAll() {
    for (var i = 0; i < buttons.length; i++) {
      var box = buttons[i].parentNode;
      var frame = box && box.querySelector('iframe');
      if (frame) box.removeChild(frame);
      buttons[i].hidden = false;
    }
  }
  for (var i = 0; i < buttons.length; i++) {
    if (!buttons[i].getAttribute('data-video-id')) continue;
    buttons[i].addEventListener('click', function (event) {
      event.preventDefault();
      var box = this.parentNode;
      if (!box.querySelector('iframe')) {
        var frame = document.createElement('iframe');
        frame.className = 'guide-video-frame';
        frame.setAttribute('src', 'https://www.youtube-nocookie.com/embed/' + this.getAttribute('data-video-id') + '?autoplay=1&playsinline=1&rel=0');
        frame.setAttribute('title', 'Video hướng dẫn đặt hàng nhận hoa hồng');
        frame.setAttribute('allow', 'autoplay; encrypted-media; picture-in-picture; fullscreen');
        frame.setAttribute('allowfullscreen', '');
        frame.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
        box.appendChild(frame);
      }
      this.hidden = true;
    });
  }
  var navs = document.querySelectorAll('.nav-item, [data-goto]');
  for (var j = 0; j < navs.length; j++) navs[j].addEventListener('click', closeAll);
})();`;

export const GUIDE_VIDEO_CSS = `
  .guide-video { display: flex; flex-direction: column; align-items: center; gap: 0.75rem; padding: 0 0 1rem; }
  .guide-video-btn {
    display: inline-flex; align-items: center; justify-content: center; gap: 0.5rem; min-height: 44px;
    padding: 0.625rem 1.125rem; border-radius: 12px; background: var(--accent); color: #fff;
    font-size: 0.9375rem; font-weight: 600; text-align: center; text-decoration: none;
    box-shadow: 0 4px 14px oklch(0.75 0.13 300 / 0.35);
  }
  .guide-video-btn[hidden] { display: none; }
  .guide-video-wide { padding: 0; margin: 0 0 1.25rem; }
  .guide-video-wide .guide-video-btn { width: 100%; text-wrap: balance; }
  .guide-video-frame {
    display: block; width: min(100%, 320px); aspect-ratio: 9 / 16; border: 0; border-radius: 14px; background: #000;
  }
`;
