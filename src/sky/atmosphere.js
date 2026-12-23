/**
 * 大気散乱
 *
 * レイリー散乱・ミー散乱・オゾン吸収を物理定数から計算する。
 *  1. 透過率 LUT と多重散乱 LUT … 惑星形状だけで決まるので起動時に CPU で 1 度だけ作る
 *  2. 天空 LUT (方位×高度) … 太陽が動いた時だけ GPU で更新する
 * 空・雲・海の反射・霞・環境光はすべて同じ天空 LUT を参照し、境界に色の段差が出ない。
 */
import { DataTexture, HalfFloatType, RGBAFormat, LinearFilter, ClampToEdgeWrapping, RepeatWrapping, DataUtils, RenderTarget, QuadMesh, NodeMaterial, NoBlending, Vector3, Color } from 'three/webgpu';
import { Fn, Loop, If, float, vec2, vec3, vec4, uv, uniform, texture, sqrt, exp, max, min, dot, sin, cos, abs, sign, atan, asin, clamp, pow, mix, smoothstep, length, PI } from 'three/tsl';

export const SUN_ILLUMINANCE = 20;
const Rg = 6371, Ra = 6471;                       // km
const BR = [5.802e-3, 13.558e-3, 33.1e-3], HR = 8;
const BM = 5.2e-3, BMe = 5.8e-3, HM = 1.15;       // 夏の海辺らしく僅かに霞ませる
const BO = [0.65e-3, 1.881e-3, 0.085e-3];

const ozone = (h) => Math.max(0, 1 - Math.abs(h - 25) / 15);
const ext = (h, c) => BR[c] * Math.exp(-h / HR) + BMe * Math.exp(-h / HM) + BO[c] * ozone(h);

/** 高度 h(km) から仰角の正弦 mu の方向へ大気上端までの透過率 */
export function sunTransmittance(mu, h = 0) {
  const r = Rg + h, disc = r * r * (mu * mu - 1) + Ra * Ra;
  const g = r * r * (mu * mu - 1) + Rg * Rg;
  // 地平線のすぐ下は大気差のぶんだけ緩やかに落とす
  let m = mu; if (mu < 0 && g > 0) m = Math.max(mu, -Math.sqrt(Math.max(0, 1 - (Rg / r) ** 2)));
  const d = -r * m + Math.sqrt(Math.max(0, r * r * (m * m - 1) + Ra * Ra));
  const N = 40, od = [0, 0, 0];
  for (let i = 0; i < N; i++) {
    const a = (i / N) ** 2, b = ((i + 1) / N) ** 2, t = (a + b) * 0.5 * d, dt = (b - a) * d;
    const hh = Math.sqrt(r * r + t * t + 2 * r * t * m) - Rg;
    for (let c = 0; c < 3; c++) od[c] += ext(Math.max(0, hh), c) * dt;
  }
  return od.map((v) => Math.exp(-v));
}

