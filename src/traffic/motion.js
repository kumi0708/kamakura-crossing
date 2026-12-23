/**
 * 自動車の運動。すべて時刻の純粋関数 (描画に依存しないので node でも検証できる)
 *
 * 左側通行: 東行き (+X) は陸側、西行き (-X) は海側の車線を走る。
 * 坂を下りてきた車の「左折」は、対向車線を横切らずに陸側の東行き車線へ入る。
 */
import { TRACK_LIMIT, r134Z, roadX, roadHalfWidth, groundY } from '../world/layout.js';
import { CYCLE, CLOSURES } from '../rail/schedule.js';

export const LANE_OFFSET = 1.65;
const LOOP = TRACK_LIMIT * 2;
/** 車線の流れの速さ。1 周期でちょうど 3 周するので、時刻が 0 へ戻っても位置が跳ばない (約 38.7km/h) */
export const FLOW = (3 * LOOP) / CYCLE;
const TAU = Math.PI * 2;
const wrap = (v, n) => ((v % n) + n) % n;
export const laneZ = (dir, x) => r134Z(x) - dir * LANE_OFFSET;

// ───────── 坂の車: 経路 ─────────
const STOP_FRONT = -10.9;     // 停止時の前端 Z。停止線 (z=-6.4) の直前に横断歩道があるので、その手前で待つ
const HILL_SPEED = 7.0, HILL_BRAKE = 1.25, TURN_SPEED = 3.5, PULL = 1.05, MERGE = 1.3;
const DS = 0.5;

function buildPath() {
  const raw = [];
  // 1) 坂の左側 (下りの車線) を中心線からの法線オフセットでたどる
  const zEnd = r134Z(7) - LANE_OFFSET - 5.8;
  for (let z = -239; z < zEnd; z += 0.5) {
    const e = 0.4, fx = (roadX(z + e) - roadX(z - e)) / (2 * e), l = Math.hypot(fx, 1), off = roadHalfWidth(z) * 0.5;
    raw.push([roadX(z) + off / l, z - (off * fx) / l]);
  }
  // 2) 左折の弧 (3 次ベジエ)
  const [xs, zs] = raw[raw.length - 1], xe = xs + 5.8, ze = laneZ(1, xe), k = 0.5523 * 5.8, slope = (laneZ(1, xe + 1) - laneZ(1, xe - 1)) / 2;
  for (let i = 1; i <= 24; i++) {
    const t = i / 24, u = 1 - t, b = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
    raw.push([b[0] * xs + b[1] * (xs + 0.02) + b[2] * (xe - k) + b[3] * xe, b[0] * zs + b[1] * (zs + k) + b[2] * (ze - k * slope) + b[3] * ze]);
  }
  // 3) 国道の東行き車線を端まで
  for (let x = xe + 1; x <= TRACK_LIMIT + 1; x += 1) raw.push([x, laneZ(1, x)]);
  // 弧長で等間隔に取り直す
  const P = [], len = [0];
  for (let i = 1; i < raw.length; i++) len.push(len[i - 1] + Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1]));
  const total = len[len.length - 1]; let j = 1;
  for (let s = 0; s <= total; s += DS) {
    while (len[j] < s) j++;
    const t = (s - len[j - 1]) / (len[j] - len[j - 1]);
    P.push([raw[j - 1][0] + (raw[j][0] - raw[j - 1][0]) * t, raw[j - 1][1] + (raw[j][1] - raw[j - 1][1]) * t]);
  }
  // 高さは格子状の段差を拾わないよう前後 1.5m でならす
  const y0 = P.map(([x, z]) => groundY(x, z)), y = y0.map((_, i) => { let a = 0, n = 0; for (let k = -3; k <= 3; k++) if (y0[i + k] !== undefined) { a += y0[i + k]; n++; } return a / n; });
  return { P, y, total: (P.length - 1) * DS };
}
const PATH = buildPath();
/** 経路上の位置 (端では直線で外挿) */
export function pathAt(s) {
  const n = PATH.P.length - 1, u = s / DS, i = Math.min(n - 1, Math.max(0, Math.floor(u))), t = u - i, a = PATH.P[i], b = PATH.P[i + 1];
  return [a[0] + (b[0] - a[0]) * t, PATH.y[i] + (PATH.y[i + 1] - PATH.y[i]) * t, a[1] + (b[1] - a[1]) * t];
}
const sFind = (hit) => PATH.P.findIndex(hit) * DS;

