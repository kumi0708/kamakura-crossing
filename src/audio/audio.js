/**
 * 音の風景
 *
 * 波・風・踏切・電車・自動車・鳥と虫・足音を Web Audio だけで合成し、HRTF で空間に置く。
 * 何が鳴るかは作品内時刻 (frame.time / frame.rail) から決まる。単発の音は先読みせず、
 * 「打点の番号が変わった」「継ぎ目を越えた」ことを検出して鳴らすので、停止・スロー・巻き戻しでも画と一致する。
 *
 *   継続音 ─┐                         ┌→ 残響 ─┐
 *   単発音 ─┴→ PannerNode → 群ごとの音量 ┴→ 時間の速さによる減衰 → 圧縮 → 音量 → 頭打ち → 出力
 *   足音 ───────────────────────────────────────→ 圧縮 (時間を止めても歩けるので減衰しない)
 */
import { U } from '../core/context.js';
import { RUNS } from '../rail/schedule.js';
import { JOINT_SPACING } from '../rail/track.js';
import { railZ, shoreZ, seawallZ, TRACK_LIMIT, UTILITY_POLES } from '../world/layout.js';
import * as syn from './synth.js';

const SOUND = 343, BELL_PERIOD = 60 / 130, JOINT = JOINT_SPACING, JOINT_X0 = 5;   // 継ぎ目は x = 5 + 10k (線路の描画と同じ)
const BOGIES = [9.3, 0, -9.3], HALF_BASE = 0.825;                          // 連接 2 両: 台車 3・輪軸 6
const AXLES = BOGIES.flatMap((b, i) => [{ x: b + HALF_BASE, bogie: i }, { x: b - HALF_BASE, bogie: i }]);
const WAVE_PERIOD = 7.4;                                                   // 汀の描画 (ocean/shore.js) と同じ砕波周期
const CAR_VOICES = 6, GROUPS = ['wave', 'wind', 'bell', 'train', 'cars', 'nature', 'steps'];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), fract = (v) => v - Math.floor(v), lerp = (a, b, t) => a + (b - a) * t;
const sm = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const hash = (n) => fract(Math.sin(n * 127.1 + 311.7) * 43758.5453);

// 画面の波と同じ乱れを使い、寄せる瞬間を音と絵で揃える (materials/noise.js の hash21 / vnoise と同じ式)
const hash21 = (x, y) => { let a = fract(x * 0.1031), b = fract(y * 0.1031), c = a; const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33); a += d; b += d; c += d; return fract((a + b) * c); };
const vnoise = (x, y) => { const i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j, u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g); return lerp(lerp(hash21(i, j), hash21(i + 1, j), u), lerp(hash21(i, j + 1), hash21(i + 1, j + 1), u), v); };
const swashPhase = (x, time) => time / WAVE_PERIOD + vnoise(x * 0.021, 3.3) * 0.9 + vnoise(x * 0.068, 9.1) * 0.32 + 0.36;

/** 列車ごとの駅での出来事 (運動から逆算) */
const STATION_EVENTS = Object.fromEntries(RUNS.map(({ id, motion }) => {
  let a = null, b = null; const H = 0.02;
  for (let t = motion.t0; t <= motion.t1; t += H) { const v = motion.at(t)?.v ?? 1; if (v < 1e-3) { a ??= t; b = t; } }
  return [id, a === null ? [] : [[a - 5.2, 'airShort'], [a - 0.9, 'air'], [a + 1.05, 'doorOpen'], [b - 3.65, 'doorClose'], [b - 0.95, 'horn'], [b + 0.05, 'airShort']]];
}));

const CAR_TONE = { sedan: { f: 1, g: 1 }, wagon: { f: 0.94, g: 1.05 }, truck: { f: 1.36, g: 1.25 }, bus: { f: 0.62, g: 1.9 } };

export class SoundScape {
  constructor(camera) {
    this.camera = camera; this.ctx = null; this.ready = false; this.volume = 0.8; this.muted = false; this._stepN = 0;
    /** 検証用: 鳴らした単発音の数 */
    this.counts = { bell: 0, clack: 0, step: 0, kite: 0, gull: 0, chirp: 0, station: 0 };
  }

  /** ユーザー操作の後に呼ぶ。context は検証用 (OfflineAudioContext を差し込める) */
  async start(context = null) {
    if (this.ctx) { if (this.ctx.state === 'suspended' && !this.muted) await this.ctx.resume?.(); return; }
    const AC = globalThis.AudioContext ?? globalThis.webkitAudioContext; if (!context && !AC) return;
    const ctx = (this.ctx = context ?? new AC({ latencyHint: 'interactive' })); this.offline = !!context;
    if (!this.offline) ctx.resume?.().catch(() => {});
    await this._makeBuffers(); this._makeMaster(); this._makeAmbience(); this._makeBell(); this._makeTrain(); this._makeCars();
    this.ready = true;
    if (!this.offline && typeof document !== 'undefined') { this._vis = () => { if (document.hidden) ctx.suspend(); else if (!this.muted) ctx.resume(); }; document.addEventListener('visibilitychange', this._vis); }
  }

