/** 周期境界を持つノイズ関数群 (TSL)。テクスチャの継ぎ目をなくすため、格子座標を period で折り返す */
import { Fn, float, vec2, vec3, floor, fract, mix, dot, sin, min, max, sqrt, abs, mod, clamp } from 'three/tsl';

export const hash21 = /*@__PURE__*/ Fn(([p]) => {
  const q = fract(vec3(p.x, p.y, p.x).mul(0.1031)).toVar();
  q.addAssign(dot(q, q.yzx.add(33.33)));
  return fract(q.x.add(q.y).mul(q.z));
});
export const hash22 = /*@__PURE__*/ Fn(([p]) => {
  const q = fract(vec3(p.x, p.y, p.x).mul(vec3(0.1031, 0.1030, 0.0973))).toVar();
  q.addAssign(dot(q, q.yzx.add(33.33)));
  return fract(q.xx.add(q.yz).mul(q.zy));
});

/** 周期つき value noise (0..1) */
export const pnoise = /*@__PURE__*/ Fn(([p, period]) => {
  const i = floor(p), f = fract(p);
  const u = f.mul(f).mul(f).mul(f.mul(f.mul(6).sub(15)).add(10));
  const h = (o) => hash21(mod(i.add(o), period).add(0.5));
  return mix(mix(h(vec2(0, 0)), h(vec2(1, 0)), u.x), mix(h(vec2(0, 1)), h(vec2(1, 1)), u.x), u.y);
});

/** 周期つき fbm。uv は 0..1、freq は整数 */
export function pfbm(uv, freq, octaves = 5, gain = 0.5, seed = 0) {
  let sum = float(0), amp = 1, norm = 0;
  for (let o = 0; o < octaves; o++) {
    const f = freq * 2 ** o;
    sum = sum.add(pnoise(uv.mul(f).add(seed * 7 + o * 3), float(f)).mul(amp));
    norm += amp; amp *= gain;
  }
  return sum.div(norm);
}

/** 周期つき稜線ノイズ (0..1)。割れ肌のような鋭い筋が立つ。freq は [横, 縦] */
export function pridge(uv, [fx, fy], octaves = 5, gain = 0.55, seed = 0) {
  let sum = float(0), amp = 1, norm = 0;
  for (let o = 0; o < octaves; o++) { const k = 2 ** o, f = vec2(fx * k, fy * k), n = pnoise(uv.mul(f).add(seed * 5 + o * 7), f); sum = sum.add(abs(n.mul(2).sub(1)).oneMinus().mul(amp)); norm += amp; amp *= gain; }
  return sum.div(norm);
}

/** 周期つき Worley ノイズ → vec3(F1, F2, セル乱数) */
export const pworley = /*@__PURE__*/ Fn(([p, period]) => {
  const i = floor(p), f = fract(p);
  const f1 = float(8).toVar(), f2 = float(8).toVar(), id = float(0).toVar();
  for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
    const o = vec2(x, y);
    const c = mod(i.add(o), period).add(0.5);
    const r = o.add(hash22(c).mul(0.86).add(0.07)).sub(f);
    const d = dot(r, r).toVar();
    f2.assign(min(f2, max(f1, d)));
    id.assign(d.lessThan(f1).select(hash21(c.add(17.3)), id));
    f1.assign(min(f1, d));
  }
  return vec3(sqrt(f1), sqrt(f2), id);
});

/** 周期つき割れ面ノイズ (0..1 前後)。傾きの違う浅いくぼみが鋭い稜で接する、欠いた石の肌。値は連続で、境目に段はできない */
export const pfacet = /*@__PURE__*/ Fn(([p, period]) => {
  const i = floor(p), f = fract(p), h = float(8).toVar();
  for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
    const o = vec2(x, y), c = mod(i.add(o), period).add(0.5), r = o.add(hash22(c).mul(0.86).add(0.07)).sub(f);
    h.assign(min(h, dot(r, r).mul(0.62).add(hash21(c.add(17.3)).mul(0.34)).add(dot(r, hash22(c.add(31.7)).sub(0.5)).mul(0.85)).add(0.12)));
  }
  return clamp(h, 0, 1);
});

/** 周期なしの軽量ノイズ (ワールド座標の大域ムラ用) */
export const vnoise = /*@__PURE__*/ Fn(([p]) => {
  const i = floor(p), f = fract(p);
  const u = f.mul(f).mul(f.mul(-2).add(3));
  return mix(mix(hash21(i), hash21(i.add(vec2(1, 0))), u.x), mix(hash21(i.add(vec2(0, 1))), hash21(i.add(vec2(1, 1))), u.x), u.y);
});
export const ridged = (n) => abs(n.mul(2).sub(1)).oneMinus();
export { sin as _sin };
