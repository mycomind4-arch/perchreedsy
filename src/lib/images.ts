/**
 * Uploads a base64 data URL to object storage and returns the short URL the
 * manuscript should reference. Non-data URLs and failed uploads pass through
 * unchanged, so inline images still work when storage is unavailable.
 */
export async function storeImage(src: string): Promise<string> {
  if (!src || !src.startsWith('data:')) return src;
  try {
    const response = await fetch('/api/images', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataUrl: src }),
    });
    if (!response.ok) return src;
    const data = await response.json().catch(() => ({}));
    return typeof data.url === 'string' && data.url ? data.url : src;
  } catch {
    return src;
  }
}
