/**
 * 踏切設備: 警報機 4 基・遮断機 4 台・標識・機器箱・柵
 *
 * 点滅と遮断桿は evaluateRail() の戻り値 (rail.crossing) だけから決まる純粋関数。
 * どの時刻へシークしても、残光の明るさまで同じ絵になる。
 */
import * as THREE from 'three/webgpu';
import { attribute, uniform, float, vec3, dot, exp, sin, cos, mix, step, normalize, transformNormalToView } from 'three/tsl';
import { CROSSING, groundY } from '../world/layout.js';
import { Kit, seeded } from './track.js';

export const CROSSING_NAME = '潮騒踏切';
const YELLOW = [0.62, 0.36, 0.028], BLACK = [0.02, 0.02, 0.021], GREY = [0.33, 0.34, 0.33], DARK = [0.028, 0.029, 0.03], STEEL = [0.24, 0.24, 0.235], CREAM = [0.47, 0.455, 0.385], RUSTY = [0.17, 0.105, 0.07];
const GATE = { x: 4.9, y: 0.95, length: 4.4, open: THREE.MathUtils.degToRad(86.5) };
/** 遮断機。進入側 = 進行方向の左 (北から来る車は東側、南から来る車は西側) */
const GATES = [
  { id: 'NE', sx: 1, sz: -1, key: 'gateEntry' }, { id: 'NW', sx: -1, sz: -1, key: 'gateExit' },
  { id: 'SW', sx: -1, sz: 1, key: 'gateEntry' }, { id: 'SE', sx: 1, sz: 1, key: 'gateExit' },
];
const FLASH = 0.6, TAU = 0.045;      // 点滅の半周期 / 電球の残光 (秒)

/** 警報灯 2 灯の明るさ 0..1。点灯は素早く、消灯は電球らしく尾を引く */
export function lampGlow(c) {
  if (!c.closure) return [0, 0];
  const stop = c.closure.phases[4][2] - c.closure.start, e = Math.min(c.elapsed, stop), tail = c.lampPhase ? 1 : Math.exp(-(c.elapsed - e) / TAU);
  const n = Math.floor(e / FLASH + 1e-6), u = Math.max(0, e - n * FLASH);
  const lit = c.lampPhase ? c.lampPhase - 1 : n % 2;
  return [0, 1].map((k) => (k === lit ? 1 - Math.exp(-u / 0.022) : n === 0 ? 0 : Math.exp(-u / TAU)) * tail);
}

// ───────────────────────── 標識の図柄 (Canvas で自作) ─────────────────────────

export const JP = '"Hiragino Kaku Gothic ProN","Hiragino Sans","Noto Sans JP","Yu Gothic","Meiryo",sans-serif';

/** 退色・錆・擦り傷を描き足す。r = [x, y, w, h] */
export function weather(g, [x, y, w, h], rnd, amount = 1) {
  g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip();
  const f = g.createLinearGradient(0, y, 0, y + h); f.addColorStop(0, `rgba(235,228,205,${0.2 * amount})`); f.addColorStop(1, 'rgba(120,105,80,0.10)'); g.fillStyle = f; g.fillRect(x, y, w, h);
  for (let i = 0; i < 90 * amount; i++) { g.fillStyle = rnd() < 0.5 ? `rgba(70,55,40,${rnd() * 0.16})` : `rgba(240,236,220,${rnd() * 0.16})`; const s = rnd() * w * 0.05; g.beginPath(); g.ellipse(x + rnd() * w, y + rnd() * h, s, s * (0.3 + rnd()), rnd() * 3, 0, 7); g.fill(); }
  // 縁と取付穴から垂れる錆
  for (let i = 0; i < 26 * amount; i++) {
    const edge = rnd(), px = edge < 0.35 ? x + rnd() * w * 0.06 : edge < 0.7 ? x + w - rnd() * w * 0.06 : x + rnd() * w, py = y + (edge < 0.7 ? rnd() * h : rnd() < 0.5 ? 0 : h), s = 1 + rnd() * w * 0.022, L = rnd() * h * 0.22;
    g.fillStyle = `rgba(${92 + rnd() * 50},${42 + rnd() * 20},16,${0.35 + rnd() * 0.5})`; g.beginPath(); g.ellipse(px, py, s, s * 0.8, 0, 0, 7); g.fill();
    const t = g.createLinearGradient(0, py, 0, py + L); t.addColorStop(0, 'rgba(120,58,22,0.42)'); t.addColorStop(1, 'rgba(120,58,22,0)'); g.fillStyle = t; g.fillRect(px - s * 0.4, py, s * 0.8, L);
  }
  g.strokeStyle = 'rgba(225,220,205,0.35)'; g.lineWidth = 1;
  for (let i = 0; i < 8 * amount; i++) { const a = x + rnd() * w, b = y + rnd() * h; g.beginPath(); g.moveTo(a, b); g.lineTo(a + (rnd() - 0.5) * w * 0.3, b + (rnd() - 0.5) * h * 0.12); g.stroke(); }
  g.restore();
}
/** 中央揃えの文字。width を超えるときは横に詰める */
export function text(g, str, x, y, size, color, { weight = 700, width = 1e4, font = JP, align = 'center' } = {}) { g.font = `${weight} ${size}px ${font}`; g.fillStyle = color; g.textAlign = align; g.textBaseline = 'middle'; g.fillText(str, x, y, width); }
export function canvasTexture(canvas) { const t = new THREE.CanvasTexture(canvas); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; return t; }
/** アトラスの矩形 r を貼った板。+Z 向き。matrix は配置行列 */
export function panel(kit, r, size, w, h, matrix) {
  const g = new THREE.PlaneGeometry(w, h), U = g.attributes.uv, [x, y, rw, rh] = r;
  for (let i = 0; i < 4; i++) U.setXY(i, (x + 1 + U.getX(i) * (rw - 2)) / size[0], 1 - (y + 1 + (1 - U.getY(i)) * (rh - 2)) / size[1]);
  return kit.add(g, matrix);
}

