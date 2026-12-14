/**
 * Kiem duyet tin trong GROUP khach hang (2026-12-02, su co that: mot khach go "npc", "cút",
 * "pornhub.com" vao group 596 nguoi, bot con tra cau huong dan kem @ten cho tung tin).
 *
 * Quyet dinh cua chu bot (2026-12-02):
 *  - Tin vi pham -> bot XOA tin, KHONG tra loi gi trong group (tra loi = cho ke pha san khau), bao admin.
 *  - Vi pham lan thu 3 trong 24 gio -> kick khoi group + chan vao lai.
 *  - MOI link khong phai san dang/tung ho tro (Shopee, TikTok, Lazada...) va khong phai domain cua chinh
 *    bot deu la vi pham - chan duoc ca web den/lua dao chua tung thay. Khach gui link Facebook cung bi xoa
 *    (chu bot chap nhan).
 *  - Tu cam do admin sua o /admin/settings; DEFAULT_BANNED_WORDS chi la gia tri khoi tao.
 *
 * Khong the liet ke het tu bay ("npc" la tieng long, mai se co tu khac) nen lop chac nhat la LINK; tu cam
 * la lop phu admin them dan. File nay thuan (khong biet Zalo) - adapter tu xoa/kick.
 */
import { detectMerchantByHost, detectRetiredMerchantByHost } from "./merchants.js";

/**
 * Tu cam mac dinh. So khop GIU DAU + NGUYEN TU (xem compileBannedWords) nen chi dua tu khong mo ho:
 * - KHONG co "ngu" don (khach tu che "minh ngu qua" bi kick oan) - chi "thằng ngu"/"con ngu"/"đồ ngu".
 * - KHONG co "dm" (khach viet "DM minh nha" = nhan rieng) va "vl" (khach khen "re vl").
 * - KHONG co "óc chó" (= qua oc cho, mot san pham pho bien).
 * - "cút" co, nhung "trứng cút"/"chim cút" duoc bo qua (INNOCENT_PHRASES).
 */
export const DEFAULT_BANNED_WORDS: readonly string[] = [
  "địt",
  "đụ",
  "đéo",
  "lồn",
  "cặc",
  "buồi",
  "đĩ",
  "đm",
  "đmm",
  "dmm",
  "đcm",
  "dcm",
  "vcl",
  "vkl",
  "clgt",
  "cút",
  "npc",
  "súc vật",
  "mất dạy",
  "thằng ngu",
  "con ngu",
  "đồ ngu",
  "fuck",
  "porn",
  // Ten trang den: bat ca khi go hoa/lach dinh dang link ("PORNHUB.COM", "pornhub . com").
  "pornhub",
  "xvideos",
  "xnxx",
];

/** Cum tu vo hai chua tu cam - bo khoi tin truoc khi so khop. */
const INNOCENT_PHRASES: readonly string[] = ["trứng cút", "chim cút"];

/** So lan vi pham trong STRIKE_WINDOW_MS thi kick (chu bot chon 3 lan / 24 gio). */
export const STRIKE_LIMIT = 3;
export const STRIKE_WINDOW_MS = 24 * 60 * 60_000;

export type ModerationViolation =
  | { kind: "link"; host: string }
  | { kind: "word"; word: string }
  /** Link moi vao nhom Zalo khac: KICK + CHAN NGAY lan dau, khong dem 3 lan (chu bot 2026-12-02). */
  | { kind: "group-invite"; code: string };

/**
 * Ma moi nhom trong link "zalo.me/g/<ma>" - ca dang chu, dang ma hoa URL (%2F) trong the/tham so.
 * Chu bot 2026-12-02: gui link nhom Zalo vao group = keo khach sang group khac / quang cao trai phep.
 */
