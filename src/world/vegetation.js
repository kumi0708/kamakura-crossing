/**
 * 植生
 *
 * ・葉は 1 枚のアトラス (起動時に描く) と 1 マテリアル。種類はインスタンスごとのセル番号で切り替える
 * ・樹冠は「葉塊」(外向きに反らせた葉面を十数枚重ねた塊) を枝先に多数置いて作る。法線は塊自身の丸みと、樹冠や
 *   生垣など大きな形の向き (iCell.zw) を混ぜ、粒ではなく一続きの茂みとして陰影を付ける
 * ・影は粗い代理の葉塊 (veg-shade) だけが落とす。本体の描画では 1 点に潰れて見えない
 * ・揺れは頂点シェーダーのみ。U.time / U.wind / U.windPower の純粋関数なので、停止や逆再生でも同じ形へ戻る
 * ・逆光では葉裏が透ける (U.lightDir / U.lightColor による簡易透過)
 */
import { DataTexture, RGBAFormat, RGFormat, UnsignedByteType, SRGBColorSpace, LinearFilter, LinearMipmapLinearFilter, BufferGeometry, Float32BufferAttribute, InstancedBufferAttribute, InstancedMesh, Group, MeshPhysicalNodeMaterial, MeshBasicNodeMaterial, DoubleSide, Matrix4, Quaternion, Vector3 } from 'three/webgpu';
import { attribute, texture, vec2, vec3, vec4, float, sin, mix, max, dot, pow, clamp, normalize, log2, sign, dFdx, dFdy, positionLocal, positionPrevious, positionWorld, cameraPosition, cameraViewMatrix, normalLocal, varying, Fn } from 'three/tsl';
import { PARK, groundY, terraceY, corridorSD, roadX, railZ, seawallZ, beachY, STAIRS, VIEWPOINTS } from './layout.js';
import { Kit, rng, lin, mul, add, sub, nrm, crs, lerp3, blend, PLOTS, buildingSD, traceEdge, eastEdgeX, westEdgeX } from './buildings.js';

// ───────────────────────── 葉のアトラス ─────────────────────────

const GRID = 4;
/** セル番号 (列 + 行 × 4) */
const C = { broad: 0, broadNew: 1, small: 2, ivy: 3, frond: 4, pine: 6, grass: 7, wild: 8, beach: 9, agapanthus: 10, hydrangea: 11, conifer: 12, fan: 13, sasa: 14, kudzu: 15 };

