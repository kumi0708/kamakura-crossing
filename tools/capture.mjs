/**
 * README 用の素材を撮る (UI を隠し、時刻を指定して 1 コマずつ落ち着かせてから保存する)
 *   node tools/capture.mjs stills|times|pass|day --out フォルダ
 */
import { chromium } from 'playwright-core';
import { readdirSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
const kind = process.argv[2] ?? 'stills', arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : process.argv[i + 1]; }, out = arg('out', '.shots/media'); mkdirSync(out, { recursive: true });
const root = join(homedir(), 'Library/Caches/ms-playwright');
const exe = process.env.CHROME ?? (existsSync(root) ? readdirSync(root).filter((n) => /^chromium-\d+/.test(n)).sort().reverse().map((d) => ['chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium', 'chrome-linux/chrome'].map((p) => join(root, d, p)).find(existsSync)).find(Boolean) : undefined);
const small = kind === 'pass' || kind === 'day', size = small ? { width: 720, height: 405 } : { width: 1920, height: 1080 };
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--enable-unsafe-webgpu', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await (await browser.newContext({ viewport: size })).newPage(); page.on('pageerror', (e) => console.log('例外', e.message));
await page.goto(`${arg('url', 'http://127.0.0.1:5178/')}?q=${small ? 'High' : 'Ultra'}&clean`); await page.waitForFunction(() => window.__ready, null, { timeout: 55000 });
const HILL = [[-4.6, 5.2, -29.8], [1.1, 2.15, 0], 42];
await page.evaluate((small) => { const a = __app; a.setScale('1'); a.renderer.setAnimationLoop(null); a.clock.playing = false; a.dismissTitle(); if (small) a.pipeline.p.grain.value = 0; document.querySelector('#title').style.display = 'none'; document.querySelector('#load')?.remove();
  /** 時刻と構図を合わせ、n コマ描いて落ち着かせる */
  window.pose = async ({ cycle, hour, view, n = 10 }) => { a.clock.seek(cycle); if (hour !== undefined && hour !== a.tod.hour) { a.setHour(hour); a.sky.prime(a.tod); a.gi.primeEnv(); a.gi.primeProbes(); } if (view) a.view(...view); for (let i = 0; i < n; i++) { a.renderer._nodes.nodeFrame.update(); a.last = performance.now() - 16; a.tick(); await a.settle(); } }; }, small);
const shoot = async (name, o) => { await page.evaluate((x) => pose(x), o); await page.screenshot({ path: join(out, name + '.png') }); };
if (kind === 'stills') {
  const V = { hero: [38.6, HILL], walk: [24, [[-2.6, 2.0, -11], [2.5, 1.3, 10], 62]], side: [37.6, [[16, 1.7, 6.2], [30, 1.9, 0], 45]], sea: [6, [[-3, 1.7, 14.5], [-20, -3, 68], 55]], station: [70, [[-120, 2.8, 13], [-148, 1.6, 11], 50]], aerial: [38, [[34, 34, 52], [-6, 2, -14], 46]] };
  for (const [k, [cycle, view]] of Object.entries(V)) await shoot(k, { cycle, view, hour: 13.4, n: 16 });
} else if (kind === 'times') {
  for (const [k, hour, cycle] of [['morning', 6.9, 24], ['noon', 13.4, 24], ['golden', 17.55, 39], ['sunset', 18.62, 24], ['blue', 19.62, 39], ['night', 22.5, 39]]) await shoot(k, { cycle, hour, view: HILL, n: 30 });
} else if (kind === 'pass') { for (let i = 0; i < 80; i++) await shoot('p' + String(i).padStart(3, '0'), { cycle: +arg('from', 30) + i * +arg('step', 0.2), view: HILL, n: i ? 5 : 20 }); }
else { for (let i = 0; i < 48; i++) await shoot('d' + String(i).padStart(3, '0'), { cycle: 6, hour: 5.6 + (i / 47) * 15.6, view: HILL, n: i ? 14 : 20 }); }
await browser.close();
