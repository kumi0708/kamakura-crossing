/**
 * モジュール単体の確認用ハーネス
 *   dev.html?m=rail/train&pos=8,3,8&look=0,1.5,0&fov=45&t=40&sun=0.4,0.7,0.6&ground=1&night=0
 *   m はカンマ区切りで複数指定可 (src/ からの相対パス、拡張子なし)。各モジュールは create(ctx) を export する
 */
import * as THREE from 'three/webgpu';
import { Fn, vec3, mix, smoothstep, positionWorldDirection, max, dot, pow } from 'three/tsl';
import { U } from '../core/context.js';
import { MaterialLibrary } from '../materials/library.js';
import { evaluateRail } from '../rail/schedule.js';
import { groundY } from '../world/layout.js';

const q = new URLSearchParams(location.search), nums = (k, d) => (q.get(k) ?? d).split(',').map(Number);
const renderer = new THREE.WebGPURenderer({ antialias: true, forceWebGL: q.has('webgl') });
await renderer.init();
renderer.setSize(innerWidth, innerHeight); renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.8;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.append(renderer.domElement);
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(+(q.get('fov') ?? 45), innerWidth / innerHeight, 0.05, 1500);
const sun = new THREE.Vector3(...nums('sun', '0.35,0.75,0.55')).normalize(), night = +(q.get('night') ?? 0);
const sky = Fn(() => { const d = positionWorldDirection; const s = mix(vec3(.75, .85, .95), vec3(.13, .32, .75), smoothstep(0, .6, d.y)); const sea = vec3(.03, .12, .16); return mix(sea, s, smoothstep(-.01, .01, d.y)).add(pow(max(dot(d, vec3(sun.x, sun.y, sun.z)), 0), 900).mul(40)).mul(1 - night * 0.97); })();
scene.backgroundNode = sky;
const envScene = new THREE.Scene(); envScene.backgroundNode = sky;
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(envScene).texture;
const light = new THREE.DirectionalLight(0xfff1dd, 5 * (1 - night)); light.castShadow = true; light.shadow.mapSize.set(4096, 4096);
const look = nums('look', '0,1.5,0'), R = +(q.get('shadow') ?? 40);
Object.assign(light.shadow.camera, { left: -R, right: R, top: R, bottom: -R, near: 1, far: 400 }); light.shadow.normalBias = 0.03;
light.target.position.set(...look); light.position.set(...look).addScaledVector(sun, 180); scene.add(light, light.target);
U.sunDir.value.copy(sun); U.lightDir.value.copy(sun); U.night.value = night;
if (q.has('ground')) { const g = new THREE.Mesh(new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2), new THREE.MeshStandardNodeMaterial({ color: 0x77756f })); g.receiveShadow = true; g.position.y = +(q.get('ground') || 0); scene.add(g); }
const ctx = { renderer, scene, camera, U, mats: new MaterialLibrary(renderer, { size: 1024 }), quality: { name: 'High', vegetation: 1, detail: 1 } };
const mods = [];
for (const m of (q.get('m') ?? '').split(',').filter(Boolean)) {
  const mod = await import(/* @vite-ignore */ `../${m}.js`);
  const r = await mod.create(ctx); if (r?.object) scene.add(r.object); if (r) mods.push(r);
}
let time = +(q.get('t') ?? 40), rate = +(q.get('rate') ?? 0), last = performance.now(), frames = 0;
const setView = (p, l, f) => { camera.position.set(...p); camera.lookAt(...l); if (f) { camera.fov = f; camera.updateProjectionMatrix(); } };
setView(nums('pos', '8,3,8'), look);
window.__dev = { THREE, scene, camera, renderer, mods, setView, groundY, setTime: (t) => { time = t; }, setRate: (r) => { rate = r; }, info: () => ({ calls: renderer.info.render.drawCalls, tris: renderer.info.render.triangles, geoms: renderer.info.memory.geometries, tex: renderer.info.memory.textures }) };
renderer.setAnimationLoop(() => {
  const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); last = now;
  time += dt * rate; U.time.value = time;
  const frame = { dt, simDt: dt * rate, time, rate, rail: evaluateRail(time), camera, night };
  for (const m of mods) m.update?.(frame);
  renderer.render(scene, camera);
  if (++frames === 8) window.__ready = true;
});
