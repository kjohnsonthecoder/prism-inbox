// Prism Pane: every inbox in one place, split by the address each email was
// sent to. Runs entirely in the browser. Mail is fetched straight from Gmail
// and Microsoft Graph with your own OAuth app, kept in memory only, and
// never sent anywhere else.

import * as auth from './auth.js';
import * as gmail from './providers/gmail.js';
import * as outlook from './providers/outlook.js';
import * as gcal from './providers/gcal.js';
import * as mscal from './providers/mscal.js';
import { AuthError, ScopeError } from './providers/http.js';
import {
  startOfDay, addDays, buildAgenda, markClashes, cleanEvents, timeLabel, dayLabel,
} from './calendar.js';
import {
  assignAliases, buildTree, filterMessages, shortDate, emailDocument, hasRemoteImages,
} from './model.js';
import { domainOf } from '../src/aliases.js';

const PROVIDERS = { gmail, outlook };
const CALENDARS = { gmail: gcal, outlook: mscal };
const CAL_REFRESH_MS = 5 * 60_000;
const PROVIDER_NAME = { gmail: 'Gmail', outlook: 'Outlook' };
const COLORS = ['#ff6b6b', '#5aa9ff', '#4cd4a0', '#ffd166', '#b48cff', '#ff9f43'];
const REFRESH_MS = 90_000;
const PAGE = 150;
const CONFIG_KEY = 'prismPane.config';
const GOOGLE_ID_RE = /^[\w-]+\.apps\.googleusercontent\.com$/;
const MS_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const $ = (id) => document.getElementById(id);

// ---------- config (client IDs and which accounts to show; never mail) ----------

function loadConfig() {
  try {
    const c = JSON.parse(localStorage.getItem(CONFIG_KEY)) || {};
    return { googleClientId: '', microsoftClientId: '', accounts: [], perAccount: 100, ...c };
  } catch {
    return { googleClientId: '', microsoftClientId: '', accounts: [], perAccount: 100 };
  }
}

function saveConfig() {
  if (state.demo) return;
  try { localStorage.setItem(CONFIG_KEY, JSON.stringify(state.config)); } catch { /* private mode */ }
}

const state = {
  demo: new URLSearchParams(location.search).has('demo'),
  config: loadConfig(),
  data: new Map(), // account id -> { messages: Map, known, status, error }
  gmailCache: new Map(),
  bodies: new Map(),
  remoteOk: new Set(),
  selection: {},
  collapsed: new Set(),
  search: '',
  unreadOnly: false,
  openKey: null,
  view: 'inbox', // 'inbox' | 'calendar' | 'settings'
  lastView: 'inbox',
  cal: {
    from: startOfDay(Date.now()),
    days: 7,
    data: new Map(), // account id -> { events: [], status, error }
    hidden: new Set(),
    openKey: null,
    loadedAt: 0,
    loading: false,
  },
  notices: [],
  refreshing: false,
  lastRefresh: 0,
  shown: PAGE,
};

const accountById = (id) => state.config.accounts.find((a) => a.id === id);
const colorOf = (id) => accountById(id)?.color || COLORS[0];
const dataOf = (id) => {
  if (!state.data.has(id)) state.data.set(id, { messages: new Map(), known: null, status: 'idle', error: null });
  return state.data.get(id);
};
const allMessages = () => [...state.data.values()].flatMap((d) => [...d.messages.values()]);

// ---------- tiny DOM helper ----------

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v; // only ever used with our own constant markup
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

const ICON = {
  external: '<svg viewBox="0 0 24 24"><path d="M14 4h6v6"/><path d="M20 4 10 14"/><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/></svg>',
  back: '<svg viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6"/></svg>',
  image: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/></svg>',
};

// ---------- notices ----------

function notify(text, { error = false, actions = [] } = {}) {
  state.notices = state.notices.filter((n) => n.text !== text);
  state.notices.push({ text, error, actions });
  renderBanner();
}

function renderBanner() {
  const reconnect = state.config.accounts.filter((a) => dataOf(a.id).status === 'reconnect');
  const rows = [];
  if (reconnect.length && state.view !== 'settings') {
    rows.push(h('div', { class: 'notice' },
      h('span', {}, reconnect.length === 1
        ? `${PROVIDER_NAME[reconnect[0].provider]} (${reconnect[0].email}) needs a quick sign-in to keep loading mail.`
        : `${reconnect.length} accounts need a quick sign-in to keep loading mail.`),
      h('span', { class: 'spacer' }),
      reconnect.map((a) => h('button', { class: 'primary', onclick: () => reconnectAccount(a) }, `Reconnect ${reconnect.length > 1 ? a.email : ''}`.trim())),
    ));
  }
  for (const n of state.notices) {
    rows.push(h('div', { class: `notice${n.error ? ' error' : ''}` },
      h('span', {}, n.text), h('span', { class: 'spacer' }),
      n.actions.map((a) => h('button', { onclick: a.run }, a.label)),
      h('button', { onclick: () => { state.notices = state.notices.filter((x) => x !== n); renderBanner(); }, 'aria-label': 'Dismiss' }, '✕'),
    ));
  }
  $('banner').replaceChildren(...rows);
}

// ---------- auth glue ----------

function clientIdFor(provider) {
  return provider === 'gmail' ? state.config.googleClientId : state.config.microsoftClientId;
}

async function reconnectAccount(acc) {
  if (state.demo) return;
  if (!clientIdFor(acc.provider)) { openSettings(); return; }
  if (acc.provider === 'gmail') auth.startGoogle(state.config.googleClientId, { loginHint: acc.email });
  else await auth.startMicrosoft(state.config.microsoftClientId, { loginHint: acc.email });
}

