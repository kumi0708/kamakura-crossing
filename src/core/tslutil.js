/** TSL の小さな共有関数 */
import { Fn, fract, dot, vec2, exp, float, uniform, screenCoordinate, step, mix, dFdx, dFdy, exp2 } from 'three/tsl';
import { U } from './context.js';
export const interleaved = /*@__PURE__*/ Fn(([p]) => fract(fract(dot(p, vec2(0.06711056, 0.00583715))).mul(52.9829189)));
export const expFog = /*@__PURE__*/ Fn(([d, k]) => float(1).sub(exp(d.mul(k).negate())));
/** コマごとに変わる乱数の位相 (0..31)。影のぼかしと素材の層選びが使い、時間方向のなめらか化で平均される */
export const framePhase = uniform(0);
/**
 * 2 つの貼り方 (a, b) を割合 w で混ぜる。両方を読まずに、画素ごとにどちらか一方だけを選ぶので読み出しが半分で済む。
 * 座標が画素間で飛ぶため、ミップ用の傾きは元の座標から求めて渡す
 * @param p 元の座標 (m) @param k 1 / タイル長 @param turn b の [cos, sin, 倍率, ずらし]
 */
export function pickLayer(p, k, w, [c, s, zoom, shift]) {
  const lean = exp2(U.mipBias).mul(k), dx = dFdx(p).mul(lean), dy = dFdy(p).mul(lean), rot = (v) => vec2(v.x.mul(c).sub(v.y.mul(s)), v.x.mul(s).add(v.y.mul(c))).mul(zoom);
  const b = step(interleaved(screenCoordinate.xy.add(vec2(framePhase.mul(5.588238), framePhase.mul(3.317)))).add(1e-3), w).toVar(), a = p.mul(k), at = mix(a, rot(a).add(shift), b).toVar(), gx = mix(dx, rot(dx), b).toVar(), gy = mix(dy, rot(dy), b).toVar();
  return (t) => t.sample(at).grad(gx, gy);
}
