// Makes the 12 plain pictures in docs/screenshots from the built pages, 390x844 and 1280x900 at 2x:
// / before and after the run, live and recorded, the full recorded page, and /judges after the Horizon check.
// Needs both servers first: `npm run demo` (live, port 8787) and `npm run demo:recorded` (port 4173).
// Pass `live` or `recorded` to retake only those.
// The live runs send real transactions to Stellar testnet (14 per press). /judges reads the real Horizon.
const { chromium } = require('playwright');
const OUT = require('path').join(__dirname, '..', 'docs', 'screenshots') + '/';
const MODES = { live: 'http://127.0.0.1:8787/', recorded: 'http://127.0.0.1:4173/' };
(async () => {
  const b = await chromium.launch(process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY, bypass: '127.0.0.1' } } : {});
  const open = (w, h) => b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2, reducedMotion: 'no-preference' });
  // One size after the other for each server: a live server runs one replay at a time.
  await Promise.all(Object.entries(MODES).filter(([m]) => !process.argv[2] || process.argv[2] === m).map(async ([mode, url]) => {
    for (const [w, h] of [[390, 844], [1280, 900]]) {
      const tag = mode === 'live' ? 'live-' : '';
      const page = await open(w, h);
      await page.goto(url, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => !document.getElementById('run').disabled, null, { timeout: 30000 });
      const real = await page.evaluate(() => document.querySelector('meta[name=pawl-server]')?.getAttribute('content'));
      if ((mode === 'live') !== (real !== 'none')) throw new Error(`${mode} page reports server "${real}"`);
      await page.waitForTimeout(800); // the bars settle
      await page.screenshot({ path: `${OUT}${w}-${tag}before.png` });
      await page.click('#run');
      await page.waitForFunction(() => /^7 drain attempts/.test(document.getElementById('proof-line').textContent || '') && !document.getElementById('run').disabled, null, { timeout: 120000 });
      await page.waitForTimeout(1500);
      await page.screenshot({ path: `${OUT}${w}-${tag}after.png` });
      if (mode === 'recorded') {
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' })); // the sticky nav belongs at the top
        await page.waitForTimeout(300);
        await page.screenshot({ path: `${OUT}${w}-full.png`, fullPage: true });
        await page.goto(`${url}judges.html`, { waitUntil: 'networkidle' });
        await page.click('[data-hz-run]');
        await page.waitForFunction(() => document.getElementById('horizon').dataset.state === 'pass', null, { timeout: 60000 });
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await page.waitForTimeout(700);
        await page.screenshot({ path: `${OUT}${w}-judges.png`, fullPage: w === 390 });
      }
      await page.close();
    }
  }));
  await b.close();
})();
