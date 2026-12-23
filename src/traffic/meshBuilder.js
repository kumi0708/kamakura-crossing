/**
 * 自動車用の軽量メッシュビルダー
 *
 * 位置・法線・色・表面属性 surf(粗さ, 金属度, 塗装マスク, 発光番号) を 1 つの
 * ジオメトリへ積み上げる。素材の違いを頂点属性に逃がすことで、1 車種 1 描画に収める。
 */
import { BufferGeometry, Float32BufferAttribute, ShapeUtils, Vector2, Vector3, Matrix3 } from 'three/webgpu';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** 表面の種類。glow: 0 なし / 1 前照灯 / 2 尾灯 / 3 方向指示 / 4 車内灯 */
export const style = (color, rough = 0.6, metal = 0, paint = 0, glow = 0) => ({ color, rough, metal, paint, glow });

export class MeshBuilder {
  constructor() { this.pos = []; this.nor = []; this.col = []; this.srf = []; this.idx = []; this.tf = null; this.nm = new Matrix3(); }

  /** 行列 m を適用した状態で fn を実行する */
  within(m, fn) { const old = this.tf, on = this.nm.clone(); this.tf = m; this.nm.getNormalMatrix(m); fn(); this.tf = old; this.nm.copy(on); }

  vert(p, n, s) {
    if (this.tf) {
      const v = new Vector3(...p).applyMatrix4(this.tf), w = new Vector3(...n).applyMatrix3(this.nm).normalize();
      p = [v.x, v.y, v.z]; n = [w.x, w.y, w.z];
    }
    this.pos.push(...p); this.nor.push(...n); this.col.push(...s.color); this.srf.push(s.rough, s.metal, s.paint, s.glow);
    return this.pos.length / 3 - 1;
  }

