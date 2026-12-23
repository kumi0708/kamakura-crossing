/**
 * 街並みの建物
 *
 * layout.BUILDINGS の配置を種に、1990 年代の海沿いの住宅地を手続き的に建てる。
 * ・同じ素材の部材はすべて 1 本のジオメトリへ積み上げる (Kit / Geo)。描画呼び出しは素材数 × 遠近 2 群だけ
 * ・外壁 (吹付・サイディング・板張り・目地)、屋根 (瓦・スレート・金属) は、それぞれ 1 マテリアルに統合し
 *   頂点属性 info の種別で切り替える
 * ・窓明かりは U.night のみの純粋関数
 */
import { BufferGeometry, Float32BufferAttribute, Uint32BufferAttribute, Mesh, Group, Color, MeshStandardNodeMaterial, MeshPhysicalNodeMaterial } from 'three/webgpu';
import {
  float, vec2, vec3, mix, smoothstep, step, abs, fract, floor, max, min, clamp, texture, attribute, normalize, cross, cameraViewMatrix, normalWorldGeometry, fwidth, sin, hash, positionWorld,
} from 'three/tsl';
import { MaterialLibrary } from '../materials/library.js';
import { vnoise, hash21 } from '../materials/noise.js';
import { BUILDINGS, groundY, corridorSD, roadX, roadY } from './layout.js';

// ───────────────────────── 乱数・色 ─────────────────────────

/** シード付き乱数 (mulberry32) */
export function rng(seed) {
  let a = (seed * 0x9e3779b1) >>> 0;
  const f = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  f.range = (lo, hi) => lo + (hi - lo) * f();
  f.pick = (arr) => arr[Math.min(arr.length - 1, Math.floor(f() * arr.length))];
  f.chance = (p) => f() < p;
  return f;
}
const _c = new Color();
/** 16 進色 → 線形 RGB 配列 */
export const lin = (hex) => { _c.set(hex); return [_c.r, _c.g, _c.b]; };
export const mul = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
export const blend = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const jitter = (c, r, k = 0.08) => mul(c, 1 + (r() - 0.5) * 2 * k);

// ───────────────────────── ジオメトリの積み上げ ─────────────────────────

const xf = (f, p) => [f.o[0] + f.X[0] * p[0] + f.Y[0] * p[1] + f.Z[0] * p[2], f.o[1] + f.X[1] * p[0] + f.Y[1] * p[1] + f.Z[1] * p[2], f.o[2] + f.X[2] * p[0] + f.Y[2] * p[1] + f.Z[2] * p[2]];
const xd = (f, d) => [f.X[0] * d[0] + f.Y[0] * d[1] + f.Z[0] * d[2], f.X[1] * d[0] + f.Y[1] * d[1] + f.Z[1] * d[2], f.X[2] * d[0] + f.Y[2] * d[1] + f.Z[2] * d[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const crs = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const nrm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const IDENT = { o: [0, 0, 0], X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] };

/** 素材 1 種ぶんの頂点を溜める器。座標は Kit の現在の枠 (frame) で解釈する */
export class Geo {
  constructor(kit, { info = false, tangent = false } = {}) { this.kit = kit; this.hasInfo = info; this.hasTan = tangent; this.p = []; this.n = []; this.c = []; this.e = []; this.t = []; this.i = []; }
  get count() { return this.p.length / 3; }
  vert(p, n, c, e, t) {
    const f = this.kit.f, q = xf(f, p), m = xd(f, n);
    this.p.push(q[0], q[1], q[2]); this.n.push(m[0], m[1], m[2]); this.c.push(c[0], c[1], c[2]);
    if (this.hasInfo) { if (Array.isArray(e)) this.e.push(e[0], e[1], e[2], e[3]); else { const a = Math.abs(n[1]) > 0.7 ? [p[0], p[2]] : Math.abs(n[0]) > 0.7 ? [p[2], p[1]] : [p[0], p[1]]; this.e.push(a[0], a[1], e?.k ?? 0, e?.s ?? 0); } }
    if (this.hasTan) { const d = t ? xd(f, t) : [1, 0, 0]; this.t.push(d[0], d[1], d[2]); }
    return this.count - 1;
  }
  /** 4 点 (表から見て反時計回り)。col / e は 4 頂点ぶんの配列でもよい */
  quad(a, b, c, d, col, e, t) {
    const n = nrm(crs(sub(c, a), sub(d, b))), cc = Array.isArray(col[0]), ee = Array.isArray(e) && Array.isArray(e[0]);
    const v = [a, b, c, d].map((p, i) => this.vert(p, n, cc ? col[i] : col, ee ? e[i] : e, t ?? (this.hasTan ? nrm(sub(b, a)) : null)));
    this.i.push(v[0], v[1], v[2], v[0], v[2], v[3]);
  }
  /** 凸多角形 */
  poly(pts, col, e, t) {
    const n = nrm(crs(sub(pts[1], pts[0]), sub(pts[2], pts[0]))), ee = Array.isArray(e) && Array.isArray(e[0]);
    const v = pts.map((p, i) => this.vert(p, n, col, ee ? e[i] : e, t));
    for (let i = 1; i < v.length - 1; i++) this.i.push(v[0], v[i], v[i + 1]);
  }
  /** 両面の薄板 */
  sheet(a, b, c, d, col, e) { this.quad(a, b, c, d, col, e); this.quad(b, a, d, c, col, e); }
  /** 軸平行の箱。skip に省く面を 'x' (-X) 'X' (+X) 'y' 'Y' 'z' 'Z' で指定 */
  box(x0, y0, z0, x1, y1, z1, col, skip = '', e) {
    const s = (f) => !skip.includes(f);
    if (s('Z')) this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], col, e);
    if (s('z')) this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], col, e);
    if (s('X')) this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], col, e);
    if (s('x')) this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], col, e);
    if (s('Y')) this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], col, e);
    if (s('y')) this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], col, e);
  }
  /** 中心 + 3 本の半径ベクトル (右手系) の箱 */
  obox(c, a, b, d, col, skip = '', e) {
    const P = (i, j, k) => [c[0] + a[0] * i + b[0] * j + d[0] * k, c[1] + a[1] * i + b[1] * j + d[1] * k, c[2] + a[2] * i + b[2] * j + d[2] * k];
    const s = (f) => !skip.includes(f);
    if (s('Z')) this.quad(P(-1, -1, 1), P(1, -1, 1), P(1, 1, 1), P(-1, 1, 1), col, e);
    if (s('z')) this.quad(P(1, -1, -1), P(-1, -1, -1), P(-1, 1, -1), P(1, 1, -1), col, e);
    if (s('X')) this.quad(P(1, -1, 1), P(1, -1, -1), P(1, 1, -1), P(1, 1, 1), col, e);
    if (s('x')) this.quad(P(-1, -1, -1), P(-1, -1, 1), P(-1, 1, 1), P(-1, 1, -1), col, e);
    if (s('Y')) this.quad(P(-1, 1, 1), P(1, 1, 1), P(1, 1, -1), P(-1, 1, -1), col, e);
    if (s('y')) this.quad(P(-1, -1, -1), P(1, -1, -1), P(1, -1, 1), P(-1, -1, 1), col, e);
  }
  /** 2 点を結ぶ角材 (w = 横幅, h = 上下の厚み)。両端の面は capped のときだけ */
  beam(p0, p1, w, h, col, { up = [0, 1, 0], capped = true, e } = {}) {
    const d = sub(p1, p0), l = Math.hypot(...d), x = nrm(d); let s = crs(x, up); if (Math.hypot(...s) < 1e-4) s = [1, 0, 0]; s = nrm(s); const u = crs(s, x);
    this.obox(lerp3(p0, p1, 0.5), mul(x, l / 2), mul(u, h / 2), mul(s, w / 2), col, capped ? '' : 'xX', e);
  }
  /** 円柱・円錐台 */
  cyl(p0, p1, r0, r1, seg, col, { cap = '', a0 = 0, a1 = Math.PI * 2, up, col1 } = {}) {
    const x = nrm(sub(p1, p0)); let s = up ? crs(x, up) : crs(x, Math.abs(x[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0]); s = nrm(s); const u = crs(s, x);
    const base = this.count, full = a1 - a0 > 6.28, sl = (r0 - r1) / (Math.hypot(...sub(p1, p0)) || 1);
    for (let i = 0; i <= seg; i++) {
      const a = a0 + ((a1 - a0) * i) / seg, ca = Math.cos(a), sa = Math.sin(a), r = [s[0] * ca + u[0] * sa, s[1] * ca + u[1] * sa, s[2] * ca + u[2] * sa];
      const n = nrm(add(r, x, sl));
      this.vert(add(p0, r, r0), n, col); this.vert(add(p1, r, r1), n, col1 ?? col);
    }
    for (let i = 0; i < seg; i++) { const q = base + i * 2; this.i.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
    const disc = (c, r, n, sg, cc) => { const b = this.count; for (let i = 0; i < seg; i++) { const a = a0 + ((a1 - a0) * i) / seg; this.vert(add(add(c, s, Math.cos(a) * r), u, Math.sin(a) * r), n, cc); } for (let i = 1; i < seg - 1; i++) sg > 0 ? this.i.push(b, b + i + 1, b + i) : this.i.push(b, b + i, b + i + 1); };
    if (full && cap.includes('0')) disc(p0, r0, mul(x, -1), -1, col);
    if (full && cap.includes('1')) disc(p1, r1, x, 1, col1 ?? col);
  }
  /** 折れ線に沿う管 (並行移動枠)。side<0 で端を閉じない */
  tube(pts, r, seg, col) {
    let t = nrm(sub(pts[1], pts[0])), s = nrm(crs(t, Math.abs(t[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0]));
    const base = this.count, n = pts.length;
    for (let j = 0; j < n; j++) {
      const t2 = nrm(sub(pts[Math.min(n - 1, j + 1)], pts[Math.max(0, j - 1)]));
      s = nrm(sub(s, mul(t2, s[0] * t2[0] + s[1] * t2[1] + s[2] * t2[2]))); const u = crs(s, t2); t = t2;
      const rr = Array.isArray(r) ? r[j] : r;
      for (let i = 0; i <= seg; i++) { const a = (i / seg) * Math.PI * 2, q = [s[0] * Math.cos(a) + u[0] * Math.sin(a), s[1] * Math.cos(a) + u[1] * Math.sin(a), s[2] * Math.cos(a) + u[2] * Math.sin(a)]; this.vert(add(pts[j], q, rr), q, col); }
    }
    for (let j = 0; j < n - 1; j++) for (let i = 0; i < seg; i++) { const a = base + j * (seg + 1) + i, b = a + seg + 1; this.i.push(a, b, a + 1, b, b + 1, a + 1); }
  }
  /** 楕円体 */
  ell(c, rx, ry, rz, seg, rings, col, { v0 = 0, v1 = 1 } = {}) {
    const base = this.count;
    for (let j = 0; j <= rings; j++) for (let i = 0; i <= seg; i++) {
      const th = Math.PI * (v0 + ((v1 - v0) * j) / rings), ph = (i / seg) * Math.PI * 2, q = [Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)];
      this.vert([c[0] + q[0] * rx, c[1] + q[1] * ry, c[2] + q[2] * rz], nrm([q[0] / rx, q[1] / ry, q[2] / rz]), col);
    }
    for (let j = 0; j < rings; j++) for (let i = 0; i < seg; i++) { const a = base + j * (seg + 1) + i, b = a + seg + 1; this.i.push(a, a + 1, b, b, a + 1, b + 1); }
  }
  build() {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new Float32BufferAttribute(this.n, 3)); g.setAttribute('color', new Float32BufferAttribute(this.c, 3));
    if (this.hasInfo) g.setAttribute('info', new Float32BufferAttribute(this.e, 4));
    if (this.hasTan) g.setAttribute('tdir', new Float32BufferAttribute(this.t, 3));
    g.setIndex(new Uint32BufferAttribute(this.i, 1));
    this.p = this.n = this.c = this.e = this.t = this.i = null;
    return g;
  }
}

/** 素材名 → Geo の束と、現在の座標枠 */
export class Kit {
  constructor(defs) { this.f = IDENT; this.names = Object.keys(defs); for (const n of this.names) this[n] = new Geo(this, defs[n]); }
  /** 現在の枠の中に子の枠を置いて描く */
  in(o, X, Z, fn, Y = [0, 1, 0]) { const s = this.f; this.f = { o: xf(s, o), X: xd(s, X), Y: xd(s, Y), Z: xd(s, Z) }; fn(); this.f = s; }
  /** ワールドの位置と Y 軸回転 (three の rotation.y と同じ向き) */
  at(x, y, z, ry, fn) { const c = Math.cos(ry), s = Math.sin(ry); this.in([x, y, z], [c, 0, -s], [s, 0, c], fn); }
  meshes(mats, { cast = () => true, prefix = '' } = {}) {
    const out = [];
    for (const n of this.names) { if (!this[n].count) continue; const m = new Mesh(this[n].build(), mats[n]); m.name = prefix + n; m.castShadow = cast(n); m.receiveShadow = true; m.matrixAutoUpdate = false; out.push(m); }
    return out;
  }
}

// ───────────────────────── マテリアル ─────────────────────────

const toView = (n) => normalize(cameraViewMatrix.transformDirection(normalize(n)));
/** 整数位置ごとに半幅 hw の線を引く。1 画素より細くなったら太さを保って濃度を下げる (モアレ防止) */
const gridLine = (coord, hw) => { const fw = fwidth(coord), d = float(0.5).sub(abs(fract(coord).sub(0.5))), w = max(float(hw), fw.mul(0.8)); return smoothstep(w, w.mul(0.35), d).mul(clamp(float(hw * 1.35).div(w), 0, 1)); };
/** 遠くで 1 画素より細かくなる模様を平均へ溶かす係数 */
const fadeFine = (coord) => clamp(float(1.25).sub(fwidth(coord).mul(2.2)), 0, 1);

