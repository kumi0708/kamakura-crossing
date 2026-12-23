/** カメラ: 歩行 / 自由飛行 / 電車追従 / 定点 / シネマティック / フォト */
import { Vector3, Quaternion, Euler, MathUtils } from 'three/webgpu';
import { groundY, corridorSD, seawallZ, stairsY, STAIRS, VIEWPOINTS, SEA_LEVEL, railZ, roadX, roadY, beachY } from '../world/layout.js';
import { CYCLE } from '../rail/schedule.js';

export const MODES = [
  { id: 'fixed', label: '定点', key: '4', hint: '坂の途中から、踏切と海を待つ' }, { id: 'walk', label: '歩く', key: '1', hint: 'WASD で歩く / Shift で小走り / ドラッグで見回す', touch: '画面の左側をなぞって歩く / 右側で見回す' },
  { id: 'fly', label: '飛ぶ', key: '2', hint: 'WASD と Q・E で自由に飛ぶ / ホイールで速さ', touch: '画面の左側をなぞって飛ぶ / 右側で見回す' }, { id: 'follow', label: '電車', key: '3', hint: '電車を追いかける / ドラッグで回り込む' },
  { id: 'cinema', label: '映画', key: '5', hint: '時間に合わせてカットが変わる' }, { id: 'photo', label: '写真', key: '6', hint: '時を止めて構図を決める / P で保存', touch: '時を止めて構図を決める' },
];
const EYE = 1.62, R = 0.32;
const E = new Euler(0, 0, 0, 'YXZ'), v = new Vector3(), w = new Vector3(), Q = new Quaternion();
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
const ease = (t) => t * t * (3 - 2 * t);

/** 映画モードのカット表 [開始, 終了, 位置A, 位置B, 注視A, 注視B, 画角A, 画角B] — 周期時刻に固定 */
const G = (x, z, h) => [x, groundY(x, z) + h, z];
const SHOTS = [
  [0, 11, G(-22, -96, 2.4), G(-18.6, -82, 2.2), [0, 2, 0], [1, 1, 4], 34, 31],
  [11, 19, G(3.2, -6.4, 1.25), G(2.4, -6.0, 1.35), [5.3, 2.7, -3.3], [5.3, 2.5, -3.3], 38, 33],
  [19, 28, G(-2.8, -13.5, 0.75), G(-2.3, -12.4, 0.85), [1, 1.6, 6], [1, 1.5, 6], 50, 47],
  [28, 36.5, [26, 1.1, 5.0], [22, 1.35, 5.2], [60, 1.9, 0], [44, 1.9, 0], 30, 34],
  [36.5, 47, G(-6.0, -35.5, 1.3), G(-4.6, -29.8, 1.3), [1.3, 2.0, 0], [1.1, 1.9, 4], 40, 40],
  [47, 58, [-96, 3.6, 20.5], [-92, 2.9, 20.2], [-60, 1.6, 2.5], [-128, 1.8, 9.4], 34, 38],
  [58, 74, [-124, 2.6, 13.2], [-131, 2.5, 13.8], [-146, 1.9, 11.6], [-150, 1.9, 12], 44, 40],
  [74, 96, [16, SEA_LEVEL + 2.2, 57], [-8, SEA_LEVEL + 1.7, 55.5], [-60, -8.6, 92], [-120, -8, 96], 46, 50],
  [96, 118, [60, 17, 74], [18, 22, 92], [-8, 1, -8], [-14, 3, -30], 40, 36],
  [118, 140, G(-31.5, -132, 2.1), G(-24.6, -108, 2.1), [-6, 2, -40], [0, 0, 0], 40, 36],
  [140, 158, [-20, 9.5, 24], [-32, 8, 21], [-150, 1, 12], [-160, 1.4, 13], 26, 30],
  [158, 172, G(-28, -14.6, 1.6), G(-18, -11.6, 1.6), [4, 2, 6], [2, 1, 10], 42, 40],
  [172, 186, G(4.2, 7.4, 1.4), G(3.4, 7.8, 1.35), [-3, 2.0, -10], [-7, 5, -34], 46, 44],
  [186, 194.6, [-38, 1.2, 4.6], [-32, 1.4, 4.4], [-90, 1.7, 5], [-52, 1.8, 1.2], 30, 36],
  [194.6, 210, G(-1.8, -9.8, 1.55), G(-1.5, -8.4, 1.6), [1, 1.6, 8], [1.2, 0.2, 14], 46, 42],
  [210, 226, [34, SEA_LEVEL + 1.5, 55], [44, SEA_LEVEL + 1.8, 53.5], [120, -9.6, 78], [150, -9.2, 74], 46, 42],
  [226, 240, [-60, 26, 70], [-36, 21, 58], [-5, 4, -30], [-10, 6, -50], 38, 36],
];

