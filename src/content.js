// Content script: puts your aliases in Gmail's left menu and shows each one
// as its own inbox, drawn over Gmail's message list. Opening a conversation
// hands off to Gmail's normal thread view; going back returns to the alias.
(() => {
  const EMAIL_RE = /[A-Z0-9._%+'-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
  const expanded = new Set();
  let scan = { status: 'idle', data: null, error: null };
  // The alias inbox being shown: { key, label, query, scope, threads, next,
  // loading, error, hidden, returnHash }
  let view = null;
  let lastNavClick = 0;
  let setup = null; // { clientId, redirectUri }
  let lastRefreshed = 0; // last successful scan or background check

  function stamp(ms) {
    if (!ms) return '';
    return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }

  // ---------- helpers ----------

  // Best effort: Workspace branding can hide the address. Without it, the
  // background uses whichever account the user signs in with.
  function currentAccount() {
    const fromTitle = document.title.match(EMAIL_RE);
    if (fromTitle) return fromTitle[0].toLowerCase();
    for (const node of document.querySelectorAll('[aria-label*="@"], [data-email]')) {
      const text = node.getAttribute('data-email') || node.getAttribute('aria-label');
      const m = text && text.match(EMAIL_RE);
      if (m && node.closest('header, [role="banner"]')) return m[0].toLowerCase();
    }
    return null;
  }

  function send(msg) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(msg, (res) => {
        if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
        res?.ok ? resolve(res.data) : reject(new Error(res?.error || 'No response'));
      });
    });
  }

  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    for (const c of children) if (c != null && c !== false) node.append(c);
    return node;
  }

  function formatDate(ms) {
    if (!ms) return '';
    const d = new Date(ms);
    const now = new Date();
    if (d.toDateString() === now.toDateString()) {
      return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    }
    if (d.getFullYear() === now.getFullYear()) {
      return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
    }
    return d.toLocaleDateString([], { year: '2-digit', month: 'numeric', day: 'numeric' });
  }

  // Follow Gmail's own theme rather than the OS setting.
  function isDarkGmail() {
    let node = document.querySelector('[role="main"]') || document.body;
    while (node) {
      const bg = getComputedStyle(node).backgroundColor;
      const m = bg.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?/);
      if (m && (m[4] === undefined || Number(m[4]) > 0.5)) {
        const [r, g, b] = [m[1], m[2], m[3]].map(Number);
        return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 < 0.45;
      }
      node = node.parentElement;
    }
    return false;
  }

  function applyTheme() {
    document.documentElement.classList.toggle('ai-dark', isDarkGmail());
  }

  // ---------- alias rows (shared by the left menu and the floating panel) ----------

  function rowDefs() {
    const defs = [];
    for (const g of scan.data?.groups || []) {
      const single = g.aliases.length === 1;
      const a0 = g.aliases[0];
      defs.push({
        key: single ? a0.address : `domain:${g.domain}`,
        label: single ? a0.address : g.domain,
        title: single ? a0.address : `Everything sent to @${g.domain}`,
        query: single ? a0.query : g.query,
        unread: g.unread, count: g.count,
        group: single ? null : g.domain,
      });
      if (!single && expanded.has(g.domain)) {
        for (const a of g.aliases) {
          defs.push({
            key: a.address, label: a.address.split('@')[0], title: a.address,
            query: a.query, unread: a.unread, count: a.count, indent: true,
          });
        }
      }
    }
    return defs;
  }

  function buildRow(def, cls) {
    const active = view && view.key === def.key;
    const r = el('div', {
      className: `${cls}${def.indent ? ' ai-indent' : ''}${active ? ' ai-active' : ''}${def.unread ? ' ai-has-unread' : ''}`,
      title: `${def.title} (${def.unread || 0} unread in inbox)`,
      role: 'link', tabIndex: 0,
    });
    if (def.group) {
      const open = expanded.has(def.group);
      r.append(el('button', {
        type: 'button', className: 'ai-caret', textContent: open ? '▾' : '▸',
        ariaLabel: open ? 'Collapse' : 'Expand',
        onclick: (e) => {
          e.stopPropagation();
          open ? expanded.delete(def.group) : expanded.add(def.group);
          renderAll();
        },
      }));
    } else {
      r.append(el('span', { className: 'ai-caret-spacer' }));
    }
    r.append(el('span', { className: 'ai-label', textContent: def.label }));
    if (def.unread) r.append(el('span', { className: 'ai-unread', textContent: def.unread }));
    const open = () => openView(def);
    r.onclick = open;
    r.onkeydown = (e) => { if (e.key === 'Enter') open(); };
    return r;
  }

  function setupForm() {
    const input = el('input', {
      className: 'ai-input', type: 'text', placeholder: '1234-abc.apps.googleusercontent.com',
      spellcheck: false, autocomplete: 'off',
    });
    const msg = el('div', { className: 'ai-error' });
    const save = async () => {
      try {
        setup = { ...setup, clientId: await send({ type: 'setClientId', clientId: input.value }) };
        runScan();
      } catch (e) { msg.textContent = e.message; }
    };
    input.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') save(); };
    const uri = setup?.redirectUri || '';
    return el('div', { className: 'ai-setup' },
      el('div', { textContent: 'Paste your Google OAuth client ID to sign in. It is saved in this browser and kept through updates.' }),
      el('button', {
        type: 'button', className: 'ai-copy ai-guide', textContent: 'Don\'t have one? Step-by-step setup',
        onclick: () => send({ type: 'openOptions' }).catch(() => {}),
      }),
      input,
      el('button', { type: 'button', className: 'ai-btn', textContent: 'Save and scan', onclick: save }),
      msg,
      uri && el('div', { className: 'ai-setup-uri' },
        el('span', { textContent: 'Redirect URI for your client: ' }),
        el('code', { textContent: uri }),
        el('button', {
          type: 'button', className: 'ai-copy', textContent: 'Copy',
          onclick: (e) => { navigator.clipboard?.writeText(uri); e.target.textContent = 'Copied'; },
        })),
    );
  }

  function statusNotes() {
    const notes = [];
    if (scan.status === 'loading') notes.push(el('div', { className: 'ai-note', textContent: 'Finding your aliases…' }));
    if (scan.error === 'NO_CLIENT_ID') notes.push(setupForm());
    else if (scan.error) notes.push(el('div', { className: 'ai-note ai-error', textContent: scan.error }));
    if (setup && !setup.clientId && !scan.error && scan.status === 'idle') notes.push(setupForm());
    else if (scan.status === 'idle' && !scan.data && !scan.error) {
      notes.push(el('div', { className: 'ai-note', textContent: 'Scan to find the addresses your mail is sent to.' }));
    }
    return notes;
  }

  // ---------- left menu section ----------

  // Gmail has several navigation regions (the app rail's "Mail" button also
  // links to #inbox), so pick the Inbox link that sits closest to the Sent
  // (or Starred/Drafts) link: those two share the folder list as a parent.
  function visibleLinks(name) {
    return [...document.querySelectorAll(`a[href$="#${name}"]`)].filter((a) => a.offsetParent !== null);
  }

  function depth(node) {
    let d = 0;
    while (node) { d++; node = node.parentElement; }
    return d;
  }

  function commonAncestor(a, b) {
    let node = a;
    while (node && !node.contains(b)) node = node.parentElement;
    return node;
  }

  function folderPair() {
    const others = ['sent', 'starred', 'drafts', 'snoozed'].flatMap(visibleLinks);
    let best = null;
    for (const inbox of visibleLinks('inbox')) {
      for (const other of others) {
        const anc = commonAncestor(inbox, other);
        const d = anc ? depth(anc) : 0;
        if (!best || d > best.d) best = { inbox, other, d };
      }
    }
    return best;
  }

  function inboxLink() {
    return folderPair()?.inbox || null;
  }

  function findInboxRow() {
    const pair = folderPair();
    if (!pair) return null;
    let node = pair.inbox;
    while (node.parentElement && !node.parentElement.contains(pair.other)) node = node.parentElement;
    return node.parentElement && node.parentElement !== document.body ? node : null;
  }

  function mountNav() {
    let section = document.getElementById('ai-nav');
    if (section?.isConnected && section.previousElementSibling?.contains(inboxLink())) return true;
    const inboxRow = findInboxRow();
    if (!inboxRow) return false;
    if (!section) section = el('div', { id: 'ai-nav' });
    inboxRow.after(section);
    document.documentElement.classList.add('ai-has-nav');
    renderNav();
    return true;
  }

  function renderNav() {
    const section = document.getElementById('ai-nav');
    if (!section) return;
    const scanBtn = el('button', {
      type: 'button', className: 'ai-nav-scan',
      textContent: scan.status === 'loading' ? '…' : '⟳',
      title: scan.data ? 'Rescan aliases' : 'Scan for aliases',
      disabled: scan.status === 'loading',
      onclick: (e) => { e.stopPropagation(); runScan(); },
    });
    section.replaceChildren(
      el('div', { className: 'ai-nav-head' }, el('span', { textContent: 'Aliases' }), scanBtn),
      ...(lastRefreshed ? [el('div', {
        className: 'ai-stamp', textContent: `Last refreshed ${stamp(lastRefreshed)}`,
        title: new Date(lastRefreshed).toLocaleString(),
      })] : []),
      ...rowDefs().map((d) => buildRow(d, 'ai-nav-row')),
      ...statusNotes(),
    );
  }

  // ---------- floating panel (fallback when the menu can't be found) ----------

  function mountPanel() {
    if (document.getElementById('ai-panel')) return;
    const panel = el('aside', { id: 'ai-panel', className: 'ai-hidden' },
      el('div', { className: 'ai-head' },
        el('strong', { textContent: 'Prism Inbox' }),
        el('button', { type: 'button', className: 'ai-scan', textContent: 'Scan', onclick: runScan }),
        el('button', { type: 'button', className: 'ai-close', textContent: '×', ariaLabel: 'Close', onclick: () => panel.classList.add('ai-hidden') }),
      ),
      el('div', { className: 'ai-body' }),
      el('div', { className: 'ai-foot' }),
    );
    const toggle = el('button', {
      type: 'button', id: 'ai-toggle', textContent: '◆ Prism', title: 'Prism Inbox',
      onclick: () => { panel.classList.toggle('ai-hidden'); renderPanel(); },
    });
    document.body.append(panel, toggle);
  }

  function renderPanel() {
    const panel = document.getElementById('ai-panel');
    if (!panel) return;
    panel.querySelector('.ai-body').replaceChildren(
      ...rowDefs().map((d) => buildRow(d, 'ai-row')),
      ...statusNotes(),
    );
    panel.querySelector('.ai-foot').textContent = lastRefreshed ? `Last refreshed ${stamp(lastRefreshed)}` : '';
    const btn = panel.querySelector('.ai-scan');
    btn.textContent = scan.data ? 'Rescan' : 'Scan';
    btn.disabled = scan.status === 'loading';
  }

  // ---------- alias inbox view ----------

  function mainRect() {
    const main = document.querySelector('[role="main"]');
    const r = main?.getBoundingClientRect();
    if (r && r.width > 200 && r.height > 200) return r;
    return { left: 256, top: 64, width: window.innerWidth - 272, height: window.innerHeight - 80 };
  }

  function positionView() {
    const box = document.getElementById('ai-view');
    if (!box || box.hidden) return;
    const r = mainRect();
    Object.assign(box.style, {
      left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`,
    });
  }

  async function loadThreads(append, force) {
    if (!view) return;
    const v = view;
    v.loading = true; v.error = null;
    renderView();
    try {
      const res = await send({
        type: 'list', account: currentAccount(), query: v.query, scope: v.scope,
        pageToken: append ? v.next : undefined, force: !!force,
      });
      if (view !== v) return;
      v.threads = append ? [...v.threads, ...res.threads] : res.threads;
      v.next = res.nextPageToken;
      v.loadedAt = Date.now();
    } catch (e) {
      if (view === v) v.error = e.message;
    }
    if (view === v) { v.loading = false; renderView(); }
  }

  let ignoreHash = false;

  function openView(def) {
    // Older versions put a search query in the URL; move back to the inbox so
    // the search bar stays empty while an alias is shown.
    if (location.hash.startsWith('#search/')) {
      ignoreHash = true;
      location.hash = '#inbox';
    }
    view = { key: def.key, label: def.title || def.label, query: def.query, scope: 'inbox', threads: [], next: null, hidden: false };
    renderAll();
    loadThreads(false);
  }

  function closeView() {
    view = null;
    renderAll();
  }

  function openThread(id) {
    view.hidden = true;
    view.returnHash = location.hash || '#inbox';
    renderAll();
    location.hash = `#all/${id}`;
  }

  function renderView() {
    let box = document.getElementById('ai-view');
    if (!view) { if (box) box.hidden = true; return; }
    if (!box) {
      box = el('section', { id: 'ai-view' });
      document.body.append(box);
    }
    box.hidden = !!view.hidden;
    if (view.hidden) return;

    const tab = (scope, text) => el('button', {
      type: 'button', className: `ai-tab${view.scope === scope ? ' ai-tab-on' : ''}`, textContent: text,
      onclick: () => { if (view.scope !== scope) { view.scope = scope; view.threads = []; loadThreads(false); } },
    });

    const list = el('div', { className: 'ai-list', role: 'list' });
    for (const t of view.threads) {
      const sender = t.senders.length > 2 ? `${t.senders[0]} … ${t.senders[t.senders.length - 1]}` : t.senders.join(', ');
      list.append(el('div', {
        className: `ai-thread${t.unread ? ' ai-thread-unread' : ''}`, role: 'listitem', tabIndex: 0,
        onclick: () => openThread(t.id),
        onkeydown: (e) => { if (e.key === 'Enter') openThread(t.id); },
      },
        el('span', { className: 'ai-t-from', textContent: sender },
          t.count > 1 ? el('span', { className: 'ai-t-n', textContent: ` ${t.count}` }) : null),
        el('span', { className: 'ai-t-body' },
          el('span', { className: 'ai-t-subj', textContent: t.subject }),
          el('span', { className: 'ai-t-snip', textContent: t.snippet ? ` - ${t.snippet}` : '' })),
        el('span', { className: 'ai-t-date', textContent: formatDate(t.date) }),
      ));
    }
    if (!view.loading && !view.error && view.threads.length === 0) {
      list.append(el('div', { className: 'ai-empty', textContent: view.scope === 'inbox' ? 'Nothing in the inbox for this address.' : 'No mail for this address.' }));
    }
    if (view.loading) list.append(el('div', { className: 'ai-empty', textContent: 'Loading…' }));
    if (view.error) list.append(el('div', { className: 'ai-empty ai-error', textContent: view.error }));
    if (view.next && !view.loading) {
      list.append(el('button', { type: 'button', className: 'ai-more', textContent: 'Load more', onclick: () => loadThreads(true) }));
    }

    box.replaceChildren(
      el('div', { className: 'ai-view-head' },
        el('button', { type: 'button', className: 'ai-view-close', textContent: '←', title: 'Back to Gmail', onclick: closeView }),
        el('div', { className: 'ai-view-title', textContent: view.label }),
        el('div', { className: 'ai-tabs' }, tab('inbox', 'Inbox'), tab('all', 'All mail')),
        view.loadedAt ? el('span', { className: 'ai-view-stamp', textContent: `Last refreshed ${stamp(view.loadedAt)}` }) : null,
        el('button', { type: 'button', className: 'ai-view-refresh', textContent: '⟳', title: 'Refresh', onclick: () => loadThreads(false, true) }),
      ),
      list,
    );
    positionView();
  }

  // ---------- scan ----------

  async function runScan() {
    scan = { ...scan, status: 'loading', error: null };
    renderAll();
    try {
      scan = { status: 'idle', data: await send({ type: 'scan', account: currentAccount() }), error: null };
      lastRefreshed = Date.now();
    } catch (e) {
      scan = { ...scan, status: 'idle', error: e.message };
    }
    renderAll();
  }

  async function loadCached() {
    const account = currentAccount();
    if (!account) return;
    try {
      const data = await send({ type: 'cached', account });
      if (data) { scan = { ...scan, data }; lastRefreshed = lastRefreshed || data.at; renderAll(); }
    } catch { /* ignore */ }
  }

  function renderAll() {
    renderNav();
    renderPanel();
    renderView();
  }

  // ---------- wiring ----------

  // Clicks in Gmail's own menu (Inbox, Sent, a label…) leave the alias view.
  document.addEventListener('click', (e) => {
    const t = e.target;
    if (t.closest?.('[role="navigation"]') && !t.closest('#ai-nav')) lastNavClick = Date.now();
  }, true);

  window.addEventListener('hashchange', () => {
    if (ignoreHash) { ignoreHash = false; return; }
    if (!view) return;
    const byMenu = Date.now() - lastNavClick < 1500;
    if (view.hidden && !byMenu) {
      if (/^#[a-z]+\/[A-Za-z0-9]{12,}$/.test(location.hash)) return; // still reading a thread
      if (location.hash === view.returnHash) {
        view.hidden = false; // Gmail's back arrow, "u", or browser back
        renderAll();
        loadThreads(false, true); // refresh read/unread state
        return;
      }
    }
    closeView();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && view && !view.hidden && !e.target.closest?.('input, textarea, [contenteditable="true"]')) closeView();
  });

  window.addEventListener('resize', positionView);
  setInterval(() => {
    positionView();
    const mounted = mountNav();
    // Gmail's collapsed (icon-only) menu is too narrow for addresses.
    const section = document.getElementById('ai-nav');
    const narrow = !!(mounted && section && section.parentElement.offsetWidth < 160);
    section?.classList.toggle('ai-narrow', narrow);
    document.documentElement.classList.toggle('ai-has-nav', !!mounted && !narrow);
  }, 700);
  setInterval(applyTheme, 3000);

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'toggle') {
      mountPanel();
      document.getElementById('ai-panel').classList.toggle('ai-hidden');
      renderPanel();
    }
  });

  // Keep counts, new aliases and an open alias view current without a page
  // refresh. Each check costs Gmail 2 quota units when nothing has changed.
  let syncing = false;
  async function autoSync() {
    if (syncing || !scan.data || scan.status === 'loading' || document.visibilityState !== 'visible') return;
    syncing = true;
    try {
      const res = await send({ type: 'sync', account: currentAccount() });
      lastRefreshed = Date.now();
      if (view && !view.hidden && !res?.changed) view.loadedAt = lastRefreshed; // nothing new: list is current
      renderNav(); renderPanel();
      if (view && !view.hidden && !res?.changed) renderView();
      if (res?.changed && res.data) {
        scan = { ...scan, data: res.data };
        renderAll();
        if (view && !view.hidden && !view.loading) loadThreads(false, true);
      }
    } catch { /* quiet: next tick retries */ }
    syncing = false;
  }
  setInterval(autoSync, 45_000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') autoSync(); });

  async function loadSetup() {
    try { setup = await send({ type: 'setup' }); renderAll(); } catch { /* ignore */ }
  }

  function start() {
    loadSetup();
    applyTheme();
    mountPanel();
    mountNav();
    renderAll();
    let tries = 0;
    const timer = setInterval(() => {
      if (currentAccount() || ++tries > 40) { clearInterval(timer); loadCached(); applyTheme(); }
    }, 500);
  }

  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start, { once: true });
})();
