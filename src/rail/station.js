/**
 * 潮見坂駅: 海側の片面ホーム 1 本の小さな無人駅
 *
 * ホームは線路の曲線に沿って掃引する。以下、x = 線路方向, d = 線路中心からの海側オフセット。
 * 上屋・ベンチ・駅名標などは「ホーム面上の局所座標」で組み、trackPoint() で曲線へ載せる。
 */
import * as THREE from 'three/webgpu';
import { attribute, float, vec2, vec3, texture, positionWorld, abs, fract, floor, smoothstep, max, mix, step, exp, length, normalize, cameraViewMatrix, uv, fwidth } from 'three/tsl';
import { STATION, groundY } from '../world/layout.js';
import { vnoise, hash21 } from '../materials/noise.js';
import { Kit, sweep, range, seeded, trackPoint } from './track.js';
import { panel, weather, text, canvasTexture } from './crossing.js';

export const STATION_NAME = '潮見坂';
const { x0: X0, x1: X1, y: Y } = STATION, D0 = 1.45, D1 = 4.2, RAMP = 9;
const SHELTER = [-153, -131], LAMP_X = [-167, -120, X1 + 1.5];

/** ホーム面の高さ。東端は歩いて上がる斜路 */
const topY = (x, d = D1) => { const t = Math.min(1, Math.max(0, (x - X1) / RAMP)); return Y + (groundY(X1 + RAMP, trackPoint(X1 + RAMP, 3).z) + 0.02 - Y) * t; };

const ATLAS = [1024, 1024];
const R = { name: [0, 0, 1024, 420], table: [0, 420, 400, 560], notice: [400, 420, 300, 420], poster: [700, 420, 324, 420], lead: [400, 840, 624, 140] };
function drawBoards() {
  const cv = document.createElement('canvas'); [cv.width, cv.height] = ATLAS; const g = cv.getContext('2d'), rnd = seeded(142);
  const rect = (r, c) => { g.fillStyle = c; g.fillRect(...r); };
  rect(R.name, '#ece9dd');
  text(g, STATION_NAME, 512, 120, 150, '#1c2f3d', { weight: 800, width: 700 }); text(g, 'しおみざか', 512, 226, 46, '#1c2f3d', { weight: 600 });
  g.fillStyle = '#2b7a8c'; g.fillRect(0, 268, 1024, 50); g.fillStyle = '#e9a93a'; g.fillRect(442, 268, 140, 50);
  text(g, 'SHIOMIZAKA', 512, 293, 27, '#1c2f3d', { weight: 700 });
  text(g, '◀ 浜灯台', 60, 366, 48, '#1c2f3d', { weight: 700, align: 'left' }); text(g, '松ヶ崎口 ▶', 964, 366, 48, '#1c2f3d', { weight: 700, align: 'right' });
  // 時刻表
  rect(R.table, '#f0ede2'); g.fillStyle = '#2b7a8c'; g.fillRect(0, 420, 400, 64); text(g, '電車の時刻', 200, 453, 36, '#f4f0e4', { weight: 800 });
  for (let h = 5; h <= 23; h++) { const y = 502 + (h - 5) * 24.6; g.fillStyle = h % 2 ? '#e2ded0' : '#f0ede2'; g.fillRect(14, y - 11, 372, 24); text(g, String(h), 44, y + 2, 20, '#1c2f3d', { weight: 800 }); [6, 18, 30, 42, 54].forEach((m, i) => { if ((h === 5 && i < 3) || (h === 23 && i > 2)) return; text(g, String(m).padStart(2, '0'), 104 + i * 62, y + 2, 18, '#3a4348', { weight: 500 }); }); }
  rect(R.notice, '#ece8da'); text(g, 'のりば', 550, 474, 62, '#1c2f3d', { weight: 900 }); g.fillStyle = '#c33a26'; g.fillRect(424, 520, 252, 6);
  ['白線の内側で', 'お待ちください', '', '波しぶきの日は', '足元に注意'].forEach((t, i) => text(g, t, 550, 570 + i * 50, 36, '#2a3238', { width: 260 }));
  // 風景のポスター (自作の図案)
  { const [x, y, w, h] = R.poster, s = g.createLinearGradient(0, y, 0, y + h); s.addColorStop(0, '#5fb1d8'); s.addColorStop(0.48, '#dff0ee'); s.addColorStop(0.5, '#1f6f92'); s.addColorStop(1, '#3fa6a8'); g.fillStyle = s; g.fillRect(x, y, w, h); g.fillStyle = '#f6f3e6'; g.beginPath(); g.arc(x + 235, y + 90, 40, 0, 7); g.fill(); g.fillStyle = '#2f5a49'; g.beginPath(); g.moveTo(x, y + 212); g.quadraticCurveTo(x + 90, y + 150, x + 190, y + 212); g.fill(); text(g, '海まで三分', x + w / 2, y + 300, 52, '#fdf8e6', { weight: 800, width: 290 }); text(g, '潮風鉄道の夏', x + w / 2, y + 366, 34, '#fdf8e6', { weight: 600 }); }
  rect(R.lead, '#1f5f74'); text(g, '出口 ・ 踏切 ・ 海岸  ▶', 712, 912, 52, '#f2eee0', { weight: 800, width: 580 });
  for (const k in R) weather(g, R[k], rnd, 0.9);
  return canvasTexture(cv);
}

