// Gmail through the Gmail API (read-only scope). Gmail meters each user in
// quota units per minute, so concurrency stays low and a refresh only
// fetches messages it hasn't seen: an idle inbox costs two list calls.

import { AuthError, getJson, pool, base64UrlBytes, decodeText, inlineCids } from './http.js';
import { parseFrom } from '../model.js';

const API = 'https://gmail.googleapis.com/gmail/v1/users/me';
const HEADERS = ['From', 'To', 'Cc', 'Subject', 'Delivered-To', 'X-Original-To'];
const RECIPIENTS = ['To', 'Cc', 'Delivered-To', 'X-Original-To'];

function call(token, path, params = {}) {
  const url = new URL(API + path);
  for (const [k, v] of Object.entries(params)) for (const item of [].concat(v)) url.searchParams.append(k, item);
  return getJson(url, token, { label: 'Gmail' });
}

export async function profile(token) {
  const p = await call(token, '/profile');
  return { email: p.emailAddress.toLowerCase() };
}

/** Primary + send-as addresses, which seed alias detection. */
export async function knownAddresses(token) {
  try {
    return ((await call(token, '/settings/sendAs')).sendAs || []).map((s) => s.sendAsEmail.toLowerCase());
  } catch { return []; }
}

async function listIds(token, q, max) {
  const ids = [];
  let pageToken;
  do {
    const page = await call(token, '/messages', { q, maxResults: Math.min(500, max - ids.length), ...(pageToken ? { pageToken } : {}) });
    ids.push(...(page.messages || []).map((m) => m.id));
    pageToken = page.nextPageToken;
  } while (pageToken && ids.length < max);
  return ids;
}

function normalize(account, m) {
  const headers = {};
  const all = {};
  for (const { name, value } of m.payload?.headers || []) {
    const key = HEADERS.find((h) => h.toLowerCase() === name.toLowerCase());
    if (key) all[key] = all[key] ? `${all[key]}, ${value}` : value;
  }
  for (const h of RECIPIENTS) if (all[h]) headers[h] = all[h];
  const from = parseFrom(all.From);
  return {
    key: `${account.id}|${m.id}`,
    id: m.id,
    account: account.id,
    provider: 'gmail',
    headers,
    fromName: from.name,
    fromAddress: from.address,
    to: all.To || '',
    cc: all.Cc || '',
    subject: all.Subject || '(no subject)',
    snippet: decodeEntities(m.snippet || ''),
    date: Number(m.internalDate) || 0,
    unread: (m.labelIds || []).includes('UNREAD'),
    link: `https://mail.google.com/mail/?authuser=${encodeURIComponent(account.email)}#all/${m.id}`,
  };
}

function decodeEntities(s) {
  return s.replace(/&(#\d+|#x[0-9a-f]+|amp|lt|gt|quot|apos|nbsp);/gi, (all, e) => {
    const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }[e.toLowerCase()];
    if (named) return named;
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(n) ? String.fromCodePoint(n) : all;
  });
}

/**
 * Load the newest `max` inbox messages. `cache` (Map id -> message) carries
 * messages over between refreshes so only new ones cost a messages.get.
 */
export async function loadInbox(account, token, max, cache = new Map()) {
  const [ids, unread] = await Promise.all([
    listIds(token, 'in:inbox', max),
    listIds(token, 'in:inbox is:unread', max),
  ]);
  const unreadSet = new Set(unread);
  const missing = ids.filter((id) => !cache.has(id));
  const fetched = await pool(missing, 5, async (id) => {
    try {
      return normalize(account, await call(token, `/messages/${id}`, { format: 'metadata', metadataHeaders: HEADERS }));
    } catch (e) {
      if (e instanceof AuthError) throw e;
      return null; // deleted between list and get
    }
  });
  const next = new Map();
  for (const m of fetched) if (m) cache.set(m.id, m);
  for (const id of ids) {
    const m = cache.get(id);
    if (!m) continue;
    m.unread = unreadSet.has(id);
    next.set(id, m);
  }
  return next;
}

function header(part, name) {
  return (part.headers || []).find((h) => h.name.toLowerCase() === name.toLowerCase())?.value || '';
}

function walk(part, out) {
  const type = (part.mimeType || '').toLowerCase();
  const disposition = header(part, 'Content-Disposition').toLowerCase();
  if (type.startsWith('multipart/')) { for (const p of part.parts || []) walk(p, out); return; }
  if ((type === 'text/html' || type === 'text/plain') && !disposition.startsWith('attachment') && !out[type]) {
    out[type] = part;
  } else if (type.startsWith('image/') && header(part, 'Content-ID') && part.body?.attachmentId) {
    out.images.push(part);
  }
}

function partText(part) {
  if (!part.body?.data) return '';
  const charset = /charset="?([^";\s]+)/i.exec(header(part, 'Content-Type'))?.[1] || 'utf-8';
  return decodeText(base64UrlBytes(part.body.data), charset);
}

/** Full message body for the reading pane: { html: boolean, body: string }. */
export async function loadBody(account, token, id) {
  const m = await call(token, `/messages/${id}`, { format: 'full' });
  const found = { images: [] };
  walk(m.payload, found);
  const htmlPart = found['text/html'] || (m.payload.mimeType === 'text/html' ? m.payload : null);
  if (htmlPart) {
    let html = partText(htmlPart);
    const images = await pool(found.images.slice(0, 12), 3, async (p) => {
      if ((p.body.size || 0) > 3_000_000) return null;
      try {
        const a = await call(token, `/messages/${id}/attachments/${p.body.attachmentId}`);
        return {
          cid: header(p, 'Content-ID').replace(/^<|>$/g, ''),
          type: p.mimeType,
          base64: a.data.replace(/-/g, '+').replace(/_/g, '/'),
        };
      } catch { return null; }
    });
    html = inlineCids(html, images.filter(Boolean));
    return { html: true, body: html };
  }
  const textPart = found['text/plain'] || m.payload;
  return { html: false, body: partText(textPart) || m.snippet || '' };
}
