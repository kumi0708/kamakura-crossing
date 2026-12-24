/**
 * 路面・歩道・標示・岩壁の素材
 *
 * 舗装の種類は板を重ねずに 1 枚の地面の中で塗り分ける (境目までの距離を頂点に持たせ、画素ごとに切り替える)。
 * 車の通り道の磨耗、車線中央の油染み、路肩の砂だまり、ひびと補修材を重ね、同じ場所が 2 つと出ないようにする。
 */
import { MeshStandardNodeMaterial } from 'three/webgpu';
import { Fn, float, vec2, vec3, vec4, uv, attribute, texture, positionWorld, normalWorldGeometry, cameraViewMatrix, normalize, cross, mix, smoothstep, step, abs, fract, floor, max, min, exp, clamp, dot, sin, cos } from 'three/tsl';
import { bakeNode } from '../materials/bake.js';
import { pfbm, pworley, vnoise, hash21, hash22 } from '../materials/noise.js';
import { U } from '../core/context.js';
import { pickLayer } from '../core/tslutil.js';
import { groundAt } from './groundMap.js';

const C = (r, g, b) => vec3(r, g, b);
const toView = (n) => normalize(cameraViewMatrix.transformDirection(normalize(n)));
const bell = (x, w) => exp(x.div(w).mul(x.div(w)).negate());

/** ひび・補修材・染みの広域マップ。r 細いひび, g 補修材の帯, b 染み, a 細かなむら */
let damage = null;
const damageMap = (mats) => (damage ??= bakeNode(mats.renderer, Fn(() => {
  const p = uv(), w = vec2(pfbm(p, 6, 5, 0.55, 2), pfbm(p, 6, 5, 0.55, 6)).sub(0.5), fine = vec2(pfbm(p, 40, 3, 0.5, 11), pfbm(p, 40, 3, 0.5, 15)).sub(0.5).mul(0.010);
  const line = (f, warp, a, b) => { const c = pworley(p.add(w.mul(warp)).add(fine).mul(f), float(f)); return smoothstep(a, b, c.y.sub(c.x)); };
  const long = line(4, 0.16, 0.0075, 0.0018).mul(smoothstep(0.50, 0.60, pfbm(p, 3, 4, 0.5, 21))), net = line(26, 0.05, 0.045, 0.012).mul(smoothstep(0.60, 0.70, pfbm(p, 4, 4, 0.5, 33)));
  const seal = line(3, 0.10, 0.017, 0.013).mul(smoothstep(0.58, 0.62, pfbm(p, 3, 3, 0.5, 41)));
  return vec4(max(long, net.mul(0.8)), seal, pfbm(p, 5, 6, 0.6, 9), pfbm(p, 24, 5, 0.6, 13));
})(), { size: 2048 }).texture);

/** 踏まれたくぼみ → vec3(傾き x, 傾き z, 深さ) */
const pworleyDent = Fn(([q]) => { const i = floor(q), f = fract(q), o = vec3(0).toVar(); for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) { const g = vec2(x, y), h = hash22(i.add(g)), r = f.sub(g).sub(h.mul(0.8).add(0.1)), a = h.x.mul(6.28318), e = vec2(r.x.mul(cos(a)).add(r.y.mul(sin(a))), r.y.mul(cos(a)).sub(r.x.mul(sin(a))).mul(2.0)), k = exp(dot(e, e).mul(-26)).mul(step(0.35, h.y)); o.addAssign(vec3(r.mul(k).mul(3.4), k)); } return o; });

/** 焼き込み済みの表面を、向きと縮尺の違う 2 層で読む (繰り返し模様を隠す) */
function layered(set, p, w, scale = 1) {
  const pick = pickLayer(p, 1 / (set.tile * scale), w, [0.6216, 0.7833, 0.81, 0.37]), rd = (t) => pick(texture(t));
  const c = rd(set.color).toVar(), s = rd(set.surface).toVar(); return { albedo: c.rgb.mul(c.rgb), h: c.a, n: s.rg.mul(2).sub(1), rough: s.b, ao: s.a };
}
const FLAT = (m, nxz) => { m.normalNode = toView(normalWorldGeometry.add(vec3(nxz.x, 0, nxz.y))); };

