/**
 * ヘッドレス Chromium (実 GPU) でページを開き、スクリーンショットと計測値を取る検証ツール
 *   node tools/shot.mjs --url "http://127.0.0.1:5178/dev.html?m=train" --out .shots/a.png [--eval "JS"] [--w 1280 --h 720] [--wait 1500] [--webgl]
 *   --steps steps.json : [{ "eval": "...", "wait": 500, "out": "x.png" }, ...] を 1 回の起動で順に実行
 */
import { chromium } from 'playwright-core';
import { readFileSync, readdirSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : (process.argv[i + 1]?.startsWith('--') || process.argv[i + 1] === undefined ? true : process.argv[i + 1]); };
function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const root = join(homedir(), 'Library/Caches/ms-playwright');
  if (existsSync(root)) for (const d of readdirSync(root).filter((n) => /^chromium-\d+/.test(n)).sort().reverse()) {
    const p = join(root, d, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing');
    if (existsSync(p)) return p;
  }
  return '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
}
const W = +arg('w', 1280), H = +arg('h', 720);
const browser = await chromium.launch({ executablePath: findChrome(), headless: true, args: ['--enable-unsafe-webgpu', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', ...(arg('webgl', false) ? ['--disable-features=WebGPU'] : [])] });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: +arg('dpr', 1) });
const seen = new Set();
page.on('console', (m) => { const t = m.text(); if ((m.type() === 'error' || m.type() === 'warning' || t.startsWith('[')) && !seen.has(t)) { seen.add(t); console.log(`${m.type()}: ${t.slice(0, 1500)}`); } });
let fatal = null;
page.on('response', async (r) => { if (r.status() >= 500) { fatal = r.url(); console.log('サーバーエラー:', r.url(), (await r.text().catch(() => '')).replace(/<[^>]+>/g, ' ').slice(0, 700)); } });
page.on('pageerror', (e) => console.log('例外:', e.stack?.slice(0, 1500)));
let url = arg('url', 'http://127.0.0.1:5178/');
if (arg('webgl', false)) url += (url.includes('?') ? '&' : '?') + 'webgl=1';
await page.goto(url);
// 準備完了を待つ。読み込みが失敗したら待たずに抜ける
{
  const end = Date.now() + +arg('timeout', 45000); let ok = false;
  while (Date.now() < end && !fatal) { ok = await page.evaluate(() => window.__ready ?? false).catch(() => false); if (ok) break; await page.waitForTimeout(150); }
  const tm = await page.evaluate(() => window.__app?.timing).catch(() => null); if (tm && arg('timing', false)) console.log('起動の内訳(ms):', tm.map(([n, t], i) => `${n} ${(tm[i + 1]?.[1] ?? t) - t}`).join(' / '), '計', tm.at(-1)[1]);
  if (ok !== true) console.log('警告: __ready になりませんでした', ok);
}
// --views a,b,c : tools/views.json の視点を順に撮る。--sheet で 1 枚に並べる
const tiles = [];
const viewSteps = () => { const V = JSON.parse(readFileSync(new URL('./views.json', import.meta.url), 'utf8')), w = String(arg('views')); return (w === 'all' ? Object.keys(V) : w.split(',')).map((n) => { const v = V[n]; if (!v) throw new Error('視点がありません: ' + n); return { eval: `${v.t !== undefined ? `__app.clock.seek(${v.t});` : ''}${v.rate !== undefined ? `__app.clock.setSpeed(${v.rate});` : ''}${v.eval ?? ''}${v.pos ? `__app.view(${JSON.stringify(v.pos)},${JSON.stringify(v.look)},${v.fov ?? 50});` : ''}0`, wait: v.wait ?? +arg('wait', 900), out: arg('sheet', null) ? null : `.shots/${n}.png`, tile: n, quiet: true }; }); };
const steps = arg('views', null) ? [...(arg('eval', null) ? [{ eval: arg('eval'), wait: 300 }] : []), ...viewSteps()] : arg('steps', null) ? JSON.parse(readFileSync(arg('steps'), 'utf8')) : [{ eval: arg('eval', null), wait: +arg('wait', 1200), out: arg('out', '.shots/shot.png') }];
for (const s of steps) {
  if (s.eval) { const r = await page.evaluate(s.eval).catch((e) => 'eval 失敗: ' + e.message); if (r !== undefined && r !== null && !s.quiet) console.log('eval:', JSON.stringify(r).slice(0, 3000)); }
  await page.waitForTimeout(s.wait ?? 800);
  if (s.after) { const r = await page.evaluate(s.after).catch((e) => 'eval 失敗: ' + e.message); console.log('after:', JSON.stringify(r)?.slice(0, 3000)); }
  if (s.tile && arg('sheet', null)) { await page.evaluate(() => { __app.hold = true; }); await page.waitForTimeout(80); tiles.push(await page.screenshot({ timeout: 15000 }).catch((e) => { console.log('撮影失敗:', s.tile, e.message.split('\n')[0]); return null; })); await page.evaluate(() => { __app.hold = false; }); }
  if (s.out) { mkdirSync(dirname(s.out), { recursive: true }); // 重い描画の最中は撮影が待たされるので、その間だけ静止させる
    await page.evaluate(() => { if (window.__app) window.__app.hold = true; }); await page.waitForTimeout(120);
    await page.screenshot({ path: s.out, timeout: 15000 }).then(() => console.log('保存:', s.out)).catch((e) => console.log('撮影失敗:', e.message.split('\n')[0]));
    await page.evaluate(() => { if (window.__app) window.__app.hold = false; }); }
}
if (tiles.length) {
  const { PNG } = await import('pngjs'), { writeFileSync } = await import('node:fs'), im = tiles.map((b) => b && PNG.sync.read(b)), col = +arg('cols', 2), w = W * +arg('dpr', 1), h = H * +arg('dpr', 1), out = new PNG({ width: w * Math.min(col, im.length), height: h * Math.ceil(im.length / col) });
  im.forEach((m, i) => m && PNG.bitblt(m, out, 0, 0, w, h, (i % col) * w, Math.floor(i / col) * h)); mkdirSync(dirname(arg('sheet')), { recursive: true }); writeFileSync(arg('sheet'), PNG.sync.write(out)); console.log('保存:', arg('sheet'), steps.filter((s) => s.tile).map((s) => s.tile).join(' '));
}
await browser.close();
