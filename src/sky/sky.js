/** 空の合成: 天空 LUT + 巻雲 + 太陽円盤 + 星と月 + 体積雲。背景・海の反射・環境光で共用する */
import { uniform, Fn, float, vec2, vec3, vec4, mix, smoothstep, dot, max, pow, exp, clamp, floor, fract, length, step, sin, normalize, cross, sqrt, abs, texture } from 'three/tsl';
import { Color, Vector3, NoColorSpace, UnsignedByteType } from 'three/webgpu';
import { U } from '../core/context.js';
import { Atmosphere } from './atmosphere.js';
import { Clouds } from './clouds.js';
import { bakeNode } from '../materials/bake.js';
import { pfbm, pnoise, pworley, hash21, hash22, vnoise } from '../materials/noise.js';

export class Sky {
  constructor(renderer, quality) {
    this.atmosphere = new Atmosphere(renderer);
    this.clouds = new Clouds(renderer, quality.clouds);
    this.cloudSun = uniform(new Color()); this.sunRadiance = uniform(new Color()); this.moonDir = uniform(new Vector3(0, 1, 0)); this.moonAmt = uniform(0);
    /** 1 の間は太陽円盤を描かない (環境マップでは直射光と二重になるため) */
    this.capture = uniform(0);
    // 巻雲: 風に引かれた繊維
    this.cirrus = texture(bakeNode(renderer, Fn(() => {
      const p = vec2(...[0, 0]).add(this._uv());
      const warp = pfbm(p, 3, 4, 0.5, 3).sub(0.5);
      const f = pfbm(vec2(p.x.mul(1).add(warp.mul(0.22)), p.y).mul(vec2(1, 1)), 4, 3, 0.5, 6);
      const fib = pnoise(vec2(p.x.mul(5).add(warp.mul(1.6)), p.y.mul(56).add(warp.mul(7))), vec2(5, 56)).mul(0.6).add(pnoise(vec2(p.x.mul(9), p.y.mul(120).add(warp.mul(13))), vec2(9, 120)).mul(0.4));
      return vec4(vec3(smoothstep(0.5, 0.82, f).mul(fib.mul(0.75).add(0.35))), 1);
    })(), { size: 1024 }).texture);
  }
  _uv() { return this.__uv ??= uvNode(); }
  update(dt, tod, time, moving) {
    if (moving || this._v !== tod.version) { this._v = tod.version; this.atmosphere.update(tod); this.cloudSun.value.copy(tod.elevation < -2.2 ? tod.lightColor : tod.cloudSunColor); if (tod.elevation < -2.2) this.cloudSun.value.multiplyScalar(1.4); this.sunRadiance.value.copy(tod.sunColor); this.moonDir.value.copy(tod.moon); this.moonAmt.value = tod.moonlight; }
    this.clouds.update(dt, tod, time, moving);
  }
  prime(tod) { this.update(0, tod, 0, false); this.clouds.prime(tod, 0); }

  /** @param detail 太陽・星・巻雲まで含めるか (反射では省く) */
  color(dir, { detail = true, cloudLevel = null } = {}) {
    const L = this.atmosphere.radiance(dir).toVar();
    const up = clamp(dir.y, 0, 1);
    if (detail) {
      // 星: 天球を立方体状の格子に割り、各セルに 1 つ
      const n = this.moonAmt.max(smoothstep(0.95, 1, U.night).mul(0.6));
      const a = abs(dir), face = a.x.greaterThan(max(a.y, a.z)).select(dir.yz.div(a.x).add(vec2(dir.x.sign().mul(7), 0)), a.y.greaterThan(a.z).select(dir.xz.div(a.y).add(vec2(0, 13)), dir.xy.div(a.z).add(vec2(dir.z.sign().mul(19), 5))));
      const g = face.mul(95), c = floor(g), h = hash22(c.add(31)), r = length(fract(g).sub(h.mul(0.8).add(0.1)));
      const mag = pow(hash21(c.add(7.7)), 16), tw = sin(U.time.mul(h.x.mul(5).add(2)).add(h.y.mul(40))).mul(0.25).add(0.8);
      L.addAssign(mix(vec3(1, .82, .62), vec3(.72, .84, 1), h.x).mul(smoothstep(0.052, 0.01, r)).mul(mag).mul(tw).mul(n).mul(0.50).mul(smoothstep(0.02, 0.3, dir.y)));
      // 太陽円盤 (周辺減光つき) と前方散乱の後光
      const mu = dot(dir, U.sunDir), disc = smoothstep(0.999955, 0.999972, mu), limb = sqrt(clamp(mu.sub(0.999955).div(0.000045), 0, 1));
      L.addAssign(this.sunRadiance.mul(disc.mul(limb.mul(0.6).add(0.4)).mul(420).add(exp(mu.sub(1).mul(2600)).mul(1.6)).add(exp(mu.sub(1).mul(260)).mul(0.09))).mul(step(-0.002, dir.y)).mul(this.capture.oneMinus()));
      // 月: 模様つきの円盤と淡い暈
      const mm = dot(dir, this.moonDir), mr = 0.0085;
      const mx = normalize(cross(vec3(0, 1, 0), this.moonDir)), my = cross(this.moonDir, mx), mp = vec2(dot(dir, mx), dot(dir, my)).div(mr), md = length(mp);
      const mare = smoothstep(0.42, 0.68, vnoise(mp.mul(1.7).add(4.2)).mul(0.65).add(vnoise(mp.mul(4.6)).mul(0.35)));
      L.addAssign(vec3(1, .96, .87).mul(smoothstep(1, 0.95, md).mul(step(0, mm)).mul(mare.mul(-0.42).add(1)).mul(sqrt(max(float(1).sub(md.mul(md).mul(0.6)), 0))).mul(1.15).add(exp(mm.sub(1).mul(900)).mul(0.045)).add(exp(mm.sub(1).mul(60)).mul(0.010))).mul(this.moonAmt));
      const cp = dir.xz.div(up.add(0.16)), ci = this.cirrus.sample(cp.mul(0.23).add(vec2(U.time.mul(0.00012), 0.1))).level(up.oneMinus().mul(3)).r.mul(smoothstep(0.03, 0.4, up));
      L.assign(mix(L, this.cloudSun.mul(0.075).add(L.mul(0.9)), ci.mul(0.62)));
    }
    const k = detail ? this.clouds.crisp(dir) : this.clouds.sample(dir, cloudLevel);
    const zen = this.atmosphere.radiance(vec3(dir.x.mul(0.5), 0.72, dir.z.mul(0.5))), hz = this.atmosphere.haze(dir);
    const amb = zen.mul(1.35).add(hz.mul(0.62)).mul(0.92);
    const lit = this.cloudSun.mul(k.r).mul(1.18).add(amb.mul(k.g).mul(0.94));
    const far = exp(k.b.mul(100).negate().div(vec3(74, 60, 46)));
    return mix(L, mix(hz.mul(k.a), lit, far).div(max(k.a, 1e-4)), k.a);
  }
}
import { uv as uvNode } from 'three/tsl';
