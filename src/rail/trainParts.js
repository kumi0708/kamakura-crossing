/**
 * 潮形 S-12 / S-52 の形状生成
 *
 * 2 両連接の小型電車 (独自意匠)。車体ローカル座標は「連接点の真下のレール頭頂面が原点、
 * +X が運転台側、+Z が海側、Y が上」。後ろの車両は X を反転した Builder で同じ関数を呼ぶ。
 *
 * 車体の側板と妻面は 1 枚の帯を曲げた可展面として扱い、(u, y, off) で位置を指定する。
 *   u   … 妻面中央からの周長 (+ が海側)      y … 高さ      off … 外板面からの張り出し
 * 窓や扉の孔、窓枠、雨樋、手すりはすべてこの座標で作るので、曲面に沿って必ず密着する。
 */
import { Matrix4, Matrix3, Vector3, Euler, Quaternion, Color, BufferGeometry, BufferAttribute, ShapeUtils, Vector2, Shape, Path, ExtrudeGeometry, SphereGeometry, CylinderGeometry } from 'three/webgpu';

// ───────────────────────── 寸法 (m) ─────────────────────────
export const DIM = {
  halfLength: 12.7,           // 編成中心から連結面まで
  x0: 0.38, xf: 12.2, hw: 1.2,
  y0: 0.78, belt: 1.72, yw: 2.80, H: 0.75, lean: 0.09,
  floor: 1.05, thick: 0.10,
  truckX: 9.3, halfBase: 0.825, wheelR: 0.405,
  doorTravel: 0.95,
  panto: { x: 8.55, y: 3.80 },
};
const { x0: X0, xf: XF, hw: HW, y0: Y0, belt: BELT, yw: YW, H: ROOF_H, lean: LEAN, floor: FL } = DIM;

/** 側窓 [x0, x1, 種別]。pocket は戸袋窓 */
const WINDOWS = [[0.62, 1.38, 'sash'], [2.86, 3.65, 'pocket'], [3.79, 4.58, 'sash'], [4.72, 5.51, 'sash'], [5.65, 6.44, 'sash'], [6.58, 7.36, 'sash'], [8.84, 9.63, 'pocket'], [9.77, 10.40, 'sash']];
const DOORS = [[1.60, 2.60], [7.58, 8.58]];
const CREW = [10.64, 11.26];
const WY0 = 1.80, WY1 = 2.66, DY0 = 1.03, DY1 = 2.69;

// ───────────────────────── 素材の指定 ─────────────────────────
const _c = new Color();
/** 頂点に焼き込む素材値。id は「車内照明の受光」または「灯具の系統番号」 */
export function sty(hex, rough = 0.7, metal = 0, wear = 0.25, o = {}) {
  _c.set(hex);
  return { r: _c.r, g: _c.g, b: _c.b, rough, metal, wear, ao: o.ao ?? 1, id: o.id ?? 0 };
}
const PAINT = sty(0xffffff, 0.4, 0, 0);
const S = {
  iron: sty(0x443f39, 0.76, 0.2, 0.5), ironDark: sty(0x302c28, 0.82, 0.15, 0.4), frame: sty(0x4a433b, 0.78, 0.15, 0.55),
  steel: sty(0x9a968e, 0.36, 0.95, 0.22), tread: sty(0xb9b4aa, 0.27, 1, 0), chrome: sty(0xd8d6cf, 0.16, 1, 0.08), brass: sty(0xb08a45, 0.34, 0.95, 0.12),
  wood: sty(0x6a4326, 0.5, 0, 0.1), rubber: sty(0x1c1c1b, 0.72, 0, 0.05), canvas: sty(0x34332f, 0.9, 0, 0.12), board: sty(0x7b6a52, 0.88, 0, 0.18),
  roofIron: sty(0x6f6e66, 0.66, 0.3, 0.42), insulator: sty(0x5a2e1c, 0.22, 0, 0.05), copper: sty(0x7a5a40, 0.45, 0.8, 0.2), carbon: sty(0x2a2a2c, 0.42, 0.5, 0.05),
  spring: sty(0x574c42, 0.62, 0.35, 0.36), hose: sty(0x201f1e, 0.62, 0, 0.1), white: sty(0xcfc8b6, 0.5, 0, 0.3),
  // 車内 (id=1 は車内灯の光を受ける面)
  lining: sty(0xd9d6bd, 0.46, 0, 0.06, { id: 1 }), dado: sty(0x8a5a33, 0.42, 0, 0.08, { id: 1 }), ceil: sty(0xe9e4d2, 0.5, 0, 0.04, { id: 1 }),
  seat: sty(0x67302f, 0.93, 0, 0.06, { id: 1 }), seatBox: sty(0x6f5a41, 0.6, 0, 0.12, { id: 1 }), pipeIn: sty(0xc9c6bd, 0.24, 1, 0.05, { id: 1 }), net: sty(0xa39c88, 0.6, 0.2, 0.05, { id: 1 }),
  desk: sty(0x54685a, 0.5, 0.1, 0.15, { id: 1 }), blackIn: sty(0x1d1d1c, 0.5, 0.1, 0.1, { id: 1 }), sashIn: sty(0x6a4326, 0.45, 0, 0.08, { id: 1 }), strap: sty(0xe6dfca, 0.42, 0, 0, { id: 1 }), band: sty(0x8d6a45, 0.8, 0, 0, { id: 1 }),
};
/** 灯具の系統: 1 車内灯, 2 行先板, 3/4 前車の前照灯/尾灯, 5/6 後車の前照灯/尾灯 */
export const LAMP = { room: 1, sign: 2, headA: 3, tailA: 4, headB: 5, tailB: 6 };

// ───────────────────────── 頂点の書き出し ─────────────────────────
const _v = new Vector3(), _n = new Vector3(), _m3 = new Matrix3();
export class Builder {
  /** @param {1|-1} m  -1 なら X を反転して書き出す */
  constructor(m = 1, aoFn = null) { this.m = m; this.aoFn = aoFn; this.p = []; this.n = []; this.uv = []; this.t = []; this.s = []; this.i = []; }
  raw(x, y, z, nx, ny, nz, u, v, st) {
    const l = Math.hypot(nx, ny, nz) || 1;
    this.p.push(x, y, z); this.n.push(nx / l, ny / l, nz / l); this.uv.push(u, v);
    this.t.push(st.r, st.g, st.b, st.id); this.s.push(st.rough, st.metal, st.wear, st.ao * (this.aoFn ? this.aoFn(Math.abs(x), y, z, nz / l) : 1));
    return this.p.length / 3 - 1;
  }
  vert(x, y, z, nx, ny, nz, u, v, st) { return this.raw(x * this.m, y, z, nx * this.m, ny, nz, u, v, st); }
  /** 頂点法線の向きに合わせて表裏を自動で揃える */
  tri(a, b, c) {
    const p = this.p, n = this.n, A = a * 3, B = b * 3, C = c * 3;
    const ux = p[B] - p[A], uy = p[B + 1] - p[A + 1], uz = p[B + 2] - p[A + 2], vx = p[C] - p[A], vy = p[C + 1] - p[A + 1], vz = p[C + 2] - p[A + 2];
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    if (cx * cx + cy * cy + cz * cz < 1e-16) return;
    const d = cx * (n[A] + n[B] + n[C]) + cy * (n[A + 1] + n[B + 1] + n[C + 1]) + cz * (n[A + 2] + n[B + 2] + n[C + 2]);
    if (d >= 0) this.i.push(a, b, c); else this.i.push(a, c, b);
  }
  quad(a, b, c, d) { this.tri(a, b, c); this.tri(a, c, d); }
  /** three のジオメトリを行列つきで取り込む */
  add(geo, m4, st) {
    const P = geo.attributes.position, N = geo.attributes.normal, base = this.p.length / 3;
    _m3.getNormalMatrix(m4);
    for (let k = 0; k < P.count; k++) {
      _v.fromBufferAttribute(P, k).applyMatrix4(m4); _n.fromBufferAttribute(N, k).applyMatrix3(_m3);
      this.vert(_v.x, _v.y, _v.z, _n.x, _n.y, _n.z, _v.x + _v.z * 0.7, _v.y, st);
    }
    const I = geo.index;
    if (I) for (let k = 0; k < I.count; k += 3) this.tri(base + I.getX(k), base + I.getX(k + 1), base + I.getX(k + 2));
    else for (let k = 0; k < P.count; k += 3) this.tri(base + k, base + k + 1, base + k + 2);
    return this;
  }
  get triangles() { return this.i.length / 3; }
  geometry() {
    const g = new BufferGeometry(), f = (a, n) => new BufferAttribute(new Float32Array(a), n);
    g.setAttribute('position', f(this.p, 3)); g.setAttribute('normal', f(this.n, 3)); g.setAttribute('uv', f(this.uv, 2));
    g.setAttribute('tint', f(this.t, 4)); g.setAttribute('surf', f(this.s, 4));
    g.setIndex(new BufferAttribute(this.p.length / 3 > 65535 ? new Uint32Array(this.i) : new Uint16Array(this.i), 1));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}
const _q = new Quaternion(), _e = new Euler(), _s = new Vector3(), _t = new Vector3();
export const M = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) => new Matrix4().compose(_t.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s.set(sx, sy, sz));

// ───────────────────────── 基本形 ─────────────────────────
const boxCache = new Map();
/** 稜を面取りした箱。面取りが光を拾うので近接でも板に見えない */
function chBox(w, h, d, c = 0.008) {
  const key = [w, h, d, c].map((v) => v.toFixed(4)).join();
  if (boxCache.has(key)) return boxCache.get(key);
  c = Math.min(c, w * 0.45, h * 0.45, d * 0.45);
  const e = [w / 2, h / 2, d / 2], pos = [], nor = [];
  const push = (pts, n) => { for (let k = 1; k < pts.length - 1; k++) for (const q of [pts[0], pts[k], pts[k + 1]]) { pos.push(...q); nor.push(...n); } };
  const P = (ax, sa, sb, sc) => { const o = [0, 0, 0], b = (ax + 1) % 3, g = (ax + 2) % 3; o[ax] = sa * e[ax]; o[b] = sb * (e[b] - c); o[g] = sc * (e[g] - c); return o; };
  for (let ax = 0; ax < 3; ax++) for (const s of [1, -1]) { const n = [0, 0, 0]; n[ax] = s; push([P(ax, s, -1, -1), P(ax, s, 1, -1), P(ax, s, 1, 1), P(ax, s, -1, 1)], n); }
  for (let ax = 0; ax < 3; ax++) { const b = (ax + 1) % 3; for (const s of [1, -1]) for (const t of [1, -1]) {
    // ax 面と b 面の間の稜。残る軸 g 方向に延びる
    const n = [0, 0, 0]; n[ax] = s * Math.SQRT1_2; n[b] = t * Math.SQRT1_2;
    push([P(ax, s, t, -1), P(ax, s, t, 1), P(b, t, 1, s), P(b, t, -1, s)], n);
  } }
  for (const s of [1, -1]) for (const t of [1, -1]) for (const r of [1, -1]) push([P(0, s, t, r), P(1, t, r, s), P(2, r, s, t)], [s / 1.732, t / 1.732, r / 1.732]);
  const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3)); g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3));
  boxCache.set(key, g); return g;
}
const cylCache = new Map();
const cyl = (r, h, seg = 12, open = false) => { const k = `${r},${h},${seg},${open}`; if (!cylCache.has(k)) cylCache.set(k, new CylinderGeometry(r, r, h, seg, 1, open)); return cylCache.get(k); };
const box = (b, x, y, z, w, h, d, st, c, rx = 0, ry = 0, rz = 0) => b.add(chBox(w, h, d, c), M(x, y, z, rx, ry, rz), st);
const cylX = (b, x, y, z, r, len, st, seg = 14) => b.add(cyl(r, len, seg), M(x, y, z, 0, 0, Math.PI / 2), st);
const cylY = (b, x, y, z, r, len, st, seg = 14) => b.add(cyl(r, len, seg), M(x, y, z), st);
const cylZ = (b, x, y, z, r, len, st, seg = 14) => b.add(cyl(r, len, seg), M(x, y, z, Math.PI / 2), st);