function drawLeaves(size) {
  const S = size / GRID, cv = [0, 1, 2].map(() => { const c = document.createElement('canvas'); c.width = c.height = size; return c; }), out = [];
  // 色とアルファを同じ乱数列で 2 回描く。色側の余白は葉の平均色で埋め、ミップでの黒縁を防ぐ
  for (const pass of [0, 1, 2]) {
    const alpha = pass === 1, tilt = pass === 2; // 2 = 葉ごとの向き (赤 = 横, 緑 = 縦の傾き)
    const c = cv[pass].getContext('2d', { willReadFrequently: true }); c.fillStyle = alpha ? '#000' : tilt ? '#808000' : '#4c6a30'; c.fillRect(0, 0, size, size);
    const hsl = (h, s, l) => (alpha ? '#fff' : tilt ? '#808000' : `hsl(${h} ${s}% ${l}%)`), k = S / 512;
    const cell = (n, bg, seed, fn, w = 1) => { c.save(); c.beginPath(); c.rect((n % GRID) * S, Math.floor(n / GRID) * S, S * w, S); c.clip(); c.translate((n % GRID) * S, Math.floor(n / GRID) * S); c.scale(k, k); if (!alpha) { c.fillStyle = tilt ? '#808000' : bg; c.fillRect(0, 0, 512 * w, 512); } fn(rng(seed)); c.restore(); };
    /** 1 枚の葉: 付け根 (x,y) から角度 a へ。中央脈と左右の明暗を付ける */
    const leaf = (x, y, a, l, w, h, s, b, tip = 0.62) => {
      c.save(); c.translate(x, y); c.rotate(a); const wild = Math.sin(x * 12.9 + y * 78.2 + a * 3.1) * 43758.5, wa = (wild - Math.floor(wild)) * 6.2832; // 葉面は中央脈で折れ、1 枚ごとに勝手な方を向く
      const facing = (sg) => { const f = 0.42, t = 0.40, X = -Math.sin(a) * sg * f + Math.cos(wa) * t, Y = Math.cos(a) * sg * f + Math.sin(wa) * t; return `rgb(${Math.round(128 + X * 127)} ${Math.round(128 - Y * 127)} 0)`; };
      const half = (sg, col) => { c.fillStyle = tilt ? facing(sg) : col; c.beginPath(); c.moveTo(0, 0); c.bezierCurveTo(l * 0.18, sg * w * 0.75, l * tip, sg * w * 0.72, l, 0); c.lineTo(0, 0); c.fill(); };
      half(1, hsl(h, s, b * 0.84)); half(-1, hsl(h, s, b * 1.1)); if (!pass) { c.strokeStyle = `hsl(${h - 6} ${s * 0.8}% ${Math.min(80, b * 1.5)}%)`; c.lineWidth = Math.max(1, w * 0.07); c.beginPath(); c.moveTo(0, 0); c.lineTo(l * 0.93, 0); c.stroke(); } c.restore();
    };
    const stem = (pts, w, h, s, b) => { c.strokeStyle = hsl(h, s, b); c.lineWidth = w; c.lineCap = 'round'; c.beginPath(); pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.stroke(); };
    /** 小枝を放射状に出し、その先に葉を互生させる */
    const cluster = (r, { twigs, reach, per, len, wid, hue, sat, light, spread = 0.8 }) => {
      for (let layer = 0; layer < 3; layer++) for (let t = 0; t < twigs; t++) {
        const a = (t / twigs) * 6.2832 + r.range(-0.3, 0.3) + layer * 0.5, L = reach * r.range(0.62, 1) * (1 - layer * 0.12), b = light * (0.5 + layer * 0.26) * r.range(0.86, 1.14); stem([[256, 256], [256 + Math.cos(a) * L * 0.9, 256 + Math.sin(a) * L * 0.9]], 5, 32, 28, 17);
        for (let i = 0; i < per; i++) { const q = 0.22 + 0.78 * (i / (per - 1)), sd = i === per - 1 ? 0 : i % 2 ? 1 : -1, l = len * r.range(0.75, 1.15); leaf(256 + Math.cos(a) * L * q * 0.9, 256 + Math.sin(a) * L * q * 0.9, a + sd * r.range(0.45, 1) * spread, l, wid * r.range(0.85, 1.15), hue + r.range(-9, 9), sat, b); }
      }
    };
    cell(C.broad, '#3c5727', 11, (r) => cluster(r, { twigs: 9, reach: 200, per: 7, len: 72, wid: 25, hue: 92, sat: 38, light: 30 }));
    cell(C.broadNew, '#4f6b2f', 12, (r) => cluster(r, { twigs: 9, reach: 198, per: 7, len: 66, wid: 25, hue: 84, sat: 40, light: 33 }));
    cell(C.small, '#46632c', 13, (r) => cluster(r, { twigs: 15, reach: 226, per: 11, len: 35, wid: 16, hue: 90, sat: 42, light: 33, spread: 1 }));
    // 蔦: 1 列 = 1 本の蔓を 8 列。先へ行くほど葉が小さくまばらになり、細い蔓だけが残る
    cell(C.ivy, '#3f5a28', 14, (r) => {
      for (let t = 0; t < 8; t++) {
        const cx = 32 + t * 64, pts = [[cx, 0]]; let x = cx; for (let y = 14; y <= 500; y += r.range(13, 21)) { x += r.range(-5, 5) + (cx - x) * 0.3; pts.push([x, y]); } stem(pts, 2.4, 40, 26, 21);
        pts.forEach(([px, py], i) => { const q = py / 512; if (i && r() < 0.04 + 0.5 * q * q) return; const s = (17 - 9 * q) * r.range(0.72, 1.2), sd = i % 2 ? 1 : -1, a = 1.57 - sd * r.range(0.3, 1.0), h = 92 + r.range(-14, 10), b = r.range(17, 36), ox = px + sd * s * 0.35; for (const [da, m] of [[-0.8, 0.72], [0.8, 0.72], [0, 1]]) leaf(ox, py - s * 0.3, a + da, s * 1.2 * m, s * 0.66, h, 36, b, 0.5); });
      }
    });
    cell(C.kudzu, '#46622c', 24, (r) => { for (let layer = 0; layer < 3; layer++) for (let i = 0; i < 19; i++) { const a = i * 2.39996 + layer, d = Math.sqrt((i + 0.5) / 19) * 200, x = 256 + Math.cos(a) * d, y = 256 + Math.sin(a) * d, s = r.range(38, 60), q = a + r.range(-0.6, 0.6), b = (18 + layer * 8) * r.range(0.86, 1.14), h = 88 + r.range(-10, 8); stem([[256, 256], [x, y]], 3, 66, 26, 22); for (const [da, m] of [[-1.25, 0.85], [1.25, 0.85], [0, 1]]) leaf(x, y, q + da, s * m, s * 0.95 * m, h, 36, b, 0.66); } });
    cell(C.sasa, '#55692f', 25, (r) => { for (let i = 0; i < 26; i++) { const x = r.range(170, 342), l = r.range(-150, 150), h = r.range(170, 440), b = (17 + 17 * (i / 26)) * r.range(0.88, 1.14), tx = x + l, ty = 512 - h; stem([[x, 512], [x + l * 0.4, 512 - h * 0.6], [tx, ty]], 4, 62, 30, 30); for (let j = 0; j < 6; j++) { const q = 0.55 + 0.45 * (j / 5), a = -1.5708 + (l / 300) + (j % 2 ? 1 : -1) * r.range(0.35, 1.25) * (j === 5 ? 0.2 : 1); leaf(x + l * q * (0.4 + 0.6 * q), 512 - h * q, a, r.range(78, 118), 19, (r.chance(0.12) ? 52 : 84) + r.range(-8, 8), 34, b, 0.45); } } });
    cell(C.frond, '#38522a', 15, (r) => { // 羽状複葉 (u: 付け根→先)。2 セル幅
      for (const layer of [0, 1]) for (let i = 0; i < 70; i++) { const u = i / 69, x = 40 + u * 880, L = 246 * Math.pow(Math.sin(Math.PI * (0.10 + u * 0.80)), 0.6) * r.range(0.86, 1.04), b = (layer ? 27 : 18) * r.range(0.84, 1.16), a = 1.12 - u * 0.62; for (const s of [-1, 1]) leaf(x + r.range(-3, 3), 256 + s * 4, s * (a + r.range(-0.07, 0.07)), L, 8.5, 92 + r.range(-10, 8) + (r.chance(0.05) ? -32 : 0), 32, b, 0.4); } stem([[0, 256], [980, 256]], 11, 62, 34, 42);
    }, 2);
    cell(C.pine, '#3c5528', 16, (r) => { for (let layer = 0; layer < 3; layer++) for (let t = 0; t < 26; t++) { const a = r() * 6.2832, d = Math.sqrt(r()) * 170, x = 256 + Math.cos(a) * d, y = 256 + Math.sin(a) * d; for (let i = 0; i < 30; i++) { const q = r() * 6.2832, l = r.range(44, 76); stem([[x, y], [x + Math.cos(q) * l, y + Math.sin(q) * l]], 2.8, 96 + r.range(-12, 10), 34, (17 + layer * 8) * r.range(0.8, 1.2)); } } });
    const blades = (r, n, hw, hue, sat, light, wid, dry) => { for (let i = 0; i < n; i++) { const x = r.range(56, 456), lean = r.range(-hw, hw) * 0.5 + (x - 256) * 0.24, h = r.range(190, 500) * (1 - 0.22 * Math.pow(Math.abs(x - 256) / 200, 1.6)), b = light * (0.6 + 0.6 * (i / n)) * r.range(0.85, 1.15), w = wid * r.range(0.7, 1.2), hh = r.chance(dry) ? 48 : hue + r.range(-9, 9), mx = x + lean * 0.35, my = 512 - h * 0.62, tx = x + lean, ty = 512 - h; c.fillStyle = hsl(hh, sat, b); c.beginPath(); c.moveTo(x - w, 512); c.quadraticCurveTo(mx - w * 0.9, my, tx, ty); c.quadraticCurveTo(mx + w * 0.9, my, x + w, 512); c.fill(); } };
    cell(C.grass, '#55652f', 17, (r) => blades(r, 150, 190, 80, 34, 29, 5.0, 0.16));
    cell(C.wild, '#4d632c', 18, (r) => { blades(r, 84, 200, 84, 34, 27, 6.4, 0.10); for (let i = 0; i < 15; i++) { const x = r.range(150, 360), l = r.range(-120, 120), h = r.range(300, 480); stem([[x, 512], [x + l * 0.5, 512 - h * 0.6], [x + l, 512 - h]], 3, 80, 34, 34); const cx = x + l, cy = 512 - h, f = r.pick([[52, 86, 56], [0, 0, 88], [330, 55, 70]]); for (let j = 0; j < 9; j++) { c.save(); c.translate(cx, cy); c.rotate(j * 0.698); c.fillStyle = hsl(...f); c.beginPath(); c.ellipse(10, 0, 10, 4, 0, 0, 7); c.fill(); c.restore(); } c.fillStyle = hsl(44, 85, 46); c.beginPath(); c.arc(cx, cy, 5.5, 0, 7); c.fill(); } });
    cell(C.beach, '#54733a', 19, (r) => { for (let layer = 0; layer < 3; layer++) for (let i = 0; i < 46; i++) { const a = r() * 6.2832, d = Math.sqrt(r()) * 205, x = 256 + Math.cos(a) * d, y = 256 + Math.sin(a) * d, s = r.range(22, 36); for (const q of [-0.55, 0.55]) leaf(x, y, a + q, s * 1.3, s * 0.95, 96 + r.range(-8, 8), 34, (22 + layer * 9) * r.range(0.85, 1.15), 0.72); } for (let i = 0; i < 9; i++) { const a = r() * 6.2832, d = Math.sqrt(r()) * 180, x = 256 + Math.cos(a) * d, y = 256 + Math.sin(a) * d; c.fillStyle = hsl(332, 58, 76); c.beginPath(); c.arc(x, y, 22, 0, 7); c.fill(); c.fillStyle = hsl(335, 40, 90); for (let j = 0; j < 5; j++) { c.save(); c.translate(x, y); c.rotate(j * 1.2566); c.fillRect(0, -1.8, 20, 3.6); c.restore(); } c.fillStyle = hsl(52, 60, 80); c.beginPath(); c.arc(x, y, 5, 0, 7); c.fill(); } });
    cell(C.agapanthus, '#52733a', 20, (r) => { for (let i = 0; i < 34; i++) { const x = r.range(205, 307), l = r.range(-235, 235), h = r.range(120, 250), w = 9, b = r.range(24, 42); c.fillStyle = hsl(92 + r.range(-8, 8), 42, b); c.beginPath(); c.moveTo(x - w, 512); c.quadraticCurveTo(x + l * 0.45 - w, 512 - h * 1.35, x + l, 512 - h * 0.55); c.quadraticCurveTo(x + l * 0.45 + w, 512 - h * 1.1, x + w, 512); c.fill(); } for (let i = 0; i < 5; i++) { const x = 226 + i * 15, tx = 80 + i * 88 + r.range(-14, 14), ty = r.range(66, 150); stem([[x, 512], [(x + tx) / 2 + 4, 300], [tx, ty]], 6, 92, 34, 34); for (let j = 0; j < 46; j++) { const a = r() * 6.2832, d = 10 + Math.sqrt(r()) * 50; leaf(tx + Math.cos(a) * d * 0.55, ty + Math.sin(a) * d * 0.5, a, 26, 9, 236 + r.range(-8, 12), 48, r.range(44, 70), 0.6); } } });
    cell(C.hydrangea, '#4e6e3a', 21, (r) => { cluster(r, { twigs: 9, reach: 196, per: 5, len: 88, wid: 40, hue: 96, sat: 38, light: 31 }); for (let i = 0; i < 6; i++) { const a = i * 1.047 + r.range(-0.2, 0.2), d = i ? r.range(105, 160) : 20, x = 256 + Math.cos(a) * d, y = 256 + Math.sin(a) * d, R = r.range(44, 60), h = r.pick([214, 222, 236, 262]); c.fillStyle = hsl(h, 38, 48); c.beginPath(); c.arc(x, y, R * 0.9, 0, 7); c.fill(); for (let j = 0; j < 60; j++) { const q = r() * 6.2832, e = Math.sqrt(r()) * R, fx = x + Math.cos(q) * e, fy = y + Math.sin(q) * e, b = 74 - (e / R) * 16 - Math.sin(q) * -8; for (let m = 0; m < 4; m++) { c.save(); c.translate(fx, fy); c.rotate(q + m * 1.571); c.fillStyle = hsl(h + r.range(-8, 8), 48, b); c.beginPath(); c.ellipse(5.4, 0, 5.4, 4.4, 0, 0, 7); c.fill(); c.restore(); } } } });
    cell(C.conifer, '#36502c', 22, (r) => cluster(r, { twigs: 13, reach: 215, per: 13, len: 34, wid: 8, hue: 108, sat: 30, light: 25, spread: 0.7 }));
    cell(C.fan, '#4c6b32', 23, (r) => { for (const layer of [0, 1]) for (let i = 0; i < 40; i++) { const a = -2.75 + (i / 39) * 5.5 - 1.5708, l = 236 * (1 - 0.10 * Math.abs(i / 19.5 - 1)) * r.range(0.9, 1.03); leaf(256, 262, a, l, 15, 92 + r.range(-8, 8), 36, (layer ? 35 : 24) * r.range(0.86, 1.14), 0.42); } });
    out.push(c.getImageData(0, 0, size, size).data);
  }
  const d = new Uint8Array(size * size * 4); for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const s = (y * size + x) * 4, t = ((size - 1 - y) * size + x) * 4; d[t] = out[0][s]; d[t + 1] = out[0][s + 1]; d[t + 2] = out[0][s + 2]; d[t + 3] = out[1][s]; }
  const e = new Uint8Array(size * size * 2); for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const s = (y * size + x) * 4, t = ((size - 1 - y) * size + x) * 2; e[t] = out[2][s]; e[t + 1] = out[2][s + 1]; }
  const make = (data, format) => { const t = new DataTexture(data, size, size, format, UnsignedByteType); t.generateMipmaps = true; t.minFilter = LinearMipmapLinearFilter; t.magFilter = LinearFilter; t.anisotropy = 4; t.needsUpdate = true; return t; };
  const map = make(d, RGBAFormat); map.colorSpace = SRGBColorSpace; return { map, tilt: make(e, RGFormat) };
}

