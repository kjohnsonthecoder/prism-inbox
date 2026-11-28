// Small fetch wrapper shared by the providers: bearer auth, JSON, a clear
// error when the sign-in has expired, and polite retries when rate-limited.

export class AuthError extends Error {}
/** The sign-in works but didn't include this permission (e.g. calendar). */
export class ScopeError extends Error {}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function getJson(url, token, { headers = {}, label = 'API' } = {}) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, ...headers } });
    if (res.ok) return res.json();
    if (res.status === 401) throw new AuthError(`${label} sign-in expired`);
    const text = await res.text();
    if (res.status === 403 && /insufficient(Permissions| scope)|ACCESS_TOKEN_SCOPE_INSUFFICIENT|ErrorAccessDenied|Access is denied/i.test(text)) {
      throw new ScopeError(`${label} permission missing`);
    }
    if (res.status === 403 && /accessNotConfigured|SERVICE_DISABLED|has not been used in project/i.test(text)) {
      throw new Error(`${label} isn't turned on for your Google Cloud project yet. Enable it in the API Library, wait a minute, then refresh.`);
    }
    const limited = res.status === 429 || (res.status === 403 && /rate|quota/i.test(text)) || res.status === 503;
    if (limited && attempt < 3) {
      const after = Number(res.headers.get('Retry-After'));
      await sleep((after > 0 ? after * 1000 : 2000 * 2 ** attempt) + Math.random() * 500);
      continue;
    }
    throw new Error(`${label} ${res.status}: ${text.slice(0, 200)}`);
  }
}

/** Run fn over items with at most `limit` in flight. */
export async function pool(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

export function base64UrlBytes(data) {
  const bin = atob(data.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export function decodeText(bytes, charset = 'utf-8') {
  try { return new TextDecoder(charset).decode(bytes); } catch { return new TextDecoder('utf-8').decode(bytes); }
}

/** Replace cid: references with data: URLs for inline images we fetched. */
export function inlineCids(html, images) {
  if (!images.length) return html;
  return html.replace(/cid:([^"'\s)>]+)/gi, (whole, id) => {
    const img = images.find((i) => i.cid.toLowerCase() === decodeURIComponent(id).toLowerCase());
    return img ? `data:${img.type};base64,${img.base64}` : whole;
  });
}
