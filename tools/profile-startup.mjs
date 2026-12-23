/**
 * 起動時のシェーダー準備を 1 本ずつ計測する
 *   node tools/profile-startup.mjs [--q High] [--cold]   (--cold: 定数を僅かに変え、OS のシェーダーキャッシュを避ける)
 */
import { chromium } from 'playwright-core';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : process.argv[i + 1]; };
const root = join(homedir(), 'Library/Caches/ms-playwright'), exe = process.env.CHROME ?? readdirSync(root).filter((n) => /^chromium-\d+/.test(n)).sort().map((d) => join(root, d, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')).at(-1);
const b = await chromium.launch({ executablePath: exe, headless: true, args: ['--enable-unsafe-webgpu', '--use-angle=metal', '--enable-gpu'] });
const p = await b.newPage({ viewport: { width: 960, height: 540 } });
await p.addInitScript((cold) => {
  const D = GPUDevice.prototype, log = (window.__pipes = []); let last = 0;
  if (cold) { const c = D.createShaderModule; D.createShaderModule = function (d) { return c.call(this, { ...d, code: d.code.replace(/\b\d\.\d{3,8}\b/, (m) => (+m * (1 + 1e-4 * Math.random())).toFixed(9)) }); }; }
  const tag = (d) => `${(d.fragment?.targets ?? []).map((t) => t?.format).join('+') || '深度のみ'} | d:${d.depthStencil?.format ?? '-'} | ms${d.multisample?.count ?? 1} | vb${d.vertex.buffers?.length ?? 0}`;
  const s = D.createRenderPipeline; D.createRenderPipeline = function (d) { const t0 = performance.now(), g = tag(d); this.pushErrorScope('validation'); const r = s.call(this, d); this.popErrorScope().then(() => { const t = performance.now(); log.push(['同期', g, t - Math.max(t0, last), t0]); last = t; }); return r; };
  const a = D.createRenderPipelineAsync; D.createRenderPipelineAsync = function (d) { const t0 = performance.now(), g = tag(d), r = a.call(this, d); r.then(() => log.push(['並列', g, performance.now() - t0, t0])); return r; };
}, process.argv.includes('--cold'));
const seen = new Set(); p.on('pageerror', (e) => { if (!seen.has(e.message)) { seen.add(e.message); console.log('例外', e.stack.slice(0, 500)); } }); p.on('console', (m) => { if (m.type() === 'error') console.log('エラー', m.text().slice(0, 400)); });
await p.goto(arg('url', 'http://127.0.0.1:5178/') + `?q=${arg('q', 'High')}&clean`);
await p.waitForFunction(() => window.__ready, null, { timeout: 55000 }).catch(() => console.log('時間切れ'));
const r = await p.evaluate(() => ({ t: __app.timing, l: __pipes })), sum = (k) => r.l.filter((x) => x[0] === k).reduce((s, x) => s + x[2], 0);
console.log('起動', r.t.at(-1), '同期', r.l.filter((x) => x[0] === '同期').length, '本', Math.round(sum('同期')), 'ms / 並列', r.l.filter((x) => x[0] === '並列').length, '本 最長', Math.round(Math.max(0, ...r.l.filter((x) => x[0] === '並列').map((x) => x[2]))), 'ms');
console.log(r.t.map(([n, t], i) => `${n} ${(r.t[i + 1]?.[1] ?? t) - t}`)
    .reduce((o, x) => { const [n, v] = [x.slice(0, x.lastIndexOf(' ')), +x.slice(x.lastIndexOf(' '))]; if (o.at(-1)?.[0] === n) o.at(-1)[1] += v; else o.push([n, v]); return o; }, []).map((x) => x.join(' ')).slice(-6).join(' / '));
const G = {}; for (const [k, n, ms] of r.l) { const g = (G[k + ' ' + n.replace(/ \| vb.*/, '')] ??= [0, 0]); g[0]++; g[1] += ms; } for (const [k, v] of Object.entries(G).sort((a, b) => b[1][1] - a[1][1])) console.log(String(v[0]).padStart(4), '本', String(Math.round(v[1])).padStart(7), 'ms', k);
if (process.argv.includes('--each')) for (const [k, n, ms, t0] of r.l.sort((x, y) => y[2] - x[2]).slice(0, 26)) console.log(k, String(Math.round(ms)).padStart(6), 'ms  開始', Math.round(t0), n);
await b.close();