/**
 * 葉の素材。頂点 aux = (u, v, しなり, 遮蔽) / インスタンス iTint = (r, g, b, 揺れ幅), iCell = (列, 行, 大きな形の法線 x, z)
 * 戻り値の shade は影だけを落とす代理用
 */
function foliageMaterial(U, size) {
  const m = new MeshPhysicalNodeMaterial(); m.name = 'veg:leaf'; m.side = DoubleSide; m.alphaTest = 0.44; m.specularIntensity = 0.42;
  const aux = attribute('aux', 'vec4'), tint = attribute('iTint', 'vec4'), cell = attribute('iCell', 'vec4'), uv = varying(vec2(cell.x.add(aux.x), float(GRID - 1).sub(cell.y).add(aux.y)).div(GRID)), { map, tilt } = drawLeaves(size);
  // 風: 場所ごとに位相の違うゆっくりした揺れ + 突風の包絡 + 葉先の細かなふるえ
  const p = positionLocal, t = U.time, w = normalize(U.wind.add(vec3(1e-4, 0, 0))), along = dot(p.xz, w.xz);
  const gust = sin(t.mul(0.31).sub(along.mul(0.045))).mul(0.5).add(0.5).mul(0.65).add(0.35), slow = sin(t.mul(1.25).sub(along.mul(0.42)).add(p.y.mul(0.35))).mul(0.6).add(sin(t.mul(2.1).add(p.x.mul(0.63)).add(p.z.mul(0.47))).mul(0.4));
  const flut = vec3(sin(t.mul(5.3).add(p.x.mul(6.1)).add(p.y.mul(4.3))), sin(t.mul(4.6).add(p.z.mul(7.3)).add(p.x.mul(3.1))), sin(t.mul(6.1).add(p.y.mul(6.7)).add(p.z.mul(2.9))));
  const k = aux.z.mul(tint.a).mul(U.windPower).mul(gust), swayed = p.add(w.mul(slow.mul(0.8).add(0.45)).mul(k)).add(vec3(0, -0.35, 0).mul(k).mul(k)).add(flut.mul(k.mul(0.14).add(aux.z.mul(0.004))));
  // 揺れた位置を前フレームの位置としても使う。変位を速度と取り違えて葉がにじむのを防ぐ
  m.positionNode = Fn(() => { const q = swayed.toVar(); positionPrevious.assign(q); return q; })(); m.castShadowPositionNode = swayed;
  const s = texture(map, uv).bias(U.mipBias.mul(0.7)), lf = texture(tilt, uv).bias(U.mipBias.mul(0.7)).rg.mul(255 / 127).sub(128 / 127).toVar(), g = uv.mul(size), dx = dFdx(g), dy = dFdy(g), mip = max(log2(max(max(dot(dx, dx), dot(dy, dy)), 1e-6)).mul(0.5), 0), alpha = s.a.mul(mip.mul(0.24).add(1));
  const big = vec3(cell.z, max(float(1).sub(cell.z.mul(cell.z)).sub(cell.w.mul(cell.w)), 0).sqrt(), cell.w), soft = varying(normalLocal.mul(0.42).add(big.mul(0.74))).normalize();
  // 茂み全体の丸みに、葉 1 枚ごとの向きを足す。面の接線は画面上の微分から求める
  const px = dFdx(positionWorld), py = dFdy(positionWorld), ux = dFdx(uv), uy = dFdy(uv), det = ux.x.mul(uy.y).sub(ux.y.mul(uy.x)), sg = sign(det).add(1e-6), Tu = normalize(px.mul(uy.y).sub(py.mul(ux.y)).mul(sg).add(1e-7)), Tv = normalize(py.mul(ux.x).sub(px.mul(uy.x)).mul(sg).add(1e-7));
  const n = normalize(soft.add(Tu.mul(lf.x)).add(Tv.mul(lf.y))).toVar();
  const ao = varying(aux.w), raw = s.rgb.mul(varying(tint.rgb)), col = mix(vec3(dot(raw, vec3(0.30, 0.59, 0.11))), raw, 0.80).mul(vec3(0.96, 0.93, 0.96)).mul(ao); // 潮風にさらされた葉の、少しくすんだ緑
  m.colorNode = vec4(col, alpha); m.roughnessNode = float(0.58); m.metalnessNode = float(0); m.normalNode = normalize(cameraViewMatrix.transformDirection(n));
  const V = normalize(cameraPosition.sub(positionWorld)), L = U.lightDir, back = pow(clamp(dot(V, L.negate()), 0, 1), 3).mul(0.46).add(clamp(dot(n, L).negate(), 0, 1).mul(0.22)).add(0.03);
  m.emissiveNode = col.mul(vec3(0.98, 1.12, 0.46)).mul(U.lightColor).mul(back).mul(ao.mul(ao)).div(Math.PI);
  const shade = new MeshBasicNodeMaterial(); shade.name = 'veg:shade'; shade.side = DoubleSide; shade.alphaTest = 0.4; shade.colorNode = vec4(0, 0, 0, alpha); shade.castShadowPositionNode = swayed; shade.positionNode = Fn(() => { const q = vec3(0, -40, 0).toVar(); positionPrevious.assign(q); return q; })();
  return { leaf: m, shade };
}

// ───────────────────────── 基本形 ─────────────────────────