/** 掘り返して舗装し直した跡 [x, z, 幅, 長さ, 向き] */
const PATCHES = [[-2.6, -19, 1.7, 3.6, 0.1], [1.4, -14.4, 1.1, 2.1, -0.05], [-5.9, -32, 1.3, 6.4, 0.22], [-3.0, -26, 0.75, 5.5, 0.14], [-10.6, -49, 0.8, 4.4, 0.33], [0.7, 7.3, 3.2, 1.2, 0.02], [-26, 12.6, 7, 1.5, 0.02], [34, 8.3, 9, 1.4, -0.02]];
/** 補修跡の縁から内側への距離 (外は負) */
const patchDepth = (p, list) => list.reduce((acc, [x, z, w, l, a]) => { const d = p.sub(vec2(x, z)), c = Math.cos(a), s = Math.sin(a), e = min(float(w / 2).sub(abs(d.x.mul(c).sub(d.y.mul(s)))), float(l / 2).sub(abs(d.x.mul(s).add(d.y.mul(c))))); return acc ? max(acc, e) : e; }, null);

/** 舗装の共通処理。lane は車線の中心までの距離、edge は路肩までの距離 (m) */
function asphalt(mats, p, { u, lane, edge, age = 1, list }) {
  const A = layered(mats.set('asphalt'), p, smoothstep(0.35, 0.65, vnoise(p.mul(0.41)))), D = texture(damageMap(mats), p.div(11.3)).toVar(), D2 = texture(damageMap(mats), p.yx.div(29).add(0.31)).toVar();
  const x = abs(u).sub(lane), track = bell(abs(x).sub(0.74), 0.27).mul(step(abs(u), lane * 2.1)).toVar(), drip = bell(x, 0.34).mul(smoothstep(0.35, 0.75, D.b)).mul(step(abs(u), lane * 2.1));
  let c = A.albedo.mul(mix(float(0.74), float(1.24), D2.b.mul(0.6).add(D.b.mul(0.4)))).mul(mix(float(0.90), float(1.10), D.a));
  c = c.mul(track.mul(0.10).add(1)).mul(float(1).sub(drip.mul(0.30)));
  // 補修跡: 新しく黒い舗装と、縁を封じた瀝青の線
  const pe = patchDepth(positionWorld.xz, list).add(D.a.sub(0.5).mul(0.03)).toVar(), fresh = smoothstep(-0.004, 0.004, pe).toVar(), tar = smoothstep(0.030, 0.018, abs(pe.sub(0.004))).mul(0.9).toVar();
  c = mix(c, A.albedo.mul(C(.70, .71, .73)).mul(D.b.mul(0.3).add(0.85)), fresh);
  const crack = D.r.mul(age).mul(fresh.oneMinus()).toVar(), seal = max(D.g.mul(age).mul(fresh.oneMinus()), tar).toVar();
  c = mix(c, vec3(0.020, 0.019, 0.018), crack.mul(0.80)); c = mix(c, vec3(0.030, 0.030, 0.031), seal.mul(0.88));
  // 路肩: 風で寄った砂と細かな土。目地には苔
  const dust = smoothstep(1.15, 0.0, edge.add(D.a.mul(0.9)).sub(0.42)).mul(0.62).toVar(); c = mix(c, C(.185, .162, .128).mul(D.a.mul(0.5).add(0.72)), dust); c = mix(c, C(.050, .062, .026), smoothstep(0.16, 0.0, edge.sub(D.a.mul(0.14))).mul(0.65));
  return { c, r: clamp(A.rough.sub(track.mul(0.13)).sub(drip.mul(0.10)).add(dust.mul(0.05)), 0.3, 0.98).mul(float(1).sub(seal.mul(0.10))), n: A.n.mul(float(1).sub(max(seal, dust.mul(0.6)).mul(0.8))), ao: A.ao.mul(float(1).sub(crack.mul(0.4))), h: A.h };
}