  // ───────────────────────── 素材と配線 ─────────────────────────
  async _makeBuffers() {
    const sr = this.ctx.sampleRate, B = (this.buf = {}), put = (n, ...ch) => { const b = this.ctx.createBuffer(ch.length, ch[0].length, sr); ch.forEach((c, i) => b.copyToChannel(c, i)); return (B[n] = b); };
    const list = [
      () => put('white', syn.noise(sr, 9.1, 'white', 1)), () => put('pink', syn.noise(sr, 11.3, 'pink', 2)), () => put('brown', syn.noise(sr, 13.7, 'brown', 3)), () => put('fizz', syn.fizz(sr, 7.7, 4)),
      () => { const x = syn.bell(sr); put('bell', x); const q = x.slice(0, Math.round(BELL_PERIOD * sr)), n = q.length; for (let i = 0; i < 960; i++) q[n - 1 - i] *= i / 960; put('bellRev', q.reverse()); },   // 逆再生用は 1 打の間隔ちょうど。終端が打点に重なる
      () => { for (let k = 0; k < 4; k++) put(`clack${k}`, syn.clack(sr, k)); },
      () => { put('air', syn.airHiss(sr, 1.3, 0)); put('airShort', syn.airHiss(sr, 0.55, 1)); put('doorOpen', syn.door(sr, false)); put('doorClose', syn.door(sr, true)); put('horn', syn.horn(sr)); put('comp', syn.compressor(sr)); },
      () => { for (const s of syn.SURFACES) for (let k = 0; k < 3; k++) put(`step-${s}${k}`, syn.step(sr, s, k)); },
      () => { for (let k = 0; k < 3; k++) { put(`kite${k}`, syn.kite(sr, k)); put(`gull${k}`, syn.gull(sr, k)); put(`chirp${k}`, syn.chirp(sr, k)); } },
      () => { put('insect0', syn.insect(sr, 0)); put('insect1', syn.insect(sr, 1)); put('ir', syn.impulse(sr, 0), syn.impulse(sr, 1)); },
    ];
    // 描画を止めないよう、1 種類ごとに処理を返す
    for (const f of list) { f(); if (!this.offline) await new Promise((r) => setTimeout(r, 0)); }
  }
  _gain(v, to) { const g = this.ctx.createGain(); g.gain.value = v; g._v = v; if (to) g.connect(to); return g; }
  _filter(type, f, q, to) { const b = this.ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; if (to) b.connect(to); return b; }
  _loop(name, to, offset = 0, rate = 1) { const s = this.ctx.createBufferSource(); s.buffer = this.buf[name]; s.loop = true; s.playbackRate.value = rate; s.connect(to); s.start(0, (offset * s.buffer.duration) % s.buffer.duration); return s; }
  _osc(wave, f, to) { const o = this.ctx.createOscillator(); if (typeof wave === 'string') o.type = wave; else o.setPeriodicWave(wave); o.frequency.value = f; o.connect(to); o.start(); return o; }
  _panner(to, ref, roll, max = 2000) { const p = this.ctx.createPanner(); p.panningModel = 'HRTF'; p.distanceModel = 'inverse'; p.refDistance = ref; p.rolloffFactor = roll; p.maxDistance = max; p.connect(to); return p; }
  _place(p, x, y, z) { if (p.positionX) { p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z; } else p.setPosition(x, y, z); }
  /** 変化があったときだけ滑らかに寄せる (自動化イベントを溜めない) */
  _to(param, v, tau = 0.05) { const o = param._t; if (o !== undefined && Math.abs(v - o) <= Math.abs(o) * 0.004 + 1e-6) return; param._t = v; param.setTargetAtTime(v, this.ctx.currentTime, tau); }

  _makeMaster() {
    const c = this.ctx, comp = (this.comp = c.createDynamicsCompressor()); comp.threshold.value = -20; comp.knee.value = 14; comp.ratio.value = 2.6; comp.attack.value = 0.012; comp.release.value = 0.28;
    const lim = c.createDynamicsCompressor(); lim.threshold.value = -5; lim.knee.value = 3; lim.ratio.value = 20; lim.attack.value = 0.002; lim.release.value = 0.12;
    this.out = this._gain(this._level(), null); this.an = { master: c.createAnalyser() }; this.an.master.fftSize = 1024;
    // 圧縮器は自動で持ち上げるので、最後に余裕を取って歪みを防ぐ
    this.trim = this._gain(0.7, this.an.master); this.an.master.connect(c.destination);
    const hp = this._filter('highpass', 26, 0.7, comp); comp.connect(this.out); this.out.connect(lim); lim.connect(this.trim); this.pre = hp;
    this.world = this._gain(0, hp);
    const conv = c.createConvolver(); conv.normalize = false; conv.buffer = this.buf.ir; this.wet = this._gain(0.5, this.world); conv.connect(this.wet); this.send = this._gain(1, conv);
    this.g = {}; const wet = { wave: 0, wind: 0, bell: 0.2, train: 0.17, cars: 0.08, nature: 0.24, steps: 0.06 };
    for (const n of GROUPS) { const g = (this.g[n] = this._gain(1, n === 'steps' ? hp : this.world)); const a = (this.an[n] = c.createAnalyser()); a.fftSize = 512; g.connect(a); if (wet[n]) g.connect(this._gain(wet[n], this.send)); }
    this._tmp = new Float32Array(1024);
  }

