/**
 * 潮形 S-12 / S-52 — 2 両連接の小型電車 (独自意匠)
 *
 * 姿勢はすべて frame.rail.train の s, v, a と frame.time の純粋関数。
 * 止めても巻き戻しても、車輪の角度から扉の開き、揺れの位相まで同じ瞬間に戻る。
 *
 * object.userData.train = { active, headX, tailX, y, s, dir, doors }
 *   headX / tailX … 進行方向の先頭と最後尾の X、 y … 車体中心の高さ
 */
import { Group, Mesh, InstancedMesh, Matrix4, Vector3, Sphere, SpotLight, Object3D, CanvasTexture, SRGBColorSpace, MeshPhysicalNodeMaterial, MeshStandardNodeMaterial, DoubleSide } from 'three/webgpu';
import { Fn, float, vec2, vec3, uv, attribute, uniform, texture, mix, smoothstep, step, abs, sign, fract, max, min, clamp, dot, cross, normalize, length, pow, fwidth, positionGeometry, normalGeometry, normalView, positionViewDirection, transformNormalToView, select, cos } from 'three/tsl';
import { U } from '../core/context.js';
import { railZ } from '../world/layout.js';
import { vnoise } from '../materials/noise.js';
import { RUNS } from './schedule.js';
import { Builder, DIM, LAMP, M, STRAPS, buildCar, buildPantograph, buildTruck, buildWheelset, buildBellows, buildStrap, roofH, sty } from './trainParts.js';

// ───────────────────────── 文字と灯具の図版 ─────────────────────────
const AW = 1024, AH = 512;
/** 図版の区画 [x, y, w, h] (px) */
const R = { signW: [0, 0, 512, 128], signE: [0, 128, 512, 128], noA: [528, 4, 224, 88], noB: [528, 100, 224, 88], side: [520, 200, 496, 88], plate: [776, 4, 240, 120], mark: [784, 132, 56, 56], ad1: [4, 268, 160, 120], ad2: [176, 268, 160, 120], ad3: [348, 268, 160, 120], white: [960, 448, 32, 32] };
function drawAtlas() {
  const c = document.createElement('canvas'); c.width = AW; c.height = AH; const g = c.getContext('2d');
  const JP = '"Hiragino Maru Gothic ProN","Hiragino Sans","Yu Gothic","Noto Sans JP","Noto Sans CJK JP",sans-serif', EN = '"Avenir Next Condensed","DIN Condensed","Arial Narrow",Arial,sans-serif';
  g.clearRect(0, 0, AW, AH); g.textAlign = 'center'; g.textBaseline = 'middle';
  const text = (s, x, y, font, fill, sp = '0px') => { g.font = font; g.fillStyle = fill; if ('letterSpacing' in g) g.letterSpacing = sp; g.fillText(s, x, y); };
  // 行先: 白幕に墨文字、下辺に朱の細線
  for (const [[x, y, w, h], jp, en] of [[R.signW, '潮見坂', 'SHIOMIZAKA'], [R.signE, '白波浜', 'SHIRANAMIHAMA']]) {
    const k = g.createLinearGradient(0, y, 0, y + h); k.addColorStop(0, '#e6dfca'); k.addColorStop(0.5, '#f7f2e2'); k.addColorStop(1, '#e2dac3'); g.fillStyle = k; g.fillRect(x, y, w, h);
    text(jp, x + w / 2 + 14, y + 50, `700 70px ${JP}`, '#1c1d20', '28px'); text(en, x + w / 2 + 4, y + 104, `600 22px ${EN}`, '#3a3a3a', '8px'); g.fillStyle = '#b8402a'; g.fillRect(x + 26, y + 88, w - 52, 3);
  }
  for (const [[x, y, w, h], s] of [[R.noA, 'S-12'], [R.noB, 'S-52']]) text(s, x + w / 2 + 3, y + h / 2 + 4, `700 78px ${EN}`, '#ead9ac', '6px');
  { const [x, y, w, h] = R.side; g.fillStyle = '#efe8d3'; g.fillRect(x, y, w, h); g.strokeStyle = '#1f4a54'; g.lineWidth = 6; g.strokeRect(x + 6, y + 6, w - 12, h - 12); text('潮見坂', x + 128, y + 50, `700 46px ${JP}`, '#1c2a24', '6px'); text('白波浜', x + w - 122, y + 50, `700 46px ${JP}`, '#1c2a24', '6px'); g.strokeStyle = '#b8402a'; g.lineWidth = 7; g.beginPath(); g.moveTo(x + 222, y + 50); for (let k = 0; k <= 60; k++) g.lineTo(x + 222 + k * 1.13, y + 50 + Math.sin((k / 60) * Math.PI * 4) * 8); g.stroke(); }
  { const [x, y, w, h] = R.plate; g.fillStyle = '#8d7440'; g.fillRect(x, y, w, h); g.strokeStyle = '#d9c58a'; g.lineWidth = 5; g.strokeRect(x + 8, y + 8, w - 16, h - 16); text('潮形 S 形電車', x + w / 2, y + 44, `700 30px ${JP}`, '#efe0b2'); text('定員 八十名', x + w / 2, y + 88, `600 26px ${JP}`, '#efe0b2'); }
  // 独自の波印: 円の中に 3 本の波
  { const [x, y, w] = R.mark, r = w / 2; g.save(); g.beginPath(); g.arc(x + r, y + r, r - 1, 0, 7); g.fillStyle = '#ead9ac'; g.fill(); g.clip(); g.strokeStyle = '#1f4a54'; g.lineWidth = 5; for (let j = 0; j < 3; j++) { g.beginPath(); for (let k = 0; k <= w; k++) g.lineTo(x + k, y + r - 8 + j * 12 + Math.sin(k * 0.2 + j) * 4); g.stroke(); } g.fillStyle = '#b8402a'; g.beginPath(); g.arc(x + r, y + 15, 7, 0, 7); g.fill(); g.restore(); }
  // 中吊り (架空の行事案内)
  const ad = ([x, y, w, h], bg, title, sub, ink) => { g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); g.fillStyle = bg; g.fillRect(x, y, w, h); g.strokeStyle = ink; g.globalAlpha = 0.5; g.lineWidth = 4; for (let j = 0; j < 4; j++) { g.beginPath(); for (let k = 0; k <= w; k += 3) g.lineTo(x + k, y + h - 34 + j * 10 + Math.sin(k * 0.07 + j * 1.3) * 5); g.stroke(); } g.globalAlpha = 1; text(title, x + w / 2, y + 40, `700 32px ${JP}`, ink); text(sub, x + w / 2, y + 74, `600 17px ${JP}`, ink); g.restore(); };
  ad(R.ad1, '#dfe9ea', '潮干狩り', '白波浜にて 毎週日曜', '#1f4f73'); ad(R.ad2, '#f1e3bd', '灯籠の夕べ', '潮見坂 七月十五日', '#9a3a22'); ad(R.ad3, '#e3ead2', '坂の写真展', '駅前集会所', '#2c5a41');
  g.fillStyle = '#ffffff'; g.fillRect(944, 432, 64, 64);
  const t = new CanvasTexture(c); t.colorSpace = SRGBColorSpace; t.anisotropy = 8; return t;
}
/** 図版の 1 区画を貼った板。右向きは法線から決めるので、反転した車両でも文字は正しく読める */
function decal(b, m, p, n, w, h, rect, st, up = [0, 1, 0]) {
  const N = new Vector3(n[0] * m, n[1], n[2]).normalize(), X = new Vector3(...up).cross(N).normalize(), Y = N.clone().cross(X), [rx, ry, rw, rh] = rect;
  const id = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, c]) => b.raw(p[0] * m + (X.x * a * w + Y.x * c * h) / 2, p[1] + (X.y * a * w + Y.y * c * h) / 2, p[2] + (X.z * a * w + Y.z * c * h) / 2, N.x, N.y, N.z, (rx + (a > 0 ? rw - 1 : 1)) / AW, 1 - (ry + (c > 0 ? 1 : rh - 1)) / AH, st));
  b.quad(...id);
}