async function addAccount(provider) {
  if (provider === 'gmail') auth.startGoogle(state.config.googleClientId);
  else await auth.startMicrosoft(state.config.microsoftClientId);
}

async function accessToken(acc) {
  const t = auth.loadToken(acc.id);
  if (!t) return null;
  if (t.expiresAt > Date.now() + 60_000) return t.access;
  if (acc.provider === 'outlook' && t.refresh && state.config.microsoftClientId) {
    try {
      const fresh = await auth.refreshMicrosoft(state.config.microsoftClientId, t.refresh);
      auth.saveToken(acc.id, fresh);
      return fresh.access;
    } catch { auth.dropToken(acc.id); }
  }
  return null;
}

async function finishSignIn() {
  let result;
  try {
    result = await auth.handleRedirect(state.config);
  } catch (e) {
    notify(e.message, { error: true });
    return;
  }
  if (!result) return;
  const { provider, token, loginHint } = result;
  try {
    const { email } = await PROVIDERS[provider].profile(token.access);
    const id = `${provider}:${email}`;
    if (!accountById(id)) {
      const used = new Set(state.config.accounts.map((a) => a.color));
      const color = COLORS.find((c) => !used.has(c)) || COLORS[state.config.accounts.length % COLORS.length];
      state.config.accounts.push({ id, provider, email, color });
      saveConfig();
    }
    auth.saveToken(id, token);
    if (loginHint && loginHint.toLowerCase() !== email) {
      notify(`You signed in as ${email} instead of ${loginHint}, so it was added as its own account.`);
    }
  } catch (e) {
    notify(`Signed in, but couldn't read the mailbox: ${e.message}`, { error: true });
  }
}

// ---------- loading mail ----------

async function loadAccount(acc) {
  const d = dataOf(acc.id);
  const token = await accessToken(acc);
  if (!token) { d.status = 'reconnect'; return; }
  d.status = d.messages.size ? 'refreshing' : 'loading';
  renderNav();
  const P = PROVIDERS[acc.provider];
  try {
    if (!d.known) d.known = await P.knownAddresses(token);
    const max = state.config.perAccount || 100;
    let messages;
    if (acc.provider === 'gmail') {
      if (!state.gmailCache.has(acc.id)) state.gmailCache.set(acc.id, new Map());
      messages = await gmail.loadInbox(acc, token, max, state.gmailCache.get(acc.id));
    } else {
      messages = await outlook.loadInbox(acc, token, max);
    }
    assignAliases({ provider: acc.provider, email: acc.email, known: d.known }, [...messages.values()]);
    d.messages = messages;
    d.status = 'ok';
    d.error = null;
  } catch (e) {
    if (e instanceof AuthError) { auth.dropToken(acc.id); d.status = 'reconnect'; } else { d.status = 'error'; d.error = e.message; }
  }
}

async function refreshAll() {
  if (state.refreshing || state.demo) return;
  state.refreshing = true;
  $('refresh').classList.add('spin');
  try {
    await Promise.all(state.config.accounts.map(async (acc) => {
      await loadAccount(acc);
      render();
    }));
    state.lastRefresh = Date.now();
    if (state.view === 'calendar' || Date.now() - state.cal.loadedAt > CAL_REFRESH_MS) await loadCalendars();
  } finally {
    state.refreshing = false;
    $('refresh').classList.remove('spin');
    render();
  }
}

// ---------- rendering ----------

function render() {
  const hasAccounts = state.config.accounts.length > 0;
  if (!hasAccounts && state.view === 'inbox') state.view = 'settings';
  document.body.classList.toggle('no-accounts', !hasAccounts);
  $('inbox').hidden = state.view !== 'inbox';
  $('calendar').hidden = state.view !== 'calendar';
  $('setup').hidden = state.view !== 'settings';
  document.body.dataset.view = state.view;
  for (const b of document.querySelectorAll('[data-tab]')) b.classList.toggle('on', b.dataset.tab === state.view);
  renderBanner();
  if (state.view === 'settings') { renderSettings(); return; }
  $('stamp').textContent = state.lastRefresh ? `Updated ${shortDate(state.lastRefresh)}` : '';
  if (state.view === 'calendar') { renderAgenda(); renderEvent(); return; }
  renderNav();
  renderList();
  renderReader();
  $('stamp').textContent = state.lastRefresh ? `Updated ${shortDate(state.lastRefresh)}` : '';
}

function select(selection) {
  state.selection = selection;
  state.shown = PAGE;
  document.body.classList.remove('nav-open');
  renderNav();
  renderList();
  $('list').scrollTop = 0;
}

const sameSelection = (a, b) => a.account === b.account && a.domain === b.domain && a.address === b.address;

function navRow({ label, level = 0, selection, unread = 0, total, color, caret, onCaret, sub }) {
  const active = sameSelection(state.selection, selection);
  return h('button', {
    class: `nav-row l${level}${active ? ' active' : ''}${unread ? ' has-unread' : ''}${sub ? ' nav-account-head' : ''}`,
    onclick: () => select(selection),
    title: typeof label === 'string' ? label : null,
  },
  caret != null
    ? h('span', { class: 'caret', onclick: (e) => { e.stopPropagation(); onCaret(); } }, caret ? '▾' : '▸')
    : h('span', { class: 'caret' }),
  color ? h('span', { class: 'dot', style: { background: color } }) : null,
  h('span', { class: 'label' }, sub ? [h('small', {}, sub), label] : label),
  unread ? h('span', { class: 'pill' }, unread) : total != null ? h('span', { class: 'count' }, total) : null);
}