class Mesher {
  constructor() { this.p = []; this.n = []; this.a = []; this.i = []; }
  v(p, n, a) { this.p.push(...p); this.n.push(...n); this.a.push(...a); return this.p.length / 3 - 1; }
  geometry() { const g = new BufferGeometry(); g.setAttribute('position', new Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new Float32BufferAttribute(this.n, 3)); g.setAttribute('aux', new Float32BufferAttribute(this.a, 4)); g.setIndex(this.i); return g; }
}
/** 葉塊: 半径 1 の球面に、中央を膨らませた葉面を並べる */
function clump(n, size, seed, fan = true) {
  const m = new Mesher(), r = rng(seed);
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * (i + 0.5)) / n, a = i * 2.39996 + r.range(-0.3, 0.3), q = Math.sqrt(1 - y * y), d = [Math.cos(a) * q, y * 0.9, Math.sin(a) * q], c = mul(d, r.range(0.30, 0.66));
    let f = nrm([d[0] + r.range(-0.9, 0.9), d[1] + r.range(-0.5, 0.9), d[2] + r.range(-0.9, 0.9)]); const roll = r() * 6.2832; let s = nrm(crs(Math.abs(f[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], f)); const u0 = crs(f, s), S = add(mul(s, Math.cos(roll)), u0, Math.sin(roll)), T = crs(f, S), h = size * r.range(0.85, 1.15);
    const nor = (p) => nrm(add(nrm(p), [0, 0.35, 0])), ao = (p) => { const l = Math.hypot(...p); return Math.min(1, 0.66 + 0.28 * Math.min(1, l) + 0.13 * p[1]); };
    const corner = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, z]) => { const p = add(add(add(c, S, x * h), T, z * h), f, -0.16 * h); return m.v(p, nor(p), [x * 0.485 + 0.5, z * 0.485 + 0.5, 0.75 + 0.25 * p[1], ao(p)]); });
    if (fan) { const p = add(c, f, 0.12 * h), o = m.v(p, nor(p), [0.5, 0.5, 0.7, ao(p) * 0.94]); for (let k = 0; k < 4; k++) m.i.push(corner[k], corner[(k + 1) % 4], o); } else m.i.push(corner[0], corner[1], corner[2], corner[0], corner[2], corner[3]);
  }
  return m.geometry();
}
/** 草の株: 交差する 3 枚、上半分がしなる */
function tuft() {
  const m = new Mesher(); for (let i = 0; i < 3; i++) { const a = (i * Math.PI) / 3 + 0.2, c = Math.cos(a), s = Math.sin(a), o = (i - 1) * 0.08, row = [0, 0.5, 1].map((v) => [-0.5, 0.5].map((u) => { const b = v * v * 0.10; return m.v([c * u - s * (o + b), v, s * u + c * (o + b)], nrm([c * u * 0.5, 1, s * u * 0.5]), [u * 0.97 + 0.5, v * 0.97 + 0.012, v * v, 0.70 + 0.30 * Math.min(1, v * 1.5)]); })); for (let j = 0; j < 2; j++) m.i.push(row[j][0], row[j][1], row[j + 1][1], row[j][0], row[j + 1][1], row[j + 1][0]); }
  return m.geometry();
}
/** 壁に沿って垂れる蔓 1 本 (幅 1・長さ 1)。上端は天端に掛かり、+Z が壁の表。葉の列は iCell.x の小数部で選ぶ */
function strand() {
  const m = new Mesher(), prof = [[-0.16, 0.03, 0.0], [0.02, 0.035, 0.10], [0.055, -0.12, 0.24], [0.045, -0.55, 0.62], [0.03, -1.0, 1.0]];
  const row = prof.map(([z, y, v], j) => [-0.5, 0.5].map((u) => m.v([u + (j === 4 ? 0.12 : 0), y, z + (u > 0 ? 0.02 : 0)], nrm([u * 0.8, 0.5, 1]), [0.0625 + u * 0.118, 1 - v * 0.985 - 0.008, v * v * 0.6, 1 - 0.18 * v])));
  for (let j = 0; j < 4; j++) m.i.push(row[j + 1][0], row[j + 1][1], row[j][1], row[j + 1][0], row[j][1], row[j][0]);
  return m.geometry();
}
/** ヤシの葉 1 枚 (+Z へ長さ 1 で伸び、先が垂れる)。葉面は V 字に折り、2 組重ねる */
function frond() {
  const m = new Mesher(), N = 9; for (const [fold, w, lift] of [[0.55, 0.165, 0], [-0.25, 0.155, 0.004]]) for (const s of [-1, 1]) { const rows = []; for (let i = 0; i <= N; i++) { const t = i / N, y = 0.34 * t - 0.74 * t * t * t + lift, z = t * (1 - 0.18 * t * t), tw = Math.sin(t * 5) * 0.02, e = [s * w, w * fold - 0.05 * t, 0]; const a = [tw, y, z], b = [tw + e[0], y + e[1], z]; const n = nrm([s * 0.35, 1, 0.15]); rows.push([m.v(a, n, [t * 1.97 + 0.01, 0.5, t * t, 0.62 + 0.38 * t]), m.v(b, n, [t * 1.97 + 0.01, 0.5 + s * 0.485, t * t * 1.15, 0.72 + 0.28 * t])]); } for (let i = 0; i < N; i++) m.i.push(rows[i][0], rows[i][1], rows[i + 1][1], rows[i][0], rows[i + 1][1], rows[i + 1][0]); }
  return m.geometry();
}

const UP = [0, 1, 0], ONE_REGION = () => 0;
/** 1 種類の形を溜めて InstancedMesh にする。region が返す番号ごとに分け、視野外の区画をまとめて省く */
class Pool {
  constructor(name, geo, { cast = false, region = ONE_REGION } = {}) { Object.assign(this, { name, geo, cast, region, parts: new Map() }); }
  /** cell: セル番号, n: 大きな形 (樹冠・斜面・生垣の面) の外向き法線, sub: 蔦の列 (0〜7) */
  put(pos, q, s, cell, tint, sway, n = UP, sub = 0) {
    const key = this.region(pos[0], pos[2]); let b = this.parts.get(key); if (!b) this.parts.set(key, (b = { m: [], t: [], c: [] }));
    _m.compose(_v.set(...pos), q, _s.set(...(Array.isArray(s) ? s : [s, s, s]))); b.m.push(..._m.elements); b.t.push(tint[0], tint[1], tint[2], sway); b.c.push((cell % GRID) + sub / 8, Math.floor(cell / GRID), n[0], n[2]);
  }
  meshes(mat) {
    const out = []; for (const [key, b] of this.parts) {
      const n = b.c.length / 4, g = this.geo.clone(); g.setAttribute('iTint', new InstancedBufferAttribute(new Float32Array(b.t), 4)); g.setAttribute('iCell', new InstancedBufferAttribute(new Float32Array(b.c), 4));
      const o = new InstancedMesh(g, mat, n); o.instanceMatrix.array.set(b.m); o.instanceMatrix.needsUpdate = true; o.name = `${this.name}-${key}`; o.castShadow = this.cast; o.receiveShadow = !this.cast || this.name === 'veg-frond'; o.computeBoundingSphere(); o.boundingSphere.radius += 0.6; o.matrixAutoUpdate = false; out.push(o);
    }
    this.parts.clear(); return out;
  }
}
const _m = new Matrix4(), _v = new Vector3(), _s = new Vector3(), _q = new Quaternion(), _q2 = new Quaternion(), _X = new Vector3(1, 0, 0), _Y = new Vector3(0, 1, 0);
const spin = (r) => _q.setFromAxisAngle(_Y, r() * 6.2832).multiply(_q2.setFromAxisAngle(_X, r.range(-0.4, 0.4)));
const vary = (r, c, a = 0.12, h = 0.1) => { const b = 1 + r.range(-a, a), w = r.range(-h, h); return [c[0] * b * (1 + w), c[1] * b, c[2] * b * (1 - w)]; };

// ───────────────────────── 樹木 ─────────────────────────

const BARK = [0.62, 0.52, 0.42];
/** 広い地形に合わせた色むら: 潮風と乾きで枯れ色に寄る場所 (0 = みずみずしい, 1 = 枯れ) */
const dryness = (x, z) => Math.min(1, Math.max(0, 0.42 + 0.30 * Math.sin(x * 0.23 + 1.1) * Math.sin(z * 0.19 + 0.4) + 0.24 * Math.sin(x * 0.61 - z * 0.47 + 0.8) + 0.12 * Math.sin(x * 1.7 + z * 1.3)));
const GREEN = [0.98, 1.10, 0.92], STRAW = [1.55, 1.27, 0.86];
const grassTint = (r, x, z, k = 1) => vary(r, blend(GREEN, STRAW, Math.pow(dryness(x, z), 1.7) * k), 0.17, 0.09);

/** 葉塊の影の代理。葉塊そのものより粗く、少ない枚数で木漏れ日の粒を作る */
const shade = (P, p, s, cell, sway = 0.04) => { P.shade.put(p, _q, s, cell, WHITE, sway); };
const WHITE = [1, 1, 1];

/**
 * 広葉樹・松。枝先に「枝葉の房」(lobe) を置き、その表面へ葉塊を散らす。
 * 海からの風で樹冠は内陸 (−Z) へ流れる
 */