/** 回転体。pts は [半径, 高さ] を外側が左回りになる順で並べる。sts は区間ごとの素材 */
function lathe(b, pts, seg, m4, st, smooth = false) {
  const N = pts.length, seN = [];
  for (let k = 0; k < N - 1; k++) { const dr = pts[k + 1][0] - pts[k][0], dh = pts[k + 1][1] - pts[k][1], l = Math.hypot(dr, dh) || 1; seN.push([dh / l, -dr / l]); }
  _m3.getNormalMatrix(m4); const m3 = _m3.clone(), v = new Vector3(), n = new Vector3();
  const ringAt = (r, h, nr, nh, s) => { const o = []; for (let j = 0; j <= seg; j++) { const a = (j / seg) * Math.PI * 2, c = Math.cos(a), q = Math.sin(a); v.set(r * c, h, r * q).applyMatrix4(m4); n.set(nr * c, nh, nr * q).applyMatrix3(m3); o.push(b.vert(v.x, v.y, v.z, n.x, n.y, n.z, v.x + v.z * 0.7, v.y, s)); } return o; };
  for (let k = 0; k < N - 1; k++) {
    const s = Array.isArray(st) ? st[Math.min(k, st.length - 1)] : st;
    let n0 = seN[k], n1 = seN[k];
    if (smooth) { if (k > 0) n0 = [seN[k][0] + seN[k - 1][0], seN[k][1] + seN[k - 1][1]]; if (k < N - 2) n1 = [seN[k][0] + seN[k + 1][0], seN[k][1] + seN[k + 1][1]]; }
    const A = ringAt(pts[k][0], pts[k][1], n0[0], n0[1], s), B = ringAt(pts[k + 1][0], pts[k + 1][1], n1[0], n1[1], s);
    for (let j = 0; j < seg; j++) b.quad(A[j], A[j + 1], B[j + 1], B[j]);
  }
}

/** 折れ線の角を丸めた点列 */
function bend(pts, r = 0.05, seg = 4) {
  const out = [pts[0]];
  for (let k = 1; k < pts.length - 1; k++) {
    const p = new Vector3(...pts[k]), a = new Vector3(...pts[k - 1]).sub(p), c = new Vector3(...pts[k + 1]).sub(p), q = Math.min(r, a.length() * 0.48, c.length() * 0.48);
    const A = p.clone().addScaledVector(a.normalize(), q), C = p.clone().addScaledVector(c.normalize(), q);
    for (let j = 0; j <= seg; j++) { const t = j / seg, w = 1 - t; out.push([w * w * A.x + 2 * w * t * p.x + t * t * C.x, w * w * A.y + 2 * w * t * p.y + t * t * C.y, w * w * A.z + 2 * w * t * p.z + t * t * C.z]); }
  }
  out.push(pts[pts.length - 1]); return out;
}
/** 点列に沿う丸パイプ */
function tube(b, pts, r, st, seg = 7, caps = true) {
  const P = pts.map((p) => new Vector3(...p)), N = P.length, T = P.map((p, k) => P[Math.min(k + 1, N - 1)].clone().sub(P[Math.max(k - 1, 0)]).normalize());
  let u = new Vector3(0, 1, 0); if (Math.abs(T[0].y) > 0.9) u.set(1, 0, 0);
  u.addScaledVector(T[0], -u.dot(T[0])).normalize();
  const rings = [];
  for (let k = 0; k < N; k++) {
    u.addScaledVector(T[k], -u.dot(T[k])).normalize(); const w = T[k].clone().cross(u), ring = [];
    for (let j = 0; j <= seg; j++) { const a = (j / seg) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), nx = u.x * c + w.x * s, ny = u.y * c + w.y * s, nz = u.z * c + w.z * s, p = P[k]; ring.push(b.vert(p.x + nx * r, p.y + ny * r, p.z + nz * r, nx, ny, nz, p.x + p.z * 0.7, p.y, st)); }
    rings.push(ring);
  }
  for (let k = 0; k < N - 1; k++) for (let j = 0; j < seg; j++) b.quad(rings[k][j], rings[k][j + 1], rings[k + 1][j + 1], rings[k + 1][j]);
  if (caps) for (const k of [0, N - 1]) { const d = k ? 1 : -1, t = T[k], p = P[k], c = b.vert(p.x, p.y, p.z, t.x * d, t.y * d, t.z * d, 0, 0, st), o = [];
    for (let j = 0; j <= seg; j++) { const q = rings[k][j] * 3; o.push(b.raw(b.p[q], b.p[q + 1], b.p[q + 2], t.x * d * b.m, t.y * d, t.z * d, 0, 0, st)); }
    for (let j = 0; j < seg; j++) b.tri(c, o[j], o[j + 1]); }
}
const rod = (b, a, c, r, st, seg = 7) => tube(b, [a, c], r, st, seg);
/** コイルばね (Y 軸) */
function coil(b, x, y0, y1, z, R, r, turns, st, axis = 'y', seg = 9) {
  const pts = [], n = turns * seg;
  for (let k = 0; k <= n; k++) { const a = (k / seg) * Math.PI * 2, h = y0 + ((y1 - y0) * k) / n; pts.push(axis === 'y' ? [x + Math.cos(a) * R, h, z + Math.sin(a) * R] : [h, x + Math.cos(a) * R, z + Math.sin(a) * R]); }
  tube(b, pts, r, st, 5, false);
}
/** 2D 輪郭 (左回り) の押し出し。map(a, b, t) で 3D へ。smoothDeg 以下の折れは滑らかに */
function prism(b, C, t0, t1, map, st, smoothDeg = 35, caps = true) {
  const N = C.length, en = [];
  for (let k = 0; k < N; k++) { const p = C[k], q = C[(k + 1) % N], dx = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dx, dy) || 1; en.push([dy / l, -dx / l]); }
  const o = map(0, 0, 0), dirA = map(1, 0, 0).map((v, i) => v - o[i]), dirB = map(0, 1, 0).map((v, i) => v - o[i]), dirT = map(0, 0, 1).map((v, i) => v - o[i]);
  const cosT = Math.cos((smoothDeg * Math.PI) / 180);
  const nrm = (n) => [n[0] * dirA[0] + n[1] * dirB[0], n[0] * dirA[1] + n[1] * dirB[1], n[0] * dirA[2] + n[1] * dirB[2]];
  const put = (p, t, n) => { const q = map(p[0], p[1], t), w = nrm(n); return b.vert(q[0], q[1], q[2], w[0], w[1], w[2], q[0] + q[2] * 0.7, q[1], st); };
  for (let k = 0; k < N; k++) {
    const p = C[k], q = C[(k + 1) % N], e = en[k], pr = en[(k + N - 1) % N], nx = en[(k + 1) % N];
    const n0 = e[0] * pr[0] + e[1] * pr[1] > cosT ? [e[0] + pr[0], e[1] + pr[1]] : e, n1 = e[0] * nx[0] + e[1] * nx[1] > cosT ? [e[0] + nx[0], e[1] + nx[1]] : e;
    b.quad(put(p, t0, n0), put(q, t0, n1), put(q, t1, n1), put(p, t1, n0));
  }
  if (!caps) return;
  const F = ShapeUtils.triangulateShape(C.map((p) => new Vector2(...p)), []);
  for (const [t, s] of [[t0, Math.sign(t0 - t1)], [t1, Math.sign(t1 - t0)]]) {
    const id = C.map((p) => { const q = map(p[0], p[1], t); return b.vert(q[0], q[1], q[2], dirT[0] * s, dirT[1] * s, dirT[2] * s, q[0] + q[2] * 0.7, q[1], st); });
    for (const f of F) b.tri(id[f[0]], id[f[1]], id[f[2]]);
  }
}

// ───────────────────────── 車体の平面形 ─────────────────────────
const CA = [11.78, HW], CB = [XF, 0.43], RA = 0.36, RB = 0.28;
const len = Math.hypot(CA[0] - CB[0], CA[1] - CB[1]);
const facet = [(CA[0] - CB[0]) / len, (CA[1] - CB[1]) / len], angB = Math.atan2(-facet[0], facet[1]), angA = Math.PI / 2 - angB;
const tB = RB * Math.tan(angB / 2), tA = RA * Math.tan(angA / 2);
const U1 = CB[1] - tB, U2 = U1 + RB * angB, U3 = U2 + len - tA - tB, U4 = U3 + RA * angA, XA = CA[0] - tA;
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** 平面形の輪郭。w は妻面の後傾を受ける割合 */
function outline(u) {
  const s = u < 0 ? -1 : 1, a = Math.abs(u); let x, z, nx, nz;
  if (a <= U1) { x = XF; z = a; nx = 1; nz = 0; }
  else if (a <= U2) { const t = (a - U1) / RB; x = XF - RB + RB * Math.cos(t); z = U1 + RB * Math.sin(t); nx = Math.cos(t); nz = Math.sin(t); }
  else if (a <= U3) { const d = a - U2; x = CB[0] + facet[0] * (tB + d); z = CB[1] + facet[1] * (tB + d); nx = Math.cos(angB); nz = Math.sin(angB); }
  else if (a <= U4) { const t = angB + (a - U3) / RA; x = XA + RA * Math.cos(t); z = HW - RA + RA * Math.sin(t); nx = Math.cos(t); nz = Math.sin(t); }
  else { x = XA - (a - U4); z = HW; nx = 0; nz = 1; }
  return { x, z: z * s, nx, nz: nz * s, w: 1 - smooth(U3, U4, a) };
}
/** 側面の x → u (s は面の側) */
const ux = (s, x) => s * (U4 + XA - x);
/** (u, y, off) → [位置, 法線] */
function wp(u, y, off = 0) {
  const o = outline(u), d = Math.max(0, y - BELT), up = y > BELT + 1e-6 ? LEAN * o.w * o.nx : 0;
  return [o.x + off * o.nx - LEAN * d * o.w, y, o.z + off * o.nz, o.nx, up, o.nz];
}
/** 外板に貼り付く座標系 (x: 外から見て右, y: 上, z: 外向き) */
function wm(u, y, off = 0) {
  const q = wp(u, y, off), n = new Vector3(q[3], q[4], q[5]).normalize(), x = new Vector3(0, 1, 0).cross(n).normalize();
  return new Matrix4().makeBasis(x, n.clone().cross(x), n).setPosition(q[0], q[1], q[2]);
}
/** 曲面部だけ細かく割った u の標本 */
function us(u0, u1) {
  const cuts = [u0, u1], arc = (a, b, n) => { for (let k = 0; k <= n; k++) cuts.push(a + ((b - a) * k) / n); };
  for (const s of [1, -1]) { arc(s * U1, s * U2, 4); arc(s * U3, s * U4, 9); }
  const lo = Math.min(u0, u1), hi = Math.max(u0, u1);
  return [...new Set(cuts.filter((v) => v >= lo - 1e-9 && v <= hi + 1e-9))].sort((a, b) => a - b);
}
const wv = (b, u, y, off, dir, st) => { const q = wp(u, y, off); return b.vert(q[0], q[1], q[2], q[3] * dir, q[4] * dir, q[5] * dir, u, y, st); };