function renderNav() {
  if (state.view !== 'inbox') return;
  const tree = buildTree(state.config.accounts, allMessages());
  const totalUnread = tree.reduce((n, a) => n + a.unread, 0);
  const rows = [navRow({ label: 'All inboxes', selection: {}, unread: totalUnread })];
  for (const acc of tree) {
    const d = dataOf(acc.id);
    const open = !state.collapsed.has(acc.id);
    const box = h('div', { class: 'nav-account' }, navRow({
      label: acc.email, sub: PROVIDER_NAME[acc.provider], color: colorOf(acc.id),
      selection: { account: acc.id }, unread: acc.unread, caret: open,
      onCaret: () => { state.collapsed[open ? 'add' : 'delete'](acc.id); renderNav(); },
    }));
    if (d.status === 'loading') box.append(h('div', { class: 'nav-status' }, 'Loading mail…'));
    if (d.status === 'reconnect') {
      box.append(h('div', { class: 'nav-status' }, 'Signed out. ', h('button', { onclick: () => reconnectAccount(accountById(acc.id)) }, 'Reconnect')));
    }
    if (d.status === 'error') box.append(h('div', { class: 'nav-status error', title: d.error }, `Couldn't load: ${d.error.slice(0, 120)}`));
    if (open) {
      for (const g of acc.groups) {
        const key = `${acc.id}|${g.domain}`;
        const single = g.addresses.length === 1;
        const gOpen = !state.collapsed.has(key);
        if (single) {
          const a = g.addresses[0];
          box.append(navRow({ label: a.address, level: 1, selection: { account: acc.id, address: a.address }, unread: a.unread, total: a.total }));
          continue;
        }
        box.append(navRow({
          label: g.domain, level: 1, selection: { account: acc.id, domain: g.domain }, unread: g.unread, total: g.total,
          caret: gOpen, onCaret: () => { state.collapsed[gOpen ? 'add' : 'delete'](key); renderNav(); },
        }));
        if (gOpen) {
          for (const a of g.addresses) {
            box.append(navRow({ label: a.address, level: 2, selection: { account: acc.id, address: a.address }, unread: a.unread, total: a.total }));
          }
        }
      }
    }
    rows.push(box);
  }
  rows.push(upNext());
  const loaded = allMessages().length;
  rows.push(h('div', { class: 'nav-foot' }, loaded
    ? `Counts cover the newest ${state.config.perAccount || 100} inbox messages in each account.`
    : ''));
  $('nav').replaceChildren(...rows.filter(Boolean));
}

function selectionTitle() {
  const s = state.selection;
  if (s.address) return s.address;
  if (s.domain) return `Everything @${s.domain}`;
  if (s.account) return accountById(s.account)?.email || 'Inbox';
  return 'All inboxes';
}

function renderList() {
  if (state.view !== 'inbox') return;
  const msgs = filterMessages(allMessages(), state.selection, state.search, state.unreadOnly);
  const unread = msgs.filter((m) => m.unread).length;
  const head = h('div', { class: 'list-head' },
    h('h1', {}, selectionTitle()),
    h('span', {}, `${msgs.length} ${msgs.length === 1 ? 'message' : 'messages'}${unread ? `, ${unread} unread` : ''}`));
  const items = msgs.slice(0, state.shown).map((m) => {
    const acc = accountById(m.account);
    return h('button', {
      class: `msg${m.unread ? ' unread' : ''}${state.openKey === m.key ? ' open' : ''}`,
      style: { '--acct': colorOf(m.account) },
      onclick: () => openMessage(m.key),
      'data-key': m.key,
    },
    h('span', { class: 'from' }, m.fromName || m.fromAddress || '(unknown sender)'),
    h('span', { class: 'when' }, shortDate(m.date)),
    h('span', { class: 'subject' }, m.subject),
    m.snippet ? h('span', { class: 'snippet' }, m.snippet) : null,
    h('span', { class: 'chips' },
      (m.aliases || []).map((a) => h('span', { class: 'chip', title: `Sent to ${a}` }, h('span', { class: 'dot', style: { background: colorOf(m.account) } }), a)),
      state.config.accounts.length > 1 && !state.selection.account ? h('span', { class: 'chip' }, PROVIDER_NAME[acc?.provider] || '') : null));
  });
  let tail = null;
  if (msgs.length > state.shown) {
    tail = h('button', { class: 'btn more', onclick: () => { state.shown += PAGE; renderList(); } }, `Show ${Math.min(PAGE, msgs.length - state.shown)} more`);
  } else if (!msgs.length) {
    const loading = state.config.accounts.some((a) => ['loading', 'idle'].includes(dataOf(a.id).status));
    tail = h('div', { class: 'empty' },
      h('b', {}, loading ? 'Loading your mail…' : state.search || state.unreadOnly ? 'Nothing matches' : 'No mail here'),
      loading ? '' : state.search ? 'Search covers the messages loaded from each inbox.' : '');
  }
  $('list').replaceChildren(head, ...items, tail || '');
}

function findMessage(key) {
  for (const d of state.data.values()) {
    for (const m of d.messages.values()) if (m.key === key) return m;
  }
  return null;
}

async function openMessage(key) {
  state.openKey = key;
  document.body.classList.add('reading');
  for (const el of $('list').querySelectorAll('.msg.open')) el.classList.remove('open');
  $('list').querySelector(`.msg[data-key="${CSS.escape(key)}"]`)?.classList.add('open');
  renderReader();
  const m = findMessage(key);
  if (!m || state.bodies.has(key)) return;
  const acc = accountById(m.account);
  try {
    let body;
    if (state.demo) body = (await import('./demo.js')).demoBody(m);
    else {
      const token = await accessToken(acc);
      if (!token) { dataOf(acc.id).status = 'reconnect'; renderBanner(); throw new Error('This account needs a quick sign-in before the message can load.'); }
      body = await PROVIDERS[acc.provider].loadBody(acc, token, m.id);
    }
    state.bodies.set(key, body);
  } catch (e) {
    state.bodies.set(key, { error: e.message });
  }
  if (state.openKey === key) renderReader();
}

