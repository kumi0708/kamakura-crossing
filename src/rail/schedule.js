/**
 * 運行スケジュールと踏切の状態遷移
 *
 * すべて「周期内の時刻 t」の純粋関数として記述する。
 * これにより一時停止・スローモーション・巻き戻し・シークのどれでも、
 * 列車・警報機・遮断機・音が必ず同じ瞬間を指す。
 */
import { STATION, TRACK_LIMIT, CROSSING } from '../world/layout.js';

export const CYCLE = 240;            // 1 周期 (秒)
export const TRAIN_LENGTH = 25.4;    // 連結面を含む編成長 (m)
const CRUISE = 9.6;                  // 巡航速度 m/s (約 35km/h)
const BRAKE = 0.72, ACCEL = 0.68;    // 減速度・加速度 m/s²

/** 加速度一定の区間列から s(t), v(t), a(t) を解析的に求める */
function buildMotion(t0, s0, v0, dir, segments) {
  const segs = [];
  let t = t0, s = s0, v = v0;
  for (const { a, dur } of segs2(segments)) {
    segs.push({ t, s, v, a, dur });
    s += dir * (v * dur + 0.5 * a * dur * dur);
    v = Math.max(0, v + a * dur);
    t += dur;
  }
  const end = t;
  return {
    t0, t1: end, dir,
    at(tt) {
      if (tt < t0 || tt > end) return null;
      let k = segs.length - 1;
      while (k > 0 && segs[k].t > tt) k--;
      const g = segs[k], d = tt - g.t;
      const vel = Math.max(0, g.v + g.a * d);
      return { s: g.s + dir * (g.v * d + 0.5 * g.a * d * d), v: vel, a: g.a, dir };
    },
  };
}
const segs2 = (x) => x;

const brakeT = CRUISE / BRAKE, brakeD = (CRUISE * CRUISE) / (2 * BRAKE);
const accelT = CRUISE / ACCEL, accelD = (CRUISE * CRUISE) / (2 * ACCEL);

// A: 東から来て踏切を通過 → 駅に停車 → 西へ
const A_CENTER = 40;                                    // 編成中心が踏切を通る時刻
const aCruise = (0 - STATION.stopS - brakeD) / CRUISE;  // 踏切通過後の巡航時間
const aStart = A_CENTER - TRACK_LIMIT / CRUISE;
const aExit = (TRACK_LIMIT + STATION.stopS - accelD) / CRUISE;
const runA = buildMotion(aStart, TRACK_LIMIT, CRUISE, -1, [
  { a: 0, dur: TRACK_LIMIT / CRUISE + aCruise }, { a: -BRAKE, dur: brakeT }, { a: 0, dur: 20 },
  { a: ACCEL, dur: accelT }, { a: 0, dur: aExit },
]);
// B: 西から来て駅に停車 → 発車・加速しながら踏切を通過 → 東へ
const bStart = runA.t1 + 3;
const bCruise = (TRACK_LIMIT + STATION.stopS - brakeD) / CRUISE;
const runB = buildMotion(bStart, -TRACK_LIMIT, CRUISE, 1, [
  { a: 0, dur: bCruise }, { a: -BRAKE, dur: brakeT }, { a: 0, dur: 18 },
  { a: ACCEL, dur: accelT }, { a: 0, dur: (TRACK_LIMIT - STATION.stopS - accelD) / CRUISE },
]);
export const RUNS = [{ id: 'A', motion: runA }, { id: 'B', motion: runB }];

/** 指定の列車が踏切道を塞ぐ時間帯 [進入, 退出] を二分法で求める */
function occupancy(motion) {
  const solve = (target) => {
    let lo = motion.t0, hi = motion.t1;
    for (let i = 0; i < 60; i++) {
      const m = (lo + hi) / 2;
      if ((motion.at(m).s - target) * motion.dir < 0) lo = m; else hi = m;
    }
    return (lo + hi) / 2;
  };
  const edge = CROSSING.halfWidth + TRAIN_LENGTH / 2;
  return [solve(-motion.dir * edge), solve(motion.dir * edge)];
}

