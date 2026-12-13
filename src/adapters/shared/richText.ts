/**
 * Dinh dang chu toi gian cho template tin nhan bot (2026-12-02, yeu cau chu bot: so tien hoan mau xanh,
 * "xemhh" mau do, nhan cac meo in dam - hoc theo mot group cashback khac).
 *
 * Cu phap (admin go thang vao template o /admin/settings):
 *   **chu dam**          -> in dam
 *   [red]chu do[/red]    -> mau do
 *   [green]chu xanh[/green] -> mau xanh la
 * Long nhau duoc: [green]**~512đ**[/green].
 *
 * Dau/the KHONG dong cap thi giu nguyen nhu chu thuong - admin go thieu mot dau thi tin van ra du
 * chu, khong bao gio nuot ky tu.
 *
 * Nam o adapters/shared vi CHI Zalo ve duoc mau/dam (zca-js `styles`); Telegram goi stripRichText
 * de bo dinh dang. Vi tri span tinh theo don vi chuoi JS (UTF-16) - cung cach dang tinh `pos` cua
 * mention trong zalo/bot.ts.
 */

export type RichStyle = "bold" | "red" | "green";

export interface RichSpan {
  start: number;
  len: number;
  style: RichStyle;
}

export interface RichText {
  text: string;
  spans: RichSpan[];
}

interface Token {
  index: number;
  raw: string;
  style: RichStyle;
  closing: boolean;
  /** Chi so token cap voi token nay (null = khong co cap -> giu nguyen nhu chu thuong). */
  pairedWith: number | null;
}

const TOKEN_RE = /\*\*|\[(\/?)(red|green)\]/g;

export function parseRichText(input: string): RichText {
  const tokens: Token[] = [];
  for (const m of input.matchAll(TOKEN_RE)) {
    const isBold = m[0] === "**";
    tokens.push({
      index: m.index ?? 0,
      raw: m[0],
      style: isBold ? "bold" : (m[2] as RichStyle),
      closing: isBold ? false : m[1] === "/",
      pairedWith: null,
    });
  }

  // Ghep cap: ** ghep tuan tu (1-2, 3-4...); [x]/[/x] ghep theo ngan xep rieng tung mau.
  let openBold: number | null = null;
  const openTags: Record<"red" | "green", number[]> = { red: [], green: [] };
  tokens.forEach((tok, i) => {
    if (tok.style === "bold") {
      if (openBold === null) {
        openBold = i;
      } else {
        tokens[openBold].pairedWith = i;
        tok.pairedWith = openBold;
        openBold = null;
      }
      return;
    }
    const stack = openTags[tok.style as "red" | "green"];
    if (!tok.closing) {
      stack.push(i);
      return;
    }
    const opener = stack.pop();
    if (opener !== undefined) {
      tokens[opener].pairedWith = i;
      tok.pairedWith = opener;
    }
  });

  let text = "";
  let cursor = 0;
  const openAt = new Map<number, number>();
  const spans: RichSpan[] = [];
  tokens.forEach((tok, i) => {
    text += input.slice(cursor, tok.index);
    cursor = tok.index + tok.raw.length;
    if (tok.pairedWith === null) {
      text += tok.raw;
      return;
    }
    if (tok.pairedWith > i) {
      openAt.set(i, text.length);
      return;
    }
    const start = openAt.get(tok.pairedWith) ?? text.length;
    const len = text.length - start;
    if (len > 0) spans.push({ start, len, style: tok.style });
  });
  text += input.slice(cursor);

  return { text, spans };
}

export function stripRichText(input: string): string {
  return parseRichText(input).text;
}
