/**
 * 体積雲
 *
 * 3D ノイズで作った積雲をレイマーチングし、パノラマ (方位×高度) へ数十フレームに
 * 分けて描き溜める。視点の移動量に対して雲は十分遠いので視差は無視できる。
 * 画面解像度に依存しない一定コストで、1 画素あたり数百サンプルの品質が得られる。
 *   R = 太陽光の散乱量, G = 天空光の散乱量, B = 平均距離, A = 不透明度
 * 光の色は合成時に掛けるので、時刻を動かしても色は遅れずに追従する。
 */
import { Data3DTexture, RGBAFormat, UnsignedByteType, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, ClampToEdgeWrapping, RenderTarget, QuadMesh, NodeMaterial, NoBlending, Vector2 } from 'three/webgpu';
import { Fn, Loop, If, Break, float, int, vec2, vec3, vec4, uv, uniform, texture, texture3D, sqrt, exp, max, min, dot, sin, cos, abs, clamp, pow, mix, smoothstep, fract, asin, atan, screenCoordinate, step } from 'three/tsl';
import { U } from '../core/context.js';
import { interleaved } from '../core/tslutil.js';
import { vnoise } from '../materials/noise.js';

/** R: Perlin-Worley, G: 高周波 Worley fbm, B: Perlin fbm (低周波) */
function buildNoise(N = 64) {
  let seed = 1337; const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const worley = (cells) => {
    const pts = new Float32Array(cells ** 3 * 3).map(rnd), out = new Float32Array(N ** 3);
    const at = (x, y, z) => ((((z + cells) % cells) * cells + ((y + cells) % cells)) * cells + ((x + cells) % cells)) * 3;
    for (let z = 0, o = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++, o++) {
      const px = (x / N) * cells, py = (y / N) * cells, pz = (z / N) * cells, ix = px | 0, iy = py | 0, iz = pz | 0; let m = 9;
      for (let k = -1; k <= 1; k++) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const a = at(ix + i, iy + j, iz + k), dx = ix + i + pts[a] - px, dy = iy + j + pts[a + 1] - py, dz = iz + k + pts[a + 2] - pz, d = dx * dx + dy * dy + dz * dz;
        if (d < m) m = d;
      }
      out[o] = 1 - Math.min(1, Math.sqrt(m));
    }
    return out;
  };
  const perlin = (cells) => {
    const g = new Float32Array(cells ** 3).map(rnd), out = new Float32Array(N ** 3), f = (t) => t * t * t * (t * (t * 6 - 15) + 10);
    const at = (x, y, z) => g[((z % cells) * cells + (y % cells)) * cells + (x % cells)];
    for (let z = 0, o = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++, o++) {
      const px = (x / N) * cells, py = (y / N) * cells, pz = (z / N) * cells, i = px | 0, j = py | 0, k = pz | 0, u = f(px - i), v = f(py - j), w = f(pz - k), L = (a, b, t) => a + (b - a) * t;
      out[o] = L(L(L(at(i, j, k), at(i + 1, j, k), u), L(at(i, j + 1, k), at(i + 1, j + 1, k), u), v), L(L(at(i, j, k + 1), at(i + 1, j, k + 1), u), L(at(i, j + 1, k + 1), at(i + 1, j + 1, k + 1), u), v), w);
    }
    return out;
  };
  const w4 = worley(4), w8 = worley(8), w16 = worley(16), p4 = perlin(4), p8 = perlin(8), p16 = perlin(16), d = new Uint8Array(N ** 3 * 4);
  for (let i = 0; i < N ** 3; i++) {
    const p = p4[i] * 0.55 + p8[i] * 0.3 + p16[i] * 0.15, w = w4[i] * 0.625 + w8[i] * 0.25 + w16[i] * 0.125;
    const pw = Math.min(1, Math.max(0, (p - (w - 1)) / (1 - (w - 1)) * 1.0));     // Worley で Perlin を膨らませる
    d[i * 4] = (0.35 * pw + 0.65 * w) * 255; d[i * 4 + 1] = (w8[i] * 0.6 + w16[i] * 0.4) * 255; d[i * 4 + 2] = p * 255; d[i * 4 + 3] = 255;
  }
  const t = new Data3DTexture(d, N, N, N); t.format = RGBAFormat; t.type = UnsignedByteType;
  t.minFilter = t.magFilter = LinearFilter; t.wrapS = t.wrapT = t.wrapR = RepeatWrapping; t.unpackAlignment = 1; t.needsUpdate = true; return t;
}

const EL_MAX = 1.25;                                 // パノラマが覆う最大仰角 (rad)
/** 方向 → 雲パノラマの UV。地平線側に解像度を寄せる */
export const cloudUV = /*@__PURE__*/ Fn(([d]) => vec2(atan(d.x, d.z).div(Math.PI * 2).add(0.5), pow(clamp(asin(clamp(d.y, 0, 1)).div(EL_MAX), 0, 1), 0.6)));