/** 角丸矩形の輪郭 (左回り)。点ごとの外向き法線つき。r は [左下, 右下, 右上, 左上] */
function rrect(u0, u1, y0, y1, r, seg = 5) {
  if (u0 > u1) [u0, u1] = [u1, u0];
  const R = Array.isArray(r) ? r : [r, r, r, r], o = [];
  [[u0, y0, 1, 1, Math.PI], [u1, y0, -1, 1, Math.PI * 1.5], [u1, y1, -1, -1, 0], [u0, y1, 1, -1, Math.PI * 0.5]].forEach(([cx, cy, sx, sy, a0], k) => {
    const q = Math.max(R[k], 0.0005);
    for (let j = 0; j <= seg; j++) { const a = a0 + (j / seg) * Math.PI * 0.5, c = Math.cos(a), s = Math.sin(a); o.push([cx + sx * q + c * q, cy + sy * q + s * q, c, s]); }
  });
  return o;
}
/** 孔あき平板。1 つの平面区間の中だけで使う */
function panel(b, u0, u1, y0, y1, holes, off, dir, st, extra = []) {
  const C = [[u0, y0], [u1, y0], ...extra.map((y) => [u1, y]), [u1, y1], [u0, y1], ...[...extra].reverse().map((y) => [u0, y])];
  const F = ShapeUtils.triangulateShape(C.map((p) => new Vector2(p[0], p[1])), holes.map((h) => h.map((p) => new Vector2(p[0], p[1]))));
  const id = [C, ...holes].flat().map((p) => wv(b, p[0], p[1], off, dir, st));
  for (const f of F) b.tri(id[f[0]], id[f[1]], id[f[2]]);
}
/** 妻面の曲面部 */
function strip(b, u0, u1, ys, off, dir, st) {
  const U = us(u0, u1);
  for (let k = 0; k < ys.length - 1; k++) {
    // 腰の折れ目では法線を分けるため、段ごとに頂点を作る
    const e = 1e-4, A = U.map((u) => wv(b, u, ys[k] + e, off, dir, st)), B = U.map((u) => wv(b, u, ys[k + 1], off, dir, st));
    for (let j = 0; j < U.length - 1; j++) b.quad(A[j], A[j + 1], B[j + 1], B[j]);
  }
}
/** 輪郭の内周または外周の厚み面。dir=-1 で孔の内側 */
function reveal(b, C, o0, o1, st, dir = -1) {
  const at = (p, off) => { const q = wp(p[0], p[1], off), t = outline(p[0]), n = [-t.nz, t.nx]; return b.vert(q[0], q[1], q[2], n[0] * p[2] * dir, p[3] * dir, n[1] * p[2] * dir, p[0], p[1], st); };
  for (let k = 0; k < C.length; k++) { const p = C[k], q = C[(k + 1) % C.length]; b.quad(at(p, o0), at(q, o0), at(q, o1), at(p, o1)); }
}
/** 窓枠: 外周 A と内周 B (同じ点数) の間を板にする */
function ring(b, A, B, o0, o1, st, outer = false) {
  const N = A.length;
  for (const [off, dir] of [[o0, 1], [o1, -1]]) { const a = A.map((p) => wv(b, p[0], p[1], off, dir, st)), c = B.map((p) => wv(b, p[0], p[1], off, dir, st)); for (let k = 0; k < N; k++) { const j = (k + 1) % N; b.quad(a[k], a[j], c[j], c[k]); } }
  reveal(b, B, o0, o1, st, -1); if (outer) reveal(b, A, o0, o1, st, 1);
}
let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
/** ガラス 1 枚。1 枚ごとに僅かに傾け、映り込みが揃いすぎないようにする */
function pane(g, C, off, amt = 0.012) {
  const a = (rnd() - 0.5) * amt, c = (rnd() - 0.5) * amt, F = ShapeUtils.triangulateShape(C.map((p) => new Vector2(p[0], p[1])), []);
  const id = C.map((p) => { const q = wp(p[0], p[1], off); return g.vert(q[0], q[1], q[2], q[3] + a * q[5], q[4] + c, q[5] - a * q[3], p[0], p[1], PAINT); });
  for (const f of F) g.tri(id[f[0]], id[f[1]], id[f[2]]);
}
/** 断面 [off, y] を車体の周に沿って掃引する */
function sweep(b, u0, u1, prof, st, { caps = true, closed = false, smooth: sm = false } = {}) {
  const U = us(u0, u1), K = closed ? prof.length : prof.length - 1;
  const E = []; for (let k = 0; k < K; k++) { const p = prof[k], q = prof[(k + 1) % prof.length], dx = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dx, dy) || 1; E.push([dy / l, -dx / l]); }
  const put = (u, p, n) => { const q = wp(u, p[1], p[0]); return b.vert(q[0], q[1], q[2], q[3] * n[0], n[1], q[5] * n[0], u, p[1], st); };
  for (let k = 0; k < K; k++) {
    const p = prof[k], q = prof[(k + 1) % prof.length]; let n0 = E[k], n1 = E[k];
    if (sm) { const a = E[(k + K - 1) % K], c = E[(k + 1) % K]; if (closed || k > 0) n0 = [n0[0] + a[0], n0[1] + a[1]]; if (closed || k < K - 1) n1 = [n1[0] + c[0], n1[1] + c[1]]; }
    const A = U.map((u) => put(u, p, n0)), B = U.map((u) => put(u, q, n1));
    for (let j = 0; j < U.length - 1; j++) b.quad(A[j], A[j + 1], B[j + 1], B[j]);
  }
  if (caps) for (const [u, s] of [[U[0], -1], [U[U.length - 1], 1]]) {
    const o = outline(u), id = prof.map((p) => { const q = wp(u, p[1], p[0]); return b.vert(q[0], q[1], q[2], -o.nz * s, 0, o.nx * s, u, p[1], st); });
    for (const f of ShapeUtils.triangulateShape(prof.map((p) => new Vector2(...p)), [])) b.tri(id[f[0]], id[f[1]], id[f[2]]);
  }
}

// ───────────────────────── 屋根 ─────────────────────────
const RN = 2.3, SPINE = 10.95, RROWS = 13;
/** 屋根の外面の高さ */
export const roofH = (z, H = ROOF_H, w = HW) => YW + H * Math.pow(Math.max(0, 1 - Math.pow(Math.min(1, Math.abs(z) / w), RN)), 1 / RN);
const roofC = (k, H, w) => { const t = (k / RROWS) * Math.PI / 2; return [w * Math.pow(Math.cos(t), 2 / RN), H * Math.pow(Math.sin(t), 2 / RN)]; };
function roofSkin(b, off, H, dir, st, xBack = X0) {
  const U = [], back = U4 + XA - xBack, full = us(-back, back);
  for (let k = 0; k < full.length; k++) { U.push(full[k]); const d = full[k + 1] - full[k]; if (d > 0.3) { const n = Math.ceil(d / 0.6); for (let j = 1; j < n; j++) U.push(full[k] + (d * j) / n); } }
  const pos = (u, k) => { const q = wp(u, YW, off), sx = Math.min(q[0], SPINE), t = (k / RROWS) * Math.PI / 2, c = k === RROWS ? 0 : Math.pow(Math.cos(t), 2 / RN), h = Math.pow(Math.sin(t), 2 / RN); return [sx + (q[0] - sx) * c, YW + H * h, q[2] * c]; };
  const G = U.map((u) => { const r = []; for (let k = 0; k <= RROWS; k++) r.push(pos(u, k)); return r; });
  const id = G.map((r, i) => { let arc = YW; return r.map((p, k) => {
    // 法線は隣接点の差分から求める
    const a = G[Math.max(0, i - 1)][k], c = G[Math.min(U.length - 1, i + 1)][k], d = r[Math.max(0, k - 1)], e = r[Math.min(RROWS, k + 1)];
    const tu = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], tv = [e[0] - d[0], e[1] - d[1], e[2] - d[2]];
    let n = [tu[1] * tv[2] - tu[2] * tv[1], tu[2] * tv[0] - tu[0] * tv[2], tu[0] * tv[1] - tu[1] * tv[0]];
    if (k === RROWS || Math.hypot(...n) < 1e-9) n = [0, 1, 0];
    const cx = p[0] - Math.min(p[0], SPINE), s = n[0] * cx + n[1] * (p[1] - YW + 0.2) + n[2] * p[2] < 0 ? -1 : 1;
    if (k) arc += Math.hypot(p[0] - d[0], p[1] - d[1], p[2] - d[2]);
    return b.vert(p[0], p[1], p[2], n[0] * s * dir, n[1] * s * dir, n[2] * s * dir, U[i], arc, st);
  }); });
  for (let i = 0; i < U.length - 1; i++) for (let k = 0; k < RROWS; k++) b.quad(id[i][k], id[i + 1][k], id[i + 1][k + 1], id[i][k + 1]);
}
/** 連接面の妻板 (貫通路の孔つき) */
function endWall(b, x, w, H, y0, dir, st, hole) {
  const C = [[-w, y0], [w, y0], [w, YW]]; for (let k = 1; k <= RROWS; k++) { const [z, h] = roofC(k, H, w); C.push([z, YW + h]); } for (let k = RROWS - 1; k >= 0; k--) { const [z, h] = roofC(k, H, w); C.push([-z, YW + h]); }
  const F = ShapeUtils.triangulateShape(C.map((p) => new Vector2(...p)), [hole.map((p) => new Vector2(p[0], p[1]))]);
  const id = [...C, ...hole].map((p) => b.vert(x, p[1], p[0], dir, 0, 0, p[0], p[1], st));
  for (const f of F) b.tri(id[f[0]], id[f[1]], id[f[2]]);
}