/** 外壁。info = (u, v, 種別, 種) : 0 吹付 / 1 横張りサイディング / 2 縦板張り / 3 窯業系の石目 / 4 目地入りパネル */
function wallMaterial(mats) {
  const s = mats.set('stucco'), m = new MeshStandardNodeMaterial(); m.name = 'town:wall';
  const info = attribute('info', 'vec4'), u = info.x, v = info.y, kind = info.z, seed = info.w;
  const n = normalWorldGeometry, B = vec3(0, 1, 0), T = normalize(cross(B, n).add(vec3(1e-4, 0, 0)));
  const p = vec2(u.add(seed.mul(7.3)), v), tex = texture(s.color, p.mul(0.5)), sur = texture(s.surface, p.mul(0.5));
  const is = (k) => step(abs(kind.sub(k)), 0.5);
  const lap = v.div(0.17), lk = fadeFine(lap);                                     // 横張り
  const brd = u.div(0.148), bk = fadeFine(brd);                       // 縦板
  const row = v.div(0.152), rid = floor(row), st = u.div(0.455).add(hash21(vec2(rid, 3.7)).mul(1)), rk = fadeFine(row); // 石目
  const lapLine = gridLine(lap.sub(0.05), 0.07), brdLine = gridLine(brd, 0.035), mort = max(gridLine(st, 0.012), gridLine(row, 0.04)), pnlLine = gridLine(u.div(0.6), 0.012);
  const joint3 = gridLine(u.div(3.03).add(seed), 0.0022).mul(is(1).add(is(3)));
  // 種別ごとの明暗
  const grain = vnoise(vec2(u.mul(70), v.mul(2.2))).mul(0.5).add(vnoise(vec2(u.mul(23), v.mul(0.7))).mul(0.5));
  const plank = hash21(vec2(floor(brd), seed.mul(13).add(1.3)));
  let tone = float(1).sub(lapLine.mul(0.5).mul(is(1)));
  tone = tone.mul(mix(float(1), float(1).sub(brdLine.mul(0.75)).mul(grain.mul(0.55).add(0.68)).mul(plank.mul(0.35).add(0.8)), is(2)));
  tone = tone.mul(mix(float(1), float(1).sub(mort.mul(0.34)).mul(hash21(vec2(floor(st), rid)).mul(0.13).add(0.92)), is(3)));
  tone = tone.mul(float(1).sub(pnlLine.mul(0.35).mul(is(4)))).mul(float(1).sub(joint3.mul(0.45)));
  // 雨だれ・潮焼け。上から下へ伸びる縞と、足元の土はね
  const w1 = vnoise(vec2(u.mul(3.1).add(seed.mul(31)), v.mul(0.22))), w2 = vnoise(vec2(u.mul(13).add(seed.mul(11)), v.mul(0.5))), w3 = vnoise(vec2(u.mul(0.35).add(seed), v.mul(0.4)));
  const streak = smoothstep(0.62, 0.98, w1.mul(0.7).add(w2.mul(0.36))).mul(smoothstep(0.35, 0.75, w3)), foot = smoothstep(0.75, 0, v.sub(w2.mul(0.5)));
  const grime = clamp(streak.mul(0.5).add(foot.mul(0.3)).add(w3.mul(0.14)), 0, 1);
  const col = tex.rgb.mul(tex.rgb).mul(attribute('color', 'vec3')).mul(tone);
  m.colorNode = col.mul(mix(vec3(1.1), vec3(0.50, 0.475, 0.41), grime));
  m.roughnessNode = float(0.9).sub(is(1).add(is(3)).mul(0.12)); m.metalnessNode = float(0);
  m.aoNode = sur.a.mul(float(1).sub(lapLine.mul(0.4).mul(is(1))));
  const bump = sur.rg.mul(2).sub(1).mul(is(0).mul(0.75).add(0.25));
  const ny = lk.mul(is(1)).mul(mix(float(0.07), float(-0.45), lapLine)).add(fract(row).sub(0.5).mul(-0.12).mul(rk).mul(is(3)));
  const nx = sin(u.mul(42.4)).mul(0.05).mul(bk).mul(is(2));
  m.normalNode = toView(n.add(T.mul(bump.x.add(nx))).add(B.mul(bump.y.add(ny))));
  return m;
}

/** 屋根。info = (棟方向 m, 流れ方向 m, 種別, 種) : 0 瓦 / 1 化粧スレート / 2 金属の瓦棒葺き / 3 陸屋根の防水 */
function roofMaterial(mats) {
  const s = mats.set('roofTile'), m = new MeshStandardNodeMaterial(); m.name = 'town:roof';
  const info = attribute('info', 'vec4'), u = info.x, v = info.y, kind = info.z, seed = info.w, is = (k) => step(abs(kind.sub(k)), 0.5);
  const n = normalWorldGeometry, T = normalize(attribute('tdir', 'vec3')), B = cross(n, T);
  const tp = vec2(u, v).mul(0.5), t = texture(s.color, tp), sur = texture(s.surface, tp);
  // スレート: 段ごとに幅の違う板
  const row = v.div(0.182), ri = floor(row), rf = fract(row), sx = u.div(0.303).add(hash21(vec2(ri, 1.9))), sk = fadeFine(row);
  const slate = hash21(vec2(floor(sx), ri.add(seed.mul(9)))).mul(0.34).add(0.78).mul(float(1).sub(smoothstep(0.12, 0, rf).mul(0.6).mul(sk))).mul(float(1).sub(smoothstep(0.47, 0.495, abs(fract(sx).sub(0.5))).mul(0.4).mul(sk)));
  // 瓦棒
  const rb = abs(fract(u.div(0.42)).sub(0.5)), rk = fadeFine(u.div(0.42)), rib = smoothstep(0.42, 0.46, rb).mul(rk);
  const w1 = vnoise(vec2(u.mul(2.7).add(seed.mul(17)), v.mul(0.5))), w2 = vnoise(vec2(u, v).mul(0.45).add(seed.mul(5))), w3 = vnoise(vec2(u, v).mul(7).add(seed));
  const rust = smoothstep(0.56, 0.72, w1.mul(0.55).add(w3.mul(0.25)).add(w2.mul(0.25))).mul(is(2));
  const base = t.rgb.mul(t.rgb).mul(2.1).mul(is(0)).add(slate.mul(is(1))).add(float(0.95).add(rib.mul(0.12)).mul(is(2))).add(w3.mul(0.12).add(0.86).mul(is(3)));
  let col = vec3(base).mul(attribute('color', 'vec3')).mul(w2.mul(0.4).add(0.78)).mul(float(1).sub(w1.mul(0.22)));
  // 苔と潮の付着
  col = mix(col, vec3(0.23, 0.235, 0.17), smoothstep(0.62, 0.86, w2.mul(0.6).add(w3.mul(0.4))).mul(0.38).mul(is(1).add(is(0)).add(is(3))));
  m.colorNode = mix(col, vec3(0.17, 0.075, 0.032).mul(w3.mul(0.7).add(0.6)), rust.mul(0.85));
  m.roughnessNode = mix(sur.b.add(0.06).mul(is(0)).add(float(0.86).mul(is(1))).add(float(0.48).mul(is(2))).add(float(0.94).mul(is(3))), float(0.95), rust); m.metalnessNode = float(0);
  m.aoNode = mix(float(1), sur.a, is(0));
  const tn = sur.rg.mul(2).sub(1).mul(is(0));
  const nx = smoothstep(0.40, 0.44, rb).sub(smoothstep(0.455, 0.49, rb)).mul(step(0.5, fract(u.div(0.42))).mul(2).sub(1)).mul(-0.8).mul(rk).mul(is(2));
  m.normalNode = toView(n.add(T.mul(tn.x.add(nx))).add(B.mul(tn.y.add(smoothstep(0.12, 0.02, rf).mul(-0.5).mul(sk).mul(is(1))))));
  return m;
}

/** 窓ガラス。info = (u 0..1, v 0..1, 種, 種別) : 0 レースのカーテン / 1 左右に寄せたカーテン / 2 障子・型板 / 3 素通し / 4 ブラインド */
function glassMaterial(U) {
  const m = new MeshPhysicalNodeMaterial(); m.name = 'town:glass'; m.ior = 2.0;
  const info = attribute('info', 'vec4'), u = info.x, v = info.y, seed = info.z, kind = info.w, is = (k) => step(abs(kind.sub(k)), 0.5);
  const r1 = hash21(vec2(seed.mul(91.7), 3.1)), r2 = hash21(vec2(seed.mul(57.3), 7.7)), r3 = hash21(vec2(seed.mul(33.1), 1.3));
  const fold = sin(u.mul(r1.mul(30).add(46)).add(sin(u.mul(17)).mul(1.6))).mul(0.5).add(0.5);
  // カーテンの覆い具合 (左右に寄せる幅は窓ごとに違う)
  const open = r2.mul(0.34).add(0.06), side = max(step(u, open.add(sin(v.mul(5).add(seed)).mul(0.012))), step(float(1).sub(open), u));
  const cover = is(0).mul(0.86).add(is(1).mul(side)).add(is(2)).add(is(4).mul(step(0.32, fract(v.mul(26))).mul(step(r1.mul(0.5), v))));
  const cloth = mix(mix(vec3(0.62, 0.60, 0.55), vec3(0.42, 0.36, 0.27), step(0.55, r3)), vec3(0.36, 0.42, 0.40), step(0.82, r3));
  const curtain = cloth.mul(fold.mul(0.42).add(0.58)).mul(smoothstep(-0.05, 0.4, float(1).sub(v)).mul(0.3).add(0.62));
  const shoji = vec3(0.60, 0.58, 0.52).mul(float(1).sub(max(step(0.955, fract(u.mul(6))), step(0.94, fract(v.mul(5)))).mul(0.6)));
  const inside = vec3(0.022, 0.026, 0.028).mul(v.mul(0.8).add(0.5)).add(vec3(0.05, 0.045, 0.035).mul(smoothstep(0.35, 0.0, v)));
  const body = mix(inside, mix(curtain, shoji, is(2)), clamp(cover, 0, 1));
  m.colorNode = body.mul(0.62);
  m.roughnessNode = is(2).mul(0.16).add(0.045); m.metalnessNode = float(0);
  const wob = vec3(sin(positionWorld.y.mul(2.1).add(seed.mul(40))), sin(positionWorld.x.mul(1.7).add(seed.mul(23))), sin(positionWorld.y.mul(1.3).add(positionWorld.z.mul(1.9)).add(seed.mul(9)))).mul(0.011).add(vec3(r1, r2, r3).sub(0.5).mul(0.022));
  m.normalNode = toView(normalWorldGeometry.add(wob));
  // 夜の灯り: 電球色・昼白色・テレビの青みを窓ごとに割り当てる
  const lit = step(hash21(vec2(seed.mul(77.7), 5.5)), 0.46), tint = mix(mix(vec3(1, 0.56, 0.22), vec3(1, 0.72, 0.42), r1), vec3(0.82, 0.92, 1), step(0.84, r2));
  const lampY = smoothstep(1.35, 0.25, abs(v.sub(0.86)).add(abs(u.sub(0.5)).mul(0.35)));
  const glow = tint.mul(mix(vec3(0.42).mul(lampY), cloth.add(0.18).mul(fold.mul(0.28).add(0.72)), clamp(cover, 0, 1)));
  m.emissiveNode = glow.mul(lit).mul(r3.mul(1.1).add(0.9)).mul(smoothstep(0.25, 0.8, U.night)).mul(0.34);
  return m;
}

/** 3 ファイル共通の素材。同じ引数なら同じ実体が返る */
export function townMaterials({ mats }) {
  return {
    trim: mats.world('paintedMetal', { vertexTint: true, rust: 0.12, macro: 0.35 }),
    conc: mats.world('concrete', { vertexTint: true, macro: 0.7 }),
    stone: mats.world('tileStone', { vertexTint: true, macro: 0.45 }),
    block: mats.world('blockWall', { vertexTint: true, macro: 0.6, scale: 0.6 }),
    galv: mats.world('galvanized', { vertexTint: true, metal: 0.55, rust: 0.26, macro: 0.5 }),
  };
}

// ───────────────────────── 敷地の計算 ─────────────────────────

/** 建物の座標枠。layout の角度は平面 (x,z) の偏角なので three の Y 回転とは符号が逆 */
export function plot(b) {
  const [cx, cz, w, d, deg, floors, type] = b, a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return { cx, cz, w, d, ry: -a, floors, type, toWorld: (x, z) => [cx + x * c - z * s, cz + x * s + z * c], toLocal: (x, z) => [(x - cx) * c + (z - cz) * s, -(x - cx) * s + (z - cz) * c] };
}
export const PLOTS = BUILDINGS.map(plot);
/** 建物の外形までの符号付き距離 (最寄りの棟) */
export function buildingSD(x, z, skip = null) {
  let best = 1e9;
  for (const p of PLOTS) { if (p === skip || Math.abs(x - p.cx) > 60 || Math.abs(z - p.cz) > 45) continue; const [u, v] = p.toLocal(x, z); best = Math.min(best, Math.max(Math.abs(u) - p.w / 2, Math.abs(v) - p.d / 2)); }
  return best;
}
/** 敷地内の地面の最小・最大 */
function siteRange(p, m = 0.4) {
  let lo = 1e9, hi = -1e9;
  for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8; j++) { const [x, z] = p.toWorld((i / 4 - 1) * (p.w / 2 + m), (j / 4 - 1) * (p.d / 2 + m)); const y = groundY(x, z); if (y > -2) { lo = Math.min(lo, y); hi = Math.max(hi, y); } }
  return [lo, hi];
}

