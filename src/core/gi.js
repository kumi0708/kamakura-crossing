/**
 * 間接光
 *
 *  鏡面: 踏切に置いた立方体カメラで、実際の空・海・街を HDR のまま写して PMREM 化する。
 *        車窓やカーブミラーには「本当にそこにある海」が映る。
 *  拡散: 坂と踏切を包む光プローブ格子 (L2 球面調和)。静的な街並みを各点から描いて投影し、
 *        2 周目で 1 次バウンスを加える。日なたの路面から擁壁へ跳ね返る光や、海の照り返しが出る。
 *  どちらも数フレームに分けて更新し、時刻を動かしても止まらない。
 */
import * as THREE from 'three/webgpu';
import { mix, vec3, uniform, positionWorld, smoothstep, min, float } from 'three/tsl';
import { LightProbeGrid } from 'three/addons/lighting/LightProbeGrid.js';

const box = { min: uniform(new THREE.Vector3()), max: uniform(new THREE.Vector3()), on: uniform(0) };
// プローブ格子の中では環境マップの拡散成分を置き換える (二重に足さない)
THREE.LightsNode.prototype.setupLights = function (builder, lightNodes) {
  for (const n of lightNodes) n.build(builder);
  const probe = builder.context.lightProbeIrradiance;
  if (probe === undefined) return;
  const a = positionWorld.sub(box.min), b = box.max.sub(positionWorld), e = min(min(min(a.x, b.x), min(a.z, b.z)).div(6), min(a.y, b.y).div(1.5).add(0.6));
  builder.context.irradiance.assign(mix(builder.context.irradiance, probe, smoothstep(0, 1, e).mul(box.on)));
};

