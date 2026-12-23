/**
 * 海面
 *
 * 視点を中心に対数間隔で広がる扇形メッシュ (近くは数十 cm、水平線は数百 m 間隔) を、
 * 合成済みの波テクスチャで変位させる。陰影は次の和:
 *   フレネル × 空の映り込み (雲を含む) + 太陽/月の微小面反射 + 水中からの散乱光 (吸収・水深・波頭の透過) + 泡
 */
import * as THREE from 'three/webgpu';
import {
  Fn, float, vec2, vec3, vec4, uniform, attribute, positionWorld, cameraPosition, normalize, dot, max, min, mix, smoothstep, pow, exp, sqrt, abs, clamp, texture, varying, reflect,
  Discard, length, fract, floor, dFdx, dFdy, step, cameraViewMatrix, sin, select, log2,
} from 'three/tsl';
import { U } from '../core/context.js';
import { SEA_LEVEL, seawallZ } from '../world/layout.js';
import { WaveField } from './waves.js';
import { breaker, runup, shoreDistance, shoreDepth } from './shore.js';
import { bakeNode } from '../materials/bake.js';
import { pworley, pfbm, pnoise, vnoise, hash21, hash22 } from '../materials/noise.js';
import { uv } from 'three/tsl';

export class Ocean {
  constructor(ctx, sky) {
    const { renderer, quality } = ctx; this.sky = sky;
    const Q = quality.ocean;
    this.field = new WaveField(renderer, Q.waves);
    const rings = Q.rings, segs = Q.segments, R0 = 0.8, R1 = 42000, half = 1.92;
    const pos = new Float32Array((rings + 1) * (segs + 1) * 3), idx = [];
    for (let i = 0, o = 0; i <= rings; i++) { const r = i === 0 ? 0 : R0 * Math.pow(R1 / R0, (i - 1) / (rings - 1)); for (let j = 0; j <= segs; j++) { const a = -half + (2 * half * j) / segs; pos[o++] = Math.sin(a) * r; pos[o++] = r; pos[o++] = Math.cos(a) * r; } }
    for (let i = 0; i < rings; i++) for (let j = 0; j < segs; j++) { const a = i * (segs + 1) + j, b = a + segs + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setIndex(idx);
    this.center = uniform(new THREE.Vector2());
    const foamTex = texture(bakeNode(renderer, Fn(() => {
      // 泡: 大小の気泡の膜と、ちぎれた筋
      const p = uv(), w = vec2(pfbm(p, 5, 4, .5, 1), pfbm(p, 5, 4, .5, 4)).sub(0.5).mul(0.12), q = p.add(w);
      const a = pworley(q.mul(9), float(9)), b = pworley(q.mul(22), float(22)), c = pworley(q.mul(54), float(54));
      const web = smoothstep(0.16, 0.0, a.y.sub(a.x)).mul(0.95).max(smoothstep(0.2, 0, b.y.sub(b.x)).mul(0.72)).max(smoothstep(0.28, 0, c.y.sub(c.x)).mul(0.5));
      return vec4(web, pfbm(p, 6, 5, 0.6, 9), pfbm(p, 14, 4, 0.55, 12), 1);
    })(), { size: 1024 }).texture);
    const cs = this.field.cascades, mat = new THREE.MeshBasicNodeMaterial(); mat.fog = false;

    // ── 頂点: 変位 ──
    const world = attribute('position', 'vec3'), base = vec2(world.x.add(this.center.x), world.z.add(this.center.y)), dist = world.y;
    const vBase = varying(base, 'vBase');
    const near = (d0, d1) => smoothstep(d1, d0, dist);
    mat.positionNode = Fn(() => {
      const s = shoreDistance(base).toVar(), open = smoothstep(4, 70, s).toVar(), D = vec3(0).toVar();
      D.addAssign(cs[0].disp.sample(base.div(cs[0].L)).level(max(log2(dist.mul(0.05)), 0)).xyz.mul(near(900, 2600)).mul(mix(float(0.12), float(1), open)));
      D.addAssign(cs[1].disp.sample(base.div(cs[1].L)).level(max(log2(dist.mul(0.22)), 0)).xyz.mul(near(90, 260)).mul(mix(float(0.25), float(1), open)));
      const b = breaker(s, base.x), r = runup(base.x);
      const bed = shoreDepth(s).negate();                               // 平均水面を 0 とした砂の高さ
      const film = bed.add(smoothstep(0, 2.2, s.add(r.x)).mul(0.10)).add(0.012);
      const sea = D.y.add(b.x.mul(near(500, 900)));
      const h = max(sea, select(s.add(r.x).greaterThan(-0.6), film, bed.sub(0.12)));
      return vec3(base.x.add(D.x.mul(smoothstep(0, 12, s))), h.add(SEA_LEVEL), base.y.add(D.z.mul(smoothstep(0, 12, s))));
    })();

    // ── 画素: 陰影 ──
    const ambientZ = sky.atmosphere;
    mat.colorNode = Fn(() => {
      const p = vBase.toVar(), P = positionWorld, toCam = cameraPosition.sub(P), d = length(toCam).toVar(), V = toCam.div(d).toVar();
      const s = shoreDistance(p).toVar(), r = runup(p.x).toVar();
      const edgeN = vnoise(p.mul(2.1)).sub(0.5).mul(0.7).add(vnoise(p.mul(7)).sub(0.5).mul(0.22));
      const water = s.add(r.x).add(edgeN).toVar();                      // 水際からの距離
      Discard(water.lessThan(0).or(p.y.lessThan(0)));
      const open = smoothstep(2, 60, s).toVar();
      // 勾配と、ミップで失われた勾配の分散
      const g = vec2(0).toVar(), va = vec2(0.0045, 0.0045).toVar(), jac = float(0).toVar();
      cs.forEach((c, i) => {
        const w = [mix(float(0.15), float(1), open), mix(float(0.4), float(1), open), mix(float(0.55), float(1), smoothstep(-1, 14, s))][i];
        const t = c.slope.sample(p.div(c.L)).toVar();
        g.addAssign(t.xy.mul(w)); va.addAssign(max(t.zw.sub(t.xy.mul(t.xy)), 0).mul(w.mul(w)));
        if (i < 2) jac.addAssign(c.disp.sample(p.div(c.L)).a.sub(1).mul(w));
      });
      // 風のムラ (海面の濃淡の帯) — 遠景の単調さを消す
      const gust = vnoise(p.mul(vec2(0.0042, 0.0105)).add(vec2(U.time.mul(0.012), U.time.mul(0.03)))).mul(0.6).add(vnoise(p.mul(vec2(0.0016, 0.0052)).add(vec2(3.1, U.time.mul(0.01)))).mul(0.6)).toVar();
      const rough = mix(float(0.62), float(1.28), smoothstep(0.3, 0.85, gust)).toVar();
      g.mulAssign(rough); va.mulAssign(rough.mul(rough));
      // 砕波の斜面 (差分)
      const b = breaker(s, p.x).toVar(), bx = breaker(s.add(0.35), p.x).x.sub(b.x).div(0.35).mul(smoothstep(700, 200, d));
      g.addAssign(vec2(0, bx));
      const N = normalize(vec3(g.x.negate(), 1, g.y.negate())).toVar();
      const NV = max(dot(N, V), 0.02).toVar(), sigma2 = va.x.add(va.y).toVar(), alpha = sqrt(sigma2).toVar();
      // 荒れた面の平均フレネル (Bruneton 2010)
      const F = float(0.02).add(float(0.98).mul(pow(NV.oneMinus(), exp(alpha.mul(-2.69)).mul(5))).div(pow(alpha, 1.5).mul(22.7).add(1))).toVar();
      // 映り込み: 浅い角度では手前を向いた斜面だけが見えるので、平均の反射方向は粗さに応じて高い空へ向く
      const Rv = reflect(V.negate(), N).toVar(); Rv.y.assign(abs(Rv.y).add(alpha.mul(mix(float(1.15), float(0.2), smoothstep(0.0, 0.5, V.y)))).add(0.004)); Rv.assign(normalize(Rv));
      const refl = sky.color(Rv, { detail: false, cloudLevel: clamp(log2(alpha.mul(quality.clouds.width / 3.1416)).sub(0.4), 2, 6) }).toVar();
      // 太陽・月の微小面反射。細かなきらめきは画素より小さい波面の確率的な閃き
      const Ld = U.lightDir, H = normalize(Ld.add(V)), hs = vec2(H.x.div(max(H.y, 0.05)), H.z.div(max(H.y, 0.05))).negate(), e = hs.sub(g);
      const vv = va.add(0.0007), D = exp(e.x.mul(e.x).div(vv.x).add(e.y.mul(e.y).div(vv.y)).mul(-0.5)).div(sqrt(vv.x.mul(vv.y)).mul(6.28318));
      const FH = float(0.02).add(float(0.98).mul(pow(max(dot(H, V), 0).oneMinus(), 5)));
      const spec = D.mul(FH).div(max(NV, 0.06).mul(4).mul(pow(max(H.y, 0.12), 4))).mul(smoothstep(-0.02, 0.03, Ld.y)).toVar();
      const cell = max(d.mul(0.0032), 0.06), lod = floor(log2(cell)), cs0 = pow(2, lod), gp = p.div(cs0), gi = floor(gp), h2 = hash22(gi.add(lod.mul(13.7)));
      const tk = floor(U.time.mul(9).add(h2.x.mul(31))), glint = smoothstep(0.975, 1, hash21(gi.add(tk.mul(0.37)))).mul(smoothstep(0.5, 0.05, length(fract(gp).sub(h2.mul(0.5).add(0.25))))).mul(46);
      spec.mulAssign(mix(float(1), glint.mul(0.75).add(0.55), smoothstep(12, 60, d)));
      const sun = U.lightColor.mul(min(spec, 90)).mul(mix(float(1), float(0.26), U.night)); // 月の道は、波の粒が見える明るさに留める
      // 水中の散乱: 深いほど青く、砂の舞う浅瀬は緑がかる
      const zen = sky.atmosphere.radiance(vec3(0, 0.8, 0.6)), Esky = zen.mul(3.4), Esun = U.lightColor.mul(max(Ld.y, 0)).mul(0.94), E = Esun.add(Esky).toVar();
      const depth = max(shoreDepth(s).add(b.x.mul(0.6)), 0.015).toVar();
      const turb = smoothstep(150, 5, s).mul(0.85).add(vnoise(p.mul(vec2(0.012, 0.02))).mul(0.3).mul(smoothstep(420, 60, s))).toVar();
      const deepA = vec3(0.0016, 0.0145, 0.0385), midA = vec3(0.0042, 0.043, 0.066), sandA = vec3(0.030, 0.104, 0.098);
      const body = mix(mix(deepA, midA, smoothstep(1500, 110, s)), sandA, clamp(turb, 0, 1)).toVar();
      const K = vec3(0.62, 0.17, 0.155).mul(turb.mul(0.8).add(0.6)), path = depth.mul(float(1).add(float(1).div(max(V.y.mul(0.66).add(0.34), 0.3)))), Tr = exp(K.mul(path).negate()).toVar();
      const bedA = mix(vec3(.20, .172, .13), vec3(.135, .113, .082), smoothstep(-6, 3, s)).mul(vnoise(p.mul(0.7)).mul(0.3).add(0.85));
      const caustic = pow(vnoise(p.mul(1.9).add(U.time.mul(0.22))).sub(vnoise(p.mul(2.3).sub(U.time.mul(0.19)))).abs().oneMinus(), 9).mul(smoothstep(0.1, 0.8, depth)).mul(smoothstep(60, 12, d)).mul(1.2).add(0.86);
      const under = mix(body, bedA.mul(caustic), Tr).mul(E).div(Math.PI).toVar();
      // 逆光の波頭は光が透けて明るい緑になる
      const thin = pow(max(dot(V, normalize(Ld.negate().add(N.mul(0.35)))), 0), 3).mul(clamp(P.y.sub(SEA_LEVEL).add(0.12), 0, 1.2)).mul(1.15).add(b.z.mul(max(dot(V, normalize(vec3(Ld.x, 0.05, Ld.z)).negate()), 0)).mul(0.9));
      under.addAssign(vec3(0.05, 0.30, 0.235).mul(thin).mul(U.lightColor).mul(0.075).mul(smoothstep(260, 60, d).mul(0.7).add(0.3)));
      const col = mix(under, refl, F).add(sun).toVar();
      // 泡: 沖の白波 + 砕波 + 水際のレース
      const adv = vec2(p.x, p.y.add(s.mul(0.0))).add(vec2(0, U.time.mul(-0.35))), f0 = foamTex.sample(p.div(7.3).add(vec2(0, r.x.mul(0.05)))).toVar(), f1 = foamTex.sample(adv.div(2.7)).toVar();
      const cap = smoothstep(-0.22, -0.52, jac.mul(rough)).mul(smoothstep(0.62, 0.95, gust)).mul(open).mul(f0.g.mul(1.6)).mul(smoothstep(2200, 500, d));
      const lace = f0.r.mul(0.6).add(f1.r.mul(0.6)), density = b.y.toVar();
      const surf = smoothstep(density.oneMinus(), density.oneMinus().add(0.42), lace.mul(0.72).add(f0.g.mul(0.5)).add(density.mul(0.32))).mul(smoothstep(0.02, 0.16, density));
      const wash = smoothstep(9, 0, water).mul(smoothstep(-0.05, 0.15, water)).mul(lace.mul(1.1)).mul(smoothstep(4, -2, s)).mul(0.95);
      const rim = smoothstep(0.42, 0.06, water).mul(f1.g.mul(0.9).add(0.25)).mul(smoothstep(3, -0.5, s));
      const foam = clamp(cap.add(surf).add(wash).add(rim), 0, 1).mul(smoothstep(900, 350, d).mul(0.6).add(0.4)).toVar();
      col.assign(mix(col, vec3(0.80, 0.83, 0.84).mul(E.mul(0.9).add(Esky.mul(0.15))).div(Math.PI).mul(f1.b.mul(0.35).add(0.74)), foam));
      // 大気遠近と、水平線に薄くたなびく海霧
      const hz = sky.atmosphere.haze(V.negate()), mist = vnoise(vec2(V.x.div(max(abs(V.z), 0.2)).mul(5), U.time.mul(0.01))).mul(0.35).add(0.75);
      const fogA = float(1).sub(exp(d.mul(-0.000088).mul(mist).sub(pow(d.div(14500), 2)))).mul(0.965);
      return vec4(mix(col, hz, fogA), 1);
    })();
    mat.name = 'ocean';
    this.mesh = new THREE.Mesh(geo, mat); this.mesh.frustumCulled = false; this.mesh.name = '海'; this.mesh.renderOrder = 5;
  }
  update(time, camera) { this.field.update(time); this.center.value.set(camera.position.x, camera.position.z); }
}
