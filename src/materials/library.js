/**
 * マテリアルライブラリ
 *
 * 使い方:
 *   mats.world('concrete', { scale: 2.5 })  … ワールド座標で貼る (UV 不要・静的オブジェクト用)
 *   mats.local('paintedMetal', {...})       … メッシュの UV で貼る (動く物・小物用)
 * 同じ引数なら同じインスタンスを返すので、ジオメトリの統合やバッチングが効く。
 */
import { MeshStandardNodeMaterial, MeshPhysicalNodeMaterial, Color, DoubleSide, FrontSide } from 'three/webgpu';
import {
  Fn, float, vec2, vec3, vec4, uv, mix, smoothstep, step, abs, sin, cos, fract, floor, max, min, clamp, length, pow, texture, positionWorld, normalWorldGeometry,
  cameraViewMatrix, normalize, color as colorNode, attribute, transformNormalToView, dot, mod, faceDirection, uniform,
} from 'three/tsl';
import { U } from '../core/context.js';
import { pickLayer } from '../core/tslutil.js';
import { bakeSurface } from './bake.js';
import { pnoise, pfbm, pworley, pfacet, pridge, vnoise, hash21, ridged } from './noise.js';
import { groundAt } from '../world/groundMap.js';

const C = (r, g, b) => vec3(r, g, b);
/** ひびの入る範囲を限り、途中で消える自然な走り方にする */
const crackMask = (p) => smoothstep(0.50, 0.60, pfbm(p, 3, 4, 0.5, 21));
const cracks = (p, f, w, seed = 0) => {
  // Worley のセル境界を歪ませた細いひび
  const q = p.add(vec2(pfbm(p, 4, 3, 0.5, seed + 2), pfbm(p, 4, 3, 0.5, seed + 5)).sub(0.5).mul(0.16));
  const c = pworley(q.mul(f), float(f));
  return smoothstep(w, 0, c.y.sub(c.x));
};