function tree(P, x, z, h, kind, r, near, cast = near) {
  const g = groundY(x, z), pine = kind === 'pine', bark = near ? P.bark : P.barkFar, lean = [r.range(-0.12, 0.12), 0, -r.range(0.05, pine ? 0.42 : 0.2)], R = h * (pine ? 0.36 : r.range(0.34, 0.42)), r0 = 0.045 * h * (pine ? 0.75 : 0.62), hue = vary(r, kind === 'dark' ? [0.74, 0.84, 0.80] : [0.92, 0.96, 0.92], 0.18, 0.13), cell = pine ? C.pine : kind === 'dark' ? C.conifer : r.chance(0.22) ? C.broadNew : C.broad;
  const at = (t) => [x + lean[0] * h * t * t + Math.sin(t * 4 + x) * 0.035 * h * (pine ? 1.6 : 1), g - 0.25 + h * t, z + lean[2] * h * t * t + Math.cos(t * 3.4 + z) * 0.03 * h * (pine ? 1.6 : 1)], top = pine ? 0.92 : 0.72, mid = at(pine ? 0.68 : 0.60);
  const n = near ? 8 : 3; bark.trim.tube(Array.from({ length: n + 1 }, (_, i) => at((i / n) * top)), Array.from({ length: n + 1 }, (_, i) => r0 * (1 - 0.72 * (i / n)) * (i === 0 ? 1.35 : 1)), near ? 7 : 4, mul(BARK, r.range(0.75, 1.1)));
  const lobes = [], L = near ? 9 : pine ? 5 : 4; for (let i = 0; i < L; i++) { const t = pine ? 0.42 + 0.56 * (i / (L - 1)) : 0.46 + 0.46 * (i / (L - 1)) + r.range(-0.04, 0.04), a = i * 2.4 + r.range(-0.5, 0.5), d = R * (i === L - 1 ? 0.14 : pine ? 1.05 - 0.75 * (i / (L - 1)) : r.range(0.42, 0.82)), o = at(Math.min(top, t * 0.86)), c = add(at(t), [Math.cos(a) * d, r.range(-0.06, 0.06) * h, Math.sin(a) * d]); lobes.push({ c, rad: pine ? R * r.range(0.40, 0.56) : R * r.range(0.40, 0.66), f: pine ? 0.34 : 0.78 }); if (near) bark.trim.tube([o, add(lerp3(o, c, 0.55), [0, 0.05 * h * (pine ? 0.3 : 1), 0]), c], [r0 * 0.36, r0 * 0.24, r0 * 0.08], 4, mul(BARK, 0.85)); }
  const pool = near ? P.near : P.far, cs = near ? 0.62 : 1.15, per = near ? (pine ? 6 : 8) : pine ? 4 : 5;
  for (const { c, rad, f } of lobes) {
    for (let i = 0; i < per; i++) {
      const y = 1 - (1.55 * (i + 0.5)) / per, a = i * 2.39996 + r() * 0.9, q = Math.sqrt(Math.max(0, 1 - y * y)), sprig = near && r.chance(0.2), e = sprig ? 1.02 : 0.72, p = [c[0] + Math.cos(a) * q * rad * e, c[1] + y * rad * f * e, c[2] + Math.sin(a) * q * rad * e], s = rad * cs * (sprig ? r.range(0.42, 0.62) : r.range(0.78, 1.2));
      // 樹冠の中心から外を向く法線と、内側ほど暗い遮蔽
      const v = sub(p, mid), d = Math.hypot(...v), depth = (0.76 + 0.24 * Math.min(1, Math.max(0, (p[1] - g) / h))) * (0.60 + 0.40 * Math.min(1, d / (R * 0.95)));
      pool.put(p, spin(r), pine ? [s * 1.05, s * 0.62, s * 1.05] : [s, s * 0.86, s], cell, mul(vary(r, hue, 0.12, 0.06), depth), 0.05 + 0.012 * (p[1] - g), nrm(add(v, [0, R * 0.25, 0])));
    }
    if (cast) { spin(r); shade(P, c, [rad * 1.12, rad * f * 1.12, rad * 1.12], cell, 0.06); }
  }
}

/** フェニックス。幹に葉柄の跡、冠に弓なりの羽状葉 */
function palm(P, x, z, h, len, count, r, lean = [0, 0]) {
  const bark = P.bark, g = groundY(x, z), at = (t) => [x + lean[0] * t * t, g - 0.2 + (h + 0.2) * t, z + lean[1] * t * t], r0 = 0.2 * (len / 2.4), n = 12, c = [0.60, 0.50, 0.38];
  bark.trim.tube(Array.from({ length: n + 1 }, (_, i) => at(i / n)), Array.from({ length: n + 1 }, (_, i) => r0 * (i === 0 ? 1.3 : i > n - 3 ? 1.28 : 0.95 + (i % 2) * 0.05)), 12, c);
  const scars = Math.round(h * 26); for (let i = 0; i < scars; i++) { const t = (i + 0.5) / scars, a = i * 2.39996, p = at(t), d = [Math.cos(a), 0, Math.sin(a)], s = [-d[2], 0, d[0]], w = r0 * (t > 0.8 ? 0.6 : 0.44); bark.trim.obox(add(p, d, r0 * (t > 0.8 ? 1.22 : 0.95)), mul(s, w * 0.62), nrm([d[0] * 0.55, 1, d[2] * 0.55]).map((v) => v * 0.075), mul(d, 0.045), mul(c, r.range(0.6, 1.15)), 'zy'); }
  const top = at(1); for (let i = 0; i < count; i++) { const t = i / count, a = i * 2.39996 + r.range(-0.15, 0.15), pitch = -1.25 + 1.75 * Math.pow(t, 0.9) + r.range(-0.08, 0.08), l = len * (0.82 + 0.26 * Math.sin(Math.PI * Math.min(1, t + 0.18))) * r.range(0.92, 1.06); _q.setFromAxisAngle(_Y, a).multiply(_q2.setFromAxisAngle(_X, pitch)); const dry = t > 0.93 ? [1.5, 0.95, 0.55] : t < 0.25 ? [1.06, 1.08, 0.9] : [0.92, 0.98, 0.95], e = Math.max(0, Math.cos(pitch)); P.frond.put(add(top, [Math.sin(a) * r0 * 0.5, 0.1 - 0.35 * t, Math.cos(a) * r0 * 0.5]), _q, [l * 1.02, l, l], C.frond, vary(r, dry, 0.1, 0.05), 0.1 * len * 0.4, nrm([Math.sin(a) * 0.6 * e, 1, Math.cos(a) * 0.6 * e])); }
}

// ───────────────────────── 配置 ─────────────────────────

/** 坂の途中の定点 (VIEWPOINTS.hill) から見て、頂部 top の植物が踏切・海・水平線に掛かるか */
const blocks = (() => {
  const { pos, look, fov } = VIEWPOINTS.hill, F = nrm(sub(look, pos)), S = nrm(crs(F, UP)), V = crs(S, F), T = Math.tan((fov * Math.PI) / 360);
  return (x, z, top, rad = 0) => {
    const d = [x - pos[0], top - pos[1], z - pos[2]], w = d[0] * F[0] + d[1] * F[1] + d[2] * F[2]; if (w < 0.6 || z > -6) return false;
    const u = (d[0] * S[0] + d[2] * S[2] - rad) / (w * T * 1.7778), v = (d[0] * V[0] + d[1] * V[1] + d[2] * V[2]) / (w * T); if (u < -0.24 || u > 0.92) return false;
    return v > (u < 0.52 ? 0.04 : 0.04 + (u - 0.52) * 1.5);
  };
})();
const free = (x, z, m = 1.2) => corridorSD(x, z) > m && buildingSD(x, z) > m;
/** 坂の近くだけ影を落とす */
const nearHill = (x, z) => Math.hypot(x + 6, z + 32) < 46;

