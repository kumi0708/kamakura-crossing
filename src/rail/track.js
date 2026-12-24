/**
 * 軌道: レール・枕木・締結具・道床・踏切敷板・線路脇の草
 *
 * 断面は「線路中心からの法線方向オフセット d」と「レール頭頂からの高さ y」で定義し、
 * railZ(x) の曲線へ掃引する。このファイルの Kit と trackPoint は他の鉄道設備も共用する。
 */
import * as THREE from 'three/webgpu';
import {
  Fn, float, vec2, vec3, attribute, positionWorld, positionLocal, normalWorldGeometry, cameraViewMatrix, texture, uv,
  mix, smoothstep, abs, fract, floor, max, min, sin, length, step, normalize, exp, fwidth, clamp, transformNormalToView,
} from 'three/tsl';
import { railZ, RAIL_GAUGE, TRACK_LIMIT, CROSSING, groundY } from '../world/layout.js';
import { vnoise, hash21 } from '../materials/noise.js';

// ───────────────────────── 共用の道具 ─────────────────────────

/** シード付き乱数 (mulberry32) */
export function seeded(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** 線路の接線の角度と法線方向オフセット点。d>0 が海側 */
export function trackPoint(x, d = 0) {
  const s = (railZ(x + 0.25) - railZ(x - 0.25)) / 0.5, k = 1 / Math.hypot(1, s);
  return { x: x - s * k * d, z: railZ(x) + k * d, angle: -Math.atan(s), slope: s };
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1), _n = new THREE.Matrix3();

/** 静的ジオメトリの統合器。位置・法線・UV・頂点色と任意の属性を 1 つにまとめる */
export class Kit {
  /** @param {Record<string, number>} extra 追加属性の名前と要素数 */
  constructor(extra = {}) { this.p = []; this.n = []; this.t = []; this.c = []; this.i = []; this.extra = extra; this.x = Object.fromEntries(Object.keys(extra).map((k) => [k, []])); this.base = new THREE.Matrix4(); }
  get count() { return this.p.length / 3; }
  /** 以降に足す形状の親変換 */
  at(x = 0, y = 0, z = 0, ry = 0) { this.base.compose(_v.set(x, y, z), _q.setFromEuler(_e.set(0, ry, 0)), _s); return this; }
  vert(x, y, z, nx, ny, nz, u, v, color, ex) {
    this.p.push(x, y, z); this.n.push(nx, ny, nz); this.t.push(u, v); this.c.push(color[0], color[1], color[2]);
    for (const k in this.extra) { const e = ex?.[k]; for (let j = 0; j < this.extra[k]; j++) this.x[k].push(e === undefined ? 0 : Array.isArray(e) ? e[j] : e); }
    return this.count - 1;
  }
  tri(a, b, c) { this.i.push(a, b, c); }
  /** three のジオメトリを足す。color は [r,g,b] または (x,y,z)=>[r,g,b] */
  add(geo, matrix = null, color = [1, 1, 1], ex) {
    const m = _m.copy(this.base); if (matrix) m.multiply(matrix);
    const nm = _n.getNormalMatrix(m), P = geo.attributes.position, N = geo.attributes.normal, T = geo.attributes.uv, o = this.count, v = new THREE.Vector3(), w = new THREE.Vector3();
    for (let k = 0; k < P.count; k++) {
      v.fromBufferAttribute(P, k); const col = typeof color === 'function' ? color(v.x, v.y, v.z) : color;
      const e = typeof ex === 'function' ? ex(v.x, v.y, v.z) : ex;
      v.applyMatrix4(m); w.fromBufferAttribute(N, k).applyMatrix3(nm).normalize();
      this.vert(v.x, v.y, v.z, w.x, w.y, w.z, T ? T.getX(k) : 0, T ? T.getY(k) : 0, col, e);
    }
    if (geo.index) for (let k = 0; k < geo.index.count; k++) this.i.push(o + geo.index.getX(k)); else for (let k = 0; k < P.count; k++) this.i.push(o + k);
    geo.dispose();
    return this;
  }
  static pose(x, y, z, rx = 0, ry = 0, rz = 0) { return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(1, 1, 1)); }
  box(w, h, d, x, y, z, color, ry = 0, rx = 0, rz = 0, ex) { return this.add(new THREE.BoxGeometry(w, h, d), Kit.pose(x, y, z, rx, ry, rz), color, ex); }
  /** 端が見えない位置に使う円柱 (既定は蓋つき)。中心座標で置く */
  cyl(r0, r1, h, seg, x, y, z, color, rx = 0, ry = 0, rz = 0, open = false, ex) { return this.add(new THREE.CylinderGeometry(r1, r0, h, seg, 1, open), Kit.pose(x, y, z, rx, ry, rz), color, ex); }
  /** 2 点を結ぶ円柱 */
  rod(a, b, r, seg, color, open = true, r1 = r, ex) {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A), L = d.length();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    return this.add(new THREE.CylinderGeometry(r1, r, L, seg, 1, open), new THREE.Matrix4().compose(A.add(B).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1)), color, ex);
  }
  build() {
    const g = new THREE.BufferGeometry(), F = THREE.Float32BufferAttribute;
    g.setAttribute('position', new F(this.p, 3)); g.setAttribute('normal', new F(this.n, 3)); g.setAttribute('uv', new F(this.t, 2)); g.setAttribute('color', new F(this.c, 3));
    for (const k in this.extra) g.setAttribute(k, new F(this.x[k], this.extra[k]));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.i, 1) : new THREE.Uint16BufferAttribute(this.i, 1));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
  mesh(material, { cast = false, receive = true, name = '' } = {}) { const m = new THREE.Mesh(this.build(), material); m.castShadow = cast; m.receiveShadow = receive; m.name = name; m.matrixAutoUpdate = false; return m; }
}