// ───────────────────────── 素材 ─────────────────────────
/** 独自の塗り分け: 腰と屋根肩は潮色の深い青緑、窓まわりは生成り、境目に朱の波帯 */
const LIVERY = { body: 0x24503a, cream: 0xe9dab2, band: 0xc0442a, line: 0xe6d6ab, roof: 0x6a675e };
const lin = (h) => { const s = sty(h); return vec3(s.r, s.g, s.b); };

/** 車体塗装: 塗り分け、鋲、継ぎ目、雨だれ、埃、退色、錆をローカル座標から作る */
function paintMaterial(mats) {
  const T = mats.set('paintedMetal'), m = new MeshPhysicalNodeMaterial(), p = positionGeometry, n = normalGeometry, q = uv();
  const ax = abs(p.x), az = abs(p.z), y = p.y, sideness = smoothstep(0.88, 0.95, abs(n.z));
  // 図版と違い、模様の向きは周長 q.x と高さ q.y を使う
  const qr = select(n.y.greaterThan(0.72), p.xz.mul(vec2(1, 1.3)), q);
  const hA = texture(T.color, qr.mul(0.61)).a, hB = texture(T.color, qr.mul(vec2(2.3, 2.1)).add(0.37)).a, big = vnoise(q.mul(vec2(0.83, 1.7)).add(sign(p.x).mul(13.1)).add(sign(p.z).mul(5.7))), hC = texture(T.color, q.mul(vec2(3.1, 0.16)).add(0.11)).a;
  const cA = smoothstep(0.36, 0.64, hA), cB = smoothstep(0.38, 0.66, hB);
  const front = smoothstep(11.45, 11.7, ax);
  const band = float(1.700).sub(smoothstep(1.17, 0.02, az).mul(front).mul(0.30));   // 朱帯は妻面で波の谷のように下がる
  const d = y.sub(band), w = max(fwidth(d), 0.0007), wy = max(fwidth(y), 0.0007);
  const above = (e, x = d, k = w) => smoothstep(k.negate(), k, x.sub(e));
  const roofG = above(2.862, y, wy), canvas = above(3.13, y, wy);
  let c = mix(lin(LIVERY.body), lin(LIVERY.line), above(-0.092).mul(above(-0.080).oneMinus()));
  c = mix(c, lin(LIVERY.band), above(-0.056)); c = mix(c, lin(LIVERY.cream), above(0)); c = mix(c, lin(LIVERY.body), roofG);
  // 退色: 日の当たる肩と隅ほど白っぽい
  const corner = smoothstep(0.18, 0.62, abs(n.x.mul(n.z)).mul(2)), chalk = clamp(cA.mul(0.30).add(corner.mul(0.26)).add(smoothstep(0.1, 0.8, n.y).mul(0.30)), 0, 0.7);
  const lum = dot(c, vec3(0.25, 0.6, 0.15)); c = mix(c, mix(vec3(lum), c, 0.72).mul(1.16).add(0.018), chalk);
  c = c.mul(hB.mul(0.24).add(0.88));
  // 屋根布: 灰褐色、しわと煤
  const cloth = lin(LIVERY.roof).mul(hA.mul(0.7).add(0.62)).mul(mix(float(0.72), float(1), smoothstep(0.1, 0.5, az)));
  c = mix(c, cloth, canvas);
  // 雨だれ: 窓下と雨樋下から細く垂れる
  const streak = smoothstep(0.47, 0.70, hC), from = smoothstep(0.95, 1.70, y).mul(step(y, 1.725)).mul(0.55).add(smoothstep(2.25, 2.80, y).mul(step(y, 2.80)).mul(0.42)).add(smoothstep(3.0, 2.86, y).mul(step(2.86, y)).mul(0.4));
  const st = streak.mul(from).toVar(); c = mix(c, c.mul(vec3(0.46, 0.43, 0.37)), st);
  // 裾の埃と鉄粉
  const dust = clamp(smoothstep(1.34, 0.80, y).mul(hA.mul(0.62).add(big.mul(0.26))).add(smoothstep(0.96, 0.78, y).mul(0.30)), 0, 0.78).toVar();
  c = mix(c, vec3(0.128, 0.104, 0.080).mul(hB.mul(0.8).add(0.6)), dust);
  // 錆: 継ぎ目・裾・雨樋の際に点々と
  const lowSeam = smoothstep(0.022, 0.0, seam(ax)).mul(sideness).mul(smoothstep(1.62, 0.95, y)), sill = smoothstep(0.90, 0.775, y), gut = smoothstep(0.02, 0, abs(y.sub(2.803))).mul(0.55), belt = smoothstep(0.012, 0, abs(y.sub(1.721))).mul(0.5);
  const edge = max(max(lowSeam, sill), max(gut, belt));
  const rust = smoothstep(0.66, 0.76, hB.mul(0.62).add(big.mul(0.34)).add(edge.mul(0.16))).mul(edge.mul(0.85).add(0.05)).mul(canvas.oneMinus()).toVar();
  c = mix(c, vec3(0.110, 0.052, 0.027).mul(hB.add(0.5)), rust);
  // 板の継ぎ目の影
  c = c.mul(smoothstep(0.0035, 0.0, seam(ax)).mul(sideness).mul(step(y, 1.72)).mul(0.6).oneMinus());
  const matte = clamp(dust.mul(1.1).add(rust).add(canvas), 0, 1);
  m.colorNode = c; m.metalnessNode = float(0);
  m.roughnessNode = clamp(float(0.36).add(chalk.mul(0.26)).add(st.mul(0.25)).add(matte.mul(0.5)), 0.05, 0.96);
  m.clearcoatNode = matte.oneMinus().mul(0.85).mul(chalk.mul(-0.55).add(1)); m.clearcoatRoughnessNode = clamp(float(0.07).add(chalk.mul(0.28)).add(st.mul(0.4)).add(hA.mul(0.05)), 0.04, 0.8);
  // 凹凸: 板のうねり、鋲、継ぎ目。遠くでは消してちらつきを防ぐ
  const nrm = Fn(() => {
    const px = max(fwidth(q.x), fwidth(q.y)), near = smoothstep(0.010, 0.003, px);
    const wob = texture(T.surface, q.mul(0.33)).rg.mul(2).sub(1).mul(0.055).add(texture(T.surface, q.mul(1.7)).rg.mul(2).sub(1).mul(0.045));
    const g = wob.toVar(), flat = smoothstep(0.985, 0.999, max(abs(n.z), length(n.xz)));
    const sgn = sign(p.x).negate();
    const rivet = (yc, pitch, r) => { const v = vec2(fract(q.x.div(pitch)).sub(0.5).mul(pitch), y.sub(yc)); return v.div(r).mul(step(length(v), r)).mul(vec2(sgn, 1)).mul(1.1); };
    const rv = rivet(1.7555, 0.075, 0.0085).add(rivet(2.736, 0.075, 0.0085)).add(rivet(0.835, 0.095, 0.0095)).toVar();
    // 継ぎ目の両脇に縦の鋲列
    const sd = seamSigned(ax), side2 = vec2(abs(sd).sub(0.026).mul(sign(sd)), fract(y.div(0.085)).sub(0.5).mul(0.085));
    rv.addAssign(vec2(side2.x.mul(sign(p.x)).mul(sign(n.z)), side2.y).div(0.0085).mul(step(length(side2), 0.0085)).mul(1.1).mul(step(y, 1.70)).mul(step(0.86, y)));
    rv.addAssign(vec2(sd.div(0.004).mul(step(abs(sd), 0.004)).mul(-0.7).mul(sign(p.x)).mul(sign(n.z)), 0).mul(step(y, 1.72)));
    // 行先板の箱には鋲を打たない
    g.addAssign(rv.mul(near).mul(flat).mul(step(y, 2.79)).mul(step(az, 0.455).mul(step(11.8, ax)).mul(step(2.6, y)).oneMinus()));
    const N = n, Tn = normalize(cross(vec3(0, 1, 0.0001), N)), Bn = cross(N, Tn);
    return transformNormalToView(normalize(N.add(Tn.mul(g.x)).add(Bn.mul(g.y))));
  })();
  m.normalNode = nrm; m.clearcoatNormalNode = nrm;
  m.name = 'train:paint';
  return m;
}
const SEAMS = [2.73, 5.58, 8.70, 10.50];
const seamSigned = (ax) => { let o = ax.sub(SEAMS[0]); for (const s of SEAMS.slice(1)) { const d = ax.sub(s); o = select(abs(d).lessThan(abs(o)), d, o); } return o; };
const seam = (ax) => abs(seamSigned(ax));

