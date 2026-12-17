// Makes the 20 plain pictures in docs/screenshots from the built page:
// 390x844 and 1280x900 at 2x, light and dark, before and after the run, live and recorded.
// Needs both servers first: `npm run demo` (live, port 8787) and `npm run demo:recorded` (port 4173).
// The live runs send real transactions to Stellar testnet (14 per press).
const { chromium } = require('playwright');
const OUT = require('path').join(__dirname, '..', 'docs', 'screenshots') + '/';
const MODES = { live: 'http://127.0.0.1:8787/', recorded: 'http://127.0.0.1:4173/' };
(async () => {
  const b = await chromium.launch();
  for (const [mode, url] of Object.entries(MODES)) {
    for (const [w, h] of [[390, 844], [1280, 900]]) {
      for (const theme of ['light', 'dark']) {
        const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: theme, reducedMotion: 'no-preference' });
        await ctx.addInitScript((t) => { try { localStorage.setItem('pawl-theme', t); } catch { /* ignore */ } }, theme);
        const page = await ctx.newPage();
        await page.goto(url);
        await page.waitForFunction(() => !document.getElementById('run').disabled, null, { timeout: 30000 });
        const real = await page.evaluate(() => document.querySelector('meta[name=pawl-server]')?.getAttribute('content'));
        if ((mode === 'live') !== (real !== 'none')) throw new Error(`${mode} page reports server "${real}"`);
        await page.waitForTimeout(2600); // the chart finishes drawing
        const tag = mode === 'live' ? '' : '-recorded';
        await page.screenshot({ path: `${OUT}${w}-${theme}${tag}-before.png` });
        await page.click('#run');
        await page.waitForFunction(() => /^7 drain attempts/.test(document.getElementById('proof-line').textContent || '') && !document.getElementById('run').disabled, null, { timeout: 120000 });
        await page.waitForTimeout(1500); // the page scrolls to Live proof and settles
        await page.screenshot({ path: `${OUT}${w}-${theme}${tag}-after.png` });
        if (mode === 'recorded') await page.screenshot({ path: `${OUT}${w}-${theme}-recorded-full.png`, fullPage: true });
        await ctx.close();
      }
    }
  }
  await b.close();
})();