  _makeAmbience() {
    const g = this.g;
    // 波: 汀に沿って 4 点。それぞれ うねり / 砕け / 泡 / 引き波
    this.waves = [-78, -20, 26, 96].map((dx, i) => {
      const pan = this._panner(g.wave, 16, 0.72), lp = this._filter('lowpass', 9000, 0.4, pan), v = { dx, pan, lp };
      v.swell = this._gain(0, lp); v.swellF = this._filter('lowpass', 150, 0.6, v.swell); v.s0 = this._loop('brown', v.swellF, i * 0.23, 0.9 + i * 0.05);
      v.crash = this._gain(0, lp); v.crashF = this._filter('bandpass', 700, 0.42, v.crash); v.s1 = this._loop('pink', v.crashF, i * 0.29, 1 + i * 0.03);
      v.wash = this._gain(0, lp); v.washF = this._filter('highpass', 2300, 0.5, v.wash); v.s2 = this._loop('white', v.washF, i * 0.31, 1 - i * 0.04);
      v.drag = this._gain(0, lp); v.s3 = this._loop('fizz', v.drag, i * 0.27, 0.92 + i * 0.06);
      return v;
    });
    // 海風: 左右で無相関の帯域雑音 + 突風の笛鳴り + 草木のざわめき
    const pan = (v) => { const p = this.ctx.createStereoPanner?.(); if (!p) return g.wind; p.pan.value = v; p.connect(g.wind); return p; };
    this.wind = [-0.75, 0.75].map((s, i) => { const o = pan(s), a = this._gain(0, o), f = this._filter('bandpass', 300, 0.45, a), b = this._gain(0, o), h = this._filter('bandpass', 760, 7, b), l = this._gain(0, o), k = this._filter('bandpass', 4300 + i * 500, 0.5, l); return { a, f, b, h, l, k, src: this._loop('pink', f, i * 0.47), s2: this._loop('pink', h, 0.2 + i * 0.4), s3: this._loop('white', k, 0.1 + i * 0.5) }; });
    // 電線の唸り: 風で起きる細い音と、変圧器の 100Hz をごく弱く
    const pole = UTILITY_POLES[0], wp = this._panner(g.wind, 5, 1.3); this._place(wp, pole.x, pole.h - 1.2, pole.z);
    this.wire = { hum: this._gain(0.0, wp), aeo: this._gain(0, wp) }; this.wire.o = this._osc('triangle', 100, this.wire.hum); this.wire.f = this._filter('bandpass', 410, 26, this.wire.aeo); this.wire.s = this._loop('pink', this.wire.f, 0.6);
    // 夜の虫
    this.insects = [[-10.5, 2.6, -25, 0], [8.5, 6, -21, 1], [-13, 3, -9, 0]].map(([x, y, z, k], i) => { const p = this._panner(g.nature, 11, 1.0); this._place(p, x, y, z); const a = this._gain(0, p); return { a, s: this._loop(`insect${k}`, a, i * 0.37, [1, 1, 0.93][i]), r: [1, 1, 0.93][i] }; });
  }

  _makeBell() {
    // 坂側と国道側の警報柱。2 つの鐘はわずかに音程と時刻がずれる
    this.bells = [[5.3, 3.0, -3.3, 1, 0], [-5.5, 3.0, 3.4, 1.011, 0.017]].map(([x, y, z, r, d]) => { const p = this._panner(this.g.bell, 6.5, 1.0); this._place(p, x, y, z); const lp = this._filter('lowpass', 8000, 0.5, p); return { x, y, z, r, d, p, lp, in: this._gain(1, lp) }; });
  }

