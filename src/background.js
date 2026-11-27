// Service worker: signs in to Google, reads message headers through the Gmail
// API and hands alias summaries to the content script.
//
// Nothing is written to disk. Tokens and scan results live in
// chrome.storage.session, which Chrome clears when the browser closes.

import { summarize, attachQueries, RECIPIENT_HEADERS } from './aliases.js';
import { CLIENT_ID as BUILT_IN_CLIENT_ID } from './config.js';

const CLIENT_ID_RE = /^[\w-]+\.apps\.googleusercontent\.com$/;

// The client ID lives in chrome.storage.local so updating the extension
// files never wipes it. src/config.js is only an optional built-in default.
async function getClientId() {
  const { clientId } = await chrome.storage.local.get('clientId');
  if (clientId) return clientId;
  return CLIENT_ID_RE.test(BUILT_IN_CLIENT_ID || '') ? BUILT_IN_CLIENT_ID : null;
}

async function setClientId(value) {
  const id = String(value || '').trim();
  if (!CLIENT_ID_RE.test(id)) throw new Error('That doesn\'t look like a client ID. It should end in .apps.googleusercontent.com');
  await chrome.storage.local.set({ clientId: id });
  // A different client means old tokens are useless.
  const all = await chrome.storage.session.get(null);
  await chrome.storage.session.remove(Object.keys(all).filter((k) => k.startsWith('token:')));
  return id;
}

async function setupInfo() {
  return { clientId: await getClientId(), redirectUri: chrome.identity.getRedirectURL() };
}

const API = 'https://gmail.googleapis.com/gmail/v1/users/me';
const SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
const CONCURRENCY = 4;

// Gmail meters each user in "quota units": 6,000 per user per minute, with
// messages.get costing 20 (Google's published quota table). Spend at most
// UNIT_BUDGET in any rolling minute, keep the ledger in session storage so it
// survives the service worker being restarted, and when Google still says
// "slow down", pause everything (not just the failing call) before retrying.
const UNIT_BUDGET = 4500;
const COST = [
  [/^\/threads\/[^/]+$/, 40], [/^\/threads$/, 10],
  [/^\/messages\/[^/]+$/, 20], [/^\/messages$/, 10], [/^\/history$/, 2],
];
let ledger = null; // { spent: [[ts, units]], blockedUntil }

function costOf(path) {
  return COST.find(([re]) => re.test(path))?.[1] ?? 1;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function loadLedger() {
  if (!ledger) ledger = (await chrome.storage.session.get('ledger')).ledger || { spent: [], blockedUntil: 0 };
  return ledger;
}

function saveLedger() {
  chrome.storage.session.set({ ledger }).catch(() => {});
}

async function reserve(units) {
  const l = await loadLedger();
  for (;;) {
    const now = Date.now();
    if (l.blockedUntil > now) { await sleep(l.blockedUntil - now); continue; }
    l.spent = l.spent.filter(([t]) => now - t < 60_000);
    const used = l.spent.reduce((n, [, u]) => n + u, 0);
    if (used + units <= UNIT_BUDGET) { l.spent.push([now, units]); saveLedger(); return; }
    await sleep(Math.max(250, 60_000 - (now - l.spent[0][0])));
  }
}

async function pauseAll(ms) {
  const l = await loadLedger();
  l.blockedUntil = Math.max(l.blockedUntil, Date.now() + ms);
  saveLedger();
}

function isRateLimit(status, text) {
  return status === 429 || (status === 403 && /rateLimitExceeded|userRateLimitExceeded|Quota exceeded|RATE_LIMIT/i.test(text));
}

// ---------- auth ----------

async function getToken(account, interactive) {
  const key = `token:${account || 'default'}`;
  const cached = (await chrome.storage.session.get(key))[key];
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;

  const clientId = await getClientId();
  if (!clientId) throw new Error('NO_CLIENT_ID');
  const redirect = chrome.identity.getRedirectURL();
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: clientId,
    response_type: 'token',
    redirect_uri: redirect,
    scope: SCOPE,
    ...(account ? { login_hint: account } : {}),
    include_granted_scopes: 'true',
    ...(interactive ? {} : { prompt: 'none' }),
  }).toString();

  const result = await chrome.identity.launchWebAuthFlow({ url: url.toString(), interactive });
  const params = new URLSearchParams(new URL(result).hash.slice(1));
  const token = params.get('access_token');
  if (!token) throw new Error(params.get('error') || 'Sign-in failed');
  const expiresAt = Date.now() + Number(params.get('expires_in') || 3600) * 1000;
  await chrome.storage.session.set({ [key]: { token, expiresAt } });
  return token;
}

async function token(account) {
  try {
    return await getToken(account, false);
  } catch (e) {
    if (e.message === 'NO_CLIENT_ID') throw e;
    return getToken(account, true);
  }
}

