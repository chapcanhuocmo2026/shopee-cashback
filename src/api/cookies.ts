/**
 * Doc tay header Cookie - khong them dependency cookie-parser chi de doc vai cookie. Header do CLIENT tu dat nen KHONG
 * BAO GIO duoc nem loi: truoc day `Cookie: a=%` lam decodeURIComponent nem URIError trong route async cua
 * POST /api/v1/resolve va tat ca process. Gia tri hong thi giu nguyen chuoi tho (khong khop phien nao = chua dang nhap).
 */
export function parseCookies(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (!key) continue;
    const raw = part.slice(idx + 1).trim();
    try {
      result[key] = decodeURIComponent(raw);
    } catch {
      result[key] = raw;
    }
  }
  return result;
}