const ATLAS = [1024, 1024];
const R = { name: [0, 0, 512, 200], stripe: [512, 0, 256, 512], wait: [0, 200, 300, 440], button: [768, 0, 256, 384], look: [300, 200, 212, 440], keep: [0, 640, 512, 180], plate: [768, 384, 256, 128] };
function drawSigns() {
  const cv = document.createElement('canvas'); [cv.width, cv.height] = ATLAS; const g = cv.getContext('2d'), rnd = seeded(83);
  const fill = (r, c) => { g.fillStyle = c; g.fillRect(...r); }, frame = (r, c, w, p = 8) => { g.strokeStyle = c; g.lineWidth = w; g.strokeRect(r[0] + p, r[1] + p, r[2] - p * 2, r[3] - p * 2); };
  // 踏切名
  fill(R.name, '#e9e6d8'); frame(R.name, '#22384f', 7);
  text(g, CROSSING_NAME, 256, 78, 96, '#1d2b3a', { weight: 800, width: 450 }); text(g, 'しおさい  ・  3 k 142 m', 256, 156, 34, '#1d2b3a', { weight: 600, width: 440 });
  // 黄黒の斜め縞
  { const [x, y, w, h] = R.stripe; g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); g.fillStyle = '#d8a51c'; g.fillRect(x, y, w, h); g.fillStyle = '#1b1b1a'; for (let i = -4; i < 8; i++) { const o = y + i * 128; g.beginPath(); g.moveTo(x, o + 256); g.lineTo(x + w, o); g.lineTo(x + w, o + 64); g.lineTo(x, o + 320); g.fill(); } g.restore(); }
  // 注意札
  fill(R.wait, '#e2b32a'); frame(R.wait, '#1c1b19', 8);
  text(g, 'かんかん', 150, 268, 54, '#1c1b19', { weight: 800, width: 250 }); text(g, '鳴ったら', 150, 330, 54, '#1c1b19', { weight: 800, width: 250 });
  g.fillStyle = '#b3261c'; g.fillRect(28, 372, 244, 84); text(g, '待つ', 150, 416, 70, '#f3ecda', { weight: 900 });
  text(g, '遮断機をくぐらない', 150, 500, 30, '#1c1b19', { width: 246 }); text(g, '線路に立ち止まらない', 150, 546, 30, '#1c1b19', { width: 246 }); text(g, '潮風鉄道', 150, 600, 28, '#1c1b19', { weight: 600 });
  // 非常ボタン
  fill(R.button, '#c5281d'); { const [x, y] = R.button; g.fillStyle = '#efe9d8'; g.fillRect(x + 18, y + 18, 220, 118); text(g, '非常', x + 128, y + 52, 50, '#b3221a', { weight: 900 }); text(g, 'ボタン', x + 128, y + 104, 48, '#b3221a', { weight: 900, width: 200 }); g.fillStyle = '#f0c93a'; g.beginPath(); g.arc(x + 128, y + 222, 66, 0, 7); g.fill(); g.fillStyle = '#8f1610'; g.beginPath(); g.arc(x + 128, y + 222, 46, 0, 7); g.fill(); text(g, '線路の中で動けない', x + 128, y + 318, 27, '#fff3dc', { width: 222 }); text(g, 'ときに強く押す', x + 128, y + 352, 27, '#fff3dc', { width: 222 }); }
  // 縦書きの札
  fill(R.look, '#e8e5d9'); { const [x, y, w] = R.look; g.fillStyle = '#1f5f86'; g.fillRect(x + 12, y + 12, w - 24, 70); text(g, '止まる', x + w / 2, y + 48, 46, '#f1eee2', { weight: 800, width: 170 }); [...'右左よく見て'].forEach((c, i) => text(g, c, x + w / 2 + 38, y + 122 + i * 52, 46, '#1e2a33', { weight: 800 })); [...'波の音も聞く'].forEach((c, i) => text(g, c, x + w / 2 - 40, y + 122 + i * 52, 40, '#1e2a33', { weight: 600 })); }
  // 横長の札
  fill(R.keep, '#e8e5d9'); { const [x, y] = R.keep; g.fillStyle = '#b3261c'; g.fillRect(x + 12, y + 12, 120, 156); text(g, '注意', x + 72, y + 90, 50, '#f3ecda', { weight: 900 }); text(g, '踏切の中と線路ぎわで', x + 320, y + 58, 38, '#22292d', { width: 350 }); text(g, '写真を撮らないでください', x + 320, y + 116, 38, '#22292d', { width: 350 }); }
  // 機器箱の銘板
  fill(R.plate, '#d8d6c8'); { const [x, y] = R.plate; text(g, '踏切制御箱', x + 128, y + 42, 38, '#24343c', { width: 220 }); text(g, 'さわらないでください', x + 128, y + 90, 24, '#a8281d', { width: 220 }); }
  for (const k in R) weather(g, R[k], rnd, k === 'stripe' ? 1.6 : 1);
  return canvasTexture(cv);
}

