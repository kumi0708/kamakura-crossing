/**
 * 汀 (みぎわ) の運動
 *
 * 砂浜と海面の両方が同じ関数を参照するので、波が引いた瞬間に濡れた砂が現れ、
 * 時間を巻き戻せば水も泡も砂の乾きも正確に元へ戻る。
 */
import { Fn, float, vec2, vec3, vec4, floor, fract, mix, smoothstep, max, min, exp, sin, pow, texture, abs, clamp } from 'three/tsl';
import { DataTexture, RGBAFormat, HalfFloatType, LinearFilter, DataUtils } from 'three/webgpu';
import { U } from '../core/context.js';
import { shoreZ } from '../world/layout.js';
import { vnoise, hash21 } from '../materials/noise.js';

export const WAVE_PERIOD = 7.4;       // 砕波の周期 (秒)
const SPACING = 15.5;                 // 汀近くの波の間隔 (m)
const X0 = -1100, X1 = 1100, N = 1024;
const data = new Uint16Array(N * 4);
for (let i = 0; i < N; i++) { const x = X0 + ((X1 - X0) * i) / (N - 1); data[i * 4] = DataUtils.toHalfFloat(shoreZ(x)); data[i * 4 + 1] = DataUtils.toHalfFloat((shoreZ(x + 1) - shoreZ(x - 1)) / 2); }
const tex = new DataTexture(data, N, 1, RGBAFormat, HalfFloatType); tex.minFilter = tex.magFilter = LinearFilter; tex.needsUpdate = true;
const shoreTex = texture(tex);

/** 汀線からの距離 (沖が正) */
export const shoreDistance = /*@__PURE__*/ Fn(([p]) => { const s = shoreTex.sample(vec2(p.x.sub(X0).div(X1 - X0), 0.5)).level(0); return p.y.sub(s.r).div(s.g.mul(s.g).add(1).sqrt()); });
/** 水底までの深さ (平均水面基準)。layout.beachY と同じ勾配 */
export const shoreDepth = /*@__PURE__*/ Fn(([s]) => s.greaterThan(0).select(min(s.mul(0.042).sub(min(s.div(40), 1).mul(-0.35)), 14), pow(clamp(s.negate().div(41), 0, 1), 0.72).mul(-3)));

/** 波ごとの位相のゆらぎ。同じ波でも場所により先に崩れる */
const alongshore = (x) => vnoise(vec2(x.mul(0.021), 3.3)).mul(0.9).add(vnoise(vec2(x.mul(0.068), 9.1)).mul(0.32));

/**
 * 砕波の断面
 * @returns vec4(高さ, 泡の濃さ, 波頭の強さ, 波の通し番号の乱数)
 */
export const breaker = /*@__PURE__*/ Fn(([s, x]) => {
  // 沖ほど間隔が広い (浅水変形)
  const ph = pow(max(s.add(6), 0.01), 0.86).div(pow(SPACING, 0.86)).mul(1.05).add(U.time.div(WAVE_PERIOD)).add(alongshore(x));
  const id = floor(ph), f = fract(ph);
  const power = hash21(vec2(id, floor(x.mul(0.0085)))).mul(0.4).add(vnoise(vec2(x.mul(0.026).add(id.mul(5.7)), id.mul(2.3))).mul(0.95)).sub(0.05);
  const env = smoothstep(92, 34, s).mul(smoothstep(-1, 7, s)).mul(clamp(power, 0, 1.15)).toVar();
  // 岸側が切り立ち、沖側へなだらかに伸びる形
  const front = smoothstep(0, 0.13, f), back = exp(f.sub(0.13).max(0).mul(-6.4));
  const crest = front.mul(back);
  const broken = smoothstep(27, 15, s.add(vnoise(vec2(x.mul(0.05), id)).mul(12)).sub(4));
  const trail = exp(f.sub(0.09).max(0).mul(mix(float(16), float(3.0), broken))).reciprocal().mul(smoothstep(0.02, 0.1, f));
  const foam = trail.mul(mix(smoothstep(0.55, 1, power).mul(0.35), float(1), broken)).mul(smoothstep(0.12, 0.6, power)).mul(smoothstep(60, 24, s));
  return vec4(crest.mul(env).mul(0.92), foam.mul(smoothstep(-3, 2, s).mul(0.6).add(0.4)), crest.mul(env), power);
});

/** 遡上: 現在の水際が平均汀線から何 m 陸へ上がっているか → vec2(現在, この周期の最大) */
export const runup = /*@__PURE__*/ Fn(([x]) => {
  const ph = U.time.div(WAVE_PERIOD).add(alongshore(x)).add(0.36), id = floor(ph), f = fract(ph);
  const reach = vnoise(vec2(x.mul(0.043).add(id.mul(3.1)), id.mul(1.7))).mul(4.6).add(vnoise(vec2(x.mul(0.19), id)).mul(0.9)).add(1.1);
  const prev = vnoise(vec2(x.mul(0.043).add(id.sub(1).mul(3.1)), id.sub(1).mul(1.7))).mul(4.6).add(vnoise(vec2(x.mul(0.19), id.sub(1))).mul(0.9)).add(1.1);
  // 素早く駆け上がり、ゆっくり引く
  const up = sin(min(f.div(0.3), 1).mul(1.5708)), down = smoothstep(0.34, 1.0, f);
  const edge = mix(prev.mul(-0.35), reach, up).mul(down.oneMinus()).add(reach.mul(-0.35).mul(down));
  return vec2(edge, max(reach.mul(smoothstep(0.0, 0.3, f)), prev.mul(mix(float(1), float(0.72), f))));
});

/** 砂の濡れ具合 0..1 */
export const shoreWetness = (pos) => Fn(() => {
  const s = shoreDistance(pos.xz).toVar(), r = runup(pos.x);
  const n = vnoise(pos.xz.mul(1.6)).sub(0.5).mul(0.9);
  return clamp(smoothstep(-0.9, 0.5, s.add(r.y).add(n)).mul(0.92).add(smoothstep(-13, -5, s.add(n.mul(3))).mul(0.34)), 0, 1);
})();