export class Director {
  constructor(camera, dom, colliders, getDynamic) {
    Object.assign(this, { camera, dom, colliders, getDynamic }); this.mode = 'fixed'; this.keys = new Set(); this.vel = new Vector3(); this.look = { x: 0, y: 0 }; this.move = { x: 0, y: 0 };
    this.pos = new Vector3(); this.yaw = 0; this.pitch = 0; this.tYaw = 0; this.tPitch = 0; this.fov = 38; this.tFov = 38; this.bob = 0; this.roll = 0; this.flySpeed = 9; this.orbit = { yaw: 0.65, pitch: 0.12, dist: 15 }; this.blend = 1; this.from = { p: new Vector3(), q: new Quaternion(), f: 40 }; this.groundLift = 0; this.stepPhase = 0; this.onStep = null; this.walking = 0; this.sway = 0; this.shot = -1; this.shake = 0;
    this._place(VIEWPOINTS.hill); this._bind(); this._apply(0);
  }
  _place(vp) { this.pos.set(...vp.pos); v.set(...vp.look).sub(this.pos).normalize(); this.yaw = this.tYaw = Math.atan2(-v.x, -v.z); this.pitch = this.tPitch = Math.asin(v.y); this.fov = this.tFov = vp.fov; this.home = { yaw: this.yaw, pitch: this.pitch }; this.eyeY = this.pos.y; }
  setMode(id, { cut = false } = {}) {
    if (id === this.mode) return; const c = this.camera; this.from.p.copy(c.position); this.from.q.copy(c.quaternion); this.from.f = c.fov; const prev = this.mode; this.mode = id; this.vel.set(0, 0, 0);
    if (id === 'fixed') this._place(VIEWPOINTS.hill);
    if (id === 'walk') { const p = c.position; if (!this._free(p.x, p.z) || Math.abs(p.y - groundY(p.x, p.z) - EYE) > 3) { this._place({ pos: [-9.0, roadY(-47) + EYE, -47], look: [2, 1.7, 0], fov: 50 }); } else this._sync(); this.tFov = 52; }
    if (id === 'fly' || id === 'photo') { this._sync(); if (id === 'fly') this.tFov = 55; }
    this.blend = cut || (id === 'photo') ? 1 : 0; this.shot = -1; if (id === 'cinema' || prev === 'cinema') this.blend = 1;
  }
  _sync() { this.pos.copy(this.camera.position); E.setFromQuaternion(this.camera.quaternion); this.yaw = this.tYaw = E.y; this.pitch = this.tPitch = E.x; this.fov = this.tFov = this.camera.fov; this.eyeY = this.pos.y; }
  teleport(name) { this._place(VIEWPOINTS[name]); this.vel.set(0, 0, 0); }