/** 表面定義。実寸の目安は tile (m) */
/** 砕石の並び → [大きい石, 小石, 割れ面] */
const gravel = (p) => { const q = p.add(vec2(pnoise(p.mul(60), float(60)), pnoise(p.mul(60).add(7), float(60))).sub(0.5).mul(0.012)); return [pworley(q.mul(26), float(26)), pworley(q.mul(58).add(0.5), float(58)), pfacet(p.mul(52), float(52))]; };
const DEFS = {
  asphalt: { tile: 2.7, strength: 0.24, cavity: 1.1, size: 2, // 骨材は 6〜12 mm の角張った砕石。頭は車に磨かれて平ら
    height: (p) => { const q = p.add(vec2(pnoise(p.mul(460), float(460)), pnoise(p.mul(460).add(9), float(460))).sub(0.5).mul(0.0008)), a = pworley(q.mul(420), float(420)), b = pworley(q.mul(190), float(190)); return float(0.36).add(smoothstep(0.02, 0.30, a.y.sub(a.x)).mul(a.z.mul(0.20).add(0.02))).add(smoothstep(0.06, 0.20, b.y.sub(b.x)).mul(step(0.70, b.z)).mul(0.12)).add(pfbm(p, 60, 3).mul(0.12)).add(pfbm(p, 6, 3).mul(0.14)); },
    color: (p, h) => {
      const q = p.add(vec2(pnoise(p.mul(460), float(460)), pnoise(p.mul(460).add(9), float(460))).sub(0.5).mul(0.0008)), a = pworley(q.mul(420), float(420)), b = pworley(q.mul(190), float(190)), m = pfbm(p, 3, 5, 0.55, 3), t = a.z, g = pfbm(p, 90, 3, 0.6, 5);
      const stone = mix(mix(C(.070, .070, .070), C(.146, .144, .140), t.mul(t)), C(.122, .113, .100), step(0.88, fract(t.mul(7.3)))), tar = mix(C(.066, .066, .067), C(.092, .091, .089), m);
      const c = mix(tar, stone, smoothstep(0.0, 0.26, a.y.sub(a.x)).mul(0.80)); return mix(c, mix(C(.095, .095, .095), C(.172, .169, .163), fract(b.z.mul(9.1))), smoothstep(0.05, 0.16, b.y.sub(b.x)).mul(step(0.70, b.z)).mul(0.58)).mul(m.mul(0.30).add(0.80)).mul(g.mul(0.5).add(0.76)); },
    rough: (p, h) => float(0.95).sub(smoothstep(0.42, 0.7, h).mul(0.15)) },
  concrete: { tile: 3, strength: 0.4,
    height: (p) => pfbm(p, 8, 6, 0.55).mul(0.5).add(0.35).add(pfbm(p, 90, 3, 0.6, 7).mul(0.10)).sub(smoothstep(0.30, 0.12, pworley(p.mul(150), float(150)).x).mul(step(0.93, pworley(p.mul(150), float(150)).z)).mul(0.09)).sub(cracks(p, 2, 0.007, 4).mul(crackMask(p)).mul(0.22)),
    color: (p, h) => { const m = pfbm(p, 3, 6, 0.55, 1), d = pfbm(p, 12, 4, 0.6, 6); return mix(C(.30, .29, .265), C(.52, .505, .47), m).mul(d.mul(0.35).add(0.8)).mul(pfbm(p, 70, 4, 0.6, 9).mul(0.30).add(0.85)).mul(cracks(p, 2, 0.009, 4).mul(crackMask(p)).mul(-0.5).add(1)); },
    rough: (p) => pfbm(p, 10, 4, 0.5, 2).mul(0.2).add(0.74) },
  concreteWall: { tile: 5, strength: 0.42,
    height: (p) => { const seam = max(smoothstep(0.006, 0, abs(fract(p.x.mul(3)).sub(0.5)).sub(0.494).abs()), smoothstep(0.008, 0, abs(fract(p.y.mul(5)).sub(0.5)).sub(0.492).abs())); const tie = smoothstep(0.03, 0.02, length(fract(p.mul(vec2(6, 5))).sub(0.5).mul(vec2(1, 1.2)))); return pfbm(p, 9, 5, 0.55).mul(0.36).add(0.46).sub(seam.mul(0.24)).sub(tie.mul(0.3)); },
    color: (p, h) => { const m = pfbm(p, 3, 6, 0.55, 8); const streak = pnoise(vec2(p.x.mul(64), p.y.mul(2)), float(64)).mul(pnoise(vec2(p.x.mul(16), p.y.mul(3)), float(16))); const moss = smoothstep(0.56, 0.8, pfbm(p, 5, 5, 0.6, 12)); return mix(mix(C(.27, .26, .235), C(.50, .485, .445), m), C(.10, .10, .085), streak.mul(0.75)).mul(mix(vec3(1), C(.62, .72, .5), moss.mul(0.6))); },
    rough: (p) => pfbm(p, 8, 4).mul(0.18).add(0.77) },
  ringConcrete: { tile: 2.4, strength: 0.5, cavity: 2.2, size: 2,
    height: (p) => { const g = p.mul(vec2(8, 10)), row = floor(g.y), q = vec2(g.x.add(mod(row, 2).mul(0.5)), g.y), r = length(fract(q).sub(0.5).mul(vec2(1.0, 0.8))), ring = smoothstep(0.075, 0.035, abs(r.sub(0.235))); return pfbm(p, 12, 5).mul(0.20).add(pfbm(p, 70, 2).mul(0.08)).add(0.60).sub(ring.mul(0.36)); },
    color: (p, h) => { const m = pfbm(p, 4, 6, 0.55, 3), g = pfbm(p, 60, 3, 0.6, 8); return mix(C(.235, .228, .208), C(.40, .388, .355), m).mul(g.mul(0.5).add(0.75)).mul(smoothstep(0.30, 0.60, h).mul(0.45).add(0.55)); },
    rough: (p) => pfbm(p, 9, 4).mul(0.12).add(0.84) },
  blockWall: { tile: 2.8, strength: 1.1, cavity: 2.4,
    height: (p) => { const g = p.mul(vec2(6, 8)); const row = floor(g.y); const q = vec2(g.x.add(mod(row, 2).mul(0.5)), g.y); const f = abs(fract(q).sub(0.5)); const e = max(f.x, f.y); const face = smoothstep(0.485, 0.40, e); return face.mul(pfbm(p, 14, 4, 0.55, 2).mul(0.42).add(0.5)).add(0.04); },
    color: (p, h) => { const g = p.mul(vec2(6, 8)); const row = floor(g.y); const id = hash21(mod(vec2(floor(g.x.add(mod(row, 2).mul(0.5))), row), vec2(6, 8)).add(3.7)); const m = pfbm(p, 4, 5, 0.6, 5); return mix(C(.24, .23, .205), C(.47, .455, .41), id.mul(0.45).add(m.mul(0.55))).mul(smoothstep(0.08, 0.5, h).mul(0.68).add(0.32)).mul(mix(vec3(1), C(.6, .7, .45), smoothstep(.55, .78, m).mul(0.55))); },
    rough: (p) => pfbm(p, 8, 4).mul(0.14).add(0.82) },
  // 風化した砂岩: 横に走る層理と、重なり合う割れ肌、鉄分の赤み、地衣類の斑
  rock: { tile: 3.2, strength: 0.80, cavity: 1.9, size: 2,
    height: (p) => { const w = vec2(pfbm(p, 5, 5, 0.55, 2), pfbm(p, 5, 5, 0.55, 6)).sub(0.5), q = p.add(w.mul(0.07)); const A = pfacet(q.mul(vec2(7, 13)), vec2(7, 13)), B = pfacet(q.add(w.mul(0.03)).mul(vec2(19, 31)), vec2(19, 31)), D = pfacet(q.mul(vec2(47, 71)), vec2(47, 71)), bed = pridge(p.add(w.mul(vec2(0.10, 0.045))), [2, 21], 3, 0.5, 11); return A.mul(0.44).add(B.mul(0.26)).add(D.mul(0.12)).add(bed.mul(0.08)).add(pfbm(p, 40, 4, 0.55, 5).mul(0.13)).add(pfbm(q, 4, 4, 0.5, 9).mul(0.14)); },
    color: (p, h) => { const m = pfbm(p, 3, 6, 0.58, 7), f = pfbm(p, 36, 5, 0.62, 5), w = vec2(pfbm(p, 24, 4, 0.6), pfbm(p, 24, 4, 0.6, 4)).sub(0.5), iron = smoothstep(0.52, 0.74, pfbm(p.add(w.mul(0.05)), 5, 6, 0.62, 21)), li = pworley(p.add(w.mul(0.075)).mul(23), float(23)), lichen = smoothstep(0.42, 0.22, li.x).mul(step(0.72, li.z)).mul(smoothstep(0.44, 0.60, m)).mul(smoothstep(0.35, 0.6, f));
      let c = mix(C(.122, .114, .098), C(.318, .294, .248), smoothstep(0.28, 0.70, h).mul(0.60).add(m.mul(0.40))); c = mix(c, C(.285, .190, .105), iron.mul(0.42)); c = c.mul(f.mul(0.55).add(0.73)); return mix(c, C(.39, .395, .335), lichen.mul(0.55)); },
    rough: (p, h) => float(0.95).sub(h.mul(0.12)) },
  ballast: { tile: 1.7, strength: 1.15, cavity: 2.2, size: 2, // 角の立った砕石。石ごとに高さと向きが違い、すき間に小石が詰まる
    height: (p) => { const [a, b, e] = gravel(p); return max(smoothstep(0.0, 0.34, a.y.sub(a.x)).mul(a.z.mul(0.42).add(0.36)).add(e.mul(0.26)), smoothstep(0.0, 0.30, b.y.sub(b.x)).mul(b.z.mul(0.30).add(0.16)).add(e.mul(0.10))); },
    color: (p, h) => { const [a, b, e] = gravel(p), id = fract(a.z.mul(5.7).add(b.z.mul(step(h, 0.42)).mul(3.1))), tone = mix(mix(C(.150, .143, .134), C(.330, .318, .296), id), C(.300, .235, .175), step(0.80, fract(id.mul(9.3))).mul(0.7)); return mix(tone, C(.215, .135, .082), smoothstep(.45, .8, pfbm(p, 3, 4, .5, 3)).mul(0.42)).mul(smoothstep(0.08, 0.50, h).mul(0.80).add(0.20)).mul(e.mul(0.4).add(0.82)); },
    rough: () => float(0.94) },
  sand: { tile: 3.4, strength: 0.55, size: 2,
    height: (p) => { const w = pfbm(p, 4, 4, 0.5, 3), rip = sin(p.y.mul(6.28318 * 26).add(w.mul(18))).mul(0.5).add(0.5), g = pworley(p.mul(300), float(300)); return pow(rip, 1.6).mul(0.13).mul(smoothstep(.40, .62, w)).add(pfbm(p, 7, 6, 0.6).mul(0.50)).add(g.x.oneMinus().mul(g.z).mul(0.16)); },
    color: (p, h) => { const g = pworley(p.mul(300), float(300)), k = pworley(p.mul(70).add(0.3), float(70)), m = pfbm(p, 4, 6, 0.6, 5); const c = mix(C(.200, .172, .134), C(.330, .295, .238), m.mul(0.65).add(h.mul(0.35))).mul(g.z.mul(0.34).add(0.83)).mul(mix(float(1), float(0.55), step(0.93, fract(g.z.mul(17.3))))); return mix(c, mix(C(.60, .57, .50), C(.10, .09, .075), step(0.55, fract(k.z.mul(31)))), smoothstep(0.16, 0.08, k.x).mul(step(0.965, k.z))); },
    rough: () => float(0.95) },
  // 草地: 向きの違う細い葉を幾層も重ね、すき間に土をのぞかせる。方向は整数比にして継ぎ目をなくす
  soil: { tile: 1.9, strength: 0.6, cavity: 2.2, size: 2,
    height: (p) => { const w = vec2(pfbm(p, 9, 3, 0.5, 3), pfbm(p, 9, 3, 0.5, 8)).sub(0.5).mul(0.05), q = p.add(w); let h = float(0); [[1, 3], [3, -1], [2, -3], [3, 2], [1, -2]].forEach(([a, b], i) => { const l = Math.hypot(a, b), u = q.x.mul(a).add(q.y.mul(b)).mul(Math.round(34 / l)), v = q.x.mul(-b).add(q.y.mul(a)).mul(Math.round(300 / l)); const n = pnoise(vec2(u, v), vec2(4096, 4096)); h = max(h, smoothstep(0.42, 0.95, n).mul(0.62 + i * 0.075)); }); return h.mul(0.72).add(pfbm(p, 14, 4, 0.55, 2).mul(0.28)); },
    color: (p, h) => { const m = pfbm(p, 3, 6, 0.6, 5), t = pfbm(p, 17, 4, 0.6, 9); const leaf = mix(C(.040, .058, .020), mix(C(.078, .108, .036), C(.128, .134, .056), t), smoothstep(0.12, 0.75, h)); return mix(mix(C(.085, .070, .050), C(.150, .126, .090), h), leaf, smoothstep(0.24, 0.40, m.add(h.mul(0.22)))).mul(t.mul(0.4).add(0.8)); },
    rough: () => float(0.93) },
  stucco: { tile: 2, strength: 0.45,
    height: (p) => pfbm(p, 40, 4, 0.6).mul(0.7).add(pworley(p.mul(60), float(60)).x.mul(0.3)),
    color: (p, h) => { const streak = pnoise(vec2(p.x.mul(48), p.y.mul(2)), float(48)); return vec3(0.82).mul(pfbm(p, 3, 5, .5, 2).mul(0.16).add(0.88)).mul(streak.mul(-0.12).add(1.04)); },
    rough: () => float(0.9) },
  tileStone: { tile: 2.4, strength: 0.9, cavity: 2,
    height: (p) => { const g = p.mul(vec2(5, 9)); const row = floor(g.y); const q = vec2(g.x.add(hash21(vec2(mod(row, 9), 3.1)).mul(1)), g.y); const f = abs(fract(q).sub(0.5)); const e = max(f.x.mul(1.02), f.y.mul(1.04)); return smoothstep(0.5, 0.46, e).mul(pfbm(p, 16, 4, .55, 2).mul(0.5).add(0.45)); },
    color: (p, h) => { const g = p.mul(vec2(5, 9)); const row = floor(g.y); const ix = mod(floor(g.x.add(hash21(vec2(mod(row, 9), 3.1)))), 5); const id = hash21(vec2(ix, mod(row, 9)).add(1.7)); return mix(C(.37, .30, .205), C(.64, .55, .41), id.mul(0.7).add(pfbm(p, 6, 4).mul(0.3))).mul(smoothstep(0, 0.35, h).mul(0.7).add(0.3)); },
    rough: () => float(0.86) },
  roofTile: { tile: 2, strength: 1.4, cavity: 2,
    height: (p) => { const g = p.mul(vec2(8, 8)); const w = sin(g.x.mul(6.28318)).mul(0.5).add(0.5); return w.mul(0.42).add(fract(g.y).oneMinus().mul(0.4)).add(pfbm(p, 20, 3).mul(0.1)); },
    color: (p, h) => vec3(0.62).mul(hash21(mod(floor(p.mul(8)), 8).add(2.3)).mul(0.32).add(0.76)).mul(pfbm(p, 4, 5, .55, 4).mul(0.4).add(0.72)).mul(smoothstep(0, .35, fract(p.y.mul(8)).oneMinus()).mul(0.6).add(0.4)),
    rough: (p) => pfbm(p, 9, 3).mul(0.25).add(0.45) },
  wood: { tile: 1.6, strength: 0.6,
    height: (p) => { const plank = abs(fract(p.x.mul(8)).sub(0.5)); const grain = pnoise(vec2(p.x.mul(128), p.y.mul(5)), float(128)); return smoothstep(0.5, 0.46, plank).mul(grain.mul(0.45).add(0.5)); },
    color: (p, h) => { const id = hash21(vec2(floor(p.x.mul(8)), 4.2)); const grain = pnoise(vec2(p.x.mul(96), p.y.mul(4)), float(96)); return mix(C(.15, .115, .08), C(.36, .30, .225), grain.mul(0.6).add(id.mul(0.4))).mul(smoothstep(0, .4, h).mul(0.75).add(0.25)); },
    rough: () => float(0.88) },
  // 塗装金属: 高さ成分 a を「錆の出やすさ」として利用する
  paintedMetal: { tile: 1.5, strength: 0.22,
    height: (p) => pfbm(p, 5, 6, 0.6, 4),
    color: (p, h) => vec3(0.9).mul(pfbm(p, 9, 4, .5, 2).mul(0.12).add(0.92)),
    rough: (p, h) => pfbm(p, 12, 4).mul(0.22).add(0.3) },
  galvanized: { tile: 1, strength: 0.2,
    height: (p) => pworley(p.mul(18), float(18)).z.mul(0.3).add(pfbm(p, 10, 4).mul(0.6)),
    color: (p, h) => vec3(pworley(p.mul(18), float(18)).z.mul(0.12).add(0.44)).mul(C(.98, 1, 1.02)).mul(pfbm(p, 4, 5, .55, 3).mul(0.35).add(0.78)),
    rough: (p) => pfbm(p, 9, 4).mul(0.25).add(0.4) },
};