  _makeTrain() {
    const c = this.ctx, bus = this.g.train, T = (this.train = { on: false });
    // 吊り掛け式風: 歯車のかみ合い音とその半分の唸りを含む波形。2 台の電動機をわずかにずらして唸らせる
    const amp = [0, 0.55, 1, 0.5, 0.42, 0.16, 0.24, 0.1, 0.12, 0.05, 0.07, 0.03, 0.04], wave = c.createPeriodicWave(new Float32Array(amp.length), new Float32Array(amp));
    T.bogies = BOGIES.map((dx, i) => {
      const pan = this._panner(bus, 7.5, 1.05), lp = this._filter('lowpass', 7000, 0.4, pan), b = { dx, pan, lp, hit: this._gain(1, lp) };
      b.roll = this._gain(0, lp); b.rollF = this._filter('bandpass', 520, 0.55, b.roll); b.s0 = this._loop('pink', b.rollF, i * 0.33);
      b.low = this._gain(0, lp); b.lowF = this._filter('lowpass', 115, 0.8, b.low); b.s1 = this._loop('brown', b.lowF, i * 0.29);
      if (i !== 1) {
        b.motor = this._gain(0, lp); b.motorF = this._filter('lowpass', 1100, 0.7, b.motor); const am = this._gain(0.8, b.motorF);
        b.o1 = this._osc(wave, 20, am); b.o2 = this._osc(wave, 20, am); b.beat = this._gain(0.2, am.gain); b.lfo = this._osc('sine', 3, b.beat); b.tune = i ? 1.013 : 1;
      } else {
        b.squeal = this._gain(0, lp); const f1 = this._filter('bandpass', 2310, 34, b.squeal), f2 = this._filter('bandpass', 3270, 40, b.squeal); b.sq = [f1, f2]; b.s2 = this._loop('white', f1, 0.4); b.s2.connect(f2);
        b.comp = this._gain(0, lp); b.s3 = this._loop('comp', b.comp);
      }
      return b;
    });
  }

  _makeCars() {
    const c = this.ctx, wave = c.createPeriodicWave(new Float32Array(10), new Float32Array([0, 1, 0.62, 0.34, 0.4, 0.2, 0.12, 0.1, 0.06, 0.04]));
    this.cars = Array.from({ length: CAR_VOICES }, (_, i) => {
      const pan = this._panner(this.g.cars, 5, 1.15), lp = this._filter('lowpass', 8000, 0.4, pan), fade = this._gain(0, lp), v = { id: -1, free: 0, pan, lp, fade };
      v.tire = this._gain(0, fade); v.tireF = this._filter('bandpass', 880, 0.55, v.tire); v.s = this._loop('pink', v.tireF, i * 0.19);
      v.eng = this._gain(0, fade); v.engF = this._filter('lowpass', 340, 0.8, v.eng); v.o = this._osc(wave, 30, v.engF);
      return v;
    });
  }

  // ───────────────────────── 毎フレーム ─────────────────────────
  update(frame, info = {}) {
    if (!this.ready || !frame || this.ctx.state === 'closed') return;
    const { rail, time, rate = 1, night = 0 } = frame, camera = frame.camera ?? this.camera; if (!rail || !Number.isFinite(time) || !camera) return;
    const now = this.ctx.currentTime, real = clamp(this._now === undefined ? 1 / 60 : now - this._now, 0, 0.1); this._now = now;
    const speed = Math.abs(rate), sgn = rate < 0 ? -1 : 1;
    // 時間が遅いほど低く小さく、止まれば静かに消える
    const p = (this.pitch = clamp(speed, 0.12, 2.6) ** 0.78);
    this._to(this.world.gain, sm(0.005, 0.2, speed) * (speed > 2 ? clamp(2.6 / speed, 0.35, 1) : 1), 0.07);
    // シークや視点の切り替えで音源が跳ぶときは、一瞬だけ絞ってから置き直す (段差による雑音を防ぐ)
    const P = camera.position, cut = this.L && Math.hypot(P.x - this.L.x, P.y - this.L.y, P.z - this.L.z) > 6, jump = this._time !== undefined && Math.abs(time - this._time) > Math.max(0.6, speed * 0.25);
    if ((cut || jump) && !(now < this._duck)) this._duck = now + 0.05;
    if (now < this._duck) { this._to(this.world.gain, 0, 0.009); this._time = time; this._bellKey = this._bellId(rail.crossing); this.train.prev = null; if (cut) Object.assign(this.L, { x: P.x, y: P.y, z: P.z, vx: 0, vy: 0, vz: 0 }); return; }
    this._listener(camera, real, speed, sgn);
    const L = this.L, dT = this._time === undefined ? 0 : time - this._time, t0 = this._time ?? time; this._time = time;
    const F = { rail, time, t0, dT, step: Math.abs(dT) < 0.6 && speed > 0.02, night, p, sgn, now, real, L, speed };
    this._ambience(F); this._bell(F); this._train(F); this._cars(F, info.cars ?? []); this._birds(F);
    this._to(this.wet.gain, 0.42 + 0.34 * sm(-12, -40, L.z) * sm(24, 14, L.y), 0.4);
  }

