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
import { bakeSurface } from './bake.js';
import { pnoise, pfbm, pworley, vnoise, hash21, ridged } from './noise.js';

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
const DEFS = {
  asphalt: { tile: 3.2, strength: 0.55, cavity: 2.2,
    height: (p) => { const a = pworley(p.mul(150), float(150)), b = pworley(p.mul(74), float(74)); return float(0.55).sub(a.x.mul(0.34)).add(b.z.mul(0.14)).add(pfbm(p, 6, 4).mul(0.26)).sub(cracks(p, 2, 0.013).mul(crackMask(p)).mul(0.4)); },
    color: (p, h) => { const g = pworley(p.mul(150), float(150)).z; const m = pfbm(p, 3, 5, 0.55, 3); const base = mix(C(.075, .076, .078), C(.15, .147, .14), m); return base.mul(g.mul(0.55).add(0.72)).add(step(0.94, g).mul(0.09)).mul(cracks(p, 2, 0.016).mul(crackMask(p)).mul(-0.55).add(1)); },
    rough: (p, h) => float(0.93).sub(pfbm(p, 5, 3, 0.5, 9).mul(0.14)) },
  concrete: { tile: 3, strength: 0.4,
    height: (p) => pfbm(p, 8, 6, 0.55).mul(0.5).add(0.35).sub(smoothstep(0.34, 0.1, pworley(p.mul(46), float(46)).x).mul(step(0.8, pworley(p.mul(46), float(46)).z)).mul(0.35)).sub(cracks(p, 2, 0.012, 4).mul(0.3)),
    color: (p, h) => { const m = pfbm(p, 3, 6, 0.55, 1), d = pfbm(p, 12, 4, 0.6, 6); return mix(C(.30, .29, .265), C(.52, .505, .47), m).mul(d.mul(0.35).add(0.8)).mul(cracks(p, 2, 0.016, 4).mul(-0.5).add(1)); },
    rough: (p) => pfbm(p, 10, 4, 0.5, 2).mul(0.2).add(0.74) },
  concreteWall: { tile: 5, strength: 0.42,
    height: (p) => { const seam = max(smoothstep(0.006, 0, abs(fract(p.x.mul(3)).sub(0.5)).sub(0.494).abs()), smoothstep(0.008, 0, abs(fract(p.y.mul(5)).sub(0.5)).sub(0.492).abs())); const tie = smoothstep(0.03, 0.02, length(fract(p.mul(vec2(6, 5))).sub(0.5).mul(vec2(1, 1.2)))); return pfbm(p, 9, 5, 0.55).mul(0.36).add(0.46).sub(seam.mul(0.24)).sub(tie.mul(0.3)); },
    color: (p, h) => { const m = pfbm(p, 3, 6, 0.55, 8); const streak = pnoise(vec2(p.x.mul(64), p.y.mul(2)), float(64)).mul(pnoise(vec2(p.x.mul(16), p.y.mul(3)), float(16))); const moss = smoothstep(0.56, 0.8, pfbm(p, 5, 5, 0.6, 12)); return mix(mix(C(.27, .26, .235), C(.50, .485, .445), m), C(.10, .10, .085), streak.mul(0.75)).mul(mix(vec3(1), C(.62, .72, .5), moss.mul(0.6))); },
    rough: (p) => pfbm(p, 8, 4).mul(0.18).add(0.77) },
  ringConcrete: { tile: 2.4, strength: 0.7,
    height: (p) => { const g = p.mul(vec2(6, 8)); const row = floor(g.y); const q = vec2(g.x.add(mod(row, 2).mul(0.5)), g.y); const c = fract(q).sub(0.5).mul(vec2(1.0, 0.75)); const r = length(c); const ring = smoothstep(0.045, 0.02, abs(r.sub(0.21))); return pfbm(p, 12, 5).mul(0.22).add(0.6).sub(ring.mul(0.42)); },
    color: (p, h) => mix(C(.33, .32, .29), C(.56, .54, .50), pfbm(p, 4, 6, 0.55, 3)).mul(smoothstep(0.24, 0.55, h).mul(0.5).add(0.5)),
    rough: (p) => pfbm(p, 9, 4).mul(0.16).add(0.78) },
  blockWall: { tile: 2.8, strength: 1.1, cavity: 2.4,
    height: (p) => { const g = p.mul(vec2(6, 8)); const row = floor(g.y); const q = vec2(g.x.add(mod(row, 2).mul(0.5)), g.y); const f = abs(fract(q).sub(0.5)); const e = max(f.x, f.y); const face = smoothstep(0.485, 0.40, e); return face.mul(pfbm(p, 14, 4, 0.55, 2).mul(0.42).add(0.5)).add(0.04); },
    color: (p, h) => { const g = p.mul(vec2(6, 8)); const row = floor(g.y); const id = hash21(mod(vec2(floor(g.x.add(mod(row, 2).mul(0.5))), row), vec2(6, 8)).add(3.7)); const m = pfbm(p, 4, 5, 0.6, 5); return mix(C(.24, .23, .205), C(.47, .455, .41), id.mul(0.45).add(m.mul(0.55))).mul(smoothstep(0.08, 0.5, h).mul(0.68).add(0.32)).mul(mix(vec3(1), C(.6, .7, .45), smoothstep(.55, .78, m).mul(0.55))); },
    rough: (p) => pfbm(p, 8, 4).mul(0.14).add(0.82) },
  rock: { tile: 5, strength: 1.5, cavity: 2.6,
    height: (p) => { const q = p.add(vec2(pfbm(p, 3, 4, 0.5, 2), pfbm(p, 3, 4, 0.5, 6)).sub(0.5).mul(0.3)); const a = pworley(q.mul(5), float(5)), b = pworley(q.mul(13), float(13)); return a.y.sub(a.x).mul(0.45).add(b.y.sub(b.x).mul(0.22)).add(ridged(pfbm(p, 8, 5, 0.55)).mul(0.36)); },
    color: (p, h) => mix(C(.075, .07, .06), C(.31, .28, .225), smoothstep(0.1, 0.8, h)).mul(pfbm(p, 5, 5, 0.6, 7).mul(0.8).add(0.55)).mul(mix(vec3(1), C(.55, .68, .36), smoothstep(.52, .74, pfbm(p, 3, 6, 0.6, 14)).mul(0.7))),
    rough: () => float(0.92) },
  ballast: { tile: 1.7, strength: 1.5, cavity: 3,
    height: (p) => { const a = pworley(p.mul(22), float(22)), b = pworley(p.mul(35).add(0.5), float(35)); return max(float(1).sub(a.x.mul(1.35)).mul(a.z.mul(0.4).add(0.6)), float(0.8).sub(b.x.mul(1.3)).mul(b.z.mul(0.5).add(0.4))); },
    color: (p, h) => { const id = pworley(p.mul(22), float(22)).z; const tone = mix(C(.17, .15, .13), C(.42, .385, .34), id); return mix(tone, C(.27, .155, .085), smoothstep(.4, .8, pfbm(p, 3, 4, .5, 3)).mul(0.5)).mul(smoothstep(0.05, 0.62, h).mul(0.85).add(0.15)); },
    rough: () => float(0.94) },
  sand: { tile: 4, strength: 0.5,
    height: (p) => { const w = pfbm(p, 4, 4, 0.5, 3); const rip = sin(p.y.mul(6.28318 * 22).add(w.mul(16))).mul(0.5).add(0.5); return rip.mul(0.16).mul(smoothstep(.35, .65, w)).add(pfbm(p, 6, 4).mul(0.42)).add(pnoise(p.mul(256), float(256)).mul(0.22)); },
    color: (p, h) => { const g = pnoise(p.mul(420), float(420)); return mix(C(.21, .185, .15), C(.36, .325, .265), pfbm(p, 4, 6, 0.55, 5)).mul(g.mul(0.35).add(0.82)).mul(step(0.985, pworley(p.mul(60), float(60)).z).mul(0.8).add(1)); },
    rough: () => float(0.95) },
  soil: { tile: 3, strength: 1, cavity: 2,
    height: (p) => pfbm(p, 9, 6, 0.6).mul(0.8).add(pnoise(p.mul(130), float(130)).mul(0.2)),
    color: (p, h) => { const g = pfbm(p, 4, 6, 0.6, 5); const blade = pnoise(vec2(p.x.mul(180), p.y.mul(40)), float(180)).mul(0.6).add(0.6); return mix(C(.135, .10, .062), mix(C(.064, .095, .030), C(.158, .178, .068), pfbm(p, 7, 4, .5, 9)).mul(blade), smoothstep(.36, .54, g)); },
    rough: () => float(0.96) },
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
    const samp = (tex) => {
      if (!antiTile) return tex.sample(uv0);
      // 回転・拡大率の違う 2 層を低周波マスクで混ぜ、反復を隠す
      const c = Math.cos(0.9), si = Math.sin(0.9);
      const uv1 = vec2(uv0.x.mul(c).sub(uv0.y.mul(si)), uv0.x.mul(si).add(uv0.y.mul(c))).mul(0.73).add(0.37);
      const w = smoothstep(0.38, 0.62, vnoise(coord.mul(0.37)));
      return mix(tex.sample(uv0), tex.sample(uv1), w.mul(layered));
    };
    const col = samp(texture(s.color)).toVar(), sur = samp(texture(s.surface)).toVar();
    let albedo = col.rgb.mul(col.rgb);
    const mac = vnoise(coord.mul(0.11)).mul(0.6).add(vnoise(coord.mul(0.53)).mul(0.4));
    albedo = albedo.mul(mix(float(1), mac.mul(0.7).add(0.66), macro));
    albedo = albedo.mul(tint?.isNode ? tint : uniform(new Color(tint)));
    if (o.vertexTint) albedo = albedo.mul(attribute('color', 'vec3'));
    let r = sur.b.mul(rough);
    if (o.rust) { const z = smoothstep(rust.oneMinus(), float(1.05).sub(rust.mul(0.8)), col.a.mul(0.6).add(vnoise(coord.mul(2.3)).mul(0.5))); albedo = mix(albedo, C(.17, .072, .028).mul(col.a.add(0.55)), z); r = mix(r, float(0.94), z); }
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
    const col = texture(s.color, p), sur = texture(s.surface, p);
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