/** ホーム面: 縁石・白線・点字ブロックを 1 枚で描く。uv = (x, d) */
function platformMaterial(mats, U) {
  const m = new THREE.MeshStandardNodeMaterial(), s = mats.set('concrete'), p = uv(), d = p.y.sub(D0);
  const q = positionWorld.xz.mul(0.31), t = texture(s.color, q), sur = texture(s.surface, q);
  const n = vnoise(positionWorld.xz.mul(0.7)).mul(0.5).add(vnoise(positionWorld.xz.mul(5.3)).mul(0.3)).add(vnoise(positionWorld.xz.mul(37)).mul(0.2));
  const band = (a, b) => step(a, d).mul(step(d, b));
  let a = t.rgb.mul(t.rgb).mul(vec3(0.76, 0.72, 0.65)).mul(n.mul(0.5).add(0.62));
  // 縁石は 1m ごと、床は 4m ごとの目地
  const coping = band(-1, 0.32), fw = max(fwidth(p.x), 0.004);
  const joint = (k) => smoothstep(fw.add(0.006), 0.003, abs(fract(p.x.div(k).add(0.5)).sub(0.5)).mul(k)).mul(float(0.01).div(fw).min(1));
  a = mix(a, t.rgb.mul(t.rgb).mul(vec3(0.96, 0.92, 0.84)), coping.mul(0.8));
  a = a.mul(max(coping.mul(joint(1)), coping.oneMinus().mul(joint(4))).mul(-0.75).add(1)).mul(smoothstep(0.02, 0.008, abs(d.sub(0.32))).mul(-0.6).add(1));
  // 白線 (擦り減り)
  a = mix(a, vec3(0.66, 0.65, 0.61), band(0.62, 0.74).mul(smoothstep(0.72, 0.5, n)));
  // 点字ブロック 30cm 角・突起 5×5
  const tile = vec2(p.x.div(0.3), d.sub(0.84).div(0.3)), dome = length(fract(tile.mul(5)).sub(0.5)), tb = band(0.84, 1.14);
  const edge = max(abs(fract(tile.x).sub(0.5)), abs(tile.y.sub(0.5))), far = smoothstep(0.02, 0.05, fwidth(p.x));
  const yel = mix(vec3(0.56, 0.36, 0.045), vec3(0.44, 0.31, 0.09), hash21(vec2(floor(tile.x), 3))).mul(mix(smoothstep(0.34, 0.24, dome).mul(0.42).add(0.7), float(0.84), far)).mul(smoothstep(0.5, 0.47, edge).mul(0.5).add(0.5)).mul(n.mul(0.4).add(0.78));
  a = mix(a, yel, tb.mul(smoothstep(0.86, 0.74, n)));
  // 海側の縁に溜まる砂
  a = mix(a, vec3(0.31, 0.27, 0.2), smoothstep(1.7, 2.75, d).mul(n).mul(0.75)).toVar();
  m.colorNode = a;
  // 夜の灯りだまり。実光源を増やさず、灯具の真下の照度を解析的に足す
  let pool = smoothstep(SHELTER[0] - 2.2, SHELTER[0] + 0.6, p.x).mul(smoothstep(SHELTER[1] + 2.2, SHELTER[1] - 0.6, p.x)).mul(exp(d.sub(0.8).div(1.9).pow(2).negate())).mul(0.85);
  for (const lx of LAMP_X) pool = pool.add(exp(p.x.sub(lx).div(2.6).pow(2).add(d.sub(1.7).div(2.2).pow(2)).negate()).mul(0.7));
  m.emissiveNode = a.mul(vec3(1, 0.9, 0.7)).mul(pool).mul(U.night).mul(0.55);
  m.roughnessNode = float(0.88);
  const nt = sur.rg.mul(2).sub(1).mul(0.6); m.normalNode = normalize(cameraViewMatrix.transformDirection(normalize(vec3(nt.x, 1, nt.y))));
  m.name = 'platformTop';
  return m;
}