  /** 耳の位置と向き。速度は実時間の移動量から求め、作品内の速さへ換算する */
  _listener(cam, dt, speed, sgn) {
    const P = cam.position, L = (this.L ??= { x: P.x, y: P.y, z: P.z, vx: 0, vy: 0, vz: 0 }), dx = P.x - L.x, dy = P.y - L.y, dz = P.z - L.z, d = Math.hypot(dx, dy, dz);
    if (d > 6 || dt < 1e-4) { if (d > 6) L.vx = L.vy = L.vz = 0; }
    else { const k = (1 - Math.exp(-dt * 9)), q = sgn / (dt * Math.max(speed, 0.25)), lim = (v) => clamp(v, -45, 45); L.vx += (lim(dx * q) - L.vx) * k; L.vy += (lim(dy * q) - L.vy) * k; L.vz += (lim(dz * q) - L.vz) * k; }
    L.x = P.x; L.y = P.y; L.z = P.z;
    const f = (this._f ??= P.clone()).set(0, 0, -1).applyQuaternion(cam.quaternion), u = (this._u ??= P.clone()).set(0, 1, 0).applyQuaternion(cam.quaternion), A = this.ctx.listener;
    if (A.positionX) { A.positionX.value = P.x; A.positionY.value = P.y; A.positionZ.value = P.z; A.forwardX.value = f.x; A.forwardY.value = f.y; A.forwardZ.value = f.z; A.upX.value = u.x; A.upY.value = u.y; A.upZ.value = u.z; }
    else { A.setPosition(P.x, P.y, P.z); A.setOrientation(f.x, f.y, f.z, u.x, u.y, u.z); }
  }
  /** 音源との相対速度による音程の比。sgn<0 (巻き戻し) では近づくものが遠ざかって聞こえる */
  _doppler(x, y, z, vx, vz, sgn = 1) {
    const L = this.L, dx = L.x - x, dy = L.y - y, dz = L.z - z, d = Math.max(0.5, Math.hypot(dx, dy, dz)), vs = (vx * dx + vz * dz) / d, vl = (L.vx * dx + L.vy * dy + L.vz * dz) / d;
    this._d = d; return clamp((SOUND - sgn * vl) / (SOUND - sgn * vs), 0.75, 1.33);
  }
  /** 空気による高音の減衰 */
  _air(d, near = 15000) { return clamp(near / (1 + d / 38), 500, 18000); }

  _ambience({ time, night, p, L }) {
    const wind = clamp(0.5 + 0.27 * Math.sin(time * 0.131) + 0.17 * Math.sin(time * 0.37 + 1.3) + 0.12 * Math.sin(time * 0.83 + 0.4), 0.08, 1), gust = wind * wind;
    for (const v of this.waves) {
      const x = clamp(L.x, -500, 500) + v.dx, z = shoreZ(x) + 4, ph = swashPhase(x, time), id = Math.floor(ph), f = ph - id;
      this._place(v.pan, x, -9.4, z); const d = Math.hypot(L.x - x, L.y + 9.4, L.z - z);
      this._to(v.lp.frequency, clamp(15000 * Math.exp(-d / 95) + 700, 700, 15000), 0.2);
      const size = (n) => 0.45 + 0.75 * vnoise(x * 0.026 + n * 5.7, n * 2.3), h = f > 0.76 ? id + 1 : id;
      // 崩れる → 駆け上がる → 引く。崩れるのは汀に届く直前
      const g = fract(f + 0.24), crash = sm(0, 0.085, g) * Math.exp(-Math.max(0, g - 0.085) * 6.2) * size(h);
      const wash = sm(0.0, 0.1, f) * Math.exp(-Math.max(0, f - 0.12) * 4.6) * size(id) + 0.25 * crash, drag = sm(0.3, 0.52, f) * sm(1.0, 0.72, f) * size(id);
      this._to(v.swell.gain, 0.2 + 0.62 * crash, 0.09); this._to(v.crash.gain, 0.055 + 0.8 * crash, 0.05); this._to(v.crashF.frequency, (420 + 1150 * crash) * p, 0.08);
      this._to(v.wash.gain, 0.012 + 0.14 * wash, 0.07); this._to(v.drag.gain, 0.012 + 0.2 * drag, 0.1);
      this._to(v.s0.playbackRate, 0.95 * p); this._to(v.s1.playbackRate, p); this._to(v.s2.playbackRate, p); this._to(v.s3.playbackRate, p);
    }
    const open = 0.7 + 0.3 * sm(-30, 8, L.z) + 0.35 * sm(12, 60, L.y), leaf = sm(6, -16, L.z) * sm(60, 20, L.y), power = clamp(U.windPower?.value ?? 1, 0.3, 2.5);
    this.wind.forEach((w, i) => {
      const k = clamp(wind + 0.12 * Math.sin(time * 0.61 + i * 2.2), 0, 1);
      this._to(w.a.gain, (0.05 + 0.27 * k * k) * open * power, 0.18); this._to(w.f.frequency, (190 + 330 * k) * p, 0.2);
      this._to(w.b.gain, 0.1 * sm(0.62, 0.98, k) * power, 0.25); this._to(w.h.frequency, (540 + 420 * k) * p, 0.25); this._to(w.l.gain, (0.012 + 0.075 * gust) * leaf * power, 0.2);
      this._to(w.src.playbackRate, p); this._to(w.s2.playbackRate, p); this._to(w.s3.playbackRate, p);
    });
    this._to(this.wire.hum.gain, 0.008, 0.3); this._to(this.wire.o.frequency, 100 * p); this._to(this.wire.aeo.gain, 0.35 * sm(0.45, 0.95, wind), 0.4); this._to(this.wire.f.frequency, (360 + 130 * wind) * p, 0.4);
    const n = sm(0.5, 0.95, night); this.insects.forEach((q, i) => { this._to(q.a.gain, n * [0.26, 0.11, 0.2][i] * (0.75 + 0.25 * Math.sin(time * 0.21 + i * 2)), 0.5); this._to(q.s.playbackRate, q.r * p); });
  }