const R = 6371, BASE = 0.75, TOP = 3.4;

export class Clouds {
  constructor(renderer, { width = 2048, height = 640, strips = 64, steps = 72 } = {}) {
    this.renderer = renderer; this.w = width; this.h = height; this.strips = strips; this.cursor = 0; this.fade = uniform(1); this.fadeRate = 0.25; this.urgent = false; this.started = false;
    const mk = (mip) => { const t = new RenderTarget(width, height, { type: HalfFloatType, format: RGBAFormat, depthBuffer: false, generateMipmaps: mip, minFilter: mip ? LinearMipmapLinearFilter : LinearFilter, magFilter: LinearFilter }); t.texture.wrapS = RepeatWrapping; t.texture.wrapT = ClampToEdgeWrapping; return t; };
    this.work = mk(false); this.a = mk(true); this.b = mk(true);
    this.texA = texture(this.a.texture); this.texB = texture(this.b.texture);
    this.sun = uniform(U.lightDir.value.clone()); this.cover = uniform(0.5); this.shift = uniform(new Vector2());
    const noise = texture3D(buildNoise());
    const density = Fn(([p, alt, detail]) => {
      const q = p.xz.add(this.shift);
      const big = noise.sample(vec3(q.x.div(46), 0.31, q.y.div(46))).level(0).b, mid = noise.sample(vec3(q.x.div(17), 0.77, q.y.div(17))).level(0).b;
      const cov = clamp(big.mul(0.95).add(mid.mul(0.65)).sub(0.98).add(this.cover.mul(0.62)), 0, 1).toVar();
      const hN = clamp(alt.sub(BASE).div(TOP - BASE), 0, 1).toVar();
      // 底は平ら、被覆の濃い所ほど高く盛り上がる
      const crown = mix(float(0.12), float(1), smoothstep(0.05, 0.75, cov));
      const prof = smoothstep(0, 0.05, hN).mul(smoothstep(crown, crown.mul(0.25), hN));
      const n = noise.sample(vec3(q.x, alt.mul(1.25), q.y).div(6.3)).level(0).r;
      const d = clamp(n.mul(prof).sub(float(1).sub(cov.mul(0.86).add(0.12)).mul(0.8)), 0, 1).toVar();
      If(detail.greaterThan(0.5).and(d.greaterThan(0)), () => {
        const e = noise.sample(vec3(q.x, alt.mul(1.1), q.y).div(1.55)).level(0).g, f = noise.sample(vec3(q.x, alt, q.y).div(0.47)).level(0).g;
        d.assign(clamp(d.sub(float(1).sub(e.mul(0.68).add(f.mul(0.32))).mul(float(0.34)).mul(float(1).sub(d))), 0, 1));
      });
      return smoothstep(0, 0.22, d).mul(d.mul(1.6).add(0.5));
    });
    const hg = (mu, g) => float((1 - g * g) / (4 * Math.PI)).div(pow(max(float(1 + g * g).sub(mu.mul(2 * g)), 1e-3), 1.5));
    const m = new NodeMaterial();
    m.fragmentNode = Fn(() => {
      const p = uv(), el = pow(p.y, 1 / 0.6).mul(EL_MAX), az = p.x.sub(0.5).mul(Math.PI * 2);
      const s = sin(el), c = cos(el), dir = vec3(sin(az).mul(c), s, cos(az).mul(c)).toVar();
      const cc = c.mul(c).div(R).add(1e-7);
      const hit = (h) => s.negate().add(sqrt(s.mul(s).add(cc.mul(2 * h)))).div(cc);
      const t0 = hit(BASE).toVar(), t1 = min(hit(TOP), t0.add(60)).toVar();
      const jitter = interleaved(screenCoordinate.xy);
      const T = float(1).toVar(), Ls = float(0).toVar(), La = float(0).toVar(), Dw = float(0).toVar();
      const mu = dot(dir, this.sun).toVar();
      const ratio = t1.div(t0).toVar(), t = t0.toVar();
      Loop(steps, ({ i }) => {
        const k = float(i).add(jitter).div(steps), tn = t0.mul(pow(ratio, k)), dt = tn.sub(t).max(0.0001).toVar(); t.assign(tn);
        const pos = dir.mul(tn), alt = tn.mul(s).add(tn.mul(tn).mul(cc).mul(0.5)).toVar();
        const d = density(pos, alt, float(1)).toVar();
        If(d.greaterThan(0.002), () => {
          const od = float(0).toVar(), l = float(0.05).toVar(), pl = float(0).toVar();
          Loop(5, () => { pl.addAssign(l); od.addAssign(density(pos.add(this.sun.mul(pl)), alt.add(this.sun.y.mul(pl)), float(0)).mul(l)); l.mulAssign(1.95); });
          const sigma = 14, tau = od.mul(sigma);
          // 3 段の減衰和で多重散乱を近似する
          const sc = exp(tau.negate()).mul(hg(mu, 0.78).mul(0.75).add(hg(mu, -0.25).mul(0.25)))
            .add(exp(tau.mul(-0.42)).mul(hg(mu, 0.45)).mul(0.62)).add(exp(tau.mul(-0.13)).mul(1 / (4 * Math.PI)).mul(0.52));
          const powder = float(1).sub(exp(d.mul(-7))).mul(0.45).add(0.55);
          const hN = clamp(alt.sub(BASE).div(TOP - BASE), 0, 1), tr = exp(d.mul(dt).mul(-sigma)), w = T.mul(float(1).sub(tr));
          Ls.addAssign(w.mul(sc).mul(powder).mul(2.1)); La.addAssign(w.mul(mix(float(0.46), float(1), sqrt(hN)))); Dw.addAssign(w.mul(tn)); T.mulAssign(tr);
        });
        If(T.lessThan(0.012), () => { Break(); });
      });
      const A = float(1).sub(T);
      return vec4(Ls, La, Dw.div(max(A, 1e-4)).div(100), A);
    })();
    m.depthTest = m.depthWrite = false; m.blending = NoBlending;
    this.quad = new QuadMesh(m);
    const cp = new NodeMaterial(); // 光線の開始位置のずらし (3x3 で 1 巡する模様) を、同じ 3x3 の平均で消してから公開する
    cp.fragmentNode = Fn(() => { const s = vec4(0).toVar(), t = texture(this.work.texture); for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) s.addAssign(t.sample(uv().add(vec2(x / width, y / height))).level(0).mul([0.30, 0.115, 0.06][Math.abs(x) + Math.abs(y)])); return s; })(); cp.depthTest = cp.depthWrite = false; cp.blending = NoBlending;
    this.copy = new QuadMesh(cp);
  }
  _begin(tod, time) { this.sun.value.copy(tod.dir); this.cover.value = tod.clouds; this.shift.value.set(time * 0.0045, time * -0.0022); this.cursor = 0; }
  _strip(n) {
    const r = this.renderer, prev = r.getRenderTarget(), ac = r.autoClear, x0 = Math.round((this.cursor / this.strips) * this.w), x1 = Math.round((Math.min(this.strips, this.cursor + n) / this.strips) * this.w);
    r.autoClear = false; this.work.scissorTest = true; this.work.scissor.set(x0, 0, x1 - x0, this.h);
    r.setRenderTarget(this.work); this.quad.render(r); r.setRenderTarget(prev); r.autoClear = ac; this.cursor += n;
  }
  _publish(fadeTime) {
    [this.a, this.b] = [this.b, this.a];
    const r = this.renderer, prev = r.getRenderTarget(); r.setRenderTarget(this.b); this.copy.render(r); r.setRenderTarget(prev);
    this.texA.value = this.a.texture; this.texB.value = this.b.texture; this.fade.value = 0; this.fadeRate = 1 / fadeTime;
  }
  /** 起動時に 1 枚まとめて描く */
  prime(tod, time = 0) { this._begin(tod, time); this._strip(this.strips); this._publish(0.001); this.fade.value = 1; this._begin(tod, time); this.started = true; }
  update(dt, tod, time, moving) {
    this.fade.value = Math.min(1, this.fade.value + dt * this.fadeRate);
    if (moving) this.urgent = true;
    this._strip(this.urgent ? 8 : 1);
    if (this.cursor >= this.strips && this.fade.value >= (this.urgent ? 0.6 : 1)) { this._publish(this.urgent ? 0.3 : 3.5); this.urgent = moving; this._begin(tod, time); }
    else if (this.cursor >= this.strips) this.cursor = this.strips - 1;
  }
  /** 画面へ描く雲。パノラマの画素より細かい所は、輪郭をノイズでほつれさせて補う */
  crisp(dir) {
    const p = cloudUV(dir).toVar(), q = p.mul(vec2(this.w, this.h)), n = vec2(vnoise(q.mul(0.23)).mul(0.6).add(vnoise(q.mul(0.61)).mul(0.4)), vnoise(q.mul(0.23).add(71)).mul(0.6).add(vnoise(q.mul(0.61).add(37)).mul(0.4))).sub(0.5).toVar();
    const o = p.add(n.mul(vec2(5.2 / this.w, 4.4 / this.h))), k = mix(this.texA.sample(o).level(0), this.texB.sample(o).level(0), this.fade).mul(step(0, dir.y)).toVar();
    const edge = k.a.mul(k.a.oneMinus()).mul(4), a = smoothstep(0.03, 0.94, k.a.add(n.x.add(n.y).mul(edge).mul(0.32)));
    return k.mul(a.div(max(k.a, 1e-3)));
  }
  /** 雲の 4 成分を取り出す */
  sample(dir, level = null) { const p = cloudUV(dir), l = level ?? float(0); return mix(this.texA.sample(p).level(l), this.texB.sample(p).level(l), this.fade).mul(step(0, dir.y)); }
}