/**
 * 断面 profile を線路に沿って掃引する。
 * @param {Kit} kit
 * @param {{d:number,y:number,color?:number[],ex?:object,hard?:boolean}[]} profile  面の表が左手側 (d の増加方向に進むとき上) になる順
 * @param {number[]} xs
 * @param {object} o dy(x,d) 高さの揺らぎ, grade(x,d) その線路方向の傾き (法線用), tint(x,d) 頂点色
 */
export function sweep(kit, profile, xs, { dy = null, color = [1, 1, 1], tint = null, grade = null } = {}) {
  const n = profile.length, segN = [];
  for (let j = 0; j < n - 1; j++) { const a = profile[j], b = profile[j + 1], L = Math.hypot(b.d - a.d, b.y - a.y) || 1; segN.push([-(b.y - a.y) / L, (b.d - a.d) / L]); }
  // 角の鋭い所は頂点を分ける
  const cols = [];
  for (let j = 0; j < n - 1; j++) {
    const nrm = (k) => { const o = k === j ? segN[j - 1] : segN[j + 1]; const s = segN[j]; if (!o || profile[k].hard || o[0] * s[0] + o[1] * s[1] < 0.72) return s; const L = Math.hypot(o[0] + s[0], o[1] + s[1]); return [(o[0] + s[0]) / L, (o[1] + s[1]) / L]; };
    cols.push([profile[j], nrm(j), profile[j + 1], nrm(j + 1)]);
  }
  for (const [a, na, b, nb] of cols) {
    let prev = null;
    for (const x of xs) {
      const c = trackPoint(x, 0), k = 1 / Math.hypot(1, c.slope), row = [];
      for (const [q, nn] of [[a, na], [b, nb]]) {
        const w = trackPoint(x, q.d), y = q.y + (dy ? dy(x, q.d) : 0);
        const g = grade ? grade(x, q.d) * nn[1] : 0, l = 1 / Math.hypot(1, g);
        row.push(kit.vert(w.x, y, w.z, (-c.slope * nn[0] - g) * k * l, nn[1] * l, (nn[0] - c.slope * g) * k * l, x, q.d, tint ? tint(x, q.d) : q.color ?? color, q.ex));
      }
      if (prev) { kit.tri(prev[0], prev[1], row[0]); kit.tri(row[0], prev[1], row[1]); }
      prev = row;
    }
  }
}

export const range = (a, b, step) => { const n = Math.max(1, Math.round((b - a) / step)), r = []; for (let i = 0; i <= n; i++) r.push(a + ((b - a) * i) / n); return r; };
/** 細かさを距離で変えた線路方向の刻み */
function stations(a, b, near, mid, far) {
  const cuts = [a, -160, -60, 60, 160, b].filter((v) => v >= a && v <= b), out = [];
  for (let i = 0; i < cuts.length - 1; i++) { const m = Math.abs((cuts[i] + cuts[i + 1]) / 2); const r = range(cuts[i], cuts[i + 1], m < 60 ? near : m < 160 ? mid : far); if (i) r.shift(); out.push(...r); }
  return out;
}

export const RAIL_OFFSET = RAIL_GAUGE / 2 + 0.0325;   // 頭部中心までの距離
export const JOINT_SPACING = 10;                       // レール継目の間隔 (x = 5 + 10k)
export const SLEEPER_PITCH = 0.62;
const END = TRACK_LIMIT + 30, HW = CROSSING.halfWidth;