function plantTrees(P, Q) {
  const r = rng(2024), spots = [], ok = (x, z, d) => spots.every(([a, b, e]) => Math.hypot(a - x, b - z) > (d + e) * 0.5);
  const scatter = (x0, x1, z0, z1, n, h0, h1, gap, near, kinds, m = 1.6) => { for (let i = 0, made = 0; i < n * 14 && made < n; i++) { const x = r.range(x0, x1), z = r.range(z0, z1); if (!free(x, z, m) || !ok(x, z, gap)) continue; const h = r.range(h0, h1), g = groundY(x, z); if (blocks(x, z, g + h, h * 0.4)) continue; spots.push([x, z, gap]); tree(P, x, z, h, r.pick(kinds), r, near, near || nearHill(x, z)); made++; } };
  // 坂の西の斜面: 縁から離すほど高くし、道へ覆いかぶさらない程度に連ねる
  for (let i = 0, made = 0, n = Math.round(11 * Q); i < 160 && made < n; i++) { const z = r.range(-74, -31), d = r.range(2.6, 10), x = westEdgeX(z, 0) - d; if (!free(x, z, 2.2) || !ok(x, z, 4.4)) continue; const h = r.range(2.6, 3.4) + d * 0.22, g = groundY(x, z); if (blocks(x, z, g + h, h * 0.4)) continue; spots.push([x, z, 4.4]); tree(P, x, z, h, r.pick(['broad', 'dark', 'broad', 'pine']), r, z > -62, true); made++; }
  // 西の高台 / 脇道の北の斜面 / 東の住宅の間
  scatter(-31, -19, -60, -29, Math.round(8 * Q), 4.0, 6.6, 3.6, true, ['broad', 'broad', 'dark', 'pine'], 2); scatter(-46, -28, -34, -26, Math.round(6 * Q), 3.6, 5.6, 3.4, true, ['broad', 'dark'], 1.2);
  scatter(4, 40, -56, -37, Math.round(8 * Q), 3.6, 6.2, 4, true, ['broad', 'pine', 'broad'], 1.8);
  scatter(44, 104, -62, -29.5, Math.round(26 * Q), 4.2, 7.6, 4, false, ['broad', 'broad', 'dark', 'pine'], 1.5); scatter(22, 100, -80, -48, Math.round(20 * Q), 4.5, 7.5, 4.5, false, ['broad', 'dark'], 2);
  scatter(-60, -22, -110, -63, Math.round(28 * Q), 4.5, 8, 4.4, false, ['broad', 'dark', 'broad'], 2); scatter(-8, 30, -128, -96, Math.round(18 * Q), 4.5, 7.5, 4.6, false, ['broad', 'dark'], 2);
  // 背後の丘は大きめの樹冠を並べる
  scatter(-230, 230, -300, -132, Math.round(330 * Q), 8, 13.5, 8, false, ['broad', 'broad', 'dark'], 3); scatter(-230, -98, -130, -30, Math.round(58 * Q), 6, 10, 6.4, false, ['broad', 'dark'], 3); scatter(104, 235, -130, -36, Math.round(66 * Q), 5.5, 9.5, 6.4, false, ['broad', 'dark'], 3);
  // 公園の松 1 本 (低く横へ張る)
  tree(P, -26.5, -17.2, 5.4, 'pine', rng(5), true);
  // 庭木
  const rg = rng(77); for (const p of PLOTS) { if (Math.abs(p.cx) > 105 || p.type !== 'house') continue; const near = Math.hypot(p.cx, p.cz + 20) < 50; for (let i = 0; i < 3; i++) { const sx = rg.chance(0.5) ? 1 : -1, sz = rg.chance(0.5) ? 1 : -1, [x, z] = rg.chance(0.5) ? p.toWorld(sx * (p.w / 2 + 0.95), rg.range(-0.4, 0.4) * p.d) : p.toWorld(rg.range(-0.4, 0.4) * p.w, sz * (p.d / 2 + 1.15)); if (corridorSD(x, z) < 0.6 || buildingSD(x, z) < 0.6 || !rg.chance(Q + 0.2)) continue; const g = groundY(x, z), s = rg.range(0.55, 0.85), cell = rg.pick([C.small, C.broad, C.hydrangea, C.broadNew]), c = vary(rg, [0.94, 0.96, 0.94], 0.12, 0.12); const m = cell === C.hydrangea ? 2 : rg.pick([2, 3, 4]); for (let j = 0; j < m; j++) (near ? P.near : P.far).put([x + rg.range(-0.25, 0.25), g + s * 0.7 + j * s * (cell === C.hydrangea ? 0.35 : 0.85), z + rg.range(-0.25, 0.25)], spin(rg), s * (1.05 - j * 0.12) * (near ? 1 : 1.25), cell, vary(rg, c, 0.08, 0.04), 0.03 + j * 0.012); if (near) shade(P, [x, g + s * 0.7 + (m - 1) * s * 0.42, z], [s, s * (0.8 + m * 0.3), s], cell); if (m > 2) (near ? P.bark : P.barkFar).trim.cyl([x, g - 0.2, z], [x, g + m * s * 0.7, z], 0.05, 0.03, 5, BARK); } }
}

/** 公園の生垣・低木、崖の上の庭 */
function plantGardens(P, Q) {
  const r = rng(314), y0 = PARK.y, core = [0.11, 0.16, 0.065];
  /** 刈り込んだ生垣。芯の箱の側面と天端へ、刈り跡のわずかな凹凸を残して葉塊をまく */
  const hedge = (ax, az, bx, bz, w = 0.92, h = 1.1) => {
    const L = Math.hypot(bx - ax, bz - az), d = [(bx - ax) / L, 0, (bz - az) / L], s = [-d[2], 0, d[0]], n = Math.round(L * (8 + 22 * Q)), up = Math.sqrt(1.5 - 0.5 * Q); P.bark.trim.beam([ax + d[0] * 0.2, y0 + h * 0.42, az + d[2] * 0.2], [bx - d[0] * 0.2, y0 + h * 0.42, bz - d[2] * 0.2], w * 0.52, h * 0.76, core);
    for (let i = 0; i < n; i++) { const end = i < 10 ? (i & 1) : -1, k = end >= 0 ? end + (end ? -1 : 1) * r() * 0.14 / L : (i + r()) / n, face = end >= 0 ? r() * 0.72 : r(), wob = 0.045 * Math.sin(k * L * 1.7) + 0.03 * Math.sin(k * L * 4.3 + 1), side = face < 0.36 ? -1 : face < 0.72 ? 1 : 0, o = end >= 0 ? r.range(-0.42, 0.42) * w : side ? side * (w * r.range(0.27, 0.41) + wob * 0.6) : r.range(-0.4, 0.4) * w, y = side ? r.range(0.10, 0.90) * h : h * 0.90 + wob, p = [ax + (bx - ax) * k + s[0] * o, y0 + y, az + (bz - az) * k + s[2] * o], v = end >= 0 ? nrm([d[0] * (end ? 1 : -1), 0.35, d[2] * (end ? 1 : -1)]) : side ? nrm([s[0] * side, 0.35, s[2] * side]) : UP; P.near.put(p, spin(r), [r.range(0.24, 0.38) * up, r.range(0.18, 0.28) * up, r.range(0.24, 0.38) * up], C.small, vary(r, mul([0.90, 0.95, 0.88], 0.66 + 0.40 * (y / h)), 0.14, 0.08), 0.018 + (y / h) * 0.02, v); }
  };
  hedge(PARK.x0 + 0.7, PARK.z1 - 0.75, PARK.x1 - 0.7, PARK.z1 - 0.75); hedge(PARK.x1 - 0.75, PARK.z1 - 1.4, PARK.x1 - 0.75, -18.6); hedge(PARK.x0 + 0.75, PARK.z0 + 1, PARK.x0 + 0.75, PARK.z1 - 1.4, 0.8, 1.0);
  const bush = (x, z, s, cell, c = [0.94, 0.97, 0.92], n = 3, up = 0.55) => { const g = groundY(x, z); for (let i = 0; i < n; i++) { const a = i * 2.4 + r(), d = n > 1 ? s * 0.55 : 0, k = s * r.range(0.72, 1.15); P.near.put([x + Math.cos(a) * d, g + s * up * r.range(0.75, 1.15), z + Math.sin(a) * d], spin(r), [k, k * r.range(0.75, 1), k], cell, vary(r, c, 0.12, 0.08), 0.03, nrm([Math.cos(a) * 0.6, 1, Math.sin(a) * 0.6])); } shade(P, [x, g + s * up, z], [s * 1.35, s, s * 1.35], cell); };
  for (const [x, z, s, c] of [[-30, -20.6, 0.8, C.hydrangea], [-28.4, -21.3, 0.7, C.hydrangea], [-20, -21.4, 0.75, C.small], [-18.4, -21.6, 0.6, C.small], [-13.2, -21.2, 0.7, C.hydrangea], [-24, -14.2, 0.62, C.small], [-12, -15.4, 0.55, C.broadNew], [-30.8, -12, 0.6, C.small]]) bush(x, z, s, c);
  // 崖の上: ヤシ 2 本と、石張りの家の手前の庭
  palm(P, 6.7, -19.4, 3.1, 2.75, Math.round(78 * (0.35 + 0.65 * Q)), rng(8), [-0.35, 0.1]); palm(P, 8.3, -9.4, 1.7, 2.0, Math.round(58 * (0.35 + 0.65 * Q)), rng(9), [-0.2, 0.15]);
  for (let z = -24; z < -6; z += 1.15) { const x = eastEdgeX(z, 0) + r.range(1.0, 2.3); if (Math.hypot(x - 6.7, z + 19.4) < 0.8 || (z < -18 && x < 5.6)) continue; bush(x, z, r.range(0.36, 0.68), r.pick([C.small, C.hydrangea, C.broad, C.broadNew, C.small]), undefined, 2, 0.5); }
  for (let i = 0; i < 16; i++) { const x = r.range(6.8, 22), z = railZ(x) - 3.95 - r() * 0.7; if (!free(x, z, 0.25)) continue; bush(x, z, r.range(0.28, 0.46), r.pick([C.small, C.beach, C.broadNew]), undefined, 2, 0.4); }
  for (let i = 0; i < 26 * Q; i++) { const x = i < 9 ? r.range(6.8, 21) : r.range(6.2, 10), z = i < 9 ? -4.9 - r() * 0.5 : r.range(-17, -6.5); if (!free(x, z, 0.5)) continue; const s = r.range(0.6, 0.95); P.tuft.put([x, groundY(x, z) - 0.03, z], _q.setFromAxisAngle(_Y, r() * 6), [s * 1.05, s, s * 1.05], C.agapanthus, vary(r, [0.98, 0.98, 1.08], 0.08, 0.04), 0.06); }
  // 家の北側 (坂の上から見える壁の前) の植え込み。玄関の前は空ける
  for (let x = 11.4; x < 21.5; x += 1.05) { const z = -18.6 - r() * 0.6; if (free(x, z, 0.5) && Math.abs(x - 16.6) > 1.7) bush(x, z, r.range(0.5, 0.95), r.pick([C.broad, C.small, C.hydrangea, C.broadNew]), [0.90, 0.95, 0.92], 3, 0.62); }
}

