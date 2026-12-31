// Renders the picture shown when the site is shared (LinkedIn, iMessage, Slack) into public/social.jpg.
// Usage: start `npm run dev` (or `npm run preview`), then `npm run social [url]`.
import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const base = process.argv[2] ?? 'http://localhost:5173';
const font = (style) => readFileSync(new URL(`../node_modules/@fontsource-variable/archivo/files/archivo-latin-standard-${style}.woff2`, import.meta.url)).toString('base64');

const browser = await chromium.launch({ channel: 'chrome', args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const scene = await browser.newPage({ viewport: { width: 1500, height: 630 }, deviceScaleFactor: 2 });
await scene.goto(`${base}/?capture`);
await scene.waitForFunction(() => window.__ready || window.__failed, null, { timeout: 120000 });
const car = await scene.evaluate(() => window.__frame(window.__shots.indexOf('projects')));

const card = await browser.newPage({ viewport: { width: 1200, height: 630 } }); // the size LinkedIn and others ask for
await card.setContent(`<style>
  @font-face { font-family: A; src: url(data:font/woff2;base64,${font('normal')}); font-weight: 100 900; font-stretch: 62% 125%; }
  @font-face { font-family: A; font-style: italic; src: url(data:font/woff2;base64,${font('italic')}); font-weight: 100 900; font-stretch: 62% 125%; }
  body { margin: 0; width: 1200px; height: 630px; overflow: hidden; position: relative; background: #06040d; font-family: A; }
  img { position: absolute; left: 185px; top: 0; width: 1500px; }
  .shade { position: absolute; inset: 0; background: linear-gradient(97deg, #06040d 12%, rgba(6, 4, 13, 0.85) 34%, transparent 56%); }
  div:not(.shade) { position: absolute; left: 64px; }
  .name { top: 196px; font: italic 900 74px/0.88 A; font-stretch: 125%; letter-spacing: -0.025em; text-transform: uppercase; color: #e8e9ee; }
  .name span { display: block; } .name span + span { padding-left: 0.5em; }
  .role { top: 362px; margin-left: 3px; font: 700 31px/1.2 A; font-stretch: 115%; color: #b296ff; }
  .url { bottom: 58px; margin-left: 3px; font: 700 27px/1 A; font-stretch: 112%; color: #e8e9ee; }
</style><img src="${car}"><div class="shade"></div>
<div class="name"><span>Sohum</span><span>Balsara</span></div><div class="role">Software Engineer</div><div class="url">sohumbalsara.me</div>`);
await card.evaluate(() => Promise.all([document.fonts.ready, document.images[0].decode()]));
await card.screenshot({ path: fileURLToPath(new URL('../public/social.jpg', import.meta.url)), type: 'jpeg', quality: 90 });
console.log('wrote public/social.jpg');
await browser.close();
