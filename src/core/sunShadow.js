/**
 * 太陽の影
 *
 * three の SunLight (2 段カスケード) を 3 段に広げ、足元の解像度を上げる。
 * さらに、遮る物までの距離から半影の幅を求める (PCSS)。地面に接した物の影は鋭く、
 * 高い電線や梢の影は太陽の視直径ぶんだけ淡くほどける。
 */
import { Vector2, Vector3, Vector4, Matrix4, OrthographicCamera, Frustum, WebGPUCoordinateSystem } from 'three/webgpu';
import { Fn, If, float, int, vec2, vec3, vec4, mix, normalWorld, positionView, reference, renderGroup, shadowPositionWorld, smoothstep, texture, uniform, screenCoordinate, fract, dot, cos, sin, sqrt, max, min, clamp, ivec2 } from 'three/tsl';
import { SunLight } from 'three/addons/lights/SunLight.js';
import { SunLightShadow } from 'three/addons/lights/SunLightShadow.js';
import { SunLightNode } from 'three/addons/lights/SunLightNode.js';
import { SunShadowNode } from 'three/addons/lights/SunShadowNode.js';

const COUNT = 3, FADE = 0.14;
/** 標本点の回転を毎フレーム変え、時間方向の合成で粒を消す */
import { framePhase as shadowPhase } from './tslutil.js';
export { shadowPhase };

const _orient = new Matrix4(), _toLight = new Matrix4(), _dir = new Vector3(), _up = new Vector3(), _center = new Vector3();
const corners = (n) => Array.from({ length: n }, () => new Vector3());
const _near = corners(4), _far = corners(4), _slice = corners(8);

class CascadeShadow extends SunLightShadow {
  constructor() {
    super(); this._viewportCount = COUNT; this._frameExtents.set(COUNT, 1); this._cascadeSplits = new Array(COUNT + 1).fill(0);
    while (this._cameras.length < COUNT) { this._cameras.push(new OrthographicCamera()); this._matrices.push(new Matrix4()); this._frustums.push(new Frustum()); this._cascadeData.push(new Vector4()); }
    while (this._viewports.length < COUNT) this._viewports.push(new Vector4());
    /** 段ごとの (1 m あたりの UV 幅 x, y, 奥行きの全長 m, 1 テクセルの幅 m) */
    this.scales = Array.from({ length: COUNT }, () => new Vector4()); this.splitBlend = 0.24;
  }
  updateMatrices(light, view) {
    if (view === undefined) return; const pad = 0.012; // 隣の段を読まない余白
    for (let i = 0; i < COUNT; i++) this._viewports[i].set(i + pad, pad, 1 - 2 * pad, 1 - 2 * pad);
    const res = this.mapSize.x * (1 - 2 * pad), n = view.near, f = Math.max(n + 1e-6, Math.min(this.camera.far, view.far)), S = this._cascadeSplits; S[0] = n;
    for (let i = 1; i < COUNT; i++) { const a = i / COUNT, u = n + (f - n) * a, l = Math.max(n, 1) * Math.pow(f / Math.max(n, 1), a); S[i] = u * this.splitBlend + l * (1 - this.splitBlend); } S[COUNT] = f;
    _dir.setFromMatrixPosition(light.matrixWorld).negate().normalize(); _up.set(0, 1, 0); if (Math.abs(_up.dot(_dir)) > 0.99) _up.set(0, 0, 1);
    _orient.lookAt(_center.set(0, 0, 0), _dir, _up); _toLight.copy(_orient).transpose().multiply(view.matrixWorld);
    const zN = view.reversedDepth ? 1 : view.coordinateSystem === WebGPUCoordinateSystem ? 0 : -1; let top = -Infinity;
    for (let i = 0; i < 4; i++) { const a = _near[i].set(i < 2 ? 1 : -1, i === 0 || i === 3 ? 1 : -1, zN).applyMatrix4(view.projectionMatrixInverse), b = _far[i].copy(a).multiplyScalar(f / n); a.applyMatrix4(_toLight); b.applyMatrix4(_toLight); top = Math.max(top, a.z, b.z); }
    top += Math.min(f, 90);
    for (let i = 0; i < COUNT; i++) {
      const c0 = i === 0 ? S[0] : this._cascadeData[i - 1].z, c1 = S[i + 1]; this._cascadeData[i].set(i === 0 ? -1e10 : c0, c1, c1 - FADE * (c1 - S[i]), 0);
      const t0 = (c0 - n) / (f - n), t1 = (c1 - n) / (f - n); _center.set(0, 0, 0);
      for (let j = 0; j < 4; j++) { _slice[j * 2].lerpVectors(_near[j], _far[j], t0); _slice[j * 2 + 1].lerpVectors(_near[j], _far[j], t1); _center.add(_slice[j * 2]).add(_slice[j * 2 + 1]); }
      _center.multiplyScalar(1 / 8); let r2 = 0, lo = Infinity; for (const p of _slice) { r2 = Math.max(r2, p.distanceToSquared(_center)); lo = Math.min(lo, p.z); }
      // 半径をわずかに丸め、回転や揺れで影の縁が泳がないよう格子に合わせる
      const r = Math.ceil((Math.sqrt(r2) / (1 - 1 / res)) * 16) / 16, tx = (2 * r) / res; _center.x = Math.round(_center.x / tx) * tx; _center.y = Math.round(_center.y / tx) * tx; _center.z = top + this.camera.near; _center.applyMatrix4(_orient);
      const c = this._cameras[i]; c.position.copy(_center); c.quaternion.setFromRotationMatrix(_orient); c.left = c.bottom = -r; c.right = c.top = r; c.near = this.camera.near; c.far = top - lo + 2 * c.near + 6; c.coordinateSystem = this.camera.coordinateSystem; c._reversedDepth = this.camera.reversedDepth; c.updateProjectionMatrix(); c.updateMatrixWorld();
      this._updateMatrix(c, this._matrices[i], this._frustums[i], this._viewports[i]); this.scales[i].set((1 - 2 * pad) / (2 * r) / COUNT, (1 - 2 * pad) / (2 * r), c.far - c.near, tx);
    }
  }
}