export class IndirectLight {
  constructor(renderer, scene, sky, quality) {
    Object.assign(this, { renderer, scene, sky, quality });
    this.cubeRT = new THREE.CubeRenderTarget(quality.envSize, { type: THREE.HalfFloatType, stencilBuffer: true /* プローブ焼き込みと描画状態を分け、互いのシェーダーを捨て合わないようにする */, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    this.cube = new THREE.CubeCamera(0.3, 45000, this.cubeRT); this.cube.position.set(-0.5, 2.3, 1.2); scene.add(this.cube);
    this.pmrem = new THREE.PMREMGenerator(renderer); this.envRT = null; this.proxyRT = null; this.face = -1;
    this.grid = null; this.cursor = -1; this.pass = 0; for (const c of this.cube.children) c.layers.enable(1);
  }
  /** 静的な街並みだけの軽い写しを作り、プローブはこれを撮る */
  buildProxy(meshes, ocean) {
    const s = (this.proxy = new THREE.Scene()); s.backgroundNode = this.scene.backgroundNode; s.fogNode = this.scene.fogNode;
    for (const m of meshes) { m.updateWorldMatrix(true, false); const c = m.isInstancedMesh ? null : new THREE.Mesh(m.geometry, m.material); if (!c) continue; c.matrixAutoUpdate = false; c.matrix.copy(m.matrixWorld); c.castShadow = m.castShadow; c.receiveShadow = true; s.add(c); }
    const l = (this.proxySun = new THREE.DirectionalLight()); l.castShadow = true; l.shadow.autoUpdate = false; l.shadow.mapSize.set(2048, 2048); // 影は焼き込みの始めに 1 度だけ描く
    Object.assign(l.shadow.camera, { left: -70, right: 70, top: 70, bottom: -70, near: 1, far: 420 }); l.shadow.normalBias = 0.12; l.target.position.set(-4, 4, -20); s.add(l, l.target);
    // 海は環境撮影にだけ写す (プローブの小さな面には重すぎる)
    const sea = new THREE.Mesh(ocean.geometry, ocean.material); sea.frustumCulled = false; sea.layers.set(1); s.add(sea);
    if (!this.quality.probes) return;
    const g = (this.grid = new LightProbeGrid(66, 15, 92, ...this.quality.probes)); g.position.set(-3, 7.0, -27); g.updateBoundingBox(); this.scene.add(g);
    box.min.value.copy(g.boundingBox.min); box.max.value.copy(g.boundingBox.max);
    this.total = g.resolution.x * g.resolution.y * g.resolution.z;
  }
  requestEnv() { if (this.face < 0) this.face = 0; else this.again = true; }
  requestProbes() { if (this.grid) { this.cursor = 0; this.pass = 0; } }
  _captureFace(i) {
    const r = this.renderer, prev = r.getRenderTarget(), tm = r.toneMapping; const c = this.cube; if (c.coordinateSystem !== r.coordinateSystem) { c.coordinateSystem = r.coordinateSystem; c.updateCoordinateSystem(); } c.updateMatrixWorld();
    r.toneMapping = THREE.NoToneMapping; this.sky.capture.value = 1; 
    this._sunlight(); this.proxy.environmentIntensity = i < 6 ? 0 : 1; r.setRenderTarget(this.cubeRT, i % 6); r.render(this.proxy, c.children[i % 6]); r.setRenderTarget(prev); this.proxy.environmentIntensity = 1;
    this.sky.capture.value = 0; r.toneMapping = tm;
  }
  /** 軽量シーンの太陽を合わせる。影は光が動いた時だけ描き直す */
  _sunlight() { const l = this.proxySun; l.color.copy(this.lightColor); l.intensity = 1; const p = l.position.x, q = l.position.z; l.position.copy(l.target.position).addScaledVector(this.lightDir, 220); if (Math.abs(p - l.position.x) + Math.abs(q - l.position.z) > 0.5 || this.redraw) { l.shadow.needsUpdate = true; this.redraw = false; } }
  /** 必要なシェーダーだけを発注する空回し */
  dryRun() { this._finishEnv(true); this._finishEnv(false); this._captureFace(6); // 環境マップの有無でシェーダーが変わるので、先に空の環境を付ける
    if (this.grid) { this.cursor = 0; this.pass = 0; this.grid.bake(this.renderer, this.proxy, { cubemapSize: this.quality.probeFace, near: 0.15, far: 45000, start: 0, count: 1, pass: 0 }); this.grid.bake(this.renderer, this.proxy, { cubemapSize: this.quality.probeFace, near: 0.15, far: 45000, start: 0, count: 1, pass: 1 }); this.cursor = -1; } this.redraw = true; }
  /**
   * 撮影は 2 周する。1 周目は空と直射だけで照らした街を撮り、2 周目はその光で照らし直して撮る。
   * 前回の映り込みを使い回すと、昼から夜へ移った時に昼の明るさが何回分も残ってしまう。
   */
  _finishEnv(first) {
    if (first) { this.proxyRT = this.pmrem.fromCubemap(this.cubeRT.texture, this.proxyRT); this.proxy.environment = this.proxyRT.texture; }
    else { this.envRT = this.pmrem.fromCubemap(this.cubeRT.texture, this.envRT); this.scene.environment = this.envRT.texture; }
  }
  /** 0〜5 = 1 周目の 6 面、6 = 仕上げ、7〜12 = 2 周目、13 = 仕上げ */
  _envStep(n) { if (n === 6) this._finishEnv(true); else if (n === 13) this._finishEnv(false); else this._captureFace(n < 6 ? n : n - 1); }
  primeEnv() { for (let n = 0; n < 14; n++) this._envStep(n); this.face = -1; }
  _bake(n) {
    const count = Math.min(n, this.total - this.cursor); this._sunlight();
    this.sky.capture.value = 1; this.grid.bake(this.renderer, this.proxy, { cubemapSize: this.quality.probeFace, near: 0.15, far: 45000, start: this.cursor, count, pass: this.pass }); this.sky.capture.value = 0;
    this.cursor += count; if (this.cursor >= this.total) { box.on.value = 1; if (this.pass < 1) { this.pass++; this.cursor = 0; } else this.cursor = -1; }
  }
  primeProbes() { if (!this.grid) return; this.cursor = 0; this.pass = 0; while (this.cursor >= 0) this._bake(this.total); }
  /** 進み具合を知らせながら焼く (起動時) */
  async primeProbesAsync(report) { if (!this.grid) return; this.cursor = 0; this.pass = 0; while (this.cursor >= 0) { this._bake(Math.ceil(this.total / 5)); await report((this.pass * this.total + Math.max(0, this.cursor)) / (this.total * 2)); } }
  setLight(dir, color) { this.lightDir = dir; this.lightColor = color; }
  update(frame) {
    if (this.face >= 0) { this._envStep(this.face++); if (this.face > 13) { this.face = this.again ? 0 : -1; this.again = false; } }
    else if (this.cursor >= 0 && frame % 2 === 0) this._bake(8);
  }
  get busy() { return this.face >= 0 || this.cursor >= 0; }
}
