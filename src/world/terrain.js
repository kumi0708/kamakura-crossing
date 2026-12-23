/**
 * 地形・擁壁・道路
 *
 * 地面を細かい格子で作り、通路の符号付き距離場 (corridorSD) の零線で三角形を切断する。
 * 切断線の両側は別々の高さ (道路面 / 宅地の地盤) を持つので、段差は必ず鉛直に切れ、
 * その切断線をそのまま擁壁として立ち上げる。交差点や隅切りも自動で閉じ、隙間が出ない。
 */
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Fn, float, vec2, vec3, positionWorld, smoothstep, mix, uniform, attribute, texture, step, max, min, abs, clamp, uv } from 'three/tsl';
import {
  corridorSD, corridorY, terraceY, beachY, groundY, seawallZ, railZ, r134Z, roadX, roadY, roadHalfWidth, westWalkWidth, SIDE_ROAD, SIDE_ROAD_HALF, R134_HALF_WIDTH, SEAWALK_WIDTH,
  sdHill, CROSSING, STAIRS, stairsY, PARK, STATION, lerpTable,
} from './layout.js';
import { vnoise } from '../materials/noise.js';
import { shoreWetness } from '../ocean/shore.js';

const axis = (parts) => { const out = []; for (const [a, b, d] of parts) { const n = Math.max(1, Math.round((b - a) / d)); for (let i = 0; i < n; i++) out.push(a + ((b - a) * i) / n); } out.push(parts.at(-1)[1]); return out; };
const isTrack = (x, z) => Math.abs(z - railZ(x)) < 2.25;

/** 線路の下だけ、道床が入るよう地形メッシュを掘り下げる (歩行判定の高さは変えない) */
const insideY = (x, z) => (isTrack(x, z) && Math.abs(x) < 445 ? -0.42 : corridorY(x, z));
const outsideY = (x, z) => (z > r134Z(x) ? beachY(x, z) : terraceY(x, z));

class Builder {
  constructor() { this.p = []; this.n = []; this.c = []; this.u = []; }
  tri(a, b, c, n, col = null, uvs = null) { for (const [i, v] of [a, b, c].entries()) { this.p.push(...v); this.n.push(...(Array.isArray(n[0]) ? n[i] : n)); if (col) this.c.push(...(Array.isArray(col[0]) ? col[i] : col)); if (uvs) this.u.push(...uvs[i]); } }
  geometry() { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3)); if (this.c.length) g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3)); if (this.u.length) g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2)); return g; }
}
const normalFrom = (f, x, z, e = 0.35) => { const a = f(x + e, z) - f(x - e, z), b = f(x, z + e) - f(x, z - e), l = Math.hypot(a, 2 * e, b); return [-a / l, (2 * e) / l, -b / l]; };

