/**
 * 1 コマあたりの処理時間を測る (垂直同期に左右されないよう、続けて投入して完了までの時間を割る)
 *   node tools/bench.mjs [--q High] [--w 1920] [--h 1080] [--dpr 1.5] [--webgl] [--frames 50]
 */
import { chromium } from 'playwright-core';
import { readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : process.argv[i + 1]; }, has = (k) => process.argv.includes('--' + k);
const root = join(homedir(), 'Library/Caches/ms-playwright');
const exe = process.env.CHROME ?? (existsSync(root) ? readdirSync(root).filter((n) => /^chromium-\d+/.test(n)).sort().reverse().map((d) => ['chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium', 'chrome-linux/chrome'].map((p) => join(root, d, p)).find(existsSync)).find(Boolean) : undefined);
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--enable-unsafe-webgpu', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await (await browser.newContext({ viewport: { width: +arg('w', 1920), height: +arg('h', 1080) }, deviceScaleFactor: +arg('dpr', 1.5) })).newPage();
page.on('pageerror', (e) => console.log('例外', e.message));
await page.goto(`${arg('url', 'http://127.0.0.1:5178/')}?q=${arg('q', 'High')}&clean${has('webgl') ? '&webgl' : ''}`);
await page.waitForFunction(() => window.__ready, null, { timeout: 50000 });
const out = await page.evaluate(async ([n, ablate]) => {
  const a = __app, gl = a.renderer.backend.gl, px = new Uint8Array(4); a.setScale('1'); await new Promise((r) => setTimeout(r, 1500)); a.hold = true;
  const done = async () => { if (gl) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); else await a.settle(); };
  const raf = () => new Promise((r) => requestAnimationFrame(r)); // 1 回の画面更新で 2 コマ進めると本描画が省かれる
  const run = async (name, set, cycle, each) => {
    set(); a.clock.seek(cycle); a.hold = false; for (let i = 0; i < 8; i++) { await raf(); a.tick(); await done(); }
    // 4 コマずつ続けて投入し、完了までの合計を割る (1 コマずつ待つと、通知の遅れと GPU の省電力が混ざる)
    const t = [], cpu = [], step = (i) => { each?.(i); a.renderer._nodes.nodeFrame.update(); const s = performance.now(); a.tick(); cpu.push(performance.now() - s); };
    for (let i = 0; i < n; ) { const s = performance.now(); for (let k = 0; k < 4; k++, i++) step(i); await done(); t.push((performance.now() - s) / 4); }
    a.hold = true; const q = (l, k) => [...l].sort((x, y) => x - y)[Math.floor(k * (l.length - 1))].toFixed(1);
    return `${name}: 中央値 ${q(t, 0.5)} ms / 95% ${q(t, 0.95)} ms / 最大 ${q(t, 1)} ms (うち CPU ${q(cpu, 0.5)} ms) 描画 ${a.perf.calls} 三角形 ${(a.perf.tris / 1e6).toFixed(2)}M`;
  };
  const V = (p, l, f) => () => a.view(p, l, f), r = [a.perf.backend + ' ' + a.perf.res + ' ' + a.quality.name];
  a.renderer.setAnimationLoop(null);
  if (ablate) { // 要素を 1 つずつ止めて、どこに時間が掛かっているかを見る
    const hill = V([-4.6, 5.2, -29.8], [1.1, 2.15, 0], 42), sh = a.sunLight.shadow, no = () => {};
    const swap = (o, k, v) => { const w = o[k]; o[k] = v; return () => { if (Object.hasOwn(o, k)) o[k] = w; }; };
    const T = { すべて: () => no, 影の描画なし: () => swap(sh, 'autoUpdate', false), 波の計算なし: () => swap(a.ocean.field, 'update', no), 雲の更新なし: () => swap(a.sky.clouds, 'update', no), 海面なし: () => swap(a.ocean.mesh, 'visible', false) };
    for (const [k, m] of Object.entries(a.mods)) if (m?.object) T[k + ' なし'] = () => swap(m.object, 'visible', false);
    for (const [k, f] of Object.entries(T)) { const undo = f(); r.push(await run(k, hill, 5)); undo(); }
    return r;
  }
  r.push(await run('坂の上', V([-4.6, 5.2, -29.8], [1.1, 2.15, 0], 42), 5));
  r.push(await run('列車通過', V([-2, 1.9, -9], [1, 1.8, 6], 60), 38));
  r.push(await run('海辺', V([-3, 1.7, 13], [0, 0.5, 60], 60), 5));
  r.push(await run('空撮', V([40, 45, 60], [0, 0, -20], 50), 38));
  r.push(await run('歩き回る', V([-3, 1.7, -14], [0, 1.6, 0], 60), 20, (i) => a.view([-3, 1.7, -14], [Math.sin(i * 0.13) * 30, 1.6, -14 + Math.cos(i * 0.13) * 30], 60)));
  return r;
}, [+arg('frames', 50), has('ablate')]);
console.log(out.join('\n')); await browser.close();