/** 住宅の 1 階床の高さ (引込線の取り付けにも使う) */
export function floorLevel(p) { if (p.type === 'villa') return 5.75; const [lo, hi] = siteRange(p); return Math.min(hi + 0.45, lo + (hi - lo) * 0.55 + 0.5); }

// ───────────────────────── 部品 ─────────────────────────

const GLASS_DARK = [1, 1, 1];
/** 建物 1 面の座標枠: x = 外から見て右, y = 上, z = 外向き */
const FACE = {
  S: (r) => [[r.x0, 0, r.z1], [1, 0, 0], [0, 0, 1], r.x1 - r.x0], N: (r) => [[r.x1, 0, r.z0], [-1, 0, 0], [0, 0, -1], r.x1 - r.x0],
  E: (r) => [[r.x1, 0, r.z1], [0, 0, -1], [1, 0, 0], r.z1 - r.z0], W: (r) => [[r.x0, 0, r.z0], [0, 0, 1], [-1, 0, 0], r.z1 - r.z0],
};

/** 開口を抜いた壁。窓下と足元の汚れを頂点色で入れる */
function wallFace(k, r, side, y0, y1, st, wins = [], lod = 0) {
  const [o, X, Z, len] = FACE[side](r);
  k.in(o, X, Z, () => {
    const holes = wins.map((w) => ({ ...w, u0: w.u - w.w / 2, u1: w.u + w.w / 2, v0: w.v, v1: w.v + w.h })).filter((h) => h.u0 > 0.08 && h.u1 < len - 0.08);
    const us = new Set([0, len]), vs = new Set([y0, y1]);
    if (y1 - y0 > 1) vs.add(y0 + 0.45);
    if (lod < 2) for (const h of holes) vs.add(Math.max(y0, h.v0 - 0.6));
    for (const h of holes) { us.add(h.u0); us.add(h.u1); vs.add(h.v0); vs.add(h.v1); }
    const U = [...us].sort((a, b) => a - b), V = [...vs].sort((a, b) => a - b), e = { k: st.kind, s: st.seed }, low = y0 <= 0.01;
    for (let i = 0; i < U.length - 1; i++) for (let j = 0; j < V.length - 1; j++) {
      const um = (U[i] + U[i + 1]) / 2, vm = (V[j] + V[j + 1]) / 2;
      if (V[j + 1] - V[j] < 1e-3 || holes.some((h) => um > h.u0 && um < h.u1 && vm > h.v0 && vm < h.v1)) continue;
      const dirt = (v) => { let q = low ? 0.74 + 0.26 * Math.min(1, (v - y0) / 0.45) : 1; for (const h of holes) if (um > h.u0 && um < h.u1 && v <= h.v0 + 1e-3 && v >= h.v0 - 0.62) q *= 0.8 + 0.2 * Math.min(1, (h.v0 - v) / 0.6); if (v > y1 - 0.01) q *= 0.9; return mul(st.col, q); };
      const a = dirt(V[j]), b = dirt(V[j + 1]);
      k.wall.quad([U[i], V[j], 0], [U[i + 1], V[j], 0], [U[i + 1], V[j + 1], 0], [U[i], V[j + 1], 0], [a, a, b, b], e);
    }
    for (const h of holes) windowUnit(k, h, st, lod);
  });
}

/** 窓 1 組 (壁の枠の中で描く) */
function windowUnit(k, h, st, lod) {
  const { u0, u1, v0, v1 } = h, w = u1 - u0, t = k.trim, c = h.sash ?? st.sash, dep = lod < 2 ? 0.075 : 0.05, fw = lod < 2 ? 0.04 : 0.055, seed = h.seed ?? st.rnd(), type = h.curtain ?? st.rnd.pick([0, 0, 0, 1, 1, 1, 3, 2]);
  if (h.type === 'door') { // 玄関: 袖ガラス付きの片開き戸
    t.box(u0, v0, -dep, u1, v1, -dep + 0.03, h.col ?? st.door, 'z');
    for (let i = 1; i < 6; i++) { const x = u0 + (w * i) / 6; t.box(x - 0.006, v0 + 0.12, -dep + 0.03, x + 0.006, v1 - 0.12, -dep + 0.042, mul(h.col ?? st.door, 0.55), 'zyY'); }
    k.glass.quad([u0 + 0.09, v0 + 0.3, -dep + 0.045], [u0 + 0.22, v0 + 0.3, -dep + 0.045], [u0 + 0.22, v1 - 0.3, -dep + 0.045], [u0 + 0.09, v1 - 0.3, -dep + 0.045], GLASS_DARK, [[0, 0, seed, 2], [1, 0, seed, 2], [1, 1, seed, 2], [0, 1, seed, 2]]);
    t.box(u1 - 0.16, v0 + 0.85, -dep + 0.03, u1 - 0.12, v0 + 1.2, -dep + 0.075, lin(0xb8a878), 'z');
    for (const [a, b, d, e2] of [[u0, v0, u0 + 0.05, v1], [u1 - 0.05, v0, u1, v1], [u0, v1 - 0.05, u1, v1]]) t.box(a, b, -dep, d, e2, 0.015, c, 'z');
    return;
  }
  // 外枠
  t.box(u0, v0, -dep, u1, v0 + fw, 0.02, c, 'zxX'); t.box(u0, v1 - fw, -dep, u1, v1, 0.014, c, 'zxX');
  t.box(u0, v0 + fw, -dep, u0 + fw, v1 - fw, 0.014, c, 'zyY'); t.box(u1 - fw, v0 + fw, -dep, u1, v1 - fw, 0.014, c, 'zyY');
  if (h.type === 'shut') { // 閉めたままの雨戸
    const n = Math.round(w / 0.3); for (let i = 0; i < n; i++) { const a = u0 + fw + ((w - fw * 2) * i) / n, b = u0 + fw + ((w - fw * 2) * (i + 1)) / n, q = (b - a) * 0.25; t.quad([a, v0 + fw, -0.05], [a + q, v0 + fw, -0.025], [a + q, v1 - fw, -0.025], [a, v1 - fw, -0.05], st.shutter); t.quad([a + q, v0 + fw, -0.025], [b - q, v0 + fw, -0.025], [b - q, v1 - fw, -0.025], [a + q, v1 - fw, -0.025], st.shutter); t.quad([b - q, v0 + fw, -0.025], [b, v0 + fw, -0.05], [b, v1 - fw, -0.05], [b - q, v1 - fw, -0.025], st.shutter); }
    return;
  }
  const n = h.panes ?? (w > 2.3 ? 4 : w > 0.95 ? 2 : 1), iu0 = u0 + fw, iw = w - fw * 2, iv0 = v0 + fw, iv1 = v1 - fw, sw = h.sashW ?? 0.034;
  for (let i = 0; i < n; i++) {
    const front = n > 1 && (i === 1 || i === 2 ? n !== 2 || i === 1 : false), z = front ? -0.022 : -0.048, a = iu0 + (iw * i) / n - (n > 1 && i > 0 ? 0.012 : 0), b = iu0 + (iw * (i + 1)) / n + (n > 1 && i < n - 1 ? 0.012 : 0);
    const g = (x, y) => [(x - iu0) / iw, (y - iv0) / (iv1 - iv0), seed, type];
    k.glass.quad([a, iv0, z], [b, iv0, z], [b, iv1, z], [a, iv1, z], GLASS_DARK, [g(a, iv0), g(b, iv0), g(b, iv1), g(a, iv1)]);
    if (lod < 2 || n > 1) { // 框
      t.box(a, iv0, z, a + sw, iv1, z + 0.02, c, 'zyY'); if (lod < 2 || i === n - 1) t.box(b - sw, iv0, z, b, iv1, z + 0.02, c, 'zyY');
      if (lod < 2) { t.box(a + sw, iv0, z, b - sw, iv0 + sw * 1.4, z + 0.02, c, 'zxXy'); t.box(a + sw, iv1 - sw, z, b - sw, iv1, z + 0.02, c, 'zxXY'); if (h.mid) t.box(a + sw, iv0 + (iv1 - iv0) * h.mid - 0.02, z, b - sw, iv0 + (iv1 - iv0) * h.mid + 0.02, z + 0.018, c, 'zxX'); }
    }
  }
  if (lod < 2) t.box(u0 - 0.03, v0 - 0.035, 0, u1 + 0.03, v0, 0.055, c, 'z');                    // 水切り
  if (h.box) { // 雨戸の戸袋
    const a = h.box > 0 ? u1 + 0.01 : u0 - 0.01 - w * 0.52, b = a + w * 0.52, cc = st.shutter;
    t.box(a, v0 - 0.03, 0, b, v1 + 0.05, 0.11, cc, 'z'); if (lod === 0) for (let i = 1; i < 6; i++) { const x = a + ((b - a) * i) / 6; t.box(x - 0.008, v0 + 0.03, 0.11, x + 0.008, v1 - 0.01, 0.118, mul(cc, 0.7), 'zyY'); }
  }
  if (h.eave) { const a = u0 - 0.12, b = u1 + (h.box > 0 ? w * 0.52 + 0.08 : 0.12); t.obox([(a + b) / 2, v1 + 0.14, 0.2], [(b - a) / 2, 0, 0], [0, 0.018, 0.004], [0, -0.045, 0.2], st.trimCol); } // 庇
  if (h.grille && lod === 0) { // 面格子
    for (const y of [v0 + 0.05, v1 - 0.05]) t.box(u0 - 0.02, y - 0.012, 0.05, u1 + 0.02, y + 0.012, 0.07, c, 'z');
    const m = Math.round(w / 0.085); for (let i = 0; i <= m; i++) { const x = u0 + (w * i) / m; t.box(x - 0.007, v0 - 0.02, 0.06, x + 0.007, v1 + 0.02, 0.076, c, 'zyY'); }
  }
}

/** 縦桟の手すり。pts は折れ線 (局所座標), y は足元 */
export function railing(g, pts, h, col, { pitch = 0.12, post = 1.4, bar = 0.016, rail = 0.045, mid = false, low = 0.1, closed = false } = {}) {
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1], L = Math.hypot(b[0] - a[0], b[2] - a[2]); if (L < 0.05) continue;
    const up = (p, y) => [p[0], p[1] + y, p[2]];
    g.beam(up(a, h), up(b, h), rail, rail * 0.8, col); if (pitch || mid) g.beam(up(a, low), up(b, low), rail * 0.7, rail * 0.6, col, { capped: false });
    if (mid) g.beam(up(a, h * 0.55), up(b, h * 0.55), rail * 0.7, rail * 0.6, col, { capped: false });
    const np = Math.max(1, Math.round(L / post)); for (let j = 0; j <= np; j++) { if (j === np && i < pts.length - 2 && !closed) continue; const p = lerp3(a, b, j / np); g.beam(p, up(p, h), rail, rail, col, { up: [b[0] - a[0], 0, b[2] - a[2]], capped: false }); }
    if (pitch) { const n = Math.round(L / pitch); for (let j = 1; j < n; j++) { const p = lerp3(a, b, j / n); g.beam(up(p, low), up(p, h), bar, bar, col, { up: [b[0] - a[0], 0, b[2] - a[2]], capped: false }); } }
  }
}

/** 物干し竿と洗濯物 */
function laundry(k, x0, x1, y, z, rnd) {
  const g = k.trim, steel = lin(0xb8c0c4); g.cyl([x0, y, z], [x1, y, z], 0.014, 0.014, 5, steel);
  let x = x0 + rnd.range(0.1, 0.5); const cols = [0xf1f0ea, 0xe6ebef, 0x8fb0c4, 0xd9b7a6, 0xf3efe0, 0x5b7089, 0xc9d4c0, 0xd8c65f].map(lin);
  while (x < x1 - 0.5) {
    const w = rnd.range(0.32, 0.72), h = rnd.range(0.45, 0.85), c = rnd.pick(cols), sway = rnd.range(-0.05, 0.05); if (x + w > x1) break;
    const m = 4; for (let i = 0; i < m; i++) { const a = x + (w * i) / m, b = x + (w * (i + 1)) / m, za = Math.sin(i * 2.1) * 0.025, zb = Math.sin((i + 1) * 2.1) * 0.025; g.sheet([a, y - h, z + za + sway], [b, y - h, z + zb + sway], [b, y, z + 0.015], [a, y, z + 0.015], mul(c, 0.86 + 0.14 * Math.cos(i * 2.1))); }
    x += w + rnd.range(0.06, 0.5);
  }
}