  _bellId(c) { return c.bell ? `${c.closure.id}${Math.floor(c.elapsed / BELL_PERIOD)}` : null; }
  /** 1 打ごとに番号を振り、番号が変わったときだけ鳴らす */
  _bell({ rail, p, sgn, now, real, speed, dT }) {
    const c = rail.crossing, key = this._bellId(c), n = Math.floor(c.elapsed / BELL_PERIOD), prev = this._bellKey; this._bellKey = key;
    const quiet = 1 - 0.36 * sm(0.4, 1, c.gateEntry);      // 桿が下りきると音量を落とす
    for (const b of this.bells) { const d = this._doppler(b.x, b.y, b.z, 0, 0, sgn); b.dop = d; this._to(b.lp.frequency, this._air(this._d, 11000), 0.15); this._to(b.in.gain, quiet, 0.3); }
    if (key === null || key === prev || prev === undefined || speed < 0.02 || now - (this._bellAt ?? -1) < 0.05) return;
    // 打点がフレーム間のどこにあったかまで復元し、間隔の揺れをなくす (遅れは常に 1 フレーム)
    const into = sgn > 0 ? c.elapsed - n * BELL_PERIOD : (n + 1) * BELL_PERIOD - c.elapsed, back = Math.abs(dT) > 1e-6 && Math.abs(dT) < 0.6 ? clamp((into / Math.abs(dT)) * real, 0, real) : real;
    this._bellAt = now; this.counts.bell++;
    for (const b of this.bells) this._shot(sgn > 0 ? 'bell' : 'bellRev', b.in, { gain: 0.62, rate: p * b.r * b.dop, at: now + real - back + b.d, offset: sgn < 0 && prev === null ? clamp(into, 0, BELL_PERIOD * 0.9) : 0 });
  }

  /** 単発音。鳴り終えたら配線を外す */
  _shot(name, to, { gain = 1, rate = 1, at = 0, pan = null, offset = 0 } = {}) {
    const s = this.ctx.createBufferSource(), g = this.ctx.createGain(); s.buffer = this.buf[name]; s.playbackRate.value = clamp(rate, 0.08, 4); g.gain.value = gain; s.connect(g);
    let q = g; if (pan !== null && this.ctx.createStereoPanner) { q = this.ctx.createStereoPanner(); q.pan.value = pan; g.connect(q); } q.connect(to);
    s.onended = () => { s.disconnect(); g.disconnect(); if (q !== g) q.disconnect(); }; s.start(Math.max(at, this.ctx.currentTime), offset); return s;
  }