export function extractGroupInviteCodes(raw: string): string[] {
  // Chuoi JSON trong the Zalo hay viet "/" thanh "\/" ("https:\/\/zalo.me\/g\/...").
  const text = raw.replace(/\\\//g, "/");
  let decoded = text;
  try {
    decoded = decodeURIComponent(text);
  } catch {
    // chuoi co "%" le -> giu nguyen
  }
  const codes = new Set<string>();
  for (const source of [text, decoded]) {
    for (const m of source.matchAll(/(?<![\p{L}\p{N}.-])(?:https?:\/\/)?(?:www\.)?zalo\.me\/g\/([A-Za-z0-9_-]+)/giu)) {
      codes.add(m[1].toLowerCase());
    }
  }
  return [...codes];
}

/** O textarea /admin/settings -> danh sach tu: moi dong 1 tu (cung nhan dau phay), bo trong, khong trung. */
export function parseBannedWords(raw: string): string[] {
  const seen = new Set<string>();
  for (const part of raw.split(/[\n,]/)) {
    const word = normalize(part).replace(/\s+/g, " ").trim();
    if (word !== "") seen.add(word);
  }
  return [...seen];
}

export type BannedWordMatcher = (text: string) => string | null;

/**
 * Khop NGUYEN TU, GIU DAU: "ngu" khong khop "ngủ", "cút" khong khop "cụt"/"cut". Bien tu = khong phai chu
 * cai/chu so Unicode. Tu nhieu chu cho phep nhieu khoang trang giua cac chu.
 */
export function compileBannedWords(words: readonly string[]): BannedWordMatcher {
  const patterns = words
    .map((w) => normalize(w).trim())
    .filter((w) => w !== "")
    .map((w) => ({
      word: w,
      re: new RegExp(`(?<![\\p{L}\\p{N}])${w.split(/\s+/).map(escapeRegExp).join("\\s+")}(?![\\p{L}\\p{N}])`, "u"),
    }));
  return (text) => {
    let haystack = normalize(text);
    for (const phrase of INNOCENT_PHRASES) haystack = haystack.split(phrase).join(" ");
    for (const { word, re } of patterns) if (re.test(haystack)) return word;
    return null;
  };
}

/**
 * Duoi ten mien chap nhan cho ten mien TRAN (khong co http://). Danh sach co dinh thay vi "chu cai bat
 * ky" de khong bat nham kieu go tat trong chat ("ok.nha", "tp.hcm", "v.v"), va CO Y bo cac duoi trung
 * tu tieng Viet khong dau (co, la, to, me, my, in, de, us, id...): khach go thieu dau cach sau dau cham
 * ("cai nay.la gi", "xong.co chua") khong duoc bi coi la gui link. Duoi phai viet THUONG ("ok.Vn" la go
 * nham, khong phai link). Link co http(s):// hoac www. thi bat moi duoi.
 */
const BARE_DOMAIN_TLDS = new Set(
  (
    "com net org info biz vn io xyz top club site online live tv cc app link shop store vip bet pro asia " +
    "uk ru cn ly gg ws tk ml ga cf gq sx porn xxx sex adult icu cyou buzz life world today click mobi tech " +
    "space website page dev ai pw su ph th sg kr jp tw hk eu fr casino cam loan work"
  ).split(" ")
);

/** Moi host xuat hien trong tin (chu thuong, bo "www."). */
export function extractHosts(text: string): string[] {
  const { urlHosts, bareHosts } = scanHosts(text);
  return [...new Set([...urlHosts, ...bareHosts])];
}

/** Tach host cua link co http(s):// khoi ten mien TRAN/www. trong phan chu (xem findViolation). */
function scanHosts(text: string): { urlHosts: string[]; bareHosts: string[] } {
  const urlHosts = new Set<string>();
  const hosts = new Set<string>();
  const clean = (h: string) => h.toLowerCase().replace(/^www\./, "").replace(/\.+$/, "");
  const add = (h: string) => hosts.add(clean(h));

  // Link co http(s):// -> CHI lay host chinh roi CAT BO ca link khoi chuoi truoc khi do ten mien tran.
  // Bug that tim ra khi chay thu tren 200 link production (2026-12-02): link chia se TikTok nhet san
  // URL anh ma hoa trong query ("...%2F%2Fp16-oec-sg.ibyteimg.com...") - quet ca chuoi thi 16/21 link
  // TikTok that bi coi la "link la" va bi xoa.
  const rest = text.replace(/\bhttps?:\/\/\S+/gi, (url) => {
    const m = /^https?:\/\/([^\s/?#:]+)/i.exec(url);
    if (m) urlHosts.add(clean(m[1]));
    return " ";
  });
  for (const m of rest.matchAll(/(?<![\p{L}\p{N}@./%-])www\.([a-z0-9-]+(?:\.[a-z0-9-]+)+)/giu)) add(m[1]);
  for (const m of rest.matchAll(
    /(?<![\p{L}\p{N}@./:%-])((?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+([a-z]{2,24}))(?![\p{L}\p{N}-])/gu
  )) {
    if (BARE_DOMAIN_TLDS.has(m[2])) add(m[1]);
  }
  return { urlHosts: [...urlHosts], bareHosts: [...hosts] };
}

/**
 * Domain he Shopee KHONG nam trong registry merchant nhung khach van hay gui nham vao group (chu bot,
 * 2026-12-02: gui nham link Shopee Video/ShopeeFood KHONG phai vi pham). Shopee Video (sv.shopee.vn) va
 * shopeefood.shopee.vn da khop hostPattern cua Shopee; ShopeeFood con dung domain rieng shopeefood.vn
 * (2026-12-14: bot tra cau huong dan ShopeeFoodWrongLinkError cho domain nay, nen PHAI con duoc phep o day).
 */
const EXTRA_ALLOWED_HOSTS: readonly string[] = [
  "shopeefood.vn",
  // May chu anh/video/file cua CHINH Zalo (bug that 2026-12-03, mot khach): tin ANH trong group la
  // the co href "https://photo-stal-11.zdn.vn/..." - khong cho phep thi MOI anh khach gui (anh SP,
  // anh chup don hang) bi xoa nhu link la. res-zalo.zadn.vn la anh cua the ecard.
  "zdn.vn",
  "zadn.vn",
];

/** Host duoc phep: san dang/tung ho tro (ca link rut gon) + domain he Shopee + domain cua chinh bot (va subdomain). */
export function buildAllowedHostCheck(botHosts: readonly string[]): (host: string) => boolean {
  const own = [...botHosts, ...EXTRA_ALLOWED_HOSTS]
    .map((h) => h.toLowerCase().replace(/^www\./, ""))
    .filter((h) => h !== "");
  return (host) =>
    detectMerchantByHost(host) !== null ||
    detectRetiredMerchantByHost(host) !== null ||
    own.some((h) => host === h || host.endsWith(`.${h}`));
}

export function findViolation(
  text: string,
  opts: {
    matchBannedWord: BannedWordMatcher;
    isAllowedHost: (host: string) => boolean;
    /** Ma moi cua CHINH group bot (setting zalo_group_invite_url) - khach dang lai link nay khong bi kick. */
    allowedInviteCodes?: readonly string[];
    /**
     * Phan AN cua tin (chuoi `params` cua the Zalo: kich thuoc anh, metadata...) - CHI dung de do link moi
     * nhom, KHONG xet link la/tu cam: khach khong go phan nay, va no chua URL anh/metadata cua Zalo.
     */
    hiddenText?: string;
  }
): ModerationViolation | null {
  const allowedCodes = new Set((opts.allowedInviteCodes ?? []).map((c) => c.toLowerCase()));
  const invite = extractGroupInviteCodes(`${text} ${opts.hiddenText ?? ""}`).find((code) => !allowedCodes.has(code));
  if (invite !== undefined) return { kind: "group-invite", code: invite };

  // Link moi cua chinh group bot da duoc phep o tren - cat khoi chuoi de buoc do host khong coi zalo.me la link la.
  const withoutOwnInvites =
    allowedCodes.size === 0
      ? text
      : text.replace(/(?:https?:\/\/)?(?:www\.)?zalo\.me\/g\/([A-Za-z0-9_-]+)/giu, (m, code: string) =>
          allowedCodes.has(code.toLowerCase()) ? " " : m
        );
  const { urlHosts, bareHosts } = scanHosts(withoutOwnInvites);
  for (const host of urlHosts) {
    if (!opts.isAllowedHost(host)) return { kind: "link", host };
  }
  // Tin DA co link http(s) hop le (link san pham) thi ten mien tran trong phan chu la TEN SAN PHAM, khong
  // phai link: kiem tra 2.251 ten SP that (2026-12-02) co "LittleJoy0.vn ...", "... Babylove.store" -
  // tin chia se cua app ("Mua <ten SP> tai Shopee! <link>") se bi xoa nham. Ke pha kem link Shopee de
  // lach van bi bat boi link http(s) la va tu cam ("pornhub"...).
  if (urlHosts.length === 0) {
    for (const host of bareHosts) {
      if (!opts.isAllowedHost(host)) return { kind: "link", host };
    }
  }
  const word = opts.matchBannedWord(text);
  return word === null ? null : { kind: "word", word };
}

/** Dem vi pham theo (group, nguoi) trong cua so truot. Trong bo nho - restart la xoa (chap nhan duoc). */
export class ModerationStrikes {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly windowMs: number = STRIKE_WINDOW_MS,
    private readonly now: () => number = Date.now
  ) {}

  /** Ghi 1 vi pham, tra so vi pham trong cua so (tinh ca lan nay). */
  record(groupId: string, userId: string): number {
    const key = `${groupId}:${userId}`;
    const now = this.now();
    const hits = (this.hits.get(key) ?? []).filter((t) => t > now - this.windowMs);
    hits.push(now);
    this.hits.set(key, hits);
    if (this.hits.size > 5_000) {
      for (const [k, v] of this.hits) if (v.every((t) => t <= now - this.windowMs)) this.hits.delete(k);
    }
    return hits.length;
  }

  reset(groupId: string, userId: string): void {
    this.hits.delete(`${groupId}:${userId}`);
  }
}

function normalize(s: string): string {
  return s.normalize("NFC").toLowerCase();
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