// ───────────────────────── 車体 ─────────────────────────
/** 2 段窓。open は下段を持ち上げた量 */
function sashWindow(B, u0, u1, open) {
  const { P, I, E, G } = B, C = rrect(u0, u1, WY0, WY1, 0.075, 6), ym = 2.23, w = 0.034;
  reveal(P, C, 0, -0.046, PAINT); reveal(I, C, -0.046, -DIM.thick, S.lining);
  const lo = Math.min(u0, u1), hi = Math.max(u0, u1);
  const sash = (y0, y1, r, o0, o1) => {
    const A = rrect(lo - 0.004, hi + 0.004, y0, y1, r, 6), D = rrect(lo + w, hi - w, y0 + w, y1 - w, r.map((v) => Math.max(0.006, v - w * 0.5)), 6);
    ring(I, A, D, o0, o1, S.sashIn); pane(G, D, (o0 + o1) / 2);
  };
  sash(ym - 0.02, WY1 + 0.004, [0.006, 0.006, 0.077, 0.077], -0.03, -0.05);
  sash(WY0 - 0.004 + open, ym + 0.02 + open, open ? [0.01, 0.01, 0.01, 0.01] : [0.077, 0.077, 0.006, 0.006], -0.054, -0.074);
  for (const y of [WY0 + 0.095, WY0 + 0.19]) { const a = wp(lo + 0.002, y, -0.02), c = wp(hi - 0.002, y, -0.02); rod(E, a.slice(0, 3), c.slice(0, 3), 0.0065, S.brass, 6); }
  // 引き手
  box(I, ...wp((lo + hi) / 2, WY0 + open + 0.02, -0.08).slice(0, 3), 0.07, 0.014, 0.012, S.pipeIn, 0.003);
}
/** 固定窓 (戸袋窓・妻窓) */
function fixedWindow(B, u0, u1, y0, y1, r, deep) {
  const { P, I, E, G } = B, C = rrect(u0, u1, y0, y1, r, 6), lo = Math.min(u0, u1), hi = Math.max(u0, u1);
  reveal(P, C, 0, -0.03, PAINT); reveal(I, C, deep, -DIM.thick, S.lining);
  const g = 0.02; ring(E, rrect(lo - g * 0.7, hi + g * 0.7, y0 - g * 0.7, y1 + g * 0.7, r + g * 0.5, 6), rrect(lo + g, hi - g, y0 + g, y1 - g, r - g * 0.4, 6), 0.007, -0.028, S.rubber, true);
  pane(G, rrect(lo + g * 0.9, hi - g * 0.9, y0 + g * 0.9, y1 - g * 0.9, r - g * 0.4, 6), -0.012);
}
/** 客用の片引き戸。B は動く側または固定側の書き出し先 */
function slidingDoor(B, s, x0, x1) {
  const { P, I, E, G } = B, o0 = -0.040, o1 = -0.076, a = ux(s, x1 + 0.03), c = ux(s, x0 - 0.025), lo = Math.min(a, c), hi = Math.max(a, c);
  const wx = [lo + 0.21, hi - 0.21], H = rrect(wx[0], wx[1], 1.72, 2.52, 0.07, 6);
  panel(P, lo, hi, DY0 - 0.01, DY1 + 0.02, [H], o0, 1, PAINT); panel(I, lo, hi, DY0 - 0.01, DY1 + 0.02, [H], o1, -1, S.lining);
  reveal(P, H, o0, (o0 + o1) / 2, PAINT); reveal(I, H, (o0 + o1) / 2, o1, S.lining);
  const g = 0.018; ring(E, rrect(wx[0] - g, wx[1] + g, 1.72 - g, 2.52 + g, 0.08, 6), rrect(wx[0] + g, wx[1] - g, 1.72 + g, 2.52 - g, 0.055, 6), o0 + 0.006, o0 - 0.022, S.rubber, true);
  pane(G, rrect(wx[0] + g, wx[1] - g, 1.72 + g, 2.52 - g, 0.055, 6), o0 - 0.012);
  // 下半分のプレス枠と引き手、戸先ゴム
  ring(P, rrect(wx[0], wx[1], 1.16, 1.60, 0.05, 4), rrect(wx[0] + 0.022, wx[1] - 0.022, 1.182, 1.578, 0.035, 4), o0 + 0.007, o0 - 0.002, PAINT, true);
  const tip = ux(s, x0 - 0.01), pull = ux(s, x0 + 0.105);
  E.add(chBox(0.03, DY1 - DY0 + 0.02, 0.034, 0.008), wm(tip, (DY0 + DY1) / 2, (o0 + o1) / 2), S.rubber);
  for (const [off, bb] of [[o0 + 0.004, E], [o1 - 0.004, I]]) bb.add(chBox(0.045, 0.16, 0.012, 0.004), wm(pull, 1.62, off), S.chrome);
}
/** 乗務員扉 (閉じたまま) */
function crewDoor(B, s) {
  const { P, I, E, G } = B, a = ux(s, CREW[0]), c = ux(s, CREW[1]), lo = Math.min(a, c) + 0.008, hi = Math.max(a, c) - 0.008, o0 = -0.012;
  const H = rrect(lo + 0.09, hi - 0.09, 1.80, 2.56, 0.06, 6);
  panel(P, lo, hi, DY0 - 0.045, DY1 - 0.005, [H], o0, 1, PAINT); panel(I, lo - 0.02, hi + 0.02, DY0 - 0.045, DY1, [H], -0.08, -1, S.lining);
  reveal(P, H, o0, -0.04, PAINT); reveal(I, H, -0.04, -0.08, S.lining);
  const W = rrect(lo + 0.12, hi - 0.12, 1.83, 2.53, 0.045, 6); ring(I, rrect(lo + 0.088, hi - 0.088, 1.798, 2.562, 0.062, 6), W, -0.036, -0.056, S.sashIn); pane(G, W, -0.046);
  const h = ux(s, CREW[0] + 0.075); E.add(chBox(0.05, 0.12, 0.012, 0.004), wm(h, 1.62, o0 + 0.005), S.chrome); E.add(cyl(0.011, 0.12, 8), wm(h, 1.62, o0 + 0.045).multiply(M(-0.03 * s, 0, 0, 0, 0, Math.PI / 2)), S.chrome); E.add(cyl(0.01, 0.045, 8), wm(h, 1.62, o0 + 0.022).multiply(M(0, 0, 0, Math.PI / 2)), S.chrome);
  // 手すり (左右) と踏み段
  for (const x of [CREW[0] - 0.065, CREW[1] + 0.07]) {
    const u = ux(s, x), q = (y, off) => wp(u, y, off).slice(0, 3);
    tube(E, bend([q(1.02, 0), q(1.02, 0.062), q(2.12, 0.062), q(2.12, 0)], 0.045, 4), 0.0125, S.chrome, 8);
    for (const y of [1.02, 2.12]) E.add(cyl(0.026, 0.008, 12), wm(u, y, 0.004).multiply(M(0, 0, 0, Math.PI / 2)), S.chrome);
  }
  const xc = (CREW[0] + CREW[1]) / 2, z = s * 1.14;
  for (const [y, dz] of [[0.62, 0], [0.36, 0.0]]) { box(E, xc, y, z - s * dz, 0.42, 0.02, 0.16, S.ironDark, 0.004); for (let k = -4; k <= 4; k++) box(E, xc + k * 0.045, y + 0.013, z, 0.012, 0.006, 0.14, S.iron, 0.002); }
  for (const d of [-0.2, 0.2]) box(E, xc + d, 0.6, z - s * 0.03, 0.03, 0.5, 0.012, S.ironDark, 0.003);
}

const OPEN_SASH = { 1: { 3.79: 0.32, 5.65: 0.32, 9.77: 0.24 }, '-1': { 4.72: 0.32, 6.58: 0.30, 0.62: 0.26 } };

/**
 * 車体一式
 * @param {object} B  P 塗装 / I 車内 / E 外装金物 / G ガラス / L 灯具と文字、D は動く扉の P,I,E,G
 */
export function buildCar(B, D, { lead, resistor, panto }) {
  const { P, I, E, G, L } = B;
  // ── 側板
  for (const s of [1, -1]) {
    const back = ux(s, X0), holes = [], inner = [];
    for (const [a, b, kind] of WINDOWS) {
      const C = rrect(ux(s, a), ux(s, b), WY0, WY1, 0.075, 6); holes.push(C); inner.push(C);
      if (kind === 'pocket') fixedWindow(B, ux(s, a), ux(s, b), WY0, WY1, 0.075, -0.082); else sashWindow(B, ux(s, a), ux(s, b), OPEN_SASH[s][a] ?? 0);
    }
    for (const [a, b] of DOORS) {
      const C = rrect(ux(s, a), ux(s, b), DY0, DY1, [0.004, 0.004, 0.05, 0.05], 4); holes.push(C); inner.push(C);
      reveal(P, C, 0, -0.036, PAINT); reveal(I, C, -0.08, -DIM.thick, S.lining);
      slidingDoor(s > 0 ? D : B, s, a, b);
      // くつずりと戸上のレール覆い、足掛け
      const xc = (a + b) / 2; box(E, xc, DY0 + 0.004, s * 1.15, b - a + 0.02, 0.022, 0.12, S.steel, 0.004);
      E.add(chBox(b - a + 0.16, 0.034, 0.03, 0.008), wm(ux(s, xc), DY1 + 0.012, 0.012), PAINTED);
    }
    { const C = rrect(ux(s, CREW[0]), ux(s, CREW[1]), DY0 - 0.05, DY1, 0.03, 4); holes.push(C); inner.push(C); reveal(P, C, 0, -0.03, PAINT); crewDoor(B, s); }
    panel(P, s * U4, back, Y0, YW, holes, 0, 1, PAINT, [BELT]);
    panel(I, s * U4, ux(s, X0 + 0.07), FL, YW, inner, -DIM.thick, -1, S.lining);
    // 車内の腰羽目板
    for (const [a, b] of [[X0 + 0.07, DOORS[0][0] - 0.03], [DOORS[0][1] + 0.03, DOORS[1][0] - 0.03], [DOORS[1][1] + 0.03, 10.42]]) { panel(I, ux(s, b), ux(s, a), FL, 1.765, [], -DIM.thick - 0.008, -1, S.dado); sweep(I, ux(s, b), ux(s, a), [[-0.1, 1.795], [-0.128, 1.79], [-0.128, 1.765], [-0.1, 1.76]], S.dado); }
    // ウィンドウシル (扉で切れる帯板)
    for (const [a, b] of [[X0, DOORS[0][0] - 0.02], [DOORS[0][1] + 0.02, DOORS[1][0] - 0.02], [DOORS[1][1] + 0.02, CREW[0] - 0.12]]) sweep(P, ux(s, a), ux(s, b), [[0, 1.722], [0.007, 1.725], [0.007, 1.783], [0.003, 1.788], [0, 1.788]], PAINT);
    // 雨樋の竪管
    for (const x of [0.47, 11.47]) { const u = ux(s, x), q = (y, o) => wp(u, y, o).slice(0, 3); tube(P, bend([q(2.80, 0.02), q(2.74, 0.024), q(0.86, 0.024), q(0.80, 0.045)], 0.03, 3), 0.014, PAINT, 8); for (const y of [2.4, 1.6, 1.0]) P.add(chBox(0.055, 0.02, 0.03, 0.004), wm(u, y, 0.013), PAINT); }
  }
  sweep(P, ux(-1, CREW[1] + 0.13), ux(1, CREW[1] + 0.13), [[0, 1.722], [0.007, 1.725], [0.007, 1.783], [0.003, 1.788], [0, 1.788]], PAINT);
  // ── 妻面 (三面折り)
  for (const [y0, y1] of [[Y0, BELT], [BELT + 1e-5, YW]]) {
    const top = y0 > 1;
    panel(P, -U1, U1, y0, y1, top ? [rrect(-0.31, 0.31, 1.82, 2.58, 0.08, 6)] : [], 0, 1, PAINT);
    panel(I, -U1, U1, Math.max(y0, FL), y1, top ? [rrect(-0.31, 0.31, 1.82, 2.58, 0.08, 6)] : [], -DIM.thick, -1, S.lining);
    for (const s of [1, -1]) {
      const H = rrect(s * (U2 + 0.04), s * (U3 - 0.03), 1.82, 2.58, 0.08, 6);
      panel(P, s * U2, s * U3, y0, y1, top ? [H] : [], 0, 1, PAINT); panel(I, s * U2, s * U3, Math.max(y0, FL), y1, top ? [H] : [], -DIM.thick, -1, S.lining);
      if (top) fixedWindow(B, s * (U2 + 0.04), s * (U3 - 0.03), 1.82, 2.58, 0.08, -0.03);
    }
  }
  fixedWindow(B, -0.31, 0.31, 1.82, 2.58, 0.08, -0.03);
  for (const s of [1, -1]) for (const [a, b] of [[U1, U2], [U3, U4]]) { strip(P, s * a, s * b, [Y0, BELT, YW], 0, 1, PAINT); strip(I, s * a, s * b, [FL, BELT, YW], -DIM.thick, -1, S.lining); }
  // ── 幕板の帯、雨樋、裾
  const e = ux(1, X0);
  for (const s of [1, -1]) {
    sweep(P, s * 0.47, s * e, [[0, 2.712], [0.006, 2.715], [0.006, 2.757], [0, 2.76]], PAINT);
    sweep(P, s * 0.455, s * e, [[0, 2.79], [0.034, 2.80], [0.041, 2.812], [0.041, 2.848], [0.033, 2.848], [0.03, 2.82], [-0.004, 2.82]], PAINT);
  }
  sweep(P, -e, e, [[-0.055, 0.92], [-0.055, 0.785], [-0.045, 0.772], [-0.01, 0.768], [0, 0.782]], PAINT, { caps: false });
  // ── 屋根と天井、連接側の妻板
  roofSkin(P, 0, ROOF_H, 1, PAINT);
  roofSkin(I, -DIM.thick, 0.60, -1, S.ceil, X0 + 0.07);
  const gate = rrect(-0.46, 0.46, FL, 2.86, [0.004, 0.004, 0.1, 0.1], 5);
  endWall(P, X0, HW, ROOF_H, Y0, -1, PAINT, gate); endWall(I, X0 + 0.07, HW - DIM.thick, 0.60, FL, 1, S.lining, gate);
  for (let k = 0; k < gate.length; k++) { const p = gate[k], q = gate[(k + 1) % gate.length]; const v = (c, x) => I.vert(x, c[1], c[0], 0, -c[3], -c[2], c[0], c[1], S.lining); I.quad(v(p, X0), v(q, X0), v(q, X0 + 0.07), v(p, X0 + 0.07)); }
  // ── 床と床裏 (板ごとに色を変える)
  const inX = (z, off) => { let lo = 0, hi = U4 + 0.3; for (let k = 0; k < 24; k++) { const m = (lo + hi) / 2; if (wp(m, FL, off)[2] < Math.abs(z)) lo = m; else hi = m; } return wp(lo, FL, off)[0]; };
  const NP = 22, zw = HW - DIM.thick;
  for (let k = 0; k < NP; k++) {
    const z0 = -zw + (2 * zw * k) / NP, z1 = z0 + (2 * zw) / NP, t = 0.8 + rnd() * 0.4, st = { ...S.dado, r: 0.105 * t, g: 0.071 * t, b: 0.042 * t, rough: 0.62, wear: 0.05 };
    const c = [[X0, z0], [inX(z0, -DIM.thick), z0], [inX(z1, -DIM.thick), z1], [X0, z1]];
    I.quad(...c.map(([x, z], j) => I.vert(x, FL, z, 0, 1, 0, x, z, st)));
    E.quad(...[[X0 + 0.02, z0 * 1.04], [inX(z0, -0.05), z0 * 1.04], [inX(z1, -0.05), z1 * 1.04], [X0 + 0.02, z1 * 1.04]].map(([x, z]) => E.vert(x, 0.9, z, 0, -1, 0, x, z, S.ironDark)));
  }
  frontGear(B, lead); interior(B); roofGear(B, { resistor, panto }); underGear(E, resistor);
}
const PAINTED = sty(0x8c8778, 0.5, 0.3, 0.3);