/** 道床表面の高さ。上面 -0.17、裾は地面へ */
const BED = [[-2.62, 0.015], [-2.3, -0.012], [-1.95, -0.05], [-1.6, -0.115], [-1.3, -0.16], [-0.9, -0.172], [-0.45, -0.168], [0, -0.176], [0.45, -0.168], [0.9, -0.172], [1.3, -0.16], [1.6, -0.115], [1.95, -0.05], [2.3, -0.008], [2.7, -0.009], [2.95, -0.25]];
export function bedY(d) {
  let i = 1; while (i < BED.length - 1 && BED[i][0] < d) i++;
  const [a, ya] = BED[i - 1], [b, yb] = BED[i];
  return ya + (yb - ya) * Math.min(1, Math.max(0, (d - a) / (b - a)));
}

// ───────────────────────── 素材 ─────────────────────────

/** レール: 頭頂の走行帯だけ磨かれた鉄、ほかは錆。rp = (頭部中心からの横位置, 頭部の露出度) */
function railMaterial(mats) {
  const m = new THREE.MeshStandardNodeMaterial(), s = mats.set('paintedMetal');
  const rp = attribute('rp', 'vec2'), p = positionWorld;
  const tex = texture(s.color, vec2(p.x.mul(0.7), p.y.mul(3).add(p.z.mul(1.3))));
  const n1 = vnoise(vec2(p.x.mul(0.9), rp.x.mul(260))), n2 = vnoise(vec2(p.x.mul(14), rp.x.mul(700)));
  // 走行帯の幅は場所によって少し揺れる
  const edge = rp.x.abs().add(vnoise(vec2(p.x.mul(2.1), 3.7)).sub(0.5).mul(0.007)).add(n2.sub(0.5).mul(0.004));
  const band = smoothstep(0.0265, 0.021, edge).mul(smoothstep(0.55, 0.95, rp.y)).toVar();
  // 継目の遊間 (約 6mm) と潰れた端部
  const jd = abs(fract(p.x.sub(5).div(JOINT_SPACING).add(0.5)).sub(0.5)).mul(JOINT_SPACING);
  const gap = smoothstep(0.0045, 0.003, jd).mul(step(0.3, rp.y));
  const rust = mix(vec3(0.052, 0.026, 0.015), vec3(0.20, 0.092, 0.042), tex.a.mul(0.75).add(vnoise(p.xz.mul(3.1)).mul(0.25)));
  const steel = mix(vec3(0.44, 0.42, 0.39), vec3(0.62, 0.61, 0.59), n1);
  m.colorNode = mix(mix(rust, steel, band), vec3(0.006), gap);
  m.metalnessNode = band.mul(0.96).mul(gap.oneMinus());
  m.roughnessNode = mix(float(0.9), n1.mul(0.13).add(n2.mul(0.08)).add(0.13), band);
  m.name = 'rail';
  return m;
}

/** 枕木: 防腐剤の染みた古木。seed (インスタンスごと) で木目をずらす */
function sleeperMaterial(mats) {
  const m = new THREE.MeshStandardNodeMaterial(), s = mats.set('wood'), seed = attribute('seed', 'vec3'), p = uv();
  const q = vec2(p.x.mul(0.92).add(0.04).add(floor(seed.x.mul(8))).div(8), p.y.div(1.6).add(seed.y));
  const c = texture(s.color, q), f = texture(s.surface, q);
  const plate = smoothstep(0.34, 0.06, abs(p.y.abs().sub(RAIL_OFFSET)));
  const grain = c.rgb.mul(c.rgb);
  const dust = vnoise(positionWorld.xz.mul(7)).mul(vnoise(positionWorld.xz.mul(1.3)));
  // 端の割れ
  const split = smoothstep(0.5, 0.8, vnoise(vec2(p.x.mul(9).add(seed.x.mul(50)), p.y.mul(1.4)))).mul(smoothstep(0.7, 1.05, p.y.abs()));
  let a = mix(grain.mul(vec3(1.05, 0.98, 0.92)), vec3(0.17, 0.082, 0.042).mul(c.a.add(0.4)), plate.mul(0.62));
  a = mix(a, vec3(0.21, 0.185, 0.155), dust.mul(0.55)).mul(split.mul(-0.75).add(1));
  m.colorNode = a.mul(seed.z.mul(0.42).add(0.36));
  m.roughnessNode = float(0.92); m.aoNode = f.a; m.name = 'sleeper';
  return m;
}