/** 坂に沿う斜面を覆う藪: 葛の広がり・篠笹・低木を、場所の周期でまだらに入れ替える */
function plantSlopes(P, Q) {
  const r = rng(1717), step = 0.80 / Math.sqrt(Math.min(1, Q * 1.15));
  const band = (edgeX, dir, z0, z1, depth, dens) => {
    for (let z = z0; z > z1; z -= step) {
      const ex = edgeX(z, 0);
      for (let d = 0.35; d < depth; d += step * (1 + d * 0.035)) {
        if (!r.chance(dens(d))) continue;
        const pz = z + r.range(-0.45, 0.45) * step, x = ex + dir * (d + r.range(-0.4, 0.4) * step), sd = corridorSD(x, pz); if (sd < 0.22 || buildingSD(x, pz) < 0.7) continue;
        const g = groundY(x, pz), e = 0.6, n = nrm([groundY(x - e, pz) - groundY(x + e, pz), e * 1.7, groundY(x, pz - e) - groundY(x, pz + e)]), f = Math.sin(x * 0.55 + pz * 0.31 + 0.7) + 0.7 * Math.sin(pz * 0.83 - x * 0.37 + 2.2) + r.range(-0.35, 0.35), lush = 1 - 0.55 * dryness(x, pz), close = pz > -66, pool = close ? P.near : P.far, big = close ? 1 : 1.25;
        const behind = blocks(x, pz, g), fit = (h) => (behind ? (h < 1.3 ? 1 : 0.6) : blocks(x, pz, g + h, 0.4) ? (blocks(x, pz, g + h * 0.5, 0.3) ? 0 : 0.5) : 1);
        if (f > 0.55 && d > 0.8) { // 低木: 大小の葉塊を寄せる
          const s = Math.min(r.range(0.42, 0.88) * Math.min(1, 0.55 + d * 0.12), (sd + 0.3) / 1.2), k = fit(s * 1.6); if (!k) continue; const cell = r.pick([C.broad, C.small, C.broadNew, C.conifer, C.broad]), c = vary(r, [0.88 + 0.1 * lush, 0.94, 0.86], 0.18, 0.12), m = close ? 3 : 2;
          for (let j = 0; j < m; j++) { const a = j * 2.3 + f * 9, o = j ? s * 0.62 : 0, q = s * k * (j ? r.range(0.5, 0.85) : 1); pool.put([x + Math.cos(a) * o, g + q * (j ? 0.42 : 0.72), pz + Math.sin(a) * o], spin(r), [q * big, q * r.range(0.72, 1) * big, q * big], cell, mul(vary(r, c, 0.08, 0.05), j ? 0.88 : 1), 0.045, nrm(add(n, [Math.cos(a) * 0.45, 0.2, Math.sin(a) * 0.45]))); }
          if (close) shade(P, [x, g + s * k * 0.6, pz], [s * k * 1.25, s * k, s * k * 1.25], cell);
        } else if (f > -0.62) { // 葛: 地面を這う大きな葉の層
          const s = Math.min(r.range(0.72, 1.18), (sd + 0.28) / 1.1), k = fit(s * 0.6); if (!k) continue; _q.setFromUnitVectors(_Y, _v.set(...n)).multiply(_q2.setFromAxisAngle(_Y, r() * 6.2832)); pool.put([x, g + s * 0.12 * k + Math.max(0, 0.16 - sd * 0.1), pz], _q, [s * big, s * 0.46 * k, s * big], r.chance(0.8) ? C.kudzu : C.broad, vary(r, blend([0.72, 0.84, 0.70], [0.94, 0.90, 0.66], dryness(x, pz)), 0.17, 0.08), 0.03, n);
        } else for (let j = 0; j < 3; j++) { // 笹と枯れ草
          if (j === 2) { const s = r.range(0.5, 0.85); pool.put([x, g + s * 0.06, pz], spin(r), [s * big, s * 0.3, s * big], r.chance(0.5) ? C.kudzu : C.small, vary(r, [0.80, 0.84, 0.62], 0.16, 0.1), 0.02, n); break; }
          const s = r.range(0.45, 0.95), k = fit(s * 0.9); if (!k) continue; const px = x + r.range(-0.4, 0.4), qz = pz + r.range(-0.4, 0.4), dry = r.chance(0.3); if (corridorSD(px, qz) < 0.15) continue; P.tuft.put([px, groundY(px, qz) - 0.05, qz], _q.setFromAxisAngle(_Y, r() * 6.2832), [s * r.range(1, 1.4), s * k, s * r.range(1, 1.4)], dry ? C.grass : C.sasa, dry ? vary(r, [1.42, 1.16, 0.86], 0.14, 0.08) : vary(r, [0.92, 0.96, 0.88], 0.15, 0.1), 0.09, n);
        }
      }
    }
  };
  band(westEdgeX, -1, -23.6, -76, 12.5, (d) => (d < 9 ? 0.97 : 0.7)); band(eastEdgeX, 1, -46.6, -104, 5.5, (d) => 0.9 - d * 0.07);
  // 脇道の北の斜面と、校舎の裏手
  const patch = (x0, x1, z0, z1, n) => { for (let i = 0; i < n * Q; i++) { const x = r.range(x0, x1), z = r.range(z0, z1), g = groundY(x, z), s = r.range(0.45, 1); if (!free(x, z, 0.5) || (!blocks(x, z, g) && blocks(x, z, g + s, 0.4))) continue; const low = r.chance(0.5), p = [x, g + s * (low ? 0.15 : 0.5), z]; P.near.put(p, spin(r), low ? [s * 1.1, s * 0.45, s * 1.1] : [s, s * 0.85, s], low ? C.kudzu : r.pick([C.broad, C.small, C.broadNew, C.conifer]), vary(r, [0.90, 0.95, 0.85], 0.17, 0.12), 0.035); if (!low && nearHill(x, z)) shade(P, p, s, C.broad); } };
  patch(4, 34, -46, -33, 120); patch(-46, -21, -36, -23.6, 210);
}