const half = (w, h, data, wrapS = ClampToEdgeWrapping) => {
  const a = new Uint16Array(w * h * 4);
  for (let i = 0; i < a.length; i++) a[i] = DataUtils.toHalfFloat(data[i]);
  const t = new DataTexture(a, w, h, RGBAFormat, HalfFloatType);
  t.minFilter = t.magFilter = LinearFilter; t.wrapS = wrapS; t.needsUpdate = true; return t;
};
const TW = 128, TH = 32, MW = 32, MH = 32;
function buildLUTs() {
  const T = new Float32Array(TW * TH * 4);
  for (let j = 0; j < TH; j++) for (let i = 0; i < TW; i++) {
    const h = ((j / (TH - 1)) ** 2) * 100, mu = Math.sign(i / (TW - 1) - 0.25) * Math.abs((i / (TW - 1) - 0.25) / (i / (TW - 1) > 0.25 ? 0.75 : 0.25)) ** 2;
    const muMin = -Math.sqrt(Math.max(0, 1 - (Rg / (Rg + h)) ** 2));
    const v = mu < muMin ? [0, 0, 0] : sunTransmittance(mu, h);
    T.set([...v, 1], (j * TW + i) * 4);
  }
  const tr = (mu, h) => {
    const u = mu >= 0 ? 0.25 + 0.75 * Math.sqrt(mu) : 0.25 - 0.25 * Math.sqrt(-mu);
    const i = Math.min(TW - 1, Math.max(0, Math.round(u * (TW - 1)))), j = Math.min(TH - 1, Math.max(0, Math.round(Math.sqrt(Math.max(0, h) / 100) * (TH - 1))));
    const k = (j * TW + i) * 4; return [T[k], T[k + 1], T[k + 2]];
  };
  // Hillaire 2020 の等比級数近似による多重散乱
  const M = new Float32Array(MW * MH * 4), D = 48, S = 14;
  const dirs = Array.from({ length: D }, (_, i) => { const y = 1 - (2 * (i + 0.5)) / D, a = i * 2.399963; const r = Math.sqrt(1 - y * y); return [Math.cos(a) * r, y, Math.sin(a) * r]; });
  for (let j = 0; j < MH; j++) for (let i = 0; i < MW; i++) {
    const h = 0.01 + (j / (MH - 1)) * 60, mus = (i / (MW - 1)) * 2 - 1, r0 = Rg + h, sx = Math.sqrt(1 - mus * mus);
    const L = [0, 0, 0], F = [0, 0, 0];
    for (const d of dirs) {
      const b = r0 * d[1], g = b * b - r0 * r0 + Rg * Rg; let tMax = -b + Math.sqrt(b * b - r0 * r0 + Ra * Ra), hit = false;
      if (g > 0 && d[1] < 0) { tMax = -b - Math.sqrt(g); hit = true; }
      const dt = tMax / S, od = [0, 0, 0];
      for (let s = 0; s < S; s++) {
        const t = (s + 0.5) * dt, x = d[0] * t, y = r0 + d[1] * t, z = d[2] * t, r = Math.hypot(x, y, z), hh = r - Rg;
        const ms = (sx * x + mus * y) / r, Ts = tr(ms, hh);
        for (let c = 0; c < 3; c++) {
          const sc = BR[c] * Math.exp(-hh / HR) + BM * Math.exp(-hh / HM), e = ext(Math.max(0, hh), c), tv = Math.exp(-od[c] - e * dt * 0.5);
          L[c] += (tv * sc * Ts[c] * dt) / (4 * Math.PI); F[c] += tv * sc * dt; od[c] += e * dt;
        }
      }
      if (hit) { const Ts = tr(Math.max(0, mus), 0); for (let c = 0; c < 3; c++) L[c] += (Math.exp(-od[c]) * Ts[c] * Math.max(0, mus) * 0.12) / Math.PI; }
    }
    const o = (j * MW + i) * 4;
    for (let c = 0; c < 3; c++) M[o + c] = (L[c] / D) / (1 - Math.min(0.95, F[c] / D));
    M[o + 3] = 1;
  }
  return { T: half(TW, TH, T), M: half(MW, MH, M) };
}

const transUV = (mu, h) => vec2(mu.greaterThanEqual(0).select(sqrt(max(mu, 0)).mul(0.75).add(0.25), float(0.25).sub(sqrt(max(mu.negate(), 0)).mul(0.25))), sqrt(max(h, 0).div(100)));

/** 方向 → 天空 LUT の UV。地平線付近に解像度を集める */
export const skyUV = /*@__PURE__*/ Fn(([d]) => {
  const el = asin(clamp(d.y, -1, 1)).div(Math.PI / 2);
  return vec2(atan(d.x, d.z).div(Math.PI * 2).add(0.5), sign(el).mul(sqrt(abs(el))).mul(0.5).add(0.5));
});