  _train({ rail, time, p, sgn, now, real, step }) {
    const T = this.train, m = rail.train;
    if (!m) { if (T.on) { T.on = false; for (const b of T.bogies) for (const k of ['roll', 'low', 'motor', 'squeal', 'comp']) if (b[k]) this._to(b[k].gain, 0, 0.12); } T.prev = null; return; }
    T.on = true; const v = m.v, k = v / 9.6, vx = v * m.dir, load = m.a > 0.01 ? 1 : m.a < -0.01 ? 0.5 : 0.4, move = sm(0.05, 1.4, v), edge = sm(TRACK_LIMIT + 2, TRACK_LIMIT - 40, Math.abs(m.s));
    T.load = T.load === undefined ? load : T.load + (load - T.load) * (1 - Math.exp(-real * 3.2));
    for (const b of T.bogies) {
      const x = m.s + b.dx, z = railZ(x), dop = this._doppler(x, 0.9, z, vx, 0, sgn), pd = p * dop; b.dop = dop; b.d = this._d;
      this._place(b.pan, x, 0.9, z); this._to(b.lp.frequency, this._air(this._d, 13000), 0.1);
      this._to(b.roll.gain, 1.15 * k ** 1.25 * edge, 0.09); this._to(b.rollF.frequency, (360 + 58 * v) * pd, 0.08); this._to(b.s0.playbackRate, (0.72 + 0.32 * k) * pd);
      this._to(b.low.gain, 0.72 * k * edge, 0.1); this._to(b.s1.playbackRate, pd);
      if (b.motor) {
        const f = (4 + 16.4 * v) * pd * b.tune;      // 9.6m/s で基音 約 160Hz、かみ合い音 約 320Hz
        this._to(b.o1.frequency, f, 0.04); this._to(b.o2.frequency, f * 1.009, 0.04); this._to(b.lfo.frequency, (0.8 + 0.72 * v) * p, 0.1);
        this._to(b.motorF.frequency, (320 + 135 * v * (0.6 + 0.4 * T.load)) * pd, 0.1); this._to(b.motor.gain, move * (0.12 + 0.2 * T.load) * (0.55 + 0.45 * k) * edge, 0.12);
      } else {
        const sq = m.a < -0.01 ? sm(4.2, 2.2, v) * sm(0.03, 0.5, v) : 0, wob = 1 + 0.012 * Math.sin(time * 9.1) + 0.007 * Math.sin(time * 23);
        this._to(b.squeal.gain, 1.5 * sq * (0.65 + 0.35 * Math.sin(time * 5.3) ** 2), 0.05); this._to(b.sq[0].frequency, 2310 * pd * wob, 0.03); this._to(b.sq[1].frequency, 3270 * pd * wob, 0.03);
        this._to(b.comp.gain, v < 0.01 ? 0.2 : 0, 0.35); this._to(b.s3.playbackRate, pd);
      }
    }
    const q = T.prev; T.prev = { id: m.id, s: m.s, time: m.time };
    if (!q || q.id !== m.id || !step || Math.abs(m.s - q.s) > 4) return;
    // 継ぎ目: 輪軸ごとに越えた瞬間を数える → 台車の軸距ぶん空いて「タタン」になる
    // 台車間 9.3m と継ぎ目 10m が近く、3 台車がほぼ同時に踏む。最寄りの台車を立てて「タタン、タタン」と聞かせる
    const dMin = Math.min(...T.bogies.map((b) => b.d));
    AXLES.forEach((a, i) => {
      const x0 = q.s + a.x, x1 = m.s + a.x, j0 = Math.floor((x0 - JOINT_X0) / JOINT), j1 = Math.floor((x1 - JOINT_X0) / JOINT); if (j0 === j1) return;
      const xj = JOINT_X0 + Math.max(j0, j1) * JOINT, u = clamp((xj - x0) / (x1 - x0 || 1), 0, 1), h = hash(xj * 3.1 + i), lead = i % 2 === (vx > 0 ? 0 : 1) ? 1 : 0.8;
      this.counts.clack++; this._shot(`clack${(i + Math.abs(j1)) % 4}`, T.bogies[a.bogie].hit, { gain: (0.2 + 0.62 * k) * lead * (0.24 + 0.76 * Math.exp((dMin - T.bogies[a.bogie].d) / 3)) * (0.82 + 0.36 * h) * edge, rate: p * T.bogies[a.bogie].dop * (0.95 + 0.1 * h), at: now + u * real });
    });
    // 駅での出来事
    for (const [t, name] of STATION_EVENTS[m.id]) if ((q.time < t && m.time >= t) || (q.time > t && m.time <= t)) { this.counts.station++; this._shot(name, T.bogies[1].hit, { gain: { air: 0.55, airShort: 0.3, doorOpen: 0.6, doorClose: 0.7, horn: 0.75 }[name], rate: p * T.bogies[1].dop, at: now }); }
  }

  /** 近い 6 台だけに声を割り当てる。乗り換えは一度絞ってから行い、雑音を出さない */
  _cars({ p, sgn, now, L }, list) {
    const near = []; for (const c of list) { const d = Math.hypot(c.x - L.x, c.y - L.y, c.z - L.z); if (d < 190) near.push([d, c]); }
    near.sort((a, b) => a[0] - b[0]); near.length = Math.min(near.length, CAR_VOICES);
    const want = new Map(near.map(([, c]) => [c.id ?? c, c])), taken = new Set();
    for (const v of this.cars) { if (v.id !== -1 && !want.has(v.id)) { v.id = -1; v.free = now + 0.12; this._to(v.fade.gain, 0, 0.03); } else if (v.id !== -1) taken.add(v.id); }
    for (const [id] of want) { if (taken.has(id)) continue; const v = this.cars.find((q) => q.id === -1 && now >= q.free); if (v) v.id = id; }
    for (const v of this.cars) {
      const c = want.get(v.id); if (v.id === -1 || !c) continue;
      const s = c.speed ?? Math.abs(c.vx), k = s / 10.75, tone = CAR_TONE[c.type] ?? CAR_TONE.sedan, dop = this._doppler(c.x, c.y, c.z, c.vx, c.vz ?? 0, sgn) * p, a = Math.max(0, c.accel ?? 0);
      this._place(v.pan, c.x, c.y, c.z); this._to(v.fade.gain, sm(190, 130, this._d), 0.12); this._to(v.lp.frequency, this._air(this._d, 12000), 0.1);
      this._to(v.tire.gain, 0.6 * k ** 1.5 * (tone.g > 1.5 ? 1.25 : 1), 0.08); this._to(v.tireF.frequency, (620 + 430 * k) * dop, 0.05); this._to(v.s.playbackRate, (0.75 + 0.25 * k) * dop, 0.05);
      this._to(v.o.frequency, (24 + 38 * k + 9 * a) * tone.f * dop, 0.07); this._to(v.engF.frequency, (190 + 210 * k + 120 * a) * dop, 0.08); this._to(v.eng.gain, (0.05 + 0.035 * k + 0.03 * a) * tone.g, 0.1);
    }
  }