/** 車内灯の受光。天井中央の線光源で近似する (実光源を増やさない) */
const roomLight = (p, n) => { const l = vec2(float(3.22).sub(p.y), p.z.negate()), d = max(length(l), 0.12); return max(dot(n.yz.mul(vec2(1, 1)), l.div(d)), 0).mul(0.85).div(d.mul(0.8).add(0.25)).add(0.20); };

/** 塗装とガラス以外の全部品を 1 つにまとめた素材。色・粗さ・金属・傷み・遮蔽は頂点から */
function partsMaterial(mats, L, side) {
  const T = mats.set('paintedMetal'), m = new MeshStandardNodeMaterial(), p = positionGeometry, n = normalGeometry, tint = attribute('tint', 'vec4'), sf = attribute('surf', 'vec4');
  const a = abs(n), co = select(a.y.greaterThan(max(a.x, a.z)), p.xz, select(a.x.greaterThan(a.z), p.zy, p.xy));
  const h1 = texture(T.color, co.mul(1.3)).a, h2 = texture(T.color, co.mul(4.7).add(0.3)).a, wear = sf.z;
  const grime = smoothstep(0.36, 0.66, h1), h3 = texture(T.color, co.mul(11.3).add(0.6)).a, rust = smoothstep(0.60, 0.80, h2.mul(0.42).add(h3.mul(0.36)).add(h1.mul(0.24)).add(wear.mul(0.34)).sub(0.11)).mul(smoothstep(0.02, 0.2, wear)).mul(0.72);
  // 鉄粉の積もり: 上を向いた面ほど茶色い
  const dust = clamp(n.y.mul(0.45).add(0.55), 0, 1).mul(wear).mul(grime.mul(0.55).add(0.45)).mul(0.95);
  const amp = mix(float(0.42), float(0.13), step(0.5, tint.w)); let c = tint.rgb.mul(h2.sub(0.5).mul(amp).add(1)); c = mix(c, vec3(0.150, 0.118, 0.088), dust); c = mix(c, vec3(0.118, 0.057, 0.031).mul(h2.add(0.5)), rust);
  // 床板の目地
  const plank = abs(fract(p.z.add(1.1).div(0.1)).sub(0.5)), floorTop = step(0.9, n.y).mul(step(abs(p.y.sub(DIM.floor)), 0.004)).mul(step(0.5, tint.w)); c = c.mul(smoothstep(0.462, 0.485, plank).mul(floorTop).mul(0.62).oneMinus());
  const albedo = c.toVar();
  m.colorNode = albedo; m.metalnessNode = sf.y.mul(rust.oneMinus()).mul(dust.mul(0.8).oneMinus());
  m.roughnessNode = clamp(mix(sf.x.add(h1.sub(0.5).mul(0.22)), float(0.92), max(rust, dust.mul(0.8))), 0.06, 0.98);
  m.aoNode = sf.w;
  // 夜は車内灯、昼は床や座席に落ちた日差しの照り返しを足す
  const pool = cos(abs(p.x).sub(1.45).div(1.72).mul(6.28318)).mul(0.24).add(0.86), cab = smoothstep(10.49, 10.52, abs(p.x)).mul(0.86).oneMinus();
  const lampLit = roomLight(p, n).mul(pool).mul(cab).mul(sf.w.mul(0.75).add(0.35)).mul(vec3(1.0, 0.78, 0.50)).mul(L.room).mul(1.35), bounce = U.lightColor.mul(clamp(U.lightDir.y, 0, 1)).mul(vec3(1.0, 0.93, 0.82)).mul(clamp(n.y.mul(-0.35).add(0.75), 0, 1)).mul(0.045);
  m.emissiveNode = albedo.mul(lampLit.add(bounce)).mul(step(0.5, tint.w));
  m.normalNode = Fn(() => {
    const t = select(a.y.greaterThan(max(a.x, a.z)), vec3(1, 0, 0), select(a.x.greaterThan(a.z), vec3(0, 0, 1), vec3(1, 0, 0))), b = select(a.y.greaterThan(max(a.x, a.z)), vec3(0, 0, 1), vec3(0, 1, 0));
    const g = texture(T.surface, co.mul(4.7).add(0.3)).rg.mul(2).sub(1).mul(wear.mul(0.55).add(0.03));
    return transformNormalToView(normalize(n.add(t.mul(g.x)).add(b.mul(g.y))));
  })();
  if (side) m.side = side; m.name = 'train:parts';
  return m;
}
/** 窓ガラス: 反射率をそのまま不透明度にする。正面からは車内が、浅い角度では空と海が見える */
function glassMaterial(mats) {
  const T = mats.set('paintedMetal'), m = new MeshPhysicalNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide }), q = uv();
  const ndv = clamp(abs(dot(normalView, positionViewDirection)), 0, 1), F = float(0.085).add(pow(ndv.oneMinus(), 4.2).mul(0.915));
  const h = texture(T.color, q.mul(vec2(2.7, 0.33))).a, h2 = texture(T.color, q.mul(1.1).add(0.2)).a;
  const dirt = clamp(smoothstep(0.48, 0.74, h).mul(0.16).add(smoothstep(0.45, 0.7, h2).mul(0.07)).add(0.02), 0, 0.3);
  m.colorNode = mix(vec3(0.94, 1.0, 0.98), vec3(0.40, 0.36, 0.29), dirt.mul(2.4)); m.metalnessNode = dirt.mul(2.6).oneMinus(); m.roughnessNode = dirt.mul(0.7).add(0.035);
  m.opacityNode = clamp(F.add(dirt.mul(0.62)), 0, 1);
  m.envMapIntensity = 1; m.forceSinglePass = true; m.name = 'train:glass';
  return m;
}
/** 灯具・行先板・番号。tint.w の系統番号ごとに明るさを変える */
function lampMaterial(atlas, L) {
  const m = new MeshStandardNodeMaterial(), tint = attribute('tint', 'vec4'), sf = attribute('surf', 'vec4'), g = tint.w;
  const isSign = step(abs(g.sub(LAMP.sign)), 0.5), q = uv().sub(vec2(0, isSign.mul(L.dest).mul(128 / AH)));
  const t = texture(atlas, q), on = (k, v) => step(abs(g.sub(k)), 0.25).mul(v);
  const power = on(LAMP.room, L.room.mul(5.5)).add(on(LAMP.sign, L.room.mul(1.7).add(0.05))).add(on(LAMP.headA, L.headA)).add(on(LAMP.headB, L.headB)).add(on(LAMP.tailA, L.tailA)).add(on(LAMP.tailB, L.tailB)).add(on(10, L.room.mul(0.32))).add(on(7, L.headA.mul(0.16))).add(on(8, L.headB.mul(0.16)));
  const col = t.rgb.mul(tint.rgb);
  m.colorNode = col; m.opacityNode = t.a; m.alphaTest = 0.45; m.roughnessNode = sf.x; m.metalnessNode = sf.y;
  m.emissiveNode = col.mul(power).mul(mix(vec3(1), vec3(1.0, 0.82, 0.56), step(g, 3.5).max(step(6.5, g)).max(on(LAMP.headB, 1))));
  m.name = 'train:lamp';
  return m;
}