function closeReader() {
  state.openKey = null;
  document.body.classList.remove('reading');
  for (const el of $('list').querySelectorAll('.msg.open')) el.classList.remove('open');
  renderReader();
}

function renderReader() {
  if (state.view !== 'inbox') return;
  const m = state.openKey && findMessage(state.openKey);
  if (!m) {
    $('reader').replaceChildren(h('div', { class: 'reader-empty' },
      h('img', { src: 'icons/icon-192.png', alt: '' }),
      h('p', {}, 'Pick a message to read it here.')));
    return;
  }
  const acc = accountById(m.account);
  const body = state.bodies.get(m.key);
  const remote = body?.html && hasRemoteImages(body.body);
  const remoteOk = state.remoteOk.has(m.key);
  const meta = h('div', { class: 'reader-meta' },
    'From', h('div', {}, m.fromName ? [h('b', {}, m.fromName), ` <${m.fromAddress}>`] : h('b', {}, m.fromAddress)),
    'To', h('div', {}, m.to || '(hidden)'),
    m.cc ? ['Cc', h('div', {}, m.cc)] : null,
    'Date', h('div', {}, new Date(m.date).toLocaleString()),
    'Inbox', h('div', {}, h('span', { class: 'chip' }, h('span', { class: 'dot', style: { background: colorOf(m.account) } }), `${PROVIDER_NAME[acc.provider]} · ${acc.email}`)));
  const actions = h('div', { class: 'reader-actions' },
    h('button', { class: 'btn back', onclick: closeReader, html: `${ICON.back}Back` }),
    h('a', { class: 'btn primary', href: m.link, target: '_blank', rel: 'noopener noreferrer', html: `${ICON.external}Open in ${PROVIDER_NAME[acc.provider]}` }),
    remote && !remoteOk ? h('button', { class: 'btn', onclick: () => { state.remoteOk.add(m.key); renderReader(); }, html: `${ICON.image}Show images` }) : null,
    h('span', { class: 'reader-note' }, 'Reply, archive and delete in your mail app. Reading here doesn\'t mark it read.'));
  const frameBox = h('div', { class: 'reader-body' });
  if (!body) frameBox.append(h('div', { class: 'loading' }, 'Loading…'));
  else if (body.error) frameBox.append(h('div', { class: 'loading' }, body.error));
  else {
    frameBox.append(h('iframe', {
      // No allow-scripts, allow-forms, allow-same-origin or top navigation:
      // the email can't run code, submit anything, or touch this page.
      sandbox: 'allow-popups allow-popups-to-escape-sandbox',
      referrerpolicy: 'no-referrer',
      title: m.subject,
      srcdoc: emailDocument(body.body, { html: body.html, remoteImages: remoteOk }),
    }));
  }
  $('reader').replaceChildren(h('div', { class: 'reader-head' }, h('h2', {}, m.subject), meta, actions), frameBox);
}

// ---------- calendar ----------

function calOf(id) {
  if (!state.cal.data.has(id)) state.cal.data.set(id, { events: [], status: 'idle', error: null });
  return state.cal.data.get(id);
}

async function loadCalendarFor(acc, from, to) {
  const c = calOf(acc.id);
  const token = await accessToken(acc);
  if (!token) { c.status = 'reconnect'; dataOf(acc.id).status = 'reconnect'; return; }
  if (!auth.hasCalendar(auth.loadToken(acc.id))) { c.status = 'noscope'; return; }
  c.status = c.events.length ? 'refreshing' : 'loading';
  try {
    c.events = await CALENDARS[acc.provider].loadEvents(acc, token, from, to);
    c.status = 'ok';
    c.error = null;
  } catch (e) {
    if (e instanceof AuthError) { auth.dropToken(acc.id); c.status = 'reconnect'; dataOf(acc.id).status = 'reconnect'; }
    else if (e instanceof ScopeError) c.status = 'noscope';
    else { c.status = 'error'; c.error = e.message; }
  }
}

async function loadCalendars() {
  if (state.demo || state.cal.loading) return;
  state.cal.loading = true;
  $('refresh').classList.add('spin');
  // Always cover today and the next week too, for the "Up next" list in Mail.
  const today = startOfDay(Date.now());
  const from = Math.min(state.cal.from, today);
  const to = Math.max(addDays(state.cal.from, state.cal.days), addDays(today, 7));
  try {
    await Promise.all(state.config.accounts.map(async (acc) => {
      await loadCalendarFor(acc, from, to);
      if (state.view === 'calendar') renderAgenda();
    }));
    state.cal.loadedAt = Date.now();
    state.cal.range = [from, to];
  } finally {
    state.cal.loading = false;
    if (!state.refreshing) $('refresh').classList.remove('spin');
    render();
  }
}

function allEvents() {
  const evs = cleanEvents([...state.cal.data.values()].flatMap((c) => c.events));
  return markClashes(evs);
}

function findEvent(key) {
  for (const c of state.cal.data.values()) for (const e of c.events) if (e.key === key) return e;
  return null;
}

function switchView(view) {
  if (view === state.view) return;
  state.view = view;
  document.body.classList.remove('reading', 'nav-open');
  render();
  if (view === 'calendar' && !state.demo && Date.now() - state.cal.loadedAt > 60_000) loadCalendars();
}

function shiftRange(dir) {
  const step = state.cal.days === 1 ? 1 : state.cal.days;
  state.cal.from = dir === 0 ? startOfDay(Date.now()) : addDays(state.cal.from, dir * step);
  const [lo, hi] = state.cal.range || [0, 0];
  renderAgenda();
  if (!state.demo && (state.cal.from < lo || addDays(state.cal.from, state.cal.days) > hi)) loadCalendars();
}

