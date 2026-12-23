/**
 * 自動車 4 種の形状 (すべて独自の意匠。実在車の車名・社章・外形は写さない)
 *
 * 車体座標: +X 前, +Y 上, +Z 右 (運転席側)。原点は全長の中央・路面の高さ。
 * 各車種は { body, glass, L, W, H, wheels, plates, lamps } を返す。
 */
import { Matrix4 } from 'three/webgpu';
import { MeshBuilder, style, insetPoly, roundPoly } from './meshBuilder.js';

// ───────── 表面の種類 ─────────
const PAINT = style([1, 1, 1], 0.26, 0, 1);
const PAINT_LOW = style([0.8, 0.8, 0.8], 0.42, 0, 1);
const RUBBER = style([0.016, 0.016, 0.017], 0.72);
const PLASTIC = style([0.035, 0.035, 0.037], 0.58);
const DARK = style([0.007, 0.007, 0.008], 0.95);
const SEAM = style([0.012, 0.012, 0.012], 0.9);
const CHROME = style([0.62, 0.63, 0.64], 0.2, 1);
const STEEL = style([0.3, 0.3, 0.3], 0.45, 0.8);
const INTERIOR = style([0.045, 0.04, 0.036], 0.85);
const SEAT = style([0.12, 0.09, 0.066], 0.9);
const SEAT_GREY = style([0.1, 0.105, 0.115], 0.9);
const HEAD_LENS = style([0.62, 0.65, 0.66], 0.1, 0.35, 0, 1);
const TAIL_LENS = style([0.3, 0.012, 0.01], 0.16, 0, 0, 2);
const TURN_LENS = style([0.62, 0.2, 0.02], 0.18, 0, 0, 3);
const BACK_LENS = style([0.55, 0.55, 0.53], 0.18);
const CEILING_LAMP = style([0.7, 0.68, 0.6], 0.5, 0, 0, 4);
const GLASS = style([1, 1, 1], 0.05);
const SKIN = style([0.42, 0.26, 0.18], 0.7);
const HAIR = style([0.02, 0.017, 0.015], 0.75);
const flat = (c, r = 0.8) => style(c, r);
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const table = (T, x) => { if (x <= T[0][0]) return T[0][1]; for (let i = 1; i < T.length; i++) if (x <= T[i][0]) return T[i - 1][1] + (T[i][1] - T[i - 1][1]) * (x - T[i - 1][0]) / (T[i][0] - T[i - 1][0]); return T[T.length - 1][1]; };

/**
 * 下半身 (フェンダー・ボンネット・トランク)。
 * 半幅を W(x,y) の関数として持ち、側面・ホイールアーチ・角の丸みをすべてそこから作る。
 */
function lowerBody(b, o) {
  const { x0, x1, hw, sill, top, arches, floor, rc = 0.05, re = 0.1, rakeF = 0.05, rakeR = 0.03, shoulder = 0.64, low = 0.055, up = 0.04, plan = 0.045, paint = PAINT } = o;
  const mid = (x0 + x1) / 2, half = (x1 - x0) / 2;
  const W = (x, y) => {
    const dl = Math.max(0, shoulder - y) / (shoulder - sill), du = Math.max(0, y - shoulder) / 0.3, e = Math.abs((x - mid) / half), q = Math.max(0, Math.abs(x - mid) - (half - re));
    return hw - low * dl * dl - up * du * du - plan * e ** 4 - (q > 0 ? re - Math.sqrt(Math.max(0, re * re - q * q)) : 0);
  };
  const shift = (x, y) => x - smooth(x1 - 0.5, x1, x) * (y - sill) * rakeF + (1 - smooth(x0, x0 + 0.5, x)) * (y - sill) * rakeR;
  const yBot = (x) => arches.reduce((m, a) => { const d = x - a.x; return Math.abs(d) < a.R ? Math.max(m, a.y + Math.sqrt(a.R * a.R - d * d)) : m; }, sill);
  // 断面を置く位置: 端の丸み・アーチ・上面の折れ点に集める
  const st = new Set([floor[0], floor[1], ...top.map((p) => p[0])]);
  for (const a of [0, 0.38, 0.71, 0.92, 1]) { st.add(x1 - re + re * a); st.add(x0 + re - re * a); }
  for (const a of arches) { const t0 = Math.asin(Math.min(1, Math.max(-1, (sill - a.y) / a.R))); for (let i = 0; i <= 14; i++) st.add(a.x + a.R * Math.cos(t0 + (Math.PI - 2 * t0) * i / 14)); }
  for (let x = x0 + 0.3; x < x1; x += 0.3) st.add(x);
  const xs = [...st].filter((x) => x >= x0 && x <= x1).sort((a, c) => a - c).filter((x, i, A) => i === 0 || x - A[i - 1] > 0.004);
  const rows = [0, 0.1, 0.28, 0.48, 0.68, 0.86, 1], arc = [0.4, 0.8, 1.2, Math.PI / 2], tops = [0.72, 0.36, 0];
  const section = (x) => {
    const yt = table(top, x), y0 = yBot(x), out = [];
    for (const r of rows) { const y = y0 + (yt - rc - y0) * r; out.push([shift(x, y), y, W(x, y)]); }
    const w = W(x, yt - rc);
    for (const a of arc) { const y = yt - rc + rc * Math.sin(a); out.push([shift(x, y), y, w - rc + rc * Math.cos(a)]); }
    for (const k of tops) out.push([shift(x, yt), yt + 0.022 * (1 - k * k), (w - rc) * k]);
    return out;
  };
  const S = xs.map(section), nSide = rows.length + arc.length - 1, nx = xs.length - 1;
  for (const sg of [1, -1]) {
    const m = (p) => [p[0], p[1], p[2] * sg];
    b.grid(nx, nSide, (u, v, i, j) => m(S[i][j]), paint, [0, 0.15, sg]);
    // 上面はボンネット / 車室の床 / トランクに分ける
    for (const [a, c, s] of [[x0, floor[0], paint], [floor[0], floor[1], INTERIOR], [floor[1], x1, paint]]) {
      const ia = xs.findIndex((x) => x >= a - 0.003), ib = xs.findLastIndex((x) => x <= c + 0.003);
      if (ib > ia) b.grid(ib - ia, tops.length, (u, v, i, j) => m(S[ia + i][nSide + j]), s, [0, 1, 0]);
    }
    // ホイールハウスの内側と床下
    const inner = hw - 0.3;
    b.grid(nx, 1, (u, v, i, j) => [xs[i], S[i][0][1], (j ? inner : S[i][0][2] - 0.002) * sg], DARK, [0, -1, 0]);
    b.grid(nx, 1, (u, v, i, j) => [xs[i], j ? S[i][0][1] : sill, inner * sg], DARK, [0, 0, sg]);
    // アーチの縁 (薄い折り返し)
    for (const a of arches) {
      const t0 = Math.asin((sill - a.y) / a.R);
      b.grid(14, 1, (u, v) => { const t = t0 + (Math.PI - 2 * t0) * u, R = a.R + v * 0.022, x = a.x + R * Math.cos(t), y = Math.max(sill, a.y + R * Math.sin(t)); return [shift(x, y), y, (W(x, y) + 0.004 * (1 - v)) * sg]; }, PAINT_LOW, [0, 0, sg]);
    }
  }
  b.quad([x0 + 0.1, sill, -hw + 0.3], [x1 - 0.1, sill, -hw + 0.3], [x1 - 0.1, sill, hw - 0.3], [x0 + 0.1, sill, hw - 0.3], DARK, [0, -1, 0]);
  for (const [i, dx] of [[nx, 1], [0, -1]]) b.grid(1, S[i].length - 1, (u, v, k, j) => [S[i][j][0], S[i][j][1], S[i][j][2] * (k ? 1 : -1)], paint, [dx, 0, 0]);
  // 面から proud だけ浮かせた点。端の丸みでは法線に沿って回り込む
  const at = (x, y, sg = 1, proud = 0) => { const e = 0.004, k = Math.max(-12, Math.min(12, (W(Math.max(x0, x - e), y) - W(Math.min(x1, x + e), y)) / (2 * e))), l = Math.hypot(k, 1); return [shift(x, y) + proud * k / l, y, (W(x, y) + proud / l) * sg]; };
  return { W, shift, at, sill, ends: [x0, x1, re], frontX: (y) => shift(x1, y), rearX: (y) => shift(x0, y) };
}