// ───────────────────────── 時刻から決まる量 ─────────────────────────
const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** 各運行の停車区間 [停止, 発車] を求めておく */
const STOPS = Object.fromEntries(RUNS.map(({ id, motion }) => {
  const still = (t) => { const k = motion.at(t); return !!k && k.v < 1e-4; }, out = [], h = 0.25;
  for (let t = motion.t0; t < motion.t1; t += h) {
    const a = still(t), b = still(t + h); if (a === b) continue;
    let lo = t, hi = t + h; for (let k = 0; k < 30; k++) { const c = (lo + hi) / 2; if (still(c) === a) lo = c; else hi = c; }
    if (b) out.push([hi, motion.t1]); else if (out.length) out[out.length - 1][1] = lo;
  }
  return [id, { motion, stops: out }];
}));
/** 扉の開度 0..1。停止 1.1 秒後に開き始め、発車 1.6 秒前には閉じ終える。戸尻で僅かに減速する */
function doorOpen(id, t) {
  for (const [a, b] of STOPS[id].stops) if (t > a && t < b) return sm(a + 1.1, a + 2.9, t) * (1 - sm(b - 3.6, b - 1.6, t));
  return 0;
}
/** 加速度の段差をならした値と、停止直後の前後の揺り返し */
function surge(id, t, fallback, dir) {
  const { motion, stops } = STOPS[id], h = 0.45, a = motion.at(t - h), b = motion.at(t + h);
  let k = (a && b ? (b.v - a.v) / (2 * h) : fallback) * dir;
  for (const [t0] of stops) { const d = t - t0 - 0.2; if (d > 0 && d < 5) k += 0.55 * dir * Math.exp(-d * 1.5) * Math.sin(d * 6.2); }
  return k;
}
/** レール継ぎ目 (10m ごと) を踏んだ直後の跳ね。位置だけの関数 */
function jointBump(x, dir) { const d = (((x * dir) % 10) + 10) % 10; return d < 2.4 ? Math.exp(-d * 2.6) * Math.sin(d * 7.5) : 0; }

