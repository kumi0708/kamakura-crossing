/**
 * HDR 描画パイプライン
 *
 * シーン (MRT: 色 / 法線 / 速度) → GTAO → 接触影 → (SSR) → TAAU → ブルーム
 *   → 自動露出 → レンズ歪み・色収差 → 局所露出 → 鮮鋭化 → 諧調の圧縮 → 周辺減光・粒子・色調整
 *
 * 三次元の描画は出力より少ない画素 (renderScale) で行い、半画素ずつずらした過去のコマを
 * 重ねて出力解像度へ戻す (TAAU)。浮いた分を影・素材・葉の質に回す。
 */
import * as THREE from 'three/webgpu';
import {
  pass, mrt, output, normalView, velocity, packNormalToRGB, unpackRGBToNormal, sample, texture, uniform, Fn, float, vec2, vec3, vec4, uv, mix, max, min, dot, log2, exp2, clamp, smoothstep, length,
  screenUV, renderOutput, fract, sin, step, pow, screenCoordinate, metalness, roughness, luminance, convertToTexture, exp, rtt,
} from 'three/tsl';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { sss } from 'three/addons/tsl/display/SSSNode.js';
import { ssr } from 'three/addons/tsl/display/SSRNode.js';
import { taau } from 'three/addons/tsl/display/TAAUNode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { dof } from 'three/addons/tsl/display/DepthOfFieldNode.js';
import { hash21 } from '../materials/noise.js';
import { U } from './context.js';
import { shadowPhase } from './sunShadow.js';

const smp = (t, p) => t.sample(p);

/** 前フレームの HDR 画像から 1x1 の対数平均輝度を求め、時間方向に順応させる */
class AutoExposure {
  constructor(renderer) {
    this.renderer = renderer;
    const mk = () => new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.rt = [mk(), mk()]; this.i = 0; this.speed = uniform(1); this.bias = uniform(0); this.reset = uniform(1);
    this.node = texture(this.rt[0].texture); this.prev = texture(this.rt[1].texture); this.src = texture(new THREE.Texture());
    const m = new THREE.NodeMaterial();
    m.fragmentNode = Fn(() => {
      const sum = float(0).toVar(), wsum = float(0).toVar();
      for (let y = 0; y < 9; y++) for (let x = 0; x < 14; x++) {
        const u = (x + 0.5) / 14, v = (y + 0.5) / 9, w = Math.exp(-((u - 0.5) ** 2 * 3 + (v - 0.55) ** 2 * 4));
        const l = clamp(dot(smp(this.src, vec2(u, v)).level(0).rgb, vec3(.2126, .7152, .0722)), 1e-5, 14);
        sum.addAssign(log2(l).mul(w)); wsum.addAssign(w);
      }
      const L = sum.div(wsum);
      // 夜は暗さを残し、昼は明るく抜けるよう、中間調の目標値を輝度に応じて変える
      const key = mix(float(0.040), float(0.205), smoothstep(-7.2, -0.6, L)), ev = clamp(log2(key).sub(L), -5, 5.2);
      const p = this.prev.sample(vec2(0.5)).level(0).r, k = mix(clamp(this.speed.mul(ev.lessThan(p).select(float(1.25), float(0.8))), 0, 1), float(1), this.reset);
      return vec4(mix(p, ev, k), L, 0, 1);
    })();
    m.depthTest = m.depthWrite = false; m.blending = THREE.NoBlending; this.quad = new THREE.QuadMesh(m); this.ready = 0;
  }
  update(dt, src) {
    if (!src) return; this.src.value = src; this.speed.value = 1 - Math.exp(-dt * 1.9); this.reset.value = this.ready < 3 ? 1 : 0; this.ready++;
    this.i ^= 1; const r = this.renderer, prev = r.getRenderTarget(); this.prev.value = this.rt[this.i ^ 1].texture;
    r.setRenderTarget(this.rt[this.i]); this.quad.render(r); r.setRenderTarget(prev); this.node.value = this.rt[this.i].texture;
  }
  jump() { this.ready = 0; }
}

/**
 * 諧調の圧縮。暗部は締まり、中間は素直な直線、明部はゆっくり白へ届く (Uchimura 2017 の曲線)。
 * 明るい色ほど白へ寄せ、夕日や赤い灯が 1 色に潰れるのを防ぐ
 */