function setDays(days) {
  state.cal.days = days;
  shiftRange(null);
}

function rangeTitle() {
  const { from, days } = state.cal;
  const last = addDays(from, days - 1);
  const f = (ms, opts) => new Date(ms).toLocaleDateString([], opts);
  if (days === 1) return f(from, { weekday: 'long', month: 'long', day: 'numeric' });
  const sameMonth = new Date(from).getMonth() === new Date(last).getMonth();
  return `${f(from, { month: 'short', day: 'numeric' })} – ${f(last, sameMonth ? { day: 'numeric' } : { month: 'short', day: 'numeric' })}`;
}

function eventMatches(e) {
  if (state.cal.hidden.has(e.account)) return false;
  const terms = state.search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  const hay = `${e.title} ${e.location} ${e.organizer} ${e.calendar} ${e.description}`.toLowerCase();
  return terms.every((t) => hay.includes(t));
}

function eventRow(e, day, now) {
  const acc = accountById(e.account);
  const badges = [];
  if (e.clashes?.length) badges.push(h('span', { class: 'badge clash', title: 'Overlaps another event' }, 'Clash'));
  if (e.tentative) badges.push(h('span', { class: 'badge' }, 'Maybe'));
  if (e.status === 'free') badges.push(h('span', { class: 'badge' }, 'Free'));
  const past = !e.allDay && e.end < now;
  return h('button', {
    class: `event${state.cal.openKey === e.key ? ' open' : ''}${past ? ' past' : ''}${e.allDay ? ' allday' : ''}`,
    style: { '--acct': colorOf(e.account) },
    onclick: () => openEvent(e.key),
    'data-key': e.key,
  },
  h('span', { class: 'when' }, timeLabel(e, day)),
  h('span', { class: 'what' },
    h('span', { class: 'title' }, e.title, ...badges),
    h('span', { class: 'sub' }, [e.location, e.calendar && e.calendar !== acc?.email ? e.calendar : '', acc?.email].filter(Boolean).join(' · '))));
}

function renderAgenda() {
  if (state.view !== 'calendar') return;
  const now = Date.now();
  const today = startOfDay(now);
  const events = allEvents().filter(eventMatches);
  const days = buildAgenda(events, state.cal.from, state.cal.days);
  const accounts = state.config.accounts;

  const head = h('div', { class: 'agenda-head' },
    h('div', { class: 'agenda-nav' },
      h('button', { class: 'btn', onclick: () => shiftRange(0) }, 'Today'),
      h('button', { class: 'icon-btn small', title: 'Earlier', 'aria-label': 'Earlier', onclick: () => shiftRange(-1), html: '<svg viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6"/></svg>' }),
      h('button', { class: 'icon-btn small', title: 'Later', 'aria-label': 'Later', onclick: () => shiftRange(1), html: '<svg viewBox="0 0 24 24"><path d="M9 18l6-6-6-6"/></svg>' }),
      h('h1', {}, rangeTitle()),
      h('div', { class: 'seg' }, [[1, 'Day'], [7, 'Week'], [30, 'Month']].map(([n, label]) =>
        h('button', { class: state.cal.days === n ? 'on' : '', onclick: () => setDays(n) }, label)))),
    h('div', { class: 'agenda-accounts' }, accounts.map((a) => {
      const c = calOf(a.id);
      const off = state.cal.hidden.has(a.id);
      return h('button', {
        class: `chip toggle-chip${off ? ' off' : ''}`,
        title: off ? 'Show this calendar' : 'Hide this calendar',
        onclick: () => { state.cal.hidden[off ? 'delete' : 'add'](a.id); renderAgenda(); },
      }, h('span', { class: 'dot', style: { background: a.color } }), a.email,
      c.status === 'loading' ? ' · loading…' : '');
    })));

  const problems = accounts.map((a) => {
    const c = calOf(a.id);
    if (c.status === 'noscope') {
      return h('div', { class: 'cal-note' }, `${a.email}: calendar access wasn't granted. `,
        h('button', { onclick: () => reconnectAccount(a) }, 'Sign in again and allow calendar'));
    }
    if (c.status === 'reconnect') return h('div', { class: 'cal-note' }, `${a.email} is signed out. `, h('button', { onclick: () => reconnectAccount(a) }, 'Reconnect'));
    if (c.status === 'error') return h('div', { class: 'cal-note error' }, `${a.email}: ${c.error}`);
    return null;
  });

  const body = [];
  for (const d of days) {
    if (!d.items.length && state.cal.days > 7 && d.date !== today) continue;
    const isToday = d.date === today;
    const box = h('section', { class: `day${isToday ? ' today' : ''}${d.date < today ? ' past' : ''}` },
      h('h2', {}, h('span', {}, dayLabel(d.date, now)),
        dayLabel(d.date, now) !== new Date(d.date).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
          ? h('small', {}, new Date(d.date).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })) : null));
    if (!d.items.length) box.append(h('div', { class: 'day-empty' }, 'Nothing scheduled'));
    let nowShown = !isToday;
    for (const e of d.items) {
      if (!nowShown && !e.allDay && e.start > now) { box.append(h('div', { class: 'now-line' }, h('span', {}, 'Now'))); nowShown = true; }
      box.append(eventRow(e, d.date, now));
    }
    if (!nowShown && d.items.some((e) => !e.allDay)) box.append(h('div', { class: 'now-line' }, h('span', {}, 'Now')));
    body.push(box);
  }
  const anyLoading = accounts.some((a) => ['idle', 'loading'].includes(calOf(a.id).status));
  if (!events.length && !anyLoading) {
    body.unshift(h('div', { class: 'empty' }, h('b', {}, state.search ? 'No events match' : 'Nothing on the calendar'), state.search ? '' : 'for these dates.'));
  }
  $('agenda').replaceChildren(head, ...problems.filter(Boolean), ...body);
}