/** 擁壁の天端から垂れる蔓。1 本ずつ長さを変え、壁の面に沿わせる */
function plantWalls(P, Q) {
  const r = rng(606);
  const hang = (edge, dens, long, lean = 0.02) => edge.forEach(([x, z, gx, gz], i) => {
    const a = edge[Math.max(0, i - 3)], b = edge[Math.min(edge.length - 1, i + 3)]; if (a[2] * b[2] + a[3] * b[3] < 0.86) return; // 角では壁から離れるので省く
    // 群落の濃さは壁沿いにゆっくり変わる
    const patch = Math.sin(x * 0.52 + z * 0.37 + 0.6) * 0.62 + Math.sin(z * 0.91 - x * 0.7 + 2) * 0.42 - 0.12; if (patch <= 0) return; const amt = Math.min(1, patch * 1.7);
    const top = terraceY(x + gx * 0.1, z + gz * 0.1) + 0.12, low = groundY(x - gx * 0.4, z - gz * 0.4), H = top - low; if (H < 0.6) return; const yaw = Math.atan2(-gx, -gz), out = nrm([-gx, 0.7, -gz]);
    const n = Math.floor(dens * Q * (0.35 + amt) + r()); for (let j = 0; j < n; j++) {
      const o = r.range(-0.24, 0.24), l = Math.min(H * 0.9, 0.14 + long * amt * Math.pow(r(), 1.9) * r.range(0.75, 1.1)), w = Math.min(0.30, Math.max(0.13, l * 0.2)) * r.range(0.85, 1.2); _q.setFromAxisAngle(_Y, yaw + r.range(-0.22, 0.22)).multiply(_q2.setFromAxisAngle(_X, -lean + r.range(-0.03, 0.01)));
      P.vine.put([x - gz * o - gx * 0.04, top + 0.055, z + gx * o - gz * 0.04], _q, [w, l, 1], C.ivy, vary(r, [0.92, 0.98, 0.90], 0.22, 0.12), 0.04 * l, out, Math.floor(r() * 8));
    }
    if (r() < 0.55 * Q * amt + 0.1) { const s = r.range(0.2, 0.42) * (0.6 + 0.4 * amt); P.near.put([x + gx * 0.2, top + s * 0.12, z + gz * 0.2], spin(r), [s * 1.2, s * 0.62, s * 1.2], r.chance(0.6) ? C.kudzu : C.small, vary(r, [0.86, 0.95, 0.84], 0.16, 0.1), 0.02, out); }
  });
  hang(traceEdge(westEdgeX(-23.6, 0), -23.6, 0, 0.42, 150, 1).filter(([x, z]) => z < -23.5 && z > -80), 11, 1.7); hang(traceEdge(eastEdgeX(-47, 0), -47, 0, 0.45, 130, -1).filter(([x, z]) => z < -46.5 && x < 2), 9, 1.5);
  hang(traceEdge(eastEdgeX(-18, 0), -18, 0, 0.42, 110, 1).filter(([x]) => x < 48), 5, 0.75, 0.16); hang(traceEdge(-6, -38.5, 0, 0.45, 60, -1).filter(([x, z]) => z < -36 && x > -6), 5, 1.1);
}

function plantGrass(P, Q) {
  const r = rng(99), clumpy = (x, z) => Math.sin(x * 0.9 + 1.3) * Math.sin(z * 0.77) + Math.sin(x * 0.31 - z * 0.42) * 0.8;
  const put = (x, z, y, s, cell, c, sway = 0.07) => P.tuft.put([x, y - 0.02, z], _q.setFromAxisAngle(_Y, r() * 6.2832), [s * r.range(1, 1.5), s, s * r.range(1, 1.5)], cell, c, sway);
  const kind = (x, z, wild) => (r.chance(wild) ? C.wild : C.grass);
  const zone = (x0, x1, z0, z1, n, s0, s1, sparse = -1.4) => { for (let i = 0; i < n * Q; i++) { const x = r.range(x0, x1), z = r.range(z0, z1), d = corridorSD(x, z); if (d < 0.12 || clumpy(x, z) < r.range(sparse, 0.4) || buildingSD(x, z) < 0.35) continue; const s = r.range(s0, s1) * (d < 0.8 ? 1.12 : 1), g = groundY(x, z); if (!blocks(x, z, g) && blocks(x, z, g + s, 0.1)) continue; put(x, z, g, s, kind(x, z, 0.13), grassTint(r, x, z)); } };
  zone(-46, -22, -48, -23, 3200, 0.14, 0.42, -1.9); zone(3, 24, -34, -3.3, 11000, 0.10, 0.27, -2.2); zone(24, 70, -26, -3.5, 2000, 0.24, 0.48); zone(-6, 40, -62, -36, 4200, 0.16, 0.42, -1.8); zone(-36, -22, -78, -45, 700, 0.25, 0.5); zone(-90, -34, -11, -5, 900, 0.25, 0.5);
  // 公園の芝の伸びた所
  for (let i = 0; i < 6500 * Q; i++) { const x = r.range(PARK.x0 + 0.6, PARK.x1 - 0.5), z = r.range(PARK.z0 + 0.5, PARK.z1 - 0.4), edge = Math.min(x - PARK.x0, PARK.x1 - x, z - PARK.z0, PARK.z1 - z); if (edge > 2.6 && clumpy(x * 1.6, z * 1.6) < r.range(-2.4, -0.2)) continue; put(x, z, PARK.y + 0.02, r.range(0.05, 0.13) * (edge < 1.4 ? 1.7 : 1), kind(x, z, 0.1), grassTint(r, x * 1.7, z * 1.7, 0.9), 0.03); }
  // 路肩・壁際の雑草 (通路の内側ぎりぎり)
  const line = (edge, dens) => { for (const [x, z, gx, gz] of edge) { if (r() > dens * Q || (z > -5.6 && x < 7)) continue; const o = r.range(0.05, 0.2), px = x - gx * o, pz = z - gz * o; put(px, pz, groundY(px, pz) + (x < roadX(z) && z < -13 ? 0.12 : 0.01), r.range(0.10, 0.28), kind(px, pz, 0.2), grassTint(r, px, pz), 0.04); } };
  line(traceEdge(eastEdgeX(-19, 0), -19, 0, 0.16, 260, 1).filter(([x]) => x < 40), 0.42); line(traceEdge(eastEdgeX(-47, 0), -47, 0, 0.2, 300, -1).filter(([x, z]) => z < -47), 0.4); line(traceEdge(westEdgeX(-14, 0), -14, 0, 0.2, 330, -1).filter(([x, z]) => z < -14), 0.36);
  // 浜の縁の海浜植物: 防潮壁の足元に帯状に
  for (let i = 0; i < 900 * Q; i++) { const x = r.range(-150, 170), z = seawallZ(x) + 0.5 + Math.pow(r(), 1.5) * 4.2; if ((x > STAIRS.x0 - 3 && x < STAIRS.x1 + 1.5 && z < seawallZ(x) + 3) || Math.sin(x * 0.19) + Math.sin(x * 0.053 + 1) < 0.15) continue; const y = beachY(x, z), s = r.range(0.2, 0.46); if (r.chance(0.55)) P.beach.put([x, y + s * 0.12, z], _q.setFromAxisAngle(_Y, r() * 6), [s * 1.7, s * 0.6, s * 1.7], C.beach, vary(r, [0.96, 0.98, 0.96], 0.12, 0.08), 0.012); else P.beachT.put([x, y - 0.03, z], _q.setFromAxisAngle(_Y, r() * 6), [s * 1.3, s * 1.2, s * 1.3], C.grass, vary(r, [1.35, 1.12, 0.86], 0.14, 0.08), 0.06); }
}

// ───────────────────────── 組み立て ─────────────────────────

export async function create(ctx) {
  const { mats, U, quality } = ctx, Q = quality.vegetation, object = new Group(); object.name = 'vegetation';
  const nearG = clump(Q > 0.4 ? 11 : 7, Q > 0.4 ? 0.60 : 0.70, 3), farG = clump(7, 0.80, 4, false), tuftG = tuft();
  const P = {
    near: new Pool('veg-near', nearG, { region: (x) => (x < 0 ? 'w' : 'e') }), far: new Pool('veg-far', farG, { region: (x, z) => (z < -128 ? (x < -77 ? 'nw' : x < 77 ? 'n' : 'ne') : x < 0 ? 'w' : 'e') }), tuft: new Pool('veg-tuft', tuftG, { region: (x) => (x < 0 ? 'w' : 'e') }),
    vine: new Pool('veg-vine', strand()), frond: new Pool('veg-frond', frond(), { cast: true }), shade: new Pool('veg-shade', farG, { cast: true }), beach: new Pool('veg-beach', farG), beachT: new Pool('veg-beach-tuft', tuftG),
    bark: new Kit({ trim: {} }), barkFar: new Kit({ trim: {} }),
  };
  plantTrees(P, Q); plantGardens(P, Q); plantSlopes(P, Q); plantWalls(P, Q); plantGrass(P, Q);
  const { leaf, shade: shadeMat } = foliageMaterial(U, Q > 0.4 ? 2048 : 1024), bark = { trim: mats.world('rock', { macro: 0.6, vertexTint: true, scale: 0.4 }) };
  for (const p of Object.values(P)) if (p instanceof Pool) object.add(...p.meshes(p === P.shade ? shadeMat : leaf));
  object.add(...P.bark.meshes(bark, { prefix: 'veg-bark-' }), ...P.barkFar.meshes(bark, { prefix: 'veg-bark-far-', cast: () => false }));
  return { object };
}
