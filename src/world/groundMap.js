/**
 * 地面の高さ表
 *
 * layout.groundY と通路の縁までの距離を 1 枚の表にしてシェーダーへ渡す。
 * 壁や柱の足元に土はねと苔を、路肩に砂だまりを、置き場所を知らないままどの素材にも付けられる。
 */
import { DataTexture, RGBAFormat, HalfFloatType, LinearFilter, DataUtils } from 'three/webgpu';
import { Fn, vec2, texture } from 'three/tsl';
import { groundY, corridorSD } from './layout.js';

const X0 = -150, X1 = 150, Z0 = -134, Z1 = 34, STEP = 0.7, W = Math.round((X1 - X0) / STEP), H = Math.round((Z1 - Z0) / STEP);
let map = null;
function table() {
  if (map) return map; const d = new Uint16Array(W * H * 4), h = DataUtils.toHalfFloat;
  for (let j = 0, o = 0; j < H; j++) for (let i = 0; i < W; i++, o += 4) { const x = X0 + (i + 0.5) * STEP, z = Z0 + (j + 0.5) * STEP; d[o] = h(groundY(x, z)); d[o + 1] = h(Math.max(-9, Math.min(9, corridorSD(x, z)))); }
  map = new DataTexture(d, W, H, RGBAFormat, HalfFloatType); map.minFilter = map.magFilter = LinearFilter; map.needsUpdate = true; return map;
}
/** ワールドの xz → vec2(地面の高さ, 通路の縁までの距離 (内側が負)) */
export const groundAt = /*@__PURE__*/ Fn(([p]) => texture(table()).sample(p.sub(vec2(X0, Z0)).div(vec2(X1 - X0, Z1 - Z0))).level(0).xy);