// ───────────────────────── 組み立て ─────────────────────────
export async function create({ mats, quality }) {
  const L = { room: uniform(0), headA: uniform(0), headB: uniform(0), tailA: uniform(0), tailB: uniform(0), dest: uniform(0) };
  const atlas = drawAtlas();
  const mat = { paint: paintMaterial(mats), parts: partsMaterial(mats, L), glass: glassMaterial(mats), lamp: lampMaterial(atlas, L) };
  const object = new Group(); object.name = 'train';
  const rig = new Group(); object.add(rig);
  const mesh = (b, m, cast, receive = true) => { const o = new Mesh(b.geometry(), m); o.castShadow = cast; o.receiveShadow = receive; return o; };
  const manual = (o) => { o.matrixAutoUpdate = false; return o; };

  // 遮蔽の近似: 車内は窓から遠いほど、床下は中心ほど暗い
  const aoIn = (x, y, z) => Math.min(1, 0.44 + 0.30 * sm(0.35, 1.05, Math.abs(z)) * sm(1.2, 1.9, y) + 0.24 * sm(10.4, 11.4, x) + 0.10 * sm(3.2, 2.2, y));
  const aoOut = (x, y, z) => (y > 0.95 ? 1 : 0.24 + 0.76 * Math.max(sm(0.55, 1.02, Math.abs(z)), sm(11.7, 12.15, x)));
  const cars = [1, -1].map((m) => {
    const set = () => ({ P: new Builder(m), I: new Builder(m, aoIn), E: new Builder(m, aoOut), G: new Builder(m), L: new Builder(m) });
    const B = set(), D = set(), lead = m > 0; STRAPS.length = 0;
    buildCar(B, D, { lead, resistor: !lead, panto: lead });
    // 灯具の UV は図版の白い区画へ寄せる
    for (let k = 0; k < B.L.uv.length; k += 2) { B.L.uv[k] = (R.white[0] + 16) / AW; B.L.uv[k + 1] = 1 - (R.white[1] + 16) / AH; }
    const ink = sty(0xffffff, 0.42, 0, 0), paper = sty(0xffffff, 0.7, 0, 0), no = lead ? R.noA : R.noB;
    decal(B.L, m, [12.1575, 2.745, 0], [1, 0, 0], 0.70, 0.172, R.signW, sty(0xffffff, 0.6, 0, 0, { id: LAMP.sign }));
    decal(B.L, m, [DIM.xf + 0.003, 1.17, 0], [1, 0, 0], 0.40, 0.15, no, ink);
    decal(B.L, m, [DIM.xf + 0.003, 0.965, 0], [1, 0, 0], 0.13, 0.13, R.mark, ink);
    for (const s of [1, -1]) {
      decal(B.L, m, [5.08, 1.27, s * (DIM.hw + 0.003)], [0, 0, s], 0.46, 0.1725, no, ink); decal(B.L, m, [5.08, 1.475, s * (DIM.hw + 0.003)], [0, 0, s], 0.15, 0.15, R.mark, ink);
      decal(B.L, m, [6.98, 1.52, s * (DIM.hw + 0.004)], [0, 0, s], 0.52, 0.0975, R.side, paper); decal(B.L, m, [1.0, 0.98, s * (DIM.hw + 0.003)], [0, 0, s], 0.20, 0.10, R.plate, sty(0xffffff, 0.4, 0.6, 0));
    }
    // 中吊りは通路の上に表裏で
    [2.3, 4.0, 5.75, 7.45, 9.2].forEach((x, k) => { const ad = [R.ad1, R.ad2, R.ad3][(k + (lead ? 0 : 1)) % 3]; for (const d of [1, -1]) decal(B.L, m, [x + d * 0.002, 2.98, 0], [d, 0, 0], 0.50, 0.36, ad, sty(0x8f8f8f, 0.8, 0, 0, { id: 10 })); });
    const g = manual(new Group());
    g.add(mesh(B.P, mat.paint, true), mesh(B.I, mat.parts, true), mesh(B.E, mat.parts, true), mesh(B.L, mat.lamp, false), mesh(B.G, mat.glass, false, false));
    const strap = new Builder(1, () => 0.55); buildStrap(strap);
    const straps = new InstancedMesh(strap.geometry(), mat.parts, STRAPS.length); STRAPS.forEach((p, k) => straps.setMatrixAt(k, M(p[0] * m, p[1], p[2], 0, 0.12 * Math.sin(k * 2.1), 0))); straps.receiveShadow = true; g.add(straps);
    const base = STRAPS.map((p) => [p[0] * m, p[1], p[2]]);
    const doors = manual(new Group()); doors.add(mesh(D.P, mat.paint, true), mesh(D.I, mat.parts, false), mesh(D.E, mat.parts, false), mesh(D.G, mat.glass, false, false)); g.add(doors);
    rig.add(g);
    return { m, g, doors, straps, base };
  });
  const one = (fn, ao) => { const b = new Builder(1, ao); fn(b); return b; };
  const pantoMesh = manual(mesh(one(buildPantograph), mat.parts, true)); cars[0].g.add(pantoMesh);
  const bellows = manual(mesh(one(buildBellows), mat.parts, true)); rig.add(bellows);
  const aoTruck = (x, y, z) => 0.26 + 0.74 * sm(0.45, 0.80, Math.abs(z)) * (0.6 + 0.4 * sm(0.85, 0.5, y));
  const trucks = new InstancedMesh(one(buildTruck, aoTruck).geometry(), mat.parts, 3), wheels = new InstancedMesh(one(buildWheelset, (x, y, z) => 0.22 + 0.45 * sm(0.52, 0.62, Math.abs(z))).geometry(), mat.parts, 6);
  for (const o of [trucks, wheels]) { o.castShadow = o.receiveShadow = true; o.boundingSphere = new Sphere(new Vector3(0, 0.5, 0), 11.5); rig.add(o); }

  // 前照灯の実光源は 1 個。表示の切り替えで光源数が変わると全素材が再コンパイルされるため、常に置いて強さだけ変える
  const spot = new SpotLight(0xffe2b0, 0, 75, 0.36, 0.75, 1.7); spot.castShadow = false; spot.target = new Object3D(); object.add(spot, spot.target);

  const info = { active: false, headX: 0, tailX: 0, y: 1.9, s: 0, dir: 1, doors: 0 }; object.userData.train = info;
  const T = new Matrix4(), W = new Matrix4(), A = new Matrix4(), RZ = new Matrix4(), RX = new Matrix4(), v3 = new Vector3();
  const ROLL_Y = 0.62;

  function update(frame) {
    const tr = frame.rail.train; rig.visible = !!tr; info.active = !!tr;
    if (!tr) { spot.intensity = 0; return; }
    const { s, v, dir, id } = tr, t = frame.time, k = Math.min(1.15, v / 9.6), z0 = railZ(s);
    const acc = surge(id, tr.time, tr.a, dir), open = doorOpen(id, tr.time), night = frame.night ?? U.night.value;
    rig.position.set(s, 0, z0);
    // ── 台車: 前後輪の位置で向きを決める。継ぎ目では輪軸ごとに跳ねる
    const pv = [DIM.truckX, 0, -DIM.truckX].map((dx, i) => {
      const x = s + dx, za = railZ(x + DIM.halfBase), zb = railZ(x - DIM.halfBase), hunt = k * 0.0035 * Math.sin(x * 0.72 + i * 2.1) * Math.sin(t * 1.3 + i);
      const yaw = Math.atan2(-(za - zb), 2 * DIM.halfBase), ba = 0.0028 * k * jointBump(x + DIM.halfBase, dir), bb = 0.0028 * k * jointBump(x - DIM.halfBase, dir);
      const z = (za + zb) / 2 - z0 + hunt;
      T.makeRotationY(yaw + hunt * 0.25).setPosition(dx, (ba + bb) / 2, z); T.multiply(RZ.makeRotationZ((ba - bb) / (2 * DIM.halfBase)));
      trucks.setMatrixAt(i, T);
      for (const [j, e] of [[0, 1], [1, -1]]) { W.makeRotationZ(-(x + e * DIM.halfBase) / DIM.wheelR + i).setPosition(e * DIM.halfBase, DIM.wheelR, 0); wheels.setMatrixAt(i * 2 + j, A.multiplyMatrices(T, W)); }
      return { x: dx, z, y: (ba + bb) * 0.5 };
    });
    trucks.instanceMatrix.needsUpdate = wheels.instanceMatrix.needsUpdate = true;
    // ── 車体: 連接点と端の台車を結ぶ。揺れは位置と時刻の正弦の重ね合わせ
    const joint = pv[1], sway = [];
    cars.forEach((c, i) => {
      const end = pv[i ? 2 : 0], ph = i * 1.7, yaw = Math.atan2(-(end.z - joint.z) * c.m, DIM.truckX);
      const roll = k * (0.0050 * Math.sin(s * 0.31 + ph) + 0.0028 * Math.sin(t * 5.1 + ph * 2) + 0.0014 * Math.sin(s * 1.27 + ph)) + (pv[1].y - end.y) * 0.25;
      const heave = k * (0.0042 * Math.sin(s * 0.47 + ph * 0.6) + 0.0018 * Math.sin(t * 8.3 + ph)) * 0.5 + joint.y * 0.6;
      const pitch = acc * 0.0016 + k * 0.0007 * Math.sin(s * 0.39 + ph + 0.8) + ((end.y - joint.y) / DIM.truckX) * 0.8 * c.m;
      T.makeRotationY(yaw + k * 0.0006 * Math.sin(s * 0.53 + ph)).setPosition(0, ROLL_Y + heave, joint.z);
      T.multiply(RZ.makeRotationZ(pitch)).multiply(RX.makeRotationX(roll)).multiply(A.makeTranslation(0, -ROLL_Y, 0));
      c.g.matrix.copy(T); c.g.matrixWorldNeedsUpdate = true; sway.push({ yaw, roll, pitch, heave });
      c.doors.matrix.makeTranslation(c.m * DIM.doorTravel * open, 0, 0); c.doors.matrixWorldNeedsUpdate = true;
      // つり革は加速度と揺れに少し遅れて傾く
      const lean = Math.max(-0.16, Math.min(0.16, -acc * 0.10)), rl = -roll * 5;
      c.base.forEach((p, j) => { const q = k * 0.045 * Math.sin(t * 4.2 + p[0] * 0.6 + j * 0.35); A.makeRotationZ(lean + q); A.multiply(RX.makeRotationX(rl + q * 0.6)).setPosition(p[0], p[1], p[2]); c.straps.setMatrixAt(j, A); }); c.straps.instanceMatrix.needsUpdate = true;
    });
    // 幌は両車体の平均の姿勢
    const [a, b] = sway; T.makeRotationY((a.yaw + b.yaw) / 2).setPosition(0, ROLL_Y + (a.heave + b.heave) / 2, joint.z); T.multiply(RZ.makeRotationZ((a.pitch + b.pitch) / 2)).multiply(RX.makeRotationX((a.roll + b.roll) / 2)).multiply(A.makeTranslation(0, -ROLL_Y, 0)); bellows.matrix.copy(T); bellows.matrixWorldNeedsUpdate = true;
    // ── パンタグラフ: 架線の弛みと継ぎ目に合わせて数 mm〜1cm 伸び縮みする (主軸から上だけを縦に伸ばす)
    const P = DIM.panto, lift = k * (0.006 * Math.sin((s + P.x) * 0.21) + 0.0025 * Math.sin(s * 1.9 + t * 3)) - a.heave - a.pitch * P.x;
    pantoMesh.matrix.makeScale(1, 1 + lift / 1.2, 1).setPosition(P.x, P.y, 0); pantoMesh.matrixWorldNeedsUpdate = true;
    // ── 灯具: 進行方向側だけ前照灯、反対側は尾灯
    const fwd = dir > 0, head = 1.1 + night * 24, tail = 0.35 + night * 5; L.room.value = Math.max(0.03, night);
    L.headA.value = fwd ? head : 0; L.headB.value = fwd ? 0 : head; L.tailA.value = fwd ? 0 : tail; L.tailB.value = fwd ? tail : 0; L.dest.value = fwd ? 1 : 0;
    const nose = cars[fwd ? 0 : 1].g.matrix; spot.position.copy(v3.set(dir * 12.25, 1.35, 0).applyMatrix4(nose)).add(rig.position); spot.target.position.copy(v3.set(dir * 34, 0.25, 0).applyMatrix4(nose)).add(rig.position); spot.intensity = night * 340;
    info.headX = s + dir * DIM.halfLength; info.tailX = s - dir * DIM.halfLength; info.y = 1.9 + (a.heave + b.heave) / 2; info.s = s; info.dir = dir; info.doors = open;
  }
  return { object, update };
}