/** 室外機 (正面 +Z) */
export function acUnit(k, x, y, z, ry, rnd) {
  k.in([x, y, z], [Math.cos(ry), 0, -Math.sin(ry)], [Math.sin(ry), 0, Math.cos(ry)], () => {
    const g = k.trim, c = jitter(lin(0xd9d5c6), rnd, 0.07), dk = lin(0x25282a);
    g.box(-0.4, 0.08, -0.15, 0.4, 0.68, 0.15, c, 'y'); g.box(-0.36, 0, -0.12, -0.26, 0.08, 0.12, lin(0x6d6d69), 'yY'); g.box(0.26, 0, -0.12, 0.36, 0.08, 0.12, lin(0x6d6d69), 'yY');
    g.cyl([-0.1, 0.38, 0.151], [-0.1, 0.38, 0.153], 0.245, 0.245, 18, dk, { cap: '1' });
    for (const r of [0.25, 0.17, 0.09]) { const seg = 16; for (let i = 0; i < seg; i++) { const a = (i / seg) * 6.2832, b = ((i + 1) / seg) * 6.2832; g.quad([-0.1 + Math.cos(a) * r, 0.38 + Math.sin(a) * r, 0.168], [-0.1 + Math.cos(b) * r, 0.38 + Math.sin(b) * r, 0.168], [-0.1 + Math.cos(b) * (r - 0.012), 0.38 + Math.sin(b) * (r - 0.012), 0.168], [-0.1 + Math.cos(a) * (r - 0.012), 0.38 + Math.sin(a) * (r - 0.012), 0.168], c); } }
    for (let i = 0; i < 4; i++) { const a = (i / 4) * Math.PI; g.beam([-0.1 - Math.cos(a) * 0.25, 0.38 - Math.sin(a) * 0.25, 0.166], [-0.1 + Math.cos(a) * 0.25, 0.38 + Math.sin(a) * 0.25, 0.166], 0.01, 0.006, c, { up: [0, 0, 1], capped: false }); }
    g.box(0.2, 0.16, 0.15, 0.36, 0.6, 0.156, mul(c, 0.86), 'z');
  });
}

/** 八木式テレビアンテナ (支線付き)。すべての家が同じ送信塔の方角を向く */
function antenna(k, x, y, z, ry, rnd) {
  const g = k.galv, c = lin(0xb9bcbc), H = rnd.range(2.2, 3.2), top = [x, y + H, z];
  g.cyl([x, y - 0.1, z], top, 0.017, 0.015, 6, c);
  for (let i = 0; i < 4; i++) { const a = i * 1.5708 + 0.785; g.beam([x + Math.cos(a) * 1.5, y - 0.62, z + Math.sin(a) * 1.5], [x, y + H * 0.66, z], 0.005, 0.005, mul(c, 0.5), { capped: false }); }
  const ay = ry + 1.0, D = [Math.sin(ay - 0.62) , 0, -Math.cos(ay - 0.62)], S = [-D[2], 0, D[0]];
  const yagi = (h, L, n, w0, w1) => { const p = [x, y + h, z]; g.beam(add(p, D, -L * 0.35), add(p, D, L * 0.65), 0.018, 0.018, c); for (let i = 0; i < n; i++) { const q = add(p, D, -L * 0.35 + (L * (i + 0.1)) / n), w = w0 + ((w1 - w0) * i) / n; g.beam(add(q, S, -w / 2), add(q, S, w / 2), 0.009, 0.009, c, { capped: false }); } };
  yagi(H - 0.08, 1.75, 13, 0.36, 0.2); yagi(H - 0.75, 1.9, 7, 1.55, 0.78);
}

/** プロパンガス・給湯器・電力量計など、裏手の設備 (壁の枠の中) */
function backyardKit(k, u, st, rnd, gy) {
  const t = k.trim;
  for (let i = 0; i < 2; i++) { const x = u + i * 0.42, c = jitter(lin(0x9ea2a0), rnd, 0.06); t.cyl([x, gy, 0.3], [x, gy + 1.05, 0.3], 0.18, 0.18, 14, c); t.ell([x, gy + 1.05, 0.3], 0.18, 0.09, 0.18, 14, 4, c, { v0: 0, v1: 0.5 }); t.cyl([x, gy + 1.1, 0.3], [x, gy + 1.26, 0.3], 0.07, 0.07, 8, mul(c, 0.8), { cap: '1' }); }
  t.tube([[u, gy + 1.24, 0.28], [u + 0.2, gy + 1.42, 0.12], [u + 0.42, gy + 1.24, 0.28]], 0.012, 5, lin(0xc7842b));
  const hx = u + 1.05; t.box(hx, 1.0, 0, hx + 0.36, 1.62, 0.22, lin(0xcfccc0), 'z'); t.box(hx + 0.1, 1.42, 0.22, hx + 0.26, 1.55, 0.26, lin(0x33363a), 'z'); // 給湯器
  for (const dx of [0.08, 0.18, 0.28]) t.cyl([hx + dx, 0.05, 0.08], [hx + dx, 1.0, 0.08], 0.013, 0.013, 5, lin(0xb9b5a8));
  t.box(u - 0.65, 1.35, 0, u - 0.43, 1.78, 0.13, lin(0xc9c6ba), 'z'); t.cyl([u - 0.54, 1.62, 0.13], [u - 0.54, 1.62, 0.2], 0.075, 0.07, 12, lin(0x8f9a9c), { cap: '1' }); // 電力量計
  t.cyl([u - 0.54, 1.78, 0.04], [u - 0.54, 5.2, 0.04], 0.014, 0.014, 5, lin(0xb9b5a8));
}

// ───────────────────────── 屋根 ─────────────────────────

/** 流れ 1 面。a,b = 軒先 (外から見て左→右), c,d = 棟側 (右→左)。裏と軒先の小口も作る */
function roofSlope(k, a, b, c, d, st, { t = 0.1, gutter = true, lod = 0, waves = true } = {}) {
  const T = nrm(sub(b, a)), n = nrm(crs(sub(c, a), sub(d, b))), V = crs(n, T);
  const uv = (p) => { const q = sub(p, a); return [q[0] * T[0] + q[1] * T[1] + q[2] * T[2], q[0] * V[0] + q[1] * V[1] + q[2] * V[2], st.roofKind, st.seed]; };
  const same = Math.hypot(...sub(c, d)) < 0.02, up = [0, t, 0], A = add(a, up), B = add(b, up), C = add(c, up), D = add(d, up);
  if (same) { k.roof.poly([A, B, C], st.roofCol, [uv(a), uv(b), uv(c)], T); k.trim.poly([b, a, c], st.soffit); }
  else { k.roof.quad(A, B, C, D, st.roofCol, [uv(a), uv(b), uv(c), uv(d)], T); k.trim.quad(b, a, d, c, st.soffit); }
  // 鼻隠し
  k.trim.quad(add(a, [0, -0.09, 0]), add(b, [0, -0.09, 0]), B, A, st.trimCol);
  k.trim.quad(add(b, [0, -0.09, 0]), add(a, [0, -0.09, 0]), a, b, st.trimCol);
  const L = Math.hypot(...sub(b, a));
  if (lod === 0 && st.roofKind === 0 && waves) { // 軒瓦の丸い小口
    const m = Math.floor(L / 0.25), out = nrm([-V[0], 0, -V[2]]);
    for (let i = 0; i < m; i++) { const p = add(add(a, T, 0.125 + i * 0.25), [0, t + 0.004, 0]); k.trim.cyl(add(p, V, 0.05), add(p, out, 0.035), 0.075, 0.075, 6, mul(st.roofCol, 0.52), { a0: 0, a1: Math.PI, up: [0, -1, 0] }); }
  }
  if (gutter && lod < 2) { // 半丸の雨樋
    const out = nrm([-V[0], 0, -V[2]]), g0 = add(add(a, out, 0.06), [0, 0.0, 0]), g1 = add(add(b, out, 0.06), [0, 0.0, 0]);
    k.trim.cyl(g0, g1, 0.058, 0.058, 6, st.gutter, { a0: 0, a1: Math.PI, up: [0, 1, 0] }); k.trim.cyl(g1, g0, 0.05, 0.05, 6, mul(st.gutter, 0.55), { a0: Math.PI, a1: Math.PI * 2, up: [0, 1, 0] });
  }
}
/** 棟瓦・棟包み */
function ridgeLine(k, p0, p1, st, lod) {
  if (st.roofKind === 0) {
    k.trim.beam(add(p0, [0, 0.13, 0]), add(p1, [0, 0.13, 0]), 0.2, 0.2, mul(st.roofCol, 0.5)); const seg = lod ? 4 : 7;
    k.trim.cyl(add(p0, [0, 0.21, 0]), add(p1, [0, 0.21, 0]), 0.115, 0.115, seg, mul(st.roofCol, 0.62), { a0: 0, a1: Math.PI, up: [0, -1, 0] });
    if (lod === 0) for (const [p, q] of [[p0, p1], [p1, p0]]) { const d = nrm(sub(p, q)); k.trim.obox(add(add(p, d, 0.03), [0, 0.18, 0]), mul(nrm(crs(d, [0, 1, 0])), 0.19), [0, 0.2, 0], mul(d, -0.05), mul(st.roofCol, 0.45)); }
  } else k.trim.beam(add(p0, [0, 0.11, 0]), add(p1, [0, 0.11, 0]), 0.24, 0.07, mul(st.roofKind === 2 ? st.roofCol : lin(0x4d4a45), 0.8));
}

/** 切妻。axis: 棟の向き */
function gable(k, r, y, st, axis, pitch, over, lod) {
  const run = (X, Z, L, W) => k.in([(r.x0 + r.x1) / 2, y, (r.z0 + r.z1) / 2], X, Z, () => {
    const ha = L / 2 + over * 0.75, hb = W / 2 + over, h = (W / 2) * pitch, ye = -over * pitch;
    roofSlope(k, [-ha, ye, hb], [ha, ye, hb], [ha, h, 0], [-ha, h, 0], st, { lod }); roofSlope(k, [ha, ye, -hb], [-ha, ye, -hb], [-ha, h, 0], [ha, h, 0], st, { lod });
    ridgeLine(k, [-ha, h, 0], [ha, h, 0], st, lod);
    const e = { k: st.kind2 ?? st.kind, s: st.seed }, wc = st.col2 ?? st.col;
    k.in([L / 2, 0, 0], [0, 0, -1], [1, 0, 0], () => k.wall.poly([[-W / 2, 0, 0], [W / 2, 0, 0], [0, h, 0]], wc, e)); k.in([-L / 2, 0, 0], [0, 0, 1], [-1, 0, 0], () => k.wall.poly([[-W / 2, 0, 0], [W / 2, 0, 0], [0, h, 0]], wc, e));
    for (const s of [-1, 1]) { for (const q of [-1, 1]) k.trim.beam([s * ha, ye - 0.02, q * hb], [s * ha, h - 0.02, 0], 0.035, 0.2, st.trimCol); if (lod === 0) { k.in([s * (L / 2 + 0.01), h * 0.52, 0], [0, 0, -s], [s, 0, 0], () => { k.trim.box(-0.22, -0.16, 0, 0.22, 0.16, 0.03, st.trimCol, 'z'); for (let i = 0; i < 5; i++) k.trim.box(-0.19, -0.12 + i * 0.055, 0.03, 0.19, -0.1 + i * 0.055, 0.04, mul(st.trimCol, 0.5), 'z'); }); } }
    downpipes(k, hb, ye, L, W, y, st, lod);
  });
  if (axis === 'x') run([1, 0, 0], [0, 0, 1], r.x1 - r.x0, r.z1 - r.z0); else run([0, 0, -1], [1, 0, 0], r.z1 - r.z0, r.x1 - r.x0);
}
function downpipes(k, hb, ye, L, W, y, st, lod) {
  if (lod > 1) return;
  for (const [sx, sz] of [[1, 1], [-1, -1]]) { const x = sx * (L / 2 - 0.12), z0 = sz * (hb + 0.05), z1 = sz * (W / 2 + 0.05); k.trim.tube([[x, ye - 0.03, z0], [x, ye - 0.14, z0], [x, ye - 0.42, z1], [x, ye - 0.6, z1], [x, -y + (st.pipeTo ?? 0.1), z1]], 0.031, 6, st.gutter); }
}
/** 寄棟 */
function hip(k, r, y, st, pitch, over, lod) {
  const lx = r.x1 - r.x0, lz = r.z1 - r.z0, along = lx >= lz, L = along ? lx : lz, W = along ? lz : lx;
  k.in([(r.x0 + r.x1) / 2, y, (r.z0 + r.z1) / 2], along ? [1, 0, 0] : [0, 0, -1], along ? [0, 0, 1] : [1, 0, 0], () => {
    const ha = L / 2 + over, hb = W / 2 + over, h = hb * pitch - over * pitch, ye = -over * pitch, rr = Math.max(0, ha - hb);
    roofSlope(k, [-ha, ye, hb], [ha, ye, hb], [rr, h, 0], [-rr, h, 0], st, { lod }); roofSlope(k, [ha, ye, -hb], [-ha, ye, -hb], [-rr, h, 0], [rr, h, 0], st, { lod });
    roofSlope(k, [ha, ye, hb], [ha, ye, -hb], [rr, h, 0], [rr, h, 0], st, { lod }); roofSlope(k, [-ha, ye, -hb], [-ha, ye, hb], [-rr, h, 0], [-rr, h, 0], st, { lod });
    if (rr > 0.1) ridgeLine(k, [-rr, h, 0], [rr, h, 0], st, lod);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) ridgeLine(k, [sx * ha, ye, sz * hb], [sx * rr, h, 0], st, 1);
    downpipes(k, hb, ye, L, W, y, st, lod);
  });
}
/** 片流れ (軒が low 側の面)。下屋にも使う。high 側は壁に取り付くときは wall=true */
function shed(k, r, y, st, low, pitch, over, lod, { attached = false, thick = 0.1 } = {}) {
  const [o, X, Z, len] = FACE[low](r), W = low === 'S' || low === 'N' ? r.z1 - r.z0 : r.x1 - r.x0;
  k.in([o[0], y, o[2]], X, Z, () => {
    const s = over * 0.7, hi = attached ? 0 : over * 0.6, yl = -over * pitch, yh = (W + hi) * pitch;
    roofSlope(k, [-s, yl, over], [len + s, yl, over], [len + s, yh, -W - hi], [-s, yh, -W - hi], st, { lod, t: thick });
    const e = { k: st.kind2 ?? st.kind, s: st.seed }, wc = st.col2 ?? st.col, H = W * pitch;
    k.in([len, 0, 0], [0, 0, -1], [1, 0, 0], () => k.wall.poly([[0, 0, 0], [W, 0, 0], [W, H, 0]], wc, e)); k.in([0, 0, -W], [0, 0, 1], [-1, 0, 0], () => k.wall.poly([[0, 0, 0], [W, 0, 0], [0, H, 0]], wc, e));
    if (!attached) k.in([len, 0, -W], [-1, 0, 0], [0, 0, -1], () => k.wall.quad([0, 0, 0], [len, 0, 0], [len, H, 0], [0, H, 0], wc, e));
    for (const x of [-s, len + s]) k.trim.beam([x, yl - 0.02, over], [x, yh - 0.02, -W - hi], 0.035, 0.2, st.trimCol);
    if (!attached) k.trim.beam([-s, yh, -W - hi], [len + s, yh, -W - hi], 0.05, 0.22, st.trimCol);
    if (lod < 2) k.trim.tube([[len - 0.1, yl - 0.03, over + 0.05], [len - 0.1, yl - 0.16, over + 0.05], [len - 0.1, yl - 0.36, 0.05], [len - 0.1, -y + (st.pipeTo ?? 0.1), 0.05]], 0.03, 6, st.gutter);
  });
}