/** 側面に沿う帯 (モール・塗り分け) */
function sideStrip(b, B, xa, xb, y0, y1, proud, s) {
  const [x0, x1, re] = B.ends, st = new Set([xa, xb]), m = Math.max(2, Math.ceil(Math.abs(xb - xa) / 0.18));
  for (let i = 0; i <= m; i++) st.add(xa + (xb - xa) * i / m);
  for (const a of [0, 0.38, 0.71, 0.92, 0.985, 1]) { st.add(x1 - re + re * a); st.add(x0 + re - re * a); }
  const xs = [...st].filter((x) => x >= xa && x <= xb).sort((a, c) => a - c), n = xs.length - 1;
  for (const sg of [1, -1]) b.grid(n, 3, (u, v, i, j) => { const y = y0 + (y1 - y0) * [0, 0.2, 0.8, 1][j]; return B.at(xs[i], y, sg, j % 3 === 0 ? 0.0005 : proud); }, s, [0, 0, sg]);
}
/** ドアの合わせ目。側面上の折れ線を細い帯にする */
function seam(b, at, pts, w = 0.0045) {
  for (const sg of [1, -1]) for (let i = 0; i < pts.length - 1; i++) {
    const [p, q] = [pts[i], pts[i + 1]], l = Math.hypot(q[0] - p[0], q[1] - p[1]), nx = -(q[1] - p[1]) / l * w, ny = (q[0] - p[0]) / l * w, n = Math.max(1, Math.ceil(l / 0.12));
    b.grid(n, 1, (u, v) => { const k = v * 2 - 1; return at(p[0] + (q[0] - p[0]) * u + nx * k, p[1] + (q[1] - p[1]) * u + ny * k, sg, 0.0018); }, SEAM, [0, 0, sg]);
  }
}

/** 上半身 (柱・屋根・窓)。窓は 4 点で指定する */
function cabin(b, g, o) {
  const { yb, yr, fb, ft, rt, rb, wb, wt, wins, roof = PAINT, crown = 0.045, frontInset = [0.06, 0.05, 0.06], rear = true, rearInset = frontInset, pillar = PAINT, rail = PLASTIC } = o;
  const H = yr - yb, zAt = (y) => wb + (wt - wb) * (y - yb) / H;
  const pane = (corners, map, out, bendAxis) => {
    const [a, c, d, e] = corners, f = (u, v) => { const p = [a[0] + (c[0] - a[0]) * u, a[1] + (c[1] - a[1]) * u], q = [e[0] + (d[0] - e[0]) * u, e[1] + (d[1] - e[1]) * u]; return map(p[0] + (q[0] - p[0]) * v, p[1] + (q[1] - p[1]) * v, -0.012); };
    // 板ガラスのわずかな丸みを法線にだけ与え、空と海の映り込みを湾曲させる
    g.grid(4, 3, f, GLASS, out, (n, u, v) => { const k = (u - 0.5) * 0.16, m = (v - 0.5) * 0.12; return bendAxis === 'x' ? [n[0] + k * Math.sign(c[0] - a[0]), n[1] + m, n[2]] : [n[0], n[1] + m, n[2] + k * Math.sign(c[0] - a[0])]; });
  };
  const seal = (corners, map, out) => b.ring(roundPoly(insetPoly(corners, -0.006), 0.045), roundPoly(insetPoly(corners, 0.017), 0.035), (u, v) => map(u, v, 0.0035), RUBBER, out);
  for (const sg of [1, -1]) {
    const map = (x, y, d = 0) => [x, y, (zAt(y) + d) * sg], out = [0, (wb - wt) / H, sg];
    b.poly([[rb, yb], [fb, yb], [ft, yr], [rt, yr]], wins.map((w) => roundPoly(w, 0.04)), map, pillar, out);
    for (const w of wins) { seal(w, map, out); pane(w, map, out, 'x'); }
    b.box((ft + rt) / 2, yr + 0.002, (wt + 0.004) * sg, ft - rt - 0.02, 0.02, 0.022, rail, 0.006);
  }
  const ends = [[fb, ft, 1, frontInset]]; if (rear) ends.push([rb, rt, -1, rearInset]);
  for (const [xb, xt, dx, [si, bo, to]] of ends) {
    const map = (z, y, d = 0) => [xb + (xt - xb) * (y - yb) / H + d * dx, y, z], out = [dx, dx * (xb - xt) / H, 0];
    const w0 = zAt(yb + bo) - si, w1 = zAt(yr - to) - si, win = [[-w0, yb + bo], [w0, yb + bo], [w1, yr - to], [-w1, yr - to]];
    b.poly([[-wb, yb], [wb, yb], [wt, yr], [-wt, yr]], [roundPoly(win, 0.05)], map, pillar, out);
    seal(win, map, out); pane(win, map, out, 'z');
  }
  if (!rear) b.quad([rb, yb, -wb], [rb, yb, wb], [rt, yr, wt], [rt, yr, -wt], pillar, [-1, 0, 0]);
  const T = (t) => { const a = 2 * t - 1; return Math.sign(a) * (1 - (1 - Math.abs(a)) ** 1.9); };
  b.grid(12, 10, (u, v) => { const a = T(u), c = T(v); return [(ft + rt) / 2 + (ft - rt) / 2 * a, yr + crown * (1 - Math.abs(a) ** 6) * (1 - Math.abs(c) ** 5), wt * c]; }, roof, [0, 1, 0]);
  b.quad([rt, yr - 0.02, -wt + 0.02], [ft, yr - 0.02, -wt + 0.02], [ft, yr - 0.02, wt - 0.02], [rt, yr - 0.02, wt - 0.02], flat([0.2, 0.19, 0.17], 0.95), [0, -1, 0]);
  return { zAt, at: (x, y, sg = 1, d = 0) => [x, y, (zAt(y) + d) * sg] };
}