// ───────────────────────── 前面の艤装 ─────────────────────────
function frontGear({ P, I, E, G, L }, lead) {
  const HEAD = sty(0xfff0d2, 0.3, 0, 0, { id: lead ? LAMP.headA : LAMP.headB }), TAIL = sty(0xa01208, 0.22, 0, 0, { id: lead ? LAMP.tailA : LAMP.tailB });
  // 行先表示器の箱
  box(P, 12.02, 2.745, 0, 0.27, 0.232, 0.80, PAINT, 0.028);
  { const x = 12.157, w = 0.355, h = 0.088, y = 2.745, f = 0.018; for (const [cy, cz, a, b] of [[y + h + f / 2, 0, f, 2 * w + 2 * f], [y - h - f / 2, 0, f, 2 * w + 2 * f], [y, w + f / 2, 2 * h, f], [y, -w - f / 2, 2 * h, f]]) box(E, x, cy, cz, 0.014, a, b, S.chrome, 0.004);
    const q = [[-w, -h], [w, -h], [w, h], [-w, h]].map(([z, d]) => G.vert(x + 0.006, y + d, z, 1, 0.01, 0, z, d, PAINT)); G.quad(...q); }
  // 前照灯: 塗装の灯具箱、リム、反射鏡、電球、レンズ
  for (const s of [1, -1]) {
    const y = 1.29, z = s * 0.79, R = 0.128, X = 12.118, m = M(X, y, z, 0, 0, -Math.PI / 2);
    lathe(P, [[0.10, -0.30], [R, -0.20], [R + 0.004, 0]], 28, m, PAINT, true);
    lathe(E, [[R - 0.004, -0.012], [R + 0.014, -0.006], [R + 0.019, 0.008], [R + 0.012, 0.022], [R - 0.012, 0.024], [R - 0.016, 0.004]], 32, m, S.chrome, true);
    // 反射鏡は内向きの放物面
    lathe(L, [[R - 0.014, 0.006], [0.09, -0.020], [0.055, -0.038], [0.02, -0.047], [0.0001, -0.048]], 28, m, { ...sty(0xf4f1e8, 0.12, 1, 0), id: lead ? 7 : 8 }, true);
    L.add(new SphereGeometry(0.024, 12, 8), M(X - 0.012, y, z), HEAD); cylX(E, X - 0.036, y, z, 0.008, 0.03, S.brass, 8);
    lathe(G, [[R - 0.012, 0.012], [0.09, 0.027], [0.05, 0.036], [0.0001, 0.039]], 28, m, PAINT, true);
    for (const a of [0.6, 2.7, 4.7]) E.add(cyl(0.006, 0.012, 6), M(X + 0.024, y + Math.sin(a) * (R + 0.006), z + Math.cos(a) * (R + 0.006), 0, 0, Math.PI / 2), S.steel);
    // 尾灯
    const u = s * 0.93, t = wm(u, 1.0, 0).multiply(M(0, 0, 0, Math.PI / 2));
    lathe(E, [[0.056, -0.005], [0.056, 0.034], [0.05, 0.042], [0.042, 0.042]], 20, t, S.chrome); lathe(L, [[0.043, 0.036], [0.034, 0.049], [0.018, 0.056], [0.0001, 0.058]], 20, t, TAIL, true);
    // 隅柱の手すり
    const h = s * (U3 + 0.12), q = (yy, o) => wp(h, yy, o).slice(0, 3);
    tube(E, bend([q(1.0, 0), q(1.0, 0.06), q(1.62, 0.06), q(1.62, 0)], 0.04, 4), 0.012, S.chrome, 8);
    // 腰板の点検蓋
    ring(P, rrect(s * 0.37, s * 0.51, 0.87, 1.03, 0.02, 3), rrect(s * 0.38, s * 0.50, 0.882, 1.018, 0.014, 3), 0.005, -0.001, PAINT, true);
  }
  // ワイパー (3 枚とも上から下げる)
  for (const [u, a] of [[-(U2 + U3) / 2 - 0.02, 0.35], [0.04, 0.3], [(U2 + U3) / 2 + 0.02, -0.3]]) {
    const m = wm(u, 2.615, 0.012); E.add(cyl(0.02, 0.04, 12), m.clone().multiply(M(0, 0, 0.004, Math.PI / 2)), S.ironDark);
    const r = m.clone().multiply(M(0, 0, 0.02, 0, 0, a)); E.add(chBox(0.014, 0.40, 0.008, 0.003), r.clone().multiply(M(0, -0.2, 0.006)), S.ironDark);
    E.add(chBox(0.011, 0.44, 0.012, 0.003), r.clone().multiply(M(0, -0.40, -0.006, 0, 0, -a * 0.75)), S.rubber); E.add(chBox(0.02, 0.05, 0.014, 0.004), r.clone().multiply(M(0, -0.39, 0.002)), S.ironDark);
  }
  // 台枠端梁と連結器
  sweep(E, -0.98, 0.98, [[-0.16, 0.60], [-0.03, 0.60], [-0.02, 0.62], [-0.02, 0.77], [-0.16, 0.77]], S.ironDark, { closed: true });
  box(E, 12.17, 0.66, 0, 0.10, 0.20, 0.34, S.ironDark, 0.012); box(E, 12.30, 0.66, 0, 0.30, 0.11, 0.11, S.iron, 0.012);
  // 自動連結器の頭部: 胴、肘、守腕
  const hook = [[12.40, -0.09], [12.47, -0.135], [12.60, -0.135], [12.66, -0.10], [12.62, -0.055], [12.52, -0.03], [12.50, 0.03], [12.545, 0.06], [12.60, 0.062], [12.62, 0.02], [12.665, 0.02], [12.70, 0.075], [12.67, 0.135], [12.56, 0.15], [12.46, 0.12], [12.40, 0.07]];
  prism(E, hook, 0.575, 0.755, (a, b, t) => [a, t, b], S.iron, 40);
  { const cx = 12.55, cz = 0.01, small = hook.map(([a, b]) => [cx + (a - cx) * 0.86, cz + (b - cz) * 0.84]); prism(E, small, 0.556, 0.774, (a, b, t) => [a, t, b], S.frame, 40); }
  cylY(E, 12.60, 0.665, 0.103, 0.046, 0.225, S.iron, 16); cylY(E, 12.585, 0.665, 0.10, 0.02, 0.27, S.steel, 10);
  tube(E, bend([[12.42, 0.80, 0.02], [12.42, 0.86, 0.02], [12.28, 0.86, 0.34], [12.2, 0.80, 0.42]], 0.04, 3), 0.009, S.steel, 6);
  // 空気ホースと元空気だめ管のコック
  for (const [z, d] of [[0.34, 1], [-0.34, -1]]) { tube(E, bend([[12.13, 0.64, z], [12.26, 0.62, z], [12.33, 0.44, z + d * 0.02], [12.27, 0.30, z + d * 0.07], [12.17, 0.34, z + d * 0.12]], 0.09, 5), 0.019, S.hose, 8); cylX(E, 12.15, 0.64, z, 0.03, 0.05, S.brass, 10); box(E, 12.15, 0.69, z, 0.016, 0.06, 0.02, sty(0xa8341f, 0.5, 0.2, 0.3), 0.004); }
  // ジャンパ栓と渡り線
  for (const [u, n] of [[0.66, 1], [-0.74, 1]]) {
    const m = wm(u, 0.90, 0.03); E.add(chBox(0.13, 0.15, 0.07, 0.014), m, S.ironDark); E.add(cyl(0.05, 0.06, 14), m.clone().multiply(M(0, -0.02, 0.05, 1.2)), S.iron); E.add(chBox(0.10, 0.02, 0.08, 0.005), m.clone().multiply(M(0, 0.055, 0.045, 0.35)), S.iron);
    const p = wp(u, 0.86, 0.10), q = wp(u + Math.sign(u) * 0.27, 0.82, 0.04); tube(E, bend([[p[0], 0.86, p[2]], [p[0] + 0.05, 0.72, p[2]], [(p[0] + q[0]) / 2 + 0.05, 0.50, (p[2] + q[2]) / 2], [q[0] + 0.03, 0.66, q[2]], [q[0], 0.82, q[2]]], 0.09, 5), 0.02, S.hose, 8);
  }
  // 排障器: 横板 3 段と縦の支え
  for (const [y, h] of [[0.17, 0.09], [0.29, 0.075], [0.40, 0.075]]) sweep(E, -1.18, 1.18, [[-0.115, y - h / 2], [-0.09, y - h / 2], [-0.085, y - h / 2 + 0.01], [-0.085, y + h / 2 - 0.01], [-0.09, y + h / 2], [-0.115, y + h / 2]], S.frame, { closed: true });
  for (const u of [-1.05, -0.62, -0.22, 0.22, 0.62, 1.05]) { E.add(chBox(0.05, 0.52, 0.022, 0.005), wm(u, 0.385, -0.125), S.ironDark); for (const y of [0.17, 0.29, 0.40]) E.add(cyl(0.011, 0.012, 6), wm(u, y, -0.081).multiply(M(0, 0, 0, Math.PI / 2)), S.steel); }
  // 妻面下の昇降ステップ
  for (const s of [1, -1]) { const u = s * 1.18, q = (y, o, d) => wp(u + d, y, o).slice(0, 3); tube(E, bend([q(0.78, -0.03, -0.12), q(0.52, 0.02, -0.12), q(0.52, 0.02, 0.12), q(0.78, -0.03, 0.12)], 0.04, 3), 0.011, S.ironDark, 7); }
}

