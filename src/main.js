import * as THREE from 'three/webgpu';
import { positionWorld, positionWorldDirection, cameraPosition, length, exp, float, fog, max, pow, Fn, vec4 } from 'three/tsl';
import { U } from './core/context.js';
import { QUALITY, detectQuality } from './core/quality.js';
import { Clock } from './core/clock.js';
import { Pipeline } from './core/pipeline.js';
import { IndirectLight } from './core/gi.js';
import { Warmup } from './core/warmup.js';
import { SoftSunLight, shadowSize } from './core/sunShadow.js';
import { baking } from './materials/bake.js';
import { MaterialLibrary } from './materials/library.js';
import { TimeOfDay, PRESETS } from './sky/timeofday.js';
import { Sky } from './sky/sky.js';
import { Ocean } from './ocean/ocean.js';
import { evaluateRail } from './rail/schedule.js';
import { Director, MODES } from './camera/director.js';
import { UI } from './ui/ui.js';

const Q = new URLSearchParams(location.search);

/** 街を構成するモジュールの読み込み口。画面に出てから取りに行く */
const LOADERS = import.meta.glob(['./world/{terrain,distant,buildings,vegetation,streetFurniture}.js', './rail/{track,catenary,crossing,station,train}.js', './traffic/cars.js', './audio/audio.js']);
/** 組み立てる順番。static は間接光プローブの撮影対象、key は毎フレームの連動に使う名前 */
const MODULES = [
  ['地形と道', './world/terrain.js', { static: true }], ['遠景', './world/distant.js'], ['線路', './rail/track.js'], ['架線', './rail/catenary.js'],
  ['踏切', './rail/crossing.js', { key: 'crossing' }], ['駅', './rail/station.js'], ['家並み', './world/buildings.js', { static: true }], ['草木', './world/vegetation.js'],
  ['電柱と標識', './world/streetFurniture.js'], ['電車', './rail/train.js', { key: 'train' }], ['車', './traffic/cars.js', { key: 'cars' }],
];
const only = Q.get('only')?.split(',');