function seat(b, x, y, z, s, w = 0.5, h = 0.56) {
  b.box(x + 0.12, y - 0.02, z, 0.5, 0.14, w, s, 0.04);
  b.within(new Matrix4().makeTranslation(x - 0.14, y + 0.02, z).multiply(new Matrix4().makeRotationZ(0.2)), () => { b.box(0, h / 2, 0, 0.12, h, w, s, 0.04); b.box(0, h + 0.09, 0, 0.09, 0.15, w * 0.5, s, 0.03); });
}
/** 簡略な乗員。顔立ちは作らず、窓越しの人影として読める程度にとどめる */
function person(b, x, y, z, shirt, drive = false) {
  b.ball([x - 0.02, y + 0.27, z], [0.14, 0.29, 0.2], shirt); b.ball([x + 0.03, y + 0.66, z], [0.098, 0.125, 0.08], SKIN); b.ball([x + 0.008, y + 0.7, z], [0.108, 0.112, 0.09], HAIR);
  if (drive) for (const s of [-1, 1]) { b.cyl([x, y + 0.42, z + 0.19 * s], [x + 0.22, y + 0.2, z + 0.23 * s], 0.045, 6, shirt); b.cyl([x + 0.22, y + 0.2, z + 0.23 * s], [x + 0.44, y + 0.3, z + 0.14 * s], 0.035, 6, SKIN); }
}
/** 畳んだ網や布の山 (しわのある低い半球) */
function heap(b, c, r, s, ph) {
  b.grid(26, 9, (u, v) => { const t = u * 6.28318, p = v * Math.PI / 2, w = 1 + 0.09 * Math.sin(t * 3 + ph + v * 5) + 0.06 * Math.sin(t * 7 - ph * 2 + v * 9) + 0.04 * Math.sin(t * 11 + v * 17 + ph); return [c[0] + r[0] * Math.cos(p) * Math.cos(t) * w, c[1] + r[1] * Math.sin(p) * (0.9 + 0.1 * w) * (1 - 0.13 * Math.sin(t * 2 + ph) * Math.cos(p)), c[2] + r[2] * Math.cos(p) * Math.sin(t) * w]; }, s, [0, 1, 0]);
}
function steering(b, x, y, z, r = 0.18) {
  b.within(new Matrix4().makeTranslation(x, y, z).multiply(new Matrix4().makeRotationZ(-1.1)), () => {
    const n = 14; for (let i = 0; i < n; i++) { const a = i / n * 6.2832, c = (i + 1) / n * 6.2832; b.cyl([r * Math.cos(a), 0, r * Math.sin(a)], [r * Math.cos(c), 0, r * Math.sin(c)], 0.012, 5, PLASTIC, 0.012, false); }
    b.box(0, -0.01, 0, 0.07, 0.03, r * 1.9, PLASTIC, 0.01); b.cyl([0, 0, 0], [0, -0.3, 0], 0.02, 6, PLASTIC);
  });
}
const bumper = (b, x, y, w, d, h, s, dir) => { b.box(x, y, 0, d, h, w, s, 0.03); for (const sg of [1, -1]) b.box(x - dir * 0.17, y, (w / 2 - 0.012) * sg, 0.36, h * 0.94, 0.05, s, 0.018); };
const wiper = (b, x, y, z, len, lean) => b.within(new Matrix4().makeTranslation(x, y, z).multiply(new Matrix4().makeRotationZ(lean)), () => { b.box(0.014, 0.02, -len / 2, 0.01, 0.014, len, RUBBER, 0.004); b.cyl([0.012, 0, 0], [0.012, 0.02, -len * 0.55], 0.006, 5, PLASTIC); });