// ───────────────────────── 住宅 ─────────────────────────

const WALLS = [0xe8e2d3, 0xd8ccb2, 0xc6c4bb, 0xc3d1d4, 0xdccdb9, 0xecebe4, 0xb7b1a1, 0xd3d6ca, 0xe3d6bd, 0xcfc3b0].map(lin);
const WOODS = [0x6b5442, 0x54453a, 0x7a6450].map(lin);
const KAWARA = [0x9aa0a6, 0x7c8288, 0x5f7f92, 0xa17a62, 0xb0714f, 0x868c84].map(lin);
const SLATE = [0x6d7074, 0x7b6d60, 0x59675e, 0x6a5450, 0x5b6470].map(lin);
const METAL = [0x7d4a3a, 0x4a6a74, 0x8b8f8c, 0x5c6f5a, 0x6b4e44].map(lin);

function makeStyle(rnd, i) {
  const roofKind = [0, 0, 1, 0, 2, 1, 0, 1][Math.floor(rnd() * 8)], kind = rnd.pick([0, 0, 0, 1, 1, 3]), col = jitter(rnd.pick(WALLS), rnd, 0.05), sash = rnd.pick([lin(0xb4b7b6), lin(0xb4b7b6), lin(0x4b3c30), lin(0xe4e3dd)]);
  const two = rnd.chance(0.42), wood = rnd.chance(0.3);
  return {
    rnd, seed: (i * 0.6180339) % 1 + i * 0.01, kind, col, kind2: two ? (wood ? 2 : rnd.pick([0, 1])) : kind, col2: two ? (wood ? rnd.pick(WOODS) : jitter(rnd.pick(WALLS), rnd, 0.05)) : col,
    roofKind, roofCol: jitter(rnd.pick([KAWARA, SLATE, METAL][roofKind]), rnd, 0.1), sash, trimCol: rnd.pick([0xdedad0, 0x6a5a4c, 0xcfc9ba, 0x4a4138].map(lin)), soffit: rnd.pick([0xcfc8ba, 0xb59c7c, 0xdcd8cd].map(lin)),
    gutter: rnd.pick([0x7a6a5b, 0xa9a59a, 0x5a4c42, 0xcfcac0].map(lin)), shutter: rnd.pick([0xb9b4a4, 0x9b8b74, 0xc7c8c4, 0x7f7463].map(lin)), door: rnd.pick([0x4d3527, 0x6b4a33, 0x5c5f60, 0x3c4a44].map(lin)),
  };
}

/** 面の長さに応じて窓を割り付ける */
function layoutWindows(len, fl, face, st, y, { sweep = 0, skip = null } = {}) {
  const r = st.rnd, out = [], n = Math.max(1, Math.round(len / (face === 'S' ? 3.3 : 3.6))), bay = len / n, base = y + 0.02;
  for (let i = 0; i < n; i++) {
    const u = bay * (i + 0.5) + r.range(-0.25, 0.25); if (skip && Math.abs(u - skip) < 1.7) continue;
    if (face === 'S') {
      if (sweep && r.chance(sweep)) { const w = Math.min(bay - 0.5, r.pick([1.65, 1.65, 2.55])); out.push({ u, w, v: base, h: 1.95, box: fl === 1 && r.chance(0.55) && bay - w > 1.3 ? 1 : 0, eave: fl === 1 && r.chance(0.35), type: r.chance(0.08) ? 'shut' : 'slide', mid: r.chance(0.5) ? 0.42 : 0 }); }
      else if (r.chance(0.9)) { const w = Math.min(bay - 0.4, 1.65); out.push({ u, w, v: base + 0.85, h: 1.1, box: r.chance(0.3) ? 1 : 0, eave: r.chance(0.3), type: r.chance(0.08) ? 'shut' : 'slide' }); }
    } else if (face === 'N') {
      const q = r(); if (q < 0.42) out.push({ u, w: r.pick([0.6, 0.75]), v: base + 1.15, h: 0.75, grille: fl === 1, curtain: 2 }); else if (q < 0.85) out.push({ u, w: 1.2, v: base + 0.95, h: 0.95, grille: fl === 1 && r.chance(0.6) });
    } else {
      const q = r(); if (q < 0.5) out.push({ u, w: 1.65, v: base + 0.85, h: 1.1, box: r.chance(0.35) ? 1 : 0, eave: r.chance(0.35) }); else if (q < 0.78) out.push({ u, w: 0.75, v: base + 0.85, h: 1.1 }); else if (q < 0.9) out.push({ u, w: 0.45, v: base + 0.6, h: 1.4, curtain: 2 });
    }
  }
  return out;
}

function house(k, p, lod, idx) {
  const rnd = rng(101 + idx * 37), st = makeStyle(rnd, idx), [lo, hi] = siteRange(p);
  const fy = floorLevel(p), bottom = lo - 0.9 - fy, w = p.w / 2 - 0.35, d = p.d / 2 - 0.35;
  const H1 = 2.75, H2 = 2.6, plan = lod === 2 ? rnd.pick([0, 1]) : rnd.pick([0, 1, 2, 2, 3]);
  const gLocal = (x, z) => { const [a, b] = p.toWorld(x, z); return groundY(a, b) - fy; };
  const entry = p.cz > -27 && p.cx > 0 ? 'N' : p.cx > 0 ? (p.cx < 14 ? 'W' : 'S') : 'S';
  k.at(p.cx, fy, p.cz, p.ry, () => {
    const F1 = { x0: -w, x1: w, z0: -d, z1: d };
    // 2 階の載り方: 0 総二階 / 1 南に下屋 / 2 南がバルコニー / 3 東西どちらかが平屋
    const back = plan === 1 || plan === 2 ? rnd.range(1.1, 1.7) : 0, cut = plan === 3 ? rnd.range(2.6, 3.6) : 0, cs = rnd.chance(0.5) ? 1 : -1;
    const F2 = { x0: -w + (cs < 0 ? cut : 0), x1: w - (cs > 0 ? cut : 0), z0: -d, z1: d - back };
    // 基礎
    const pc = mul(lin(0xcfcac0), rnd.range(0.8, 1)); k.conc.box(-w + 0.03, bottom, -d + 0.03, w - 0.03, 0, d - 0.03, pc, 'yY');
    if (lod === 0) for (const s of ['S', 'N', 'E', 'W']) { const [o, X, Z, len] = FACE[s](F1); k.in(o, X, Z, () => { k.trim.box(0, -0.03, -0.03, len, 0.015, 0.025, st.trimCol, 'zxX'); for (let u = 1.4; u < len - 0.8; u += 2.7) k.trim.box(u, -0.3, -0.03, u + 0.36, -0.14, -0.022, lin(0x3a3a38), 'z'); }); }
    const s1 = { ...st }, s2 = { ...st, kind: st.kind2, col: st.col2 };
    for (const f of ['S', 'E', 'N', 'W']) {
      const len1 = FACE[f](F1)[3], wins = [], exposed = gLocal(...{ S: [0, d + 0.3], N: [0, -d - 0.3], E: [w + 0.3, 0], W: [-w - 0.3, 0] }[f]);
      let skip = null;
      if (f === entry) { skip = len1 * rnd.range(0.3, 0.7); wins.push({ u: skip, w: 0.98, v: 0.02, h: 2.15, type: 'door' }); }
      if (exposed < 1.2) wins.push(...layoutWindows(len1, 1, f, s1, 0, { sweep: 0.75, skip })); // 斜面に埋まる面には窓を付けない
      wallFace(k, F1, f, 0, H1, s1, wins, lod);
      if (p.floors > 1) wallFace(k, F2, f, H1, H1 + H2, s2, layoutWindows(FACE[f](F2)[3], 2, f, s2, H1 + 0.12, { sweep: plan === 2 ? 1 : 0.12 }), lod);
      if (skip !== null && lod < 2) porch(k, F1, f, skip, st, p, gLocal, lod);
    }
    if (lod === 0) for (const f of ['S', 'E', 'N', 'W']) { const [o, X, Z, len] = FACE[f](F2); k.in(o, X, Z, () => k.trim.box(-0.03, H1 - 0.06, 0, len + 0.03, H1 + 0.06, 0.035, st.trimCol, 'z')); } // 胴差しの幕板
    const top = H1 + H2, pitch = st.roofKind === 0 ? rnd.range(0.42, 0.52) : rnd.range(0.32, 0.5), over = rnd.range(0.5, 0.75), form = lod === 2 ? rnd() * 0.8 : rnd();
    const lx = F2.x1 - F2.x0, lz = F2.z1 - F2.z0;
    let ridgeY = top;
    if (form < 0.45) { const ax = rnd.chance(0.7) === lx > lz ? 'x' : 'z'; gable(k, F2, top, st, ax, pitch, over, lod); ridgeY = top + ((ax === 'x' ? lz : lx) / 2) * pitch; }
    else if (form < 0.85) { hip(k, F2, top, st, pitch, over, lod); ridgeY = top + (Math.min(lx, lz) / 2) * pitch; }
    else { const sh = { ...st, roofKind: 2, roofCol: st.roofKind === 2 ? st.roofCol : METAL[idx % 5] }; shed(k, F2, top, sh, rnd.pick(['N', 'S']), 0.2, 0.55, lod); ridgeY = top + lz * 0.12; }
    // 下屋
    const lean = { ...st, pipeTo: 0.1, kind2: st.kind, col2: st.col };
    if (plan === 1) shed(k, { x0: -w, x1: w, z0: d - back, z1: d }, H1, lean, 'S', 0.34, 0.5, lod, { attached: true });
    if (cut) shed(k, cs > 0 ? { x0: w - cut, x1: w, z0: -d, z1: d } : { x0: -w, x1: -w + cut, z0: -d, z1: d }, H1, lean, cs > 0 ? 'E' : 'W', 0.34, 0.5, lod, { attached: true });
    if (plan === 2) balcony(k, { x0: -w, x1: w, z0: d - back, z1: d + 0.25 }, H1, st, lod, rnd);
    else if (plan === 0 && lod < 2 && rnd.chance(0.7)) { const bx = rnd.range(0.5, 1) * w; balcony(k, { x0: -bx, x1: bx * 0.6, z0: d, z1: d + 1.05 }, H1, st, lod, rnd, true); }
    if (lod < 2 || rnd.chance(0.5)) antenna(k, rnd.range(-0.3, 0.3) * lx * 0.5 + (F2.x0 + F2.x1) / 2, ridgeY + 0.05, (F2.z0 + F2.z1) / 2, 0, rnd);
    if (lod < 2) { // 屋外設備
      const g = (x, z) => gLocal(x, z) - 0.02;
      const side = rnd.chance(0.5) ? 1 : -1, xx = side * (w + 0.32); for (let i = 0; i < 2; i++) { const z = rnd.range(-0.6, 0.7) * d; if (Math.abs(g(xx, z)) < 1.6) { acUnit(k, xx, g(xx, z), z, side * Math.PI / 2, rnd); k.trim.box(side > 0 ? w : -w - 0.07, g(xx, z) + 0.5, z - 0.5, side > 0 ? w + 0.07 : -w, H1 + rnd.range(0, 1.6), z - 0.42, mul(st.col, 0.92)); } }
      const f = entry === 'N' ? 'E' : 'N', [o, X, Z, len] = FACE[f](F1), gu = len * 0.68, wp = f === 'N' ? [w - gu, -d - 0.3] : [w + 0.3, d - gu];
      if (Math.abs(gLocal(...wp)) < 1.4) k.in(o, X, Z, () => backyardKit(k, gu, st, rnd, gLocal(...wp)));
      if (rnd.chance(0.4)) dish(k, -w + 0.4, H1 + 1.6, d - back + 0.1);
    }
  });
  if (lod < 2) fence(k, p, rnd, entry, st);
  return { y0: bottom + fy, y1: fy + H1 + H2 + 1.8 };
}