class App {
  constructor() { this.canvas = document.getElementById('view'); this.uiRoot = document.getElementById('ui'); this.frame = 0; this.real = 0; this.scaleMode = 'auto'; this.scale = 1; this.perf = { fps: 60, ms: 16.7, calls: 0, tris: 0, geoms: 0, tex: 0, res: '', backend: '', quality: '', three: 'r' + THREE.REVISION }; this.soundOn = false; this.presetId = 'noon'; }
  /** 描画装置に積んだ仕事が終わるまで待つ */
  /** 発注した描画が GPU で終わるまで待つ (待たずに積み続けると、WebGL 2 では命令が溜まって固まる) */
  async settle() {
    const b = this.renderer?.backend; if (!b) return; if (b.device) return b.device.queue.onSubmittedWorkDone(); const { gl } = b, mark = gl?.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); if (!mark) return;
    gl.flush(); while (gl.clientWaitSync(mark, 0, 0) === gl.TIMEOUT_EXPIRED) await new Promise((ok) => setTimeout(ok, 4)); gl.deleteSync(mark);
  }
  async progress(p, s) { (this.timing ??= []).push([s, Math.round(performance.now())]); this.load ??= this._loader(); this.load.style.setProperty('--p', p * 100 + '%'); this.load.querySelector('.bar').style.setProperty('--p', p * 100 + '%'); this.load.querySelector('p').textContent = s; return new Promise((r) => setTimeout(r, 0)); }
  _loader() { const d = document.createElement('div'); d.id = 'load'; d.innerHTML = '<h1>潮騒踏切</h1><div class="bar"></div><p role="status"></p>'; document.body.append(d); return d; }

  async init() {
    await this.progress(0.04, '描画装置を準備しています');
    const r = (this.renderer = new THREE.WebGPURenderer({ canvas: this.canvas, antialias: false, powerPreference: 'high-performance', forceWebGL: Q.has('webgl') }));
    await r.init(); r.toneMapping = THREE.NoToneMapping; r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.info.autoReset = false; const warm = (this.warm = new Warmup(r)); if (Q.has('trace')) warm.log = []; baking.defer = true;
    this.perf.backend = r.backend.isWebGPUBackend ? 'WebGPU' : 'WebGL 2';
    const saved = Q.get('q') ?? localStorage.getItem('shiosai.quality'); this.quality = QUALITY[saved] ?? QUALITY[detectQuality(r)];
    this.tod = new TimeOfDay(); this.clock = new Clock(+(Q.get('t') ?? 7));
    const scene = (this.scene = new THREE.Scene()), camera = (this.camera = new THREE.PerspectiveCamera(38, innerWidth / innerHeight, 0.12, 45000));
    await this.progress(0.1, '空と雲を描いています');
    const sky = (this.sky = new Sky(r, this.quality));
    scene.backgroundNode = Fn(() => sky.color(positionWorldDirection))();
    // 大気遠近: 遠い物ほど、その方位の地平線の色へ溶ける
    const d = length(positionWorld.sub(cameraPosition)); scene.fogNode = fog(sky.atmosphere.haze(positionWorld.sub(cameraPosition).normalize()), float(1).sub(exp(d.mul(-0.000135))));
    const sun = (this.sunLight = new SoftSunLight(0xffffff, 1)); sun.castShadow = true; sun.shadow.mapSize.setScalar(shadowSize(r.backend, this.quality.shadow)); sun.shadow.camera.far = this.quality.shadowFar; sun.shadow.normalBias = 0.006; sun.shadow.bias = -0.00012; sun.shadow.radius = 1.25; scene.add(sun);
    this.mats = new MaterialLibrary(r, { size: this.quality.name === 'Low' ? 512 : 1024 });
    const ctx = (this.ctx = { renderer: r, scene, camera, U, mats: this.mats, quality: this.quality, sky });
    this.mods = {}; this.list = []; const colliders = [], statics = [];
    for (const [i, [name, path, opt = {}]] of MODULES.entries()) {
      if ((only && !only.includes(opt.key ?? name)) || !LOADERS[path]) continue;
      await this.progress(0.18 + (0.52 * i) / MODULES.length, `${name}を組み立てています`);
      try {
        const m = await (await LOADERS[path]()).create(ctx); if (!m) continue; if (m.object) scene.add(m.object); if (m.colliders) colliders.push(...m.colliders); this.list.push(m); if (opt.key) this.mods[opt.key] = m;
        if (opt.static) m.object.traverse((o) => { if (o.isMesh && !o.isInstancedMesh && !o.material.transparent) statics.push(o); });
      } catch (e) { console.error(`[${name}] 読み込みに失敗:`, e); this.failed = (this.failed ?? []).concat(name); }
    }
    await this.progress(0.74, '海を満たしています');
    this.ocean = new Ocean(ctx, sky); scene.add(this.ocean.mesh);
    this.director = new Director(camera, this.canvas, colliders, () => this.mods.crossing?.getDynamicColliders?.(this.rail) ?? []);
    this.pipeline = new Pipeline(r, scene, camera, this.quality, sun);
    this.gi = new IndirectLight(r, scene, sky, this.quality); this.gi.buildProxy(statics, this.ocean.mesh);
    if (Q.has('hour')) { this.tod.goto(+Q.get('hour'), { immediate: true }); this.presetId = null; }
    this.applyLight(); this.resize(); this.simulate(0);
    // 1. 空回し: 隠れている物も含めて 1 枚描き、必要なシェーダーを一斉に発注する
    await this.progress(0.74, '光と影の道具をそろえています'); baking.run(false); sky.prime(this.tod); this.gi.dryRun();
    const was = []; scene.traverse((o) => { if (!o.isLight && !(o.visible && !o.frustumCulled)) { was.push([o, o.visible, o.frustumCulled]); o.visible = true; o.frustumCulled = false; } }); this.pipeline.render(0.016, 0); for (const [o, v, f] of was) { o.visible = v; o.frustumCulled = f; }
    // 2. 並列準備を待つ
    await warm.done((k) => this.progress(0.74 + 0.14 * k, '光と影の道具をそろえています'));
    // 3. 本番: 素材の焼き込み → 空 → 映り込み → 照り返し
    await this.progress(0.88, '光を巡らせています'); baking.run(true); this.ocean.field.lastTime = null; sky._v = -1; sky.prime(this.tod); this.simulate(0); this.gi.primeEnv(); await this.settle();
    await this.gi.primeProbesAsync(async (k) => { await this.settle(); await this.progress(0.9 + 0.07 * k, '照り返しを計算しています'); }); this.gi.primeEnv();
    await this.progress(0.97, 'もうすぐ海が見えます'); this.pipeline.exposure.jump(); for (let i = 0; i < 3; i++) this.pipeline.render(0.016, i); await warm.done(); warm.finish();
    this.ui = new UI(this.uiRoot, this); this.ui.sync(); addEventListener('resize', () => this.resize());
    if (Q.has('mode')) this.setMode(Q.get('mode'), true); if (Q.has('clean')) { this.uiRoot.classList.add('off'); }
    document.addEventListener('visibilitychange', () => { this.last = performance.now(); });
    this.last = performance.now(); r.setAnimationLoop(() => this.tick());
    await new Promise((ok) => { const w = () => (this.frame > 6 ? ok() : setTimeout(w, 30)); w(); }); await this.settle(); // 最初の数枚を描き終えてから幕を開ける
    this.load.classList.add('done'); setTimeout(() => this.load.remove(), 1300); this.timing.push(['完了', Math.round(performance.now())]); window.__ready = true;
  }
  applyLight() { const t = this.tod, l = this.sunLight; l.position.copy(t.dir).multiplyScalar(100); l.color.copy(t.lightColor); l.intensity = 1; this.gi?.setLight(t.dir, t.lightColor);
    // 薄明は昼光のホワイトバランスで写したように青く見せる
    const e = t.elevation, k = THREE.MathUtils.smoothstep(-e, 1.6, 5) * (1 - THREE.MathUtils.smoothstep(-e, 9, 15)); if (this.pipeline) { this.pipeline.p.wb.value.setRGB(1 - 0.24 * k, 1 - 0.01 * k, 1 + 0.20 * k); this.pipeline.p.todEv.value = 0.55 * k; } }

  simulate(dt) {
    const sim = this.clock.update(dt), t = this.clock.world; U.time.value = t; this.rail = evaluateRail(this.clock.cycle);
    this.fr = { dt, simDt: sim, time: t, rate: this.clock.rate, rail: this.rail, camera: this.camera, night: this.tod.night };
    for (const m of this.list) m.update?.(this.fr);
    this.ocean.update(t, this.camera);
  }
  tick() {
    if (this.hold) { this.last = performance.now(); return; } // 検証用: 画面を静止させる
    const now = performance.now(), raw = (now - this.last) / 1000, dt = Math.min(0.1, raw); this.last = now; this.real += dt; this.frame++;
    const moving = this.tod.update(dt); if (moving) { this.applyLight(); if (this.frame % 10 === 0) this.gi.requestEnv(); this._settle = true; } else if (this._settle) { this._settle = false; this.gi.requestEnv(); this.gi.requestProbes(); this._again = this.real + 4.5; }
    if (this.real > (this._again ??= this.real + 45)) { this._again = this.real + 45; this.gi.requestEnv(); } // 入れ替わった雲を映り込みへ反映する
    this.renderer.info.reset(); this.simulate(dt); this.sky.update(dt, this.tod, this.clock.world, moving);
    this.director.update(dt, { rail: this.rail, real: this.real }); if (this.director.cut) this.pipeline.exposure.jump();
    this.gi.update(this.frame); this.pipeline.render(dt, this.frame);
    if (this._shot) { this._shot = false; this._export(); }
    if (this.soundOn) this.sound.update(this.fr, { cars: this.mods.cars?.object.userData.cars ?? [], walking: this.director.walking });
    this._adapt(raw); this.ui.update(this.rail, dt, this.perf);
  }
  /** 負荷に応じて内部解像度を上下させる。変更は再確保を伴うので間隔を空ける */
  _adapt(raw) {
    const p = this.perf, i = this.renderer.info; this._ft = (this._ft ?? raw) * 0.94 + raw * 0.06; p.ms = this._ft * 1000; p.fps = 1 / this._ft; p.calls = i.render.drawCalls; p.tris = i.render.triangles; p.geoms = i.memory.geometries; p.tex = i.memory.textures; p.quality = this.quality.name;
    if (this.scaleMode !== 'auto' || this.frame < 240 || this.gi.busy || this.tod.moving || document.hidden) { this._cool = this.real + 2; return; }
    if (this.real < (this._cool ?? 0)) return; const f = p.fps;
    if (f < 50 && this.scale > this.quality.minScale) { this.scale = Math.max(this.quality.minScale, this.scale * Math.max(0.8, Math.sqrt(f / 58))); this._cool = this.real + 2.5; this._up = this.real + 25; this.resize(); }
    else if (f > 58.5 && this.scale < 1 && this.real > (this._up ?? 0)) { this.scale = Math.min(1, this.scale * 1.08); this._cool = this.real + 4; this._up = this.real + 12; this.resize(); }
  }
  setScale(v) { this.scaleMode = v; if (v !== 'auto') this.scale = +v; else this.scale = 1; this.resize(); }
  /** 画面へ出す画素数は保ち、三次元の描画解像度だけを負荷に合わせる */
  resize() { const w = innerWidth, h = innerHeight, d = Math.min(devicePixelRatio, this.quality.maxDpr, Math.sqrt(this.quality.maxPixels / (w * h))), rs = Math.min(1, this.quality.render * this.scale); this.renderer.setPixelRatio(d); this.pipeline?.setRenderScale(rs); this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); this.perf.res = `${Math.round(w * d)}×${Math.round(h * d)} (描画 ${Math.round(rs * 100)}%)`; }

  setMode(id, cut) { const was = this.director.mode; this.director.setMode(id, { cut }); if (id === 'photo' && was !== 'photo') { this._resume = this.clock.playing; this.clock.playing = false; } else if (was === 'photo' && id !== 'photo') { this.clock.playing = this._resume ?? true; this.pipeline.setDof(false); } this.pipeline.p.letterbox.value = id === 'cinema' ? this._bars() : 0; this.dismissTitle(); this.ui.sync(); const m = MODES.find((x) => x.id === id); this.ui.toast((matchMedia('(pointer: coarse)').matches && m.touch) || m.hint); }
  _bars() { const a = innerWidth / innerHeight; return a < 2.0 && a > 1.3 ? (1 - a / 2.2) / 2 : 0; }
  setPreset(id) { const p = PRESETS.find((x) => x.id === id); this.presetId = id; this.tod.goto(p.hour, { clouds: p.clouds }); this.ui.sync(); this.ui.toast(p.label); }
  nextPreset() { const i = PRESETS.findIndex((p) => p.id === this.presetId); this.setPreset(PRESETS[(i + 1) % PRESETS.length].id); }
  setHour(h) { this.presetId = null; this.tod.goto(h, { immediate: true }); this._settle = true; this.applyLight(); this.sky.clouds.urgent = true; }
  togglePlay() { this.clock.toggle(); } toggleSlow() { this.clock.setSpeed(this.clock.speed < 1 ? 1 : 0.25); }
  callTrain() { this.clock.call(); if (this.clock.speed <= 0) this.clock.speed = 1; this.dismissTitle(); this.ui.toast('踏切が鳴ります'); }
  /** 画質変更は構成が大きく変わるため、選択を保存して読み直す */
  setQuality(q) { if (q === this.quality.name) return; localStorage.setItem('shiosai.quality', q); const u = new URL(location); u.searchParams.delete('q'); location.replace(u); }
  dismissTitle() { this.ui.title.classList.add('gone'); }
  async begin() { this.dismissTitle(); await this.toggleSound(true); this.setMode('walk'); }
  async toggleSound(on = !this.soundOn) { try { if (on && !this.sound) { const { SoundScape } = await LOADERS['./audio/audio.js'](); this.sound = new SoundScape(this.camera); await this.sound.start(); this.director.onStep = (s, k) => this.sound.footstep(s, k); } this.sound?.setMuted(!on); this.soundOn = on && !!this.sound; } catch (e) { console.error('音の初期化に失敗:', e); this.ui.toast('音を再生できませんでした'); } }
  /** 検証と撮影用: 任意の位置から見る */
  view(pos, look, fov = 50) { this.director.mode = 'fly'; this.director.blend = 1; this.director.vel.set(0, 0, 0); this.director._place({ pos, look, fov }); this.pipeline.exposure.jump(); }
  fullscreen() { document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.(); }
  savePhoto() { this._shot = true; }
  _export() { this.canvas.toBlob((b) => { if (!b) return; const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = `shiosai-${Date.now()}.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); this.ui.toast('写真を保存しました'); }, 'image/png'); }
}
const app = (window.__app = new App());
app.init().catch((e) => { console.error(e); const s = document.createElement('div'); s.id = 'shield'; s.className = 'on'; s.innerHTML = '<p>この環境では表示を始められませんでした。<br>最新の Chrome・Edge・Safari で、ハードウェアアクセラレーションを有効にしてお試しください。</p>'; document.body.append(s); window.__ready = 'error'; });