export class MaterialLibrary {
  constructor(renderer, { size = 1024 } = {}) { this.renderer = renderer; this.size = size; this.sets = new Map(); this.cache = new Map(); }

  /** 焼き込み済みの表面マップ {color, surface, tile} */
  set(name) {
    if (!DEFS[name]) throw new Error(`未定義の表面: ${name}`);
    if (!this.sets.has(name)) this.sets.set(name, { ...bakeSurface(this.renderer, DEFS[name], this.size), tile: DEFS[name].tile });
    return this.sets.get(name);
  }

  /** 主軸投影の UV と接線基底。壁の UV は y が上向き */
  static boxMap() {
    const n = normalWorldGeometry.mul(faceDirection), a = abs(n), p = positionWorld;
    const isY = a.y.greaterThan(max(a.x, a.z)), isX = a.x.greaterThan(a.z);
    const coord = isY.select(p.xz, isX.select(p.zy, p.xy));
    const T = isY.select(vec3(1, 0, 0), isX.select(vec3(0, 0, 1), vec3(1, 0, 0)));
    const B = isY.select(vec3(0, 0, 1), vec3(0, 1, 0));
    return { coord, T, B, n };
  }

  /**
   * ワールド座標で貼る素材。
   * @param {string} name
   * @param {object} o  scale(タイル長の倍率) tint(色 or ノード) rough(粗さ倍率) macro(大域ムラ 0..1) antiTile rust(0..1) wetNode vertexTint side
   */
  world(name, o = {}) {
    const key = 'w:' + name + JSON.stringify({ ...o, wetNode: o.wetNode?.uuid, tint: o.tint?.isNode ? o.tint.uuid : o.tint });
    if (this.cache.has(key)) return this.cache.get(key);
    const s = this.set(name), m = new MeshStandardNodeMaterial();
    // 数値は uniform にして、色や縮尺だけが違う素材どうしで 1 本のシェーダーを共用する
    const { scale = 1, tint = 0xffffff, antiTile = true } = o, rough = uniform(o.rough ?? 1), macro = uniform(o.macro ?? 0.5), normal = uniform(o.normal ?? 1), rust = uniform(o.rust ?? 0);
    const layered = uniform(['asphalt', 'sand', 'concrete', 'soil', 'rock'].includes(name) ? 1 : 0);
    const { coord, T, B, n } = MaterialLibrary.boxMap();
    const k = uniform(1 / (s.tile * scale)), uv0 = coord.mul(k);
    // 回転・拡大率の違う 2 つの貼り方を低周波の模様で切り替え、反復を隠す
    const pick = antiTile ? pickLayer(coord, k, smoothstep(0.38, 0.62, vnoise(coord.mul(0.37))).mul(layered), [Math.cos(0.9), Math.sin(0.9), 0.73, 0.37]) : null, samp = (tex) => (pick ? pick(tex) : tex.sample(uv0).bias(U.mipBias));
    const col = samp(texture(s.color)).toVar(), sur = samp(texture(s.surface)).toVar();
    let albedo = col.rgb.mul(col.rgb);
    const mac = vnoise(coord.mul(0.11)).mul(0.6).add(vnoise(coord.mul(0.53)).mul(0.4));
    albedo = albedo.mul(mix(float(1), mac.mul(0.7).add(0.66), macro));
    albedo = albedo.mul(tint?.isNode ? tint : uniform(new Color(tint)));
    if (o.vertexTint) albedo = albedo.mul(attribute('color', 'vec3'));
    let r = sur.b.mul(rough);
    if (o.rust) { const z = smoothstep(rust.oneMinus(), float(1.05).sub(rust.mul(0.8)), col.a.mul(0.6).add(vnoise(coord.mul(2.3)).mul(0.5))); albedo = mix(albedo, C(.17, .072, .028).mul(col.a.add(0.55)), z); r = mix(r, float(0.94), z); }
    // 地面に接する所: 雨の跳ねた土と湿り、日の当たらない側には苔
    const flank = smoothstep(0.75, 0.35, abs(n.y)), gy = groundAt(positionWorld.xz.add(n.xz.mul(0.42))).x, up = positionWorld.y.sub(gy), nz = vnoise(coord.mul(vec2(2.1, 1.3))).mul(0.6).add(vnoise(coord.mul(9)).mul(0.4)).toVar();
    const splash = smoothstep(0.62, 0.0, up.sub(nz.mul(0.42)).add(0.10)).mul(smoothstep(-1.2, -0.3, up)).mul(flank).mul(uniform(o.grime ?? 0.8)).toVar(), moss = splash.mul(smoothstep(0.35, 0.7, nz)).mul(smoothstep(0.3, -0.5, dot(n, U.sunDir)).mul(0.6).add(0.4));
    albedo = mix(albedo, albedo.mul(C(.50, .44, .35)).add(C(.010, .008, .005)), splash.mul(0.85)); albedo = mix(albedo, C(.060, .078, .030).mul(col.a.add(0.5)), moss.mul(0.55)); r = mix(r, float(0.93), splash);
    if (o.wetNode) { const w = o.wetNode; albedo = albedo.mul(mix(float(1), float(0.48), w)); r = mix(r, float(0.16), w); }
    m.colorNode = albedo; m.roughnessNode = r; m.metalnessNode = uniform(o.metal ?? 0); m.aoNode = sur.a;
    const nt = sur.rg.mul(2).sub(1).mul(normal);
    m.normalNode = normalize(cameraViewMatrix.transformDirection(normalize(n.add(T.mul(nt.x)).add(B.mul(nt.y))))).mul(1);
    m.side = o.side ?? FrontSide; m.name = key;
    this.cache.set(key, m);
    return m;
  }