function buildGround() {
  const xs = axis([[-460, -200, 8], [-200, -80, 3], [-80, -34, 1.6], [-34, 34, 0.8], [34, 90, 1.6], [90, 200, 3], [200, 460, 8]]);
  const zs = axis([[-440, -200, 9], [-200, -110, 3], [-110, -56, 1.6], [-56, 26, 0.8], [26, 70, 2], [70, 190, 8]]);
  const inside = new Builder(), terrace = new Builder(), beach = new Builder(), cuts = [];
  const cache = new Map(), key = (i, j) => i * 10000 + j;
  const vert = (i, j) => { const k = key(i, j); let v = cache.get(k); if (!v) { const x = xs[i], z = zs[j]; v = { x, z, d: corridorSD(x, z) }; cache.set(k, v); } return v; };
  const cross = (a, b) => {
    // 二分法で零線を求め、壁の位置を滑らかにする
    let lo = 0, hi = 1; const sa = a.d <= 0;
    for (let k = 0; k < 12; k++) { const m = (lo + hi) / 2, d = corridorSD(a.x + (b.x - a.x) * m, a.z + (b.z - a.z) * m); if ((d <= 0) === sa) lo = m; else hi = m; }
    const t = (lo + hi) / 2; return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, d: 0 };
  };
  const put = (poly, isIn) => {
    const cx = poly.reduce((s, p) => s + p.x, 0) / poly.length, cz = poly.reduce((s, p) => s + p.z, 0) / poly.length;
    const sea = !isIn && cz > r134Z(cx), B = isIn ? inside : sea ? beach : terrace, f = isIn ? insideY : outsideY;
    const P = poly.map((p) => { let q = p; if (p.d === 0) { const s = 1e-3; q = { x: p.x + (cx - p.x) * s, z: p.z + (cz - p.z) * s }; } return [p.x, f(q.x, q.z), p.z]; });
    const N = poly.map((p) => (isIn ? [0, 1, 0] : normalFrom(f, p.x, p.z, sea ? 0.6 : 0.9)));
    if (isIn) for (let i = 0; i < N.length; i++) N[i] = normalFrom(corridorY, poly[i].x * 0.98 + cx * 0.02, poly[i].z * 0.98 + cz * 0.02, 0.12);
    for (let i = 1; i < P.length - 1; i++) B.tri(P[0], P[i], P[i + 1], [N[0], N[i], N[i + 1]]);
  };
  const clip = (tri) => {
    const inn = tri.filter((v) => v.d <= 0).length;
    if (inn === 3) return put(tri, true); if (inn === 0) return put(tri, false);
    const I = [], O = [], C = [];
    for (let k = 0; k < 3; k++) { const a = tri[k], b = tri[(k + 1) % 3]; (a.d <= 0 ? I : O).push(a); if ((a.d <= 0) !== (b.d <= 0)) { const c = cross(a, b); I.push(c); O.push(c); C.push(c); } }
    put(I, true); put(O, false); cuts.push(C);
  };
  for (let i = 0; i < xs.length - 1; i++) for (let j = 0; j < zs.length - 1; j++) {
    const a = vert(i, j), b = vert(i, j + 1), c = vert(i + 1, j + 1), d = vert(i + 1, j);
    if ((i + j) & 1) { clip([a, b, c]); clip([a, c, d]); } else { clip([a, b, d]); clip([b, c, d]); }
  }
  return { inside: inside.geometry(), terrace: terrace.geometry(), beach: beach.geometry(), cuts };
}

const grad = (x, z) => { const e = 0.05, a = corridorSD(x + e, z) - corridorSD(x - e, z), b = corridorSD(x, z + e) - corridorSD(x, z - e), l = Math.hypot(a, b) || 1; return [a / l, b / l]; };
const hash = (x, y, z) => { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); };
const vn3 = (x, y, z) => { const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), u = x - i, v = y - j, w = z - k, f = (t) => t * t * (3 - 2 * t), L = (a, b, t) => a + (b - a) * t, U = f(u), V = f(v), W = f(w); const h = (a, b, c) => hash(i + a, j + b, k + c); return L(L(L(h(0, 0, 0), h(1, 0, 0), U), L(h(0, 1, 0), h(1, 1, 0), U), V), L(L(h(0, 0, 1), h(1, 0, 1), U), L(h(0, 1, 1), h(1, 1, 1), U), V), W); };