/** 1 回の閉塞に 1 台。加速度一定の区間列で s(t) を解析的に与える */
function hillRun(c, typeLen) {
  const sStop = sFind(([, z]) => z >= STOP_FRONT - typeLen / 2);
  const brakeT = HILL_SPEED / HILL_BRAKE, brakeD = HILL_SPEED ** 2 / (2 * HILL_BRAKE), cruiseT = (sStop - brakeD) / HILL_SPEED;
  const tStop = c.start + 14.5, tGo = c.end + 0.9;      // 桿が完全に上がってから動き出す
  const pullT = TURN_SPEED / PULL, sTurnEnd = sFind(([x, z]) => z > 5 && x > 8.2);
  const creepT = (sTurnEnd - sStop - TURN_SPEED ** 2 / (2 * PULL)) / TURN_SPEED, mergeT = (FLOW - TURN_SPEED) / MERGE;
  const segs = []; let t = tStop - brakeT - cruiseT, s = 0, v = HILL_SPEED;
  for (const [a, dur] of [[0, cruiseT], [-HILL_BRAKE, brakeT], [0, tGo - tStop], [PULL, pullT], [0, creepT], [MERGE, mergeT], [0, 1e3]]) { segs.push({ t, s, v, a }); s += v * dur + 0.5 * a * dur * dur; v = Math.max(0, v + a * dur); if (Math.abs(v) < 1e-9) v = 0; t += dur; }
  const last = segs[6], t1 = last.t + (PATH.total - last.s) / FLOW;
  return {
    t0: segs[0].t, t1, tStop, tGo, tMerge: segs[5].t, sStop,
    at(tt) { let k = segs.length - 1; while (k > 0 && segs[k].t > tt) k--; const g = segs[k], d = tt - g.t; return { s: g.s + g.v * d + 0.5 * g.a * d * d, v: Math.max(0, g.v + g.a * d), a: g.a, seg: k }; },
  };
}
export const HILL_TYPES = [2, 1];           // 閉塞 A = 軽トラック, B = ワゴン
const HILL_LEN = [3.3, 4.38];
export const HILL_RUNS = CLOSURES.map((c, i) => hillRun(c, HILL_LEN[i % 2]));
/** 坂の車の状態。走っていない時刻は null */
export function hillCar(i, railT) {
  const run = HILL_RUNS[i];
  for (const tt of [railT, railT - CYCLE, railT + CYCLE]) if (tt >= run.t0 && tt <= run.t1) {
    const m = run.at(tt);
    return { ...m, time: tt, indicator: m.seg >= 1 && m.seg <= 4 ? 1 : m.seg === 5 && tt < run.tMerge + 1.5 ? 1 : 0, brake: m.seg === 1 || m.seg === 2 ? 1 : 0 };
  }
  return null;
}

// ───────── 国道の車列 ─────────
/** 車線と共に動く座標での空き。合流する 2 台のために東行きへ隙間を用意する */
const mergeSlots = HILL_RUNS.map((r) => wrap(pathAt(r.at(r.tMerge + 12).s)[0] + TRACK_LIMIT - FLOW * (r.tMerge + 12), LOOP));
const EAST_TYPES = [0, 1, 2, 0, 3, 1, 0], WEST_TYPES = [0, 2, 0, 1, 0, 3, 1, 0];
export const LANE_CARS = [];
{
  let a = mergeSlots[0], b = mergeSlots[1]; let d = wrap(b - a, LOOP); if (d > LOOP / 2) { [a, b] = [b, a]; d = LOOP - d; }
  const from = b + 48, span = LOOP - d - 48 - 40, n = EAST_TYPES.length;         // 前 48m・後ろ 40m を空ける
  const jitter = [0, 0.22, -0.18, 0.26, -0.1, 0.16, 0];
  EAST_TYPES.forEach((type, i) => LANE_CARS.push({ type, dir: 1, u: from + span * (i + jitter[i]) / (n - 1), amp: 2.2 + (i * 37 % 10) * 0.16, k: 3 + (i * 5) % 4, ph: i * 2.399, seed: 0.137 + i * 0.618 }));
  const jw = [0.1, -0.24, 0.2, -0.08, 0.26, -0.2, 0.12, -0.05], m = WEST_TYPES.length;
  WEST_TYPES.forEach((type, i) => LANE_CARS.push({ type, dir: -1, u: LOOP * (i + jw[i]) / m + 31, amp: 2.4 + (i * 53 % 10) * 0.18, k: 3 + (i * 7) % 5, ph: i * 1.7 + 0.8, seed: 0.523 + i * 0.755 }));
}
/** 車線内のわずかな蛇行を含む走行線 */
export const laneCarZ = (c, x) => laneZ(c.dir, x) + 0.09 * Math.sin(x * 0.047 + c.seed * 40);
/** 車線を走る車の状態 { x, z, v } */
export function laneCar(c, time) {
  const w = TAU * c.k / CYCLE, q = wrap(c.u + FLOW * time + c.amp * Math.sin(w * time + c.ph), LOOP);
  const x = c.dir * (q - TRACK_LIMIT), v = FLOW + c.amp * w * Math.cos(w * time + c.ph);
  return { x, v, run: c.u + FLOW * time + c.amp * Math.sin(w * time + c.ph), z: laneCarZ(c, x) };
}
