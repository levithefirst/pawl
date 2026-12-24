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
      } else if (it.by) {
        // Level with this element, but above or below a larger one, so no text is covered.
        const a = document.querySelector(it.by).getBoundingClientRect();
        left = r.left + sx - 6;
        top = it.below ? a.bottom + sy + 10 : a.top + sy - h - 8;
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
  const page = await b.newPage({ viewport: { width: 1280, height: 1000 }, deviceScaleFactor: 2, reducedMotion: 'no-preference' });
  const clear = () => page.evaluate(() => document.querySelectorAll('.annot').forEach((e) => e.remove()));
  // During: freeze the real playback after the first refusals by cloning the card.
  await page.goto('http://127.0.0.1:4173/', { waitUntil: 'networkidle' });
  await page.waitForFunction(() => !document.getElementById('run').disabled);
  await page.click('#run');
  await page.waitForFunction(() => document.querySelectorAll('#log .cell[data-state="paid"]').length >= 3);
  await page.waitForTimeout(250);
  await page.evaluate(() => { const c = document.getElementById('proof-card'); c.replaceWith(c.cloneNode(true)); });
  await page.waitForTimeout(900); // the copy's fade-ins finish
  await annotate(page, [
    { n: 1, sel: '#run', text: 'Press to replay the 7 attacks', below: true },
    { n: 2, sel: '#pool-plain', text: 'Reserve falling', by: '#proof-card' },
    { n: 3, sel: '#pool-pawl', text: 'Every swap refused', by: '#proof-card' },
  ]);
  await page.screenshot({ path: OUT + 'annotated-1-during.png', clip: { x: 0, y: 0, width: 1280, height: 860 } });
  // After.
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => !document.getElementById('run').disabled);
  await page.click('#run');
  await page.waitForFunction(() => /Played back in/.test(document.getElementById('run-status').textContent || ''), null, { timeout: 30000 });
  await page.waitForTimeout(800);
  await annotate(page, [
    { n: 4, sel: '#pool-plain', text: 'Drained', by: '#proof-card' },
    { n: 5, sel: '#log li:last-child .cell[data-pool="pawl"]', text: 'Links to the chain', by: '#proof-card', below: true },
  ]);
  await page.screenshot({ path: OUT + 'annotated-2-after.png', clip: { x: 0, y: 0, width: 1280, height: 860 } });
  await clear();
  await annotate(page, [{ n: 6, sel: '#limit-fullliar', text: 'The known limit, run on testnet, not counted in the Proof Line', by: '#fits', below: true }]);
  await shotBetween(page, 'annotated-3-limit.png', '#s7', '#fits', 60);
  await b.close();
})();