/** BS アンテナ (当時の新しさの象徴)。南西の空を向く */
function dish(k, x, y, z) {
  const t = k.trim, c = lin(0xe6e6e1), D = nrm([-0.55, 0.62, 0.57]), S = nrm(crs(D, [0, 1, 0])), V = crs(S, D), p = [x, y, z + 0.35], seg = 14, R = 0.24;
  t.beam([x, y, z - 0.1], add(p, D, -0.06), 0.03, 0.03, lin(0x9a9c9a));
  const ring = (rr, off) => Array.from({ length: seg }, (_, i) => { const a = (i / seg) * 6.2832; return add(add(add(p, S, Math.cos(a) * rr), V, Math.sin(a) * rr), D, off); });
  const a = ring(R, 0.05), b = ring(R * 0.5, 0.012); for (let i = 0; i < seg; i++) { const j = (i + 1) % seg; t.sheet(a[i], a[j], b[j], b[i], c); t.sheet(b[i], b[j], p, p, c); }
  t.beam(add(p, V, -R), add(p, D, 0.24), 0.012, 0.012, lin(0x9a9c9a)); t.obox(add(p, D, 0.25), mul(S, 0.03), mul(V, 0.03), mul(D, 0.045), c);
}

/** 玄関ポーチ: 庇・段・外灯・郵便受け */
function porch(k, F, f, u, st, p, gLocal, lod) {
  const [o, X, Z] = FACE[f](F); const wx = o[0] + X[0] * u + Z[0] * 0.8, wz = o[2] + X[2] * u + Z[2] * 0.8, g = Math.max(-2.2, Math.min(0, gLocal(wx, wz)));
  k.in(o, X, Z, () => {
    k.trim.box(u - 1.0, 2.42, 0, u + 1.0, 2.54, 1.15, st.trimCol, 'z'); k.trim.box(u - 1.04, 2.54, 0, u + 1.04, 2.57, 1.19, mul(st.roofCol, 0.7), 'z'); for (const s of [-0.92, 0.92]) k.trim.cyl([u + s, g, 1.05], [u + s, 2.42, 1.05], 0.035, 0.035, 8, st.sash);
    const n = Math.max(1, Math.ceil(-g / 0.18)); for (let i = 0; i < n; i++) k.conc.box(u - 0.85, g - 0.4, i === 0 ? 0 : 1.0 + (i - 1) * 0.28, u + 0.85, -0.02 - i * (-g / n), 1.0 + i * 0.28, lin(0xc9c0b0), 'yz');
    k.trim.box(u + 0.62, 1.75, 0, u + 0.74, 1.98, 0.12, lin(0xe8e2cc), 'z'); // 外灯
    if (lod === 0) k.trim.box(u - 0.98, 1.05, 0, u - 0.66, 1.3, 0.14, lin(0xa3423a), 'z');
  });
}

/** バルコニー。hang=true は壁から持ち出し */
function balcony(k, r, y, st, lod, rnd, hang = false) {
  k.conc.box(r.x0, y - (hang ? 0.16 : 0.12), r.z0, r.x1, y + 0.03, r.z1, lin(0xd3cfc4), 'z');
  const inset = 0.05, pts = [[r.x0 + inset, y + 0.03, r.z0], [r.x0 + inset, y + 0.03, r.z1 - inset], [r.x1 - inset, y + 0.03, r.z1 - inset], [r.x1 - inset, y + 0.03, r.z0]];
  if (rnd.chance(0.5)) { // 腰壁 + 笠木
    const e = { k: st.kind, s: st.seed }, c = st.col, h = 0.92; k.wall.box(r.x0, y - 0.14, r.z1 - 0.1, r.x1, y + h, r.z1, c, 'y', e); for (const x of [r.x0, r.x1 - 0.1]) k.wall.box(x, y - 0.14, r.z0, x + 0.1, y + h, r.z1 - 0.1, c, 'yZz', e);
    k.trim.box(r.x0 - 0.02, y + h, r.z1 - 0.13, r.x1 + 0.02, y + h + 0.035, r.z1 + 0.03, st.sash); for (const x of [r.x0 - 0.02, r.x1 - 0.12]) k.trim.box(x, y + h, r.z0, x + 0.14, y + h + 0.035, r.z1 - 0.13, st.sash);
    if (lod < 2) railing(k.trim, [pts[1], pts[2]].map((q) => [q[0], y + h, q[2]]), 0.2, st.sash, { pitch: 0, post: 1.6, rail: 0.04 });
  } else railing(k.trim, pts, 1.08, st.sash, { pitch: lod === 0 ? 0.115 : lod === 1 ? 0.24 : 0, post: 1.8 });
  if (hang && lod < 2) for (const x of [r.x0 + 0.3, r.x1 - 0.3]) k.trim.beam([x, y - 0.75, r.z0], [x, y - 0.16, r.z1 - 0.2], 0.05, 0.06, st.sash);
  if (lod < 2) { if (rnd.chance(0.75)) laundry(k, r.x0 + 0.5, r.x1 - 0.5, y + 1.75, (r.z0 + r.z1) / 2 + 0.1, rnd); for (const x of [r.x0 + 0.5, r.x1 - 0.5]) k.trim.beam([x, y + 1.75, r.z0], [x, y + 1.75, r.z1 - 0.25], 0.03, 0.03, st.sash); if (rnd.chance(0.6)) acUnit(k, r.x1 - 0.7, y + 0.03, r.z0 + 0.25, 0, rnd); }
}

/** 敷地境界の塀 (地面に沿って段状に積む)。通路・隣棟にかかる所は建てない */
function fence(k, p, rnd, entry, st) {
  const ex = p.w / 2 + 1.5, ez = p.d / 2 + 1.7, kind = rnd.pick([0, 0, 1, 1, 2]), step = 1.6, col = mul([1, 1, 1], rnd.range(0.95, 1.35)); if (kind === 2) return;
  const run = (a, b, side) => {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.round(L / step), gate = side === entry ? Math.floor(n * 0.5) : -9;
    for (let i = 0; i < n; i++) {
      const q0 = [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n], q1 = [a[0] + ((b[0] - a[0]) * (i + 1)) / n, a[1] + ((b[1] - a[1]) * (i + 1)) / n], w0 = p.toWorld(...q0), w1 = p.toWorld(...q1), m = [(w0[0] + w1[0]) / 2, (w0[1] + w1[1]) / 2];
      const bad = ([x, z]) => corridorSD(x, z) < 0.5 || buildingSD(x, z, p) < 0.7; if (bad(w0) || bad(w1) || bad(m)) continue;
      const g0 = groundY(...w0), g1 = groundY(...w1), hi = Math.max(g0, g1), lo = Math.min(g0, g1); if (hi - lo > 1.5) continue;
      if (i === gate || i === gate + 1) { // 門柱と門扉
        if (i === gate) { k.block.obox([w0[0], hi + 0.45, w0[1]], [0.17, 0, 0], [0, 1.05, 0], [0, 0, 0.17], col); k.trim.box(w0[0] - 0.13, hi + 0.95, w0[1] - 0.2, w0[0] + 0.13, hi + 1.2, w0[1] - 0.17, lin(0x8b8f90)); railing(k.trim, [[w0[0], g0, w0[1]], [m[0], groundY(...m), m[1]]], 1.0, mul(st.sash, 0.7), { pitch: 0.1, post: 0.8, low: 0.12 }); } else k.block.obox([w1[0], hi + 0.45, w1[1]], [0.17, 0, 0], [0, 1.05, 0], [0, 0, 0.17], col);
        continue;
      }
      const h = kind === 0 ? 1.25 : 0.55, d = nrm([w1[0] - w0[0], 0, w1[1] - w0[1]]), s = [d[2], 0, -d[0]], hl = Math.hypot(w1[0] - w0[0], w1[1] - w0[1]) / 2, top = Math.ceil((hi + h) / 0.2) * 0.2, bot = lo - 0.7;
      k.block.obox([m[0], (top + bot) / 2, m[1]], mul(d, hl), [0, (top - bot) / 2, 0], mul(s, -0.06), col, 'y'); k.conc.obox([m[0], top + 0.025, m[1]], mul(d, hl), [0, 0.03, 0], mul(s, -0.085), lin(0xbdb8aa), 'y');
      if (kind === 1) railing(k.trim, [[w0[0], top + 0.05, w0[1]], [w1[0], top + 0.05, w1[1]]], 0.72, st.sash, { pitch: 0.12, post: 1.6, low: 0.05, rail: 0.035 });
    }
  };
  const s = k.f; run([-ex, ez], [ex, ez], 'S'); run([ex, ez], [ex, -ez], 'E'); run([ex, -ez], [-ex, -ez], 'N'); run([-ex, -ez], [-ex, ez], 'W'); k.f = s;
}

// ───────────────────────── 崖の上の家 (石張りの角柱) ─────────────────────────

const STONE = [1.12, 1.08, 1.02];
/** 坂の上から見える北面: 石張りの玄関棟・庇・外灯、2 階の木製縦格子、雨樋と設備 */
function villaEntrance(k, { y2, t2, st, bronze, bottom }) {
  const wood = lin(0x7a5a3e), pale = lin(0xe4e0d4), x0 = -1.55, x1 = 1.25, z0 = -7.15, z1 = -5.7, top = 3.95, dx0 = -0.75, dx1 = 0.45;
  k.stone.box(x0, bottom, z0, dx0, top, z1, STONE, 'yY'); k.stone.box(dx1, bottom, z0, x1, top, z1, STONE, 'yY'); k.stone.box(dx0, 2.55, z0, dx1, top, z1, STONE, 'Y'); k.stone.box(dx0, bottom, z0, dx1, 0.36, z1, mul(STONE, 0.9), 'y'); k.conc.box(x0 - 0.08, top, z0 - 0.08, x1 + 0.08, top + 0.1, z1, lin(0xcfc1a5));
  // 奥まった玄関扉と袖の細い窓
  k.trim.box(dx0, 0.36, z0 + 0.42, dx1, 2.55, z0 + 0.5, bronze); k.trim.box(dx0 + 0.06, 0.4, z0 + 0.37, dx1 - 0.34, 2.48, z0 + 0.43, st.door); for (let i = 1; i < 6; i++) k.trim.box(dx0 + 0.08, 0.4 + i * 0.35, z0 + 0.362, dx1 - 0.36, 0.41 + i * 0.35, z0 + 0.37, mul(st.door, 0.5)); k.trim.box(dx1 - 0.29, 0.5, z0 + 0.40, dx1 - 0.06, 2.42, z0 + 0.42, lin(0x9fb2ae)); k.galv.box(dx1 - 0.46, 1.1, z0 + 0.30, dx1 - 0.43, 1.9, z0 + 0.33, [1, 1, 1]);
  // 薄い庇と、支える細柱・段・外灯
  k.trim.box(x0 - 0.35, 2.72, z0 - 1.15, x1 + 0.35, 2.86, z0 + 0.02, pale); k.trim.box(x0 - 0.38, 2.82, z0 - 1.18, x1 + 0.38, 2.9, z0 + 0.02, lin(0x6f6a60), 'y'); for (const x of [x0 - 0.2, x1 + 0.2]) k.trim.cyl([x, bottom, z0 - 1.0], [x, 2.72, z0 - 1.0], 0.04, 0.04, 8, bronze);
  for (let i = 0; i < 3; i++) k.conc.box(x0 - 0.1, bottom, z0 - 0.55 - i * 0.34, x1 + 0.1, 0.34 - i * 0.16, z0 - 0.21 - i * 0.34, lin(0xc9bda6), 'y'); k.conc.box(x0, bottom, z0 - 0.21, x1, 0.345, z0 + 0.42, lin(0xc9bda6), 'y'); k.trim.box(x0 + 0.28, 1.95, z0 - 0.09, x0 + 0.42, 2.25, z0, bronze); k.trim.box(x0 + 0.16, 1.4, z0 - 0.03, x0 + 0.54, 1.55, z0, lin(0xe7e3d6));
  // 2 階の縦格子と水平の見切り
  for (let x = -5.0; x < -2.7; x += 0.115) k.trim.box(x, y2 + 0.05, -5.98, x + 0.045, t2 - 0.05, -5.92, mul(wood, 0.86 + 0.28 * Math.abs(Math.sin(x * 37)))); for (const y of [y2 + 0.12, y2 + 1.45, t2 - 0.2]) k.trim.box(-5.05, y, -5.92, -2.68, y + 0.05, -5.86, mul(wood, 0.8));
  k.trim.box(-6.02, t2 - 0.34, -5.86, 2.22, t2 - 0.28, -5.78, mul(pale, 0.7), 'Z');
  // 雨樋・電力量計・給湯器
  for (const [x, a, b] of [[-5.82, 3.05, 0.1], [5.7, 3.05, 0.1], [-5.82, t2, y2]]) { k.trim.cyl([x, b, -5.87], [x, a, -5.87], 0.036, 0.036, 8, st.gutter); for (let y = b + 0.4; y < a; y += 0.95) k.trim.box(x - 0.05, y, -5.9, x + 0.05, y + 0.03, -5.8, mul(st.gutter, 0.8)); }
  k.trim.box(5.0, 1.45, -5.93, 5.28, 1.86, -5.8, lin(0xb9bcb6)); k.trim.box(2.3, 0.9, -6.05, 2.78, 1.6, -5.8, lin(0xd8d6cc)); k.trim.box(2.36, 1.42, -6.06, 2.72, 1.52, -6.05, lin(0x4b4e4e)); k.galv.tube([[2.5, 0.9, -5.92], [2.5, 0.4, -5.92], [2.62, 0.2, -5.86]], 0.014, 5, [0.9, 0.9, 0.9]); acUnit(k, -4.1, 0.02, -6.25, Math.PI, st.rnd);
}