export const CrossingState = Object.freeze({
  OPEN: 'OPEN', WARNING: 'WARNING', LOWERING: 'LOWERING', CLOSED: 'CLOSED', PASSING: 'PASSING', CLEARING: 'CLEARING', RAISING: 'RAISING',
});
export const STATE_LABELS = {
  OPEN: '開放', WARNING: '警報開始', LOWERING: '遮断機 下降', CLOSED: '遮断・列車待ち', PASSING: '列車通過中', CLEARING: '通過完了', RAISING: '遮断機 上昇',
};
const LEAD = 27, WARN = 4.5, LOWER = 6.5, CLEAR = 1.4, RAISE = 5.5;

/** 踏切の閉塞イベント。各境界時刻は列車の運動から逆算する */
export const CLOSURES = RUNS.map(({ id, motion }) => {
  const [enter, exit] = occupancy(motion);
  const t0 = enter - LEAD;
  return {
    id, enter, exit, dir: motion.dir, start: t0, end: exit + CLEAR + RAISE,
    phases: [
      [CrossingState.WARNING, t0, t0 + WARN], [CrossingState.LOWERING, t0 + WARN, t0 + WARN + LOWER],
      [CrossingState.CLOSED, t0 + WARN + LOWER, enter], [CrossingState.PASSING, enter, exit],
      [CrossingState.CLEARING, exit, exit + CLEAR], [CrossingState.RAISING, exit + CLEAR, exit + CLEAR + RAISE],
    ],
  };
});

const ease = (x) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };
/** 遮断桿の角度係数。0 = 直立, 1 = 水平。下りきりと上がりきりで僅かに揺れ戻す */
function gateFactor(c, t, delay = 0) {
  const l0 = c.phases[1][1] + delay, l1 = c.phases[1][2];
  const r0 = c.phases[5][1], r1 = c.phases[5][2];
  if (t < l0) return 0;
  if (t < r0) {
    const k = ease((t - l0) / (l1 - l0));
    const s = t - l1;
    return k + (s > 0 ? -0.018 * Math.exp(-s * 2.2) * Math.sin(s * 9) : 0);
  }
  return 1 - ease((t - r0) / (r1 - r0));
}

const wrap = (t) => ((t % CYCLE) + CYCLE) % CYCLE;

/**
 * 時刻 t における鉄道全体の状態を返す純粋関数。
 * @returns {{ t, train: null | { id, s, v, a, dir, doors }, crossing: { state, progress, active, lampPhase, bell, gateEntry, gateExit, closure } , nextTrainIn }}
 */
export function evaluateRail(time) {
  const t = wrap(time);
  let train = null;
  for (const { id, motion } of RUNS) for (const tt of [t, t - CYCLE, t + CYCLE]) {
    const m = motion.at(tt);
    if (m) { train = { id, ...m, time: tt, doors: m.v === 0 ? 1 : 0 }; break; }
  }
  const crossing = { state: CrossingState.OPEN, progress: 0, active: false, lampPhase: 0, bell: false, gateEntry: 0, gateExit: 0, closure: null, elapsed: 0 };
  for (const c of CLOSURES) for (const tt of [t, t - CYCLE, t + CYCLE]) {
    if (tt < c.start || tt >= c.end) continue;
    for (const [state, a, b] of c.phases) if (tt >= a && tt < b) { crossing.state = state; crossing.progress = (tt - a) / (b - a); }
    crossing.closure = c;
    crossing.elapsed = tt - c.start;
    // 警報灯と警報音は最後尾の通過後に止まる
    crossing.active = tt < c.phases[4][2];
    crossing.bell = crossing.active;
    crossing.lampPhase = crossing.active ? (Math.floor((tt - c.start) / 0.6) % 2 === 0 ? 1 : 2) : 0;
    crossing.gateEntry = gateFactor(c, tt, 0);
    crossing.gateExit = gateFactor(c, tt, 1.6);
  }
  let nextTrainIn = Infinity;
  for (const c of CLOSURES) { const d = wrap(c.enter - t); if (d < nextTrainIn) nextTrainIn = d; }
  return { t, train, crossing, nextTrainIn };
}

/** 「列車を呼ぶ」で頭出しする時刻 (警報の 1.5 秒前) */
export function nextCallTime(t) {
  const now = wrap(t);
  const starts = CLOSURES.map((c) => wrap(c.start - 1.5)).sort((a, b) => a - b);
  return starts.find((s) => s > now + 0.5) ?? starts[0];
}
