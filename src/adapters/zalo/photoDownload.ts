const TIMEOUT_MS = 8000;
const MAX_BYTES = 15 * 1024 * 1024;
/** Cac ten mien CDN anh/file cua Zalo. */
const ZALO_CDN_HOST = /\.(zdn\.vn|zadn\.vn|dlfl\.vn)$/;

/**
 * Tai anh khach gui trong Zalo (`content.href` cua tin chat.photo). Dia chi nam trong noi dung tin nhan nen
 * CHI chap nhan https toi CDN cua Zalo va khong theo redirect - khong de tin nhan sai server goi vao dia
 * chi tuy y. Nem loi khi khong tai duoc.
 */
export async function downloadZaloPhoto(
  url: string,
  fetchImpl: (url: string, init: RequestInit) => Promise<Response> = fetch
): Promise<Buffer> {
  const { protocol, hostname } = new URL(url);
  if (protocol !== "https:" || !ZALO_CDN_HOST.test(hostname)) {
    throw new Error(`dia chi anh khong thuoc CDN Zalo (${hostname})`);
  }
  const res = await fetchImpl(url, { redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok || res.body === null) throw new Error(`tai anh that bai: HTTP ${res.status}`);

  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    total += chunk.length;
    if (total > MAX_BYTES) throw new Error("anh qua lon");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
