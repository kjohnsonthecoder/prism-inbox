// Content script: draws the alias panel inside Gmail. Clicking a row runs a
// Gmail search for that address, so you stay in Gmail's own message list.
(() => {
  const EMAIL_RE = /[A-Z0-9._%+'-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
  const expanded = new Set();
  let state = { status: 'idle', data: null, error: null };

  // Best effort: Workspace accounts with a custom mail title or a branded
  // account button may not expose the address. The panel still works without
  // it; the background then uses whichever account the user signs in with.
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

  function go(query) {
    location.hash = query ? `#search/${encodeURIComponent(query)}` : '#inbox';
  }

  function activeQuery() {
    const h = decodeURIComponent(location.hash.replace(/\+/g, ' '));
    return h.startsWith('#search/') ? h.slice(8) : null;
  }

  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    for (const c of children) if (c != null) node.append(c);
    return node;
  }

  function row({ label, title, unread, count, query, indent, toggle, open }) {
    const active = query ? activeQuery() === query : !activeQuery() && /^#inbox/.test(location.hash || '#inbox');
    const hint = count != null ? ` (${unread || 0} unread in inbox, ${count} recent messages scanned)` : '';
    const r = el('div', { className: `ai-row${indent ? ' ai-indent' : ''}${active ? ' ai-active' : ''}`, title: (title || label) + hint });
    if (toggle) {
      r.append(el('button', {
        className: 'ai-caret', textContent: open ? '▾' : '▸',
        ariaLabel: open ? 'Collapse' : 'Expand',
        onclick: (e) => { e.stopPropagation(); toggle(); },
      }));
    } else if (!indent) {
      r.append(el('span', { className: 'ai-caret-spacer' }));
    }
    r.append(el('span', { className: 'ai-label', textContent: label }));
    if (unread) r.append(el('span', { className: 'ai-unread', textContent: unread }));
    else if (count != null) r.append(el('span', { className: 'ai-count', textContent: count }));
    r.onclick = () => { go(query); render(); };
    return r;
  }

  function render() {
    const panel = document.getElementById('ai-panel');
    if (!panel) return;
    const body = panel.querySelector('.ai-body');
    body.replaceChildren();

    body.append(row({ label: 'All inbox', query: null }));

    if (state.status === 'loading') body.append(el('div', { className: 'ai-note', textContent: 'Reading your recent mail…' }));
    if (state.error) body.append(el('div', { className: 'ai-note ai-error', textContent: state.error }));
    if (state.status === 'idle' && !state.data) {
      body.append(el('div', { className: 'ai-note', textContent: 'Click Scan to find the addresses your mail is sent to.' }));
    }

    for (const g of state.data?.groups || []) {
      const single = g.aliases.length === 1;
      const open = expanded.has(g.domain);
      body.append(row({
        label: single ? g.aliases[0].address : g.domain,
        unread: g.unread, count: g.count,
        query: single ? g.aliases[0].query : g.query,
        toggle: single ? null : () => { open ? expanded.delete(g.domain) : expanded.add(g.domain); render(); },
        open,
      }));
      if (open && !single) {
        for (const a of g.aliases) {
          body.append(row({ label: a.address.split('@')[0], title: a.address, unread: a.unread, count: a.count, query: a.query, indent: true }));
        }
      }
    }

    const foot = panel.querySelector('.ai-foot');
    foot.textContent = state.data
      ? `Scanned ${state.data.scanned} recent messages, ${new Date(state.data.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
      : '';
    panel.querySelector('.ai-scan').textContent = state.data ? 'Rescan' : 'Scan';
    panel.querySelector('.ai-scan').disabled = state.status === 'loading';
  }

  async function runScan() {
    const account = currentAccount();
    state = { ...state, status: 'loading', error: null };
    render();
    try {
      state = { status: 'idle', data: await send({ type: 'scan', account }), error: null };
    } catch (e) {
      state = { ...state, status: 'idle', error: e.message };
    }
    render();
  }

  async function loadCached() {
    const account = currentAccount();
    if (!account) return;
    try {
      const data = await send({ type: 'cached', account });
      if (data) { state = { ...state, data }; render(); }
    } catch { /* ignore */ }
  }

  function mount() {
    if (document.getElementById('ai-panel')) return;
    const panel = el('aside', { id: 'ai-panel', className: 'ai-hidden' },
      el('div', { className: 'ai-head' },
        el('strong', { textContent: 'Prism Inbox' }),
        el('button', { className: 'ai-scan', textContent: 'Scan', onclick: runScan }),
        el('button', { className: 'ai-close', textContent: '×', ariaLabel: 'Close', onclick: () => panel.classList.add('ai-hidden') }),
      ),
      el('div', { className: 'ai-body' }),
      el('div', { className: 'ai-foot' }),
    );
    const toggle = el('button', {
      type: 'button', id: 'ai-toggle', textContent: '◆ Prism', title: 'Prism Inbox: split by alias',
      onclick: () => { panel.classList.toggle('ai-hidden'); render(); },
    });
    document.body.append(panel, toggle);
    window.addEventListener('hashchange', render);
    render();
    loadCached();
  }

  function togglePanel(show) {
    mount();
    const panel = document.getElementById('ai-panel');
    panel.classList.toggle('ai-hidden', show === undefined ? undefined : !show);
    render();
  }

  // The toolbar icon also opens the panel, in case the in-page button is
  // covered by Gmail's layout.
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'toggle') togglePanel();
  });

  // Mount as soon as the page has a body. Don't wait for Gmail to finish
  // building its UI or to expose the account address.
  if (document.body) mount();
  else document.addEventListener('DOMContentLoaded', mount, { once: true });
  // Retry the cached scan once Gmail has put the address in the title.
  let tries = 0;
  const timer = setInterval(() => {
    if (currentAccount() || ++tries > 40) { clearInterval(timer); loadCached(); }
  }, 500);
})();