// ───────── 1. 角ばったセダン ─────────
function sedan() {
  const b = new MeshBuilder(), g = new MeshBuilder(), r = 0.3;
  const wheels = [{ x: 1.32, z: 0.7 }, { x: -1.24, z: 0.7 }];
  const B = lowerBody(b, { x0: -2.18, x1: 2.18, hw: 0.835, sill: 0.21, floor: [-1.22, 0.86], arches: wheels.map((w) => ({ x: w.x, y: r, R: 0.365 })), rakeF: 0.1, rakeR: 0.06,
    top: [[-2.18, 0.84], [-2.0, 0.875], [-1.3, 0.9], [0.9, 0.885], [1.6, 0.845], [2.05, 0.79], [2.18, 0.755]] });
  const C = cabin(b, g, { yb: 0.885, yr: 1.335, fb: 0.92, ft: 0.28, rt: -0.9, rb: -1.34, wb: 0.765, wt: 0.63,
    wins: [[[-0.12, 0.91], [0.76, 0.91], [0.26, 1.29], [-0.12, 1.29]], [[-0.88, 0.91], [-0.2, 0.91], [-0.2, 1.29], [-0.79, 1.29]], [[-1.2, 0.915], [-0.95, 0.915], [-0.86, 1.27], [-0.93, 1.27]]] });
  // 合わせ目
  seam(b, B.at, [[0.79, 0.84], [0.8, 0.3], [-0.14, 0.3], [-0.16, 0.86]]); seam(b, B.at, [[-0.16, 0.3], [-0.78, 0.3], [-0.98, 0.62], [-1.02, 0.86]]);
  seam(b, C.at, [[-0.16, 0.89], [-0.16, 1.33]]); seam(b, C.at, [[-0.915, 0.89], [-0.825, 1.32]]);
  seam(b, B.at, [[1.98, 0.76], [0.98, 0.835]], 0.003); seam(b, B.at, [[-1.4, 0.85], [-1.98, 0.825]], 0.003);
  sideStrip(b, B, -0.84, 0.93, 0.49, 0.535, 0.013, PLASTIC); sideStrip(b, B, 1.71, 2.06, 0.49, 0.535, 0.013, PLASTIC); sideStrip(b, B, -2.06, -1.64, 0.49, 0.535, 0.013, PLASTIC);
  for (const sg of [1, -1]) {
    for (const x of [0.02, -0.76]) { const p = B.at(x, 0.745, sg, 0.012); b.box(p[0], p[1], p[2], 0.15, 0.028, 0.022, CHROME, 0.007); }
    const w = B.at(1.86, 0.62, sg, 0.004); b.box(w[0], w[1], w[2], 0.12, 0.05, 0.016, TURN_LENS, 0.005);
    // フェンダーミラー
    b.cyl([1.12, 0.84, 0.69 * sg], [1.09, 0.95, 0.72 * sg], 0.011, 6, PLASTIC); b.box(1.08, 0.985, 0.73 * sg, 0.085, 0.085, 0.15, PLASTIC, 0.025); b.quad([1.036, 0.952, 0.67 * sg], [1.036, 0.952, 0.79 * sg], [1.036, 1.018, 0.79 * sg], [1.036, 1.018, 0.67 * sg], CHROME, [-1, 0, 0]);
  }
  // 顔: 角形 2 灯と横桟
  const fx = B.frontX(0.63); b.box(fx - 0.005, 0.635, 0, 0.05, 0.17, 1.44, PLASTIC, 0.012);
  for (let i = 0; i < 4; i++) b.box(fx + 0.022, 0.578 + i * 0.038, 0, 0.014, 0.012, 0.76, CHROME, 0.004);
  b.box(fx + 0.024, 0.635, 0, 0.012, 0.15, 0.03, CHROME, 0.004);
  for (const sg of [1, -1]) { b.box(fx + 0.012, 0.637, 0.53 * sg, 0.04, 0.142, 0.255, CHROME, 0.01); b.box(fx + 0.022, 0.637, 0.53 * sg, 0.036, 0.118, 0.228, HEAD_LENS, 0.012); b.box(fx - 0.02, 0.637, 0.712 * sg, 0.09, 0.125, 0.07, TURN_LENS, 0.014); }
  bumper(b, 2.185, 0.42, 1.63, 0.12, 0.15, PLASTIC, 1); b.box(2.244, 0.45, 0, 0.012, 0.022, 1.5, CHROME, 0.004); bumper(b, -2.18, 0.45, 1.62, 0.12, 0.15, PLASTIC, -1); b.box(-2.238, 0.48, 0, 0.012, 0.022, 1.5, CHROME, 0.004);
  b.box(2.13, 0.27, 0, 0.1, 0.12, 1.4, PLASTIC, 0.03);
  const rx = B.rearX(0.68);
  for (const sg of [1, -1]) { b.box(rx - 0.004, 0.68, 0.53 * sg, 0.045, 0.155, 0.42, PLASTIC, 0.01); b.box(rx - 0.014, 0.7, 0.58 * sg, 0.04, 0.1, 0.29, TAIL_LENS, 0.008); b.box(rx - 0.014, 0.622, 0.58 * sg, 0.04, 0.034, 0.29, TURN_LENS, 0.006); b.box(rx - 0.014, 0.68, 0.374 * sg, 0.04, 0.13, 0.085, BACK_LENS, 0.008); }
  b.box(rx - 0.006, 0.76, 0, 0.02, 0.02, 1.2, CHROME, 0.005); b.cyl([-1.9, 0.24, -0.5], [-2.24, 0.235, -0.5], 0.026, 8, STEEL);
  wiper(b, 0.86, 0.915, 0.42, 0.44, 0.95); wiper(b, 0.86, 0.915, -0.1, 0.44, 0.95); b.cyl([-1.55, 0.91, -0.62], [-1.75, 1.52, -0.66], 0.004, 4, CHROME);
  // 車内
  b.box(0.68, 0.9, 0, 0.36, 0.12, 1.34, INTERIOR, 0.04); steering(b, 0.4, 0.96, 0.36);
  seat(b, -0.02, 0.52, 0.36, SEAT); seat(b, -0.02, 0.52, -0.36, SEAT); b.box(-0.86, 0.88, 0, 0.14, 0.34, 1.2, SEAT, 0.05); b.box(-1.12, 0.905, 0, 0.36, 0.03, 1.25, INTERIOR, 0.01);
  person(b, 0.0, 0.46, 0.36, flat([0.5, 0.5, 0.47]), true); person(b, 0.0, 0.43, -0.36, flat([0.42, 0.16, 0.13]));
  return { name: 'sedan', body: b.build(), glass: g.build(), L: 4.48, W: 1.67, H: 1.38, r, wheels, steerX: 1.32, lampZ: 0.53,
    plates: [{ x: 2.254, y: 0.4, z: 0, dir: 1 }, { x: rx - 0.024, y: 0.665, z: 0, dir: -1 }] };
}