/** 切断線から擁壁を立ち上げる。素材は場所で選ぶ */
function buildWalls(cuts) {
  const kinds = { rock: new Builder(), blockWall: new Builder(), concreteWall: new Builder(), curb: new Builder() };
  for (const [p, q] of cuts) {
    if (Math.hypot(p.x - q.x, p.z - q.z) < 1e-4) continue;
    const mx = (p.x + q.x) / 2, mz = (p.z + q.z) / 2, sea = mz > r134Z(mx);
    const info = [p, q].map((v) => { const g = grad(v.x, v.z), e = 0.02; const yi = corridorY(v.x - g[0] * e, v.z - g[1] * e), yo = sea ? beachY(v.x, v.z) : terraceY(v.x + g[0] * e, v.z + g[1] * e); return { ...v, g, yi, yo }; });
    const [a, b] = info, dy = (a.yo - a.yi + b.yo - b.yi) / 2, h = Math.abs(dy); if (h < 0.04) continue;
    const kind = sea ? 'concreteWall' : h < 0.7 ? 'curb' : mx > 2.5 && mz > -19 && mx < 9 ? 'rock' : mx > 9 && mz > -8 ? 'blockWall' : mx < roadX(mz) ? 'concreteWall' : 'blockWall';
    const B = kinds[kind], face = dy > 0 ? -1 : 1;            // 高い側へ土が控えるので、壁は低い側を向く
    const na = [a.g[0] * face, 0, a.g[1] * face], nb = [b.g[0] * face, 0, b.g[1] * face];
    const rows = kind === 'rock' ? 10 : 1, lo = (v) => Math.min(v.yi, v.yo) - 0.35, hi = (v) => Math.max(v.yi, v.yo) + (dy > 0 && kind !== 'curb' ? 0.12 : 0);
    const pt = (v, n, t) => { const y = lo(v) + (hi(v) - lo(v)) * t; if (kind !== 'rock') return [v.x, y, v.z]; const lean = (1 - t) * 0.42, bump = (vn3(v.x * 0.9, y * 0.8, v.z * 0.9) * 0.7 + vn3(v.x * 2.3, y * 2.1, v.z * 2.3) * 0.38 - 0.35) * Math.min(1, (1 - t) * 6 + 0.15); return [v.x + n[0] * (lean + bump * 0.55), y, v.z + n[2] * (lean + bump * 0.55)]; };
    // 面の表裏を法線に合わせる
    const ex = b.x - a.x, ez = b.z - a.z, flip = -ez * na[0] + ex * na[2] < 0;
    for (let r = 0; r < rows; r++) {
      const t0 = r / rows, t1 = (r + 1) / rows, A0 = pt(a, na, t0), A1 = pt(a, na, t1), B0 = pt(b, nb, t0), B1 = pt(b, nb, t1);
      const shade = (t, v) => { const g = 0.62 + 0.38 * Math.min(1, t * (hi(v) - lo(v)) * 0.55); return [g, g, g]; };
      const c = [shade(t0, a), shade(t0, b), shade(t1, b), shade(t1, a)];
      if (flip) { B.tri(A0, B1, B0, [na, nb, nb], [c[0], c[2], c[1]]); B.tri(A0, A1, B1, [na, na, nb], [c[0], c[3], c[2]]); }
      else { B.tri(A0, B0, B1, [na, nb, nb], [c[0], c[1], c[2]]); B.tri(A0, B1, A1, [na, nb, na], [c[0], c[2], c[3]]); }
    }
    // 天端の笠石
    if (kind !== 'rock' && kind !== 'curb') {
      const w = sea ? 0.45 : 0.32, out = sea ? -1 : 1, cap = kinds.curb, over = 0.05;
      const top = (v) => (sea ? Math.max(v.yi, v.yo) + 0.16 : hi(v) + 0.05);
      const F = (v, n, d, y) => [v.x + n[0] * d, y, v.z + n[2] * d];
      const af = F(a, na, over, top(a)), bf = F(b, nb, over, top(b)), ab = F(a, na, -w * out * (sea ? -1 : 1), top(a)), bb = F(b, nb, -w * out * (sea ? -1 : 1), top(b)), col = [1, 1, 1];
      const quad = (p0, p1, p2, p3, n) => { const u = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], v = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]]; const cr = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; const ok = cr[0] * n[0] + cr[1] * n[1] + cr[2] * n[2] > 0; if (ok) { cap.tri(p0, p1, p2, n, col); cap.tri(p0, p2, p3, n, col); } else { cap.tri(p0, p2, p1, n, col); cap.tri(p0, p3, p2, n, col); } };
      const dn = (p, d) => [p[0], p[1] - d, p[2]];
      quad(af, bf, bb, ab, [0, 1, 0]); quad(dn(af, 0.18), dn(bf, 0.18), bf, af, na); quad(dn(ab, 0.18), dn(bb, 0.18), bb, ab, na.map((v) => -v));
    }
  }
  return Object.fromEntries(Object.entries(kinds).map(([k, b]) => [k, b.geometry()]));
}

