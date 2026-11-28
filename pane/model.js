// Pure logic for Prism Pane: decide which of the user's addresses each
// message was sent to, build the sidebar tree, and filter the merged list.
// No DOM or network here, so it runs under plain Node tests.

import {
  parseAddresses, domainOf, makeOwnershipMatcher, aliasesForMessage,
} from '../src/aliases.js';

// Consumer Microsoft domains. Outlook.com aliases live on these, and Graph has
// no API that lists them, so they are inferred from the mail itself.
export const MS_CONSUMER_DOMAINS = new Set([
  'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'passport.com',
]);

/**
 * Outlook.com exposes no Delivered-To, so mail sent to an alias only shows
 * the alias in To. When a message in this inbox names none of the addresses
 * we already know, a To recipient on a consumer Microsoft domain is almost
 * certainly an alias of this mailbox.
 */
export function inferConsumerAliases(messages, known) {
  const isKnown = makeOwnershipMatcher(known);
  const found = new Set();
  for (const m of messages) {
    const addrs = ['To', 'Cc', 'Delivered-To', 'X-Original-To'].flatMap((h) => parseAddresses(m.headers[h]));
    if (addrs.some(isKnown)) continue;
    for (const a of parseAddresses(m.headers.To)) {
      if (MS_CONSUMER_DOMAINS.has(domainOf(a))) found.add(a);
    }
  }
  return [...found];
}

/**
 * Credit every message in one account to the user's address(es) it was sent
 * to. Sets each message's `aliases`.
 * @param {{provider: string, email: string, known?: string[]}} account
 * @param {Array<{headers: Record<string,string>}>} messages
 */
export function assignAliases(account, messages) {
  const primary = account.email.toLowerCase();
  const delivered = messages.flatMap((m) => [
    ...parseAddresses(m.headers['Delivered-To']), ...parseAddresses(m.headers['X-Original-To']),
  ]);
  let known = [primary, ...(account.known || []), ...delivered];
  if (account.provider === 'outlook') known = [...known, ...inferConsumerAliases(messages, known)];
  const isOwn = makeOwnershipMatcher(known);
  for (const m of messages) m.aliases = aliasesForMessage(m.headers, isOwn, primary);
  return messages;
}

const byVolume = (x, y) => y.total - x.total || x.name.localeCompare(y.name);

/**
 * Sidebar tree: accounts -> domains -> addresses, with total and unread
 * counts over the loaded messages.
 */
export function buildTree(accounts, messages) {
  return accounts.map((acc) => {
    const mine = messages.filter((m) => m.account === acc.id);
    const domains = new Map();
    for (const m of mine) {
      const seen = new Set();
      for (const address of m.aliases || []) {
        const d = domainOf(address);
        if (!domains.has(d)) domains.set(d, { name: d, domain: d, total: 0, unread: 0, addresses: new Map() });
        const g = domains.get(d);
        if (!seen.has(d)) { seen.add(d); g.total++; if (m.unread) g.unread++; }
        if (!g.addresses.has(address)) g.addresses.set(address, { name: address, address, total: 0, unread: 0 });
        const a = g.addresses.get(address);
        a.total++; if (m.unread) a.unread++;
      }
    }
    const groups = [...domains.values()]
      .map((g) => ({ ...g, addresses: [...g.addresses.values()].sort(byVolume) }))
      .sort(byVolume);
    return {
      id: acc.id, provider: acc.provider, email: acc.email,
      total: mine.length, unread: mine.filter((m) => m.unread).length, groups,
    };
  });
}

/**
 * Filter the merged list for the current selection and search text, newest
 * first. selection: { account?, domain?, address? }, all optional.
 */
export function filterMessages(messages, selection = {}, search = '', unreadOnly = false) {
  const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return messages.filter((m) => {
    if (selection.account && m.account !== selection.account) return false;
    if (selection.address && !(m.aliases || []).includes(selection.address)) return false;
    if (selection.domain && !(m.aliases || []).some((a) => domainOf(a) === selection.domain)) return false;
    if (unreadOnly && !m.unread) return false;
    if (terms.length) {
      const hay = `${m.fromName} ${m.fromAddress} ${m.subject} ${m.snippet} ${(m.aliases || []).join(' ')}`.toLowerCase();
      if (!terms.every((t) => hay.includes(t))) return false;
    }
    return true;
  }).sort((a, b) => b.date - a.date);
}

/** "Jane Doe <jane@x.com>" -> { name: 'Jane Doe', address: 'jane@x.com' } */
export function parseFrom(value) {
  if (!value) return { name: '', address: '' };
  const address = parseAddresses(value)[0] || '';
  let name = value.replace(/<[^>]*>/, '').trim().replace(/^"(.*)"$/, '$1').replace(/\\"/g, '"').trim();
  if (!name || name.toLowerCase() === address) name = '';
  return { name, address };
}

/** Short timestamp: time today, "Nov 3" this year, else a full date. */
export function shortDate(ms, now = Date.now()) {
  const d = new Date(ms);
  const n = new Date(now);
  if (d.toDateString() === n.toDateString()) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (d.getFullYear() === n.getFullYear()) return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  return d.toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
}

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/**
 * Wrap untrusted email content for a sandboxed iframe. The iframe itself
 * runs with no scripts, forms or top navigation (see app.js); this CSP also
 * blocks remote images (tracking pixels) until the reader allows them.
 */
export function emailDocument(body, { html, remoteImages = false }) {
  const img = remoteImages ? 'img-src data: https: http:;' : 'img-src data:;';
  const csp = `default-src 'none'; ${img} style-src 'unsafe-inline'; font-src data:;`;
  const content = html
    ? body
    : `<pre style="white-space:pre-wrap;overflow-wrap:anywhere;font:14px/1.5 system-ui,sans-serif;margin:0">${escapeHtml(body)}</pre>`;
  return '<!doctype html><html><head><meta charset="utf-8">'
    + `<meta http-equiv="Content-Security-Policy" content="${csp}">`
    + '<base target="_blank">'
    + '<style>html{color-scheme:light}body{margin:16px;font:14px/1.5 system-ui,sans-serif;color:#1f1f1f;background:#fff;overflow-wrap:anywhere}img{max-width:100%;height:auto}</style>'
    + `</head><body>${content}</body></html>`;
}

/** Count remote images, so the reading pane can offer to show them. */
export function hasRemoteImages(html) {
  return /<img[^>]+src\s*=\s*["']?https?:/i.test(html) || /url\(\s*["']?https?:/i.test(html);
}