const filmic = (c0) => {
  const P = 1, a = 1.0, m = 0.20, l = 0.42, c = 1.28, l0 = ((P - m) * l) / a, S0 = m + l0, S1 = m + a * l0, C2 = (a * P) / (P - S1), peak = max(c0.r, max(c0.g, c0.b));
  const x = mix(c0, vec3(luminance(c0)), smoothstep(0.9, 9, peak).mul(0.45)).max(0), toe = pow(x.div(m).max(1e-5), vec3(c)).mul(m), lin = x.sub(m).mul(a).add(m), sh = float(P).sub(exp(x.sub(S0).mul(-C2 / P)).mul(P - S1));
  const w0 = smoothstep(float(0), float(m), x).oneMinus(), w2 = step(float(S0), x), w1 = w0.oneMinus().sub(w2);
  return toe.mul(w0).add(lin.mul(w1)).add(sh.mul(w2));
};

export class Pipeline {
  constructor(renderer, scene, camera, quality, sunLight) {
    Object.assign(this, { renderer, scene, camera, quality, sunLight });
    this.exposure = new AutoExposure(renderer);
    this.p = { distortion: uniform(0.012), aberration: uniform(0.0004), grain: uniform(0.011), vignette: uniform(0.16), bloom: uniform(0.05), ev: uniform(0.42), saturation: uniform(1.05), contrast: uniform(1.12), local: uniform(0.20), sharp: uniform(0.55), aoAmt: uniform(1), contact: uniform(0.55), letterbox: uniform(0), focus: uniform(14), aperture: uniform(1.6), focalRange: uniform(9), frame: uniform(0), wb: uniform(new THREE.Color(1, 1, 1)), todEv: uniform(0), film: uniform(0.5), fresh: uniform(0.05), sunView: uniform(new THREE.Vector3(0, 1, 0)) };
    this.fakeSun = new THREE.DirectionalLight(); this.last = { eye: new THREE.Vector3(), aim: new THREE.Quaternion(), sun: new THREE.Vector3(), glow: 0, stale: 1 }; this.dofOn = false; this.renderScale = quality.render; U.mipBias.value = Math.log2(quality.render) - 0.15; this.build();
  }
  build() {
    const { renderer, scene, camera, quality, p } = this;
    this.pipeline?.dispose(); this.scenePass?.dispose?.();
    const rs = this.renderScale, sp = (this.scenePass = pass(scene, camera, { samples: 0 })); sp.setResolutionScale(rs);
    const targets = { output, normal: packNormalToRGB(normalView), velocity }; if (quality.ssr) targets.mr = vec2(metalness, roughness);
    sp.setMRT(mrt(targets));
    sp.getTexture('normal').type = THREE.UnsignedByteType; if (quality.ssr) sp.getTexture('mr').type = THREE.UnsignedByteType;
    const color = sp.getTextureNode('output'), depth = sp.getTextureNode('depth'), nrm = sp.getTextureNode('normal'), vel = sp.getTextureNode('velocity');
    const normal = sample((q) => unpackRGBToNormal(nrm.sample(q)));
    let lit = color;
    const parts = [];
    if (quality.ao) {
      const a = (this.ao = ao(depth, normal, camera)); a.resolutionScale = quality.ao.scale * rs; a.samples.value = quality.ao.samples; a.radius.value = 1.1; a.thickness.value = 1.2; a.distanceExponent.value = 1.3; a.scale.value = 1.15; a.useTemporalFiltering = true;
      parts.push((c, q) => { const v = a.getTextureNode().sample(q).r, l = luminance(c), direct = smoothstep(0.35, 2.6, l).mul(0.55); return c.mul(mix(vec3(1), mix(vec3(v), vec3(1), direct).max(c.div(max(l, 1e-4)).mul(0.10)), p.aoAmt)); });
    }
    if (quality.contact) {
      const s = (this.sss = sss(depth, camera, this.fakeSun)); s.maxDistance.value = 0.28; s.thickness.value = 0.035; s.quality.value = 0.4; s.resolutionScale = 0.5 * rs; s.useTemporalFiltering = true;
      // 太陽に背を向けた面では、光線が自分自身の中を通って斑点になる。日の当たる面だけに掛ける
      parts.push((c, q) => { const v = s.getTextureNode().sample(q).r, near = smoothstep(0.9988, 0.985, depth.sample(q).r), facing = smoothstep(0.02, 0.22, dot(normal.sample(q).xyz, p.sunView)); return c.mul(mix(float(1), v, p.contact.mul(near).mul(facing).mul(smoothstep(0.02, 0.25, U.lightDir.y)))); });
    }
    if (parts.length) lit = Fn(() => { const q = uv(), c = color.sample(q).toVar(), sky = depth.sample(q).r.greaterThanEqual(0.999999); let k = c.rgb; for (const f of parts) k = f(k, q); return vec4(sky.select(c.rgb, k), 1); })();
    if (quality.ssr) {
      const mr = sp.getTextureNode('mr'), r = (this.ssr = ssr(color, depth, normal, { metalnessNode: mr.r, roughnessNode: mr.g }));
      r.resolutionScale = 0.5 * rs; r.maxDistance.value = 14; r.thickness.value = 0.25; r.quality.value = 0.35; r.intensity.value = 0.6;
      lit = vec4(lit.rgb.add(r.rgb), 1);
    }
    const input = (this.litRT = lit === color ? null : rtt(lit, null, null, { resolutionScale: rs })) ?? color;
    const hdr = (this.taa = taau(input, depth, vel, camera)); hdr.currentFrameWeight = p.fresh;
    let final = convertToTexture(hdr);
    if (this.dofOn) final = convertToTexture(dof(final, sp.getViewZNode(), p.focus, p.focalRange, p.aperture));
    const glow = quality.bloom ? (this.bloomNode = bloom(final, 1, 0.72, 0)) : null; if (glow) { glow.threshold.value = 0; glow.smoothWidth.value = 1; }
    const ev = this.exposure.node; this.white = exp2(ev.sample(vec2(0.5)).level(0).r.negate()).mul(0.6); // 圧縮の基準の明るさ (露出に追従)
    const pl = (this.pipeline = new THREE.RenderPipeline(renderer)); pl.outputColorTransform = false;
    pl.outputNode = Fn(() => {
      const q0 = screenUV.toVar(), asp = float(this.camera.aspect), c = q0.sub(0.5), r2 = dot(c.mul(vec2(1.25, 1)), c.mul(vec2(1.25, 1))).toVar();
      // 樽型歪みと、四隅ほど強い倍率色収差。端が欠けないよう僅かに拡大する
      const k = p.distortion, w = (d) => c.mul(r2.mul(k.add(d)).add(1)).div(k.add(d).mul(0.41).add(1)).add(0.5), ca = p.aberration.mul(r2).mul(9);
      const p0 = w(float(0)).toVar(), base = final.sample(p0).rgb.max(0).toVar(), px = vec2(1).div(vec2(final.size())).toVar();
      // 鮮鋭化: 上下左右との差を、周囲の明暗の幅を超えない範囲で強める (明るさは圧縮してから比べる)
      const T = (c) => c.div(luminance(c).add(this.white)), nb = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([x, y]) => T(final.sample(p0.add(px.mul(vec2(x, y)))).rgb.max(0)).toVar()), c0 = T(base).toVar();
      const lo = min(min(nb[0], nb[1]), min(nb[2], nb[3])).min(c0), hi = max(max(nb[0], nb[1]), max(nb[2], nb[3])).max(c0), room = clamp(min(lo, vec3(1).sub(hi)).div(max(hi, 1e-4)), 0, 1).sqrt().mul(p.sharp).mul(-0.2).toVar();
      const crisp = nb[0].add(nb[1]).add(nb[2]).add(nb[3]).mul(room).add(c0).div(room.mul(4).add(1)).clamp(lo.mul(0.92), hi.mul(1.08)).toVar();
      const col = crisp.mul(this.white).div(max(float(1).sub(luminance(crisp)), 0.002)).toVar();
      col.r.assign(final.sample(w(ca)).r.max(0).mul(col.r.div(max(base.r, 1e-5)).clamp(0.5, 2))); col.b.assign(final.sample(w(ca.negate())).b.max(0).mul(col.b.div(max(base.b, 1e-5)).clamp(0.5, 2)));
      const E = exp2(ev.sample(vec2(0.5)).level(0).r.add(p.ev).add(p.todEv)).toVar();
      if (glow) { const gl = glow.sample(p0).rgb.toVar(); col.assign(mix(col, gl, p.bloom)); const around = clamp(log2(max(luminance(gl).mul(E), 1e-4).div(0.22)), -2.4, 2.4); col.mulAssign(exp2(around.mul(p.local).negate())); } // 局所露出: 逆光の手前は起こし、空の明るみは抑える
      col.mulAssign(E.mul(p.wb));
      col.mulAssign(mix(float(1), float(1).sub(smoothstep(0.12, 0.72, r2).mul(1.35)), p.vignette));
      // 色調整 (線形・露出後)
      const l = luminance(col); col.assign(mix(vec3(l), col, p.saturation).max(0)); col.assign(pow(max(col.div(0.18), 1e-5), vec3(p.contrast)).mul(0.18));
      const g = hash21(screenCoordinate.xy.add(vec2(p.frame.mul(37.7), p.frame.mul(17.3)))).add(hash21(screenCoordinate.xy.mul(1.0).add(vec2(p.frame.mul(11.1), 91)))).sub(1);
      const ldr = mix(renderOutput(vec4(col, 1), THREE.ACESFilmicToneMapping, THREE.SRGBColorSpace).rgb, renderOutput(vec4(filmic(col), 1), THREE.NoToneMapping, THREE.SRGBColorSpace).rgb, p.film).toVar();
      ldr.addAssign(g.mul(p.grain).mul(mix(float(1), float(0.35), luminance(ldr))));
      ldr.mulAssign(step(p.letterbox, min(q0.y, q0.y.oneMinus())));
      return vec4(ldr, 1);
    })();
  }
  /** 内部の描画解像度を変える (出力の大きさは変えない) */
  setRenderScale(v) { U.mipBias.value = Math.log2(v) - 0.15; if (Math.abs(v - this.renderScale) < 1e-3) return; this.renderScale = v; this.scenePass.setResolutionScale(v); this.litRT?.setResolutionScale(v); if (this.ao) this.ao.resolutionScale = this.quality.ao.scale * v; if (this.sss) this.sss.resolutionScale = 0.5 * v; if (this.ssr) this.ssr.resolutionScale = 0.5 * v; }
  setDof(on) { if (on !== this.dofOn) { this.dofOn = on; this.build(); } }
  render(dt, frame) {
    // 場面の切り替わりや時刻の飛びでは、前の画を捨てて描き直す (昼と夜では明るさが千倍違い、少しでも残ると光って見える)
    const L = this.last, cam = this.camera, glow = U.lightColor.value.r + U.lightColor.value.g + U.lightColor.value.b;
    const shift = Math.abs(glow - L.glow) / Math.max(glow, L.glow, 1e-6);
    if (L.eye.distanceToSquared(cam.position) > 2.2 || Math.abs(L.aim.dot(cam.quaternion)) < 0.985 || L.sun.dot(U.lightDir.value) < 0.9995 || shift > 0.35) L.stale = 1; else if (shift > 0.04) L.stale = Math.max(L.stale, 0.35); // なだらかな変化では捨てずに、新しいコマを多めに混ぜる
    L.eye.copy(cam.position); L.aim.copy(cam.quaternion); L.sun.copy(U.lightDir.value); L.glow = glow; this.p.fresh.value = L.stale > 0.5 ? 8 : 0.05 + 0.6 * L.stale; L.stale *= 0.8;
    this.p.sunView.value.copy(U.lightDir.value).transformDirection(this.camera.matrixWorldInverse);
    this.fakeSun.position.copy(U.lightDir.value).multiplyScalar(100); this.fakeSun.updateMatrixWorld(); this.fakeSun.target.updateMatrixWorld();
    this.p.frame.value = frame % 1024; shadowPhase.value = frame % 32;
    this.exposure.update(dt, this.taa ? this.scenePass.getTexture('output') : null);
    this.pipeline.render();
  }
}