// ───────────────────────── 素材 ─────────────────────────

/** 警報灯のレンズと方向矢印。lm = 点灯マスク (灯A, 灯B, 西向き矢印, 東向き矢印), lp = レンズ内座標 */
function lampMaterial(state) {
  const m = new THREE.MeshStandardNodeMaterial(), lp = attribute('lp', 'vec2'), on = dot(attribute('lm', 'vec4'), state);
  const r2 = dot(lp, lp), prism = cos(lp.x.mul(30)).mul(cos(lp.y.mul(30)));
  m.colorNode = attribute('color', 'vec3').mul(prism.mul(0.22).add(0.86));
  // 縁は深い赤 (約 2.5)、電球のある中心だけ強い HDR (約 13)。全面を強くすると ACES で橙に転ぶ
  m.emissiveNode = vec3(1, 0.0, 0.03).mul(exp(r2.mul(-9)).mul(11).add(2.4)).mul(prism.mul(0.26).add(0.86)).mul(on);
  m.normalNode = transformNormalToView(normalize(attribute('normal', 'vec3').add(vec3(sin(lp.x.mul(30)), sin(lp.y.mul(30)), 0).mul(0.16))));
  m.roughnessNode = mix(float(0.62), float(0.16), step(0.1, attribute('color', 'vec3').x)); m.name = 'signalLamp';   // 矢印は艶消し
  return m;
}

// ───────────────────────── 組み立て ─────────────────────────