/** 通路の地面。頂点 surf = (坂の中心からの距離, 輪止め舗装までの距離, 縁までの距離, 1 = 坂) */
export function groundMaterial(mats, plain = false) {
  const m = new MeshStandardNodeMaterial(); m.name = plain ? 'ground:road' : 'ground:road+ring'; const p = positionWorld.xz, a = attribute('surf', 'vec4');
  const R = asphalt(mats, p, { u: a.x, lane: 1.95, edge: a.z, list: PATCHES.slice(0, 5) });
  if (plain) { m.colorNode = R.c; m.roughnessNode = R.r; m.metalnessNode = float(0); m.aoNode = R.ao; FLAT(m, R.n); return m; }
  const K = layered(mats.set('ringConcrete'), p, step(1e3, p.x)), D = texture(damageMap(mats), p.div(9.1).add(0.2)).toVar();
  const e = a.y, ring = smoothstep(0.012, -0.012, e).toVar(), run = p.y.add(p.x.mul(0.35)), j = abs(fract(run.div(4.6)).sub(0.5)).mul(4.6), joint = max(smoothstep(0.016, 0.006, j).mul(smoothstep(0, -0.05, e)), smoothstep(0.022, 0.006, abs(e))).toVar();
  const track = bell(abs(abs(a.x).sub(1.5)).sub(0.74), 0.26).mul(0.5);
  let k = K.albedo.mul(mix(float(0.62), float(1.12), D.b)).mul(mix(float(0.84), float(1.1), D.a)).mul(float(1).sub(track.mul(0.32))); k = mix(k, C(.075, .072, .060), D.r.mul(0.7)); k = mix(k, C(.150, .134, .104).mul(D.a.add(0.5)), smoothstep(0.9, 0.0, a.z.add(D.a.mul(0.8)).sub(0.35)).mul(0.65));
  let c = mix(R.c, k, ring); c = mix(c, vec3(0.022, 0.021, 0.018), joint.mul(0.85));
  m.colorNode = c; m.roughnessNode = mix(R.r, K.rough, ring); m.metalnessNode = float(0); m.aoNode = mix(R.ao, K.ao, ring); FLAT(m, mix(R.n, K.n, ring).mul(float(1).sub(joint)));
  return m;
}
/** 国道。帯の UV = (中心からの距離, 道のり) */
export function highwayMaterial(mats) {
  const m = new MeshStandardNodeMaterial(); m.name = 'ground:highway'; const q = uv(), R = asphalt(mats, positionWorld.xz.add(41), { u: q.x, lane: 1.75, edge: float(9), age: 0.75, list: PATCHES.slice(5) });
  m.colorNode = R.c.mul(C(.74, .755, .78)); m.roughnessNode = R.r; m.metalnessNode = float(0); m.aoNode = R.ao; FLAT(m, R.n); return m;
}
/** 歩道。UV = (車道側の縁からの距離, 道のり)。縁石は 60 cm ごと、床は 2.4 m ごとに目地 */
export function sidewalkMaterial(mats) {
  const m = new MeshStandardNodeMaterial(); m.name = 'ground:sidewalk'; const q = uv(), d = abs(q.x), p = positionWorld.xz, K = layered(mats.set('concrete'), p, smoothstep(0.38, 0.62, vnoise(p.mul(0.37)))), D = texture(damageMap(mats), p.div(7.7).add(0.6)).toVar(), up = smoothstep(0.5, 0.8, normalWorldGeometry.y);
  const curb = smoothstep(0.158, 0.150, d).toVar(), id = hash21(vec2(floor(q.y.div(0.6)), 3.3)), line = (v, w) => smoothstep(w, w * 0.35, v), gap = max(max(line(abs(d.sub(0.156)), 0.007), line(abs(fract(q.y.div(0.6)).sub(0.5)).mul(0.6).oneMinus().sub(0.7), 0.005).mul(curb)), line(float(0.5).sub(abs(fract(q.y.div(2.4)).sub(0.5))).mul(2.4), 0.007).mul(curb.oneMinus())).mul(up).toVar();
  let c = K.albedo.mul(mix(float(0.62), float(1.0), D.b)).mul(mix(float(0.84), float(1.08), D.a)).mul(mix(float(0.86), id.mul(0.22).add(1.02), curb)); c = mix(c, vec3(0.034, 0.033, 0.026), max(gap, D.r.mul(0.65).mul(curb.oneMinus())).mul(0.82));
  c = mix(c, C(.058, .066, .034), smoothstep(0.62, 0.78, D.b).mul(gap.mul(0.6).add(0.10)));
  const g = groundAt(p.add(normalWorldGeometry.xz.mul(0.05))); c = mix(c, C(.155, .138, .108), smoothstep(0.55, 0.0, g.y.abs().add(D.a.mul(0.5)).sub(0.2)).mul(up).mul(0.42)); c = c.mul(mix(float(0.62), float(1), up)); // 縁石の側面はタイヤと泥で黒ずむ
  m.colorNode = c; m.roughnessNode = K.rough; m.metalnessNode = float(0); m.aoNode = K.ao; const nn = normalWorldGeometry; m.normalNode = toView(nn.add(vec3(K.n.x, 0, K.n.y).mul(up).mul(0.9))); return m;
}
/** 路面標示。骨材の頭から剥げ、車輪の通る所ほど薄い */
export function paintMaterial(mats, tint, mask = null) {
  const m = new MeshStandardNodeMaterial(); m.name = 'ground:paint'; const p = positionWorld.xz, S = mats.set('asphalt'), t = texture(S.color, p.div(S.tile)).bias(U.mipBias), s = texture(S.surface, p.div(S.tile)).bias(U.mipBias), D = texture(damageMap(mats), p.div(5.3)).toVar(), D1 = texture(damageMap(mats), p.div(11.3)).toVar();
  const u = attribute('surf', 'float'), track = bell(abs(abs(u).sub(1.9)).sub(0.74), 0.3), wear = D.b.mul(0.62).add(D.a.mul(0.42)).add(track.mul(0.10)).add(t.a.oneMinus().mul(0.34)).add(D1.r.mul(0.4));
  let c = vec3(tint).mul(mix(float(0.70), float(1), D.a)).mul(mix(float(0.86), float(1), t.a)); c = mix(c, C(.115, .110, .100), smoothstep(0.52, 0.80, wear).mul(0.50)); m.colorNode = c;
  m.roughnessNode = float(0.80); m.metalnessNode = float(0); FLAT(m, s.rg.mul(2).sub(1).mul(0.42)); const fine = smoothstep(0.93, 0.80, wear); m.opacityNode = mask ? fine.mul(mask) : fine; m.alphaTest = 0.5; m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -6; return m;
}