function openEvent(key) {
  state.cal.openKey = key;
  document.body.classList.add('reading');
  for (const el of $('agenda').querySelectorAll('.event.open')) el.classList.remove('open');
  for (const el of $('agenda').querySelectorAll(`.event[data-key="${CSS.escape(key)}"]`)) el.classList.add('open');
  renderEvent();
}

function closeEvent() {
  state.cal.openKey = null;
  document.body.classList.remove('reading');
  for (const el of $('agenda').querySelectorAll('.event.open')) el.classList.remove('open');
  renderEvent();
}

function whenText(e) {
  const dfmt = { weekday: 'long', month: 'long', day: 'numeric' };
  const tfmt = { hour: 'numeric', minute: '2-digit' };
  const d = (ms) => new Date(ms).toLocaleDateString([], dfmt);
  const t = (ms) => new Date(ms).toLocaleTimeString([], tfmt);
  if (e.allDay) {
    const lastDay = addDays(e.end, -1);
    return lastDay > e.start ? `${d(e.start)} – ${d(lastDay)} (all day)` : `${d(e.start)} (all day)`;
  }
  if (startOfDay(e.start) === startOfDay(e.end - 1)) return `${d(e.start)}, ${t(e.start)} – ${t(e.end)}`;
  return `${d(e.start)}, ${t(e.start)} – ${d(e.end)}, ${t(e.end)}`;
}

function renderEvent() {
  if (state.view !== 'calendar') return;
  const e = state.cal.openKey && findEvent(state.cal.openKey);
  if (!e) {
    $('event').replaceChildren(h('div', { class: 'reader-empty' },
      h('img', { src: 'icons/icon-192.png', alt: '' }),
      h('p', {}, 'Pick an event to see the details.')));
    return;
  }
  const acc = accountById(e.account);
  const clashes = (allEvents().find((x) => x.key === e.key)?.clashes || []).map(findEvent).filter(Boolean);
  const meta = h('div', { class: 'reader-meta' },
    'When', h('div', {}, h('b', {}, whenText(e))),
    e.location ? ['Where', h('div', {}, e.location)] : null,
    e.organizer ? ['Organizer', h('div', {}, e.organizer)] : null,
    'Calendar', h('div', {}, h('span', { class: 'chip' }, h('span', { class: 'dot', style: { background: colorOf(e.account) } }),
      `${PROVIDER_NAME[acc.provider]} · ${e.calendar && e.calendar !== acc.email ? `${e.calendar} · ` : ''}${acc.email}`)),
    e.tentative ? ['Status', h('div', {}, 'You haven\'t accepted this yet')] : null);
  const actions = h('div', { class: 'reader-actions' },
    h('button', { class: 'btn back', onclick: closeEvent, html: `${ICON.back}Back` }),
    e.joinUrl ? h('a', { class: 'btn primary', href: e.joinUrl, target: '_blank', rel: 'noopener noreferrer' }, 'Join call') : null,
    e.link ? h('a', { class: `btn${e.joinUrl ? '' : ' primary'}`, href: e.link, target: '_blank', rel: 'noopener noreferrer', html: `${ICON.external}Open in ${acc.provider === 'gmail' ? 'Google Calendar' : 'Outlook'}` }) : null);
  const extra = h('div', { class: 'event-body' },
    clashes.length ? h('div', { class: 'clash-box' },
      h('b', {}, 'Overlaps with'),
      clashes.map((c) => h('button', { class: 'clash-link', onclick: () => openEvent(c.key) },
        h('span', { class: 'dot', style: { background: colorOf(c.account) } }),
        `${c.title} · ${new Date(c.start).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · ${accountById(c.account)?.email || ''}`))) : null,
    e.description ? h('div', { class: 'event-desc' }, e.description) : h('p', { class: 'reader-note' }, 'No description.'));
  $('event').replaceChildren(h('div', { class: 'reader-head' }, h('h2', {}, e.title), meta, actions), extra);
}

/** A short "Up next" list for the Mail sidebar. */
function upNext() {
  const now = Date.now();
  const soon = allEvents()
    .filter((e) => !state.cal.hidden.has(e.account) && e.end > now && e.start < addDays(startOfDay(now), 2))
    .sort((a, b) => (a.allDay - b.allDay) || a.start - b.start)
    .slice(0, 4);
  if (!soon.length) return null;
  return h('div', { class: 'upnext' },
    h('div', { class: 'upnext-head' }, h('span', {}, 'Up next'), h('button', { onclick: () => switchView('calendar') }, 'Calendar')),
    soon.map((e) => h('button', { class: 'upnext-row', onclick: () => { switchView('calendar'); openEvent(e.key); } },
      h('span', { class: 'dot', style: { background: colorOf(e.account) } }),
      h('span', { class: 'label' }, e.title),
      h('span', { class: 'count' }, e.allDay ? 'All day' : `${startOfDay(e.start) === startOfDay(now) ? '' : 'Tmrw '}${new Date(e.start).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`))));
}

// ---------- settings / setup ----------

function openSettings() {
  if (state.view !== 'settings') state.lastView = state.view;
  state.view = 'settings';
  document.body.classList.remove('nav-open', 'reading');
  render();
}

function closeSettings() {
  state.view = state.lastView || 'inbox';
  render();
  if (!state.lastRefresh) refreshAll();
}