// ───────── 2. ワゴン ─────────
function wagon() {
  const b = new MeshBuilder(), g = new MeshBuilder(), r = 0.3;
  const wheels = [{ x: 1.3, z: 0.7 }, { x: -1.22, z: 0.7 }];
  const B = lowerBody(b, { x0: -2.12, x1: 2.12, hw: 0.835, sill: 0.22, floor: [-2.04, 0.84], arches: wheels.map((w) => ({ x: w.x, y: r, R: 0.365 })), rakeF: 0.06, rakeR: 0.05,
    top: [[-2.12, 0.905], [0.88, 0.9], [1.55, 0.875], [2.0, 0.83], [2.12, 0.79]] });
  const C = cabin(b, g, { yb: 0.9, yr: 1.375, fb: 0.9, ft: 0.33, rt: -1.86, rb: -2.075, wb: 0.765, wt: 0.65, rearInset: [0.07, 0.05, 0.07],
    wins: [[[-0.1, 0.925], [0.75, 0.925], [0.31, 1.33], [-0.1, 1.33]], [[-0.9, 0.925], [-0.18, 0.925], [-0.18, 1.33], [-0.9, 1.33]], [[-1.93, 0.925], [-0.99, 0.925], [-0.99, 1.33], [-1.78, 1.33]]] });
  seam(b, B.at, [[0.78, 0.86], [0.78, 0.31], [-0.12, 0.31], [-0.14, 0.87]]); seam(b, B.at, [[-0.14, 0.31], [-0.77, 0.31], [-0.93, 0.6], [-0.945, 0.87]]);
  seam(b, C.at, [[-0.14, 0.905], [-0.14, 1.37]]); seam(b, C.at, [[-0.945, 0.905], [-0.945, 1.37]]); seam(b, B.at, [[1.95, 0.8], [0.96, 0.855]], 0.003);
  // 側面の塗り分け帯 (日に焼けた木目調の茶) と縁取り
  const WOOD = style([0.15, 0.075, 0.034], 0.5), TRIM = style([0.42, 0.33, 0.2], 0.5);
  for (const [a, c] of [[-0.835, 0.915], [1.685, 2.0], [-2.0, -1.605]]) { sideStrip(b, B, a, c, 0.4, 0.66, 0.003, WOOD); sideStrip(b, B, a, c, 0.655, 0.682, 0.011, TRIM); sideStrip(b, B, a, c, 0.38, 0.405, 0.011, TRIM); }
  seam(b, (x, y, sg, d) => B.at(x, y, sg, d + 0.004), [[-0.13, 0.4], [-0.13, 0.66]]);
  for (const sg of [1, -1]) {
    for (const x of [0.03, -0.77]) { const p = B.at(x, 0.77, sg, 0.012); b.box(p[0], p[1], p[2], 0.15, 0.028, 0.022, PLASTIC, 0.007); }
    b.box(0.74, 0.965, 0.79 * sg, 0.06, 0.05, 0.1, PLASTIC, 0.012); b.box(0.73, 0.985, 0.88 * sg, 0.1, 0.115, 0.17, PLASTIC, 0.03); b.quad([0.678, 0.94, 0.81 * sg], [0.678, 0.94, 0.95 * sg], [0.678, 1.03, 0.95 * sg], [0.678, 1.03, 0.81 * sg], CHROME, [-1, 0, 0]);
    // 屋根の荷台
    b.box(-0.8, 1.452, 0.52 * sg, 1.85, 0.022, 0.026, CHROME, 0.008); for (const x of [0.02, -0.55, -1.1, -1.62]) b.cyl([x, 1.4, 0.52 * sg], [x, 1.45, 0.52 * sg], 0.011, 6, PLASTIC);
    const w = B.at(1.83, 0.75, sg, 0.004); b.box(w[0], w[1], w[2], 0.1, 0.045, 0.016, TURN_LENS, 0.005);
  }
  for (const x of [0.02, -0.55, -1.1, -1.62]) b.box(x, 1.452, 0, 0.026, 0.018, 1.04, CHROME, 0.007);
  // 屋根に積んだ板 (色あせた無地の波乗り板)
  const board = flat([0.62, 0.5, 0.26], 0.4), stripe = flat([0.1, 0.24, 0.3], 0.4);
  b.grid(14, 4, (u, v) => { const x = -1.95 + 2.4 * u, w = 0.25 * Math.max(0, 1 - Math.abs(2 * u - 0.94) ** 2.6), z = (v * 2 - 1); return [x, 1.5 + 0.022 * (1 - z * z) + 0.1 * u ** 5, -0.16 + w * z]; }, board, [0, 1, 0]);
  b.grid(14, 4, (u, v) => { const x = -1.95 + 2.4 * u, w = 0.25 * Math.max(0, 1 - Math.abs(2 * u - 0.94) ** 2.6), z = (v * 2 - 1); return [x, 1.5 - 0.02 * (1 - z * z) + 0.1 * u ** 5, -0.16 + w * z]; }, board, [0, -1, 0]);
  b.grid(10, 1, (u, v) => { const x = -1.7 + 1.9 * u; return [x, 1.5245 + 0.1 * ((x + 1.95) / 2.4) ** 5, -0.16 + (v - 0.5) * 0.04]; }, stripe, [0, 1, 0]);
  const fx = B.frontX(0.67); b.box(fx - 0.005, 0.67, 0, 0.05, 0.19, 1.46, PLASTIC, 0.012);
  for (let i = 0; i < 9; i++) b.box(fx + 0.022, 0.67, -0.34 + i * 0.085, 0.012, 0.13, 0.013, CHROME, 0.004);
  for (const sg of [1, -1]) { for (const z of [0.47, 0.63]) { b.cyl([fx - 0.01, 0.675, z * sg], [fx + 0.032, 0.675, z * sg], 0.074, 16, CHROME); b.cyl([fx, 0.675, z * sg], [fx + 0.038, 0.675, z * sg], 0.064, 16, HEAD_LENS); } b.box(2.13, 0.535, 0.62 * sg, 0.05, 0.05, 0.2, TURN_LENS, 0.01); }
  bumper(b, 2.13, 0.425, 1.64, 0.12, 0.13, STEEL, 1); bumper(b, -2.13, 0.44, 1.63, 0.12, 0.13, STEEL, -1); b.box(2.07, 0.28, 0, 0.1, 0.12, 1.4, PLASTIC, 0.03);
  const rx = B.rearX(0.7);
  for (const sg of [1, -1]) { b.box(rx, 0.71, 0.655 * sg, 0.05, 0.3, 0.17, PLASTIC, 0.01); b.box(rx - 0.012, 0.78, 0.655 * sg, 0.044, 0.13, 0.145, TAIL_LENS, 0.008); b.box(rx - 0.012, 0.675, 0.655 * sg, 0.044, 0.06, 0.145, TURN_LENS, 0.008); b.box(rx - 0.012, 0.605, 0.655 * sg, 0.044, 0.06, 0.145, BACK_LENS, 0.008); }
  seam(b, (x, y, sg, d) => [rx - 0.002 - d, y, x * sg], [[0.55, 0.52], [0.55, 0.88]], 0.004); b.box(rx - 0.012, 0.83, 0, 0.03, 0.035, 0.3, CHROME, 0.008); b.cyl([-1.85, 0.25, -0.5], [-2.2, 0.245, -0.5], 0.026, 8, STEEL);
  wiper(b, 0.85, 0.93, 0.42, 0.44, 0.88); wiper(b, 0.85, 0.93, -0.1, 0.44, 0.88);
  b.box(0.66, 0.915, 0, 0.36, 0.12, 1.34, INTERIOR, 0.04); steering(b, 0.38, 0.98, 0.36);
  seat(b, -0.04, 0.55, 0.36, SEAT_GREY); seat(b, -0.04, 0.55, -0.36, SEAT_GREY); b.box(-0.88, 0.92, 0, 0.14, 0.4, 1.2, SEAT_GREY, 0.05);
  person(b, -0.02, 0.49, 0.36, flat([0.12, 0.2, 0.34]), true); b.box(-1.5, 0.99, 0.25, 0.42, 0.18, 0.5, flat([0.1, 0.22, 0.26]), 0.03); b.box(-1.45, 0.96, -0.36, 0.5, 0.12, 0.34, flat([0.5, 0.44, 0.33]), 0.03);
  return { name: 'wagon', body: b.build(), glass: g.build(), L: 4.38, W: 1.67, H: 1.56, r, wheels, steerX: 1.3, lampZ: 0.55,
    plates: [{ x: 2.196, y: 0.41, z: 0, dir: 1 }, { x: rx - 0.012, y: 0.68, z: 0, dir: -1 }] };
}

