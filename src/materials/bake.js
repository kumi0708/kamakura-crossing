/**
 * 手続き型テクスチャの GPU 焼き込み
 *
 * 高さ関数・色関数・粗さ関数を起動時に 1 度だけ GPU で評価し、ミップ付きの
 * 2 枚 (色+高さ / 法線+粗さ+遮蔽) に詰める。画像ファイルの転送量はゼロ。
 *   maps.color : rgb = √(線形アルベド), a = 高さ
 *   maps.surface : rg = 接線空間法線, b = 粗さ, a = 微細遮蔽
 */
import { RenderTarget, QuadMesh, NodeMaterial, RepeatWrapping, LinearFilter, LinearMipmapLinearFilter, UnsignedByteType, HalfFloatType, RGBAFormat, NoColorSpace, NoBlending } from 'three/webgpu';
import { Fn, uv, vec2, vec3, vec4, float, texture, sqrt, max, normalize, clamp } from 'three/tsl';

const quad = /*@__PURE__*/ new QuadMesh();

function target(size, type, mip) {
  const rt = new RenderTarget(size, size, { type, format: RGBAFormat, depthBuffer: false, generateMipmaps: mip, minFilter: mip ? LinearMipmapLinearFilter : LinearFilter, magFilter: LinearFilter });
  rt.texture.wrapS = rt.texture.wrapT = RepeatWrapping;
  rt.texture.colorSpace = NoColorSpace;
  if (mip) rt.texture.anisotropy = 8;
  return rt;
}
/** defer 中の焼き込みは溜めておき、run() でまとめて描く (シェーダーを並列に準備するため) */
export const baking = { defer: false, jobs: [], after: [], run(last) { for (const j of this.jobs) j.render(); if (last) { for (const j of this.jobs) j.material.dispose(); for (const f of this.after) f(); this.jobs.length = this.after.length = 0; this.defer = false; } } };

/** ノードを 1 枚のテクスチャへ描く汎用関数 */
export function bakeNode(renderer, node, { size = 512, type = UnsignedByteType, mip = true } = {}) {
  const rt = target(size, type, mip);
  const m = new NodeMaterial();
  m.fragmentNode = node; m.depthTest = m.depthWrite = false; m.blending = NoBlending;
  const render = () => { quad.material = m; const prev = renderer.getRenderTarget(); renderer.setRenderTarget(rt); quad.render(renderer); renderer.setRenderTarget(prev); };
  if (baking.defer) baking.jobs.push({ render, material: m }); else { render(); m.dispose(); }
  return rt;
}

/**
 * @param {object} def
 *  height(uv)->float 0..1, color(uv,h)->vec3 線形, rough(uv,h)->float, ao?(uv,h)->float, strength 法線の強さ
 */
export function bakeSurface(renderer, def, base = 1024) {
  const size = base * (def.size ?? 1); // 目の細かい素材だけ大きく焼く
  const hrt = bakeNode(renderer, Fn(() => vec4(vec3(clamp(def.height(uv()), 0, 1)), 1))(), { size, type: HalfFloatType, mip: false });
  const H = texture(hrt.texture), e = 1 / size;
  const color = bakeNode(renderer, Fn(() => {
    const h = H.sample(uv()).r.toVar();
    return vec4(sqrt(max(def.color(uv(), h), vec3(0))), h);
  })(), { size });
  const surface = bakeNode(renderer, Fn(() => {
    const p = uv(), h = H.sample(p).r.toVar();
    const hx = H.sample(p.add(vec2(e, 0))).r.sub(H.sample(p.sub(vec2(e, 0))).r);
    const hy = H.sample(p.add(vec2(0, e))).r.sub(H.sample(p.sub(vec2(0, e))).r);
    const s = (def.strength ?? 1) * size / 512 * 4;
    const n = normalize(vec3(hx.mul(-s), hy.mul(-s), 1));
    // 周囲より低い点を暗くする簡易的な空洞遮蔽
    let blur = float(0); const r = 6 / base;
    for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1], [.7, .7], [-.7, .7], [.7, -.7], [-.7, -.7]]) blur = blur.add(H.sample(p.add(vec2(x * r, y * r))).r);
    const cavity = clamp(float(1).sub(max(blur.div(8).sub(h), 0).mul((def.cavity ?? 1.6))), 0.25, 1);
    return vec4(n.xy.mul(0.5).add(0.5), clamp(def.rough(p, h), 0.03, 1), def.ao ? def.ao(p, h).mul(cavity) : cavity);
  })(), { size });
  if (baking.defer) baking.after.push(() => hrt.dispose()); else hrt.dispose();
  return { color: color.texture, surface: surface.texture };
}