/** 踏切敷板: 線路方向の黄土色の帯と黒い目地。塗膜は車輪の通り道から剥げる */
function deckMaterial(mats) {
  const m = new THREE.MeshStandardNodeMaterial(), s = mats.set('asphalt'), p = positionWorld;
  const col = Fn(() => {
    const d = p.z, ad = abs(d), x = p.x;
    const inner = step(ad, 0.52);
    const pc = mix(ad.sub(0.6105).div(0.298), d.add(0.4685).div(0.23425), inner).toVar();   // 板の番号
    const pw = mix(float(0.298), float(0.23425), inner);
    const id = floor(pc).add(inner.mul(20)).add(step(0, d).mul(40)).toVar();
    const fz = abs(fract(pc.add(0.5)).sub(0.5)).mul(pw);                  // 板の縁までの距離 (m)
    const bx = fract(x.add(hash21(vec2(id, 3.7)).mul(2.3)).div(2.3)).toVar();
    const fx = min(bx, bx.oneMinus()).mul(2.3).toVar();
    const wob = vnoise(p.xz.mul(vec2(3, 17))).sub(0.5).mul(0.006);
    // 画素より細い線は、幅の比だけ薄めて明滅を防ぐ
    const fw = max(fwidth(d), 0.0015), fwx = max(fwidth(x), 0.0015);
    const aa = (w, dist, f) => clamp(float(w).sub(dist).div(f).add(0.5), 0, 1).mul(min(float(2 * w).div(f), 1));
    const line = aa(0.021, fz.add(wob), fw);                              // 黒く塗られた目地帯
    const groove = max(aa(0.0095, fz.add(wob.mul(0.5)), fw), aa(0.0048, fx, fwx).mul(0.8));
    // 塗膜の残り方: 大小のノイズ + 車輪の通り道 + 板ごとの個体差
    const lane = (c) => exp(x.sub(c).div(0.24).pow(2).negate());
    const lanes = lane(-2.75).add(lane(-1.3)).add(lane(1.25)).add(lane(2.7));
    const n = vnoise(p.xz.mul(vec2(2.2, 3.1))).mul(0.42).add(vnoise(p.xz.mul(vec2(9, 13))).mul(0.3)).add(vnoise(p.xz.mul(41)).mul(0.18)).add(vnoise(p.xz.mul(130)).mul(0.1)).toVar();
    const wear = n.add(lanes.mul(0.17)).add(hash21(vec2(id, 9.1)).sub(0.5).mul(0.13)).add(smoothstep(0.03, 0.0, fx).mul(0.12));
    const outer = smoothstep(2.092, 2.104, ad.add(wob));                  // 外側は舗装の擦り付け
    const pave = step(2.1, ad);
    const paint = smoothstep(0.72, 0.67, wear).mul(outer.oneMinus()).toVar();
    const thin = smoothstep(0.44, 0.7, wear);                            // 擦れて薄くなった部分
    const t = texture(s.color, p.xz.mul(0.42)), base = t.rgb.mul(t.rgb).mul(1.15).add(0.012);
    const ochre = mix(vec3(0.46, 0.275, 0.062), vec3(0.36, 0.215, 0.07), vnoise(p.xz.mul(1.1))).mul(mix(float(1), float(0.68), thin)).mul(t.a.mul(0.5).add(0.72));
    let a = mix(base.mul(mix(float(1), float(0.74), pave)), mix(ochre, vec3(0.022, 0.021, 0.02), line), paint.mul(mix(float(1), float(0.72), thin)));
    // タイヤ痕と砂埃
    const skid = vnoise(vec2(x.mul(9), d.mul(0.8))).mul(lanes);
    a = a.mul(skid.mul(-0.5).add(1));
    a = mix(a, vec3(0.30, 0.255, 0.19), vnoise(p.xz.mul(0.8).add(9)).mul(vnoise(p.xz.mul(6))).mul(0.32));
    // レール際の鉄粉
    a = mix(a, vec3(0.15, 0.066, 0.028), smoothstep(0.13, 0.02, abs(ad.sub(RAIL_OFFSET)).sub(0.03)).mul(0.6).mul(n.add(0.35)));
    // 固定ボルトの座ぐり
    const bz = abs(fz.sub(pw.mul(0.5))), br = length(vec2(fx.sub(0.075), bz)).toVar();
    a = a.mul(smoothstep(0.024, 0.02, br).mul(smoothstep(0.004, 0.012, br)).mul(pave.oneMinus()).mul(-0.72).add(1));
    a = mix(a, vec3(0.012, 0.011, 0.01), groove.mul(pave.oneMinus()));
    // 縁の立ち上がりはコンクリートの地肌
    const e = texture(s.color, vec2(x.add(d).mul(0.5), p.y.mul(0.5)));
    a = mix(e.rgb.mul(e.rgb).mul(vec3(1.9, 1.75, 1.5)), a, step(0.6, normalWorldGeometry.y));
    return a.mul(smoothstep(-0.05, -0.006, p.y).mul(0.86).add(0.14));      // 溝の底は暗い
  })();
  m.colorNode = col;
  m.roughnessNode = float(0.72).add(vnoise(p.xz.mul(5)).mul(0.22));
  const sur = texture(s.surface, p.xz.mul(0.42)).rg.mul(2).sub(1);
  const n = normalWorldGeometry;
  m.normalNode = normalize(cameraViewMatrix.transformDirection(normalize(n.add(vec3(sur.x, 0, sur.y).mul(n.y.mul(0.5))))));
  m.name = 'crossingDeck';
  return m;
}

