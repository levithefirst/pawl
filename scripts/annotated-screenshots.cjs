// Makes docs/screenshots/annotated-*.png: the real recorded page at 1280 px, with numbered callouts drawn on top.
const { chromium } = require('playwright');
const OUT = require('path').join(__dirname, '..', 'docs', 'screenshots') + '/';
// Needs the recorded page served first: npm run demo:recorded (port 4173).
async function annotate(page, items) {
  await page.evaluate((items) => {
    document.querySelectorAll('.annot').forEach((e) => e.remove());
    const sx = window.scrollX, sy = window.scrollY;
    for (const it of items) {
      const el = document.querySelector(it.sel);
      if (!el) throw new Error('missing ' + it.sel);
      const r = el.getBoundingClientRect();
      const box = document.createElement('div');
      box.className = 'annot';
      Object.assign(box.style, { position: 'absolute', left: (r.left + sx - 6) + 'px', top: (r.top + sy - 6) + 'px', width: (r.width + 12) + 'px', height: (r.height + 12) + 'px', border: '3px solid #c2185b', borderRadius: '10px', zIndex: 9998, pointerEvents: 'none' });
      const tag = document.createElement('div');
      tag.className = 'annot';
      tag.textContent = it.n + '  ' + it.text;
      Object.assign(tag.style, { position: 'absolute', background: '#c2185b', color: '#fff', font: '600 15px/1.2 system-ui, sans-serif', padding: '6px 10px', borderRadius: '8px', zIndex: 9999, whiteSpace: 'nowrap' });
      document.body.appendChild(box); document.body.appendChild(tag);
      const h = tag.getBoundingClientRect().height;
      let left, top, shift = false;
      if (it.rightOf) {
        // In the empty space to the right of another element, level with this one.
        const a = document.querySelector(it.rightOf).getBoundingClientRect();
        left = a.right + sx + 24; top = r.top + sy + (r.height - h) / 2;
      } else if (it.inside) {
        // Inside the box at its right edge, where the cards and lines are empty.
        left = r.right + sx - 14; shift = true;
        top = it.inside === 'middle' ? r.top + sy + (r.height - h) / 2 : r.top + sy + 12;
      } else {
        left = it.side === 'right' ? r.right + sx - 6 : r.left + sx - 6; shift = it.side === 'right';
        top = it.below ? r.bottom + sy + 10 : r.top + sy - 40;
      }
      Object.assign(tag.style, { left: left + 'px', top: top + 'px', transform: shift ? 'translateX(-100%)' : 'none' });
    }
  }, items);
}
async function shotBetween(page, file, topSel, bottomSel, pad = 50) {
  const t = await page.locator(topSel).boundingBox();
  const b = await page.locator(bottomSel).boundingBox();
  const sy = await page.evaluate(() => window.scrollY);
  await page.screenshot({ path: OUT + file, fullPage: true, clip: { x: 0, y: t.y + sy - pad, width: 1280, height: b.y + b.height - t.y + 2 * pad } });
}
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 1000 }, deviceScaleFactor: 2, colorScheme: 'dark', reducedMotion: 'no-preference' });
  const page = await ctx.newPage();
  await page.goto('http://127.0.0.1:4173/');
  await page.waitForFunction(() => !document.getElementById('run').disabled);
  await page.waitForTimeout(2600); // the hero chart finishes drawing
  // 1. before: the button is in the hero, the pools are in Live proof right below it.
  await annotate(page, [
    { n: 1, sel: '#run', text: 'Press to replay the 7 attacks', rightOf: '#run' },
    { n: 2, sel: '#pool-plain', text: 'Ordinary pool: 1,000 XLM', below: true },
    { n: 3, sel: '#pool-pawl', text: 'Pawl pool: the same, plus the guard', below: true },
  ]);
  await shotBetween(page, 'annotated-1-before.png', '.chart-head', '.pools', 60);
  await page.evaluate(() => document.querySelectorAll('.annot').forEach((e) => e.remove()));
  await page.click('#run');
  await page.waitForFunction(() => /#100/.test(document.getElementById('pawl-log').textContent || ''));
  await page.waitForTimeout(600);
  await page.evaluate(() => {
    // Freeze the playback for the picture: stop timers by cloning the pools node.
    const p = document.querySelector('.pools'); p.replaceWith(p.cloneNode(true));
  });
  await annotate(page, [
    { n: 4, sel: '#plain-log', text: 'Lies sent: the reserve is already falling', below: true },
    { n: 5, sel: '#pawl-log', text: 'Refused in the same transaction (#100)', below: true },
  ]);
  await shotBetween(page, 'annotated-2-during.png', '.pools', '.pools', 40);
  await page.reload();
  await page.waitForFunction(() => !document.getElementById('run').disabled);
  await page.click('#run');
  await page.waitForFunction(() => /^7 drain attempts/.test(document.getElementById('proof-line').textContent || ''), null, { timeout: 30000 });
  await page.waitForTimeout(800);
  await annotate(page, [
    { n: 6, sel: '#vcard-plain', text: 'Drained to 0.0000001 XLM', inside: 'top' },
    { n: 7, sel: '#vcard-pawl', text: 'Refused 7 of 7', inside: 'top' },
    { n: 8, sel: '#proof-scope', text: 'What is out of scope, linked', inside: 'middle' },
  ]);
  await shotBetween(page, 'annotated-3-after.png', '.verdicts', '#proof-scope', 60);
  await page.evaluate(() => document.querySelectorAll('.annot').forEach((e) => e.remove()));
  await page.locator('#limit-fullliar').scrollIntoViewIfNeeded();
  await annotate(page, [
    { n: 9, sel: '#limit-fullliar', text: 'The known limit: a coin that lies in balance() too', rightOf: '.limit-run' },
    { n: 10, sel: '.limit-run', text: 'Shown on testnet, not counted in the Proof Line', rightOf: '.limit-run' },
  ]);
  await shotBetween(page, 'annotated-4-limit.png', 'section[aria-labelledby="s7"]', '.limit-run', 60);
  await b.close();
})();