export async function create({ mats, U }) {
  const object = new THREE.Group(); object.name = 'station';
  const rnd = seeded(1142), colliders = [];
  const top = new Kit(), wall = new Kit(), metal = new Kit(), wood = new Kit(), sign = new Kit(), lamp = new Kit();
  const xs = [...range(X0, X1, 2), ...range(X1, X1 + RAMP, 1.5).slice(1)];

  // ── ホーム本体 ──
  // 上面と、線路側に張り出した縁石 (高さ 16cm)。壁は 8cm 奥
  const tops = (d) => ({ d, y: 0 });
  sweep(top, [tops(D0), tops(D1)], xs, { dy: (x) => topY(x) });
  sweep(wall, [{ d: D0 + 0.09, y: -0.16, hard: true }, { d: D0, y: -0.16, hard: true }, { d: D0, y: 0, hard: true }], xs, { dy: (x) => topY(x), color: [1.05, 1.0, 0.92] });
  sweep(wall, [{ d: D0 + 0.09, y: -0.5, hard: true }, { d: D0 + 0.09, y: 0, hard: true }], xs, { dy: (x, d) => topY(x) - 0.16, color: [0.72, 0.68, 0.6] });
  // 上の帯の下端は線路の道床より深くする
  sweep(wall, [{ d: D0 + 0.09, y: -0.35, hard: true }, { d: D0 + 0.09, y: 0.35, hard: true }], range(X0, X1 + 5, 2), { color: [0.62, 0.57, 0.49] });
  // 海側の擁壁 (地面まで)
  const seaFoot = (x) => { const w = trackPoint(x, D1); return groundY(w.x, w.z + 0.1) - 0.25; };
  { let prev = null; for (const x of xs) { const w = trackPoint(x, D1), y1 = topY(x), y0 = Math.min(seaFoot(x), y1 - 0.05), k = 1 / Math.hypot(1, w.slope), a = wall.vert(w.x, y1, w.z, -w.slope * k, 0, k, x, 0, [0.95, 0.9, 0.82]), b = wall.vert(w.x, y0, w.z, -w.slope * k, 0, k, x, 1, [0.62, 0.6, 0.52]); if (prev) { wall.tri(prev[0], prev[1], a); wall.tri(a, prev[1], b); } prev = [a, b]; } }
  { const a = trackPoint(X0, D0), b = trackPoint(X0, D1), v = [[a, Y], [b, Y], [a, -1.1], [b, -1.1]].map(([w, y]) => wall.vert(w.x, y, w.z, -1, 0, 0, 0, 0, [0.85, 0.8, 0.72])); wall.tri(v[0], v[2], v[1]); wall.tri(v[1], v[2], v[3]); }

  /** ホーム上の局所座標へ。局所 x = 線路方向, 局所 z = 海側 */
  const on = (x, d, ry = 0) => { const w = trackPoint(x, d); for (const k of [metal, wood, sign, lamp, wall]) k.at(w.x, topY(x), w.z, w.angle + ry); return w; };
  const P = Kit.pose, paint = [0.29, 0.32, 0.28], pale = [0.42, 0.44, 0.41], dark = [0.05, 0.05, 0.05], timber = [0.8, 0.74, 0.68], timberDark = [0.5, 0.44, 0.38], tin = [0.24, 0.30, 0.31], tinB = [0.30, 0.22, 0.16];

  // ── 海側の柵 ──
  for (let i = 0; ; i++) {
    const x = X0 + 0.3 + i * 2; if (x > X1 + RAMP - 1) break;
    const a = on(x, D1 - 0.12); metal.rod([0, -0.05, 0], [0, 1.08, 0], 0.028, 7, pale.map((v) => v * (0.85 + rnd() * 0.25)), false);
    if (x + 2 > X1 + RAMP - 1) break;
    const b = trackPoint(x + 2, D1 - 0.12), ya = topY(x), yb = topY(x + 2); metal.at();
    for (const h of [1.06, 0.72, 0.38]) metal.rod([a.x, ya + h, a.z], [b.x, yb + h, b.z], h > 1 ? 0.024 : 0.016, 6, pale.map((v) => v * (0.88 + rnd() * 0.2)));
  }

  // ── 上屋 (木造・波板トタンの片流れに近い切妻) ──
  const [S0, S1] = SHELTER, bays = 6, bay = (S1 - S0) / bays, eave = 2.55, ridge = 3.08, dF = D0 + 0.22, dR = 3.1, dB = D1 + 0.32, postD = [2.62, D1 - 0.42];
  for (let i = 0; i <= bays; i++) {
    const x = S0 + bay * i;
    for (const d of postD) {
      const h = d < 3 ? 2.86 : 2.68; on(x, d); wood.box(0.12, h, 0.12, 0, h / 2, 0, timber.map((v) => v * (0.85 + rnd() * 0.25))); wall.box(0.24, 0.16, 0.24, 0, 0.05, 0, [0.9, 0.87, 0.8]);
      if (d < 3) for (const s of [-1, 1]) if ((i > 0 || s > 0) && (i < bays || s < 0)) wood.add(new THREE.BoxGeometry(0.07, 0.62, 0.07), P(s * 0.24, 2.5, 0, 0, 0, -s * 0.8), timberDark);
    }
    // 垂木方向の梁
    on(x, 0); wood.add(new THREE.BoxGeometry(0.09, 0.13, dB - dF - 0.44), P(0, 2.53, (dB + dF) / 2), timberDark); wood.box(0.09, 0.42, 0.09, 0, 2.78, dR, timberDark);
  }
  // 桁は曲線に沿わせて 1 間ずつ
  for (let i = 0; i < bays; i++) for (const [d, y, h] of [[postD[0], 2.66, 0.14], [postD[1], 2.62, 0.14], [dF + 0.16, 2.5, 0.1], [dB - 0.16, 2.5, 0.1], [dR, 2.98, 0.1]]) { on(S0 + bay * (i + 0.5), d); wood.box(bay + 0.04, h, 0.09, 0, y, 0, timberDark); }
  // 波板。実形状の波で軒先の輪郭まで出す
  const roofX = range(S0 - 0.35, S1 + 0.35, 0.052), WK = (Math.PI * 2) / 0.21, wave = (x) => Math.sin(x * WK) * 0.014, waveSlope = (x) => Math.cos(x * WK) * 0.014 * WK;
  const sheet = (x) => { const k = Math.floor((x - S0) / 0.84), r = Math.abs(Math.sin(k * 127.1) * 43758.5) % 1, c = r > 0.86 ? tinB : tin; return c.map((v) => v * (0.8 + r * 0.45)); };
  for (const [f, pr] of [[1, [[dF - 0.06, eave], [dR, ridge], [dB, eave - 0.02]]], [-1, [[dB, eave - 0.032], [dR, ridge - 0.012], [dF - 0.06, eave - 0.012]]]]) sweep(metal, pr.map(([d, y]) => ({ d, y, hard: true })), roofX, { dy: (x) => Y + wave(x), grade: waveSlope, tint: f > 0 ? sheet : () => [0.2, 0.2, 0.19] });
  for (let i = 0; i < bays; i++) { on(S0 + bay * (i + 0.5), dR); metal.box(bay + 0.2, 0.03, 0.3, 0, ridge + 0.03, 0, tinB); on(S0 + bay * (i + 0.5), dB + 0.04); metal.cyl(0.05, 0.05, bay + 0.1, 8, 0, eave - 0.07, 0, paint, 0, 0, Math.PI / 2); }
  for (const x of [S0 + 0.3, S1 - 0.3]) { on(x, dB + 0.04); metal.rod([0, eave - 0.1, 0], [0, -0.9, -0.2], 0.03, 7, paint); }
  // 海側の腰板と妻側の板壁
  for (let i = 0; i < bays; i++) { if (i === 2) continue; on(S0 + bay * (i + 0.5), postD[1] + 0.02); wood.box(bay - 0.12, 0.95, 0.03, 0, 0.6, 0, [0.72, 0.68, 0.64]); wood.box(bay - 0.1, 0.05, 0.1, 0, 1.1, 0, timberDark); }
  on(S0, (postD[0] + postD[1]) / 2); wood.box(0.03, 2.1, postD[1] - postD[0] - 0.12, 0, 1.45, 0, [0.7, 0.66, 0.62]);

  // ── ベンチ 3 脚 ──
  for (const x of [S0 + 3.4, S0 + 9.6, S1 - 4]) {
    on(x, postD[1] - 0.36);
    for (const z of [-0.19, -0.05, 0.09]) wood.box(1.9, 0.035, 0.12, 0, 0.44, z, [0.95, 0.72, 0.5].map((v) => v * (0.8 + rnd() * 0.25)));
    for (const y of [0.66, 0.82]) wood.box(1.9, 0.11, 0.03, 0, y, 0.2, [0.95, 0.72, 0.5].map((v) => v * (0.8 + rnd() * 0.25)));
    for (const s of [-0.75, 0.75]) { metal.box(0.05, 0.42, 0.34, s, 0.21, -0.04, dark); metal.box(0.05, 0.9, 0.04, s, 0.45, 0.17, dark); }
  }

  // ── 駅名標 2 基・時刻表・掲示 ──
  const board = (x, d, r, w, h, y, ry = 0, both = true, legs = true) => {
    on(x, d, ry); metal.box(w + 0.07, h + 0.07, 0.05, 0, y, 0, paint);
    panel(sign, r, ATLAS, w, h, P(0, y, 0.0265)); if (both) panel(sign, r, ATLAS, w, h, P(0, y, -0.0265, 0, Math.PI));
    if (legs) for (const s of [-1, 1]) metal.box(0.06, y + h / 2 + 0.08, 0.06, s * (w / 2 + 0.05), (y + h / 2 + 0.08) / 2, 0, paint);
  };
  // 局所 +Z は海側なので、線路側から読む面は裏側にも貼って両面にする
  board(-160, 3.55, R.name, 1.75, 0.72, 1.55); board(-124, 3.55, R.name, 1.75, 0.72, 1.55);
  board(-129.4, 3.4, R.table, 0.6, 0.84, 1.45); board(-128.5, 3.4, R.notice, 0.5, 0.7, 1.5); board(X1 - 1.6, 3.7, R.lead, 1.5, 0.34, 2.05);
  board(S0 + bay * 2 + 0.75, postD[1] - 0.04, R.poster, 0.54, 0.7, 1.62, 0, true, false); board(S0 + bay * 4 + 0.7, postD[1] - 0.04, R.notice, 0.5, 0.7, 1.62, 0, true, false);
  // 乗車票の機械と屑籠
  on(-127.2, 3.6); metal.box(0.46, 1.25, 0.36, 0, 0.62, 0, [0.4, 0.38, 0.3]); metal.box(0.36, 0.3, 0.02, 0, 0.98, -0.185, dark); metal.box(0.5, 0.05, 0.42, 0, 1.27, 0, paint);
  on(S1 + 0.8, 3.75); metal.cyl(0.19, 0.22, 0.62, 10, 0, 0.33, 0, paint);

  // ── 照明: 上屋の蛍光灯と柱の外灯 ──
  for (let i = 0; i < bays; i += 1) { on(S0 + bay * (i + 0.5), 2.25); metal.box(1.25, 0.045, 0.15, 0, 2.5, 0, pale); lamp.add(new THREE.CylinderGeometry(0.018, 0.018, 1.16, 6, 1), P(0, 2.462, 0, 0, 0, Math.PI / 2), [0.8, 0.8, 0.78]); }
  for (const x of LAMP_X) {
    on(x, D1 - 0.35); metal.cyl(0.05, 0.036, 3.5, 9, 0, 1.75, 0, paint); metal.rod([0, 3.45, 0], [0, 3.62, -0.72], 0.022, 7, paint);
    metal.add(new THREE.CylinderGeometry(0.05, 0.2, 0.14, 14, 1, true), P(0, 3.6, -0.74), pale); lamp.add(new THREE.SphereGeometry(0.085, 12, 8), P(0, 3.54, -0.74), [0.8, 0.78, 0.7]);
    colliders.push((() => { const w = trackPoint(x, D1 - 0.35); return { type: 'circle', x: w.x, z: w.z, r: 0.15, y0: 0, y1: 4.5 }; })());
  }
  for (const k of [metal, wood, sign, lamp, wall]) k.at();

  // ── 統合 ──
  object.add(top.mesh(platformMaterial(mats, U), { name: 'platformTop' }));
  object.add(wall.mesh(mats.world('concreteWall', { vertexTint: true, scale: 0.8 }), { name: 'platformWall' }));
  object.add(metal.mesh(mats.world('paintedMetal', { vertexTint: true, rust: 0.3 }), { cast: true, name: 'stationMetal' }));
  object.add(wood.mesh(mats.world('wood', { vertexTint: true }), { cast: true, name: 'stationWood' }));
  const sm = new THREE.MeshStandardNodeMaterial({ map: drawBoards(), roughness: 0.6 }); sm.name = 'stationBoards';
  // 夜は上屋の灯りを受けて、板がほのかに読める
  sm.emissiveNode = texture(sm.map, uv()).rgb.mul(U.night).mul(0.08);
  object.add(sign.mesh(sm, { name: 'stationBoards' }));
  const lm = new THREE.MeshStandardNodeMaterial(); lm.colorNode = attribute('color', 'vec3'); lm.roughnessNode = float(0.35); lm.emissiveNode = vec3(1, 0.93, 0.78).mul(U.night).mul(9); lm.name = 'stationLamps';
  object.add(lamp.mesh(lm, { receive: false, name: 'stationLamps' }));

  // ホームの側面。曲線は 8m ごとの箱で近似する
  for (let x = X0 + 4; x < X1 + 4; x += 8) { const w = trackPoint(x, (D0 + D1) / 2); colliders.push({ type: 'box', cx: w.x, cz: w.z, hx: 4.1, hz: (D1 - D0) / 2, angle: w.angle, y0: -1.2, y1: topY(x) + 1.1 }); }
  return { object, colliders };
}