  _bind() {
    const d = this.dom; let drag = null; const touches = new Map();
    addEventListener('keydown', (e) => { if (e.target.closest?.('input,select,textarea')) return; this.keys.add(e.code); }); addEventListener('keyup', (e) => this.keys.delete(e.code)); addEventListener('blur', () => this.keys.clear());
    const turn = (dx, dy) => { const k = (this.camera.fov / 50) * 0.0031; if (this.mode === 'follow') { this.orbit.yaw -= dx * 0.005; this.orbit.pitch = MathUtils.clamp(this.orbit.pitch + dy * 0.004, -0.12, 1.2); } else { this.tYaw -= dx * k; this.tPitch = MathUtils.clamp(this.tPitch - dy * k, -1.45, 1.45); if (this.mode === 'fixed') { this.tYaw = MathUtils.clamp(this.tYaw, this.home.yaw - 0.7, this.home.yaw + 0.7); this.tPitch = MathUtils.clamp(this.tPitch, this.home.pitch - 0.3, this.home.pitch + 0.4); } } };
    d.addEventListener('pointerdown', (e) => { d.setPointerCapture(e.pointerId); if (e.pointerType === 'touch' && e.clientX < innerWidth * 0.42 && (this.mode === 'walk' || this.mode === 'fly' || this.mode === 'photo')) { touches.set(e.pointerId, { kind: 'move', x: e.clientX, y: e.clientY }); this.onStick?.(e.clientX, e.clientY, 0, 0); } else { touches.set(e.pointerId, { kind: 'look', x: e.clientX, y: e.clientY }); drag = e.pointerId; } });
    d.addEventListener('pointermove', (e) => { if (document.pointerLockElement === d) return turn(e.movementX, e.movementY); const t = touches.get(e.pointerId); if (!t) return; if (t.kind === 'look') { const k = e.pointerType === 'touch' ? 1.7 : 1; turn((e.clientX - t.x) * k, (e.clientY - t.y) * k); t.x = e.clientX; t.y = e.clientY; } else { const x = (e.clientX - t.x) / 56, y = (e.clientY - t.y) / 56, l = Math.max(1, Math.hypot(x, y)); this.move.x = x / l; this.move.y = y / l; this.onStick?.(t.x, t.y, x / l, y / l); } });
    const up = (e) => { const t = touches.get(e.pointerId); touches.delete(e.pointerId); if (t?.kind === 'move') { this.move.x = this.move.y = 0; this.onStick?.(null); } };
    d.addEventListener('pointerup', up); d.addEventListener('pointercancel', up);
    d.addEventListener('dblclick', () => { if (this.mode === 'walk' || this.mode === 'fly') d.requestPointerLock?.(); });
    d.addEventListener('wheel', (e) => { e.preventDefault(); if (this.mode === 'fly') this.flySpeed = MathUtils.clamp(this.flySpeed * Math.exp(-e.deltaY * 0.001), 1, 60); else if (this.mode === 'follow') this.orbit.dist = MathUtils.clamp(this.orbit.dist * Math.exp(e.deltaY * 0.001), 4, 60); else this.tFov = MathUtils.clamp(this.tFov * Math.exp(e.deltaY * 0.0006), 14, 80); }, { passive: false });
  }
  /** その場に立てるか (地形の段差と障害物) */
  _free(x, z) { if (z > SEA_EDGE(x)) return false; if (z > seawallZ(x) - 0.25) return stairsY(x, z) !== null || z > seawallZ(x) + 0.35; return corridorSD(x, z) < -R; }
  _hit(x, z, y, list) {
    for (const c of list) {
      if (c.y1 !== undefined && (y > c.y1 || y + 1.6 < c.y0)) continue; let nx, nz, d;
      if (c.type === 'circle') { nx = x - c.x; nz = z - c.z; const l = Math.hypot(nx, nz) || 1e-3; d = l - c.r - R; nx /= l; nz /= l; }
      else { const a = c.angle ?? 0, co = Math.cos(a), s = Math.sin(a), dx = x - c.cx, dz = z - c.cz, lx = dx * co - dz * s, lz = dx * s + dz * co, ox = Math.abs(lx) - c.hx, oz = Math.abs(lz) - c.hz; if (ox > R || oz > R) continue; let ux = 0, uz = 0; if (ox > oz) { ux = Math.sign(lx) || 1; d = ox - R; } else { uz = Math.sign(lz) || 1; d = oz - R; } nx = ux * co + uz * s; nz = -ux * s + uz * co; }
      if (d < 0) return { nx, nz, d };
    }
    return null;
  }
  _step(dx, dz) {
    const tryMove = (x, z) => {
      const y0 = groundY(this.pos.x, this.pos.z), y1 = groundY(x, z);
      if (!this._free(x, z) || Math.abs(y1 - y0) > 0.42) return false;
      const dyn = this.getDynamic?.() ?? [], a = this._hit(x, z, y1, this.colliders) ?? this._hit(x, z, y1, dyn);
      if (a) { const px = x - a.nx * a.d, pz = z - a.nz * a.d; if (Math.hypot(px - this.pos.x, pz - this.pos.z) > 0.5 || !this._free(px, pz) || Math.abs(groundY(px, pz) - y0) > 0.42 || this._hit(px, pz, y1, this.colliders)) return false; x = px; z = pz; }
      this.pos.x = x; this.pos.z = z; return true;
    };
    const { x, z } = this.pos; if (tryMove(x + dx, z + dz)) return; if (!tryMove(x + dx, z)) tryMove(x, z + dz);
  }
  update(dt, state) {
    const k = this.keys, sx = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0) + this.move.x, sz = (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0) - (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) + this.move.y, run = k.has('ShiftLeft') || k.has('ShiftRight');
    this.yaw = damp(this.yaw, this.tYaw, 16, dt); this.pitch = damp(this.pitch, this.tPitch, 16, dt); this.fov = damp(this.fov, this.tFov, 7, dt); this.shake = 0; this.walking = 0;
    if (this.mode === 'walk') {
      const len = Math.hypot(sx, sz), sp = (run ? 3.9 : 1.62) * Math.min(1, len), s = Math.sin(this.yaw), c = Math.cos(this.yaw), ux = len ? (sx * c + sz * s) / len : 0, uz = len ? (-sx * s + sz * c) / len : 0;
      this.vel.x = damp(this.vel.x, ux * sp, len ? 7 : 10, dt); this.vel.z = damp(this.vel.z, uz * sp, len ? 7 : 10, dt);
      const px = this.pos.x, pz = this.pos.z, n = Math.max(1, Math.ceil(Math.hypot(this.vel.x, this.vel.z) * dt / 0.12)); for (let i = 0; i < n; i++) this._step((this.vel.x * dt) / n, (this.vel.z * dt) / n);
      const moved = Math.hypot(this.pos.x - px, this.pos.z - pz), real = dt > 0 ? moved / dt : 0; if (real < 0.2 && len) { this.vel.multiplyScalar(0.8); }
      this.walking = real; const stride = run ? 1.05 : 0.72, before = Math.floor(this.stepPhase); this.stepPhase += moved / stride; if (Math.floor(this.stepPhase) !== before) this.onStep?.(this._surface(), Math.min(1, 0.45 + real * 0.14));
      const target = groundY(this.pos.x, this.pos.z) + EYE; this.eyeY = Math.abs(target - this.eyeY) > 3 ? target : damp(this.eyeY, target, 11, dt);
      this.bob = damp(this.bob, Math.min(1, real / 1.6), 6, dt); const a = this.stepPhase * Math.PI, breathe = Math.sin(state.real * 1.25) * 0.0045;
      this.pos.y = this.eyeY; this.off = [Math.sin(a) * 0.017 * this.bob, -Math.abs(Math.sin(a)) * 0.030 * this.bob + 0.012 * this.bob + breathe, 0]; this.roll = damp(this.roll, Math.sin(a) * 0.0034 * this.bob - (sx * 0.004), 8, dt);
    } else if (this.mode === 'fly' || this.mode === 'photo') {
      const up = (k.has('KeyE') || k.has('Space') ? 1 : 0) - (k.has('KeyQ') || k.has('KeyC') ? 1 : 0), sp = (this.mode === 'photo' ? 2.2 : this.flySpeed) * (run ? 3 : 1); Q.setFromEuler(E.set(this.pitch, this.yaw, 0)); v.set(sx, 0, sz).applyQuaternion(Q); v.y += up; if (v.lengthSq() > 1) v.normalize(); v.multiplyScalar(sp);
      this.vel.lerp(v, 1 - Math.exp(-dt * 4)); this.pos.addScaledVector(this.vel, dt); const g = Math.max(groundY(this.pos.x, this.pos.z), SEA_LEVEL) + 0.35; if (this.pos.y < g) { this.pos.y = g; this.vel.y = Math.max(0, this.vel.y); }
      this.pos.x = MathUtils.clamp(this.pos.x, -420, 420); this.pos.z = MathUtils.clamp(this.pos.z, -260, 600); this.pos.y = Math.min(this.pos.y, 160); this.off = [0, 0, 0]; this.roll = damp(this.roll, 0, 5, dt);
    } else if (this.mode === 'fixed') { const t = state.real; this.off = [Math.sin(t * 0.31) * 0.010, Math.sin(t * 0.47 + 1) * 0.007, 0]; this.roll = Math.sin(t * 0.23) * 0.0009; }
    this._apply(dt, state);
  }
  _surface() { const { x, z } = this.pos; if (z > seawallZ(x) + STAIRS.width) return 'sand'; if (stairsY(x, z) !== null) return 'concrete'; if (Math.abs(z - railZ(x)) < 2.2) return Math.abs(x) < 4.6 ? 'wood' : 'ballast'; return z < -34 || z > 15.8 ? 'concrete' : 'asphalt'; }
  _apply(dt, state) {
    const c = this.camera; let fov = this.fov;
    if (this.mode === 'follow') {
      const t = state?.rail.train, s = t ? t.s : 60, tx = t ? s : MathUtils.clamp(this._lastS ?? 40, -300, 300); if (t) this._lastS = s; const dir = t ? t.dir : 1, p = v.set(tx, 2.0, railZ(tx)), slope = (railZ(tx + 2) - railZ(tx - 2)) / 4, a = Math.atan2(-slope, 1) + (dir > 0 ? Math.PI / 2 : -Math.PI / 2) + this.orbit.yaw * dir + Math.PI, r = this.orbit.dist, cp = Math.cos(this.orbit.pitch);
      w.set(p.x + Math.sin(a) * r * cp, p.y + 0.4 + Math.sin(this.orbit.pitch) * r, p.z + Math.cos(a) * r * cp); if (!this._fp || this._fp.distanceTo(w) > 60) this._fp = w.clone(); const kk = dt ? 1 - Math.exp(-dt * 5) : 1; this._fp.x = w.x; this._fp.y += (w.y - this._fp.y) * kk; this._fp.z = w.z;
      const g = Math.max(groundY(this._fp.x, this._fp.z), SEA_LEVEL) + 0.5; c.position.copy(this._fp); if (c.position.y < g) c.position.y = g; c.up.set(0, 1, 0); c.lookAt(p.x - dir * 0.5, p.y, p.z); fov = 42; this.orbit.auto = 0;
    } else if (this.mode === 'cinema') {
      const t = state?.rail.t ?? 0, i = Math.max(0, SHOTS.findIndex((s) => t >= s[0] && t < s[1])), s = SHOTS[i], u = ease((t - s[0]) / (s[1] - s[0])); this.cut = i !== this.shot; this.shot = i;
      c.position.set(...s[2]).lerp(v.set(...s[3]), u); w.set(...s[4]).lerp(v.set(...s[5]), u); const n = t * 0.9; c.position.x += Math.sin(n * 0.7) * 0.012; c.position.y += Math.sin(n * 1.1 + 2) * 0.010; c.up.set(0, 1, 0); c.lookAt(w); fov = MathUtils.lerp(s[6], s[7], u);
    } else { E.set(this.pitch, this.yaw, this.roll); c.quaternion.setFromEuler(E); const o = this.off ?? [0, 0, 0]; c.position.copy(this.pos); c.position.x += Math.cos(this.yaw) * o[0]; c.position.z -= Math.sin(this.yaw) * o[0]; c.position.y += o[1]; }
    // 縦長の画面では水平画角が狭くなりすぎないよう補う
    if (c.aspect < 1.25) fov = 2 * Math.atan(Math.tan((fov * Math.PI) / 360) * MathUtils.clamp(1.25 / c.aspect, 1, 1.75)) * MathUtils.RAD2DEG;
    if (this.blend < 1) { this.blend = Math.min(1, this.blend + dt / 1.5); const u = ease(this.blend); c.position.lerpVectors(this.from.p, v.copy(c.position), u); c.quaternion.slerpQuaternions(this.from.q, Q.copy(c.quaternion), u); fov = MathUtils.lerp(this.from.f, fov, u); }
    if (Math.abs(c.fov - fov) > 1e-3) { c.fov = fov; c.updateProjectionMatrix(); }
    c.updateMatrixWorld();
  }
}
const SEA_EDGE = (x) => { let z = seawallZ(x) + 30; return z + 14; };