export async function create({ mats }) {
  const object = new THREE.Group(); object.name = 'crossing';
  const metal = new Kit(), conc = new Kit(), glow = new Kit({ lm: 4, lp: 2 }), sign = new Kit(), rnd = seeded(604), colliders = [];
  const fade = (c, k) => c.map((v, i) => v * (1 - k) + [0.5, 0.45, 0.33][i] * k * (v > 0.2 ? 1 : 0.35));

  // ── 警報機 ──
  for (const s of CROSSING.signals) {
    const y0 = groundY(s.x, s.z), ry = s.facing > 0 ? 0 : Math.PI, P = Kit.pose;
    for (const k of [metal, conc, glow, sign]) k.at(s.x, y0, s.z, ry);
    conc.box(0.52, 0.5, 0.52, 0, -0.17, 0, [0.72, 0.70, 0.65]);
    metal.cyl(0.15, 0.15, 0.03, 14, 0, 0.095, 0, RUSTY); metal.cyl(0.085, 0.07, 0.12, 14, 0, 0.16, 0, RUSTY);
    for (let k = 0; k < 4; k++) metal.cyl(0.014, 0.014, 0.05, 6, Math.cos(k * 1.571 + 0.785) * 0.115, 0.125, Math.sin(k * 1.571 + 0.785) * 0.115, RUSTY);
    // 柱: 縞 1 段ごとに円柱を分け、境目をくっきり出す。上ほど日焼けする
    const H = 3.86, bands = 11, h0 = 0.2, bh = (H - h0) / bands;
    for (let i = 0; i < bands; i++) metal.cyl(0.057, 0.057, bh, 16, 0, h0 + bh * (i + 0.5), 0, fade(i % 2 ? YELLOW : BLACK, 0.04 + (i / bands) * 0.12 + rnd() * 0.05), 0, 0, 0, true);
    metal.cyl(0.062, 0.03, 0.035, 14, 0, H + 0.015, 0, DARK);
    // 拡声器 (上端・前後 2 方向のラッパ)
    for (const f of [1, -1]) {
      const pr = [[0.035, 0], [0.045, 0.07], [0.075, 0.14], [0.128, 0.185], [0.132, 0.19], [0.124, 0.188], [0.07, 0.135], [0.03, 0.06], [0.0, 0.055]].map(([a, b]) => new THREE.Vector2(a, b));
      metal.add(new THREE.LatheGeometry(pr, 16), P(0, H - 0.02, f * 0.05, f > 0 ? Math.PI / 2 - 0.12 : -Math.PI / 2 + 0.12), (x, y, z) => (Math.hypot(x, z) > 0.1 ? [0.42, 0.42, 0.4] : [0.2, 0.2, 0.19]));
    }
    // X 形の警標。黄と黒の帯板 2 枚を前後に重ねる
    const xs = [-0.66, -0.5, -0.335, -0.165, 0.165, 0.335, 0.5, 0.66];
    for (const [j, a] of [[0, 0.77], [1, -0.77]]) {
      const M = P(0, 3.2, 0.078 + j * 0.014, 0, 0, a);
      for (let i = 0; i < 7; i++) { const c = fade(i % 2 ? BLACK : YELLOW, 0.08 + rnd() * 0.05), w = xs[i + 1] - xs[i]; metal.add(new THREE.BoxGeometry(w, 0.165, 0.007), M.clone().multiply(P((xs[i] + xs[i + 1]) / 2, 0, 0)), (x, y, z) => (z > 0 ? c : [0.26, 0.26, 0.25])); }
    }
    metal.box(0.15, 0.24, 0.02, 0, 3.2, 0.062, STEEL); for (const y of [3.11, 3.29]) metal.cyl(0.068, 0.068, 0.035, 14, 0, y, 0, STEEL);
    for (const [bx, by] of [[0, 0.055], [0, -0.055], [0.05, 0], [-0.05, 0]]) metal.cyl(0.011, 0.011, 0.012, 6, bx, 3.2 + by, 0.1, STEEL, Math.PI / 2);
    // 警報灯: 左右 2 灯を前後両面に
    const ly = 2.44, lx = 0.325;
    metal.rod([-lx, ly, 0], [lx, ly, 0], 0.024, 8, DARK); metal.cyl(0.07, 0.07, 0.09, 14, 0, ly, 0, DARK);
    for (const side of [-1, 1]) for (const f of [1, -1]) {
      const wx = side * (ry ? -1 : 1), mask = wx < 0 ? [1, 0, 0, 0] : [0, 1, 0, 0], M = P(side * lx, ly, f * 0.05, 0, f > 0 ? 0 : Math.PI);
      metal.add(new THREE.CylinderGeometry(0.2, 0.2, 0.008, 28), M.clone().multiply(P(0, 0, 0.034, Math.PI / 2)), BLACK);
      metal.add(new THREE.TorusGeometry(0.197, 0.007, 5, 28), M.clone().multiply(P(0, 0, 0.036)), [0.3, 0.3, 0.28]);
      if (f > 0) metal.add(new THREE.CylinderGeometry(0.095, 0.115, 0.1, 16), M.clone().multiply(P(0, 0, -0.02, Math.PI / 2)), DARK);
      metal.add(new THREE.TorusGeometry(0.113, 0.009, 6, 24), M.clone().multiply(P(0, 0, 0.044)), DARK);
      // レンズ (ふくらみのある円盤)
      const o = glow.count, rings = 4, seg = 20, w = seg + 1, v = new THREE.Vector3(), n = new THREE.Vector3(), B = glow.base.clone().multiply(M);
      for (let a = 0; a <= rings; a++) for (let b = 0; b <= seg; b++) {
        const q = a / rings, t = (b / seg) * Math.PI * 2, cx = Math.cos(t) * q, cy = Math.sin(t) * q;
        v.set(cx * 0.108, cy * 0.108, 0.043 + 0.03 * (1 - q * q)).applyMatrix4(B); n.set(cx * 0.55, cy * 0.55, 1).transformDirection(B);
        glow.vert(v.x, v.y, v.z, n.x, n.y, n.z, 0, 0, [0.155, 0.009, 0.007], { lm: mask, lp: [cx, cy] });
        if (a && b) { const i = o + a * w + b; glow.tri(i - w - 1, i - 1, i); glow.tri(i - w - 1, i, i - w); }
      }
      // フード: 下が開いた庇。内側は灯の光を受けてほのかに赤い
      const hood = (inner) => {
        const hs = 22, r = inner ? 0.123 : 0.127, pos = [], nor = [], ix = [];
        for (let k = 0; k <= hs; k++) {
          const t = -0.31 * Math.PI + (1.62 * Math.PI * k) / hs, c = Math.cos(t), s2 = Math.sin(t), top = 0.5 + 0.5 * s2, d = inner ? -1 : 1;
          pos.push(c * r, s2 * r, 0.036, c * r, s2 * r, 0.05 + 0.15 * Math.pow(top, 0.6)); nor.push(c * d, s2 * d, 0, c * d, s2 * d, 0);
          if (k) { const a = k * 2 - 2; inner ? ix.push(a, a + 1, a + 2, a + 2, a + 1, a + 3) : ix.push(a, a + 2, a + 1, a + 2, a + 3, a + 1); }
        }
        const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setIndex(ix); return g;
      };
      metal.add(hood(false), M, BLACK); glow.add(hood(true), M, [0.018, 0.017, 0.017], (x, y, z) => ({ lm: mask.map((k) => k * (z > 0.06 ? 0.006 : 0.05)), lp: [0.4, 0.4] }));
    }
    // 列車方向指示器
    metal.box(0.64, 0.2, 0.11, 0, 1.99, 0.085, DARK); metal.box(0.68, 0.012, 0.17, 0, 2.096, 0.115, DARK); metal.box(0.09, 0.1, 0.06, 0, 1.99, 0.03, STEEL);
    for (const d of [-1, 1]) {
      const world = d * (ry ? -1 : 1), sh = new THREE.Shape([[0.2, 0], [0.09, 0.066], [0.09, 0.024], [0, 0.024], [0, -0.024], [0.09, -0.024], [0.09, -0.066]].map(([a, b]) => new THREE.Vector2(a * d + 0.055 * d, b)));
      glow.add(new THREE.ShapeGeometry(sh), P(0, 1.99, 0.1415), [0.075, 0.012, 0.01], (x, y) => ({ lm: world < 0 ? [0, 0, 1.3, 0] : [0, 0, 0, 1.3], lp: [0.9, 0] }));
    }
    // 制御箱・配線管
    metal.box(0.3, 0.42, 0.16, 0, 1.18, -0.15, GREY); metal.box(0.33, 0.02, 0.2, 0, 1.4, -0.155, GREY); metal.box(0.012, 0.1, 0.012, 0.11, 1.18, -0.236, DARK); metal.box(0.26, 0.38, 0.006, 0, 1.18, -0.232, fade(GREY, 0.1));
    metal.rod([0.08, 0.0, -0.12], [0.08, 0.98, -0.12], 0.018, 8, STEEL); metal.rod([-0.07, 1.38, -0.075], [-0.07, H - 0.1, -0.075], 0.013, 6, DARK); metal.rod([-0.07, ly, -0.07], [-0.2, ly - 0.03, -0.02], 0.01, 5, DARK);
    // 札。踏切名と注意札を交互に
    metal.box(0.52, 0.206, 0.006, 0, 1.68, 0.068, GREY); panel(sign, R.name, ATLAS, 0.51, 0.2, P(0, 1.68, 0.0725));
    if (s.id === 'NE' || s.id === 'SW') { metal.box(0.34, 0.5, 0.006, 0, 1.3, 0.066, GREY); panel(sign, R.wait, ATLAS, 0.335, 0.49, P(0, 1.3, 0.0705)); }
    else {
      metal.box(0.23, 0.47, 0.006, 0, 1.31, 0.066, GREY); panel(sign, R.look, ATLAS, 0.222, 0.46, P(0, 1.31, 0.0705));
      // 非常ボタン箱
      metal.box(0.2, 0.3, 0.1, 0, 0.88, 0.1, [0.42, 0.03, 0.02]); metal.box(0.23, 0.014, 0.14, 0, 1.035, 0.11, [0.42, 0.03, 0.02]); panel(sign, R.button, ATLAS, 0.19, 0.285, P(0, 0.88, 0.1515));
      metal.cyl(0.032, 0.026, 0.02, 14, 0, 0.858, 0.16, [0.3, 0.015, 0.01], Math.PI / 2);
    }
    colliders.push({ type: 'circle', x: s.x, z: s.z, r: 0.3, y0: y0 - 0.2, y1: 4 });
  }

  // ── 遮断機の駆動部 ──
  for (const g of GATES) {
    // 局所 +Z を線路と反対側、桿は z=0 の面で回る
    const y0 = groundY(g.sx * GATE.x, g.sz * (CROSSING.south.z + 0.3)), ry = g.sz > 0 ? 0 : Math.PI, fy = GATE.y - y0;
    for (const k of [metal, conc, sign]) k.at(g.sx * GATE.x, y0, g.sz * CROSSING.south.z, ry);
    const P = Kit.pose, bz = 0.27;
    conc.box(0.5, 0.5, 0.5, 0, -0.17, bz + 0.02, [0.72, 0.70, 0.65]);
    metal.box(0.34, 0.03, 0.34, 0, 0.09, bz, RUSTY);
    metal.box(0.36, 1.02, 0.34, 0, 0.61, bz, fade(YELLOW, 0.1)); metal.box(0.41, 0.045, 0.4, 0, 1.14, bz, fade(YELLOW, 0.05)); metal.box(0.3, 0.03, 0.29, 0, 1.175, bz, fade(YELLOW, 0.05));
    // 縞の面 (前後と左右)。帯の幅が揃うよう実寸比で貼る
    for (const [a, w, dx, dz] of [[0, 0.35, 0, 0.1715], [Math.PI, 0.35, 0, -0.1715], [Math.PI / 2, 0.33, 0.1815, 0], [-Math.PI / 2, 0.33, -0.1815, 0]]) panel(sign, R.stripe, ATLAS, w, 0.7, P(dx, 0.47, bz + dz, 0, a));
    metal.box(0.02, 0.09, 0.02, 0.12, 0.97, bz + 0.175, DARK);
    // 出力軸とクランク
    metal.cyl(0.05, 0.05, 0.14, 14, 0, fy, 0.045, STEEL, Math.PI / 2); metal.cyl(0.095, 0.095, 0.02, 16, 0, fy, 0.09, DARK, Math.PI / 2);
    metal.rod([0.12, 0, bz + 0.2], [0.12, 0.14, bz + 0.19], 0.02, 8, STEEL);
    colliders.push({ type: 'box', cx: g.sx * GATE.x, cz: g.sz * (CROSSING.south.z + bz), hx: 0.22, hz: 0.22, angle: 0, y0: y0 - 0.2, y1: 1.3 });
  }

  // ── 遮断桿 (4 本を 1 つの InstancedMesh で回す) ──
  const arm = new Kit(), L = GATE.length, bandW = 0.4, nb = Math.round((L - 0.2) / bandW), bend = (x) => -0.075 * Math.pow(Math.max(0, x) / L, 2.3);
  for (let i = 0; i < nb; i++) {
    const a = 0.2 + ((L - 0.2) * i) / nb, b = 0.2 + ((L - 0.2) * (i + 1)) / nb, c = fade(i % 2 ? BLACK : YELLOW, 0.07 + rnd() * 0.06), seg = 12, rad = (x) => 0.036 - 0.015 * (x / L);
    for (let s = 0; s < 2; s++) {
      const x0 = a + ((b - a) * s) / 2, x1 = a + ((b - a) * (s + 1)) / 2, o = arm.count;
      for (const x of [x0, x1]) for (let k = 0; k <= seg; k++) { const t = (k / seg) * Math.PI * 2, cy = Math.cos(t), cz = Math.sin(t); arm.vert(x, bend(x) + cy * rad(x), cz * rad(x), 0, cy, cz, x / 1.5, (k / seg) * 0.14, c); }
      for (let k = 0; k < seg; k++) { const p = o + k, q = p + seg + 1; arm.tri(p, p + 1, q); arm.tri(q, p + 1, q + 1); }
    }
  }
  arm.add(new THREE.SphereGeometry(0.0215, 10, 6), Kit.pose(L, bend(L), 0), [0.45, 0.03, 0.02]);
  for (const x of [1.45, 2.9]) arm.box(0.05, 0.085, 0.085, x, bend(x), 0, [0.5, 0.035, 0.02]);           // 反射材
  // 桿の根元の挟み金具・腕・釣合い重り
  arm.box(0.42, 0.012, 0.09, 0.2, 0.043, 0, STEEL); arm.box(0.42, 0.012, 0.09, 0.2, -0.043, 0, STEEL); for (const x of [0.12, 0.3]) arm.cyl(0.011, 0.011, 0.12, 6, x, 0, 0, DARK);
  arm.cyl(0.075, 0.075, 0.07, 16, 0, 0, 0, DARK, Math.PI / 2);
  for (const z of [-0.035, 0.035]) arm.box(0.5, 0.05, 0.012, -0.22, 0, z, STEEL);
  arm.box(0.19, 0.2, 0.052, -0.42, 0, 0, fade(YELLOW, 0.1)); for (const z of [-0.055, 0.055]) arm.box(0.17, 0.24, 0.026, -0.42, 0, z, BLACK);
  const arms = new THREE.InstancedMesh(arm.build(), mats.local('paintedMetal', { vertexTint: true, rust: 0.2, rough: 1.15 }), GATES.length);
  arms.castShadow = arms.receiveShadow = true; arms.name = 'gateArms'; arms.frustumCulled = false; arms.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

  // ── 機器箱 2 つ ──
  for (const [x, z, w, h, c] of [[7.75, 3.62, 1.05, 1.38, CREAM], [-8.1, 3.6, 0.78, 1.18, [0.3, 0.34, 0.31]]]) {
    const y0 = groundY(x, z); for (const k of [metal, conc, sign]) k.at(x, y0, z, 0);
    conc.box(w + 0.16, 0.4, 0.68, 0, -0.08, 0, [0.72, 0.70, 0.65]);
    metal.box(w, h, 0.52, 0, 0.14 + h / 2, 0, c); metal.box(w + 0.1, 0.035, 0.64, 0, 0.16 + h, 0, c, 0, 0.05); metal.box(w - 0.02, 0.05, 0.5, 0, 0.145, 0, RUSTY);
    for (const f of [-1, 1]) {
      for (const dx of [-w / 4, w / 4]) { metal.box(w / 2 - 0.05, h - 0.14, 0.012, dx, 0.14 + h / 2, f * 0.263, fade(c, 0.06)); for (let i = 0; i < 5; i++) metal.box(w / 2 - 0.2, 0.012, 0.018, dx, 0.32 + i * 0.035, f * 0.272, DARK, 0, f * 0.5); }
      metal.box(0.016, 0.12, 0.035, 0.05, 0.14 + h * 0.56, f * 0.282, STEEL);
    }
    panel(sign, R.plate, ATLAS, 0.24, 0.12, Kit.pose(-w / 4, 0.14 + h * 0.8, 0.2705)); panel(sign, R.plate, ATLAS, 0.24, 0.12, Kit.pose(w / 4, 0.14 + h * 0.8, -0.2705, 0, Math.PI));
    for (const dx of [-0.12, 0, 0.12]) metal.rod([w / 2 - 0.12 + dx * 0.4, -0.02, -0.3], [w / 2 - 0.12 + dx * 0.4, 0.5, -0.285], 0.02, 6, STEEL);
    colliders.push({ type: 'box', cx: x, cz: z, hx: w / 2 + 0.06, hz: 0.34, angle: 0, y0: y0 - 0.2, y1: y0 + h + 0.2 });
  }

  // ── 線路沿いの低い柵 ──
  for (const k of [metal, conc, sign]) k.at();
  const fence = (x0, x1, z, board) => {
    const n = Math.max(1, Math.round(Math.abs(x1 - x0) / 1.8)), pts = [];
    for (let i = 0; i <= n; i++) { const x = x0 + ((x1 - x0) * i) / n, lo = groundY(x, z), up = z < 0 ? Math.min(0.9, groundY(x, z - 0.5)) : lo; pts.push([x, lo, up + 0.92 + (rnd() - 0.5) * 0.015]); }
    const c = [0.36, 0.4, 0.37];
    pts.forEach(([x, lo, top], i) => {
      metal.rod([x, lo - 0.1, z], [x, top + 0.04, z], 0.03, 10, fade(c, rnd() * 0.12), false); conc.cyl(0.1, 0.09, 0.24, 10, x, lo - 0.05, z, [0.68, 0.66, 0.6]);
      if (!i) return; const p = pts[i - 1];
      for (const dy of [0, -0.34, -0.66]) metal.rod([p[0], p[2] + dy, z], [x, top + dy, z], dy ? 0.017 : 0.024, 8, fade(c, rnd() * 0.12));
    });
    const mid = (x0 + x1) / 2; colliders.push({ type: 'box', cx: mid, cz: z, hx: Math.abs(x1 - x0) / 2, hz: 0.07, angle: 0, y0: -0.3, y1: Math.max(...pts.map((p) => p[2])) });
    if (board !== undefined) { const f = z < 0 ? Math.PI : 0, k = z < 0 ? -1 : 1, i = Math.floor(board * n), y = (pts[i][2] + pts[i + 1][2]) / 2 - 0.17, x = (pts[i][0] + pts[i + 1][0]) / 2; metal.box(0.86, 0.31, 0.006, x, y, z + k * 0.032, GREY); panel(sign, R.keep, ATLAS, 0.85, 0.3, Kit.pose(x, y, z + k * 0.0365, 0, f)); }
  };
  fence(6.35, 15.1, 3.02, 0.3); fence(-6.35, -15.1, 3.02, 0.35); fence(-6.5, -27.5, -2.5, 0.1);

  // ── 統合 ──
  const paint = mats.world('paintedMetal', { vertexTint: true, rust: 0.3 });
  object.add(metal.mesh(paint, { cast: true, name: 'crossingMetal' }));
  object.add(conc.mesh(mats.world('concrete', { vertexTint: true }), { name: 'crossingConcrete' }));
  const signMat = new THREE.MeshStandardNodeMaterial({ map: drawSigns(), roughness: 0.62 }); signMat.name = 'crossingSigns';
  object.add(sign.mesh(signMat, { name: 'crossingSigns' }));
  const state = uniform(new THREE.Vector4());
  object.add(glow.mesh(lampMaterial(state), { name: 'crossingLamps' }));
  object.add(arms);

  const pivots = GATES.map((g) => new THREE.Matrix4().compose(new THREE.Vector3(g.sx * GATE.x, GATE.y, g.sz * CROSSING.south.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), g.sx > 0 ? Math.PI : 0), new THREE.Vector3(1, 1, 1)));
  const rot = new THREE.Matrix4(), out = new THREE.Matrix4();
  const update = ({ time, rail }) => {
    const c = rail.crossing, [a, b] = lampGlow(c), dir = c.closure?.dir ?? 0;
    const arrow = !c.closure ? 0 : c.active ? 1 - Math.exp(-c.elapsed / 0.08) : Math.exp(-(c.elapsed - (c.closure.phases[4][2] - c.closure.start)) / TAU);
    state.value.set(a, b, dir < 0 ? arrow : 0, dir > 0 ? arrow : 0);
    GATES.forEach((g, i) => {
      // 潮風によるごく小さな震え。時刻だけの関数
      const sway = Math.sin(time * 1.9 + i * 2.1) * 0.0016 + Math.sin(time * 4.7 + i) * 0.0007;
      arms.setMatrixAt(i, out.copy(pivots[i]).multiply(rot.makeRotationZ((1 - c[g.key]) * GATE.open + sway)));
    });
    arms.instanceMatrix.needsUpdate = true;
  };
  /** 下りている遮断桿だけを歩行の障害物にする */
  const getDynamicColliders = (rail) => GATES.filter((g) => rail.crossing[g.key] > 0.55).map((g) => ({ type: 'box', cx: g.sx * (GATE.x - GATE.length / 2), cz: g.sz * CROSSING.south.z, hx: GATE.length / 2, hz: 0.1, angle: 0, y0: 0.4, y1: 1.4 }));

  return { object, colliders, update, getDynamicColliders };
}