/** 中心線に沿う帯。pts: [{x,z,y,nx,nz}] , 左右のオフセットと持ち上げ量 */
function ribbon(samples, off0, off1, lift, { skirt = 0, cols = 1 } = {}) {
  const B = new Builder(); let run = 0;
  const P = (s, o, l) => { const x = s.x + s.nx * o, z = s.z + s.nz * o; return [x, (s.yAt ? s.yAt(x, z) : s.y) + l, z]; };
  for (let i = 0; i < samples.length - 1; i++) {
    const a = samples[i], b = samples[i + 1], len = Math.hypot(b.x - a.x, b.z - a.z), A = typeof off0 === 'function' ? [off0(a), off0(b)] : [off0, off0], C = typeof off1 === 'function' ? [off1(a), off1(b)] : [off1, off1];
    for (let k = 0; k < cols; k++) {
      const t0 = k / cols, t1 = (k + 1) / cols, m = (r, t) => r[0] + 0 * t;
      const oa0 = A[0] + (C[0] - A[0]) * t0, oa1 = A[0] + (C[0] - A[0]) * t1, ob0 = A[1] + (C[1] - A[1]) * t0, ob1 = A[1] + (C[1] - A[1]) * t1;
      const p0 = P(a, oa0, lift), p1 = P(a, oa1, lift), p2 = P(b, ob1, lift), p3 = P(b, ob0, lift);
      const up = (p1[2] - p0[2]) * (p2[0] - p0[0]) - (p1[0] - p0[0]) * (p2[2] - p0[2]) > 0, n = [0, 1, 0], U = [[oa0, run], [oa1, run], [ob1, run + len], [ob0, run + len]];
      if (up) { B.tri(p0, p1, p2, n, null, [U[0], U[1], U[2]]); B.tri(p0, p2, p3, n, null, [U[0], U[2], U[3]]); } else { B.tri(p0, p2, p1, n, null, [U[0], U[2], U[1]]); B.tri(p0, p3, p2, n, null, [U[0], U[3], U[2]]); }
    }
    if (skirt) for (const [o, s] of [[A, -1], [C, 1]]) {
      const p0 = P(a, o[0], lift), p3 = P(b, o[1], lift), d0 = [p0[0], p0[1] - skirt, p0[2]], d3 = [p3[0], p3[1] - skirt, p3[2]], sg = s * Math.sign(C[0] - A[0]), n = [a.nx * sg, 0, a.nz * sg];
      const cr = (d0[0] - p0[0]) * 0 + ((p3[1] - p0[1]) * (d0[2] - p0[2]) - (p3[2] - p0[2]) * (d0[1] - p0[1])) * n[0] + ((p3[0] - p0[0]) * (d0[1] - p0[1]) - (p3[1] - p0[1]) * (d0[0] - p0[0])) * n[2];
      const U = [[0, run], [skirt, run], [skirt, run + len], [0, run + len]];
      if (cr > 0) { B.tri(p0, p3, d0, n, null, [U[0], U[3], U[1]]); B.tri(p3, d3, d0, n, null, [U[3], U[2], U[1]]); } else { B.tri(p0, d0, p3, n, null, [U[0], U[1], U[3]]); B.tri(p3, d0, d3, n, null, [U[3], U[1], U[2]]); }
    }
    run += len;
  }
  return B.geometry();
}
const pathSamples = (f, a, b, step) => { const n = Math.ceil(Math.abs(b - a) / step), P = []; for (let i = 0; i <= n; i++) P.push(f(a + ((b - a) * i) / n)); return P.map((p, i) => { const q = P[Math.min(n, i + 1)], r = P[Math.max(0, i - 1)], dx = q.x - r.x, dz = q.z - r.z, l = Math.hypot(dx, dz) || 1; return { ...p, nx: dz / l, nz: -dx / l }; }); };

