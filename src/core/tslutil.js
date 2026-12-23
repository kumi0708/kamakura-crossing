/** TSL の小さな共有関数 */
import { Fn, fract, dot, vec2, exp, float } from 'three/tsl';
export const interleaved = /*@__PURE__*/ Fn(([p]) => fract(fract(dot(p, vec2(0.06711056, 0.00583715))).mul(52.9829189)));
export const expFog = /*@__PURE__*/ Fn(([d, k]) => float(1).sub(exp(d.mul(k).negate())));
