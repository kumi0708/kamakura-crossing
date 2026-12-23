/** 踏切と列車の同期。すべて周期時刻だけで決まることを確かめる */
import test from 'node:test';
import assert from 'node:assert/strict';
import { CYCLE, TRAIN_LENGTH, CLOSURES, evaluateRail, nextCallTime } from '../src/rail/schedule.js';

const each = (f, step = 0.05) => { for (let t = 0; t < CYCLE; t += step) f(t, evaluateRail(t)); };
const overlaps = (tr, m = 0) => tr && Math.abs(tr.s) < TRAIN_LENGTH / 2 + 4 + m;

test('列車が踏切にいる間は、必ず警報が鳴り遮断機が下りている', () => {
  let n = 0; each((t, r) => { if (!overlaps(r.train)) return; n++; for (const g of ['gateEntry', 'gateExit']) assert.ok(r.crossing[g] > 0.99, `t=${t.toFixed(2)} ${g}=${r.crossing[g]}`); assert.ok(r.crossing.lampPhase > 0 && r.crossing.bell); });
  assert.ok(n > 50);
});
test('列車がいない区間では遮断機が完全に上がる', () => { let open = 0; each((t, r) => { if (r.crossing.state === 'OPEN') { open++; assert.equal(r.crossing.gateEntry, 0); assert.equal(r.crossing.bell, false); } }); assert.ok(open > 1000); });
test('遮断機は急に跳ばない', () => { for (const g of ['gateEntry', 'gateExit']) { let p = evaluateRail(0).crossing[g]; each((t, r) => { assert.ok(Math.abs(r.crossing[g] - p) < 0.03, `${g} t=${t.toFixed(2)}`); p = r.crossing[g]; }); } });
test('列車の位置は連続し、速度と一致する', () => {
  let p = null; each((t, r) => { const c = r.train; if (p && c && p.id === c.id) { const v = (c.s - p.s) / 0.05; assert.ok(Math.abs(Math.abs(v) - Math.abs(c.v)) < 0.35, `t=${t.toFixed(2)} 差分 ${v.toFixed(2)} 速度 ${c.v.toFixed(2)}`); } p = c && { s: c.s, id: c.id }; });
});
test('状態は 開放→警報→下降→待ち→通過→完了→上昇 の順に進む', () => {
  const seq = []; each((t, r) => { if (seq.at(-1) !== r.crossing.state) seq.push(r.crossing.state); }); const one = ['WARNING', 'LOWERING', 'CLOSED', 'PASSING', 'CLEARING', 'RAISING', 'OPEN'];
  assert.deepEqual(seq, ['OPEN', ...one, ...one]);
});
test('進入側の遮断桿が先に下りる', () => { each((t, r) => { if (r.crossing.state === 'LOWERING') assert.ok(r.crossing.gateEntry >= r.crossing.gateExit - 1e-9); }); });
test('同じ時刻は何度評価しても同じ (巻き戻しとシークの前提)', () => { for (const t of [0, 15.3, 39.9, 72.2, 198.1]) { const a = JSON.stringify(evaluateRail(t)); evaluateRail(t + 77); evaluateRail(-t); assert.equal(JSON.stringify(evaluateRail(t)), a); assert.equal(JSON.stringify(evaluateRail(t + CYCLE)).length > 0, true); } });
test('列車を呼ぶと、鳴り始める直前へ移る', () => { for (let t = 0; t < CYCLE; t += 7) { const c = nextCallTime(t), wait = CLOSURES.map((k) => (((k.start - c) % CYCLE) + CYCLE) % CYCLE); assert.ok(Math.min(...wait) <= 4, `t=${t} → ${c}`); } });