/** 砂浜。波の届く所は締まって濡れ、その上に打ち上げられた海藻の筋、乾いた所は風紋と足跡のくぼみ */
export function beachMaterial(mats, wetness, distance) {
  const m = new MeshStandardNodeMaterial(); m.name = 'ground:beach'; const p = positionWorld.xz, S = mats.set('sand'), K = layered(S, p, smoothstep(0.35, 0.65, vnoise(p.mul(0.33)))), F = texture(S.surface, vec2(p.y, p.x).div(S.tile).mul(3.7)).bias(U.mipBias), D = texture(damageMap(mats), p.div(13)).toVar();
  const w = wetness.toVar(), s = distance.toVar(), dry = smoothstep(0.55, 0.1, w).toVar();
  // 人の歩いた跡: くぼみの列ではなく、踏み荒らされた浅い凹凸として
  const tread = pworleyDent(p.mul(1.9)).mul(dry).mul(smoothstep(0.42, 0.62, vnoise(p.mul(0.17)))).toVar();
  let c = K.albedo.mul(mix(float(0.80), float(1.16), D.b.mul(0.6).add(D.a.mul(0.4)))).mul(tread.z.mul(-0.22).add(1));
  const line = s.add(vnoise(vec2(p.x.mul(0.16), 2)).mul(5)).add(vnoise(p.mul(1.7)).mul(0.9)), wrack = bell(line.add(10.5), 0.55).mul(smoothstep(0.50, 0.66, D.a.mul(0.5).add(vnoise(p.mul(5.3)).mul(0.5)))).toVar(); c = mix(c, C(.040, .034, .020), wrack.mul(0.85));
  m.colorNode = c.mul(mix(vec3(1), vec3(0.42, 0.41, 0.41), w)); m.roughnessNode = mix(float(0.95), float(0.13), smoothstep(0.35, 0.95, w)); m.metalnessNode = float(0); m.aoNode = K.ao;
  FLAT(m, K.n.add(F.rg.mul(2).sub(1).mul(0.7)).mul(mix(float(1), float(0.10), smoothstep(0.3, 0.9, w))).add(tread.xy)); return m;
}
/** 岩壁。UV = (道のり, 高さ) m、color = (くぼみの遮蔽, 天端からの距離 m / 4, 0) */
export function cliffMaterial(mats) {
  const m = new MeshStandardNodeMaterial(); m.name = 'ground:cliff'; const q = uv(), v = attribute('color', 'vec3'), n = normalWorldGeometry, T = normalize(cross(vec3(0, 1, 0), n)), B = cross(n, T);
  const S = mats.set('rock'), K = layered(S, q, smoothstep(0.38, 0.62, vnoise(q.mul(0.52)))), F = texture(S.surface, q.div(S.tile).mul(4.7)).bias(U.mipBias), fc = texture(S.color, q.div(S.tile).mul(4.7)).bias(U.mipBias);
  const low = vnoise(q.mul(vec2(0.55, 0.8))).mul(0.6).add(vnoise(q.mul(vec2(1.9, 2.7))).mul(0.4)).toVar(), streak = vnoise(vec2(q.x.mul(5.2), q.y.mul(0.35))).mul(0.6).add(vnoise(vec2(q.x.mul(17), q.y.mul(0.9))).mul(0.4)).mul(smoothstep(0.75, 0.15, v.y)).toVar();
  let c = K.albedo.mul(fc.a.mul(0.7).add(0.66)).mul(mix(float(0.74), float(1.20), low)); c = mix(c, c.mul(C(.42, .40, .36)), smoothstep(0.42, 0.72, streak).mul(0.80)); // 上から垂れた雨水の黒ずみ
  const ledge = smoothstep(0.22, 0.70, n.y.add(K.n.y.mul(0.35))), wet = ledge.mul(0.80).add(smoothstep(0.14, 0.0, v.y).mul(0.55)).add(v.x.oneMinus().mul(0.35)), moss = smoothstep(0.42, 0.62, wet.mul(low.mul(0.9).add(0.25)).add(fc.a.sub(0.5).mul(0.55)).add(K.h.sub(0.5).mul(0.4))).toVar();
  c = mix(c, mix(C(.040, .058, .020), C(.110, .125, .042), fc.a), moss.mul(0.82));
  const up = positionWorld.y.sub(groundAt(positionWorld.xz.add(n.xz.mul(0.5))).x), foot = smoothstep(0.7, 0.0, up.sub(low.mul(0.5)).add(0.1)); c = mix(c, c.mul(C(.46, .41, .33)).add(C(.010, .008, .005)), foot.mul(0.75));
  m.colorNode = c.mul(v.x.mul(0.3).add(0.7)); m.roughnessNode = mix(K.rough, float(0.95), moss); m.metalnessNode = float(0); m.aoNode = min(K.ao, v.x);
  const nt = K.n.mul(1.0).add(F.rg.mul(2).sub(1).mul(0.55)); m.normalNode = toView(n.add(T.mul(nt.x)).add(B.mul(nt.y))); return m;
}