/** 3 段を横に並べた 1 枚が、端末で作れる画像の幅に収まる解像度 (WebGPU の標準の上限は 8192)。超えると画面全体が描かれなくなる */
export function shadowSize(backend, want) {
  const max = backend.device?.limits.maxTextureDimension2D ?? backend.gl?.getParameter(backend.gl.MAX_TEXTURE_SIZE) ?? 8192; return Math.min(want, Math.floor(max / COUNT / 64) * 64);
}

const TAPS = [];
for (let i = 0; i < 12; i++) { const r = Math.sqrt((i + 0.5) / 12), a = i * 2.39996323; TAPS.push([Math.cos(a) * r, Math.sin(a) * r]); }

class SoftShadowNode extends SunShadowNode {
  static get type() { return 'SoftSunShadowNode'; }
  _setupCascades(builder) {
    builder.observer.hasNode = true; const { shadow, shadowMap } = this, depthTexture = shadowMap.depthTexture, gpu = builder.renderer.backend.isWebGPUBackend === true;
    const bias = reference('normalBias', 'float', shadow).setGroup(renderGroup), size = uniform(new Vector2()).setGroup(renderGroup).onRenderUpdate((_, self) => self.value.set(shadowMap.width, shadowMap.height));
    const base = shadowPositionWorld.toVar(), N = normalWorld.toVar(), depth = positionView.z.negate().toVar(), out = float(1).toVar('shadowValue');
    const q = screenCoordinate.xy.add(vec2(shadowPhase.mul(5.588238), shadowPhase.mul(3.317)).mod(64)), ang = fract(fract(dot(q, vec2(0.06711056, 0.00583715))).mul(52.9829189)).mul(6.2831853).toVar(), ca = cos(ang).toVar(), sa = sin(ang).toVar();
    const spin = ([x, y]) => vec2(ca.mul(x).sub(sa.mul(y)), sa.mul(x).add(ca.mul(y)));
    const soft = uniform(0).setGroup(renderGroup).onRenderUpdate(() => shadow.radius);
    for (let i = COUNT - 1; i >= 0; i--) {
      const mat = uniform('mat4').setGroup(renderGroup).onRenderUpdate(() => shadow.getMatrix(i)), range = uniform('vec4').setGroup(renderGroup).onRenderUpdate(() => shadow._cascadeData[i]), sc = uniform('vec4').setGroup(renderGroup).onRenderUpdate(() => shadow.scales[i]);
      If(depth.greaterThanEqual(range.x).and(depth.lessThan(range.y)), () => {
        const co = this.setupShadowCoord(builder, mat.mul(vec4(base.add(N.mul(bias.add(sc.w.mul(0.9)))), 1))).toVar(), inside = co.x.greaterThanEqual(0).and(co.x.lessThanEqual(1)).and(co.y.greaterThanEqual(0)).and(co.y.lessThanEqual(1)).and(co.z.lessThanEqual(1));
        const v = float(1).toVar();
        If(inside, () => {
          const cmp = (uv, z) => texture(depthTexture, uv).compare(z);
          const w = float(sc.w.mul(1.3)).toVar(), hits = float(0).toVar(); // 半影の半径 (m) と、遮る物に当たった数
          if (gpu && i < 2) { // 遮蔽物の平均距離を探す (WebGL は比較用の深度を生で読めないので固定幅)
            const search = min(sc.w.mul(9), 0.42), sum = float(0).toVar(), n = hits;
            for (let k = 0; k < 8; k++) { const uv = co.xy.add(spin(TAPS[(k * 5) % 12]).mul(search).mul(sc.xy)), z = texture(depthTexture).load(ivec2(uv.mul(size))).x, hit = z.lessThan(co.z.sub(0.00025)).select(float(1), float(0)); sum.addAssign(z.mul(hit)); n.addAssign(hit); }
            If(n.greaterThan(0), () => { w.assign(clamp(co.z.sub(sum.div(max(n, 1))).mul(sc.z).mul(0.0085).mul(soft), sc.w.mul(0.75), 0.42)); });
          }
          const taps = (m) => { const s = float(0).toVar(); for (let k = 0; k < m; k++) s.addAssign(cmp(co.xy.add(spin(TAPS[Math.floor((k * 12) / m)]).mul(w).mul(sc.xy)), co.z)); v.assign(s.div(m)); };
          // 周りがすべて日なた、またはすべて日陰と分かった所は、少ない回数で済ませる (画面の大半がこれに当たる)
          if (gpu && i < 2) If(hits.greaterThan(0.5).and(hits.lessThan(7.5)), () => taps(10)).Else(() => taps(3)); else taps(i === 2 ? 6 : 10);
        });
        out.assign(mix(v, out, smoothstep(range.z, range.y, depth)));
      });
    }
    return mix(1, out, reference('intensity', 'float', shadow).setGroup(renderGroup));
  }
}

export class SoftSunLight extends SunLight { constructor(...a) { super(...a); this.shadow = new CascadeShadow(); this.type = 'SoftSunLight'; } }
class SoftSunLightNode extends SunLightNode { static get type() { return 'SoftSunLightNode'; } setupShadowNode() { return new SoftShadowNode(this.light); } }
SoftSunLight.registerNode(SoftSunLightNode);
