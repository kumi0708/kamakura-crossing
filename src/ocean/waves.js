/**
 * 波浪スペクトルの合成
 *
 * うねりから細波までを 3 段のタイル (170m / 34m / 6.4m) に分け、各タイルで方向と波長の異なる
 * Gerstner 波を多数合成してテクスチャへ書き出す。波数はタイルの整数格子に載せるので継ぎ目がなく、
 * タイル同士は無理数比なので反復も見えない。位相は CPU で 2π に畳むため、何時間後でも精度が落ちない。
 * 勾配の 2 乗もミップに積むので、遠方で潰れた細波は「粗さ」として正しく復元される (LEAN mapping)。
 */
import { RenderTarget, HalfFloatType, RGBAFormat, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, QuadMesh, NodeMaterial, NoBlending, Vector4 } from 'three/webgpu';
import { Fn, Loop, uniformArray, uv, vec2, vec3, vec4, float, sin, cos, texture, outputStruct, property } from 'three/tsl';

export const TILES = [173, 34.7, 6.43];
const RANGE = [[86, 13], [15, 2.4], [2.9, 0.24]];
const G = 9.81;

export class WaveField {
  constructor(renderer, { size = 256, count = 52, cascades = 3, wind = [-0.30, -0.95] } = {}) {
    this.renderer = renderer; this.cascades = [];
    let seed = 90210; const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646, gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(6.2832 * rnd());
    const th0 = Math.atan2(wind[1], wind[0]);
    for (let c = 0; c < cascades; c++) {
      const L = TILES[c], [lmax, lmin] = RANGE[c], waves = [], used = new Set(), dk = (2 * Math.PI) / L;
      // 斜面分散 (Cox–Munk, 風速 約 5m/s) を波長帯へ配分。うねりは穏やかに抑える
      const slope = [0.0125, 0.0185, 0.0225][c];
      for (let i = 0, guard = 0; i < count && guard < 4000; guard++) {
        const lam = lmax * Math.pow(lmin / lmax, (i + rnd()) / count), k = (2 * Math.PI) / lam;
        const th = th0 + gauss() * [0.34, 0.62, 0.95][c] + (c === 0 && i % 4 === 0 ? 0.5 : 0);
        const n = Math.round((k * Math.cos(th)) / dk), m = Math.round((k * Math.sin(th)) / dk); if ((!n && !m) || used.has(n + ',' + m)) continue;
        used.add(n + ',' + m); const kx = n * dk, kz = m * dk, kk = Math.hypot(kx, kz);
        const amp = (slope * (0.55 + rnd() * 0.9)) / kk * (c === 0 ? Math.min(1, Math.pow((2 * Math.PI) / kk / 26, -0.35)) : 1);
        waves.push({ kx, kz, k: kk, amp, w: Math.sqrt(G * kk + 7.4e-5 * kk ** 3), ph: rnd() * 6.2832 }); i++;
      }
      const vals = waves.map((w) => new Vector4(w.kx, w.kz, w.amp, w.ph)), arr = uniformArray(vals, 'vec4');
      const rt = new RenderTarget(size, size, { count: 2, type: HalfFloatType, format: RGBAFormat, depthBuffer: false, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter });
      for (const t of rt.textures) { t.wrapS = t.wrapT = RepeatWrapping; t.anisotropy = 4; }
      const m = new NodeMaterial(), steep = [0.92, 0.72, 0.5][c];
      const slopeOut = property('vec4', 'slopeOut' + c); // 1 回の計算から 2 枚へ書き出すための受け渡し
      const body = Fn(() => {
        // A = (変位 xyz, 勾配 x)、B = (ヤコビ行列の 3 成分, 勾配 z)。
        // 勾配だけを独立した変数に積むと、生成コードから加算が落ちる (three r188)
        const p = uv().mul(L).toVar(), A = vec4(0).toVar(), B = vec4(0).toVar();
        Loop(waves.length, ({ i }) => {
          const w = arr.element(i).toVar(), ph = w.xy.dot(p).add(w.w).toVar(), s = sin(ph).toVar(), co = cos(ph).toVar(), k = w.xy.length().toVar(), dir = w.xy.div(k).toVar(), ka = k.mul(w.z).toVar();
          A.addAssign(vec4(dir.x.mul(s).mul(w.z).mul(-steep), co.mul(w.z), dir.y.mul(s).mul(w.z).mul(-steep), dir.x.mul(ka).mul(s).negate()));
          B.addAssign(vec4(vec3(dir.x.mul(dir.x), dir.y.mul(dir.y), dir.x.mul(dir.y)).mul(ka.mul(co).mul(-steep)), dir.y.mul(ka).mul(s).negate()));
        });
        const jac = B.x.add(1).mul(B.y.add(1)).sub(B.z.mul(B.z));
        slopeOut.assign(vec4(A.w, B.w, A.w.mul(A.w), B.w.mul(B.w))); return vec4(A.xyz, jac);
      });
      m.fragmentNode = outputStruct(body(), slopeOut); m.depthTest = m.depthWrite = false; m.blending = NoBlending;
      this.cascades.push({ L, waves, arr, vals, rt, quad: new QuadMesh(m), disp: texture(rt.textures[0]), slope: texture(rt.textures[1]) });
    }
    this.lastTime = null;
  }
  update(time) {
    if (time === this.lastTime) return; this.lastTime = time;
    const r = this.renderer, prev = r.getRenderTarget();
    for (const c of this.cascades) {
      c.waves.forEach((w, i) => { c.vals[i].w = (w.ph - ((w.w * time) % 6.283185307179586)) % 6.283185307179586; });
      r.setRenderTarget(c.rt); c.quad.render(r);
    }
    r.setRenderTarget(prev);
  }
}