// ───────── 3. 軽トラック ─────────
function truck() {
  const b = new MeshBuilder(), g = new MeshBuilder(), r = 0.26;
  const wheels = [{ x: 1.03, z: 0.59 }, { x: -0.87, z: 0.565 }];
  const B = lowerBody(b, { x0: 0.28, x1: 1.6, hw: 0.695, sill: 0.3, floor: [0.3, 1.5], arches: [{ x: 1.03, y: r, R: 0.33 }], re: 0.09, rakeF: 0.06, rakeR: 0, shoulder: 0.72, low: 0.03, up: 0.03, plan: 0.02,
    top: [[0.28, 1.0], [1.4, 1.0], [1.6, 0.985]] });
  const C = cabin(b, g, { yb: 1.0, yr: 1.655, fb: 1.545, ft: 1.12, rt: 0.34, rb: 0.3, wb: 0.66, wt: 0.575, crown: 0.05, frontInset: [0.055, 0.04, 0.07], rearInset: [0.12, 0.12, 0.1],
    wins: [[[0.5, 1.03], [1.39, 1.03], [1.07, 1.6], [0.5, 1.6]]] });
  seam(b, B.at, [[1.44, 0.96], [1.42, 0.66]]); seam(b, B.at, [[0.44, 0.96], [0.44, 0.36], [0.66, 0.36]]); seam(b, C.at, [[0.44, 1.01], [0.44, 1.64]]);
  for (const sg of [1, -1]) {
    const p = B.at(0.56, 0.88, sg, 0.01); b.box(p[0], p[1], p[2], 0.13, 0.03, 0.02, PLASTIC, 0.006);
    b.cyl([1.42, 1.05, 0.65 * sg], [1.5, 1.2, 0.82 * sg], 0.009, 6, PLASTIC); b.box(1.5, 1.25, 0.84 * sg, 0.045, 0.19, 0.12, PLASTIC, 0.02); b.quad([1.476, 1.17, 0.79 * sg], [1.476, 1.17, 0.89 * sg], [1.476, 1.33, 0.89 * sg], [1.476, 1.33, 0.79 * sg], CHROME, [-1, 0, 0]);
  }
  const fx = B.frontX(0.76); b.box(fx - 0.006, 0.765, 0, 0.03, 0.2, 1.2, flat([0.11, 0.11, 0.11], 0.6), 0.01);
  for (const sg of [1, -1]) { b.cyl([fx - 0.01, 0.765, 0.45 * sg], [fx + 0.018, 0.765, 0.45 * sg], 0.092, 18, CHROME); b.cyl([fx, 0.765, 0.45 * sg], [fx + 0.026, 0.765, 0.45 * sg], 0.08, 18, HEAD_LENS); b.box(fx + 0.002, 0.6, 0.5 * sg, 0.03, 0.05, 0.16, TURN_LENS, 0.008); }
  for (let i = 0; i < 3; i++) b.box(fx + 0.008, 0.73 + i * 0.035, 0, 0.012, 0.012, 0.5, PLASTIC, 0.003);
  b.box(1.615, 0.45, 0, 0.09, 0.14, 1.34, style([0.55, 0.55, 0.53], 0.5), 0.025); b.box(1.53, 0.33, 0, 0.1, 0.1, 1.2, PLASTIC, 0.02);
  // 骨組みと荷台
  const BED = style([0.86, 0.86, 0.86], 0.45, 0, 1), yF = 0.66;
  for (const sg of [1, -1]) b.box(-0.55, 0.47, 0.32 * sg, 2.0, 0.12, 0.07, DARK, 0.01);
  b.box(-0.68, yF, 0, 1.84, 0.05, 1.36, BED, 0.01); b.box(-0.35, 0.42, -0.42, 0.34, 0.2, 0.24, PLASTIC, 0.03); b.box(-0.2, 0.44, 0.44, 0.3, 0.2, 0.2, STEEL, 0.03);
  for (const sg of [1, -1]) {
    b.box(-0.68, yF + 0.15, 0.675 * sg, 1.84, 0.27, 0.03, BED, 0.008); for (const y of [0.07, 0.16, 0.25]) b.box(-0.68, yF + y, 0.692 * sg, 1.78, 0.022, 0.014, BED, 0.005);
    for (const x of [-1.4, -0.7, 0.05]) b.box(x, yF + 0.06, 0.7 * sg, 0.05, 0.11, 0.014, STEEL, 0.004); for (const x of [-1.2, -0.5]) b.box(x, yF - 0.03, 0.695 * sg, 0.05, 0.03, 0.03, STEEL, 0.004);
    b.box(-0.87, 0.6, 0.6 * sg, 0.72, 0.02, 0.18, DARK, 0.004); b.box(-1.24, 0.34, 0.6 * sg, 0.012, 0.28, 0.17, RUBBER, 0.003);
    // 荷台の鳥居
    b.cyl([0.2, yF, 0.6 * sg], [0.2, 1.42, 0.6 * sg], 0.018, 8, BED);
    b.box(-1.625, 0.52, 0.5 * sg, 0.04, 0.1, 0.24, PLASTIC, 0.008); b.box(-1.638, 0.52, 0.54 * sg, 0.036, 0.075, 0.1, TAIL_LENS, 0.006); b.box(-1.638, 0.52, 0.44 * sg, 0.036, 0.075, 0.07, TURN_LENS, 0.006);
  }
  for (const y of [1.42, 1.12]) b.cyl([0.2, y, -0.6], [0.2, y, 0.6], 0.016, 8, BED);
  b.box(-1.6, yF + 0.15, 0, 0.03, 0.27, 1.36, BED, 0.008); for (const y of [0.07, 0.16, 0.25]) b.box(-1.617, yF + y, 0, 0.014, 0.022, 1.3, BED, 0.005); b.box(-1.6, 0.44, 0, 0.05, 0.07, 1.2, STEEL, 0.01);
  // 積荷: 樹脂の魚箱、巻いた網、浮き玉
  const Y = flat([0.55, 0.33, 0.04], 0.6), BL = flat([0.03, 0.12, 0.3], 0.6), NET = flat([0.05, 0.15, 0.13], 0.95), CORK = flat([0.55, 0.2, 0.06], 0.6);
  const crate = (x, y, z, s) => { b.box(x, y + 0.015, z, 0.5, 0.03, 0.34, s, 0.006); for (const q of [-1, 1]) { b.box(x, y + 0.14, z + 0.165 * q, 0.5, 0.25, 0.018, s, 0.006); b.box(x + 0.245 * q, y + 0.14, z, 0.018, 0.25, 0.34, s, 0.006); b.box(x, y + 0.255, z + 0.172 * q, 0.52, 0.03, 0.026, s, 0.006); } };
  crate(-0.12, yF + 0.025, 0.38, BL); crate(-0.12, yF + 0.025, 0, Y); crate(-0.12, yF + 0.29, 0.36, Y); crate(-0.12, yF + 0.025, -0.4, BL);
  heap(b, [-0.98, yF + 0.02, 0.1], [0.5, 0.3, 0.5], NET, 1.3); heap(b, [-1.15, yF + 0.02, -0.32], [0.36, 0.33, 0.3], flat([0.09, 0.13, 0.12], 0.95), 4.1);
  for (const [x, z] of [[-0.72, 0.42], [-0.62, -0.1], [-1.3, 0.1], [-0.92, -0.46], [-1.32, 0.46]]) b.ball([x, yF + 0.2, z], [0.075, 0.075, 0.075], CORK, 10, 7);
  wiper(b, 1.52, 1.045, 0.4, 0.4, 0.62); wiper(b, 1.52, 1.045, -0.08, 0.4, 0.62);
  b.box(1.34, 1.02, 0, 0.3, 0.12, 1.2, INTERIOR, 0.03); steering(b, 1.1, 1.1, 0.32, 0.17);
  seat(b, 0.62, 0.72, 0.32, SEAT_GREY, 0.46, 0.5); seat(b, 0.62, 0.72, -0.32, SEAT_GREY, 0.46, 0.5); person(b, 0.68, 0.72, 0.32, flat([0.34, 0.4, 0.42]), true);
  return { name: 'truck', body: b.build(), glass: g.build(), L: 3.3, W: 1.4, H: 1.72, r, wheels, steerX: 1.03, lampZ: 0.45,
    plates: [{ x: 1.664, y: 0.45, z: 0, dir: 1 }, { x: -1.63, y: 0.52, z: 0.1, dir: -1 }] };
}