// ───────────────────────── 車内 ─────────────────────────
export const STRAPS = [];
function interior({ I, E, G, L }) {
  const st = S;
  for (const s of [1, -1]) {
    const z = (d) => s * (HW - DIM.thick - d);
    // ロングシート: 座面と背ずりを丸みのある断面で押し出す
    for (const [a, b] of [[X0 + 0.12, 1.44], [2.80, 7.40], [8.78, 10.36]]) {
      const map = (p, q, t) => [t, q, z(p)];
      prism(I, [[0.012, 1.40], [0.40, 1.36], [0.455, 1.375], [0.475, 1.41], [0.47, 1.45], [0.43, 1.475], [0.30, 1.485], [0.10, 1.46], [0.012, 1.45]], a, b, map, st.seat, 50);
      prism(I, [[0.012, 1.44], [0.12, 1.45], [0.135, 1.50], [0.115, 1.66], [0.095, 1.75], [0.06, 1.785], [0.012, 1.785]], a, b, map, st.seat, 50);
      prism(I, [[0.012, 1.08], [0.36, 1.08], [0.38, 1.37], [0.012, 1.37]], a + 0.01, b - 0.01, map, st.seatBox, 10);
      for (let x = a + 0.35; x < b - 0.2; x += 0.62) box(I, x, 1.215, z(0.374), 0.36, 0.12, 0.012, st.blackIn, 0.004); // 暖房器の格子
      for (let x = a + 0.62; x < b - 0.3; x += 0.62) { I.add(chBox(0.006, 0.012, 0.42, 0.002), M(x, 1.478, z(0.25)), { ...st.seat, r: 0.05, g: 0.008, b: 0.008 }); }
      for (const x of [a - 0.015, b + 0.015]) { box(I, x, 1.34, z(0.24), 0.022, 0.56, 0.46, st.dado, 0.006); tube(I, bend([[x, 1.62, z(0.02)], [x, 1.72, z(0.46)], [x, FL, z(0.47)]], 0.08, 4), 0.0155, st.pipeIn, 8); }
    }
    // 網棚
    for (const [a, b] of [[X0 + 0.14, 1.42], [2.84, 7.38], [8.82, 10.34]]) {
      const y = 2.70; rod(I, [a, y, z(0.31)], [b, y, z(0.31)], 0.0125, st.pipeIn, 7);
      for (let k = 0; k < 7; k++) rod(I, [a, y - 0.028 + k * 0.004, z(0.03 + k * 0.042)], [b, y - 0.028 + k * 0.004, z(0.03 + k * 0.042)], 0.0035, st.net, 4);
      for (let x = a + 0.05; x < b; x += (b - a - 0.1) / Math.max(1, Math.round((b - a) / 0.93)) - 1e-6) { tube(I, bend([[x, y - 0.12, z(0)], [x, y - 0.04, z(0.02)], [x, y - 0.02, z(0.16)], [x, y, z(0.31)]], 0.04, 2), 0.009, st.pipeIn, 6); }
    }
    // つり革の横棒と吊り金具
    const by = 2.90, bz = s * 0.60;
    rod(I, [0.62, by, bz], [10.30, by, bz], 0.0155, st.pipeIn, 9);
    for (let x = 0.8; x < 10.4; x += 1.05) { rod(I, [x, by, bz], [x, 3.30, bz], 0.009, st.pipeIn, 6); cylY(I, x, 3.30, bz, 0.03, 0.015, st.pipeIn, 10); }
    for (const [a, b] of [[0.75, 1.45], [2.85, 7.35], [8.85, 10.25]]) for (let x = a; x <= b; x += 0.375) STRAPS.push([x, by, bz]);
    // 扉わきの縦握り棒
    for (const [a, b] of DOORS) for (const x of [a - 0.14, b + 0.16]) rod(I, [x, FL, z(0.47)], [x, 3.12, z(0.47)], 0.0165, st.pipeIn, 9);
    // 天井際の押縁
    sweep(I, ux(s, 10.42), ux(s, X0 + 0.07), [[-0.10, 2.82], [-0.122, 2.80], [-0.122, 2.775], [-0.10, 2.76]], st.dado);
  }
  // 天井板の継ぎ目を押さえる細い縁
  for (let x = 1.3; x < 10.4; x += 1.86) { const pts = []; for (let k = -8; k <= 8; k++) { const zz = (k / 8) * 1.04; pts.push([x, roofH(zz, 0.60, HW - DIM.thick) - 0.004, zz]); } tube(I, pts, 0.009, st.ceil, 5, false); }
  // 天井灯 (乳白グローブ) と座金
  const GLOBE = sty(0xfff6e2, 0.28, 0, 0, { id: LAMP.room });
  for (let x = 1.45; x < 10.3; x += 1.72) { L.add(new SphereGeometry(0.098, 18, 12), M(x, 3.275, 0, 0, 0, 0, 1, 0.82, 1), GLOBE); lathe(I, [[0.115, 3.335], [0.118, 3.36], [0.09, 3.395], [0.0001, 3.40]].map(([r, h]) => [r, h]), 20, M(x, 0, 0), st.pipeIn); lathe(I, [[0.06, 3.33], [0.115, 3.335]], 20, M(x, 0, 0), st.pipeIn); }
  L.add(new SphereGeometry(0.07, 14, 10), M(11.05, 3.26, 0, 0, 0, 0, 1, 0.8, 1), { ...GLOBE, id: 9 });
  // ── 運転台との仕切り
  const x = 10.47, w = HW - DIM.thick, C = [[-w, FL], [w, FL], [w, YW]];
  for (let k = 1; k <= RROWS; k++) { const [z, h] = roofC(k, 0.6, w); C.push([z, YW + h]); } for (let k = RROWS - 1; k >= 0; k--) { const [z, h] = roofC(k, 0.6, w); C.push([-z, YW + h]); }
  const HL = [rrect(-1.0, -0.36, 1.80, 2.62, 0.05, 4), rrect(-0.27, 0.27, 1.80, 2.62, 0.05, 4), rrect(0.36, 1.0, 1.80, 2.62, 0.05, 4)];
  const F = ShapeUtils.triangulateShape(C.map((p) => new Vector2(...p)), HL.map((h) => h.map((p) => new Vector2(p[0], p[1]))));
  for (const [xx, d] of [[x, -1], [x + 0.035, 1]]) { const id = [...C, ...HL.flat()].map((p) => I.vert(xx, p[1], p[0], d, 0, 0, p[0], p[1], st.lining)); for (const f of F) I.tri(id[f[0]], id[f[1]], id[f[2]]); }
  for (const h of HL) { for (let k = 0; k < h.length; k++) { const p = h[k], q = h[(k + 1) % h.length], v = (c, xx) => I.vert(xx, c[1], c[0], 0, -c[3], -c[2], c[0], c[1], st.dado); I.quad(v(p, x), v(q, x), v(q, x + 0.035), v(p, x + 0.035)); }
    const f = ShapeUtils.triangulateShape(h.map((p) => new Vector2(p[0], p[1])), []), id = h.map((p) => G.vert(x + 0.018, p[1], p[0], 1, 0, 0, p[0], p[1], PAINT)); for (const t of f) G.tri(id[t[0]], id[t[1]], id[t[2]]); }
  for (const z of [-0.315, 0.315]) box(I, x - 0.004, 1.85, z, 0.012, 1.6, 0.03, st.dado, 0.003);
  // ── 運転台機器
  box(I, 11.86, 1.36, -0.42, 0.30, 0.60, 0.72, st.desk, 0.02); box(I, 11.80, 1.68, -0.42, 0.36, 0.05, 0.76, st.blackIn, 0.012, 0, 0, -0.12);
  for (const [zz, r] of [[-0.62, 0.052], [-0.48, 0.052], [-0.34, 0.052]]) { I.add(cyl(r, 0.03, 18), M(11.90, 1.77, zz, 0, 0, Math.PI / 2 - 0.5), st.pipeIn); I.add(cyl(r - 0.008, 0.034, 18), M(11.899, 1.77, zz, 0, 0, Math.PI / 2 - 0.5), { ...st.lining, wear: 0 }); }
  cylY(I, 11.62, 1.44, -0.74, 0.115, 0.78, st.desk, 20); cylY(I, 11.62, 1.845, -0.74, 0.125, 0.035, st.pipeIn, 20); box(I, 11.55, 1.885, -0.71, 0.24, 0.022, 0.034, st.pipeIn, 0.008, 0, 0.35); cylY(I, 11.45, 1.925, -0.675, 0.018, 0.075, st.blackIn, 12); // 主幹制御器
  cylY(I, 11.66, 1.55, -0.12, 0.03, 0.62, st.pipeIn, 12); cylY(I, 11.66, 1.87, -0.12, 0.05, 0.05, sty(0xb08a45, 0.3, 1, 0.05, { id: 1 }), 16); box(I, 11.59, 1.91, -0.10, 0.22, 0.02, 0.026, sty(0xb08a45, 0.3, 1, 0.05, { id: 1 }), 0.006, 0, 0.25); // ブレーキ弁
  cylY(I, 11.02, 1.27, -0.42, 0.028, 0.44, st.pipeIn, 12); I.add(cyl(0.17, 0.06, 22), M(11.02, 1.51, -0.42), st.seat); cylY(I, 11.02, 1.065, -0.42, 0.13, 0.03, st.blackIn, 18);
  box(I, 11.80, 1.42, 0.66, 0.24, 0.72, 0.42, st.desk, 0.02); box(I, 11.72, 1.95, 1.0, 0.1, 0.36, 0.06, st.blackIn, 0.01);
}