  /** 滑らかな格子面。out は「外側」の向き。bend を渡すと法線を直接指定できる */
  grid(nu, nv, f, s, out, bend = null) {
    const P = [], N = [], T = [];
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { P.push(f(i / nu, j / nv, i, j)); N.push([0, 0, 0]); }
    let sum = 0;
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 2, d = a + nu + 1;
      for (const t of [[a, b, c], [a, c, d]]) {
        const n = cross(sub(P[t[1]], P[t[0]]), sub(P[t[2]], P[t[0]]));
        if (Math.hypot(...n) < 1e-9) continue;
        sum += dot(n, out); T.push(t);
        for (const k of t) for (let q = 0; q < 3; q++) N[k][q] += n[q];
      }
    }
    const sg = sum < 0 ? -1 : 1, base = this.pos.length / 3;
    P.forEach((p, k) => { const n = norm([N[k][0] * sg, N[k][1] * sg, N[k][2] * sg]); this.vert(p, bend ? norm(bend(n, k % (nu + 1) / nu, Math.floor(k / (nu + 1)) / nv)) : n, s); });
    for (const t of T) sg > 0 ? this.idx.push(base + t[0], base + t[1], base + t[2]) : this.idx.push(base + t[0], base + t[2], base + t[1]);
  }

  /** 平らな四角形 */
  quad(a, b, c, d, s, out) { const q = [a, b, d, c]; this.grid(1, 1, (u, v, i, j) => q[j * 2 + i], s, out); }

  /** 穴あき多角形を map(u,v)→xyz で貼る */
  poly(outer, holes, map, s, out) {
    const tris = ShapeUtils.triangulateShape(outer.map((p) => new Vector2(...p)), holes.map((h) => h.map((p) => new Vector2(...p))));
    const P = [...outer, ...holes.flat()].map((p) => map(...p));
    let n = [0, 0, 0];
    for (const t of tris) { const c = cross(sub(P[t[1]], P[t[0]]), sub(P[t[2]], P[t[0]])), k = dot(c, out) < 0 ? -1 : 1; n = [n[0] + c[0] * k, n[1] + c[1] * k, n[2] + c[2] * k]; }
    n = norm(n);
    const base = this.pos.length / 3;
    for (const p of P) this.vert(p, n, s);
    for (const t of tris) { const c = cross(sub(P[t[1]], P[t[0]]), sub(P[t[2]], P[t[0]])); dot(c, n) >= 0 ? this.idx.push(base + t[0], base + t[1], base + t[2]) : this.idx.push(base + t[0], base + t[2], base + t[1]); }
  }

  /** 同じ点数の 2 つの輪郭の間を埋める (窓ゴムなど) */
  ring(outer, inner, map, s, out) { const n = outer.length; this.grid(n, 1, (u, v, i, j) => map(...(j ? inner : outer)[i % n]), s, out, () => out); }

  /** 角を落とした直方体。面法線を共有して角が丸く見えるようにする */
  box(cx, cy, cz, sx, sy, sz, s, ch = 0.012) {
    const h = [sx / 2, sy / 2, sz / 2], c = Math.min(ch, h[0] * 0.95, h[1] * 0.95, h[2] * 0.95), id = {};
    const key = (ax, x, y, z) => `${ax}${x}${y}${z}`;
    for (let ax = 0; ax < 3; ax++) for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) {
      const g = [x, y, z], p = g.map((q, k) => q * (k === ax ? h[k] : h[k] - c)), n = [0, 0, 0]; n[ax] = g[ax];
      id[key(ax, x, y, z)] = [this.vert([cx + p[0], cy + p[1], cz + p[2]], n, s), [p[0], p[1], p[2]]];
    }
    const tri = (a, b, d) => { const n = cross(sub(b[1], a[1]), sub(d[1], a[1])), m = [a[1][0] + b[1][0] + d[1][0], a[1][1] + b[1][1] + d[1][1], a[1][2] + b[1][2] + d[1][2]]; dot(n, m) >= 0 ? this.idx.push(a[0], b[0], d[0]) : this.idx.push(a[0], d[0], b[0]); };
    const S = [-1, 1];
    for (let ax = 0; ax < 3; ax++) {
      const g = (o, a, b) => { const v = [0, 0, 0]; v[ax] = o; v[(ax + 1) % 3] = a; v[(ax + 2) % 3] = b; return v; };
      for (const o of S) { const q = [g(o, -1, -1), g(o, 1, -1), g(o, 1, 1), g(o, -1, 1)].map((v) => id[key(ax, ...v)]); tri(q[0], q[1], q[2]); tri(q[0], q[2], q[3]); }
      // ax に平行な 4 本の稜線
      const b1 = (ax + 1) % 3, b2 = (ax + 2) % 3;
      for (const a of S) for (const b of S) { const p = id[key(b1, ...g(-1, a, b))], q = id[key(b1, ...g(1, a, b))], r = id[key(b2, ...g(1, a, b))], t = id[key(b2, ...g(-1, a, b))]; tri(p, q, r); tri(p, r, t); }
    }
    for (const x of S) for (const y of S) for (const z of S) tri(id[key(0, x, y, z)], id[key(1, x, y, z)], id[key(2, x, y, z)]);
  }

  /** p0→p1 の円柱 */
  cyl(p0, p1, r0, seg, s, r1 = r0, caps = true) {
    const ax = norm(sub(p1, p0)), a = norm(cross(ax, Math.abs(ax[1]) > 0.8 ? [1, 0, 0] : [0, 1, 0])), b = cross(ax, a);
    const at = (p, r, t) => p.map((q, k) => q + r * (a[k] * Math.cos(t) + b[k] * Math.sin(t)));
    const base = this.pos.length / 3;
    for (let i = 0; i <= seg; i++) { const t = (i / seg) * Math.PI * 2, n = a.map((q, k) => q * Math.cos(t) + b[k] * Math.sin(t)); this.vert(at(p0, r0, t), n, s); this.vert(at(p1, r1, t), n, s); }
    for (let i = 0; i < seg; i++) { const k = base + i * 2; this.idx.push(k, k + 2, k + 3, k, k + 3, k + 1); }
    if (caps) for (const [p, r, n, f] of [[p0, r0, ax.map((q) => -q), 1], [p1, r1, ax, 0]]) {
      const c = this.vert(p, n, s); for (let i = 0; i <= seg; i++) this.vert(at(p, r, (i / seg) * Math.PI * 2), n, s);
      for (let i = 0; i < seg; i++) f ? this.idx.push(c, c + i + 2, c + i + 1) : this.idx.push(c, c + i + 1, c + i + 2);
    }
  }

  /** 楕円体 (乗員の頭など) */
  ball(c, r, s, nu = 10, nv = 7) { this.grid(nu, nv, (u, v) => { const t = u * Math.PI * 2, p = (v - 0.5) * Math.PI; return [c[0] + r[0] * Math.cos(p) * Math.cos(t), c[1] + r[1] * Math.sin(p), c[2] + r[2] * Math.cos(p) * Math.sin(t)]; }, s, [0, 0, 0], null); this._fixBall(c, (nu + 1) * (nv + 1)); }
  _fixBall(c, count) {
    // 閉曲面は「外側」の合計が 0 になるため、中心からの向きで巻き順と法線を直す
    const n = this.pos.length / 3, from = n - count;
    if (this.tf) { const v = new Vector3(...c).applyMatrix4(this.tf); c = [v.x, v.y, v.z]; }
    for (let k = from; k < n; k++) { const d = norm(sub(this.pos.slice(k * 3, k * 3 + 3), c)); for (let q = 0; q < 3; q++) this.nor[k * 3 + q] = d[q]; }
    for (let i = this.idx.length - 3; i >= 0 && this.idx[i] >= from; i -= 3) {
      const [a, b, d] = [0, 1, 2].map((q) => this.pos.slice(this.idx[i + q] * 3, this.idx[i + q] * 3 + 3));
      if (dot(cross(sub(b, a), sub(d, a)), sub(a, c)) < 0) { const t = this.idx[i + 1]; this.idx[i + 1] = this.idx[i + 2]; this.idx[i + 2] = t; }
    }
  }

  build() {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new Float32BufferAttribute(this.col, 3));
    g.setAttribute('surf', new Float32BufferAttribute(this.srf, 4));
    g.setIndex(this.idx);
    return g;
  }
}

