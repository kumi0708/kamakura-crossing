/** 遠景: 島と灯台、対岸の半島、山並み、沖の帆 */
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Fn, float, vec3, vec2, mix, smoothstep, positionWorld, normalWorld, attribute, instanceIndex, positionLocal, sin, cos, uniform, max, dot } from 'three/tsl';
import { U } from '../core/context.js';
import { SEA_LEVEL } from './layout.js';
import { vnoise } from '../materials/noise.js';

const h2 = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
const n2 = (x, y) => { const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, f = (t) => t * t * (3 - 2 * t), a = h2(i, j), b = h2(i + 1, j), c = h2(i, j + 1), d = h2(i + 1, j + 1); return a + (b - a) * f(u) + (c - a) * f(v) + (a - b - c + d) * f(u) * f(v); };
const fbm = (x, y, o = 5) => { let s = 0, a = 0.5; for (let i = 0; i < o; i++) { s += a * n2(x, y); x *= 2.03; y *= 2.03; a *= 0.5; } return s; };

/** 島: 台地状の頂と海食崖。中心は原点、長軸 X */
function island() {
  const g = new THREE.PlaneGeometry(1000, 640, 150, 96).rotateX(-Math.PI / 2), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), ang = Math.atan2(z / 0.56, x), r = Math.hypot(x, z / 0.56) / (330 * (0.82 + fbm(Math.cos(ang) * 2 + 5, Math.sin(ang) * 2 + 5, 4) * 0.42));
    const plateau = 1 - Math.min(1, Math.max(0, (r - 0.30) / 0.72)), s = Math.pow(plateau * plateau * (3 - 2 * plateau), 0.62);
    p.setY(i, s * (34 + fbm(x * 0.0075 + 3, z * 0.0075 + 8) * 52 - Math.max(0, x) * 0.085) + s * (h2(i, 3) * 4.2 + fbm(x * 0.045, z * 0.045, 3) * 12) - 7);
  }
  g.computeVertexNormals(); return g;
}
export async function create(ctx) {
  const object = new THREE.Group(); object.name = 'distant';
  const land = new THREE.MeshStandardNodeMaterial({ roughness: 1 });
  land.colorNode = Fn(() => {
    const p = positionWorld, h = p.y.sub(SEA_LEVEL), n = vnoise(p.xz.mul(0.05)).mul(0.5).add(vnoise(p.xz.mul(0.17)).mul(0.5)), v = vnoise(p.xz.add(p.y).mul(0.4));
    const green = mix(vec3(.018, .036, .014), vec3(.062, .092, .030), n.mul(0.7).add(v.mul(0.3))), rock = mix(vec3(.10, .088, .068), vec3(.24, .215, .17), v);
    return mix(rock, green, smoothstep(0.5, 0.78, normalWorld.y.add(n.mul(0.22))).mul(smoothstep(4, 13, h)));
  })();
  const isle = new THREE.Group(); isle.position.set(-1880, SEA_LEVEL, 1065); isle.rotation.y = 0.5;
  const parts = [island()];
  isle.add(new THREE.Mesh(mergeGeometries(parts), land));
  // 灯台 (独自の細身の塔) と、麓の家並み・橋
  const w = [], cyl = (r0, r1, h, x, y, z, s = 12) => w.push(new THREE.CylinderGeometry(r1, r0, h, s).translate(x, y + h / 2, z).toNonIndexed());
  cyl(3.1, 2.0, 46, -60, 58, 10); cyl(5.6, 6.6, 3.2, -60, 101, 10, 16); cyl(5.2, 5.2, 3.4, -60, 104, 10, 16); cyl(2.6, 1.2, 6, -60, 107.5, 10); cyl(0.3, 0.2, 8, -60, 113, 10, 6);
  for (let i = 0; i < 90; i++) { const a = h2(i, 1), x = 175 + a * 190, z = -70 + h2(i, 2) * 120, s = 6 + h2(i, 3) * 9; w.push(new THREE.BoxGeometry(s, 6 + h2(i, 4) * 11, s).translate(x, 5 + (1 - a) * 9, z).toNonIndexed()); }
  w.push(new THREE.BoxGeometry(620, 1.4, 9).translate(640, 5.5, 10).toNonIndexed()); for (let i = 0; i < 20; i++) w.push(new THREE.BoxGeometry(1.8, 7, 7).translate(350 + i * 31, 2, 10).toNonIndexed());
  w.push(new THREE.BoxGeometry(260, 3, 6).translate(-330, 1.4, -110).toNonIndexed());
  const town = new THREE.MeshStandardNodeMaterial({ roughness: 0.85 }); town.colorNode = mix(vec3(.42, .40, .36), vec3(.66, .64, .60), vnoise(positionWorld.xz.mul(0.09)));
  town.emissiveNode = vec3(1, .66, .32).mul(U.night).mul(smoothstep(0.72, 0.8, vnoise(positionWorld.xz.add(positionWorld.y.mul(3)).mul(0.33)))).mul(0.55);
  isle.add(new THREE.Mesh(mergeGeometries(w), town));
  const beam = new THREE.Mesh(new THREE.SphereGeometry(3.2, 8, 6), new THREE.MeshBasicNodeMaterial()); beam.position.set(-60, 105.5, 10);
  beam.material.colorNode = vec3(1, .93, .75).mul(smoothstep(0.86, 1, sin(U.time.mul(0.6283)).mul(0.5).add(0.5)).mul(26).add(0.6)).mul(U.night).add(vec3(.25, .3, .32).mul(U.night.oneMinus())); isle.add(beam);
  object.add(isle);

  // 対岸と山並み: 方位 φ (海正面 0, 右が正) と距離で帯を立てる
  const ridge = (a0, a1, dist, f, seg = 220) => {
    const P = [], I = []; for (let i = 0; i <= seg; i++) { const a = (a0 + ((a1 - a0) * i) / seg) * Math.PI / 180, x = -Math.sin(a) * dist, z = Math.cos(a) * dist, e = Math.min(1, Math.min(i, seg - i) / (seg * 0.12)), h = f(i / seg) * e; P.push(x, SEA_LEVEL - 30, z, x * 1.01, SEA_LEVEL + h * 0.55, z * 1.01, x * 1.03, SEA_LEVEL + h, z * 1.03); if (i < seg) { const k = i * 3; for (const o of [0, 1]) I.push(k + o, k + o + 1, k + o + 3, k + o + 3, k + o + 1, k + o + 4); } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setIndex(I); g.computeVertexNormals(); return g;
  };
  const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }); m.fog = false;
  const fade = attribute('fade', 'float');
  m.colorNode = Fn(() => { const d = positionWorld.normalize(), hz = ctx.sky.atmosphere.haze(d), zen = ctx.sky.atmosphere.radiance(vec3(0, .7, .7)); return mix(vec3(.05, .072, .085).mul(zen.mul(2.4).add(U.lightColor.mul(0.05))), hz, fade); })();
  const withFade = (g, v) => { g.setAttribute('fade', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count).fill(v), 1)); return g; };
  const fuji = (t) => { const x = Math.abs(t - 0.5) * 2, c = 3776 * Math.pow(Math.max(0, 1 - x), 1.75); return Math.min(c, 3560 + fbm(t * 160, 1) * 120); };
  object.add(new THREE.Mesh(mergeGeometries([
    withFade(ridge(-92, -40, 11500, (t) => 60 + fbm(t * 16, 2) * 190 + fbm(t * 90, 5) * 26), 0.62),
    withFade(ridge(52, 92, 24000, (t) => 160 + fbm(t * 9, 7) * 900 * (0.35 + t) + fbm(t * 60, 3) * 90), 0.80),
    withFade(ridge(84, 104, 40000, fuji), 0.84),
    withFade(ridge(-33, -20, 38000, (t) => 520 * Math.pow(Math.sin(t * Math.PI), 1.4) * (0.75 + fbm(t * 9, 4) * 0.4)), 0.91),
  ]), m));

  // 沖の帆 (ゆっくり往復する)
  const sail = new THREE.BufferGeometry(); sail.setAttribute('position', new THREE.Float32BufferAttribute([0, .9, 0, 0, 9, 0, 3.1, 1.0, .2, 0, .9, 0, -2.2, .9, .1, 0, 7.6, 0, -3.2, .6, -.7, 3.2, .6, 0, -2.6, -.4, 0, 3.2, .6, 0, 2.6, -.4, 0, -2.6, -.4, 0], 3)); sail.computeVertexNormals();
  const sm = new THREE.MeshStandardNodeMaterial({ color: 0xf2efe6, side: THREE.DoubleSide, roughness: 0.9 }), sails = new THREE.InstancedMesh(sail, sm, 13), M = new THREE.Matrix4(), q = new THREE.Quaternion();
  for (let i = 0; i < 13; i++) { const a = (-34 + h2(i, 9) * 96) * Math.PI / 180, r = 520 + h2(i, 4) * 1900; q.setFromEuler(new THREE.Euler(0, h2(i, 6) * 6.28, 0.08)); sails.setMatrixAt(i, M.compose(new THREE.Vector3(-Math.sin(a) * r, SEA_LEVEL, Math.cos(a) * r), q, new THREE.Vector3(1, 1, 1).multiplyScalar(0.8 + h2(i, 2) * 0.6))); }
  sm.emissiveNode = vec3(.92, .90, .86).mul(U.lightColor).mul(max(U.lightDir.y, 0).mul(0.05).add(0.035)); // 帆布を透ける光
  sm.positionNode = positionLocal.add(vec3(sin(U.time.mul(0.013).add(float(instanceIndex))).mul(26), sin(U.time.mul(0.8).add(float(instanceIndex))).mul(0.12), 0)); sails.frustumCulled = false; object.add(sails);
  object.traverse((o) => { o.matrixAutoUpdate = false; o.updateMatrix(); });
  return { object };
}
