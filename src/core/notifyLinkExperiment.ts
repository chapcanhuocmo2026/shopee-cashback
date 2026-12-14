/**
 * Thu nghiem A/B "tin bao chu dong KHONG co link" (2026-12-13, chu bot).
 *
 * Gia thuyet: Zalo loc ngam tin ma tai khoan ca nhan CHU DONG nhan (nhat la toi nguoi la) khi tin co link,
 * nen ca bot doi tac chi gui 2-3 tin cung bi mat. Thu bang cach chia ngau nhien tung tin bao (qua
 * `notifyUser`) vao nhom "link" (nhu cu) hoac "nolink" (link thay bang cau nhac go "xemhh" - luot khach
 * nhan truoc la duong gui on dinh nhat), roi so ti le tieng vong giua 2 nhom trong log `[dm-ab]`.
 *
 * Go link o DAY (luc gui) chu khong sua template: gia tri template trong DB de len default trong code.
 * Ham THUAN - khong DB, khong Zalo.
 */

/** Mac dinh 50 = A/B ngay sau deploy, khong phai vao /admin/settings (chu bot chot 13/12). Key moi nen khong dinh bay DB de default. */
export const NOTIFY_NOLINK_PERCENT_DEFAULT = 50;

export type NotifyLinkVariant = "link" | "nolink";

/** Cau thay cho link DAU TIEN cua tin (cau chu chu bot duyet 13/12). Link sau do (hiem) bi go han. */
export const NOLINK_REPLACEMENT = 'Nhắn "xemhh" cho em để nhận link xem hoa hồng nhé!';

const URL_PATTERN = /https?:\/\/\S+/g;

/**
 * `percent` = % tin bo link (0 = giu link het, 100 = bo het). `random` tra [0, 1).
 * Gia tri la (NaN, am, > 100) bi kep vao 0-100 - setting go tay khong duoc lam hong duong gui tin.
 */
export function pickNotifyLinkVariant(percent: number, random: () => number = Math.random): NotifyLinkVariant {
  const p = Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : 0;
  if (p <= 0) return "link";
  if (p >= 100) return "nolink";
  return random() * 100 < p ? "nolink" : "link";
}

/** So link http(s) trong tin - cung regex voi stripLinksForNotify. */
export function countLinks(text: string): number {
  return (text.match(URL_PATTERN) ?? []).length;
}

/** Ranh gioi cau: dau cau + khoang trang, xuong dong, hoac emoji + khoang trang ("...rồi đó 🥰 Vô dashboard..."). */
const CLAUSE_BOUNDARY = /[.!?…](?=\s)|\n|\p{Extended_Pictographic}(?=\s)/gu;
/** Cau dan "di xem link" - bo duoc khi go link. */
const NAVIGATION_LEAD = /xem|theo dõi|dashboard|trang cá nhân/i;
/** Cau dan nhac toi tien - GIU (vd "Tiền vẫn nằm nguyên trong số dư..." la rang buoc niem tin). */
const MONEY_WORDS = /tiền|số dư|nợ/i;

/**
 * Tach phan chu TRUOC link dau tien: cau dan dang "…: <link>" ma chi de dan toi link (Xem chi tiết:, Theo dõi … của bạn:)
 * bi bo; cau dan nhac toi tien thi giu, chi doi ":" thanh ".". Tra phan con lai, da bo khoang trang cuoi.
 */
function dropLeadIn(before: string): string {
  const trimmed = before.replace(/\s+$/u, "");
  if (!trimmed.endsWith(":")) return before.replace(/[ \t]+$/u, "");
  const core = trimmed.slice(0, -1);
  let clauseStart = 0;
  for (const m of core.matchAll(CLAUSE_BOUNDARY)) clauseStart = (m.index ?? 0) + m[0].length;
  const clause = core.slice(clauseStart);
  if (NAVIGATION_LEAD.test(clause) && !MONEY_WORDS.test(clause)) {
    return core.slice(0, clauseStart).replace(/[ \t]+$/u, "");
  }
  return `${core}.`;
}

/**
 * Thay link DAU TIEN bang NOLINK_REPLACEMENT (thanh mot cau rieng, bo cau dan "Xem chi tiết:" truoc no), go cac link
 * con lai. `removed` = so link da go; 0 thi tra nguyen tin.
 */
export function stripLinksForNotify(text: string): { text: string; removed: number } {
  const matches = [...text.matchAll(URL_PATTERN)];
  if (matches.length === 0) return { text, removed: 0 };
  const first = matches[0];
  const firstIndex = first.index ?? 0;
  const prefix = dropLeadIn(text.slice(0, firstIndex));
  const joiner = prefix === "" || prefix.endsWith("\n") ? "" : " ";
  const rest = text.slice(firstIndex + first[0].length).replace(URL_PATTERN, "");
  const joined = `${prefix}${joiner}${NOLINK_REPLACEMENT}${rest}`;
  const cleaned = joined
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .trimEnd();
  return { text: cleaned, removed: matches.length };
}