function copyBox(text) {
  const btn = h('button', { class: 'btn', onclick: async () => {
    try { await navigator.clipboard.writeText(text); btn.textContent = 'Copied'; } catch { btn.textContent = 'Select and copy'; }
    setTimeout(() => { btn.textContent = 'Copy'; }, 1500);
  } }, 'Copy');
  return h('div', { class: 'copy' }, h('code', {}, text), btn);
}

function clientCard({ provider, title, idLabel, placeholder, pattern, steps, note }) {
  const key = provider === 'gmail' ? 'googleClientId' : 'microsoftClientId';
  const input = h('input', { class: 'field mono', placeholder, value: state.config[key] || '', spellcheck: 'false', 'aria-label': idLabel });
  const err = h('p', { class: 'nav-status error', hidden: true });
  const save = () => {
    const v = input.value.trim();
    if (v && !pattern.test(v)) { err.textContent = `That doesn't look like ${idLabel.toLowerCase()}.`; err.hidden = false; return false; }
    err.hidden = true;
    state.config[key] = v;
    saveConfig();
    return true;
  };
  const has = !!state.config[key];
  return h('div', { class: 'card' },
    h('h2', {}, title),
    note ? h('p', {}, note) : null,
    h('div', { class: 'card-row' },
      input,
      h('button', { class: 'btn', onclick: () => { if (save()) renderSettings(); } }, 'Save'),
      h('button', { class: 'btn primary', onclick: () => { if (save() && state.config[key]) addAccount(provider); else if (!state.config[key]) { err.textContent = `Paste your ${idLabel.toLowerCase()} first.`; err.hidden = false; } } },
        `Add ${PROVIDER_NAME[provider]} account`)),
    err,
    h('details', { open: !has || null }, h('summary', {}, has ? 'Setup steps' : 'How to get one (about 5 minutes, free)'), h('ol', { class: 'steps' }, steps)));
}

function step(...parts) { return h('li', {}, ...parts); }

function renderSettings() {
  const uri = auth.redirectUri();
  const origin = location.origin;
  const accounts = state.config.accounts;
  const inner = h('div', { class: 'setup-inner' },
    h('h1', {}, accounts.length ? 'Accounts and setup' : 'Welcome to Prism Pane'),
    h('p', { class: 'lede' }, 'One place for all your inboxes and calendars, with mail split by the address it was sent to. Connect your own Gmail and Outlook apps once, then add as many accounts as you like.'),
    accounts.length ? h('div', { class: 'card' },
      h('h2', {}, 'Your accounts'),
      h('div', { class: 'accounts' }, accounts.map((a) => {
        const d = dataOf(a.id);
        return h('div', { class: 'account-row' },
          h('span', { class: 'dot', style: { background: a.color } }),
          h('span', { class: 'label' }, a.email, h('small', {}, `${PROVIDER_NAME[a.provider]}${d.status === 'reconnect' ? ' · signed out' : auth.loadToken(a.id) ? ' · signed in' : ''}`)),
          h('button', { class: 'btn', onclick: () => reconnectAccount(a) }, 'Sign in again'),
          h('button', { class: 'btn', onclick: () => removeAccount(a) }, 'Remove'));
      })),
      h('div', { class: 'card-row' },
        h('label', {}, 'Messages to load per account ',
          h('select', { class: 'field', style: { minWidth: '90px', flex: 'none' }, onchange: (e) => { state.config.perAccount = Number(e.target.value); saveConfig(); state.lastRefresh = 0; } },
            [50, 100, 200, 300].map((n) => h('option', { value: n, selected: (state.config.perAccount || 100) === n || null }, n)))),
        h('span', { class: 'spacer', style: { flex: 1 } }),
        h('button', { class: 'btn primary', onclick: closeSettings }, 'Go to inbox'))) : null,
    h('div', { class: 'card' },
      h('h2', {}, 'Your Prism Pane address'),
      h('p', {}, 'Both setups below ask for this. Paste it exactly, including the slash at the end.'),
      copyBox(uri)),
    clientCard({
      provider: 'gmail', title: 'Gmail', idLabel: 'A Google client ID', placeholder: '1234567890-abc.apps.googleusercontent.com', pattern: GOOGLE_ID_RE,
      note: 'Works with personal Gmail and Google Workspace. Google only lets browser apps stay signed in for an hour, so Gmail asks for a one-click reconnect after that.',
      steps: [
        step('Open ', h('a', { href: 'https://console.cloud.google.com/projectcreate', target: '_blank', rel: 'noopener' }, 'Google Cloud Console'), ' and create a project (any name, for example "Prism Pane").'),
        step('Turn on the ', h('a', { href: 'https://console.cloud.google.com/apis/library/gmail.googleapis.com', target: '_blank', rel: 'noopener' }, 'Gmail API'), ' and the ', h('a', { href: 'https://console.cloud.google.com/apis/library/calendar-json.googleapis.com', target: '_blank', rel: 'noopener' }, 'Google Calendar API'), ' for that project.'),
        step('Open ', h('a', { href: 'https://console.cloud.google.com/auth/overview', target: '_blank', rel: 'noopener' }, 'Google Auth Platform'), ' and click Get started. Give it a name and your email. For Audience pick ', h('b', {}, 'External'), ' (or Internal if every account you\'ll add is in your own Workspace).'),
        step('Under ', h('b', {}, 'Audience'), ', add each Gmail address you\'ll use as a ', h('b', {}, 'test user'), '. Leaving the app in Testing is fine: it\'s only for you.'),
        step('Under ', h('b', {}, 'Clients'), ', create a client of type ', h('b', {}, 'Web application'), '. Add ', h('code', {}, origin), ' to Authorized JavaScript origins and ', h('code', {}, uri), ' to Authorized redirect URIs.'),
        step('Copy the Client ID into the box above and click Add Gmail account. Google will say it hasn\'t verified the app; that\'s expected for your own app. Click Continue and tick both boxes (read email, see calendars).'),
      ],
    }),
    clientCard({
      provider: 'outlook', title: 'Outlook', idLabel: 'A Microsoft application (client) ID', placeholder: '00000000-0000-0000-0000-000000000000', pattern: MS_ID_RE,
      note: 'Works with Outlook.com, Hotmail and Live addresses, and with Microsoft 365 work mail. Outlook stays signed in for about a day.',
      steps: [
        step('Open ', h('a', { href: 'https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade', target: '_blank', rel: 'noopener' }, 'App registrations'), ' in the Microsoft Entra admin center and click New registration. Any Microsoft account with a directory works, such as a Microsoft 365 business account or a free Azure account.'),
        step('Name it "Prism Pane". For Supported account types pick ', h('b', {}, 'Accounts in any organizational directory and personal Microsoft accounts'), '.'),
        step('Under Redirect URI choose ', h('b', {}, 'Single-page application (SPA)'), ' and paste ', h('code', {}, uri), '. Click Register.'),
        step('Copy the ', h('b', {}, 'Application (client) ID'), ' from the overview page into the box above and click Add Outlook account. Approve the "read your mail" and "read your calendars" request when you sign in.'),
      ],
    }),
    h('div', { class: 'card privacy' },
      h('h2', {}, 'What Prism Pane keeps'),
      h('ul', {},
        h('li', {}, 'Mail and calendar events are read straight from Google and Microsoft into this page and held in memory only. There is no Prism server.'),
        h('li', {}, 'Sign-ins are kept in this tab\'s session storage and disappear when you close the window.'),
        h('li', {}, 'This browser remembers your client IDs and the list of accounts to show. Nothing else.'),
        h('li', {}, 'Access is read-only: Prism Pane can\'t send, delete or change mail or events.')),
      h('div', { class: 'card-row' },
        h('button', { class: 'btn', onclick: forgetEverything }, 'Forget everything on this browser'))));
  $('setup').replaceChildren(inner);
}