async function gmail(account, path, params = {}) {
  const url = new URL(API + path);
  for (const [k, v] of Object.entries(params)) {
    for (const item of [].concat(v)) url.searchParams.append(k, item);
  }
  for (let attempt = 0; ; attempt++) {
    await reserve(costOf(path));
    const res = await fetch(url, { headers: { Authorization: `Bearer ${await token(account)}` } });
    if (res.status === 401) {
      await chrome.storage.session.remove(`token:${account || 'default'}`);
      throw new Error('Google sign-in expired. Click Rescan to sign in again.');
    }
    if (res.ok) return res.json();
    const text = await res.text();
    if (isRateLimit(res.status, text) && attempt < 4) {
      await pauseAll([15_000, 30_000, 45_000, 60_000][attempt] + Math.random() * 2000);
      continue;
    }
    if (isRateLimit(res.status, text)) {
      throw new Error('Gmail is still rate-limiting this Google Cloud project after 2.5 minutes of waiting. Try again in a few minutes.');
    }
    throw new Error(`Gmail API ${res.status}: ${text.slice(0, 200)}`);
  }
}

// ---------- helpers ----------

async function pool(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

function headerMap(message) {
  const map = {};
  for (const { name, value } of message.payload?.headers || []) {
    const key = RECIPIENT_HEADERS.find((h) => h.toLowerCase() === name.toLowerCase());
    if (key) map[key] = map[key] ? `${map[key]}, ${value}` : value;
  }
  return map;
}

// ---------- scan ----------

async function countUnread(account, rows) {
  // Unread conversations in the inbox, counted the way Gmail's own inbox
  // badge counts them (threads, not messages).
  await pool(rows, CONCURRENCY, async (row) => {
    let n = 0;
    let pageToken;
    do {
      const r = await gmail(account, '/threads', {
        q: `in:inbox is:unread ${row.query}`, maxResults: 500, ...(pageToken ? { pageToken } : {}),
      });
      n += (r.threads || []).length;
      pageToken = r.nextPageToken;
    } while (pageToken && n < 5000);
    row.unread = n;
  });
}

const MAX_HEADERS = 400;

/** Rebuild alias groups and unread counts from saved headers, then store. */
async function rebuild(account, st) {
  const groups = summarize(st.headers, st.sendAs, st.primary);
  attachQueries(groups, st.primary);
  await countUnread(account, groups.flatMap((g) => [g, ...g.aliases]));
  listCache.clear();
  const result = { account: st.primary, scanned: st.headers.length, groups, at: Date.now() };
  await chrome.storage.session.set({
    [`scan:${st.primary}`]: result, [`state:${st.primary}`]: st, lastPrimary: st.primary,
  });
  return result;
}

async function fetchHeaders(account, ids) {
  return pool(ids, CONCURRENCY, async (id) => headerMap(
    await gmail(account, `/messages/${id}`, { format: 'metadata', metadataHeaders: RECIPIENT_HEADERS }),
  ));
}

async function scan(account, depth) {
  const profile = await gmail(account, '/profile');
  const primary = profile.emailAddress.toLowerCase();
  if (account && primary !== account.toLowerCase()) {
    throw new Error(`Signed in as ${primary}, but this Gmail tab is ${account}. Rescan and pick ${account}.`);
  }

  let sendAs = [];
  try {
    sendAs = (await gmail(account, '/settings/sendAs')).sendAs?.map((s) => s.sendAsEmail) || [];
  } catch { /* not fatal: Delivered-To still reveals aliases */ }

  const ids = [];
  let pageToken;
  do {
    const page = await gmail(account, '/messages', {
      q: '-in:sent -in:drafts -in:chats',
      maxResults: Math.min(500, depth - ids.length),
      ...(pageToken ? { pageToken } : {}),
    });
    ids.push(...(page.messages || []).map((m) => m.id));
    pageToken = page.nextPageToken;
  } while (pageToken && ids.length < depth);

  const headers = await fetchHeaders(account, ids);
  return rebuild(account, { primary, sendAs, headers, historyId: profile.historyId });
}

/**
 * Cheap background refresh. history.list costs 2 units, so an idle mailbox
 * costs almost nothing to watch. Only when something changed do we read the
 * new messages' headers (to spot new aliases) and recount unread.
 */
async function sync(account) {
  const primary = (account || (await chrome.storage.session.get('lastPrimary')).lastPrimary || '').toLowerCase();
  if (!primary) return { changed: false };
  const st = (await chrome.storage.session.get(`state:${primary}`))[`state:${primary}`];
  if (!st?.historyId) return { changed: false };

  const added = new Set();
  let changed = false;
  let latest = st.historyId;
  let pageToken;
  try {
    do {
      const h = await gmail(account, '/history', {
        startHistoryId: st.historyId,
        historyTypes: ['messageAdded', 'messageDeleted', 'labelAdded', 'labelRemoved'],
        maxResults: 500, ...(pageToken ? { pageToken } : {}),
      });
      latest = h.historyId || latest;
      for (const rec of h.history || []) {
        changed = true;
        for (const { message } of rec.messagesAdded || []) {
          const labels = message.labelIds || [];
          if (!labels.includes('SENT') && !labels.includes('DRAFT')) added.add(message.id);
        }
      }
      pageToken = h.nextPageToken;
    } while (pageToken);
  } catch (e) {
    // historyId too old (404): start over with a fresh scan.
    if (/Gmail API 404/.test(e.message)) return { changed: true, data: await scan(account, 200) };
    throw e;
  }

  st.historyId = latest;
  if (!changed) {
    await chrome.storage.session.set({ [`state:${primary}`]: st });
    return { changed: false };
  }
  if (added.size) {
    const fresh = await fetchHeaders(account, [...added].slice(0, 50));
    st.headers = [...fresh, ...st.headers].slice(0, MAX_HEADERS);
  }
  return { changed: true, data: await rebuild(account, st) };
}

// ---------- inbox view ----------

function header(msg, name) {
  return msg.payload?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value || '';
}

function senderName(from) {
  const m = from.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>/);
  if (m) return m[1].trim() || m[2];
  return from.trim();
}