  /** 鳥: 時刻を区切った枠ごとに、鳴くか・いつ・どこでを乱数で決める (時刻の純粋関数) */
  _birds({ time, t0, dT, step, night, p, sgn, now, L }) {
    if (!step || dT === 0) return;
    const sun = U.sunDir?.value?.y ?? 0.6, day = 1 - sm(0.12, 0.45, night), low = sm(-0.1, 0.03, sun) * sm(0.5, 0.26, sun);
    const slot = (len, salt, prob, fire) => { const i = Math.floor(time / len), at = (i + 0.1 + 0.8 * hash(i * 1.37 + salt)) * len; if (((t0 < at && time >= at) || (t0 > at && time <= at)) && hash(i * 2.71 + salt * 3) < prob) fire(hash(i * 4.13 + salt), hash(i * 5.77 + salt), i); };
    const cry = (name, k, x, y, z, ref, gain, rate = 1) => { const dop = this._doppler(x, y, z, 0, 0, sgn), q = this._panner(this.g.nature, ref, 0.9); this._place(q, x, y, z); const s = this._shot(`${name}${k}`, q, { gain, rate: rate * p * dop, at: now }), old = s.onended; s.onended = () => { old(); q.disconnect(); }; this.counts[name]++; };
    const kite = (r, u, i) => { const a = time * 0.06 + u * 6.28; cry('kite', i % 3, -25 + 55 * Math.cos(a), 38 + 22 * r, -14 + 40 * Math.sin(a), 20, 0.12, 0.95 + 0.1 * r); };
    slot(21, 1.3, 0.72 * day, kite); slot(47, 8.1, 0.5 * day, kite);
    slot(15, 3.9, 0.55 * day, (r, u, i) => { const x = L.x + (u - 0.5) * 130; cry('gull', i % 3, x, -2 + 12 * r, seawallZ(x) + 22 + 45 * r, 14, 0.2, 0.92 + 0.16 * r); });
    for (const [len, salt] of [[2.9, 5.5], [4.7, 6.7]]) slot(len, salt, (0.75 * low + 0.1) * day, (r, u, i) => cry('chirp', i % 3, clamp(L.x, -60, 90) + (u < 0.5 ? -1 : 1) * (7 + 14 * r), Math.max(3, L.y + 3 + 4 * r), Math.min(-9, L.z - 6 + 18 * (r - 0.5)), 7, 0.16, 0.92 + 0.2 * r));
  }

  // ───────────────────────── 外から触るもの ─────────────────────────
  /** 足音。surface: asphalt / concrete / sand / ballast / wood */
  footstep(surface = 'asphalt', strength = 0.6) {
    if (!this.ready) return; const n = this._stepN++, s = syn.SURFACES.includes(surface) ? surface : 'asphalt', h = hash(n + 0.5);
    this.counts.step++; this._shot(`step-${s}${Math.floor(h * 2.999)}`, this.g.steps, { gain: clamp(strength, 0, 1) * { asphalt: 0.36, concrete: 0.37, sand: 0.26, ballast: 0.28, wood: 0.38 }[s] * (0.85 + 0.3 * hash(n * 1.7)), rate: 0.93 + 0.14 * hash(n * 2.3), pan: n % 2 ? 0.13 : -0.13 });
  }
  _level() { return this.muted ? 0 : this.volume ** 1.5 * 1.4; }
  setVolume(v) { this.volume = clamp(+v || 0, 0, 1); if (this.ready) this._to(this.out.gain, this._level(), 0.06); }
  setMuted(on) {
    this.muted = !!on; if (!this.ready) return; this._to(this.out.gain, this._level(), 0.08); clearTimeout(this._sleep);
    if (this.offline) return;
    if (this.muted) this._sleep = setTimeout(() => { if (this.muted) this.ctx.suspend(); }, 500); else this.ctx.resume();
  }
  /** 群ごとの現在の実効値 (0..1)。画面の音量計や検証に使う */
  get levels() {
    const o = {}; for (const n of ['master', ...GROUPS]) { const a = this.an?.[n]; if (!a) { o[n] = 0; continue; } const b = this._tmp.subarray(0, a.fftSize); a.getFloatTimeDomainData(b); let s = 0; for (const v of b) s += v * v; o[n] = Math.sqrt(s / b.length); }
    return o;
  }
  dispose() { this.ready = false; if (this._vis) document.removeEventListener('visibilitychange', this._vis); clearTimeout(this._sleep); if (!this.offline) this.ctx?.close(); this.ctx = null; }
}