/** 線路脇の草。揺れは U.time だけで決まる */
function weedMaterial(U) {
  const m = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide });
  const h = attribute('sway', 'float'), wp = positionLocal;
  const ph = wp.x.mul(1.7).add(wp.z.mul(2.3));
  const gust = sin(U.time.mul(1.15).add(ph.mul(0.35))).mul(0.5).add(0.75);
  const sway = gust.mul(0.62).add(sin(U.time.mul(4.3).add(ph.mul(3))).mul(0.22)).mul(U.windPower).mul(h.mul(h)).mul(0.11);
  m.positionNode = wp.add(vec3(U.wind.x, 0, U.wind.z).mul(sway)).sub(vec3(0, sway.mul(0.3), 0));
  m.colorNode = attribute('color', 'vec3').mul(h.mul(0.75).add(0.45));
  m.normalNode = transformNormalToView(normalize(vec3(0, 1, 0).add(attribute('normal', 'vec3').mul(0.55))));
  m.roughnessNode = float(0.75); m.name = 'trackWeed';
  return m;
}

// ───────────────────────── 組み立て ─────────────────────────

export async function create({ mats, U, quality }) {
  const object = new THREE.Group(); object.name = 'track';
  const rnd = seeded(1993), detail = quality?.detail ?? 1;

  // ── レール ──
  const half = [[0, 0, 1], [0.017, -0.0004, 1], [0.0255, -0.0028, 1], [0.0305, -0.008, 0.75], [0.0325, -0.0145, 0.3], [0.0325, -0.031, 0], [0.0105, -0.0415, 0], [0.0072, -0.055, 0], [0.0072, -0.106, 0], [0.0125, -0.117, 0], [0.061, -0.13, 0], [0.061, -0.14, 0]];
  const rail = new Kit({ rp: 2 });
  const xsRail = [...range(-END, -160, 4), ...range(-160, -28, 2).slice(1), ...range(-28, 78, 6).slice(1), ...range(78, 160, 2.5).slice(1), ...range(160, END, 5).slice(1)];
  for (const side of [-1, 1]) {
    const prof = [...half.slice(1).reverse().map(([d, y, p]) => ({ d: side * RAIL_OFFSET - d, y, ex: { rp: [-d, p] } })), ...half.map(([d, y, p]) => ({ d: side * RAIL_OFFSET + d, y, ex: { rp: [d, p] } }))];
    sweep(rail, prof, xsRail);
    // 継目板とボルト
    for (let x = 5 - Math.floor((END + 5) / JOINT_SPACING) * JOINT_SPACING; x < END; x += JOINT_SPACING) {
      const near = Math.abs(x) < 62;
      for (const f of near ? [-1, 1] : [-side]) {
        const w = trackPoint(x, side * RAIL_OFFSET + f * 0.0165);
        rail.at(w.x, 0, w.z, w.angle);
        rail.box(0.48, 0.066, 0.019, 0, -0.081, 0, [1, 1, 1]);
        if (near) for (const bx of [-0.17, -0.06, 0.06, 0.17]) rail.cyl(0.013, 0.013, 0.02, 6, bx, -0.081, f * 0.017, [1, 1, 1], Math.PI / 2);
      }
      rail.at();
    }
  }
  const railMat = railMaterial(mats);
  object.add(rail.mesh(railMat, { cast: true, name: 'rails' }));

  // ── 枕木 (踏切道の中は敷板の下なので置かない) ──
  const near = [], far = [];
  for (let i = -Math.floor(END / SLEEPER_PITCH); i * SLEEPER_PITCH <= END; i++) { const x = i * SLEEPER_PITCH; if (Math.abs(x) < HW + 0.16) continue; (Math.abs(x) <= 160 ? near : far).push(x); }
  const L = 1.05, B = 0.1, ch = 0.012;
  const nearGeo = (() => {
    // 上の稜線を面取りした木材。uv = (幅方向 0..1, 長手 m)
    const k = new Kit(), pr = [[-B, -0.14], [-B, -ch], [-B + ch, 0], [B - ch, 0], [B, -ch], [B, -0.14]];
    for (let j = 0; j < 5; j++) {
      const [ax, ay] = pr[j], [bx, by] = pr[j + 1], l = Math.hypot(bx - ax, by - ay), nx = -(by - ay) / l, ny = (bx - ax) / l;
      const v = [[ax, ay, -L], [bx, by, -L], [ax, ay, L], [bx, by, L]].map(([x, y, z]) => k.vert(x, y, z, nx, ny, 0, (x / B) * 0.5 + 0.5 + (Math.abs(nx) > 0.9 ? y : 0), z, [1, 1, 1]));
      k.tri(v[0], v[2], v[1]); k.tri(v[1], v[2], v[3]);
    }
    for (const e of [-1, 1]) { const v = pr.map(([x, y]) => k.vert(x, y, e * L, 0, 0, e, (x / B) * 0.5 + 0.5, e * L + y, [1, 1, 1])); for (let j = 1; j < 5; j++) e > 0 ? k.tri(v[0], v[j + 1], v[j]) : k.tri(v[0], v[j], v[j + 1]); }
    return k.build();
  })();
  const farGeo = (() => { const k = new Kit(), v = [[-B, -L], [B, -L], [-B, L], [B, L]].map(([x, z]) => k.vert(x, 0, z, 0, 1, 0, (x / B) * 0.5 + 0.5, z, [1, 1, 1])); k.tri(v[0], v[2], v[1]); k.tri(v[1], v[2], v[3]); return k.build(); })();
  const mat4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), pos = new THREE.Vector3(), scl = new THREE.Vector3();
  const sleeperMat = sleeperMaterial(mats), sleeperTop = new Map();
  for (const [list, geo, name] of [[near, nearGeo, 'sleepers'], [far, farGeo, 'sleepersFar']]) {
    const im = new THREE.InstancedMesh(geo, sleeperMat, list.length), seed = new Float32Array(list.length * 3);
    list.forEach((x, i) => {
      const d = (rnd() - 0.5) * 0.05, w = trackPoint(x, d), yaw = (rnd() - 0.5) * 0.025, y = -0.1515 - rnd() * 0.003;
      im.setMatrixAt(i, mat4.compose(pos.set(w.x, y, w.z), q.setFromEuler(e.set((rnd() - 0.5) * 0.004, w.angle + yaw, 0)), scl.set(0.94 + rnd() * 0.14, 1, 0.97 + rnd() * 0.05)));
      seed.set([rnd(), rnd(), rnd()], i * 3); sleeperTop.set(x, yaw);
    });
    geo.setAttribute('seed', new THREE.InstancedBufferAttribute(seed, 3));
    im.receiveShadow = true; im.name = name; im.computeBoundingSphere(); object.add(im);
  }

  // ── 締結具 (タイプレートと犬釘) ──
  const fk = new Kit({ rp: 2 });
  fk.box(0.15, 0.011, 0.27, 0, 0.0045, 0, [1, 1, 1]);
  for (const [sx, sz] of [[-0.045, -0.078], [0.045, 0.078], [0.045, -0.078], [-0.045, 0.078]]) {
    fk.box(0.024, 0.024, 0.04, sx, 0.018, sz, [1, 1, 1], 0, sz > 0 ? 0.3 : -0.3);
  }
  const fx = near.filter((x) => Math.abs(x) < 60), fast = new THREE.InstancedMesh(fk.build(), railMat, fx.length * 2);
  fx.forEach((x, i) => [-1, 1].forEach((s, j) => { const w = trackPoint(x, s * RAIL_OFFSET); fast.setMatrixAt(i * 2 + j, mat4.compose(pos.set(w.x, -0.15, w.z), q.setFromEuler(e.set(0, w.angle + (rnd() - 0.5) * 0.03, 0)), scl.set(1, 1, 1))); }));
  fast.receiveShadow = true; fast.name = 'fasteners'; fast.computeBoundingSphere(); object.add(fast);

  // ── 道床 ──
  const bed = new Kit(), bump = (x, d) => (Math.sin(x * 3.1 + d * 2.3) * 0.5 + Math.sin(x * 7.7 - d * 5.1) * 0.3 + Math.sin(x * 1.13 + 2) * 0.6) * 0.0065 * Math.min(1, (2.35 - Math.min(2.35, Math.abs(d))) * 2);
  const bedTint = (x, d) => {
    const a = Math.abs(d), rust = Math.exp(-(((a - RAIL_OFFSET) / 0.3) ** 2)) * 0.75 + (a < 0.55 ? 0.22 : 0), oil = Math.exp(-((a / 0.22) ** 2)) * 0.3, edge = Math.min(0.42, Math.max(0, a - 1.75) * 0.44);
    const v = 0.93 + Math.sin(x * 0.37 + d) * 0.07 - oil;
    return [v * (1 - rust * 0.12 - edge * 0.45), v * (1 - rust * 0.42 - edge * 0.4), v * (1 - rust * 0.62 - edge * 0.62)];
  };
  // 海側の裾は、西へ行くほど下がる路肩の地面に沿わせる
  const bedDy = (x, d) => { if (d < 2.5) return bump(x, d); const w = trackPoint(x, d); return groundY(w.x, w.z) - (d < 2.8 ? 0.012 : 0.3) - bedY(d); };
  const bedProfile = BED.map(([d, y]) => ({ d, y }));
  const bedX = stations(-END, END, 0.55, 2, 4);
  for (const part of [[...bedX.filter((x) => x < -HW - 0.1), -HW + 0.02], [HW - 0.02, ...bedX.filter((x) => x > HW + 0.1)]]) sweep(bed, bedProfile, part, { dy: bedDy, tint: bedTint });
  object.add(bed.mesh(mats.world('ballast', { vertexTint: true, macro: 0.6, scale: 0.72 }), { name: 'ballast' }));

  // ── 表面の砕石 ──
  const stoneGeo = (() => {
    // 割栗石らしい、角ばった六面体 (12 三角形)
    const r = seeded(7), g = new THREE.BoxGeometry(1, 0.72, 1).toNonIndexed(), P = g.attributes.position, seen = new Map();
    for (let i = 0; i < P.count; i++) { const key = [P.getX(i), P.getY(i), P.getZ(i)].map((v) => v.toFixed(2)).join(); if (!seen.has(key)) { const top = P.getY(i) > 0 ? 0.68 : 1; seen.set(key, [P.getX(i) * top * (0.75 + r() * 0.45), P.getY(i) * (0.72 + r() * 0.5), P.getZ(i) * top * (0.75 + r() * 0.45)]); } P.setXYZ(i, ...seen.get(key)); }
    g.deleteAttribute('uv');
    g.computeVertexNormals(); return g;
  })();
  const stoneMat = mats.plain('#ffffff', { rough: 0.93 }), total = Math.round(14500 * (0.25 + 0.75 * detail)), col = new THREE.Color();
  for (const dir of [-1, 1]) {
    const n = total >> 1, im = new THREE.InstancedMesh(stoneGeo, stoneMat, n);
    for (let i = 0; i < n; i++) {
      let x, d;
      for (let k = 0; k < 40; k++) {
        x = dir * (HW + 0.04 + 45.4 * Math.pow(rnd(), 1.55)); d = -2.45 + rnd() * 5.5;
        if (Math.abs(Math.abs(d) - RAIL_OFFSET) < 0.085) continue;
        const f = Math.abs(((Math.abs(x) / SLEEPER_PITCH) % 1) - 0.5) * SLEEPER_PITCH;           // 枕木中心から 0.31-f
        if (Math.abs(d) < 1.06 && 0.31 - f < 0.115 && rnd() < 0.93) continue;
        if (d < -1.9 && rnd() < (-d - 1.9) * 0.9) continue;
        if (d > 2.62 && rnd() < 0.45 + (d - 2.62) * 1.3) continue; // 路肩へこぼれた石は、縁から離れるほどまばら
        break;
      }
      const w = trackPoint(x, d), sz = 0.032 + rnd() * rnd() * 0.04;
      im.setMatrixAt(i, mat4.compose(pos.set(w.x, (d > 2.5 ? groundY(w.x, w.z) + 0.004 : bedY(d) + bump(x, d)) + sz * 0.1, w.z), q.setFromEuler(e.set((rnd() - 0.5) * 1.3, rnd() * 6.3, (rnd() - 0.5) * 1.3)), scl.set(sz * (0.8 + rnd() * 0.7), sz * (0.7 + rnd() * 0.4), sz * (0.8 + rnd() * 0.6))));
      const t = rnd(), g = 0.17 + t * t * 0.29, [r1, g1, b1] = bedTint(x, d), warm = rnd() < 0.16 ? 0.72 : 1;
      col.setRGB(g * 1.08 * r1, g * 0.955 * g1 * (warm < 1 ? 0.8 : 1), g * 0.8 * b1 * warm); im.setColorAt(i, col);
    }
    im.receiveShadow = true; im.name = 'stones'; im.computeBoundingSphere(); object.add(im);
  }

  // ── 踏切敷板 ──
  // フランジウェイ (輪縁路): レールの内側に幅 62mm の溝
  const deck = new Kit(), gi = RAIL_GAUGE / 2, slab = (pts) => sweep(deck, pts.map(([d, y]) => ({ d, y, hard: true })), [-HW, 0, HW]);
  slab([[-2.95, -0.03], [-2.86, 0.052], [-2.35, 0.022], [-1.4, 0.004], [-RAIL_OFFSET - 0.041, 0.001], [-RAIL_OFFSET - 0.041, -0.09]]);
  slab([[-gi, -0.052], [-gi + 0.062, -0.052], [-gi + 0.062, -0.008], [-gi + 0.072, 0], [0, 0.002], [gi - 0.072, 0], [gi - 0.062, -0.008], [gi - 0.062, -0.052], [gi, -0.052]]);
  slab([[RAIL_OFFSET + 0.041, -0.09], [RAIL_OFFSET + 0.041, 0.001], [1.4, 0.004], [2.35, 0.016], [2.86, 0.028], [2.95, -0.03]]);
  // 端面 (道床へ落ちる縁)
  for (const s of [-1, 1]) for (const [a, b] of [[-2.9, -RAIL_OFFSET - 0.041], [-gi + 0.062, gi - 0.062], [RAIL_OFFSET + 0.041, 2.9]]) {
    deck.box(0.05, 0.2, b - a, s * (HW - 0.0245), -0.1012, (a + b) / 2, [1, 1, 1]);
  }
  object.add(deck.mesh(deckMaterial(mats), { name: 'crossingDeck' }));

  // ── まばらな草 ──
  const tuft = new Kit({ sway: 1 }), tr = seeded(31);
  for (let i = 0; i < 9; i++) {
    const a = tr() * 6.28, lean = 0.12 + tr() * 0.5, h = 0.55 + tr() * 0.45, w = 0.018 + tr() * 0.02, ox = (tr() - 0.5) * 0.22, oz = (tr() - 0.5) * 0.22, ca = Math.cos(a), sa = Math.sin(a), g = 0.8 + tr() * 0.4;
    const pt = (t, s) => { const o = lean * t * t * h; return tuft.vert(ox + ca * o - sa * s * w * (1 - t * 0.9), t * h * (1 - lean * 0.22 * t), oz + sa * o + ca * s * w * (1 - t * 0.9), ca, 0.4, sa, 0, t, [g, g, g * 0.9], { sway: t * h }); };
    const v = [pt(0, -1), pt(0, 1), pt(0.5, -1), pt(0.5, 1), pt(1, 0)];
    tuft.tri(v[0], v[1], v[2]); tuft.tri(v[2], v[1], v[3]); tuft.tri(v[2], v[3], v[4]);
  }
  const spots = [];
  for (let i = 0; i < 900 && spots.length < 420 * (0.4 + 0.6 * (quality?.vegetation ?? 1)); i++) {
    const side = rnd() < 0.5 ? -1 : 1, u = rnd() * 2 - 1, x = Math.sign(u) * (HW + 0.25 + Math.pow(Math.abs(u), 1.4) * 105);
    const d = rnd() < 0.13 ? (rnd() - 0.5) * 2.4 : side * (1.62 + Math.pow(rnd(), 0.6) * 0.72);
    if (Math.abs(Math.abs(d) - RAIL_OFFSET) < 0.12) continue;
    // まだらに生やす
    if (Math.sin(x * 0.61 + side * 2) + Math.sin(x * 0.23 + side) * 0.8 + (rnd() - 0.5) * 1.4 < 0.1) continue;
    if (x < -105 && d > 1.3) continue;                                       // ホームの下
    spots.push([x, d, Math.abs(d) < 1.3 ? 0.09 + rnd() * 0.08 : 0.12 + rnd() * rnd() * 0.3]);
  }
  const weeds = new THREE.InstancedMesh(tuft.build(), weedMaterial(U), spots.length);
  spots.forEach(([x, d, h], i) => {
    const w = trackPoint(x, d); weeds.setMatrixAt(i, mat4.compose(pos.set(w.x, bedY(d) - 0.012, w.z), q.setFromEuler(e.set(0, rnd() * 6.28, 0)), scl.set(h * 1.15, h, h * 1.15)));
    const dry = rnd(); col.setRGB(0.085 + dry * 0.17, 0.15 + dry * 0.09, 0.032 + dry * 0.03); weeds.setColorAt(i, col);
  });
  weeds.receiveShadow = true; weeds.name = 'trackWeeds'; weeds.computeBoundingSphere(); object.add(weeds);

  return { object, colliders: [] };
}
