/** 地形と配置の整合 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../src/world/layout.js';

test('坂の勾配は実測に近い 8〜13% で、踏切へ向かって下る', () => {
  for (let z = -90; z < -14; z += 4) { const g = (L.roadY(z) - L.roadY(z + 4)) / 4; assert.ok(g > 0.04 && g < 0.15, `z=${z} 勾配 ${(g * 100).toFixed(1)}%`); }
  assert.ok(Math.abs(L.groundY(0, 0)) < 0.2);
});
test('踏切から海までの並び: 線路 < 国道 < 防潮壁 < 汀線', () => {
  for (let x = -100; x <= 100; x += 10) assert.ok(L.railZ(x) < L.r134Z(x) && L.r134Z(x) < L.seawallZ(x) && L.seawallZ(x) < L.shoreZ(x));
});
test('歩ける面に段差の飛びがない (坂の中央から国道まで)', () => {
  let prev = null; for (let z = -120; z < 15; z += 0.1) { const x = z < -2 ? L.roadX(z) : 0, y = L.groundY(x, z); if (prev !== null) assert.ok(Math.abs(y - prev) < 0.06, `z=${z.toFixed(1)} 段差 ${(y - prev).toFixed(3)}`); prev = y; }
});
test('階段は国道の高さから砂浜まで届く', () => {
  const x0 = L.STAIRS.x0, x1 = L.STAIRS.x1; assert.ok(Math.abs(L.stairsY(x0, L.seawallZ(x0) + 1)) < 0.1);
  const foot = L.stairsY(x1, L.seawallZ(x1) + 1), sand = L.beachY(x1 + 0.6, L.seawallZ(x1) + 1); assert.ok(Math.abs(foot - sand) < 0.45, `段差 ${(foot - sand).toFixed(2)}`);
});
test('建物は通路に食い込まない', () => {
  for (const [cx, cz, w, d, a] of L.BUILDINGS) { const r = (a * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r); for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const x = cx + (u * w * c) / 2 + (v * d * s) / 2, z = cz - (u * w * s) / 2 + (v * d * c) / 2; assert.ok(L.corridorSD(x, z) > 0, `建物 (${cx}, ${cz}) の角 (${x.toFixed(1)}, ${z.toFixed(1)})`); } }
});
test('視点は地面より上にある', () => {
  for (const [k, v] of Object.entries(L.VIEWPOINTS)) assert.ok(v.pos[1] - L.groundY(v.pos[0], v.pos[2]) > 0.8, k);
});
