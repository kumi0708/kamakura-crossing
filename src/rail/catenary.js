/**
 * 架線設備: 錆びた鋼管柱・片持ちの腕金・碍子・トロリ線・吊架線・ハンガー・き電線
 *
 * 電線は 1 つのメッシュに統合し、頂点シェーダーで「画面上の最小幅」を保証する。
 * 遠くの線が 1 画素を割り込んで明滅するのを、太さの側から防ぐ。
 */
import * as THREE from 'three/webgpu';
import { attribute, float, vec3, length, max, mix, step, positionWorld, vec4 } from 'three/tsl';
import { TRACK_LIMIT, STATION, groundY, railZ } from '../world/layout.js';
import { vnoise } from '../materials/noise.js';
import { thinLine } from '../world/streetFurniture.js';
import { Kit, seeded, trackPoint } from './track.js';

export const CONTACT_Y = 5.0;        // トロリ線の高さ
const MESSENGER_Y = 5.78, SAG = 0.52, FEEDER_Y = 6.62, SPAN = 32, MAST_D = 2.6;

/** 架線柱の位置 [x, 側(+1 海 / -1 山)] */
export const MASTS = (() => {
  const r = [];
  for (let x = -16 - SPAN * 13; x <= TRACK_LIMIT + 20; x += SPAN) r.push([x, x > STATION.x0 - 9 && x < STATION.x1 + 11 ? -1 : 1]);
  return r;
})();

function wireMaterial() {
  const m = new THREE.MeshStandardNodeMaterial();
  const r = attribute('wr', 'float'), solid = step(r, 0.0001);
  thinLine(m, { radius: r }); // 1 画素を下回る距離では、太らせた分だけ薄くする (碍子は wr = 0 で元の形のまま)
  m.colorNode = vec4(attribute('color', 'vec3').mul(vnoise(positionWorld.xy.mul(3)).mul(0.4).add(0.75)), 1);
  m.roughnessNode = mix(float(0.55), float(0.24), solid); m.metalnessNode = solid.oneMinus().mul(0.45);
  m.name = 'overheadWire';
  return m;
}

