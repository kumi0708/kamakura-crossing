/**
 * 本体をブラウザで動かし、操作と同期を検証する
 *   node tools/verify.mjs [--url http://127.0.0.1:5178/] [--webgl]
 */
import { chromium } from 'playwright-core';
import { readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
const has = (k) => process.argv.includes('--' + k), arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : process.argv[i + 1]; };
const root = join(homedir(), 'Library/Caches/ms-playwright'), found = process.env.CHROME ?? (existsSync(root) ? readdirSync(root).filter((n) => /^chromium-\d+/.test(n)).sort().reverse().map((d) => join(root, d, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')).find(existsSync) : null);
const browser = await chromium.launch({ executablePath: found, headless: true, args: ['--enable-unsafe-webgpu', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const page = await (await browser.newContext({ viewport: { width: 960, height: 540 }, hasTouch: true })).newPage(), errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); }); page.on('pageerror', (e) => errors.push('例外: ' + e.message));
let pass = 0, fail = 0; const ok = (name, cond, note = '') => { cond ? pass++ : fail++; console.log(`${cond ? '合格' : '不合格'}  ${name}${note !== '' ? ` (${note})` : ''}`); };
const js = (f, a) => page.evaluate(f, a), wait = (ms) => page.waitForTimeout(ms), near = (a, b, e) => Math.abs(a - b) <= e;
// 公開用ビルドにはソースが無いので、照合に使う配置データだけ手元から渡す
await page.route('**/src/world/layout.js', (r) => r.fulfill({ path: new URL('../src/world/layout.js', import.meta.url).pathname, contentType: 'text/javascript' }));
await page.goto(arg('url', 'http://127.0.0.1:5178/') + '?q=Low' + (has('webgl') ? '&webgl' : ''));
await page.waitForFunction(() => window.__ready, null, { timeout: 45000 }); await wait(1500);
ok('起動', (await js(() => window.__ready)) === true, await js(() => __app.perf.backend)); ok('全モジュールの読み込み', !(await js(() => __app.failed)), await js(() => __app.list.length + ' 個'));

// 情報表示と UI の非表示
await wait(500); const st = await js(() => document.querySelector('#stats').innerText);
ok('情報表示の 10 項目', ['FPS', 'Frame Time', 'Draw Calls', 'Triangles', 'Geometries', 'Textures', 'Resolution', 'Backend', 'Quality', 'Three.js'].every((k) => st.toLowerCase().includes(k.toLowerCase())));
await page.keyboard.press('h'); await wait(900); ok('H で操作系を隠す', await js(() => { const d = document.querySelector('#deck'), c = getComputedStyle(d); return +c.opacity < 0.05 || c.visibility === 'hidden' || c.display === 'none'; })); await page.keyboard.press('h');

// 時間の操作
const cyc = () => js(() => __app.clock.cycle);
await js(() => __app.clock.seek(30)); let a = await cyc(); await wait(1000); let b = await cyc(); ok('再生', near(b - a, 1, 0.35), (b - a).toFixed(2) + ' 秒/秒');
await page.keyboard.press('Space'); await wait(700); a = await cyc(); await wait(500); b = await cyc(); ok('一時停止', a === b); await page.keyboard.press('Space');
await page.keyboard.press('g'); await wait(700); a = await cyc(); await wait(1000); b = await cyc(); ok('スロー', near(b - a, 0.25, 0.12), (b - a).toFixed(2) + ' 秒/秒'); await page.keyboard.press('g');
await wait(300); await page.keyboard.down('r'); await wait(600); a = await cyc(); await wait(700); b = await cyc(); await page.keyboard.up('r'); ok('巻き戻し', b - a < -1.2, ((b - a) / 0.7).toFixed(2) + ' 秒/秒');
const box = await page.locator('#line').boundingBox(); await page.mouse.click(box.x + box.width * 0.5, box.y + box.height / 2); ok('タイムラインのシーク', near(await cyc(), 120, 2.5), (await cyc()).toFixed(1)); 
await page.keyboard.press('t'); await wait(2600); ok('列車を呼ぶと警報が始まる', await js(() => __app.rail.crossing.bell && __app.rail.crossing.lampPhase > 0), await js(() => __app.rail.crossing.state));

// 決定論: 別の時刻へ行って戻っても、全オブジェクトの行列が一致する
ok('シークの再現性', await js(() => { const A = __app; A.hold = true; const snap = () => { A.simulate(0); const o = []; A.scene.traverse((m) => { if (m === A.ocean.mesh || m.isCamera) return; m.updateMatrix(); o.push(...m.matrix.elements); if (m.isInstancedMesh && m.count < 200) o.push(...m.instanceMatrix.array.slice(0, m.count * 16)); }); return o; }; A.clock.playing = false; A.clock.current = 0; A.clock.cycle = A.clock.world = 39.3; const p = snap(); for (const t of [120, 3, 201]) { A.clock.cycle = A.clock.world = t; snap(); } A.clock.cycle = A.clock.world = 39.3; const q = snap(); A.hold = false; A.clock.playing = true; let d = 0; for (let i = 0; i < p.length; i++) d = Math.max(d, Math.abs(p[i] - q[i])); return p.length === q.length && d < 1e-5; }));

// 列車が踏切を塞ぐ間は遮断機が水平
ok('通過中は遮断桿が下りている', await js(() => { const A = __app; A.hold = true; A.clock.seek(40); A.simulate(0); const n = A.mods.crossing.getDynamicColliders(A.rail).length, tr = A.mods.train.object.userData.train; A.clock.seek(100); A.simulate(0); const m = A.mods.crossing.getDynamicColliders(A.rail).length; A.hold = false; return n >= 4 && m === 0 && tr !== undefined; }));

// 歩行
await js(() => { __app.clock.seek(80); }); await page.keyboard.press('1'); await wait(1700); a = await js(() => { const c = __app.camera.position; return [c.x, c.y, c.z]; }); await page.keyboard.down('w'); await wait(1500); await page.keyboard.up('w'); b = await js(() => { const c = __app.camera.position; return [c.x, c.y, c.z]; });
ok('W で坂を下って歩く', Math.hypot(b[0] - a[0], b[2] - a[2]) > 1 && b[1] < a[1], `${Math.hypot(b[0] - a[0], b[2] - a[2]).toFixed(1)} m, 高さ ${(b[1] - a[1]).toFixed(2)} m`);
const rw = await js(async () => {
  const A = __app, D = A.director, L = await import('/src/world/layout.js'); A.hold = true; let seed = 5; const R = () => ((seed = (seed * 16807) % 2147483647) / 2147483647); let out = 0, inside = 0, stuck = 0, far = 0, eye = 0, n = 0;
  for (const [x, z] of [[-9, -47], [0, -10], [30, 15], [-60, 14], [-20, -14], [16, 26], [-2, 15]]) {
    D._place({ pos: [x, L.groundY(x, z) + 1.62, z], look: [x, 0, z + 5], fov: 50 }); D.keys.clear(); D.keys.add('KeyW'); let still = 0, reach = 0;
    for (let i = 0; i < 3600; i++) { if (i % 45 === 0) D.tYaw += (R() - 0.5) * 2.4; const px = D.pos.x, pz = D.pos.z; D.update(1 / 60, { rail: A.rail, real: i / 60 }); n++; const p = D.pos; if (Math.hypot(p.x - px, p.z - pz) < 1e-4) still++; reach = Math.max(reach, Math.hypot(p.x - x, p.z - z)); if (!D._free(p.x, p.z)) out++; if (D._hit(p.x, p.z, L.groundY(p.x, p.z), D.colliders)?.d < -0.06) inside++; eye = Math.max(eye, Math.abs(D.eyeY - L.groundY(p.x, p.z) - 1.62)); }
    if (reach < 3) stuck++; far = Math.max(far, reach);
  }
  D.keys.clear(); A.hold = false; return { out, inside, stuck, far: +far.toFixed(1), eye: +eye.toFixed(2), n };
});
ok('無作為に歩いても通路の外へ出ない', rw.out === 0, `${rw.n} 歩, 最遠 ${rw.far} m`); ok('障害物にめり込まない', rw.inside === 0, rw.inside); ok('どの地点からも動ける', rw.stuck === 0, rw.stuck); ok('目の高さが地面に追従', rw.eye < 0.45, `最大誤差 ${rw.eye} m`);
const gate = await js(async () => { const A = __app, D = A.director, L = await import('/src/world/layout.js'); A.hold = true; const run = (t) => { A.clock.seek(t); A.simulate(0); D._place({ pos: [-1.6, L.groundY(-1.6, -7) + 1.62, -7], look: [-1.6, 1, 10], fov: 50 }); D.vel.set(0, 0, 0); D.keys.add('KeyW'); for (let i = 0; i < 600; i++) D.update(1 / 60, { rail: A.rail, real: 0 }); D.keys.clear(); return +D.pos.z.toFixed(2); }; const r = [run(30), run(100)]; A.hold = false; return r; });
ok('閉じた遮断機の前で止まる', gate[0] < -1.8, 'z=' + gate[0]); ok('開いていれば渡れる', gate[1] > 4, 'z=' + gate[1]);

// カメラモードと時間帯
for (const [k, id] of [['2', 'fly'], ['3', 'follow'], ['5', 'cinema'], ['6', 'photo'], ['4', 'fixed']]) { await page.keyboard.press(k); await wait(250); ok('モード ' + id, (await js(() => __app.director.mode)) === id && (await js(() => __app.camera.matrixWorld.elements.every(Number.isFinite)))); }
for (const id of ['morning', 'golden', 'sunset', 'blue', 'night', 'noon']) { await js((i) => __app.setPreset(i), id); await page.waitForFunction(() => !__app.tod.moving, null, { timeout: 12000 }); const ev = await js(() => __app.tod.hour); ok('時間帯 ' + id, Number.isFinite(ev), ev.toFixed(2) + ' 時'); }

// タッチ: 左側をなぞると進む
await page.keyboard.press('1'); await wait(1700); a = await js(() => [__app.camera.position.x, __app.camera.position.z]);
await js(async () => { const c = document.getElementById('view'), ev = (t, x, y) => c.dispatchEvent(new PointerEvent(t, { pointerId: 7, pointerType: 'touch', clientX: x, clientY: y, bubbles: true })); c.setPointerCapture = () => {}; ev('pointerdown', 150, 380); ev('pointermove', 150, 330); await new Promise((r) => setTimeout(r, 1300)); ev('pointerup', 150, 330); });
b = await js(() => [__app.camera.position.x, __app.camera.position.z]); ok('仮想スティックで歩く', Math.hypot(b[0] - a[0], b[1] - a[1]) > 0.8, Math.hypot(b[0] - a[0], b[1] - a[1]).toFixed(1) + ' m');
ok('エラーの記録なし', errors.length === 0, [...new Set(errors)].slice(0, 4).join(' | '));
console.log(`\n${pass} 合格 / ${fail} 不合格`); await browser.close(); process.exit(fail ? 1 : 0);