// ───────────────────────── 屋根上 ─────────────────────────
function roofGear({ E, P }, { resistor, panto }) {
  const vent = (x, z) => { // 押込式の通風器: 台座と両端を絞った筒
    const y = roofH(z); box(E, x, y + 0.03, z, 0.26, 0.10, 0.2, S.roofIron, 0.016);
    lathe(E, [[0.05, -0.27], [0.062, -0.268], [0.125, -0.15], [0.135, -0.12], [0.135, 0.12], [0.125, 0.15], [0.062, 0.268], [0.05, 0.27]], 20, M(x, y + 0.175, z, 0, 0, Math.PI / 2), S.roofIron, true);
    for (const d of [-0.27, 0.27]) E.add(cyl(0.05, 0.004, 16), M(x + d * 0.99, y + 0.175, z, 0, 0, Math.PI / 2), S.ironDark);
    for (const d of [-0.1, 0.1]) lathe(E, [[0.136, -0.012], [0.144, -0.008], [0.144, 0.008], [0.136, 0.012]], 20, M(x + d, y + 0.175, z, 0, 0, Math.PI / 2), S.iron);
  };
  const xs = panto ? [1.7, 3.3, 4.9, 6.5] : [1.7, 3.3, 9.0, 10.3];
  for (const x of xs) for (const s of [1, -1]) vent(x + (s > 0 ? 0 : 0.35), s * 0.47);
  // ランボード (歩み板) と受け金
  const run = (a, b, z) => { const y = roofH(z) + 0.1; for (const d of [-0.075, 0.075]) box(E, (a + b) / 2, y, z + d, b - a, 0.026, 0.135, S.board, 0.005); for (let x = a + 0.2; x < b; x += 0.85) { box(E, x, y - 0.02, z, 0.045, 0.012, 0.30, S.roofIron, 0.003); for (const d of [-0.12, 0.12]) box(E, x, y - 0.07, z + d, 0.04, 0.11, 0.01, S.roofIron, 0.003); } };
  if (panto) { for (const s of [1, -1]) run(7.45, 9.7, s * 0.79); } else for (const s of [1, -1]) run(4.55, 8.0, s * 0.76);
  // 屋根布の継ぎ目押さえ
  for (const x of [2.55, 5.65, 10.7]) { const pts = []; for (let k = -12; k <= 12; k++) { const z = (k / 12) * 0.98; pts.push([x, roofH(z) + 0.001, z]); } tube(E, pts, 0.009, S.roofIron, 5, false); }
  // 引き通し線の管と碍子
  const pz = 0.17; rod(E, [0.6, roofH(pz) + 0.035, pz], [panto ? 7.6 : 5.0, roofH(pz) + 0.035, pz], 0.016, S.roofIron, 7); rod(E, [0.6, roofH(pz) + 0.035, -pz], [10.2, roofH(pz) + 0.035, -pz], 0.012, S.roofIron, 7);
  for (let x = 0.9; x < 10.2; x += 0.8) { if (x < (panto ? 7.6 : 5)) box(E, x, roofH(pz) + 0.022, pz, 0.03, 0.05, 0.06, S.iron, 0.004); box(E, x + 0.2, roofH(pz) + 0.018, -pz, 0.03, 0.045, 0.05, S.iron, 0.004); }
  tube(E, bend([[0.62, roofH(pz) + 0.035, pz], [0.46, roofH(pz) + 0.05, pz], [0.36, roofH(pz) + 0.02, pz * 1.3], [0.12, roofH(pz) - 0.02, pz * 1.6], [0, roofH(pz) + 0.02, pz * 1.6]], 0.1, 4), 0.015, S.hose, 7);
  // 空気笛と避雷器
  cylX(E, 11.35, roofH(0) + 0.02, 0.24, 0.02, 0.22, S.brass, 10); lathe(E, [[0.02, 0], [0.026, 0.05], [0.05, 0.10], [0.046, 0.10]], 16, M(11.45, roofH(0) + 0.02, 0.24, 0, 0, -Math.PI / 2), S.brass, true); box(E, 11.33, roofH(0) - 0.02, 0.24, 0.05, 0.08, 0.05, S.roofIron, 0.006);
  if (panto) {
    const { x, y } = DIM.panto, ribs = (h) => { const o = [[0.03, 0]]; for (let k = 0; k < 4; k++) { const t = (k * h) / 4; o.push([0.032, t + 0.004], [0.052, t + 0.012], [0.052, t + 0.018], [0.034, t + 0.026]); } o.push([0.03, h], [0.0001, h]); return o; };
    for (const a of [-0.60, 0.60]) for (const s of [1, -1]) { const z = s * 0.50, b = roofH(z); lathe(E, ribs(y - 0.03 - b), 16, M(x + a, b, z), S.insulator); box(E, x + a, b, z, 0.14, 0.03, 0.14, S.roofIron, 0.006); }
    for (const s of [1, -1]) box(E, x, y - 0.012, s * 0.50, 1.36, 0.035, 0.045, S.roofIron, 0.006);
    for (const a of [-0.60, -0.42, 0.42, 0.60]) cylZ(E, x + a, y, 0, a * a > 0.3 ? 0.016 : 0.024, 1.04, S.roofIron, 10);
    for (const s of [1, -1]) coil(E, y + 0.012, x - 0.36, x + 0.36, s * 0.30, 0.03, 0.006, 15, S.spring, 'x', 7);
    // 避雷器、母線
    { const z = -0.42, xx = x - 1.35, b = roofH(z); box(E, xx, b + 0.03, z, 0.18, 0.06, 0.18, S.roofIron, 0.01); lathe(E, ribs(0.22), 16, M(xx, b + 0.06, z), S.insulator); cylY(E, xx, b + 0.30, z, 0.055, 0.05, S.roofIron, 14); tube(E, bend([[xx, b + 0.31, z], [xx + 0.3, b + 0.36, z * 0.8], [x - 0.62, y + 0.01, -0.3]], 0.12, 4), 0.009, S.copper, 6); }
    tube(E, bend([[x - 0.60, y, pz], [x - 0.85, y - 0.03, pz], [x - 1.0, roofH(pz) + 0.05, pz]], 0.08, 4), 0.014, S.copper, 7);
  }
  if (resistor) {
    // 抵抗器箱: 鎧戸の間から格子が覗く
    const xc = 6.2, L2 = 1.05, y = roofH(0.44) + 0.03;
    for (const xx of [xc - 1.12, xc + 1.12]) {
      for (const s of [1, -1]) { for (let k = 0; k < 6; k++) box(E, xx, y + 0.055 + k * 0.042, s * 0.455, L2, 0.05, 0.007, S.roofIron, 0.002, s * 0.62); for (const e of [-L2 / 2, 0, L2 / 2]) box(E, xx + e, y + 0.15, s * 0.45, 0.035, 0.31, 0.045, S.roofIron, 0.005); }
      for (const e of [-1, 1]) for (let k = 0; k < 6; k++) box(E, xx + (e * L2) / 2, y + 0.055 + k * 0.042, 0, 0.007, 0.05, 0.88, S.roofIron, 0.002, 0, 0, -e * 0.62);
      box(E, xx, y + 0.325, 0, L2 + 0.10, 0.03, 1.02, S.roofIron, 0.012); box(E, xx, y + 0.345, 0, L2 - 0.1, 0.018, 0.75, S.roofIron, 0.006); box(E, xx, y + 0.0, 0, L2 + 0.02, 0.05, 0.92, S.iron, 0.008); box(E, xx, y + 0.15, 0, L2 - 0.1, 0.22, 0.72, S.ironDark, 0.02);
    }
    for (const s of [0.17, 0.05]) tube(E, bend([[4.9, roofH(s) + 0.035, s], [5.0, y + 0.1, s], [xc - 1.6, y + 0.1, s]], 0.05, 3), 0.014, S.copper, 7);
  }
}
/** 菱形パンタグラフの可動部。原点は主軸の高さ */
export function buildPantograph(b) {
  const st = sty(0x6a6d68, 0.5, 0.6, 0.35), K = [0.98, 0.585], T = [0.15, 1.12];
  for (const e of [1, -1]) for (const s of [1, -1]) {
    const kn = [e * K[0], K[1], s * 0.47], hd = [e * T[0], T[1], s * 0.31];
    rod(b, [e * 0.42, 0, s * 0.50], kn, 0.0175, st, 9); rod(b, kn, hd, 0.0135, st, 8);
    b.add(new SphereGeometry(0.03, 10, 8), M(...kn), S.steel); cylZ(b, hd[0], hd[1], hd[2], 0.022, 0.05, S.steel, 10); cylZ(b, e * 0.42, 0, s * 0.50, 0.038, 0.06, S.steel, 14);
  }
  for (const e of [1, -1]) {
    cylZ(b, e * K[0], K[1], 0, 0.0125, 0.94, st, 8); cylZ(b, e * T[0], T[1], 0, 0.013, 0.66, st, 8);
    // 上枠の筋交いと下枠の斜材
    const lerp = (t, s) => [e * (K[0] + (T[0] - K[0]) * t), K[1] + (T[1] - K[1]) * t, s * (0.47 + (0.31 - 0.47) * t)];
    rod(b, lerp(0.03, 1), lerp(0.72, -1), 0.0065, st, 6); rod(b, lerp(0.03, -1), lerp(0.72, 1), 0.0065, st, 6); const m1 = lerp(0.72, 1), m2 = lerp(0.72, -1); rod(b, m1, m2, 0.0085, st, 6);
    rod(b, [e * 0.46, 0.05, 0.49], [e * 0.94, 0.55, -0.45], 0.007, st, 6); rod(b, [e * 0.46, 0.05, -0.49], [e * 0.94, 0.55, 0.45], 0.007, st, 6);
    // 集電舟: 摺り板と両端の下がり角
    const hx = e * 0.16; box(b, hx, 1.188, 0, 0.05, 0.022, 1.02, S.carbon, 0.004); box(b, hx, 1.168, 0, 0.062, 0.022, 1.06, S.copper, 0.004);
    for (const s of [1, -1]) { tube(b, bend([[hx, 1.172, s * 0.5], [hx, 1.172, s * 0.60], [hx, 1.12, s * 0.74], [hx, 1.03, s * 0.80]], 0.08, 5), 0.011, S.copper, 8); box(b, hx, 1.143, s * 0.31, 0.03, 0.05, 0.03, st, 0.005); }
  }
  for (const s of [1, -1]) { box(b, 0, 1.165, s * 0.40, 0.32, 0.014, 0.026, st, 0.004); rod(b, [-T[0], T[1], s * 0.31], [T[0], T[1], s * 0.31], 0.010, st, 6); }
}

// ───────────────────────── 床下 ─────────────────────────
function underGear(E, alt) {
  const lidBox = (x, y, z, w, h, d, n = 2, st = S.iron) => {
    box(E, x, y, z, w, h, d, st, 0.014); const s = Math.sign(z) || 1;
    for (let k = 0; k < n; k++) { const cx = x - w / 2 + (w * (k + 0.5)) / n; box(E, cx, y, z + s * (d / 2 + 0.005), w / n - 0.04, h - 0.06, 0.014, st, 0.005); for (const e of [-1, 1]) box(E, cx + e * (w / n / 2 - 0.09), y + h / 2 - 0.035, z + s * (d / 2 + 0.014), 0.05, 0.03, 0.012, S.ironDark, 0.003); cylZ(E, cx, y - h / 2 + 0.07, z + s * (d / 2 + 0.018), 0.014, 0.02, S.steel, 8); }
    for (const e of [-0.42, 0.42]) box(E, x + w * e, y + h / 2 + 0.04, z, 0.04, 0.12, d * 0.8, S.ironDark, 0.004);
  };
  // 側梁、横梁
  for (const s of [1, -1]) { box(E, 6.0, 0.848, s * 0.985, 11.1, 0.10, 0.07, S.ironDark, 0.006); box(E, 11.35, 0.845, s * 0.6, 1.5, 0.09, 0.07, S.ironDark, 0.006); }
  for (let x = 1.7; x < 8; x += 0.9) box(E, x, 0.85, 0, 0.07, 0.08, 2.0, S.ironDark, 0.006);
  if (alt) {
    lidBox(2.45, 0.60, 0.80, 0.95, 0.40, 0.42, 2); lidBox(3.75, 0.62, 0.82, 1.15, 0.36, 0.38, 3); lidBox(3.0, 0.60, -0.80, 1.5, 0.40, 0.42, 3); lidBox(5.0, 0.64, -0.84, 0.8, 0.32, 0.34, 1);
    tank(5.6, 0.60, 0.80, 0.17, 1.35); tank(6.4, 0.63, -0.72, 0.15, 1.2);
  } else {
    // 主制御器、電動空気圧縮機、断流器、空気だめ
    lidBox(2.75, 0.59, 0.79, 1.45, 0.42, 0.44, 3); lidBox(4.55, 0.63, 0.82, 0.62, 0.34, 0.38, 1); lidBox(2.3, 0.62, -0.82, 0.8, 0.36, 0.38, 2);
    cylX(E, 3.75, 0.58, -0.70, 0.165, 0.52, S.iron, 20); box(E, 4.16, 0.58, -0.70, 0.30, 0.36, 0.34, S.iron, 0.03); for (let k = 0; k < 6; k++) box(E, 4.16, 0.44 + k * 0.05, -0.70, 0.35, 0.012, 0.39, S.iron, 0.003); for (const z of [-0.86, -0.54]) box(E, 3.9, 0.80, z, 0.9, 0.04, 0.05, S.ironDark, 0.005);
    tank(5.75, 0.60, 0.80, 0.17, 1.3); tank(5.7, 0.60, -0.76, 0.17, 1.5);
    for (let k = 0; k < 11; k++) box(E, 6.85 + k * 0.045, 0.62, 0.78, 0.014, 0.30, 0.40, S.spring, 0.003); for (const y of [0.50, 0.75]) box(E, 7.07, y, 0.78, 0.56, 0.03, 0.44, S.ironDark, 0.005);
  }
  function tank(x, y, z, r, l) {
    lathe(E, [[0.0001, -l / 2 - 0.05], [r * 0.6, -l / 2 - 0.03], [r * 0.92, -l / 2 + 0.01], [r, -l / 2 + 0.05], [r, l / 2 - 0.05], [r * 0.92, l / 2 - 0.01], [r * 0.6, l / 2 + 0.03], [0.0001, l / 2 + 0.05]], 22, M(x, y, z, 0, 0, Math.PI / 2), S.iron, true);
    for (const e of [-0.32, 0.32]) { lathe(E, [[r + 0.002, -0.022], [r + 0.009, -0.02], [r + 0.009, 0.02], [r + 0.002, 0.022]], 22, M(x + l * e, y, z, 0, 0, Math.PI / 2), S.ironDark); for (const s of [1, -1]) rod(E, [x + l * e, y + 0.02, z + s * (r + 0.008)], [x + l * e, 0.88, z + s * (r + 0.008)], 0.009, S.ironDark, 6); }
    cylY(E, x, y - r - 0.03, z, 0.014, 0.07, S.brass, 8);
  }
  // 空気管と電線管
  for (const [y, z, r] of [[0.80, 0.52, 0.018], [0.80, 0.44, 0.013], [0.79, -0.50, 0.018], [0.76, -0.40, 0.022]]) rod(E, [1.45, y, z], [7.9, y, z], r, S.iron, 7);
  tube(E, bend([[5.2, 0.79, 0.52], [5.2, 0.7, 0.60], [5.2, 0.62, 0.66]], 0.05, 3), 0.014, S.iron, 7); tube(E, bend([[7.9, 0.80, 0.52], [8.1, 0.86, 0.5], [10.9, 0.86, 0.5], [11.7, 0.72, 0.4], [12.05, 0.64, 0.34]], 0.1, 4), 0.017, S.iron, 7); tube(E, bend([[7.9, 0.79, -0.50], [8.1, 0.86, -0.5], [10.9, 0.86, -0.5], [11.7, 0.72, -0.4], [12.05, 0.64, -0.34]], 0.1, 4), 0.017, S.iron, 7);
  // 客扉下の足掛け
  for (const s of [1, -1]) for (const [a, b] of DOORS) { const xc = (a + b) / 2; if (xc > 7) continue; box(E, xc, 0.70, s * 1.12, 0.8, 0.02, 0.14, S.ironDark, 0.004); for (const d of [-0.36, 0.36]) box(E, xc + d, 0.76, s * 1.08, 0.03, 0.14, 0.012, S.ironDark, 0.003); }
}

