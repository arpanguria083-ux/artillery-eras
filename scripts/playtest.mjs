// Playwright playtest: menu, catapult, cannon, MLRS salvo, ICBM + mushroom,
// collapsed city, portrait layout. Records video of the whole session.
// Assertions: destruction rises after shots, no console errors, no external
// requests except the Playables SDK script. Run: npm run build && npm run playtest
import { chromium } from '@playwright/test';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

const DIST = new URL('../dist', import.meta.url).pathname;
const OUT = new URL('../playtest', import.meta.url).pathname;
await mkdir(OUT, { recursive: true });
const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.glb': 'model/gltf-binary',
};

const server = createServer(async (req, res) => {
  try {
    const path = normalize(join(DIST, req.url === '/' ? 'index.html' : req.url.split('?')[0]));
    if (!path.startsWith(DIST)) throw new Error('bad path');
    const body = await readFile(path);
    res.writeHead(200, { 'content-type': MIME[extname(path)] || 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404); res.end('not found');
  }
});
await new Promise((r) => server.listen(0, r));
const port = server.address().port;

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const context = await browser.newContext({
  viewport: { width: 1152, height: 720 },
  recordVideo: { dir: OUT, size: { width: 1152, height: 720 } },
});
const page = await context.newPage();

const external = [];
const consoleErrors = [];
page.on('request', (req) => {
  const url = req.url();
  if (!url.startsWith(`http://localhost:${port}`) && !url.startsWith('data:')
      && !url.startsWith('https://www.youtube.com/game_api')) external.push(url);
});
page.on('console', (msg) => {
  if (msg.type() === 'error') consoleErrors.push(msg.text());
});
page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${err.message}`));

let failures = 0;
const check = (cond, label, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${extra ? `  (${extra})` : ''}`);
  if (!cond) failures++;
};
const state = () => page.evaluate(() => window.__game.state());
const shot = (name) => page.screenshot({ path: join(OUT, name) });
async function waitSettled(timeout = 70000) {
  await page.waitForFunction(
    () => window.__game.state().projectiles === 0,
    null, { timeout },
  ).catch(() => console.log('  (settle wait timed out)'));
  await page.waitForTimeout(2600); // collapse + particles
}

await page.goto(`http://localhost:${port}/`);
await page.waitForFunction(() => window.__game && window.__game.ready, null, { timeout: 30000 });
await page.waitForTimeout(1500);
await shot('01-menu.png');
let s = await state();
console.log('boot state:', JSON.stringify(s));
check(await page.evaluate(() => window.__bootStage === 'ready'), 'boot ready (menu-first, city on level start)');

await page.evaluate(() => { window.__game.unlockAll(); window.__game.setQuality('high'); });

// --- Catapult on Village ---
await page.evaluate(() => window.__game.gotoLevel(0));
await page.waitForTimeout(900);
await shot('02-village-aim.png');
const beforeCat = (await state()).destruction;
await page.evaluate(() => window.__game.fire(0, 46, 44));
await page.waitForTimeout(1500);
await shot('03-catapult-flight.png');
await page.waitForFunction(() => window.__game.state().projectiles === 0, null, { timeout: 60000 })
  .catch(() => {});
await page.waitForTimeout(700);
await shot('04-catapult-impact.png');
await waitSettled();
s = await state();
console.log('after catapult:', JSON.stringify(s));
check(s.destruction > beforeCat, 'catapult raised destruction', `${beforeCat.toFixed(1)}% -> ${s.destruction.toFixed(1)}%`);

// --- Cannon on Town ---
await page.evaluate(() => window.__game.gotoLevel(1));
await page.waitForTimeout(800);
await page.evaluate(() => window.__game.fire(2, 13, 46));
await page.waitForTimeout(1100);
await shot('05-cannon.png');
await waitSettled();
s = await state();
console.log('after cannon:', JSON.stringify(s));
check(s.destruction > 0, 'cannon damaged the town', `${s.destruction.toFixed(1)}%`);

// --- MLRS salvo on Metropolis ---
await page.evaluate(() => window.__game.gotoLevel(3));
await page.waitForTimeout(2500);
const calm = await state();
check(calm.awake < calm.bodies * 0.12, 'city stands still before first shot (no spawn collapse)',
  `${calm.awake}/${calm.bodies} awake`);
const beforeMlrs = (await state()).destruction;
await page.evaluate(() => window.__game.fire(5, 44, 54));
await page.waitForTimeout(1700);
await shot('06-mlrs-salvo.png');
await waitSettled(150000);
await shot('07-mlrs-aftermath.png');
s = await state();
console.log('after MLRS:', JSON.stringify(s));
check(s.destruction > beforeMlrs + 1, 'MLRS salvo raised destruction', `${s.destruction.toFixed(1)}%`);

// --- Cruise missile on Metropolis ---
await page.evaluate(() => window.__game.fire(6, 36, 52));
await page.waitForTimeout(2600);
await shot('08-cruise-flight.png');
await waitSettled(150000);
s = await state();
console.log('after cruise:', JSON.stringify(s));

// --- ICBM on Capital (the filmed sequence) ---
await page.evaluate(() => window.__game.gotoLevel(4));
await page.waitForTimeout(900);
await shot('09-capital-aim.png');
const beforeIcbm = (await state()).destruction;
const bodiesBefore = (await state()).bodies;
await page.evaluate(() => window.__game.fire(7, 72, 48));
await page.waitForTimeout(2400);
await shot('10-icbm-launch.png');
await page.waitForFunction(() => window.__game.state().projectiles === 0, null, { timeout: 90000 })
  .catch(() => {});
await page.waitForTimeout(900);
await shot('11-icbm-mushroom.png');
await waitSettled(150000);
await shot('12-capital-collapsed.png');
s = await state();
console.log('after ICBM:', JSON.stringify(s));
check(s.destruction > beforeIcbm + 6, 'ICBM caused major destruction',
  `${beforeIcbm.toFixed(1)}% -> ${s.destruction.toFixed(1)}%, bodies ${bodiesBefore} -> ${s.bodies}`);
check(s.fps > 0, 'fps sampled', `${s.fps} fps (headless SwiftShader)`);

// --- Portrait layout ---
const portrait = await browser.newContext({ viewport: { width: 420, height: 740 } });
const ppage = await portrait.newPage();
await ppage.goto(`http://localhost:${port}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
await ppage.waitForFunction(() => window.__game && window.__game.ready, null, { timeout: 90000 });
await ppage.evaluate(() => { window.__game.unlockAll(); window.__game.gotoLevel(2); });
await ppage.waitForTimeout(1200);
await ppage.screenshot({ path: join(OUT, '13-portrait.png'), timeout: 90000 });
await portrait.close();

const realErrors = consoleErrors.filter((e) =>
  !e.includes('favicon') && !e.includes('ERR_TUNNEL') && !e.includes('game_api'));
check(realErrors.length === 0, 'no console errors (SDK load excluded)', realErrors.slice(0, 4).join(' | '));
check(external.length === 0, 'no external requests (SDK excluded)', external.slice(0, 4).join(' | '));

await context.close(); // flushes video
await browser.close();
server.close();
console.log(failures === 0 ? '\nPLAYTEST: ALL PASS' : `\nPLAYTEST: ${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