function removeAccount(acc) {
  state.config.accounts = state.config.accounts.filter((a) => a.id !== acc.id);
  saveConfig();
  auth.dropToken(acc.id);
  state.data.delete(acc.id);
  state.gmailCache.delete(acc.id);
  if (state.selection.account === acc.id) state.selection = {};
  render();
}

function forgetEverything() {
  try { localStorage.removeItem(CONFIG_KEY); } catch { /* ignore */ }
  for (const k of Object.keys(sessionStorage)) if (k.startsWith('pp.')) sessionStorage.removeItem(k);
  state.config = loadConfig();
  state.data.clear();
  state.gmailCache.clear();
  state.bodies.clear();
  state.selection = {};
  render();
}

// ---------- wiring ----------

function wire() {
  let t;
  $('search').addEventListener('input', (e) => {
    clearTimeout(t);
    t = setTimeout(() => {
      state.search = e.target.value; state.shown = PAGE;
      if (state.view === 'calendar') renderAgenda(); else renderList();
    }, 120);
  });
  $('unread-only').addEventListener('change', (e) => { state.unreadOnly = e.target.checked; state.shown = PAGE; renderList(); });
  $('refresh').addEventListener('click', () => {
    if (state.view === 'settings') closeSettings();
    else if (state.view === 'calendar' && !state.refreshing) loadCalendars();
    else refreshAll();
  });
  for (const b of document.querySelectorAll('[data-tab]')) b.addEventListener('click', () => switchView(b.dataset.tab));
  $('settings').addEventListener('click', () => (state.view === 'settings' && state.config.accounts.length ? closeSettings() : openSettings()));
  $('menu').addEventListener('click', () => document.body.classList.toggle('nav-open'));
  document.addEventListener('keydown', (e) => {
    if (e.target.matches('input, select, textarea')) {
      if (e.key === 'Escape') e.target.blur();
      return;
    }
    if (e.key === 'Escape') { closeReader(); closeEvent(); document.body.classList.remove('nav-open'); }
    if (e.key === '/') { e.preventDefault(); $('search').focus(); }
    if (e.key === 'j' || e.key === 'k') {
      const keys = [...$('list').querySelectorAll('.msg')].map((el) => el.dataset.key);
      const i = keys.indexOf(state.openKey);
      const next = keys[e.key === 'j' ? Math.min(keys.length - 1, i + 1) : Math.max(0, i - 1)];
      if (next) { openMessage(next); $('list').querySelector(`.msg[data-key="${CSS.escape(next)}"]`)?.scrollIntoView({ block: 'nearest' }); }
    }
  });
  setInterval(() => {
    if (!document.hidden && state.view !== 'settings' && Date.now() - state.lastRefresh >= REFRESH_MS - 1000) refreshAll();
  }, 15_000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.view !== 'settings' && state.lastRefresh && Date.now() - state.lastRefresh > 60_000) refreshAll();
  });
}

async function main() {
  wire();
  if (state.demo) {
    const demo = await import('./demo.js');
    state.config = demo.demoConfig();
    for (const [id, d] of demo.demoData()) state.data.set(id, d);
    for (const acc of state.config.accounts) {
      const d = state.data.get(acc.id);
      assignAliases({ provider: acc.provider, email: acc.email, known: d.known }, [...d.messages.values()]);
    }
    for (const [id, d] of demo.demoEvents()) state.cal.data.set(id, d);
    state.cal.loadedAt = Date.now();
    state.lastRefresh = Date.now();
    state.view = new URLSearchParams(location.search).get('view') === 'calendar' ? 'calendar' : 'inbox';
    render();
    return;
  }
  await finishSignIn();
  render();
  if (state.view !== 'settings') refreshAll();
}

main();