function villa(k, p) {
  const rnd = rng(7), fy = floorLevel(p), white = lin(0xe9e5da), bronze = lin(0x3d342c), wh = lin(0xe9ebe8);
  const st = { rnd, seed: 0.37, kind: 0, col: white, sash: bronze, trimCol: lin(0xdad6ca), soffit: lin(0xa9845c), shutter: lin(0xb5b0a4), door: lin(0x5a3f2c), roofKind: 3, roofCol: lin(0x9a978f), gutter: lin(0x8c877b) };
  k.at(p.cx, fy, p.cz, p.ry, () => {
    const bottom = -2.2, A = { x0: -6, x1: 6, z0: -5.8, z1: 3.4 }, B = { x0: -6, x1: 2.2, z0: -5.8, z1: 2.3 };
    k.stone.box(A.x0 - 0.04, bottom, A.z0 - 0.04, A.x1 + 0.04, 0.38, A.z1 + 0.04, mul(STONE, 0.92), 'yY'); // 石張りの腰
    const big = (u, w, y, h, n) => ({ u, w, v: y, h, panes: n, sashW: 0.045, curtain: rnd.pick([1, 3, 1]) });
    wallFace(k, A, 'S', 0.38, 3.05, st, [big(3.2, 2.5, 0.42, 2.35, 2), big(6.15, 2.6, 0.42, 2.35, 2), big(10.0, 3.0, 0.42, 2.35, 3)]);
    wallFace(k, A, 'W', 0.38, 3.05, st, [{ u: 1.6, w: 0.5, v: 0.9, h: 1.7, curtain: 2 }, { u: 2.6, w: 0.5, v: 0.9, h: 1.7, curtain: 2 }, big(7.0, 1.7, 0.7, 2.05, 1)]);
    wallFace(k, A, 'E', 0.38, 3.05, st, [{ u: 2, w: 1.65, v: 1, h: 1.2 }, { u: 5.4, w: 0.75, v: 1.2, h: 0.9 }]);
    wallFace(k, A, 'N', 0.38, 3.05, st, [{ u: 2.6, w: 1.2, v: 1.25, h: 0.95, curtain: 2 }, { u: 9.6, w: 1.65, v: 1.05, h: 1.2, curtain: 1 }]);
    // 1 階と 2 階の間の水平な床版 (海側へ張り出す)
    k.trim.box(-6.35, 3.05, -6.0, 6.35, 3.33, 4.5, lin(0xe4e0d4)); k.trim.box(-6.4, 3.24, -6.05, 6.4, 3.37, 4.55, lin(0xb9b4a6), 'y');
    k.conc.box(2.2, 3.37, -5.8, 6.2, 3.4, 4.4, lin(0xcbb99c), 'y'); k.conc.box(-6.2, 3.37, 2.3, 2.2, 3.4, 4.4, lin(0xcbb99c), 'y');
    const y2 = 3.4, t2 = 6.25;
    wallFace(k, B, 'S', y2, t2, st, [big(2.75, 2.4, y2 + 0.05, 2.3, 2), big(5.4, 2.4, y2 + 0.05, 2.3, 2)]);
    wallFace(k, B, 'W', y2, t2, st, [{ u: 1.5, w: 1.6, v: y2 + 1, h: 1.1 }, { u: 5.9, w: 0.42, v: y2 + 0.5, h: 1.9, curtain: 2 }, { u: 6.6, w: 0.42, v: y2 + 0.5, h: 1.9, curtain: 2 }]);
    wallFace(k, B, 'E', y2, t2, st, [big(2.2, 1.8, y2 + 0.05, 2.1, 2), { u: 5.6, w: 0.75, v: y2 + 1.1, h: 1 }]);
    wallFace(k, B, 'N', y2, t2, st, [{ u: 1.6, w: 1.65, v: y2 + 1, h: 1.1, curtain: 1 }, { u: 6.0, w: 1.6, v: y2 + 0.35, h: 2.1, curtain: 2 }]);
    // 屋根: 深い軒の水平屋根。軒裏は板張り
    k.trim.box(-7.0, t2, -6.7, 3.2, t2 + 0.3, 3.75, lin(0xe6e2d6), 'yY'); k.trim.quad([-7, t2, -6.7], [3.2, t2, -6.7], [3.2, t2, 3.75], [-7, t2, 3.75], st.soffit); k.trim.box(-7.05, t2 + 0.26, -6.75, 3.25, t2 + 0.34, 3.8, lin(0x6f6a60), 'yY');
    k.roof.quad([-7.05, t2 + 0.33, 3.8], [3.25, t2 + 0.33, 3.8], [3.25, t2 + 0.33, -6.75], [-7.05, t2 + 0.33, -6.75], st.roofCol, [[0, 0, 3, .3], [10.3, 0, 3, .3], [10.3, 10.5, 3, .3], [0, 10.5, 3, .3]], [1, 0, 0]);
    for (let x = -6.8; x < 3.1; x += 0.3) k.trim.box(x, t2 - 0.012, 2.35, x + 0.02, t2, 3.72, mul(st.soffit, 0.5), 'YzZ');
    // 石張りの角柱
    for (const [x0, z0, x1, z1, top] of [[-6.45, 2.15, -5.2, 3.7, 7.35], [1.35, 2.5, 2.35, 3.75, 6.25], [5.35, 2.6, 6.35, 3.75, 3.05], [-6.5, -3.4, -5.85, -1.7, 7.75]]) { k.stone.box(x0, bottom, z0, x1, top, z1, STONE, 'y'); if (top > 6.5) k.conc.box(x0 - 0.06, top, z0 - 0.06, x1 + 0.06, top + 0.1, z1 + 0.06, lin(0xd4c6aa)); }
    // 2 階テラスの手すり
    railing(k.trim, [[-6.2, y2, 3.75], [-6.2, y2, 4.35], [6.2, y2, 4.35], [6.2, y2, -5.75], [2.25, y2, -5.75]], 1.05, wh, { pitch: 0.12, post: 1.5 });
    // 1 階のテラス
    k.conc.box(-6.5, -1.6, 3.4, 6.5, 0.02, 6.1, lin(0xd9cdb6), 'yz'); for (let i = 0; i < 3; i++) k.conc.box(-1.6, -1.6, 6.1 + i * 0.32, 1.6, -0.16 - i * 0.17, 6.42 + i * 0.32, lin(0xd0c4ae), 'yz');
    // 屋上設備・外構
    antenna(k, 1.2, t2 + 0.4, -4.6, 0, rnd); dish(k, 1.9, t2 + 0.75, -3.4); acUnit(k, 5.2, y2, -4.9, 0, rnd); acUnit(k, 4.1, y2, -4.9, 0, rnd);
    k.trim.tube([[2.3, t2 - 0.02, -5.0], [2.3, t2 - 0.4, -5.0], [2.3, y2 + 0.1, -5.0]], 0.035, 6, st.gutter);
    villaEntrance(k, { y2, t2, st, bronze, bottom });
    laundry(k, 3, 5.6, y2 + 1.8, -3.2, rnd); for (const x of [3, 5.6]) k.trim.cyl([x, y2, -3.2], [x, y2 + 1.85, -3.2], 0.02, 0.02, 6, lin(0xb8c0c4));
    // 白い丸テーブルと椅子
    k.trim.cyl([-3.6, y2, 3.45], [-3.6, y2 + 0.7, 3.45], 0.03, 0.03, 6, wh); k.trim.cyl([-3.6, y2 + 0.7, 3.45], [-3.6, y2 + 0.73, 3.45], 0.42, 0.42, 16, wh, { cap: '01' });
    for (const s of [-1, 1]) { const x = -3.6 + s * 0.75; k.trim.box(x - 0.2, y2 + 0.4, 3.25, x + 0.2, y2 + 0.44, 3.65, wh); k.trim.box(x + s * 0.18 - 0.02, y2 + 0.44, 3.25, x + s * 0.18 + 0.02, y2 + 0.85, 3.65, wh); for (const [a, b] of [[-0.18, 3.27], [0.18, 3.27], [-0.18, 3.63], [0.18, 3.63]]) k.trim.cyl([x + a, y2, b], [x + a, y2 + 0.4, b], 0.012, 0.012, 5, wh); }
  });
  cliffRail(k); garage(k, st);
  return { y0: fy - 2.2, y1: fy + 7.8 };
}

/** 通路の縁 (符号付き距離 = d) の x 座標を二分法で求める (坂の東側) */
export function eastEdgeX(z, d = 0) { let a = roadX(z), b = a + 14; for (let i = 0; i < 40; i++) { const m = (a + b) / 2; if (corridorSD(m, z) < d) a = m; else b = m; } return (a + b) / 2; }
export function westEdgeX(z, d = 0) { let a = roadX(z), b = a - 14; for (let i = 0; i < 40; i++) { const m = (a + b) / 2; if (corridorSD(m, z) < d) a = m; else b = m; } return (a + b) / 2; }

/** 通路の縁から距離 level の線をたどる (通路を右手に見る向き = dir 1)。[[x, z], ...] */
export function traceEdge(x, z, level, step, count, dir = 1) {
  const out = [], e = 0.04;
  for (let i = 0; i <= count; i++) {
    let gx = 0, gz = 0;
    for (let q = 0; q < 6; q++) { gx = corridorSD(x + e, z) - corridorSD(x - e, z); gz = corridorSD(x, z + e) - corridorSD(x, z - e); const l = Math.hypot(gx, gz) || 1; gx /= l; gz /= l; const d = Math.max(-0.5, Math.min(0.5, corridorSD(x, z) - level)); x -= gx * d; z -= gz * d; }
    out.push([x, z, gx, gz]); x += -gz * step * dir; z += gx * step * dir;
  }
  return out;
}

/** 崖の縁の白い柵。角の数枚だけ曇りガラスの板が入る */
function cliffRail(k) {
  const pts = traceEdge(eastEdgeX(-17.6, 0.5), -17.6, 0.5, 0.75, 60, 1).filter((_, i) => i % 2 === 0).filter(([x]) => x < 24);
  const w = lin(0xe7eae8), q = pts.map(([x, z]) => [x, Math.max(groundY(x, z), groundY(x + 0.3, z - 0.3)) + 0.02, z]);
  railing(k.trim, q, 1.15, w, { pitch: 0.125, post: 1.5, rail: 0.05 });
  for (let i = 0; i < q.length - 1; i++) { const a = q[i], b = q[i + 1], d = Math.hypot(a[0] - 6, a[2] + 4); k.conc.beam([a[0], Math.min(a[1], b[1]) - 0.25, a[2]], [b[0], Math.min(a[1], b[1]) - 0.25, b[2]], 0.24, 0.6, lin(0xcfc8ba)); if (d < 7.5) { const s = 0.05; const up = (p, y) => [p[0], p[1] + y, p[2]]; k.trim.sheet(up(lerp3(a, b, s), 0.16), up(lerp3(a, b, 1 - s), 0.16), up(lerp3(a, b, 1 - s), 1.05), up(lerp3(a, b, s), 1.05), lin(0xb9d0cd)); } }
}

/** 坂道に面した石張りの車庫。擁壁に食い込ませる */
function garage(k, st) {
  const z0 = -25.0, z1 = -18.8, a = [eastEdgeX(z0) - 0.3, z0], b = [eastEdgeX(z1) - 0.3, z1], L = Math.hypot(b[0] - a[0], b[1] - a[1]), X = [(b[0] - a[0]) / L, 0, (b[1] - a[1]) / L], Z = [-X[2], 0, X[0]];
  const y0 = Math.min(roadY(z0), roadY(z1)), top = Math.max(groundY(5.2, -21) + 0.75, y0 + 3.2) - y0;
  // 面の枠: x = 上手 (北) → 下手 (南) , z = 坂道側
  k.in([a[0], y0, a[1]], X, Z, () => {
    const s0 = 1.15, s1 = L - 1.35, h = 2.45, dk = lin(0xb9b6ab), floor = roadY((z0 + z1) / 2) - y0 + 0.06;
    k.stone.box(0, -0.5, -2.2, s0, top, 0, STONE, 'y'); k.stone.box(s1, -0.5, -2.2, L, top + 0.35, 0.12, STONE, 'y'); k.stone.box(s0, floor + h, -2.2, s1, top, -0.06, STONE, 'xX');
    k.conc.box(-0.07, top, -2.25, s1, top + 0.1, 0.08, lin(0xd4c6aa)); k.conc.box(s1 - 0.08, top + 0.35, -2.25, L + 0.08, top + 0.47, 0.2, lin(0xd4c6aa));
    // シャッター (横桟)
    const n = 26; for (let i = 0; i < n; i++) { const v0 = floor + (h * i) / n, v1 = floor + (h * (i + 1)) / n, m = (v0 + v1) / 2, c = mul(dk, 0.92 + 0.08 * Math.sin(i * 7.7)); k.trim.quad([s0, v0, -0.36], [s1, v0, -0.36], [s1, m, -0.325], [s0, m, -0.325], c); k.trim.quad([s0, m, -0.325], [s1, m, -0.325], [s1, v1, -0.36], [s0, v1, -0.36], mul(c, 0.9)); }
    k.trim.box(s0, floor + h - 0.24, -0.4, s1, floor + h, -0.2, lin(0x9d9a90), 'z'); k.trim.box(s0, floor, -0.36, s1, floor + 0.07, -0.3, lin(0x7d7b73), 'z');
    for (const [p, q] of [[s0, s0 + 0.05], [s1 - 0.05, s1]]) k.trim.box(p, floor, -0.4, q, floor + h, -0.26, lin(0x8d8a80), 'z');
    k.conc.box(s0 - 0.05, -0.5, -0.6, s1 + 0.05, floor, 0.35, lin(0xbdb8aa), 'yz');
    k.trim.box(s1 + 0.35, 1.35, 0.12, s1 + 0.75, 1.62, 0.2, lin(0x4a4b4c), 'z'); k.trim.box(s1 + 0.42, 1.95, 0.12, s1 + 0.68, 2.25, 0.26, lin(0xe8e2cc), 'z'); // 郵便受け・外灯
    k.trim.cyl([s1 - 0.4, top, -0.5], [s1 - 0.4, top + 0.9, -0.5], 0.02, 0.02, 6, lin(0xe7eae8));
    railing(k.trim, [[0.1, top + 0.1, -0.35], [s1 - 0.1, top + 0.1, -0.35]], 0.85, lin(0xe7eae8), { pitch: 0.125, post: 1.4 });
  });
}