// ───────── 4. 小型バス ─────────
function bus() {
  const b = new MeshBuilder(), g = new MeshBuilder(), r = 0.36;
  const wheels = [{ x: 1.95, z: 0.86 }, { x: -1.6, z: 0.82 }];
  const B = lowerBody(b, { x0: -3.05, x1: 3.05, hw: 1.0, sill: 0.34, floor: [-3.0, 2.98], arches: wheels.map((w) => ({ x: w.x, y: r, R: 0.44 })), re: 0.16, rakeF: 0.03, rakeR: 0.02, shoulder: 0.8, low: 0.035, up: 0.012, plan: 0.03, top: [[-3.05, 1.24], [3.05, 1.24]] });
  const wins = []; for (let i = 0; i < 6; i++) { const x = -2.82 + i * 0.86; wins.push([[x, 1.28], [x + 0.78, 1.28], [x + 0.78, 2.06], [x, 2.06]]); } wins.push([[2.36, 1.28], [2.88, 1.28], [2.72, 2.06], [2.36, 2.06]]);
  const C = cabin(b, g, { yb: 1.24, yr: 2.3, fb: 3.0, ft: 2.72, rt: -2.9, rb: -3.02, wb: 0.955, wt: 0.88, wins, crown: 0.15, frontInset: [0.09, 0.06, 0.26], rearInset: [0.2, 0.1, 0.3], rail: PAINT });
  // 塗り分け: 腰の群青と細い帯 (独自の配色)
  const BLUE = style([0.03, 0.1, 0.2], 0.32), THIN = style([0.5, 0.17, 0.05], 0.35);
  for (const [a, c] of [[-3.05, -2.06], [-1.14, 1.49], [2.41, 3.05]]) sideStrip(b, B, a, c, 0.42, 0.81, 0.003, BLUE);
  sideStrip(b, B, -3.05, 3.05, 0.81, 0.9, 0.004, BLUE); sideStrip(b, B, -3.05, 3.05, 0.94, 0.975, 0.004, THIN);
  for (const [f, dx] of [[B.frontX, 1], [B.rearX, -1]]) { const w = 0.812; b.quad([f(0.42) + 0.004 * dx, 0.42, -w], [f(0.42) + 0.004 * dx, 0.42, w], [f(0.9) + 0.004 * dx, 0.9, w], [f(0.9) + 0.004 * dx, 0.9, -w], BLUE, [dx, 0, 0]); b.quad([f(0.94) + 0.005 * dx, 0.94, -w], [f(0.94) + 0.005 * dx, 0.94, w], [f(0.975) + 0.005 * dx, 0.975, w], [f(0.975) + 0.005 * dx, 0.975, -w], THIN, [dx, 0, 0]); }
  // 乗降口 (左側 = -Z) と運転席扉
  const left = (f) => (x, y, sg, d) => f(x, y, -1, d + 0.004), right = (f) => (x, y, sg, d) => f(x, y, 1, d + 0.004);
  for (const x of [0.62, 1.05, 1.46]) { seam(b, left(B.at), [[x, 0.4], [x, 1.23]]); seam(b, left(C.at), [[x, 1.25], [x, 2.2]]); }
  seam(b, right(B.at), [[2.33, 1.23], [2.4, 0.95]]); seam(b, right(C.at), [[2.31, 1.25], [2.31, 2.2]]);
  for (let i = 0; i < 6; i++) for (const sg of [1, -1]) { const x = -2.82 + i * 0.86; const p = C.at(x + 0.39, 1.8, sg, -0.002); b.box(p[0], p[1], p[2], 0.76, 0.022, 0.02, STEEL, 0.004); }
  const fx = B.frontX(0.72);
  for (const sg of [1, -1]) { b.cyl([fx - 0.02, 0.72, 0.63 * sg], [fx + 0.026, 0.72, 0.63 * sg], 0.112, 20, CHROME); b.cyl([fx, 0.72, 0.63 * sg], [fx + 0.036, 0.72, 0.63 * sg], 0.097, 20, HEAD_LENS); b.box(fx + 0.004, 0.72, 0.8 * sg, 0.04, 0.09, 0.07, TURN_LENS, 0.012); }
  b.box(fx + 0.004, 0.72, 0, 0.03, 0.16, 0.72, PLASTIC, 0.01); for (let i = 0; i < 4; i++) b.box(fx + 0.02, 0.666 + i * 0.036, 0, 0.012, 0.012, 0.68, CHROME, 0.003);
  bumper(b, 3.07, 0.47, 1.88, 0.13, 0.17, STEEL, 1); bumper(b, -3.07, 0.47, 1.88, 0.13, 0.17, STEEL, -1);
  const rx = B.rearX(0.75); for (const sg of [1, -1]) { b.box(rx - 0.006, 0.76, 0.76 * sg, 0.04, 0.34, 0.14, PLASTIC, 0.012); b.box(rx - 0.016, 0.85, 0.76 * sg, 0.036, 0.12, 0.115, TAIL_LENS, 0.012); b.box(rx - 0.016, 0.745, 0.76 * sg, 0.036, 0.075, 0.115, TURN_LENS, 0.012); b.box(rx - 0.016, 0.66, 0.76 * sg, 0.036, 0.07, 0.115, BACK_LENS, 0.012); }
  seam(b, (x, y, sg, d) => [rx - 0.004 - d, y, x * sg], [[0.55, 0.52], [0.55, 1.2]], 0.004); b.box(rx - 0.012, 1.08, 0, 0.03, 0.03, 0.5, CHROME, 0.008);
  // 屋根の換気口と方向幕 (無地)
  for (const x of [-1.8, -0.2, 1.3]) b.box(x, 2.455, 0, 0.62, 0.075, 0.5, style([0.7, 0.7, 0.68], 0.55), 0.025);
  b.within(new Matrix4().makeTranslation(2.79, 2.165, 0).multiply(new Matrix4().makeRotationZ(0.26)), () => { b.box(0.005, 0, 0, 0.05, 0.17, 1.0, PLASTIC, 0.015); b.box(0.027, 0, 0, 0.014, 0.13, 0.92, style([0.5, 0.49, 0.42], 0.5, 0, 0, 4), 0.004); for (const [z, w] of [[-0.24, 0.13], [-0.06, 0.13], [0.12, 0.13], [0.28, 0.09]]) { b.box(0.036, 0.018, z, 0.004, 0.014, w, SEAM, 0.001); b.box(0.036, -0.02, z, 0.004, 0.05, 0.016, SEAM, 0.001); } });
  for (const sg of [1, -1]) { b.cyl([2.96, 1.9, 0.9 * sg], [3.2, 1.95, 1.06 * sg], 0.012, 6, PLASTIC); b.box(3.2, 1.8, 1.06 * sg, 0.06, 0.3, 0.17, PLASTIC, 0.025); b.quad([3.168, 1.68, 0.99 * sg], [3.168, 1.68, 1.13 * sg], [3.168, 1.92, 1.13 * sg], [3.168, 1.92, 0.99 * sg], CHROME, [-1, 0, 0]); }
  wiper(b, 2.985, 1.31, 0.7, 0.62, 0.26); wiper(b, 2.985, 1.31, -0.02, 0.62, 0.26);
  b.box(2.72, 1.25, 0, 0.4, 0.18, 1.7, INTERIOR, 0.04); steering(b, 2.42, 1.42, 0.48, 0.23); seat(b, 2.0, 1.08, 0.48, SEAT_GREY); person(b, 2.06, 1.06, 0.48, flat([0.1, 0.13, 0.2]), true);
  const MOQ = flat([0.05, 0.11, 0.2], 0.95), shirts = [[0.5, 0.48, 0.43], [0.35, 0.12, 0.1], [0.12, 0.25, 0.2], [0.5, 0.35, 0.12]];
  for (let i = 0; i < 5; i++) { const x = -2.5 + i * 0.84; for (const z of [0.56, -0.56]) { if (z < 0 && i === 4) continue; seat(b, x, 1.04, z, MOQ, 0.74, 0.56); } if (i % 2 === 0) person(b, x + 0.02, 1.02, i === 2 ? -0.62 : 0.62, flat(shirts[i % 4])); }
  for (const x of [-2.1, -0.7, 0.7, 1.9]) b.box(x, 2.27, 0, 0.5, 0.02, 0.16, CEILING_LAMP, 0.006);
  for (const z of [0.4, -0.4]) b.cyl([-2.6, 2.12, z], [1.5, 2.12, z], 0.012, 6, CHROME);
  return { name: 'bus', body: b.build(), glass: g.build(), L: 6.3, W: 2.0, H: 2.5, r, wheels, steerX: 1.95, lampZ: 0.63,
    plates: [{ x: 3.142, y: 0.47, z: 0, dir: 1 }, { x: rx - 0.012, y: 0.62, z: 0, dir: -1 }] };
}