/** 路面に貼る四角形 (標示・補修跡) */
function patch(cx, cz, w, l, ang, lift, seg = 4, warp = 0) {
  const B = new Builder(), c = Math.cos(ang), s = Math.sin(ang);
  const P = (u, v) => { const wob = warp ? (hash(Math.round(u * 40), Math.round(v * 40), cx) - 0.5) * warp : 0; const a = (u - 0.5) * w + wob, b = (v - 0.5) * l + wob, x = cx + a * c - b * s, z = cz + a * s + b * c; return [x, groundY(x, z) + lift, z]; };
  for (let i = 0; i < seg; i++) for (let j = 0; j < seg; j++) { const u0 = i / seg, u1 = (i + 1) / seg, v0 = j / seg, v1 = (j + 1) / seg, a = P(u0, v0), b = P(u0, v1), d = P(u1, v1), e = P(u1, v0), n = [0, 1, 0]; B.tri(a, b, d, n, null, [[u0, 1 - v0], [u0, 1 - v1], [u1, 1 - v1]]); B.tri(a, d, e, n, null, [[u0, 1 - v0], [u1, 1 - v1], [u1, 1 - v0]]); }
  return B.geometry();
}

function markings() {
  const g = [], yel = [], L = 0.028;
  const line = (f, a, b, off, w, arr = g) => arr.push(ribbon(pathSamples(f, a, b, 2), off - w / 2, off + w / 2, L));
  const R = (x) => ({ x, z: r134Z(x), yAt: groundY }), H = (z) => ({ x: roadX(z), z, yAt: groundY });
  const nI = (x) => Math.abs(x) < 9;
  // 国道: 外側線、中央線 (交差点の前後は黄色実線、離れて白破線)
  for (const s of [-1, 1]) for (const [a, b] of [[-420, -8.5], [8.5, 420]]) line(R, a, b, s * 3.5, 0.15);
  for (const [a, b] of [[-46, -9], [9, 46]]) line(R, a, b, 0, 0.15, yel);
  for (let x = -420; x < 420; x += 10) if (Math.abs(x + 2.5) > 48) line(R, x, x + 5, 0, 0.15);
  // 停止線
  g.push(patch(-9.4, r134Z(-9.4) - 1.75, 0.45, 3.2, 0, L), patch(9.4, r134Z(9.4) + 1.75, 0.45, 3.2, 0, L));
  // 国道の横断歩道 (西側) と、坂下の横断歩道
  for (let i = 0; i < 9; i++) g.push(patch(-12.4, r134Z(-12.4) - 4 + i, 3.0, 0.48, 0, L, 2));
  for (let i = 0; i < 8; i++) g.push(patch(roadX(-9.2) - 3.65 + i * 1.04, -9.2, 0.5, 2.6, 0.02, L, 3));
  g.push(patch(roadX(-6.4) + 1.9, -6.4, 3.8, 0.42, 0, L));
  // 坂の外側線・中央線
  line(H, -13, -58, 3.55, 0.12); line(H, -13, -25.5, -3.55, 0.12); line(H, -62, -190, 2.75, 0.12); line(H, -56, -190, -2.75, 0.12);
  return { white: mergeGeometries(g), yellow: mergeGeometries(yel) };
}
function textAtlas(draw, w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.clearRect(0, 0, w, h); x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle'; draw(x); const t = new THREE.CanvasTexture(c); t.anisotropy = 8; return t; }

function markMaterial(mats, tint) {
  const m = mats.world('asphalt', { tint: 0xffffff, macro: 0.2 }).clone(); const s = mats.set('asphalt');
  const p = positionWorld.xz, wear = vnoise(p.mul(1.3)).mul(0.5).add(vnoise(p.mul(6)).mul(0.3)).add(texture(s.color, p.mul(0.31)).a.mul(0.45));
  m.colorNode = tint.mul(vnoise(p.mul(0.8)).mul(0.3).add(0.66)).mul(mix(float(0.8), float(1), texture(s.color, p.mul(0.31)).a)); m.roughnessNode = float(0.72); m.aoNode = null;
  m.opacityNode = smoothstep(0.98, 0.84, wear); m.alphaTest = 0.45; m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -2; m.name = 'mark';
  return m;
}

export async function create(ctx) {
  const { mats } = ctx, object = new THREE.Group(); object.name = 'terrain';
  const add = (geo, mat, { cast = false, receive = true, name = '' } = {}) => { const m = new THREE.Mesh(geo, mat); m.castShadow = cast; m.receiveShadow = receive; m.matrixAutoUpdate = false; m.name = name; object.add(m); return m; };
  const G = buildGround(), W = buildWalls(G.cuts);
  add(G.inside, mats.world('asphalt', { macro: 0.7, tint: 0xd8d6d2 }), { name: '通路' });
  const px = positionWorld.xz, big = vnoise(px.mul(0.045)).mul(0.6).add(vnoise(px.mul(0.19).add(7)).mul(0.4)); // 日当たりと刈り込みによる草の濃淡
  add(G.terrace, mats.world('soil', { macro: 0.8, tint: mix(vec3(0.52, 0.66, 0.50), vec3(1.05, 0.98, 0.80), smoothstep(0.28, 0.74, big)) }), { cast: true, name: '宅地' });
  add(G.beach, mats.world('sand', { macro: 0.55, wetNode: shoreWetness(positionWorld) }), { name: '砂浜' });
  add(W.rock, mats.world('rock', { macro: 0.6, vertexTint: true }), { cast: true, name: '岩壁' });
  add(W.blockWall, mats.world('blockWall', { macro: 0.7, vertexTint: true }), { cast: true, name: '間知積み' });
  add(W.concreteWall, mats.world('concreteWall', { macro: 0.7, vertexTint: true }), { cast: true, name: '擁壁' });
  add(W.curb, mats.world('concrete', { macro: 0.6, vertexTint: true, tint: 0xcfccc4 }), { cast: true, name: '笠石' });

  // 国道の舗装 (坂道より新しく黒い)、海側歩道、坂の歩道と側溝
  const R = (x) => ({ x, z: r134Z(x), yAt: groundY }), H = (z) => ({ x: roadX(z), z, yAt: groundY });
  add(ribbon(pathSamples(R, -440, 440, 2), -R134_HALF_WIDTH + 0.35, R134_HALF_WIDTH, 0.012, { cols: 6 }), mats.world('asphalt', { macro: 0.55, tint: 0x9c9da0, rough: 0.97 }), { name: '国道' });
  const conc = mats.world('concrete', { macro: 0.7, tint: 0xa9acab });
  const paved = [
    // 海側歩道 (階段の降り口まで連続)
    ribbon(pathSamples((x) => ({ x, z: r134Z(x) - 0, yAt: groundY }), -440, -14.6, 2), -(R134_HALF_WIDTH), -(R134_HALF_WIDTH + SEAWALK_WIDTH - 0.42), 0.14, { skirt: 0.2, cols: 2 }),
    ribbon(pathSamples(R, -10.2, 440, 2), -(R134_HALF_WIDTH), -(R134_HALF_WIDTH + SEAWALK_WIDTH - 0.42), 0.14, { skirt: 0.2, cols: 2 }),
    // 坂の西側歩道
    ribbon(pathSamples(H, -12.2, -190, 1.2), (s) => (roadHalfWidth(s.z) + 0.02), (s) => (roadHalfWidth(s.z) + westWalkWidth(s.z) - 0.02), 0.13, { skirt: 0.2, cols: 2 }),
    // 東縁の L 形側溝
    ribbon(pathSamples(H, -19.5, -27.5, 1), (s) => -(roadHalfWidth(s.z) + 0.5), (s) => -(roadHalfWidth(s.z) - 0.05), 0.018),
    ribbon(pathSamples(H, -47, -190, 1.5), (s) => -(roadHalfWidth(s.z) + 0.5), (s) => -(roadHalfWidth(s.z) - 0.05), 0.018),
  ];
  add(mergeGeometries(paved), conc, { name: '歩道' });
  // 滑り止めの輪が並ぶコンクリート舗装: 脇道と、坂の急な区間
  let sideStart = 0; while (sideStart < 4) { const i = Math.floor(sideStart), f = sideStart - i, a = SIDE_ROAD[i], b = SIDE_ROAD[i + 1]; if (sdHill(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f) > 0.1) break; sideStart += 0.02; } // 坂の路面へ食い込ませない
  const side = pathSamples((t) => { const n = SIDE_ROAD.length - 1, i = Math.min(n - 1, Math.floor(t)), f = t - i, a = SIDE_ROAD[i], b = SIDE_ROAD[i + 1]; return { x: a[0] + (b[0] - a[0]) * f, z: a[1] + (b[1] - a[1]) * f, yAt: groundY }; }, sideStart, 9, 0.05);
  add(mergeGeometries([ribbon(side, -SIDE_ROAD_HALF + 0.05, SIDE_ROAD_HALF - 0.05, 0.016, { cols: 6 }), ribbon(pathSamples(H, -52, -118, 1), (s) => -(roadHalfWidth(s.z) - 0.06), (s) => roadHalfWidth(s.z) - 0.02, 0.014, { cols: 6 })]), mats.world('ringConcrete', { macro: 0.7, tint: 0xd6d2c6 }), { name: '輪止め舗装' });
  // 舗装の継ぎ目と補修跡
  const patches = [[-2.6, -19, 2.2, 3.4, 0.1], [1.4, -14.4, 1.3, 2.1, -0.05], [-5.4, -33, 2.4, 4.6, 0.25], [0.7, 7.3, 3.2, 1.4, 0.02], [-26, 12.6, 6, 2.6, 0.02], [34, 8.3, 8, 2.8, -0.02], [-3.3, -27, 1.2, 5.5, 0.16]].map((p) => patch(...p, 0.010, 6, 0.06));
  add(mergeGeometries(patches), mats.world('asphalt', { macro: 0.5, tint: 0xb4b3b0 }), { name: '補修跡' });
  // 公園の土と芝
  const pk = new THREE.PlaneGeometry(PARK.x1 - PARK.x0 - 0.5, PARK.z1 - PARK.z0 - 0.5, 1, 1).rotateX(-Math.PI / 2).translate((PARK.x0 + PARK.x1) / 2, PARK.y + 0.02, (PARK.z0 + PARK.z1) / 2);
  add(pk, mats.world('soil', { macro: 0.9, scale: 0.8 }), { name: '公園' });

  const M = markings(), white = markMaterial(mats, vec3(0.74, 0.735, 0.70)), yellow = markMaterial(mats, vec3(0.70, 0.43, 0.05));
  add(M.white, white, { name: '白線' }); add(M.yellow, yellow, { name: '黄線' });
  // 路面文字と矢印
  const tex = textAtlas((c) => {
    c.save(); c.scale(1, 2.1); c.font = '900 118px "Hiragino Sans","Noto Sans JP",sans-serif'; ['止', 'ま', 'れ'].forEach((t, i) => c.fillText(t, 128, 62 + i * 118)); c.restore();
    c.save(); c.translate(384, 0); c.lineWidth = 26; c.strokeStyle = '#fff'; c.beginPath(); c.moveTo(0, 740); c.lineTo(0, 420); c.stroke();
    for (const s of [-1, 1]) { c.beginPath(); c.moveTo(0, 470); c.quadraticCurveTo(0, 300, s * 52, 250); c.stroke(); c.beginPath(); c.moveTo(s * 112, 190); c.lineTo(s * 88, 330); c.lineTo(s * 22, 215); c.fill(); }
    c.restore();
  }, 512, 768);
  const tm = markMaterial(mats, vec3(0.74, 0.735, 0.70)); tm.opacityNode = tm.opacityNode.mul(texture(tex, uv()).a);
  const half = (g, u0) => { const a = g.attributes.uv; for (let i = 0; i < a.count; i++) a.setX(i, u0 + a.getX(i) * 0.5); return g; };
  add(mergeGeometries([half(patch(roadX(-14.6) + 1.95, -14.6, 1.7, 5.0, Math.PI - 0.03, 0.03, 8), 0), half(patch(roadX(-22) + 1.7, -22, 1.5, 4.4, Math.PI - 0.08, 0.03, 8), 0.5)]), tm, { name: '路面文字' });

  // 砂浜への階段
  const st = [], n = 34, zc = seawallZ(16) + STAIRS.width / 2;
  for (let i = 0; i < n; i++) { const x0 = STAIRS.x0 + ((STAIRS.x1 - STAIRS.x0) * i) / n, w = (STAIRS.x1 - STAIRS.x0) / n, y = STAIRS.top + ((STAIRS.bottom - STAIRS.top) * i) / n, b = y - 1.1; st.push(new THREE.BoxGeometry(w + 0.004, y - b, STAIRS.width).translate(x0 + w / 2, (y + b) / 2, seawallZ(x0) + STAIRS.width / 2)); }
  st.push(new THREE.BoxGeometry(1.8, 1.4, STAIRS.width).translate(STAIRS.x0 - 0.9, -0.7, seawallZ(STAIRS.x0) + STAIRS.width / 2));
  for (const x of [11, 14.5, 18]) st.push(new THREE.BoxGeometry(0.5, 9, STAIRS.width - 0.3).translate(x, stairsY(x, seawallZ(x) + 1) - 5.4, seawallZ(x) + STAIRS.width / 2));
  add(mergeGeometries(st.map((g) => g.toNonIndexed())), mats.world('concrete', { macro: 0.7, tint: 0xbdb8ab }), { cast: true, name: '階段' });
  // 波打ち際の岩と消波の痕跡
  const rocks = [], rnd = (i, k) => hash(i, k, 3.3);
  for (let i = 0; i < 46; i++) { const x = -190 + rnd(i, 1) * 380, near = rnd(i, 2) < 0.7, z = near ? seawallZ(x) + 0.6 + rnd(i, 3) * 2.4 : 48 + rnd(i, 3) * 20, s = 0.25 + rnd(i, 4) ** 3 * 1.3; if (near && x > 6 && x < 26) continue; const g = new THREE.IcosahedronGeometry(s, 3), a = g.attributes.position; for (let k = 0; k < a.count; k++) { const X = a.getX(k), Y = a.getY(k), Z = a.getZ(k), f = 0.72 + vn3(X * 1.6 / s + i * 9, Y * 1.6 / s, Z * 1.6 / s) * 0.55; a.setXYZ(k, X * f * 1.25, Y * f * 0.72, Z * f); } g.computeVertexNormals(); const col = new Float32Array(a.count * 3).fill(0.8); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.rotateY(rnd(i, 5) * 6).translate(x, beachY(x, z) + s * 0.12, z); g.deleteAttribute('uv'); rocks.push(g.index ? g.toNonIndexed() : g); }
  add(mergeGeometries(rocks), mats.world('rock', { macro: 0.6, vertexTint: true, scale: 0.4 }), { cast: true, name: '磯' });
  return { object };
}
