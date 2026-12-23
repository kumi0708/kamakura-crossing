/**
 * HDR 描画パイプライン
 *
 * シーン (MRT: 色 / 法線 / 速度) → GTAO → 接触影 → (SSR) → TRAA → ブルーム
 *   → 自動露出 → レンズ歪み・色収差 → ACES Filmic → 周辺減光・粒子・色調整
 */
import * as THREE from 'three/webgpu';
import {
  pass, mrt, output, normalView, velocity, packNormalToRGB, unpackRGBToNormal, sample, texture, uniform, Fn, float, vec2, vec3, vec4, uv, mix, max, min, dot, log2, exp2, clamp, smoothstep, length,
  screenUV, renderOutput, fract, sin, step, pow, screenCoordinate, metalness, roughness, luminance, convertToTexture, exp,
} from 'three/tsl';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { sss } from 'three/addons/tsl/display/SSSNode.js';
import { ssr } from 'three/addons/tsl/display/SSRNode.js';
import { traa } from 'three/addons/tsl/display/TRAANode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { dof } from 'three/addons/tsl/display/DepthOfFieldNode.js';
import { hash21 } from '../materials/noise.js';
import { U } from './context.js';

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

export class Pipeline {
  constructor(renderer, scene, camera, quality, sunLight) {
    Object.assign(this, { renderer, scene, camera, quality, sunLight });
    this.exposure = new AutoExposure(renderer);
    this.p = { distortion: uniform(0.022), aberration: uniform(0.0011), grain: uniform(0.030), vignette: uniform(0.24), bloom: uniform(0.055), ev: uniform(0.12), saturation: uniform(1.12), contrast: uniform(1.07), aoAmt: uniform(1), contact: uniform(0.55), letterbox: uniform(0), focus: uniform(14), aperture: uniform(1.6), focalRange: uniform(9), frame: uniform(0), wb: uniform(new THREE.Color(1, 1, 1)), todEv: uniform(0) };
    this.fakeSun = new THREE.DirectionalLight(); this.dofOn = false; this.build();
  }
  build() {
    const { renderer, scene, camera, quality, p } = this;
    this.pipeline?.dispose(); this.scenePass?.dispose?.();
    const sp = (this.scenePass = pass(scene, camera, { samples: 0 }));
    const targets = { output, normal: packNormalToRGB(normalView), velocity }; if (quality.ssr) targets.mr = vec2(metalness, roughness);
    sp.setMRT(mrt(targets));
    sp.getTexture('normal').type = THREE.UnsignedByteType; if (quality.ssr) sp.getTexture('mr').type = THREE.UnsignedByteType;
    const color = sp.getTextureNode('output'), depth = sp.getTextureNode('depth'), nrm = sp.getTextureNode('normal'), vel = sp.getTextureNode('velocity');
    const normal = sample((q) => unpackRGBToNormal(nrm.sample(q)));
    let lit = color;
    const parts = [];
    if (quality.ao) {
      const a = (this.ao = ao(depth, normal, camera)); a.resolutionScale = quality.ao.scale; a.samples.value = quality.ao.samples; a.radius.value = 1.1; a.thickness.value = 1.2; a.distanceExponent.value = 1.3; a.scale.value = 1.15; a.useTemporalFiltering = true;
      parts.push((c, q) => { const v = a.getTextureNode().sample(q).r, l = luminance(c), direct = smoothstep(0.35, 2.6, l).mul(0.55); return c.mul(mix(vec3(1), mix(vec3(v), vec3(1), direct).max(c.div(max(l, 1e-4)).mul(0.10)), p.aoAmt)); });
    }
    if (quality.contact) {
      const s = (this.sss = sss(depth, camera, this.fakeSun)); s.maxDistance.value = 0.28; s.thickness.value = 0.035; s.quality.value = 0.4; s.resolutionScale = 0.5; s.useTemporalFiltering = true;
      parts.push((c, q) => { const v = s.getTextureNode().sample(q).r, near = smoothstep(0.9988, 0.985, depth.sample(q).r); return c.mul(mix(float(1), v, p.contact.mul(near).mul(smoothstep(0.02, 0.25, U.lightDir.y)))); });
    }
    if (parts.length) lit = Fn(() => { const q = uv(), c = color.sample(q).toVar(), sky = depth.sample(q).r.greaterThanEqual(0.999999); let k = c.rgb; for (const f of parts) k = f(k, q); return vec4(sky.select(c.rgb, k), 1); })();
    if (quality.ssr) {
      const mr = sp.getTextureNode('mr'), r = (this.ssr = ssr(color, depth, normal, { metalnessNode: mr.r, roughnessNode: mr.g }));
      r.resolutionScale = 0.5; r.maxDistance.value = 14; r.thickness.value = 0.25; r.quality.value = 0.35; r.intensity.value = 0.6;
      lit = vec4(lit.rgb.add(r.rgb), 1);
    }
    const hdr = (this.taa = traa(lit, depth, vel, camera));
    let final = convertToTexture(hdr);
    if (this.dofOn) final = convertToTexture(dof(final, sp.getViewZNode(), p.focus, p.focalRange, p.aperture));
    const glow = quality.bloom ? (this.bloomNode = bloom(final, 1, 0.72, 0)) : null; if (glow) { glow.threshold.value = 0; glow.smoothWidth.value = 1; }
    const ev = this.exposure.node;
    const pl = (this.pipeline = new THREE.RenderPipeline(renderer)); pl.outputColorTransform = false;
    pl.outputNode = Fn(() => {
      const q0 = screenUV.toVar(), asp = float(this.camera.aspect), c = q0.sub(0.5), r2 = dot(c.mul(vec2(1.25, 1)), c.mul(vec2(1.25, 1))).toVar();
      // 樽型歪みと、四隅ほど強い倍率色収差。端が欠けないよう僅かに拡大する
      const k = p.distortion, w = (d) => c.mul(r2.mul(k.add(d)).add(1)).div(k.add(d).mul(0.41).add(1)).add(0.5), ca = p.aberration.mul(r2).mul(9);
      const base = final.sample(w(float(0))).toVar();
      const col = vec3(final.sample(w(ca)).r, base.g, final.sample(w(ca.negate())).b).max(0).toVar();
      if (glow) col.assign(mix(col, glow.sample(w(float(0))).rgb, p.bloom));
      const E = exp2(ev.sample(vec2(0.5)).level(0).r.add(p.ev).add(p.todEv)); col.mulAssign(E.mul(p.wb));
      col.mulAssign(mix(float(1), float(1).sub(smoothstep(0.12, 0.72, r2).mul(1.35)), p.vignette));
      // 色調整 (線形・露出後)
      const l = luminance(col); col.assign(mix(vec3(l), col, p.saturation)); col.assign(pow(max(col.div(0.18), 1e-5), vec3(p.contrast)).mul(0.18));
      const g = hash21(screenCoordinate.xy.add(vec2(p.frame.mul(37.7), p.frame.mul(17.3)))).add(hash21(screenCoordinate.xy.mul(1.0).add(vec2(p.frame.mul(11.1), 91)))).sub(1);
      const ldr = renderOutput(vec4(col, 1), THREE.ACESFilmicToneMapping, THREE.SRGBColorSpace).rgb.toVar();
      ldr.addAssign(g.mul(p.grain).mul(mix(float(1), float(0.35), luminance(ldr))));
      ldr.mulAssign(step(p.letterbox, min(q0.y, q0.y.oneMinus())));
      return vec4(ldr, 1);
    })();
  }
  setDof(on) { if (on !== this.dofOn) { this.dofOn = on; this.build(); } }
  render(dt, frame) {
    this.fakeSun.position.copy(U.lightDir.value).multiplyScalar(100); this.fakeSun.updateMatrixWorld(); this.fakeSun.target.updateMatrixWorld();
    this.p.frame.value = frame % 1024;
    this.exposure.update(dt, this.taa ? this.scenePass.getTexture('output') : null);
    this.pipeline.render();
  }
}