/** 車輪。半径 1 に正規化し、外側を +Z とする。溝・ナット・飾り穴で回転が見える */
export function wheelGeometry() {
  const b = new MeshBuilder(), TIRE = style([0.02, 0.02, 0.021], 0.85), RIM = style([0.42, 0.42, 0.41], 0.38, 0.75), HUB = style([0.6, 0.6, 0.59], 0.26, 0.9), seg = 22;
  const lathe = (prof, s, out) => { for (let k = 0; k < prof.length - 1; k++) { const [r0, z0] = prof[k], [r1, z1] = prof[k + 1]; const n = [z1 - z0, r0 - r1], l = Math.hypot(...n) || 1; const q = out * 1;
    b.grid(seg, 1, (u, v) => { const a = u * Math.PI * 2, r = v ? r1 : r0, z = v ? z1 : z0; return [r * Math.cos(a), r * Math.sin(a), z]; }, s, [0, 0, 0], (_, u) => { const a = u * Math.PI * 2; return [n[0] / l * q * Math.cos(a), n[0] / l * q * Math.sin(a), n[1] / l * q]; });
    // 巻き順を法線に合わせる
    const from = b.idx.length - seg * 6, p = b.pos, N = b.nor;
    for (let i = Math.max(0, from); i < b.idx.length; i += 3) { const [A, B, C] = [b.idx[i], b.idx[i + 1], b.idx[i + 2]], e = [0, 1, 2].map((c) => p[B * 3 + c] - p[A * 3 + c]), f = [0, 1, 2].map((c) => p[C * 3 + c] - p[A * 3 + c]); const cr = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]]; const nn = [0, 1, 2].map((c) => N[A * 3 + c] + N[B * 3 + c] + N[C * 3 + c]); if (cr[0] * nn[0] + cr[1] * nn[1] + cr[2] * nn[2] < 0) { b.idx[i + 1] = C; b.idx[i + 2] = B; } } } };
  lathe([[0.63, 0.23], [0.68, 0.265], [0.86, 0.285], [0.955, 0.24], [0.995, 0.16], [1, 0], [0.995, -0.18], [0.94, -0.27], [0.66, -0.27], [0.6, -0.2]], TIRE, -1);
  lathe([[0.0, 0.2], [0.15, 0.195], [0.2, 0.13], [0.42, 0.115], [0.54, 0.15], [0.585, 0.22], [0.64, 0.245]], RIM, -1);
  lathe([[0.0, 0.245], [0.12, 0.235], [0.17, 0.18], [0.175, 0.12]], HUB, -1);
  const Rz = (a) => new Matrix4().makeRotationZ(a);
  for (let i = 0; i < 8; i++) b.within(Rz(i * Math.PI / 4), () => b.box(0.46, 0, 0.128, 0.1, 0.13, 0.03, DARK, 0.012));
  for (let i = 0; i < 4; i++) b.within(Rz(i * Math.PI / 2 + 0.3), () => b.cyl([0.285, 0, 0.1], [0.285, 0, 0.165], 0.036, 6, STEEL));
  b.within(Rz(1.1), () => b.box(0.6, 0, 0.245, 0.03, 0.07, 0.03, STEEL, 0.006));
  return b.build();
}

export const buildCarTypes = () => [sedan(), wagon(), truck(), bus()];
