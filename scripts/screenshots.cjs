// Renders the store images from store/mock/ (dummy Acme data only) into
// store/assets/. Needs Playwright with Chromium:  node scripts/screenshots.cjs
const { chromium } = require('playwright');
const path = require('path');

const root = path.resolve(__dirname, '..');
const file = (rel, q = '') => 'file://' + path.join(root, rel) + q;
const out = (name) => path.join(root, 'store/assets', name);
const CLOCK = new Date('2026-03-10T10:45:00');

// Options page talks to the service worker; stand in for it.
const optionsStub = () => {
  window.chrome = { runtime: { lastError: null, sendMessage(msg, cb) {
    setTimeout(() => cb({ ok: true, data: { clientId: '', redirectUri: 'https://abcdefghijklmnopabcdefghijklmnop.chromiumapp.org/' } }), 10);
  } } };
};

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  await page.clock.setFixedTime(CLOCK);

  async function load(q) {
    await page.goto(file('store/mock/mock.html', q));
    await page.waitForTimeout(1500);
  }
  const row = (text) => page.locator('#ai-nav [role="link"]', { hasText: text }).first();

  // 1. Aliases in the left menu, one domain expanded.
  await load();
  await page.locator('#ai-nav .ai-caret').first().click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: out('screenshot-1-aliases.png') });

  // 2. One address as its own inbox.
  await row('orders').click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: out('screenshot-2-alias-inbox.png') });

  // 3. A whole domain, dark theme.
  await load('?dark=1');
  await row('acmeshop.example').click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: out('screenshot-3-domain-dark.png') });

  // 4. Setup guide (the options page).
  const opt = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  await opt.addInitScript(optionsStub);
  await opt.goto(file('src/options.html'));
  await opt.waitForTimeout(500);
  await opt.screenshot({ path: out('screenshot-4-setup.png') });

  // Promo tiles: small (Chrome and Edge) and marquee (Chrome).
  for (const [w, h, name, size] of [[440, 280, 'promo-small-440x280.png', 11], [1400, 560, 'promo-marquee-1400x560.png', 26]]) {
    const p = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
    await p.goto(file('store/mock/promo.html'));
    await p.addStyleTag({ content: `body { font-size: ${size}px; }` });
    await p.waitForTimeout(300);
    await p.screenshot({ path: out(name) });
  }

  await browser.close();
})();