export class Atmosphere {
  constructor(renderer) {
    this.renderer = renderer;
    const { T, M } = buildLUTs();
    this.sunDir = uniform(new Vector3(0, 1, 0)); this.sunE = uniform(SUN_ILLUMINANCE);
    this.moonDir = uniform(new Vector3(0, 1, 0)); this.moonE = uniform(0);
    this.rt = new RenderTarget(256, 160, { type: HalfFloatType, format: RGBAFormat, depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter });
    this.rt.texture.wrapS = RepeatWrapping;
    this.lut = texture(this.rt.texture);
    const Tt = texture(T), Mt = texture(M);
    const march = Fn(([dir, light, steps]) => {
      const r0 = float(Rg + 0.02), b = r0.mul(dir.y);
      const top = b.negate().add(sqrt(b.mul(b).sub(r0.mul(r0)).add(Ra * Ra)));
      const g = b.mul(b).sub(r0.mul(r0)).add(Rg * Rg);
      const tMax = g.greaterThan(0).and(dir.y.lessThan(0)).select(b.negate().sub(sqrt(max(g, 0))), top);
      const mu = dot(dir, light), mu2 = mu.mul(mu);
      const pr = mu2.add(1).mul(3 / (16 * Math.PI));
      const G = 0.78, pm = mu2.add(1).mul((3 * (1 - G * G)) / (8 * Math.PI * (2 + G * G))).div(pow(max(float(1 + G * G).sub(mu.mul(2 * G)), 1e-4), 1.5));
      const od = vec3(0).toVar(), L = vec3(0).toVar();
      Loop(steps, ({ i }) => {
        const a = float(i).div(steps), c = float(i).add(1).div(steps);
        const ta = a.mul(a).mul(tMax), tb = c.mul(c).mul(tMax), t = ta.add(tb).mul(0.5), dt = tb.sub(ta);
        const r = sqrt(r0.mul(r0).add(t.mul(t)).add(r0.mul(t).mul(dir.y).mul(2))), h = max(r.sub(Rg), 0);
        const dr = exp(h.div(-HR)), dm = exp(h.div(-HM)), oz = max(float(1).sub(abs(h.sub(25)).div(15)), 0);
        const sR = vec3(...BR).mul(dr), sM = float(BM).mul(dm);
        const e = sR.add(float(BMe).mul(dm)).add(vec3(...BO).mul(oz));
        const mus = r0.mul(light.y).add(t.mul(mu)).div(r);
        const Ts = Tt.sample(transUV(mus, h)).level(0).rgb;
        const ms = Mt.sample(vec2(mus.mul(0.5).add(0.5), h.div(60))).level(0).rgb;
        const tv = exp(od.negate().sub(e.mul(dt).mul(0.5)));
        L.addAssign(tv.mul(Ts.mul(sR.mul(pr).add(sM.mul(pm))).add(ms.mul(sR.add(sM)))).mul(dt));
        od.addAssign(e.mul(dt));
      });
      return L;
    });
    const m = new NodeMaterial();
    m.fragmentNode = Fn(() => {
      const p = uv(), v = p.y.mul(2).sub(1), el = sign(v).mul(v.mul(v)).mul(Math.PI / 2), az = p.x.sub(0.5).mul(Math.PI * 2);
      const e2 = max(el, 0.0004).toVar(), dir = vec3(sin(az).mul(cos(e2)), sin(e2), cos(az).mul(cos(e2))).toVar();
      const L = march(dir, this.sunDir, 24).mul(this.sunE).add(march(dir, this.moonDir, 10).mul(this.moonE)).toVar();
      // 夜空の下限 (大気光と街明かり)
      L.addAssign(mix(vec3(.0030, .0042, .0078), vec3(.0012, .0022, .0056), sqrt(max(sin(e2), 0))).mul(0.75));
      // 地平線の下は遠い海の平均色。空の色を暗く写した値にして継ぎ目を隠す
      return vec4(L.mul(mix(float(1), float(0.45), smoothstep(0, -0.05, el))), 1);
    })();
    m.depthTest = m.depthWrite = false; m.blending = NoBlending;
    this.quad = new QuadMesh(m);
    /** 地平線の平均色 (CPU 側の近似。UI や簡易光源で使う) */
    this.horizon = new Color();
  }
  update(tod) {
    this.sunDir.value.copy(tod.sun); this.moonDir.value.copy(tod.moon); this.moonE.value = 0.032 * tod.moonlight;
    const r = this.renderer, prev = r.getRenderTarget();
    r.setRenderTarget(this.rt); this.quad.render(r); r.setRenderTarget(prev);
  }
  /** 空の放射輝度 (太陽円盤・雲を含まない) */
  radiance(dir) { return this.lut.sample(skyUV(dir)).level(0).rgb; }
  /** 霞の色: 視線方位の、地平線すぐ上の空 */
  haze(dir) { const n = vec3(dir.x, 0, dir.z).div(max(length(dir.xz), 1e-4)); return this.radiance(vec3(n.x, 0.02, n.z)); }
}