// ───────────────────────── 台車と輪軸 ─────────────────────────
export function buildTruck(b) {
  const shape = new Shape([[-1.07, 0.30], [-0.995, 0.30], [-0.995, 0.565], [-0.655, 0.565], [-0.655, 0.30], [-0.58, 0.30], [-0.50, 0.385], [0.50, 0.385], [0.58, 0.30], [0.655, 0.30], [0.655, 0.565], [0.995, 0.565], [0.995, 0.30], [1.07, 0.30], [1.13, 0.60], [1.20, 0.64], [1.20, 0.735], [1.02, 0.755], [0.55, 0.755], [0.42, 0.735], [-0.42, 0.735], [-0.55, 0.755], [-1.02, 0.755], [-1.20, 0.735], [-1.20, 0.64], [-1.13, 0.60]].map((p) => new Vector2(...p)));
  shape.holes.push(new Path(rrect(-0.40, 0.40, 0.44, 0.685, 0.05, 4).reverse().map((p) => new Vector2(p[0], p[1]))));
  const side = new ExtrudeGeometry(shape, { depth: 0.05, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.008, bevelSegments: 2, curveSegments: 4 });
  for (const s of [1, -1]) {
    b.add(side, M(0, 0, s * 0.79 - 0.025), S.frame);
    // 上下弦の補強リブ
    box(b, 0, 0.752, s * 0.79, 2.38, 0.018, 0.135, S.frame, 0.006); box(b, 0, 0.392, s * 0.80, 1.0, 0.018, 0.12, S.frame, 0.005);
    for (const e of [-1, 1]) {
      const ax = e * DIM.halfBase;
      // 軸箱と蓋、軸箱守、コイルばね
      box(b, ax, 0.41, s * 0.80, 0.27, 0.27, 0.17, S.iron, 0.022); box(b, ax, 0.41, s * 0.895, 0.21, 0.21, 0.03, S.iron, 0.014);
      lathe(b, [[0.09, 0], [0.09, 0.018], [0.078, 0.032], [0.03, 0.036], [0.0001, 0.036]], 20, M(ax, 0.41, s * 0.905, (s * Math.PI) / 2), S.frame);
      for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2 + 0.5; cylZ(b, ax + Math.cos(a) * 0.066, 0.41 + Math.sin(a) * 0.066, s * 0.938, 0.0095, 0.014, S.steel, 6); }
      box(b, ax, 0.282, s * 0.79, 0.44, 0.03, 0.07, S.frame, 0.006); for (const d of [-0.19, 0.19]) { cylY(b, ax + d, 0.27, s * 0.79, 0.013, 0.05, S.steel, 6); box(b, ax + d * 0.80, 0.42, s * 0.835, 0.018, 0.25, 0.04, S.steel, 0.004); }
      for (const d of [-0.075, 0.075]) coil(b, ax + d, 0.54, 0.755, s * 0.875, 0.038, 0.0095, 5, S.spring); box(b, ax, 0.767, s * 0.86, 0.26, 0.016, 0.13, S.frame, 0.005);
      // 制輪子と吊り手、梃子
      const inw = ax - e * (DIM.wheelR + 0.032); b.add(chBox(0.055, 0.26, 0.085, 0.012), M(inw, 0.42, s * 0.575, 0, 0, e * 0.06), S.iron); box(b, inw - e * 0.035, 0.52, s * 0.575, 0.03, 0.42, 0.03, S.iron, 0.005, 0, 0, e * 0.05); box(b, inw - e * 0.045, 0.42, s * 0.575, 0.05, 0.10, 0.05, S.ironDark, 0.008);
    }
    // 重ね板ばね: 上下で向き合う弓形
    const leaf = (len2, y, sag, th) => { const n = 10, C = []; for (let k = 0; k <= n; k++) { const t = (k / n) * 2 - 1; C.push([t * len2, y + sag * (t * len2 / 0.36) ** 2]); } for (let k = n; k >= 0; k--) { const t = (k / n) * 2 - 1; C.push([t * len2, y + th + sag * (t * len2 / 0.36) ** 2]); } prism(b, C, s * 0.80, s * 0.875, (p, q, t) => [p, q, t], S.spring, 25); };
    for (let k = 0; k < 6; k++) { leaf(0.355 - k * 0.048, 0.500 - k * 0.0125, 0.052, 0.0105); leaf(0.355 - k * 0.048, 0.612 + k * 0.0125, -0.052, 0.0105); }
    box(b, 0, 0.556, s * 0.838, 0.09, 0.27, 0.10, S.frame, 0.008); for (const d of [-0.365, 0.365]) cylZ(b, d, 0.561, s * 0.838, 0.02, 0.1, S.steel, 10);
    box(b, 0, 0.70, s * 0.82, 0.24, 0.05, 0.16, S.frame, 0.01);
    // 側受
    cylY(b, 0, 0.80, s * 0.62, 0.075, 0.09, S.frame, 16);
    rod(b, [-0.36, 0.33, s * 0.60], [0.36, 0.33, s * 0.60], 0.014, S.iron, 7);
  }
  for (const e of [-1, 1]) {
    box(b, e * 0.27, 0.60, 0, 0.11, 0.15, 1.55, S.frame, 0.01); box(b, e * 1.17, 0.69, 0, 0.06, 0.09, 1.55, S.frame, 0.008);
    // 吊り掛け電動機と歯車箱
    cylZ(b, e * 0.47, 0.44, -0.07, 0.185, 0.62, S.iron, 24); box(b, e * 0.47, 0.44, -0.07, 0.30, 0.38, 0.5, S.iron, 0.03); for (let k = -2; k <= 2; k++) box(b, e * 0.47, 0.44, -0.07 + k * 0.09, 0.36, 0.02, 0.016, S.ironDark, 0.004);
    b.add(cyl(0.21, 0.10, 24), M(e * 0.80, 0.41, 0.37, Math.PI / 2), S.ironDark); b.add(cyl(0.125, 0.10, 18), M(e * 0.55, 0.43, 0.37, Math.PI / 2), S.ironDark);
  }
  box(b, 0, 0.745, 0, 0.36, 0.13, 1.30, S.frame, 0.02); cylY(b, 0, 0.85, 0, 0.20, 0.10, S.frame, 22);
}
export function buildWheelset(b) {
  for (const s of [1, -1]) {
    const m = M(0, 0, 0, (s * Math.PI) / 2), rim = sty(0x4d4138, 0.72, 0.4, 0.4), flange = sty(0xa9a49b, 0.3, 1, 0.05);
    // 輪心側から: 裏面、フランジ、踏面、表面、内周
    lathe(b, [[0.335, 0.503], [0.422, 0.497], [0.4335, 0.506], [0.433, 0.516], [0.422, 0.527], [0.4085, 0.535], [0.405, 0.545], [0.4035, 0.606], [0.397, 0.617], [0.345, 0.621], [0.335, 0.613], [0.335, 0.503]], 44, m, [rim, flange, flange, flange, S.tread, S.tread, S.tread, S.tread, rim, rim, rim]);
    lathe(b, [[0.062, 0.488], [0.092, 0.490], [0.098, 0.50], [0.092, 0.635], [0.084, 0.645], [0.0001, 0.645]], 22, m, S.frame);
    for (let k = 0; k < 10; k++) { const a = (k / 10) * Math.PI * 2, C = [[-0.024, 0.085], [0.024, 0.085], [0.017, 0.22], [0.024, 0.342], [-0.024, 0.342], [-0.017, 0.22]], c = Math.cos(a), q = Math.sin(a);
      prism(b, C, s * 0.535, s * 0.592, (p, r, t) => [p * c - r * q, p * q + r * c, t], S.frame, 40, true); }
  }
  cylZ(b, 0, 0, 0, 0.062, 1.62, S.iron, 18); lathe(b, [[0.063, -0.05], [0.09, -0.05], [0.09, 0.05], [0.063, 0.05]], 18, M(0, 0, -0.36, Math.PI / 2), S.iron);
}

/** 連接部の幌。外側と内側の両面を蛇腹にする */
export function buildBellows(b) {
  const n = 18, hx = X0 + 0.035, sect = rrect(-0.86, 0.86, 0.94, 3.10, [0.06, 0.06, 0.30, 0.30], 6);
  for (const [base, dir, st] of [[0, 1, S.canvas], [-0.14, -1, { ...S.canvas, id: 1 }]]) for (let k = 0; k < n; k++) {
    const xa = -hx + (2 * hx * k) / n, xb = -hx + (2 * hx * (k + 1)) / n, oa = base + (k % 2 ? 0.032 : -0.032), ob = base + (k % 2 ? -0.032 : 0.032), slope = (ob - oa) / (xb - xa);
    const v = (p, x, o, q) => b.vert(x, p[1] + p[3] * o, p[0] + p[2] * o, -slope * dir * 0.8, p[3] * dir, p[2] * dir, x + p[0] * 0.7, p[1], q);
    const ca = { ...st, ao: k % 2 ? 1 : 0.35 }, cb = { ...st, ao: k % 2 ? 0.35 : 1 };
    for (let j = 0; j < sect.length; j++) { const p = sect[j], q = sect[(j + 1) % sect.length]; b.quad(v(p, xa, oa, ca), v(q, xa, oa, ca), v(q, xb, ob, cb), v(p, xb, ob, cb)); }
  }
  // 渡り板
  box(b, 0, FL + 0.012, 0, 0.92, 0.014, 0.88, { ...S.steel, id: 1, ao: 0.4 }, 0.004);
}
/** つり革 1 本 (原点は横棒の中心) */
export function buildStrap(b) {
  const R = 0.052, y = -0.235, n = 16, pts = []; for (let k = 0; k <= n; k++) { const a = (k / n) * Math.PI * 2; pts.push([Math.cos(a) * R, y + Math.sin(a) * R, 0]); }
  tube(b, pts, 0.0085, S.strap, 6, false); box(b, 0, -0.085, 0, 0.028, 0.2, 0.006, S.band, 0.001); box(b, 0, 0.0, 0, 0.032, 0.045, 0.042, S.band, 0.008); box(b, 0, -0.178, 0, 0.034, 0.03, 0.014, S.strap, 0.004);
}