/** 多角形の辺を内側へ d だけ寄せる (負なら外側) */
export function insetPoly(pts, d) {
  const n = pts.length;
  let area = 0; for (let i = 0; i < n; i++) { const a = pts[i], b = pts[(i + 1) % n]; area += a[0] * b[1] - b[0] * a[1]; }
  const sg = area > 0 ? 1 : -1;
  return pts.map((p, i) => {
    const a = pts[(i + n - 1) % n], b = pts[(i + 1) % n];
    const e0 = norm([p[0] - a[0], p[1] - a[1], 0]), e1 = norm([b[0] - p[0], b[1] - p[1], 0]);
    const n0 = [-e0[1] * sg, e0[0] * sg], n1 = [-e1[1] * sg, e1[0] * sg], k = d / Math.max(0.25, 1 + n0[0] * n1[0] + n0[1] * n1[1]);
    return [p[0] + (n0[0] + n1[0]) * k, p[1] + (n0[1] + n1[1]) * k];
  });
}

/** 角を 2 次曲線で丸める。点数は常に 角数×(seg+1) */
export function roundPoly(pts, r, seg = 3) {
  const n = pts.length, out = [];
  pts.forEach((p, i) => {
    const a = pts[(i + n - 1) % n], b = pts[(i + 1) % n], la = Math.hypot(a[0] - p[0], a[1] - p[1]), lb = Math.hypot(b[0] - p[0], b[1] - p[1]);
    const ra = Math.min(r, la * 0.45) / la, rb = Math.min(r, lb * 0.45) / lb;
    const s = [p[0] + (a[0] - p[0]) * ra, p[1] + (a[1] - p[1]) * ra], e = [p[0] + (b[0] - p[0]) * rb, p[1] + (b[1] - p[1]) * rb];
    for (let k = 0; k <= seg; k++) { const t = k / seg, u = 1 - t; out.push([u * u * s[0] + 2 * u * t * p[0] + t * t * e[0], u * u * s[1] + 2 * u * t * p[1] + t * t * e[1]]); }
  });
  return out;
}
