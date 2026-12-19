// Renders one still per section from the live scene into public/frames/.
// Phones and reduced-motion visitors get these instead of WebGL.
// Usage: start `npm run dev` (or `npm run preview`), then `npm run frames [url]`.
import { chromium } from 'playwright-core';
import { writeFileSync, mkdirSync } from 'node:fs';

const base = process.argv[2] ?? 'http://localhost:5173';
const out = new URL('../public/frames/', import.meta.url);
mkdirSync(out, { recursive: true });

const sizes = [
  { suffix: '', width: 720, height: 900, deviceScaleFactor: 1.5 }, // 1080 x 1350, phones
  { suffix: '-wide', width: 1600, height: 900, deviceScaleFactor: 1 }, // desktop with reduced motion
];

const browser = await chromium.launch({ channel: 'chrome', args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
for (const { suffix, ...viewport } of sizes) {
  const page = await browser.newPage({ viewport: { width: viewport.width, height: viewport.height }, deviceScaleFactor: viewport.deviceScaleFactor });
  page.on('console', (m) => { if (m.type() === 'error') console.error('[page]', m.text()); });
  await page.goto(`${base}/?capture`);
  await page.waitForFunction(() => window.__ready || window.__failed, null, { timeout: 120000 });
  const failed = await page.evaluate(() => window.__failed);
  if (failed) throw new Error(`scene failed to start: ${failed}`);
  const shots = await page.evaluate(() => window.__shots);
  for (let i = 0; i < shots.length; i++) {
    const url = await page.evaluate((n) => window.__frame(n), i);
    const file = `${shots[i]}${suffix}.webp`;
    writeFileSync(new URL(file, out), Buffer.from(url.split(',')[1], 'base64'));
    console.log('wrote public/frames/' + file);
  }
  await page.close();
}
await browser.close();