// Short-lived in-memory cache so switching between aliases doesn't refetch.
// Lives only as long as the service worker; never written to disk.
const listCache = new Map();
const LIST_TTL = 90_000;

async function listThreadsCached(account, query, scope, pageToken, force) {
  const key = JSON.stringify([account, query, scope, pageToken || '']);
  const hit = listCache.get(key);
  if (!force && hit && Date.now() - hit.at < LIST_TTL) return hit.data;
  const data = await listThreads(account, query, scope, pageToken);
  listCache.set(key, { at: Date.now(), data });
  if (listCache.size > 100) listCache.delete(listCache.keys().next().value);
  return data;
}

/**
 * One page of conversations for an alias view, shaped for the list UI.
 * Uses messages.list (ids only) and fetches headers for just the newest
 * message of each conversation: threads.get is billed per message in the
 * thread, which made long conversations very expensive.
 */
async function listThreads(account, query, scope, pageToken) {
  const where = scope === 'all' ? '-in:spam -in:trash' : 'in:inbox';
  const page = await gmail(account, '/messages', {
    q: `${where} ${query}`, maxResults: 20, ...(pageToken ? { pageToken } : {}),
  });
  const newest = new Map(); // threadId -> message id (list is newest first)
  for (const m of page.messages || []) if (!newest.has(m.threadId)) newest.set(m.threadId, m.id);
  const threads = await pool([...newest], CONCURRENCY, async ([threadId, id]) => {
    const m = await gmail(account, `/messages/${id}`, {
      format: 'metadata', metadataHeaders: ['From', 'Subject', 'Date'],
    });
    return {
      id: threadId,
      subject: header(m, 'Subject') || '(no subject)',
      senders: [senderName(header(m, 'From'))],
      count: 1,
      snippet: m.snippet || '',
      date: Number(m.internalDate) || Date.parse(header(m, 'Date')) || 0,
      unread: !!m.labelIds?.includes('UNREAD'),
    };
  });
  return { threads, nextPageToken: page.nextPageToken || null };
}

// First install: open the setup guide so people know they need a client ID.
chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') chrome.runtime.openOptionsPage();
});

// Toolbar icon: open the panel on a Gmail tab, or open Gmail.
chrome.action.onClicked.addListener(async (tab) => {
  if (tab.url?.startsWith('https://mail.google.com/')) {
    try {
      await chrome.tabs.sendMessage(tab.id, { type: 'toggle' });
      return;
    } catch { /* content script not injected yet: fall through and reload */ }
    chrome.tabs.reload(tab.id);
  } else {
    chrome.tabs.create({ url: 'https://mail.google.com/' });
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  (async () => {
    if (msg.type === 'cached') {
      if (!msg.account) return null;
      const key = `scan:${msg.account.toLowerCase()}`;
      return (await chrome.storage.session.get(key))[key] || null;
    }
    if (msg.type === 'setup') return setupInfo();
    if (msg.type === 'setClientId') return setClientId(msg.clientId);
    if (msg.type === 'openOptions') return chrome.runtime.openOptionsPage();
    if (msg.type === 'scan') return scan(msg.account, msg.depth || 200);
    if (msg.type === 'sync') return sync(msg.account);
    if (msg.type === 'list') return listThreadsCached(msg.account, msg.query, msg.scope, msg.pageToken, msg.force);
    throw new Error(`Unknown message ${msg.type}`);
  })().then(
    (data) => reply({ ok: true, data }),
    (err) => reply({ ok: false, error: String(err.message || err) }),
  );
  return true; // async reply
});