export async function create({ mats }) {
  const object = new THREE.Group(); object.name = 'catenary';
  const rnd = seeded(5150), colliders = [];
  const steel = new Kit(), wire = new Kit({ wr: 1 }), base = new Kit();
  const pipe = [0.215, 0.165, 0.13], pipeOld = [0.17, 0.115, 0.082], zinc = [0.34, 0.345, 0.34];
  const porcelain = [0.62, 0.60, 0.55], brown = [0.16, 0.055, 0.025], copper = [0.085, 0.075, 0.06], dark = [0.04, 0.042, 0.043];

  /** 太さを頂点シェーダーに任せる電線。pts は中心線 */
  const line = (pts, r, color, sides = 4) => {
    const T = new THREE.Vector3(), N = new THREE.Vector3(), Bn = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), alt = new THREE.Vector3(1, 0, 0);
    let prev = -1;
    pts.forEach((p, k) => {
      const a = pts[Math.max(0, k - 1)], b = pts[Math.min(pts.length - 1, k + 1)];
      T.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize(); N.crossVectors(Math.abs(T.y) > 0.9 ? alt : up, T).normalize(); Bn.crossVectors(T, N);
      const o = wire.count;
      for (let s = 0; s < sides; s++) { const c = Math.cos((s / sides) * 6.28318 + 0.785), i = Math.sin((s / sides) * 6.28318 + 0.785); wire.vert(p[0], p[1], p[2], N.x * c + Bn.x * i, N.y * c + Bn.y * i, N.z * c + Bn.z * i, 0, 0, color, { wr: r }); }
      if (prev >= 0) for (let s = 0; s < sides; s++) { const t = (s + 1) % sides; wire.tri(prev + s, prev + t, o + s); wire.tri(o + s, prev + t, o + t); }
      prev = o;
    });
  };
  /** ひだ付きの碍子 (a→b の向き) */
  const insulator = (a, b, r, n, color) => {
    const A = new THREE.Vector3(...a), D = new THREE.Vector3(...b).sub(A), L = D.length(), pr = [];
    for (let k = 0; k < n; k++) { const y0 = (k / n) * L, h = L / n; pr.push(new THREE.Vector2(r * 0.42, y0 + h * 0.06), new THREE.Vector2(r, y0 + h * 0.34), new THREE.Vector2(r * 0.94, y0 + h * 0.48), new THREE.Vector2(r * 0.42, y0 + h * 0.62)); }
    pr.push(new THREE.Vector2(r * 0.42, L));
    wire.add(new THREE.LatheGeometry(pr, 8), new THREE.Matrix4().compose(A, new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), D.normalize()), new THREE.Vector3(1, 1, 1)), color, { wr: 0 });
  };

  // 曲線では弦が線路中心から外れるので、支持点を外側へずらして打ち消す
  const off = MASTS.map(([x], i) => {
    const dev = [];
    if (i > 0) dev.push((railZ(MASTS[i - 1][0]) + railZ(x)) / 2 - railZ((MASTS[i - 1][0] + x) / 2));
    if (i < MASTS.length - 1) dev.push((railZ(MASTS[i + 1][0]) + railZ(x)) / 2 - railZ((MASTS[i + 1][0] + x) / 2));
    const m = dev.reduce((a, b) => a + b, 0) / dev.length;
    return Math.max(-0.32, Math.min(0.32, -m * 0.5)) + (i % 2 ? 0.13 : -0.13);
  });

  const hang = [], feed = [];
  MASTS.forEach(([x, side], i) => {
    const near = Math.abs(x) < 180, seg = near ? 12 : 6;
    const w = trackPoint(x, side * MAST_D), gy = groundY(w.x, w.z), c = trackPoint(x, off[i]);
    const lean = (rnd() - 0.5) * 0.012;
    // 局所座標: z- が線路方向 (side に応じて反転), y は絶対高さ
    const yaw = w.angle + (side > 0 ? 0 : Math.PI); steel.at(w.x, 0, w.z, yaw); base.at(w.x, 0, w.z, yaw);
    const dz = side * off[i] - MAST_D;                                   // 線路中心の架線位置 (局所 z)
    const P = (lx, ly, lz) => new THREE.Vector3(lx, ly, lz).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw).add(new THREE.Vector3(w.x, 0, w.z)).toArray();
    base.cyl(0.27, 0.25, 0.62, near ? 14 : 8, 0, gy - 0.2, 0, [0.72, 0.70, 0.65]);
    // 柱 (基部は錆が濃い)。継手のバンドで 2 段の径
    const tone = 0.85 + rnd() * 0.3, col = (_, y) => { const t = Math.min(1, Math.max(0, (y + 1.7) / 1.1)); return pipe.map((v, k) => (pipeOld[k] * (1 - t) + v * t) * tone); };
    steel.add(new THREE.CylinderGeometry(0.098, 0.105, 3.6, seg, 4, true), Kit.pose(0, gy + 1.8, 0, 0, 0, lean), col);
    steel.cyl(0.08, 0.075, 3.35, seg, 0, gy + 5.2, 0, pipe.map((v) => v * tone), 0, 0, lean);
    steel.cyl(0.115, 0.115, 0.12, seg, 0, gy + 3.58, 0, pipeOld);
    if (near) { steel.cyl(0.16, 0.16, 0.025, seg, 0, gy + 0.13, 0, pipeOld); for (let k = 0; k < 4; k++) steel.box(0.03, 0.14, 0.012, Math.cos(k * 1.57 + 0.78) * 0.13, gy + 0.2, Math.sin(k * 1.57 + 0.78) * 0.13, pipeOld, -k * 1.57 - 0.78); }
    // 水平の腕金 (上) と斜めの支え
    const armY = MESSENGER_Y + 0.2, tip = dz - 0.42;
    steel.rod([0, armY, -0.08], [0, armY, tip], 0.03, seg > 6 ? 8 : 5, zinc, false);
    steel.rod([0, armY + 0.62, -0.05], [0, armY + 0.03, dz * 0.72], 0.012, 5, pipeOld);
    steel.rod([0, armY - 0.95, -0.07], [0, armY - 0.03, dz * 0.42], 0.02, 6, zinc);
    for (const y of [armY, armY - 0.95, armY + 0.62]) steel.cyl(0.1, 0.1, 0.07, seg, 0, y, 0, pipeOld);
    // 吊架線の碍子 (腕金の下)
    steel.box(0.05, 0.05, 0.07, 0, armY - 0.035, dz, zinc);
    insulator(P(0, armY - 0.04, dz), P(0, MESSENGER_Y + 0.015, dz), 0.055, 2, i % 3 ? porcelain : brown);
    // 振止金具: 下側の短い腕がトロリ線を引く
    steel.rod([0, CONTACT_Y + 0.42, -0.07], [0, CONTACT_Y + 0.42, -0.62], 0.02, 6, zinc);
    steel.cyl(0.1, 0.1, 0.06, seg, 0, CONTACT_Y + 0.42, 0, pipeOld);
    insulator(P(0, CONTACT_Y + 0.42, -0.62), P(0, CONTACT_Y + 0.42, -0.92), 0.06, 4, brown);
    steel.rod([0, CONTACT_Y + 0.42, -0.92], [0, CONTACT_Y + 0.40, dz + 0.55], 0.016, 6, zinc);
    steel.rod([0, CONTACT_Y + 0.40, dz + 0.6], [0, CONTACT_Y + 0.02, dz], 0.009, 5, zinc);
    // き電線: 柱頂の横木に載せたピン碍子
    steel.box(0.07, 0.07, 0.62, 0, FEEDER_Y - 0.2, 0.12, pipeOld);
    insulator(P(0, FEEDER_Y - 0.165, 0.32), P(0, FEEDER_Y, 0.32), 0.06, 2, porcelain);
    insulator(P(0, FEEDER_Y - 0.165, -0.12), P(0, FEEDER_Y - 0.02, -0.12), 0.05, 2, brown);
    steel.at();
    hang.push([c.x, c.z]); feed.push(P(0, FEEDER_Y, 0.32));
    colliders.push({ type: 'circle', x: w.x, z: w.z, r: 0.24, y0: gy - 0.2, y1: 7 });
  });

  // 電線。範囲外へは終点の柱から真っ直ぐ延長する
  const lerp = (a, b, t) => a + (b - a) * t;
  for (let i = 0; i < MASTS.length - 1; i++) {
    const [ax, az] = hang[i], [bx, bz] = hang[i + 1], far = Math.abs((ax + bx) / 2) > 180, n = far ? 8 : 18;
    const my = (t) => MESSENGER_Y - SAG * 4 * t * (1 - t);
    line([[ax, CONTACT_Y, az], [bx, CONTACT_Y, bz]], 0.012, copper);
    line(Array.from({ length: n + 1 }, (_, k) => [lerp(ax, bx, k / n), my(k / n), lerp(az, bz, k / n)]), 0.012, dark);
    const hangers = Math.round(SPAN / 5);
    for (let k = 0; k < hangers; k++) { const t = (k + 0.5) / hangers, x = lerp(ax, bx, t), z = lerp(az, bz, t); line([[x, CONTACT_Y, z], [x, my(t), z]], 0.005, dark, 3); }
    const f0 = feed[i], f1 = feed[i + 1];
    line(Array.from({ length: n + 1 }, (_, k) => { const t = k / n; return [lerp(f0[0], f1[0], t), lerp(f0[1], f1[1], t) - 0.42 * 4 * t * (1 - t), lerp(f0[2], f1[2], t)]; }), 0.014, dark);
  }

  const metal = mats.world('paintedMetal', { vertexTint: true, rust: 0.3 });
  object.add(steel.mesh(metal, { cast: true, name: 'masts' }));
  const wm = wire.mesh(wireMaterial(), { receive: false, name: 'wires' }); wm.renderOrder = 8; object.add(wm); // 半透明の縁を海より後に描く
  object.add(base.mesh(mats.world('concrete', { vertexTint: true }), { name: 'mastBases' }));
  return { object, colliders };
}