// ───────────────────────── 陸屋根の大きな建物 ─────────────────────────

function flatBlock(k, p, lod, idx) {
  const rnd = rng(900 + idx * 13), clinic = p.type === 'clinic', [lo, hi] = siteRange(p, 0.2), fh = clinic ? 3.5 : 2.85, n = p.floors, fy = clinic ? lo + 0.7 : lo + (hi - lo) * 0.5 + 0.4, bottom = lo - 1 - fy, H = fh * n;
  const base = clinic ? lin(0xdcd9cf) : lin(0xd6cbb6), st = { rnd, seed: idx * 0.17, kind: clinic ? 4 : 3, col: base, sash: lin(0xa9adad), trimCol: lin(0xcac6ba), soffit: lin(0xc6c2b6), shutter: lin(0xb4b2a8), door: lin(0x6a6d6c), roofKind: 3, roofCol: lin(0x8d8c86), gutter: lin(0x9a968a) };
  const w = p.w / 2 - 0.4, d = p.d / 2 - 0.4, R = { x0: -w, x1: w, z0: -d, z1: d };
  k.at(p.cx, fy, p.cz, p.ry, () => {
    const gLocal = (x, z) => { const [a, b] = p.toWorld(x, z); return groundY(a, b) - fy; };
    k.conc.box(-w - 0.02, bottom, -d - 0.02, w + 0.02, 0, d + 0.02, lin(0xb9b5a9), 'yY');
    for (const f of ['S', 'N', 'E', 'W']) {
      const [o, X, Z, len] = FACE[f](R), long = f === 'S' || f === 'N';
      for (let i = 0; i < n; i++) {
        const y = i * fh, wins = [], g = gLocal(o[0] + X[0] * len / 2 + Z[0], o[2] + X[2] * len / 2 + Z[2]);
        if (y + 1.2 > g) {
          if (clinic && long) { // 水平連続窓: 柱間ごとに区切る
            const bay = len / Math.round(len / 5.8); for (let u = bay / 2; u < len; u += bay) { if (f === 'S' && i === 0 && Math.abs(u - len * 0.5) < bay * 0.6) { wins.push({ u, w: 3.4, v: 0.05, h: 2.6, panes: 4, curtain: 3 }); continue; } wins.push({ u, w: bay - 0.55, v: y + 0.95, h: 1.55, panes: 6, curtain: rnd.pick([4, 4, 0, 1, 3]) }); }
          } else if (clinic) { for (let u = 2.2; u < len - 1.5; u += 4.2) if (rnd.chance(0.7)) wins.push({ u, w: 1.2, v: y + 0.95, h: 1.4, curtain: 2 }); }
          else { const unit = 5.2, m = Math.max(1, Math.round(len / unit)), bay = len / m; for (let u = bay / 2; u < len; u += bay) { if (f === 'S') { wins.push({ u: u - bay * 0.22, w: 1.65, v: y + 0.05, h: 1.95 }, { u: u + bay * 0.24, w: 1.65, v: y + 0.05, h: 1.95 }); } else if (f === 'N') { wins.push({ u: u - bay * 0.28, w: 0.85, v: y + 0.05, h: 2.0, type: 'door', col: lin(0x7d8a8c) }, { u: u + bay * 0.2, w: 1.2, v: y + 0.95, h: 1, grille: true, curtain: 2 }); } else if (rnd.chance(0.6)) wins.push({ u, w: 0.75, v: y + 0.9, h: 1.1 }); } }
        }
        wallFace(k, R, f, y, y + fh, st, wins, Math.max(1, lod));
        k.in(o, X, Z, () => {
          if (clinic && long && y + fh > g) { k.conc.box(-0.3, y + fh - 0.28, 0, len + 0.3, y + fh - 0.1, 0.75, lin(0xd3cfc4), 'z'); k.trim.box(-0.3, y + fh - 0.1, 0, len + 0.3, y + fh - 0.06, 0.78, lin(0x8f8c82), 'z'); } // 庇
          if (!clinic && i > 0 && long) { // 片廊下・ベランダ
            k.conc.box(0, y - 0.18, 0, len, y + 0.02, 1.35, lin(0xcfcabd), 'z'); k.wall.box(0, y - 0.18, 1.27, len, y + (f === 'S' ? 0.35 : 1.05), 1.35, st.col, '', { k: 0, s: st.seed });
            if (f === 'S') { railing(k.trim, [[0.05, y + 0.35, 1.31], [len - 0.05, y + 0.35, 1.31]], 0.75, st.sash, { pitch: lod < 2 ? 0.12 : 0.3, post: 1.8 }); const m = Math.max(1, Math.round(len / 5.2)); for (let q = 0; q < m; q++) { const u = (len * q) / m; if (q) k.trim.box(u - 0.02, y, 0, u + 0.02, y + 2, 1.27, lin(0xcfd6d2)); if (rnd.chance(0.7)) laundry(k, u + 0.4, u + len / m - 0.4, y + 1.8, 0.9, rnd); if (lod < 2) acUnit(k, u + len / m - 0.6, y + 0.02, 0.25, 0, rnd); } }
          }
        });
      }
      k.in(o, X, Z, () => { k.wall.quad([0, H, 0], [len, H, 0], [len, H + 0.75, 0], [0, H + 0.75, 0], st.col, { k: st.kind, s: st.seed }); k.wall.quad([len, H, -0.18], [0, H, -0.18], [0, H + 0.75, -0.18], [len, H + 0.75, -0.18], st.col, { k: 0, s: st.seed }); k.trim.box(-0.04, H + 0.75, -0.22, len + 0.04, H + 0.81, 0.04, lin(0x9c988c)); for (let u = 3; u < len; u += 11) k.trim.cyl([u, 0, 0.07], [u, H, 0.07], 0.05, 0.05, 6, st.gutter); });
    }
    k.roof.quad([-w, H + 0.05, d], [w, H + 0.05, d], [w, H + 0.05, -d], [-w, H + 0.05, -d], st.roofCol, [[0, 0, 3, .1], [w * 2, 0, 3, .1], [w * 2, d * 2, 3, .1], [0, d * 2, 3, .1]], [1, 0, 0]);
    // 塔屋と受水槽
    const px = -w * 0.35, e = { k: 0, s: 0.2 }; k.wall.box(px - 2.4, H, -d + 1, px + 2.4, H + 2.7, -d + 5, st.col, 'y', e); k.trim.box(px - 2.55, H + 2.7, -d + 0.85, px + 2.55, H + 2.85, -d + 5.15, lin(0x9c988c));
    const tx = w * 0.4, tz = -d + 3, tc = lin(0xd8d3bd); for (const [a, b] of [[-1.2, -0.8], [1.2, -0.8], [-1.2, 0.8], [1.2, 0.8]]) k.galv.box(tx + a - 0.06, H, tz + b - 0.06, tx + a + 0.06, H + 1.1, tz + b + 0.06, [0.6, 0.6, 0.6]); k.trim.box(tx - 1.5, H + 1.1, tz - 1.1, tx + 1.5, H + 3.0, tz + 1.1, tc); for (let i = -1; i <= 1; i++) { k.trim.box(tx + i * 0.75 - 0.02, H + 1.12, tz + 1.1, tx + i * 0.75 + 0.02, H + 2.98, tz + 1.13, mul(tc, 0.75), 'z'); k.trim.box(tx - 1.5, H + 2.05 + i * 0.63 - 0.02, tz + 1.1, tx + 1.5, H + 2.05 + i * 0.63 + 0.02, tz + 1.125, mul(tc, 0.75), 'z'); }
    k.trim.cyl([tx + 0.6, H + 3, tz], [tx + 0.6, H + 3.1, tz], 0.3, 0.3, 12, tc, { cap: '1' }); for (let i = 0; i < (clinic ? 5 : 2); i++) acUnit(k, w * 0.7 - i * 1.1, H + 0.05, d - 1.4, 0, rnd);
    railing(k.galv, [[-w + 0.4, H + 0.8, d - 0.1], [w - 0.4, H + 0.8, d - 0.1]], 0.5, [0.7, 0.7, 0.7], { pitch: 0, post: 2.2, mid: false }); antenna(k, -w * 0.6, H + 0.1, 0, 0, rnd);
    // 外階段 (東の妻側)
    const g0 = Math.min(0, gLocal(w + 1.4, d - 3)); k.in([w, 0, d - 1.2], [0, 0, -1], [1, 0, 0], () => {
      const L = Math.min(p.d - 3, 5.6), W = 1.15, c = lin(0x8a9190); for (let i = 0; i < n; i++) { const y = i * fh, yb = i === 0 ? g0 : y, half = (y + fh - yb) / 2 + yb;
        for (const [ya, yt, z0, dir] of [[yb, half, 0.15, 1], [half, y + fh, 0.15 + W, -1]]) { const xa = dir > 0 ? 1.1 : L - 1.1, xb = dir > 0 ? L - 1.1 : 1.1, m = 9; for (let q = 0; q < m; q++) { const x = xa + ((xb - xa) * (q + 0.5)) / m, yy = ya + ((yt - ya) * (q + 1)) / m; k.trim.box(x - 0.15, yy - 0.04, z0, x + 0.15, yy, z0 + W, c); } for (const z of [z0 + 0.02, z0 + W - 0.02]) k.trim.beam([xa, ya, z], [xb, yt, z], 0.03, 0.22, c); railing(k.trim, [[xa, ya + 0.1, z0 + (dir > 0 ? 0 : W)], [xb, yt + 0.1, z0 + (dir > 0 ? 0 : W)]], 1.0, c, { pitch: lod < 2 ? 0.2 : 0, post: 1.2 }); }
        k.trim.box(L - 1.1, half - 0.08, 0.1, L, half, 0.2 + W * 2, c); k.trim.box(0, y + fh - 0.08, 0, 1.1, y + fh, 0.2 + W * 2, c); railing(k.trim, [[L, half, 0.1], [L, half, 0.2 + W * 2]], 1.05, c, { pitch: 0.2, post: 1.2 }); railing(k.trim, [[0, y + fh, 0.2 + W * 2], [1.1, y + fh, 0.2 + W * 2]], 1.05, c, { pitch: 0.2 }); }
      for (const [x, z] of [[0.05, 0.2 + W * 2], [L - 0.05, 0.2 + W * 2]]) k.trim.box(x - 0.06, bottom, z - 0.06, x + 0.06, H + 1, z + 0.06, c);
    });
    if (clinic && idx % 2 === 1) { k.conc.box(-3.6, 2.85, d, 3.6, 3.05, d + 2.6, lin(0xd3cfc4), 'z'); for (const x of [-3.2, 3.2]) k.conc.box(x - 0.14, bottom, d + 2.1, x + 0.14, 2.85, d + 2.38, lin(0xc6c2b6)); k.conc.box(-3.8, bottom, d, 3.8, 0.02, d + 2.8, lin(0xb9b3a4), 'yz'); } // 車寄せ
  });
  return { y0: bottom + fy, y1: fy + H + 1 };
}

// ───────────────────────── 組み立て ─────────────────────────

export async function create(ctx) {
  const shared = townMaterials(ctx), materials = { wall: wallMaterial(ctx.mats), roof: roofMaterial(ctx.mats), glass: glassMaterial(ctx.U), ...shared };
  const defs = { wall: { info: true }, roof: { info: true, tangent: true }, glass: { info: true }, trim: {}, conc: {}, stone: {}, block: {}, galv: {} };
  // 近景・校舎・中景・遠景に分け、視錐台カリングと影の対象を絞る。境目は画質の detail で手前へ寄せる
  const D = ctx.quality.detail ?? 1, rNear = D > 0.8 ? 62 : D > 0.45 ? 38 : 0, rMid = D > 0.8 ? 1e3 : D > 0.45 ? 72 : 44;
  const near = new Kit(defs), block = new Kit(defs), mid = new Kit(defs), far = new Kit(defs), object = new Group(), colliders = []; object.name = 'buildings';
  PLOTS.forEach((p, i) => {
    const dist = Math.hypot(p.cx, p.cz + 20), clinic = p.type === 'clinic', simple = Math.abs(p.cx) > 90 || p.cz < -100 || (!clinic && dist > rMid), lod = simple ? 2 : dist < rNear || (p.type === 'villa' && D > 0.2) ? 0 : 1, k = simple ? far : clinic ? block : lod === 0 ? near : mid;
    const r = p.type === 'villa' ? villa(k, p) : p.type === 'house' ? house(k, p, lod, i) : flatBlock(k, p, lod, i);
    colliders.push({ type: 'box', cx: p.cx, cz: p.cz, hx: p.w / 2, hz: p.d / 2, angle: p.ry, y0: r.y0, y1: r.y1 });
  });
  const solid = new Set(['wall', 'roof', 'conc', 'block']);
  for (const [k, name] of [[near, 'near'], [block, 'block'], [mid, 'mid'], [far, 'far']]) for (const m of k.meshes(materials, { prefix: `bld-${name}-`, cast: (n) => (name === 'near' ? n !== 'glass' : name === 'block' ? n === 'trim' || solid.has(n) : solid.has(n)) })) object.add(m);
  return { object, colliders };
}