  /** メッシュ UV で貼る素材 (動く物・小物用)。rust で塩害の錆、dirt で下部の汚れ */
  local(name, o = {}) {
    const key = 'l:' + name + JSON.stringify({ ...o, tint: o.tint?.isNode ? o.tint.uuid : o.tint });
    if (this.cache.has(key)) return this.cache.get(key);
    const s = this.set(name), P = o.clearcoat ? MeshPhysicalNodeMaterial : MeshStandardNodeMaterial, m = new P();
    const { repeat = [1, 1], tint = 0xffffff, rough = 1, normal = 1 } = o;
    const p = uv().mul(vec2(...repeat));
    const col = texture(s.color, p).bias(U.mipBias), sur = texture(s.surface, p).bias(U.mipBias);
    let albedo = col.rgb.mul(col.rgb).mul(tint?.isNode ? tint : colorNode(new Color(tint)));
    if (o.vertexTint) albedo = albedo.mul(attribute('color', 'vec3'));
    let r = sur.b.mul(rough), metal = float(o.metal ?? 0);
    if (o.rust) { const z = smoothstep(1 - o.rust, 1.05 - o.rust * 0.8, col.a.mul(0.75).add(vnoise(p.mul(11)).mul(0.35))); albedo = mix(albedo, C(.17, .072, .028).mul(col.a.add(0.55)), z); r = mix(r, float(0.94), z); metal = mix(metal, float(0), z); }
    m.colorNode = albedo; m.roughnessNode = r; m.metalnessNode = metal;
    const nt = sur.rg.mul(2).sub(1).mul(0.6 * normal);
    // UV の向きに依存しすぎない弱い凹凸: 主軸基底で近似する
    m.normalNode = Fn(() => {
      const nn = attribute('normal', 'vec3'), a = abs(nn);
      const t = a.y.greaterThan(max(a.x, a.z)).select(vec3(1, 0, 0), a.x.greaterThan(a.z).select(vec3(0, 0, 1), vec3(1, 0, 0)));
      const b = a.y.greaterThan(max(a.x, a.z)).select(vec3(0, 0, 1), vec3(0, 1, 0));
      return transformNormalToView(normalize(nn.add(t.mul(nt.x)).add(b.mul(nt.y))));
    })();
    if (o.clearcoat) { m.clearcoat = o.clearcoat; m.clearcoatRoughness = o.clearcoatRoughness ?? 0.12; }
    m.side = o.side ?? FrontSide; m.name = key;
    this.cache.set(key, m);
    return m;
  }

  /** 単色の素材 (小物用) */
  plain(tint, { rough = 0.6, metal = 0, side = FrontSide, emissive = null } = {}) {
    const key = `p:${tint}:${rough}:${metal}:${side}:${emissive}`;
    if (this.cache.has(key)) return this.cache.get(key);
    const m = new MeshStandardNodeMaterial({ color: tint, roughness: rough, metalness: metal, side });
    if (emissive) m.emissive = new Color(emissive);
    m.name = key; this.cache.set(key, m);
    return m;
  }
}
export { DoubleSide };
