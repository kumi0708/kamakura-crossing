/**
 * 道ばたの設備: 電柱と電線、標識、カーブミラー、柵、照明、自動販売機など
 *
 * ・電線は中心線だけを持つ管として積み、太さは頂点シェーダーで決める (thinLine)。1 画素を下回る距離では
 *   太らせた分だけ薄くし、海と空を横切る線が途切れもちらつきもしない
 * ・標識・案内板・自動販売機・灯具の面は 1 枚のアトラス + 1 マテリアル (info = u, v, 夜の発光, 粗さ)
 */
import { CanvasTexture, SRGBColorSpace, Group, MeshStandardNodeMaterial } from 'three/webgpu';
import { Fn, attribute, texture, vec2, vec3, vec4, float, max, mix, clamp, pow, length, positionGeometry, normalGeometry, positionPrevious, varying, cameraPosition, cameraProjectionMatrix, screenSize, sin, smoothstep, normalize } from 'three/tsl';
import { UTILITY_POLES, WIRE_RUNS, STAIRS, PARK, groundY, stairsY, seawallZ, r134Z, railZ, roadX, roadHalfWidth, corridorSD, sideRoadNearest } from './layout.js';
import { Kit, townMaterials, rng, lin, mul, add, sub, nrm, crs, lerp3, railing, PLOTS, buildingSD, floorLevel, traceEdge, eastEdgeX, westEdgeX } from './buildings.js';

// ───────────────────────── アトラス ─────────────────────────

const A = 2048;
const CELL = {
  noParking: [0, 0, 384, 384], cross: [384, 0, 384, 384], stop: [768, 0, 384, 384], route: [1152, 0, 384, 384], hydrant: [1536, 0, 384, 384],
  mapA: [0, 384, 832, 640], mapB: [832, 384, 640, 640], garbage: [1472, 384, 420, 300], plate: [1472, 684, 160, 260], poster: [1632, 684, 260, 260], hydrantPlate: [1472, 944, 420, 80],
  vend: [0, 1024, 560, 1024], manA: [560, 1024, 400, 400], manB: [960, 1024, 400, 400], beach: [560, 1424, 400, 300], white: [1960, 1960, 64, 64], tube: [1400, 1424, 200, 60],
};
const FONT = '"Hiragino Sans","Hiragino Kaku Gothic ProN","Noto Sans JP","Yu Gothic",sans-serif', ROUND = '"Hiragino Maru Gothic ProN","Hiragino Sans","Noto Sans JP",sans-serif';

function drawAtlas() {
  const cv = document.createElement('canvas'); cv.width = cv.height = A; const c = cv.getContext('2d'), r = rng(4242);
  c.fillStyle = '#8a8a86'; c.fillRect(0, 0, A, A); c.textAlign = 'center'; c.textBaseline = 'middle';
  const cell = (n, fn) => { const [x, y, w, h] = CELL[n]; c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip(); c.translate(x, y); fn(w, h); c.restore(); };
  /** 日焼け・雨だれ・錆の汚れを重ねる */
  const age = (w, h, k = 1) => {
    c.globalCompositeOperation = 'source-over'; c.fillStyle = `rgba(232,224,204,${0.10 * k})`; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 46 * k; i++) { const x = r() * w, y = r() * h, l = r.range(0.05, 0.35) * h, g = c.createLinearGradient(0, y, 0, y + l); g.addColorStop(0, `rgba(82,62,40,${r.range(0.03, 0.14) * k})`); g.addColorStop(1, 'rgba(82,62,40,0)'); c.fillStyle = g; c.fillRect(x, y, r.range(1, 5), l); }
    for (let i = 0; i < 70 * k; i++) { c.fillStyle = `rgba(${r() < 0.5 ? '110,56,22' : '60,58,50'},${r.range(0.08, 0.4)})`; c.beginPath(); c.arc(r() * w, r() * h, r.range(0.5, 2.6), 0, 7); c.fill(); }
  };
  const text = (t, x, y, px, col = '#222', w = 700, font = FONT, max) => { c.font = `${w} ${px}px ${font}`; c.fillStyle = col; c.fillText(t, x, y, max); };
  cell('noParking', (w) => { c.fillStyle = '#eceae2'; c.fillRect(0, 0, w, w); const m = w / 2; c.fillStyle = '#b3262a'; c.beginPath(); c.arc(m, m, 186, 0, 7); c.fill(); c.fillStyle = '#24508f'; c.beginPath(); c.arc(m, m, 142, 0, 7); c.fill(); c.save(); c.translate(m, m); c.rotate(Math.PI / 4); c.fillStyle = '#b3262a'; c.fillRect(-150, -21, 300, 42); c.restore(); age(w, w, 1.2); });
  cell('cross', (w) => { // 横断歩道: 青地に白い三角と歩行者
    c.fillStyle = '#eceae2'; c.fillRect(0, 0, w, w); c.fillStyle = '#23549a'; c.fillRect(8, 8, w - 16, w - 16); c.fillStyle = '#efede6'; c.beginPath(); c.moveTo(w / 2, 62); c.lineTo(w - 46, w - 44); c.lineTo(46, w - 44); c.fill();
    c.strokeStyle = c.fillStyle = '#1b2430'; c.lineCap = 'round'; c.lineJoin = 'round'; c.beginPath(); c.arc(198, 156, 17, 0, 7); c.fill(); c.lineWidth = 27; c.beginPath(); c.moveTo(194, 192); c.lineTo(188, 244); c.stroke(); c.lineWidth = 17; c.beginPath(); c.moveTo(188, 246); c.lineTo(218, 280); c.lineTo(228, 318); c.moveTo(186, 246); c.lineTo(168, 286); c.lineTo(140, 312); c.stroke(); c.lineWidth = 12; c.beginPath(); c.moveTo(198, 192); c.lineTo(226, 214); c.lineTo(242, 206); c.moveTo(188, 194); c.lineTo(164, 216); c.lineTo(158, 240); c.stroke();
    c.fillStyle = '#1b2430'; for (let i = 0; i < 5; i++) c.fillRect(84 + i * 46, 325, 26, 9); age(w, w); });
  cell('stop', (w) => { c.fillStyle = '#eceae2'; c.fillRect(0, 0, w, w); c.fillStyle = '#b5232a'; c.beginPath(); c.moveTo(34, 30); c.lineTo(w - 34, 30); c.lineTo(w / 2, w - 38); c.fill(); text('止まれ', w / 2, 116, 78, '#f3f1ea', 800); age(w, w, 1.1); });
  cell('route', (w) => { c.fillStyle = '#eceae2'; c.fillRect(0, 0, w, w); c.fillStyle = '#22509a'; c.lineJoin = 'round'; c.strokeStyle = '#22509a'; c.lineWidth = 74; c.beginPath(); c.moveTo(66, 74); c.quadraticCurveTo(w / 2, 40, w - 66, 74); c.lineTo(w / 2, w - 62); c.closePath(); c.fill(); c.stroke(); text('国 道', w / 2, 84, 46, '#f1efe8'); text('134', w / 2, 178, 132, '#f1efe8', 800); text('ROUTE', w / 2, 272, 32, '#f1efe8'); age(w, w); });
  cell('hydrant', (w) => { c.fillStyle = '#b3262a'; c.fillRect(0, 0, w, w); c.strokeStyle = '#efece4'; c.lineWidth = 14; c.beginPath(); c.arc(w / 2, w / 2, 172, 0, 7); c.stroke(); ['消', '火', '栓'].forEach((t, i) => text(t, w / 2, 92 + i * 100, 92, '#f2efe6', 800)); age(w, w, 1.3); });
  cell('hydrantPlate', (w, h) => { c.fillStyle = '#e9e5d8'; c.fillRect(0, 0, w, h); text('消火栓 直下 五米', w / 2, h / 2, 40, '#9a2a26'); });
  const mapBase = (w, h, sea, land) => { c.fillStyle = land; c.fillRect(0, 0, w, h); c.fillStyle = sea; c.beginPath(); c.moveTo(0, h * 0.72); c.bezierCurveTo(w * 0.3, h * 0.62, w * 0.55, h * 0.66, w, h * 0.55); c.lineTo(w, h); c.lineTo(0, h); c.fill(); };
  cell('mapA', (w, h) => { // 案内図 (独自の略図)
    c.fillStyle = '#e9e6da'; c.fillRect(0, 0, w, h); c.save(); c.translate(26, 92); c.beginPath(); c.rect(0, 0, w - 52, h - 118); c.clip(); const W = w - 52, H = h - 118; mapBase(W, H, '#8fbcd0', '#dfe3c6');
    c.strokeStyle = '#f4eebf'; c.lineWidth = 9; c.beginPath(); c.moveTo(0, H * 0.72 + 9); c.bezierCurveTo(W * 0.3, H * 0.62 + 9, W * 0.55, H * 0.66 + 9, W, H * 0.55 + 9); c.stroke();
    c.fillStyle = '#a9c188'; for (let i = 0; i < 14; i++) { c.beginPath(); c.ellipse(r() * W, r() * H * 0.45, r.range(24, 80), r.range(14, 36), r(), 0, 7); c.fill(); }
    c.fillStyle = '#d5c5ad'; for (let i = 0; i < 90; i++) { const x = r() * W, y = r() * H * 0.55; c.fillRect(x, y, r.range(8, 22), r.range(7, 16)); }
    const curve = (o, lw, col, dash = []) => { c.strokeStyle = col; c.lineWidth = lw; c.setLineDash(dash); c.beginPath(); c.moveTo(0, H * 0.72 + o); c.bezierCurveTo(W * 0.3, H * 0.62 + o, W * 0.55, H * 0.66 + o, W, H * 0.55 + o); c.stroke(); c.setLineDash([]); };
    curve(-22, 15, '#e8b45a'); curve(-44, 9, '#454542'); curve(-44, 5, '#f2efe6', [13, 11]);
    c.strokeStyle = '#f7f4ea'; c.lineWidth = 12; c.beginPath(); c.moveTo(W * 0.52, H * 0.6); c.bezierCurveTo(W * 0.51, H * 0.44, W * 0.42, H * 0.28, W * 0.30, 0); c.stroke(); c.lineWidth = 7; c.beginPath(); c.moveTo(W * 0.48, H * 0.38); c.bezierCurveTo(W * 0.6, H * 0.3, W * 0.8, H * 0.34, W, H * 0.24); c.moveTo(0, H * 0.3); c.bezierCurveTo(W * 0.15, H * 0.36, W * 0.28, H * 0.2, W * 0.37, H * 0.22); c.stroke();
    c.fillStyle = '#c42f2c'; c.beginPath(); c.arc(W * 0.5, H * 0.52, 12, 0, 7); c.fill(); text('現在地', W * 0.5 + 62, H * 0.51, 26, '#c42f2c'); text('潮 騒 の 海', W * 0.42, H * 0.86, 40, '#33607c', 600, ROUND); text('潮見公園', W * 0.33, H * 0.5, 20, '#3f5a2e'); text('至 島', 44, H * 0.58, 20); text('至 岬', W - 44, H * 0.42, 20); c.restore();
    c.fillStyle = '#2f5d4a'; c.fillRect(0, 0, w, 76); text('潮見坂 周辺案内図', w / 2, 40, 44, '#f1eee2', 700, ROUND); age(w, h, 1.6); });
  cell('mapB', (w, h) => { // 海辺の散歩道
    mapBase(w, h, '#6fa3bd', '#ead9b0'); for (let i = 0; i < 9; i++) { c.strokeStyle = 'rgba(240,246,246,.55)'; c.lineWidth = 3; c.beginPath(); for (let x = 0; x <= w; x += 12) c.lineTo(x, h * 0.75 + i * 17 + Math.sin(x * 0.045 + i) * 5); c.stroke(); }
    c.fillStyle = '#7e9d62'; c.beginPath(); c.moveTo(0, h * 0.42); c.bezierCurveTo(w * 0.2, h * 0.2, w * 0.4, h * 0.38, w * 0.56, h * 0.3); c.bezierCurveTo(w * 0.8, h * 0.18, w * 0.9, h * 0.3, w, h * 0.22); c.lineTo(w, 0); c.lineTo(0, 0); c.fill(); c.fillStyle = '#54774c'; c.beginPath(); c.ellipse(w * 0.16, h * 0.86, 74, 30, 0, 0, 7); c.fill(); text('島', w * 0.16, h * 0.86, 30, '#f1eee2');
    c.strokeStyle = '#a8512e'; c.lineWidth = 6; c.setLineDash([14, 10]); c.beginPath(); c.moveTo(w * 0.05, h * 0.62); c.bezierCurveTo(w * 0.35, h * 0.5, w * 0.6, h * 0.58, w * 0.95, h * 0.46); c.stroke(); c.setLineDash([]); [['展望台', 0.24, 0.5], ['踏切', 0.55, 0.5], ['砂浜', 0.78, 0.6]].forEach(([t, x, y], i) => { c.fillStyle = '#a8512e'; c.beginPath(); c.arc(w * x, h * y, 17, 0, 7); c.fill(); text(String(i + 1), w * x, h * y + 1, 22, '#fff'); text(t, w * x, h * y - 34, 25, '#3b2d20'); });
    c.fillStyle = '#efe7d0'; c.fillRect(30, 26, w - 60, 74); text('海辺の散歩道', w / 2, 64, 44, '#6b3a22', 700, ROUND); c.strokeStyle = '#6b4a30'; c.lineWidth = 18; c.strokeRect(0, 0, w, h); age(w, h, 2); });
  cell('garbage', (w, h) => { c.fillStyle = '#e6e3d6'; c.fillRect(0, 0, w, h); c.fillStyle = '#3c6b52'; c.fillRect(0, 0, w, 64); text('ごみ集積所', w / 2, 34, 42, '#f2f0e4'); text('燃えるごみ  月・木', w / 2, 112, 34); text('燃えないごみ  第2水', w / 2, 166, 32); text('朝8時までに 出してください', w / 2, 226, 28, '#a22f28'); text('潮見町内会', w * 0.75, 274, 24); age(w, h, 1.6); });
  cell('plate', (w, h) => { c.fillStyle = '#d9dcd6'; c.fillRect(0, 0, w, h); c.strokeStyle = '#2f4a6b'; c.lineWidth = 6; c.strokeRect(6, 6, w - 12, h - 12); ['潮', '見'].forEach((t, i) => text(t, w / 2, 46 + i * 56, 50, '#2f4a6b')); text('27', w / 2, 168, 58, '#2f4a6b', 800); text('左 3', w / 2, 224, 34, '#2f4a6b'); age(w, h, 1.4); });
  cell('poster', (w, h) => { // 剥がした貼り紙の跡
    c.fillStyle = '#b9b3a4'; c.fillRect(0, 0, w, h); for (let i = 0; i < 26; i++) { c.fillStyle = `rgba(${r.pick(['226,221,208', '205,198,180', '238,234,222', '150,143,128'])},${r.range(0.4, 0.95)})`; c.beginPath(); const x = r() * w, y = r() * h; c.moveTo(x, y); for (let j = 0; j < 7; j++) c.lineTo(x + r.range(-60, 60), y + r.range(-50, 50)); c.fill(); } c.fillStyle = 'rgba(160,60,50,.55)'; c.fillRect(22, 20, 120, 24); c.fillStyle = 'rgba(40,40,40,.4)'; for (let i = 0; i < 5; i++) c.fillRect(24, 60 + i * 18, r.range(50, 130), 6); age(w, h, 1.8); });
  cell('beach', (w, h) => { c.fillStyle = '#e8e6da'; c.fillRect(0, 0, w, h); c.fillStyle = '#2b5f86'; c.fillRect(0, 0, w, 70); text('海をきれいに', w / 2, 38, 42, '#f0eee4', 700, ROUND); text('ごみは 持ち帰りましょう', w / 2, 124, 30); text('花火は 夜九時まで', w / 2, 176, 30); c.strokeStyle = '#2b5f86'; c.lineWidth = 6; for (let i = 0; i < 2; i++) { c.beginPath(); for (let x = 20; x < w - 20; x += 6) c.lineTo(x, 232 + i * 22 + Math.sin(x * 0.07) * 8); c.stroke(); } age(w, h, 2); });
  cell('vend', (w, h) => { // 自動販売機 (架空の銘柄)
    const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#e9eef0'); g.addColorStop(1, '#cfdadd'); c.fillStyle = g; c.fillRect(0, 0, w, h); c.fillStyle = '#1f6f93'; c.fillRect(0, 0, w, 92); c.fillStyle = '#f0f4f2'; for (let i = 0; i < 2; i++) { c.beginPath(); c.moveTo(0, 92); for (let x = 0; x <= w; x += 8) c.lineTo(x, 80 - i * 14 + Math.sin(x * 0.035 + i * 2) * 9); c.lineTo(w, 92); c.globalAlpha = 0.9 - i * 0.5; c.fill(); } c.globalAlpha = 1; text('しおさい', w / 2, 38, 50, '#f3f6f4', 800, ROUND);
    c.fillStyle = '#24343c'; c.fillRect(22, 108, w - 44, 470); c.fillStyle = '#eef3f0'; c.fillRect(30, 116, w - 60, 454); const cols = ['#c93a35', '#e2a12f', '#2f7a4d', '#2a62a5', '#eceae0', '#6b3e2a', '#58a7b9', '#d9723a', '#3b3b40', '#93b43c'];
    for (let j = 0; j < 3; j++) { for (let i = 0; i < 8; i++) { const x = 46 + i * 60, y = 134 + j * 150, k = cols[(i * 3 + j * 5) % 10]; c.fillStyle = k; c.fillRect(x, y, 42, 88); c.fillStyle = 'rgba(255,255,255,.35)'; c.fillRect(x + 6, y, 7, 88); c.fillStyle = 'rgba(0,0,0,.22)'; c.fillRect(x + 33, y, 9, 88); c.fillStyle = '#f4f2e8'; c.fillRect(x + 5, y + 26, 32, 30); text(['潮', '茶', '凪', '珈', '水', '麦', '桃', '柑'][(i + j * 3) % 8], x + 21, y + 42, 24, k === '#eceae0' ? '#333' : k, 800); c.fillStyle = '#c9ccc8'; c.fillRect(x, y - 5, 42, 5); } c.fillStyle = '#1d2a30'; c.fillRect(30, 226 + j * 150, w - 60, 34); for (let i = 0; i < 8; i++) { text('110', 67 + i * 60, 236 + j * 150, 15, '#e9efe9'); c.fillStyle = i % 5 === 3 ? '#d9542f' : '#4fb06b'; c.fillRect(50 + i * 60, 245 + j * 150, 34, 10); } }
    c.fillStyle = '#b9c4c6'; c.fillRect(380, 596, 150, 210); c.fillStyle = '#2b2f31'; c.fillRect(400, 612, 60, 12); c.fillRect(400, 640, 110, 44); text('120', 455, 662, 34, '#ff5a3a'); c.fillStyle = '#80898b'; c.beginPath(); c.arc(490, 618, 13, 0, 7); c.fill(); c.fillStyle = '#3a3f41'; c.fillRect(404, 720, 96, 56);
    text('つめた〜い', 190, 640, 52, '#1f6f93', 800, ROUND); text('潮風の ひとやすみ', 190, 706, 32, '#456', 600, ROUND); c.fillStyle = '#23292b'; c.fillRect(40, 846, 480, 112); c.fillStyle = '#4a5356'; c.fillRect(48, 852, 464, 46); c.fillStyle = '#8b9597'; c.fillRect(0, 990, w, 34); age(w, h, 0.6); });
  const manhole = (n, deep) => cell(n, (w) => { // 独自の波柄
    c.fillStyle = '#4b4a46'; c.fillRect(0, 0, w, w); const m = w / 2; c.strokeStyle = '#26251f'; c.lineWidth = 12; c.beginPath(); c.arc(m, m, 188, 0, 7); c.stroke(); c.strokeStyle = '#757269'; c.lineWidth = 7; c.beginPath(); c.arc(m, m, 174, 0, 7); c.stroke(); c.save(); c.beginPath(); c.arc(m, m, 168, 0, 7); c.clip();
    if (deep) for (let j = -6; j < 7; j++) for (let i = -6; i < 7; i++) for (const [rr, col] of [[27, '#777469'], [19, '#2c2a25'], [12, '#716e64'], [5, '#2c2a25']]) { c.strokeStyle = col; c.lineWidth = 5; c.beginPath(); c.arc(m + i * 54 + (j & 1) * 27, m + j * 27 + 14, rr, Math.PI, 0); c.stroke(); } // 青海波
    else for (let j = 0; j < 12; j++) { c.strokeStyle = j & 1 ? '#2c2a25' : '#777469'; c.lineWidth = 9; c.beginPath(); for (let x = 0; x <= w; x += 6) c.lineTo(x, 28 + j * 31 + Math.sin(x * 0.047 + j * 0.9) * 12); c.stroke(); }
    c.restore(); c.fillStyle = '#2a2822'; c.beginPath(); c.arc(m, m, 34, 0, 7); c.fill(); text(deep ? '雨水' : '汚水', m, m + 1, 27, '#8a877b'); age(w, w, 1.6); });
  manhole('manA', true); manhole('manB', false);
  cell('white', (w) => { c.fillStyle = '#fff'; c.fillRect(0, 0, w, w); }); cell('tube', (w, h) => { c.fillStyle = '#d9d8cf'; c.fillRect(0, 0, w, h); c.fillStyle = '#fff'; c.fillRect(8, 12, w - 16, 14); c.fillRect(8, 34, w - 16, 14); });
  const t = new CanvasTexture(cv); t.colorSpace = SRGBColorSpace; t.anisotropy = 8; return t;
}
/** セル内の相対座標 → info 属性 */
const at = (n, u, v, glow = 0, rough = 0.5) => { const [x, y, w, h] = CELL[n]; return [(x + 1 + (w - 2) * u) / A, 1 - (y + 1 + (h - 2) * (1 - v)) / A, glow, rough]; };
const ONE = [1, 1, 1];
/** アトラスの四角形 (a,b,c,d は表から見て左下から反時計回り) */
const face = (g, a, b, c, d, n, { glow = 0, rough = 0.5, col = ONE } = {}) => g.quad(a, b, c, d, col, [at(n, 0, 0, glow, rough), at(n, 1, 0, glow, rough), at(n, 1, 1, glow, rough), at(n, 0, 1, glow, rough)]);

function atlasMaterial(U) {
  const m = new MeshStandardNodeMaterial(); m.name = 'town:atlas'; const i = attribute('info', 'vec4'), t = texture(drawAtlas(), vec2(i.x, i.y)).rgb.mul(attribute('color', 'vec3'));
  m.colorNode = t; m.roughnessNode = i.w; m.metalnessNode = float(0); m.emissiveNode = t.mul(i.z).mul(smoothstep(0.15, 0.6, U.night)); return m;
}
/** 電線。頂点は中心線にあり、法線方向へ実寸か約 0.8 画素の太い方だけ膨らませる。info = (半径, 揺れの重み, 位相, 0) */
/**
 * 細い線を、どの距離でも滑らかな 1 本に見せる (架線など他のモジュールからも使う)
 *
 * ・画面上の半幅が minPx 画素を割らないよう頂点を外へ広げ、広げた割合だけ不透明度を下げて背景へ溶かす
 * ・広げた量は視点ごとに変わるので、前フレームの位置も同じ値で上書きする。これを省くと速度バッファに偽の
 *   動きが入り、時間方向のアンチエイリアスが履歴をずらして線が数珠状に千切れる
 *
 * @param {NodeMaterial} m 対象の素材 (positionNode / opacityNode / 影の位置を設定する)
 * @param {{radius, center?, normal?, minPx?, floor?, shadowRadius?}} o radius: 実際の半径 (m)。0 以下の頂点は元の位置のまま描く
 */
export function thinLine(m, { radius, center = positionGeometry, normal = normalGeometry, minPx = 0.62, floor = 0.34, shadowRadius = 0.014 }) {
  const px = length(cameraPosition.sub(center)).mul(2).div(cameraProjectionMatrix.element(1).y.mul(screenSize.y)), least = px.mul(minPx), solid = radius.lessThanEqual(0);
  const wide = solid.select(float(0), max(radius, least)), cover = varying(solid.select(float(1), clamp(pow(radius.max(1e-5).div(least), 0.7), floor, 1)));
  m.positionNode = Fn(() => { const p = center.add(normal.mul(wide)).toVar(); positionPrevious.assign(p); return p; })();
  m.castShadowPositionNode = center.add(normal.mul(solid.select(float(0), max(radius, float(shadowRadius)))));
  m.opacityNode = cover; m.transparent = true; m.depthWrite = true; return px;
}

/** info = (半径, 揺れの重み, 位相, 種別)。種別 1 = らせん巻き: 遠くでは痩せて消える / 2 = 束の本線: 代わりに太る */
function wireMaterial(U) {
  const m = new MeshStandardNodeMaterial(); m.name = 'town:wire'; const i = attribute('info', 'vec4'), n = attribute('normal', 'vec3');
  const w = normalize(U.wind.add(vec3(1e-4, 0, 0))), t = U.time, s = sin(t.mul(1.7).add(i.z)).mul(0.65).add(sin(t.mul(2.9).add(i.z.mul(1.7))).mul(0.35));
  const c = positionGeometry.add(w.mul(s.mul(0.035)).add(vec3(0, 1, 0).mul(sin(t.mul(2.3).add(i.z.mul(2.1))).mul(0.012))).mul(i.y).mul(U.windPower));
  const px = length(cameraPosition.sub(c)).mul(2).div(cameraProjectionMatrix.element(1).y.mul(screenSize.y)), away = smoothstep(0.003, 0.0085, px), helix = i.w.equal(1), core = i.w.equal(2);
  thinLine(m, { center: c, normal: n, radius: helix.select(i.x.mul(away.oneMinus()).sub(away.greaterThan(0.98).select(float(1), float(0))), core.select(mix(i.x, float(0.03), away), i.x)) });
  m.opacityNode = m.opacityNode.mul(varying(helix.select(away.oneMinus(), float(1))));
  m.colorNode = vec4(attribute('color', 'vec3'), 1); m.roughnessNode = helix.select(float(1), float(0.72)); m.metalnessNode = float(0); return m;
}

// ───────────────────────── 電線 ─────────────────────────

/** 細部の量 (画質設定の detail) */
let D = 1;
const BLACK = lin(0x1d1e20), HV = lin(0x2a2d30), ROPE = lin(0x9b9588);
const sagPoint = (a, b, sag, t) => { const p = lerp3(a, b, t); p[1] -= 4 * sag * t * (1 - t); return p; };

class Wires {
  constructor(geo, fine) { this.g = geo; this.fine = fine; this.phase = 0; }
  /** 折れ線の管 (中心線 + 放射法線) */
  line(pts, r, seg, col, weight = () => 0, kind = 0) {
    const g = kind === 1 ? this.fine : this.g, n = pts.length, base = g.count, ph = (this.phase += 1.37) % 6.28; let s = null;
    for (let j = 0; j < n; j++) { const d = nrm(sub(pts[Math.min(n - 1, j + 1)], pts[Math.max(0, j - 1)])); s = s ? nrm(sub(s, mul(d, s[0] * d[0] + s[1] * d[1] + s[2] * d[2]))) : nrm(crs(d, Math.abs(d[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0])); const u = crs(s, d), w = weight(j / (n - 1)); for (let i = 0; i < seg; i++) { const a = (i / seg) * 6.28318; g.vert(pts[j], add(mul(s, Math.cos(a)), u, Math.sin(a)), col, [r, w, ph, kind]); } }
    for (let j = 0; j < n - 1; j++) for (let i = 0; i < seg; i++) { const a = base + j * seg + i, b = base + j * seg + ((i + 1) % seg); g.i.push(a, a + seg, b, b, a + seg, b + seg); }
  }
  /** 懸垂曲線の 1 径間 */
  span(a, b, sag, r = 0.012, col = BLACK, { seg = 4, n, kind = 0 } = {}) {
    const L = Math.hypot(...sub(b, a)), m = n ?? Math.max(4, Math.min(16, Math.round(L / 2.6))), k = Math.min(1.2, L / 32); this.line(Array.from({ length: m + 1 }, (_, i) => sagPoint(a, b, sag, i / m)), r, seg, col, (t) => 4 * t * (1 - t) * k, kind);
  }
  /** 通信ケーブルの束: 本線 + 支持線 + らせん巻き */
  bundle(a, b, sag, near = true, r = 0.021) {
    const L = Math.hypot(...sub(b, a)), wrap = near && D > 0.5; this.span(a, b, sag, near ? r : r * 1.5, BLACK, { seg: wrap ? 6 : 4, kind: near ? 2 : 0 }); if (!near) return; const up = [0, 0.052, 0], ph = this.phase; this.span(add(a, up), add(b, up), sag, 0.008, HV); if (!wrap) return;
    this.phase = ph - 1.37; const turns = Math.round(L / (D > 0.8 ? 0.34 : 0.5)), m = turns * (D > 0.8 ? 6 : 5), d = nrm(sub(b, a)), s = nrm(crs(d, [0, 1, 0])), u = crs(s, d), k = Math.min(1.2, L / 32), R = 0.045;
    this.line(Array.from({ length: m + 1 }, (_, i) => { const t = i / m, w = t * turns * 6.28318, p = sagPoint(a, b, sag, t); return add(add(add(p, up, 0.5), s, Math.cos(w) * R * 0.8), u, Math.sin(w) * R); }), 0.0075, 3, BLACK, (t) => 4 * t * (1 - t) * k, 1); this.phase = ph;
  }
}

// ───────────────────────── 電柱 ─────────────────────────

const GALV = [1, 1, 1], PORCELAIN = lin(0xe9e7df);
/** 脇道に沿う小柱 (丘の家々への引込用に本モジュールで追加) */
const EXTRA_POLES = [20, 47, 78].map((x, i) => { let z = -40; while (sideRoadNearest(x, z).d > 3.25) z += 0.05; return { id: `side${i}`, x, z, h: 9.4, transformer: i === 1 }; });
const RUNS = [...WIRE_RUNS, ['hill1', ...EXTRA_POLES.map((p) => p.id)]];

function insulator(k, p, s = 1) { k.trim.cyl(p, add(p, [0, 0.05 * s, 0]), 0.018 * s, 0.018 * s, 6, lin(0x7b7f80)); for (const [y, r] of [[0.07, 0.055], [0.125, 0.048]]) k.trim.ell(add(p, [0, y * s, 0]), r * s, 0.024 * s, r * s, 8, 4, PORCELAIN); k.trim.cyl(add(p, [0, 0.13 * s, 0]), add(p, [0, 0.19 * s, 0]), 0.026 * s, 0.022 * s, 7, PORCELAIN, { cap: '1' }); }

function buildPoles(k, W, colliders) {
  const poles = new Map(); for (const p of [...UTILITY_POLES, ...EXTRA_POLES]) poles.set(p.id, { ...p, g: groundY(p.x, p.z), arms: new Map() });
  // 径間の向きから腕金の向きを決める
  RUNS.forEach((run, ri) => run.forEach((id, i) => { const p = poles.get(id), a = poles.get(run[Math.max(0, i - 1)]), b = poles.get(run[Math.min(run.length - 1, i + 1)]), d = nrm([b.x - a.x, 0, b.z - a.z]); p.arms.set(ri, { S: [-d[2], 0, d[0]], dy: -0.62 * p.arms.size, D: d }); }));
  const rnd = rng(55);
  for (const p of poles.values()) {
    const { x, z, g, h } = p, r0 = 0.165, r1 = r0 - h / 150, rad = (y) => r0 + (r1 - r0) * (y / h), P = (y) => [x, g + y, z], col = mul(lin(0xe6dfcf), rnd.range(0.9, 1.08)), near = D > 0.8 ? Math.abs(x) < 60 && z > -70 : D > 0.45 && Math.abs(x) < 14 && z > -40, first = [...p.arms.values()][0];
    p.P = P; p.rad = rad;
    const cuts = [-0.6, 0.35, 2.6, 5.2, 7.6, h]; for (let i = 0; i < cuts.length - 1; i++) k.conc.cyl(P(cuts[i]), P(cuts[i + 1]), rad(Math.max(0, cuts[i])), rad(cuts[i + 1]), near ? 16 : 9, i === 0 ? mul(col, 0.72) : col, { cap: i === cuts.length - 2 ? '1' : '', col1: col });
    for (let y = 1.9, i = 0; y < h - 0.9; y += 0.45, i++) { const s = i % 2 ? 1 : -1, d = first.D, a = add(P(y), d, s * rad(y) * 0.9); if (D < 0.4 && i % 2) continue; k.galv.beam(a, add(a, d, s * 0.16), 0.016, 0.016, mul(GALV, 0.8)); if (near) k.galv.beam(add(a, d, s * 0.155), add(add(a, d, s * 0.155), [0, 0.035, 0]), 0.016, 0.016, mul(GALV, 0.8)); }
    for (const [ri, a] of p.arms) { // 腕金: 高圧 3 線
      const y = h - 0.32 + a.dy, S = a.S, o = add(P(y), a.D, rad(y) + 0.04); k.galv.beam(add(o, S, -0.86), add(o, S, 0.86), 0.075, 0.075, GALV); if (near || p.transformer) k.galv.beam(add(add(P(y), a.D, -rad(y) - 0.04), S, -0.86), add(add(P(y), a.D, -rad(y) - 0.04), S, 0.86), 0.075, 0.075, GALV);
      for (const s of [-1, 1]) k.galv.beam(add(o, S, s * 0.56), add(P(y - 0.55), a.D, rad(y) + 0.02), 0.03, 0.012, mul(GALV, 0.85));
      k.galv.cyl(P(y - 0.05), P(y + 0.05), rad(y) + 0.012, rad(y) + 0.012, 12, mul(GALV, 0.8)); a.hv = [-0.76, 0.12, 0.76].map((s) => { const q = add(add(o, S, s), [0, 0.04, 0]); insulator(k, q, 1.15); return add(q, [0, 0.2, 0]); });
      // 低圧 2 線: 縦に並ぶ碍子
      const side = ri === 0 ? 1 : -1, y2 = h - 2.15 + a.dy; a.lv = [0, -0.3].map((dy) => { const q = add(P(y2 + dy), S, side * (rad(y2) + 0.09)); k.galv.beam(add(P(y2 + dy), S, side * rad(y2) * 0.8), q, 0.03, 0.03, GALV); k.trim.cyl(add(q, [0, -0.05, 0]), add(q, [0, 0.05, 0]), 0.045, 0.045, 8, PORCELAIN, { cap: '01' }); return add(q, S, side * 0.05); });
      // 通信: 支持金物
      const drop = p.comm ?? (p.id === 'eastA' ? 5.3 : 4.35), y3 = h - drop + a.dy * 0.4; a.comm = [0, -0.52].map((dy, i) => { const q = add(P(y3 + dy), S, -side * (rad(y3) + 0.13)); k.galv.beam(add(P(y3 + dy), S, -side * rad(y3) * 0.8), q, 0.04, 0.05, GALV); return q; });
      a.low = add(P(y3 - 1.25), S, -side * (rad(y3) + 0.06)); k.galv.beam(P(y3 - 1.25), a.low, 0.04, 0.04, GALV);
    }
    if (p.transformer) { // 柱上変圧器
      const S = first.S, D = first.D, y = h - 2.0; for (const s of near ? [-1, 1] : [1]) { const c = add(P(y), S, s * 0.47), gc = mul(lin(0x9aa3a5), 1); k.trim.cyl(add(c, [0, -0.42, 0]), add(c, [0, 0.4, 0]), 0.26, 0.26, 18, gc, { cap: '01' }); k.trim.cyl(add(c, [0, 0.4, 0]), add(c, [0, 0.47, 0]), 0.285, 0.27, 18, mul(gc, 0.92), { cap: '01' }); for (let i = 0; i < 9; i++) { const a = (i / 9) * 6.283; k.trim.beam(add(c, [Math.cos(a) * 0.275, -0.34, Math.sin(a) * 0.275]), add(c, [Math.cos(a) * 0.275, 0.3, Math.sin(a) * 0.275]), 0.012, 0.05, mul(gc, 0.85), { up: [Math.cos(a), 0, Math.sin(a)] }); } for (const q of [-0.12, 0.12]) { insulator(k, add(add(c, D, q), [0, 0.46, 0]), 1.1); W.line([add(add(c, D, q), [0, 0.68, 0]), add(add(P(h - 0.75), S, s * 0.5), D, q * 2), first.hv[s < 0 ? 0 : 2]], 0.01, 3, BLACK); } W.line([add(c, [0, -0.42, 0]), add(c, [0, -0.62, 0]), add(P(y - 0.55), S, s * 0.2), first.lv[1]], 0.012, 3, BLACK); }
      k.galv.beam(add(P(y - 0.46), S, -0.75), add(P(y - 0.46), S, 0.75), 0.09, 0.07, GALV);
    }
    // 街灯 (蛍光灯) は道の側へ
    if (!['stationA', 'eastC', 'side1'].includes(p.id)) {
      const e = 0.4, gx = corridorSD(x + e, z) - corridorSD(x - e, z), gz = corridorSD(x, z + e) - corridorSD(x, z - e); let d = nrm([-gx, 0, -gz]); if (p.id === 'crossW') d = nrm([1, 0, -0.55]); const y = 4.9, a = add(P(y), d, rad(y)), b = add(P(y + 0.32), d, 0.95), s = crs(d, [0, 1, 0]);
      k.galv.tube([a, add(P(y + 0.26), d, 0.4), b], 0.021, 6, GALV); const c = add(b, d, 0.26); k.trim.obox(add(c, [0, 0.03, 0]), mul(d, 0.33), [0, 0.035, 0], mul(s, 0.095), lin(0xd8d8d0)); const q = (i, j) => add(add(add(c, d, i * 0.31), s, j * 0.082), [0, -0.012, 0]); face(k.atlas, q(-1, -1), q(1, -1), q(1, 1), q(-1, 1), 'tube', { glow: 16, rough: 0.4, col: lin(0xf2f6ee) }); p.lamp = add(c, [0, -0.1, 0]);
    }
    // 番号札・貼り紙跡 (柱の曲面に沿わせる)
    const wrap = (n, y0, y1, a0, a1, lift) => { const m = 5; for (let i = 0; i < m; i++) { const f = (t) => { const a = a0 + (a1 - a0) * t; return [Math.sin(a), Math.cos(a)]; }, [s0, c0] = f(i / m), [s1, c1] = f((i + 1) / m), rr = rad(y0) + lift, q = (s, c, y) => [x + s * rr, g + y, z + c * rr]; k.atlas.quad(q(s0, c0, y0), q(s1, c1, y0), q(s1, c1, y1), q(s0, c0, y1), ONE, [at(n, i / m, 0, 0, 0.7), at(n, (i + 1) / m, 0, 0, 0.7), at(n, (i + 1) / m, 1, 0, 0.7), at(n, i / m, 1, 0, 0.7)]); } };
    const f0 = Math.PI + (p.id.startsWith('hill') ? 0.35 : 0); wrap('plate', 2.05, 2.42, f0 - 0.55, f0 + 0.55, 0.006); if (near) { wrap('poster', 1.25, 1.68, f0 - 0.2, f0 + 1.35, 0.004); wrap('poster', 1.05, 1.4, f0 + 2.2, f0 + 3.5, 0.004); }
    // 立ち上がりの保護管と支線
    if (near) { const d = first.S, a = rad(2) + 0.045; k.trim.cyl(add(P(-0.3), d, a), add(P(3.2), d, a * 0.97), 0.045, 0.045, 8, lin(0x8f938f)); k.trim.cyl(add(P(3.2), d, a * 0.97), add(P(h - 4.6), d, a * 0.9), 0.018, 0.018, 5, BLACK); for (const y of [0.6, 1.9, 3.0]) k.galv.cyl(P(y), P(y + 0.03), rad(y) + 0.006, rad(y) + 0.006, 12, GALV); }
    colliders.push({ type: 'circle', x, z, r: 0.22, y0: g - 0.5, y1: g + h });
  }
  // 端の柱は支線で引く
  for (const [id, other] of [['stationB', 'stationA'], ['eastC', 'eastB'], ['hill4', 'hill3'], ['side2', 'side1']]) { const p = poles.get(id), q = poles.get(other), d = nrm([p.x - q.x, 0, p.z - q.z]), a = p.P(p.h - 1.4), bx = p.x + d[0] * 3.4, bz = p.z + d[2] * 3.4, b = [bx, groundY(bx, bz), bz]; W.line([a, b], 0.012, 4, HV); k.trim.cyl(add(b, [0, -0.1, 0]), lerp3(b, a, 0.24), 0.03, 0.03, 7, lin(0xd9b52c), { cap: '1' }); }
  return poles;
}

function buildWires(k, W, poles) {
  RUNS.forEach((run, ri) => { for (let i = 0; i < run.length - 1; i++) {
    const p = poles.get(run[i]), q = poles.get(run[i + 1]), a = p.arms.get(ri), b = q.arms.get(ri), L = Math.hypot(p.x - q.x, p.z - q.z), near = L < 45 && Math.min(Math.abs(p.x), Math.abs(q.x)) < 30 && Math.max(p.z, q.z) > -64;
    if (ri < 2) W.span(add(p.P(p.h + a.dy * 0.2), [0, 0.02, 0]), add(q.P(q.h + b.dy * 0.2), [0, 0.02, 0]), L * 0.012, 0.012, HV);
    for (let j = 0; j < 3; j++) W.span(a.hv[j], b.hv[j], L * (0.016 + 0.002 * j), 0.0125, HV);
    for (let j = 0; j < 2; j++) W.span(a.lv[j], b.lv[j], L * (0.021 + 0.004 * j), 0.015, BLACK);
    W.bundle(a.comm[0], b.comm[0], L * 0.02, near); W.bundle(a.comm[1], b.comm[1], L * 0.024, near && L < 36);
    // 接続箱
    const c = sagPoint(a.comm[1], b.comm[1], L * 0.024, 1.1 / L), d = nrm(sub(b.comm[1], a.comm[1])); k.trim.cyl(add(c, d, -0.28), add(c, d, 0.28), 0.062, 0.062, 9, lin(0x26282a), { cap: '01' });
  } });
  const cw = poles.get('crossW'), ea = poles.get('eastA'), h1 = poles.get('hill1'), pk = poles.get('parkW');
  // 崖の角の小柱へ下りる太いケーブル。坂の上からは水平線のすぐ下を横切る
  const cx = 7.4, cz = -5.6, g = groundY(cx, cz), post = [cx, g + 1.75, cz]; k.galv.cyl([cx, g - 0.4, cz], [cx, g + 1.9, cz], 0.045, 0.04, 9, GALV, { cap: '1' });
  W.bundle(cw.arms.get(0).low, post, 0.62, true, 0.03); W.span(post, add(ea.P(3.2), [-0.16, 0, 0]), 0.3, 0.022);
  // 柱まわりの余長の輪
  for (const [s, r, y] of [[1, 0.42, 5.7], [-1, 0.34, 6.3], [1, 0.27, 6.9]]) { const c = add(cw.P(y), [s * 0.2, 0, 0.05]); W.line(Array.from({ length: 19 }, (_, i) => { const a = (i / 18) * 5.4 + 0.7; return add(c, [s * (0.12 + Math.sin(a) * r * 0.55 + r * 0.3), Math.cos(a) * r, Math.sin(a * 0.5) * 0.12]); }), 0.016, 4, BLACK); }
  k.trim.cyl(add(cw.P(6.15), [0.75, 0, 0.02]), add(cw.P(6.18), [1.4, 0, 0.02]), 0.075, 0.075, 10, lin(0x26282a), { cap: '01' });
  // 坂を斜めに渡る線
  W.span(h1.arms.get(1).lv[0], ea.arms.get(0).hv[0], 0.9, 0.013); W.bundle(add(h1.P(h1.h - 3.4), [0.2, 0, 0]), add(ea.P(ea.h - 3.1), [-0.2, 0, 0]), 1.05, true, 0.016); W.span(h1.P(h1.h - 2.9), add(ea.P(ea.h - 2.4), [-0.15, 0, 0]), 0.8, 0.012);
  W.span(h1.P(h1.h - 3.1), add(pk.P(pk.h - 2.9), [0.15, 0, 0]), 0.7, 0.012); W.span(h1.P(h1.h - 3.9), add(pk.P(pk.h - 3.6), [0.15, 0, 0]), 0.9, 0.014);
  // 引込線: 近い柱から軒下へ。途中で他の棟に当たる経路は使わない
  const all = [...poles.values()];
  for (const p of PLOTS) {
    if (Math.abs(p.cx) > 105 || p.type === 'clinic') continue; const y = floorLevel(p) + (p.type === 'villa' ? 6.0 : 5.0); let best = null;
    for (const q of all) for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const [ax, az] = p.toWorld(sx * (p.w / 2 - 0.7), sz * (p.d / 2 - 0.33)), d = Math.hypot(ax - q.x, az - q.z); if (d > 42 || (best && d > best.d)) continue; const a = q.P(q.h - 2.5), b = [ax, y, az]; let ok = true; for (let i = 1; i < 14 && ok; i++) { const s = lerp3(a, b, i / 14); if (s[1] < groundY(s[0], s[2]) + 3) ok = false; if (buildingSD(s[0], s[2], p) < 0.4 && s[1] < groundY(s[0], s[2]) + 9.5) ok = false; const [u, v] = p.toLocal(s[0], s[2]); if (Math.abs(u) < p.w / 2 - 0.5 && Math.abs(v) < p.d / 2 - 0.5) ok = false; } if (ok) best = { d, a, b, q }; }
    if (!best) continue; const { a, b, d } = best; insulator(k, add(b, [0, -0.1, 0]), 0.8); W.span(a, b, d * 0.03, 0.014); W.span(add(a, [0, -1.6, 0]), add(b, [0.12, -0.35, 0.05]), d * 0.036, 0.012); if (d < 30) W.span(add(a, [0, -1.9, 0]), add(b, [0.2, -0.5, 0.08]), d * 0.045, 0.012);
  }
}

// ───────────────────────── 標識・ミラー・案内板 ─────────────────────────

const POST = lin(0xd9dad4), BACK = lin(0xa9adaa);
/** 標識柱。faceDir: 面が向く水平方向 (角度, 0 = +Z, π/2 = +X) */
function signPost(k, x, z, yaw, plates, { h = 2.7, lean = 0, colliders, col = POST } = {}) {
  const g = groundY(x, z) + (corridorSD(x, z) < 0 && z < -12 && x < roadX(z) ? 0.12 : 0); colliders?.push({ type: 'circle', x, z, r: 0.08, y0: g, y1: g + h });
  const c = Math.cos(yaw), s = Math.sin(yaw), l = Math.hypot(1, lean); k.in([x, g, z], [c, 0, -s], [s, 0, c], () => {
    k.trim.cyl([0, -0.4, 0], [0, h, 0], 0.03, 0.03, 10, col, { cap: '1' }); k.conc.cyl([0, -0.1, 0], [0, 0.015, 0], 0.13, 0.12, 10, lin(0xbdb8aa), { cap: '1' }); k.trim.cyl([0, 0, 0], [0, 0.22, 0], 0.0325, 0.0315, 10, lin(0x7a5038));
    for (const { n, shape, y, r } of plates) {
      const pts = shape === 'circle' ? Array.from({ length: 28 }, (_, i) => [Math.sin((-i / 28) * 6.28318) * -1, Math.cos((i / 28) * 6.28318)]).map(([a, b]) => [-a, b]) : shape === 'tri' ? [[0, -1], [1, 0.86], [-1, 0.86]] : shape === 'house' ? [[-0.86, -0.9], [0.86, -0.9], [0.86, 0.12], [0, 0.98], [-0.86, 0.12]] : shape === 'route' ? [[0, -0.98], [0.2, -0.86], [0.96, 0.5], [0.94, 0.74], [0.72, 0.9], [0, 0.98], [-0.72, 0.9], [-0.94, 0.74], [-0.96, 0.5], [-0.2, -0.86]] : shape === 'panel' ? [[-1, -0.75], [1, -0.75], [1, 0.75], [-1, 0.75]] : [[-1, -0.19], [1, -0.19], [1, 0.19], [-1, 0.19]];
      const uv = (p) => (shape === 'bar' ? at(n, p[0] * 0.5 + 0.5, p[1] / 0.38 + 0.5, 0, 0.42) : shape === 'panel' ? at(n, p[0] * 0.5 + 0.5, p[1] / 1.5 + 0.5, 0, 0.42) : at(n, p[0] * 0.5 + 0.5, p[1] * 0.5 + 0.5, 0, 0.42)); const ord = area(pts) > 0 ? pts : [...pts].reverse();
      k.atlas.poly(ord.map((p) => [p[0] * r, y + p[1] * r, 0.045]), ONE, ord.map(uv)); k.trim.poly([...ord].reverse().map((p) => [p[0] * r, y + p[1] * r, 0.04]), BACK); for (const dy of [-0.35, 0.35]) if (shape !== 'bar') k.galv.box(-0.06, y + dy * r - 0.015, -0.034, 0.06, y + dy * r + 0.015, 0.04, GALV);
    }
  }, nrm([lean, l, 0]));
}
const area = (p) => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0);

function curveMirror(k, colliders) {
  const x = -7.25, z = -7.6, g = groundY(x, z), or = lin(0xd9621f), D = nrm([0.42, -0.16, -0.9]), S = nrm(crs(D, [0, 1, 0])), U2 = crs(S, D), c = [x, g + 2.75, z], R = 0.42; colliders.push({ type: 'circle', x, z, r: 0.1, y0: g, y1: g + 3 });
  k.trim.cyl([x, g - 0.4, z], [x, g + 2.95, z], 0.044, 0.044, 12, or, { cap: '1' }); k.conc.cyl([x, g - 0.2, z], [x, g + 0.03, z], 0.18, 0.17, 12, lin(0xbdb8aa), { cap: '1' }); k.trim.cyl([x, g, z], [x, g + 0.3, z], 0.047, 0.045, 12, lin(0x74401f));
  const o = add(c, D, 0.1), rows = 7, seg = 30, rho = 1.35, base = k.mirror.count; // 凸面鏡 (曲率半径 1.35m)
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= seg; i++) { const a = (i / seg) * 6.28318, r = (R * j) / rows, n = nrm(add(add(mul(S, (Math.cos(a) * r) / rho), U2, (Math.sin(a) * r) / rho), D, Math.sqrt(1 - (r / rho) ** 2))); k.mirror.vert(add(add(add(o, S, Math.cos(a) * r), U2, Math.sin(a) * r), D, Math.sqrt(rho * rho - r * r) - rho + 0.07), n, ONE); }
  for (let j = 0; j < rows; j++) for (let i = 0; i < seg; i++) { const a = base + j * (seg + 1) + i, b = a + seg + 1; k.mirror.i.push(a, a + 1, b, a + 1, b + 1, b); }
  const ring = (r, off) => Array.from({ length: 31 }, (_, i) => add(add(add(o, S, Math.cos((i / 30) * 6.28318) * r), U2, Math.sin((i / 30) * 6.28318) * r), D, off)); k.trim.tube(ring(R + 0.012, 0.0), 0.024, 7, or);
  const e = ring(R + 0.01, -0.01), b = ring(R * 0.55, -0.07); for (let i = 0; i < 30; i++) { k.trim.sheet(e[i], e[i + 1], b[i + 1], b[i], or); k.trim.sheet(b[i], b[i + 1], add(o, D, -0.08), add(o, D, -0.08), or); }
  const hood = 12, h0 = [], h1 = []; for (let i = 0; i <= hood; i++) { const a = 0.35 + (i / hood) * (Math.PI - 0.7), q = add(add(o, S, Math.cos(a) * (R + 0.03)), U2, Math.sin(a) * (R + 0.03)); h0.push(q); h1.push(add(q, D, 0.13 * Math.sin((i / hood) * Math.PI))); } for (let i = 0; i < hood; i++) k.trim.sheet(h0[i], h0[i + 1], h1[i + 1], h1[i], or);
  for (const y of [-0.16, 0.16]) k.galv.beam([x, c[1] + y, z], add(add(o, U2, y), D, -0.06), 0.04, 0.03, GALV);
}

/** 案内板 (両脚の枠付き) */
function board(k, x, z, yaw, n, w, h, y0, frame, colliders) {
  const g = groundY(x, z) + 0.1; colliders.push({ type: 'box', cx: x, cz: z, hx: w / 2 + 0.08, hz: 0.1, angle: yaw, y0: g, y1: g + y0 + h });
  k.at(x, g, z, yaw, () => { for (const s of [-1, 1]) { k.trim.box(s * (w / 2 + 0.04) - 0.04, -0.5, -0.04, s * (w / 2 + 0.04) + 0.04, y0 + h + 0.1, 0.04, frame); k.conc.box(s * (w / 2 + 0.04) - 0.13, -0.3, -0.13, s * (w / 2 + 0.04) + 0.13, 0.03, 0.13, lin(0xbdb8aa)); } k.trim.box(-w / 2, y0 - 0.05, -0.03, w / 2, y0 + h + 0.05, 0.02, mul(frame, 0.9), 'xX'); face(k.atlas, [-w / 2 + 0.02, y0, 0.024], [w / 2 - 0.02, y0, 0.024], [w / 2 - 0.02, y0 + h, 0.024], [-w / 2 + 0.02, y0 + h, 0.024], n, { rough: 0.32 }); k.trim.box(-w / 2 - 0.12, y0 + h + 0.08, -0.12, w / 2 + 0.12, y0 + h + 0.12, 0.16, frame); });
}

// ───────────────────────── 自動販売機・自転車・ごみ置き場 ─────────────────────────

function vending(k, x, z, yaw, colliders) {
  const g = groundY(x, z) + 0.13; colliders.push({ type: 'box', cx: x, cz: z, hx: 0.52, hz: 0.4, angle: yaw, y0: g, y1: g + 1.95 });
  k.at(x, g, z, yaw, () => {
    const c = lin(0xdfe6e6), a = [-0.5, 0.1, 0.34], b = [0.5, 0.1, 0.34], t = 1.86; k.conc.box(-0.55, -0.5, -0.4, 0.55, 0.06, 0.4, lin(0xb9b4a7)); k.trim.box(-0.47, 0.06, -0.34, 0.47, 0.1, 0.32, lin(0x33383a)); k.trim.box(-0.5, 0.1, -0.36, 0.5, t, 0.34, c, 'Zy'); k.trim.box(-0.52, t, -0.37, 0.52, t + 0.05, 0.37, lin(0x1f6f93));
    face(k.atlas, a, b, [0.5, t, 0.34], [-0.5, t, 0.34], 'vend', { glow: 1.9, rough: 0.22 });
    k.trim.box(-0.43, 0.36, 0.34, 0.43, 0.39, 0.4, lin(0x4a5254)); k.trim.box(-0.43, 0.17, 0.34, 0.43, 0.2, 0.41, lin(0x4a5254)); for (const s of [-0.43, 0.41]) k.trim.box(s, 0.17, 0.34, s + 0.02, 0.39, 0.4, lin(0x4a5254)); for (const s of [-0.5, 0.485]) k.trim.box(s, 0.1, 0.34, s + 0.015, t, 0.355, lin(0x9fb0b4), 'z');
    k.trim.cyl([0.78, -0.3, -0.05], [0.78, 0.72, -0.05], 0.2, 0.21, 16, lin(0x4b8a63)); k.trim.ell([0.78, 0.72, -0.05], 0.215, 0.13, 0.215, 16, 5, lin(0x3f7855), { v0: 0, v1: 0.5 }); for (const s of [-0.09, 0.09]) k.trim.cyl([0.78 + s, 0.76, 0.115], [0.78 + s, 0.765, 0.175], 0.05, 0.05, 10, lin(0x14181a), { cap: '1' }); // 空き缶入れ
  });
}

function bicycle(k, x, z, yaw, col, lean) {
  const g = groundY(x, z) + 0.01, t = k.trim, tire = lin(0x1e1f20), st = lin(0xb9bdbf), R = 0.325;
  const c = Math.cos(yaw), s = Math.sin(yaw), up = nrm([0, 1, lean]); k.in([x, g, z], [c, 0, -s], xAxisZ(c, s), () => {
    const rear = [-0.53, R, 0], front = [0.55, R, 0], bb = [-0.1, 0.29, 0], seat = [-0.28, 0.72, 0], head = [0.36, 0.78, 0];
    for (const h of [rear, front]) { t.tube(Array.from({ length: 25 }, (_, i) => { const a = (i / 24) * 6.28318; return add(h, [Math.cos(a) * R, Math.sin(a) * R, 0]); }), 0.019, 6, tire); t.tube(Array.from({ length: 25 }, (_, i) => { const a = (i / 24) * 6.28318; return add(h, [Math.cos(a) * (R - 0.027), Math.sin(a) * (R - 0.027), 0]); }), 0.009, 4, st); for (let i = 0; i < 14; i += D > 0.5 ? 1 : 2) { const a = (i / 14) * 6.28318; t.beam(add(h, [0, 0, i % 2 ? 0.025 : -0.025]), add(h, [Math.cos(a) * (R - 0.03), Math.sin(a) * (R - 0.03), 0]), 0.003, 0.003, st, { capped: false }); } t.cyl(add(h, [0, 0, -0.05]), add(h, [0, 0, 0.05]), 0.02, 0.02, 7, st, { cap: '01' }); t.tube(Array.from({ length: 11 }, (_, i) => { const a = 0.35 + (i / 10) * 2.4; return add(h, [Math.cos(a) * (R + 0.035), Math.sin(a) * (R + 0.035), 0]); }), 0.022, 5, mul(col, 0.9)); }
    for (const [a, b, r] of [[bb, seat, 0.016], [bb, head, 0.021], [add(seat, [0.04, -0.17, 0]), add(head, [0.01, -0.06, 0]), 0.013], [head, add(front, [0, 0, 0.05]), 0.012], [head, add(front, [0, 0, -0.05]), 0.012], [bb, add(rear, [0, 0, 0.05]), 0.01], [bb, add(rear, [0, 0, -0.05]), 0.01], [seat, add(rear, [0, 0, 0.05]), 0.008], [seat, add(rear, [0, 0, -0.05]), 0.008]]) t.cyl(a, b, r, r, 7, col);
    t.cyl(seat, add(seat, [-0.03, 0.13, 0]), 0.012, 0.012, 6, st); t.ell(add(seat, [-0.05, 0.16, 0]), 0.13, 0.04, 0.085, 10, 6, lin(0x2a2523)); t.cyl(head, add(head, [-0.04, 0.2, 0]), 0.012, 0.012, 6, st); t.tube([add(head, [-0.18, 0.2, -0.27]), add(head, [-0.05, 0.215, -0.16]), add(head, [-0.03, 0.2, 0]), add(head, [-0.05, 0.215, 0.16]), add(head, [-0.18, 0.2, 0.27])], 0.011, 6, st); for (const q of [-0.27, 0.27]) t.cyl(add(head, [-0.12, 0.205, q * 0.86]), add(head, [-0.21, 0.198, q * 1.04]), 0.017, 0.017, 7, lin(0x2a2523), { cap: '01' });
    const b0 = [0.44, 0.72, 0]; for (let i = 0; i <= 5; i++) { const y = b0[1] + i * 0.045; t.tube([[0.44, y, -0.16], [0.72, y, -0.16], [0.72, y, 0.16], [0.44, y, 0.16], [0.44, y, -0.16]], 0.004, 3, st); } for (let i = 0; i <= 6; i++) { const q = -0.16 + i * 0.0533; t.beam([0.72, b0[1], q], [0.72, b0[1] + 0.225, q], 0.005, 0.005, st, { capped: false }); t.beam([0.44, b0[1], q], [0.72, b0[1], q], 0.005, 0.005, st, { capped: false }); t.beam([0.44 + i * 0.0467, b0[1], -0.16], [0.44 + i * 0.0467, b0[1] + 0.225, -0.16], 0.005, 0.005, st, { capped: false }); t.beam([0.44 + i * 0.0467, b0[1], 0.16], [0.44 + i * 0.0467, b0[1] + 0.225, 0.16], 0.005, 0.005, st, { capped: false }); }
    t.box(-0.78, 0.68, -0.07, -0.42, 0.695, 0.07, st); t.cyl(add(bb, [0, 0, 0.03]), add(bb, [0, 0, 0.04]), 0.085, 0.085, 14, st, { cap: '01' }); t.beam(bb, add(bb, [0.12, -0.12, 0.06]), 0.016, 0.02, st); t.beam(bb, add(bb, [-0.12, 0.12, -0.06]), 0.016, 0.02, st); t.obox(add(bb, [0.12, -0.12, 0.11]), [0.045, 0, 0], [0, 0.01, 0], [0, 0, 0.04], tire); t.obox(add(bb, [-0.12, 0.12, -0.11]), [0.045, 0, 0], [0, 0.01, 0], [0, 0, 0.04], tire); t.beam([-0.53, 0.32, 0.07], [-0.44, 0.02, 0.2], 0.016, 0.016, st);
  }, up);
}
const xAxisZ = (c, s) => [s, 0, c];

function garbageSpot(k, x, z, yaw, colliders) {
  const g = groundY(x, z) + 0.02, r = rng(88); colliders.push({ type: 'box', cx: x, cz: z, hx: 1.0, hz: 0.5, angle: yaw, y0: g, y1: g + 0.8 });
  k.at(x, g, z, yaw, () => {
    const c = [1.1, 1.1, 1.08]; k.block.box(-1, -0.5, -0.5, 1, 0.72, -0.38, c); for (const s of [-1, 0.88]) k.block.box(s, -0.5, -0.38, s + 0.12, 0.6, 0.45, c);
    for (let i = 0; i < 5; i++) { const w = r.range(0.2, 0.28), col = r.pick([0xdfe3e2, 0xcdd6da, 0x2f3336].map(lin)); k.trim.ell([-0.62 + i * 0.3, w * 0.62, -0.08 + r.range(-0.1, 0.12)], w, w * 0.72, w * 0.85, 11, 7, col); k.trim.ell([-0.62 + i * 0.3, w * 1.36, -0.06], 0.04, 0.09, 0.04, 6, 4, col); }
    // からす除けの網 (たるんだ格子)
    const N = D > 0.5 ? 22 : 10, M = D > 0.5 ? 12 : 6, H = (u, v) => 0.44 + 0.09 * Math.sin(u * 9 + 1) * Math.cos(v * 5) - 0.34 * Math.pow(Math.max(0, v - 0.55) / 0.45, 1.6) - 0.16 * Math.pow(Math.abs(u - 0.5) * 2, 6), P = (u, v) => [-0.86 + 1.72 * u, H(u, v), -0.36 + 0.95 * v], blue = lin(0x2d6f8f);
    for (let i = 0; i <= N; i++) for (let j = 0; j < 6; j++) k.trim.beam(P(i / N, j / 6), P(i / N, (j + 1) / 6), 0.007, 0.005, blue, { capped: false }); for (let j = 0; j <= M; j++) for (let i = 0; i < 9; i++) k.trim.beam(P(i / 9, j / M), P((i + 1) / 9, j / M), 0.007, 0.005, blue, { capped: false });
    face(k.atlas, [-0.42, 0.78, -0.372], [0.3, 0.78, -0.372], [0.3, 1.29, -0.372], [-0.42, 1.29, -0.372], 'garbage', { rough: 0.5 }); k.trim.box(-0.42, 0.78, -0.4, 0.3, 1.29, -0.376, BACK, 'Z'); for (const s of [-0.36, 0.24]) k.trim.box(s - 0.02, 0.4, -0.42, s + 0.02, 1.27, -0.4, POST);
  });
}

function bench(k, x, z, yaw, colliders) {
  const g = groundY(x, z) + 0.02, w = lin(0x8a6a4a), c = lin(0xb9b4a6); colliders.push({ type: 'box', cx: x, cz: z, hx: 0.85, hz: 0.3, angle: yaw, y0: g, y1: g + 0.8 });
  k.at(x, g, z, yaw, () => { for (const s of [-0.62, 0.62]) { k.conc.box(s - 0.06, -0.2, -0.2, s + 0.06, 0.38, 0.2, c); k.conc.obox([s, 0.6, -0.24], [0.05, 0, 0], [0, 0.23, -0.05], [0, 0.012, 0.045], c); } for (let i = 0; i < 4; i++) k.trim.box(-0.82, 0.38, -0.19 + i * 0.105, 0.82, 0.42, -0.1 + i * 0.105, mul(w, 0.85 + (i % 3) * 0.12)); for (let i = 0; i < 2; i++) k.trim.obox([0, 0.58 + i * 0.16, -0.19 - i * 0.034], [0.82, 0, 0], [0, 0.055, -0.012], [0, 0.004, 0.018], mul(w, 0.9 + i * 0.1)); });
}

// ───────────────────────── 柵・照明・路面の蓋 ─────────────────────────

function seaside(k, W, colliders, lamps) {
  const z = (x) => seawallZ(x) - 0.2, y = (x) => groundY(x, seawallZ(x) - 0.5) + 0.12, gap = (x) => x > STAIRS.x0 - 1.85 && x < STAIRS.x0 + 0.05, pole = lin(0xbfb9aa);
  // 支柱と 2 段の細い綱。階段の降り口だけ開ける
  const runs = [[-198, STAIRS.x0 - 1.9], [STAIRS.x0 + 0.1, 198]];
  for (const [a, b] of runs) { const n = Math.round((b - a) / 3); let prev = null; for (let i = 0; i <= n; i++) { const x = a + ((b - a) * i) / n, p = [x, y(x), z(x)], thick = i % 3 === 0, r = thick ? 0.075 : 0.034, near = Math.abs(x) < (D > 0.8 ? 60 : D > 0.45 ? 24 : 0); if (thick) { k.conc.cyl(add(p, [0, -0.3, 0]), add(p, [0, 0.78, 0]), r, r * 0.92, near ? 12 : 7, pole); k.conc.ell(add(p, [0, 0.78, 0]), r * 0.92, 0.035, r * 0.92, near ? 12 : 7, 3, pole, { v0: 0, v1: 0.5 }); } else k.galv.cyl(add(p, [0, -0.3, 0]), add(p, [0, 0.76, 0]), r, r, near ? 9 : 5, GALV, { cap: '1' }); if (prev) for (const h of [0.34, 0.68]) W.span(add(prev, [0, h, 0]), add(p, [0, h, 0]), 0.035, 0.0125, ROPE, { n: near ? 4 : 1, seg: near ? 5 : 3 }); prev = p; }
    for (let x = a; x < b; x += 12) { const x1 = Math.min(b, x + 12), dx = x1 - x, dz = z(x1) - z(x); colliders.push({ type: 'box', cx: (x + x1) / 2, cz: (z(x) + z(x1)) / 2, hx: Math.hypot(dx, dz) / 2, hz: 0.1, angle: -Math.atan2(dz, dx), y0: -0.2, y1: 1 }); } }
  // 階段の手すり
  const c = lin(0xcfd2cd), s0 = STAIRS.x0, s1 = STAIRS.x1, wz = STAIRS.width; const path = (dz, x0) => { const o = []; for (let i = 0; i <= 9; i++) { const x = x0 + ((s1 - x0) * i) / 9; o.push([x, stairsY(Math.min(x, s1 - 0.01), seawallZ(x) + 1) ?? STAIRS.bottom, seawallZ(x) + dz]); } return o; };
  const outer = [[s0 - 1.75, 0, seawallZ(s0 - 1.75) + 0.1], [s0 - 1.75, 0, seawallZ(s0 - 1.75) + wz - 0.08], ...path(wz - 0.08, s0)]; railing(k.trim, outer, 0.95, c, { pitch: 0, post: 1.5, mid: true, rail: 0.05, low: 0.25 }); railing(k.trim, path(0.16, s0), 0.9, c, { pitch: 0, post: 2.2, rail: 0.05 });
  colliders.push({ type: 'box', cx: s0 - 1.75, cz: seawallZ(s0) + wz / 2, hx: 0.06, hz: wz / 2, angle: 0, y0: -0.2, y1: 1 }); for (let i = 0; i < 4; i++) { const xa = s0 + ((s1 - s0) * i) / 4, xb = s0 + ((s1 - s0) * (i + 1)) / 4, za = seawallZ(xa) + wz - 0.05, zb = seawallZ(xb) + wz - 0.05, yb = stairsY(Math.min(xb, s1 - 0.01), seawallZ(xb) + 1); colliders.push({ type: 'box', cx: (xa + xb) / 2, cz: (za + zb) / 2, hx: (xb - xa) / 2, hz: 0.06, angle: -Math.atan2(zb - za, xb - xa), y0: yb - 0.2, y1: yb + 3 }); }
  // 道路照明 (高さ 8m)
  for (const x of [-199, -154, -109, -64, -23, 27, 72, 117, 162]) {
    const pz = seawallZ(x) - 0.62, g = groundY(x, pz) + 0.12, col = lin(0xb4b9b6), P = (h, d = 0) => [x, g + h, pz - d]; k.conc.box(x - 0.2, g - 0.3, pz - 0.2, x + 0.2, g + 0.1, pz + 0.2, lin(0xb9b4a6)); k.trim.cyl(P(0.1), P(7.2), 0.085, 0.055, 12, col); k.trim.cyl(P(0.1), P(0.5), 0.092, 0.088, 12, lin(0x86604a)); k.trim.box(x - 0.055, g + 0.75, pz - 0.105, x + 0.055, g + 1.15, pz - 0.07, mul(col, 0.8));
    k.trim.tube([P(7.2), P(7.75, 0.15), P(8.0, 0.55), P(8.1, 1.15), P(8.14, 1.75)], [0.055, 0.05, 0.045, 0.04, 0.036], 9, col); k.trim.ell([x, g + 8.16, pz - 2.05], 0.15, 0.09, 0.4, 14, 7, mul(col, 1.05)); const q = (i, j) => [x + i * 0.11, g + 8.098, pz - 2.08 + j * 0.27]; const e = 10; for (let i = 0; i < e; i++) { const a = (i / e) * 6.2832, b = ((i + 1) / e) * 6.2832, o = at('white', 0.5, 0.5, 30, 0.3); k.atlas.poly([q(0, 0), q(Math.cos(a), Math.sin(a)), q(Math.cos(b), Math.sin(b))], [1, 0.62, 0.28], [o, o, o]); }
    colliders.push({ type: 'circle', x, z: pz, r: 0.13, y0: g, y1: g + 8 }); lamps.push({ x, y: g + 8.0, z: pz - 2.05, color: 0xffb062, radius: 16, kind: 'road' });
  }
}

/** 側溝の格子蓋 */
function gratings(k) {
  const dark = [0.05, 0.05, 0.055], bar = [0.62, 0.6, 0.57]; const panel = (p0, p1, w) => { const L = nrm(sub(p1, p0)), len = Math.hypot(...sub(p1, p0)), S = nrm(crs(L, [0, 1, 0])), P = (u, v, h = 0) => add(add(add(p0, L, u), S, v), [0, h, 0]); k.galv.quad(P(0, w / 2), P(0, -w / 2), P(len, -w / 2), P(len, w / 2), dark); const n = 15; for (let i = 0; i < n; i++) { const u = 0.03 + ((len - 0.06) * i) / (n - 1); k.galv.quad(P(u - 0.011, w / 2, 0.014), P(u - 0.011, -w / 2, 0.014), P(u + 0.011, -w / 2, 0.014), P(u + 0.011, w / 2, 0.014), bar); } for (const v of [-w / 2 + 0.018, -w / 6, w / 6, w / 2 - 0.018]) k.galv.quad(P(0.005, v + 0.014, 0.018), P(0.005, v - 0.014, 0.018), P(len - 0.005, v - 0.014, 0.018), P(len - 0.005, v + 0.014, 0.018), mul(bar, 1.12)); };
  const G = (z) => { const x = roadX(z) + roadHalfWidth(z) + 0.22; return [x, groundY(x, z) + 0.03, z]; }; for (const [a, b] of [[-19.6, -27.4], [-49, -60]]) for (let z = a; z > b; z -= 0.6) panel(G(z), G(z - 0.592), 0.42);
}
function manholes(k) {
  for (const [x, z, n, r] of [[0.9, -17.6, 'manA', 0.33], [-3.6, -24.5, 'manB', 0.33], [-6.9, -41.5, 'manA', 0.33], [-1.6, -12.2, 'manB', 0.22], [6.4, -34.7, 'manB', 0.33], [12.5, 9.2, 'manA', 0.36], [-17, 13.6, 'manB', 0.36]]) { const m = 30, y = (a, b) => groundY(x + a, z + b) + 0.0285, pts = Array.from({ length: m }, (_, i) => { const a = (-i / m) * 6.28318; return [Math.cos(a), Math.sin(a)]; }); k.atlas.poly(pts.map(([a, b]) => [x + a * r, y(a * r, b * r), z + b * r]), ONE, pts.map(([a, b]) => at(n, a * 0.47 + 0.5, b * 0.47 + 0.5, 0, 0.86))); }
}

function hillside(k, colliders) {
  // 西側歩道のガードパイプ (横断歩道と車庫の前は開ける)
  const cream = lin(0xd8d3c0), rail = (a, b) => { const pts = []; for (let z = a; z >= b; z -= 2) { const x = roadX(z) - roadHalfWidth(z) - 0.2; pts.push([x, groundY(x, z) + 0.12, z]); } railing(k.trim, pts, 0.78, cream, { pitch: 0, mid: true, post: 2, rail: 0.055, low: 0.24, closed: false }); for (let i = 0; i < pts.length - 1; i++) { const p = pts[i], q = pts[i + 1]; colliders.push({ type: 'box', cx: (p[0] + q[0]) / 2, cz: (p[2] + q[2]) / 2, hx: Math.hypot(q[0] - p[0], q[2] - p[2]) / 2, hz: 0.07, angle: -Math.atan2(q[2] - p[2], q[0] - p[0]), y0: Math.min(p[1], q[1]) - 0.2, y1: p[1] + 0.9 }); } };
  rail(-15, -25); rail(-30.5, -46.5); rail(-51, -61);
  // 東の家の白い手すり: 脇道の角を回り込む擁壁の天端
  const edge = traceEdge(eastEdgeX(-25.8, 0.3), -25.8, 0.3, 1.25, 14, -1).filter(([x, z]) => z < -25 && x < 15).map(([x, z, gx, gz]) => [x, groundY(x + gx * 0.15, z + gz * 0.15), z]); railing(k.trim, edge, 1.0, lin(0xe7e8e3), { pitch: 0.13, post: 1.25, rail: 0.045 });
  // 車止め
  for (const [x, z] of [[-4.9, -6.9], [-6.1, -7.0], [-9.6, -4.75], [-9.6, -3.85], [-9.6, -2.95]]) { const g = groundY(x, z); k.trim.cyl([x, g - 0.3, z], [x, g + 0.78, z], 0.055, 0.055, 12, lin(0xc9ccc8)); k.trim.ell([x, g + 0.78, z], 0.055, 0.04, 0.055, 12, 4, lin(0xc9ccc8), { v0: 0, v1: 0.5 }); for (const h of [0.5, 0.64]) k.trim.cyl([x, g + h, z], [x, g + h + 0.05, z], 0.0565, 0.0565, 12, lin(0xc9502a)); colliders.push({ type: 'circle', x, z, r: 0.09, y0: g, y1: g + 0.8 }); }
}

// ───────────────────────── 組み立て ─────────────────────────

export async function create(ctx) {
  const { mats, U, quality } = ctx; D = quality?.detail ?? 1; const shared = townMaterials(ctx), materials = { ...shared, atlas: atlasMaterial(U), wire: wireMaterial(U), wireFine: null, mirror: mats.plain(0xf1f5f6, { rough: 0.04, metal: 1 }) };
  const k = new Kit({ trim: {}, galv: {}, conc: {}, block: {}, atlas: { info: true }, wire: { info: true }, wireFine: { info: true }, mirror: {} }), W = new Wires(k.wire, k.wireFine), colliders = [], lamps = [], object = new Group(); object.name = 'streetFurniture';
  materials.wireFine = materials.wire;
  const poles = buildPoles(k, W, colliders); buildWires(k, W, poles); for (const p of poles.values()) if (p.lamp) lamps.push({ x: p.lamp[0], y: p.lamp[1], z: p.lamp[2], color: 0xeaf6e6, radius: 8, kind: 'street' });
  curveMirror(k, colliders);
  const N = Math.PI, east = (z) => eastEdgeX(z) - 0.28, west = (z) => westEdgeX(z) + 0.3, sp = (x, z, yaw, plates, o = {}) => signPost(k, x, z, yaw, plates, { colliders, ...o });
  // 岩壁は壁の線から道へ 0.5m ほど張り出すので、その外の路肩に立てる
  sp(eastEdgeX(-13) - 0.66, -13, N + 0.12, [{ n: 'cross', shape: 'house', y: 2.42, r: 0.36 }], { h: 2.8, lean: 0.012 });
  sp(east(-28.0) - 0.15, -28.0, N - 0.05, [{ n: 'noParking', shape: 'circle', y: 2.38, r: 0.3 }], { h: 2.72, lean: -0.018 });
  sp(eastEdgeX(-5.5) - 0.47, -5.5, N + 0.2, [{ n: 'stop', shape: 'tri', y: 2.5, r: 0.4 }], { h: 2.9 });
  sp(2.35, -33.95, Math.PI / 2 + 0.45, [{ n: 'stop', shape: 'tri', y: 2.4, r: 0.4 }], { h: 2.8, lean: 0.01 });
  sp(west(-72), -72, 2.5, [{ n: 'hydrant', shape: 'circle', y: 2.45, r: 0.29 }, { n: 'hydrantPlate', shape: 'bar', y: 2.02, r: 0.3 }], { h: 2.8, col: lin(0xb23a30) });
  for (const [x, yaw] of [[-36, -Math.PI / 2], [58, Math.PI / 2], [-142, -Math.PI / 2]]) sp(x, seawallZ(x) - 0.75, yaw, [{ n: 'route', shape: 'route', y: 2.55, r: 0.36 }], { h: 2.95 });
  sp(6.2, seawallZ(6.2) - 0.55, N - 0.3, [{ n: 'beach', shape: 'panel', y: 1.24, r: 0.4 }], { h: 1.56 });
  board(k, west(-11.6) + 0.05, -11.6, Math.PI / 2 + 0.3, 'mapA', 1.45, 1.1, 0.95, lin(0x4a4440), colliders); board(k, west(-13.7) + 0.05, -13.7, Math.PI / 2 + 0.24, 'mapB', 1.1, 1.1, 0.9, lin(0x6a4a34), colliders);
  vending(k, -17.6, railZ(-17.6) - 5.0, 0, colliders); garbageSpot(k, west(-58) + 0.45, -58, Math.PI / 2 - 0.24, colliders);
  bench(k, -15.5, PARK.z1 - 2.6, 0, colliders); bench(k, -22.5, PARK.z1 - 2.6, 0, colliders);
  bicycle(k, -11.8, -4.75, 0.08, lin(0x3a6f8c), 0.1); bicycle(k, -13.3, -4.65, 0.2, lin(0xa8443a), 0.12); colliders.push({ type: 'box', cx: -12.5, cz: -4.7, hx: 1.6, hz: 0.3, angle: 0, y0: 0, y1: 1 });
  seaside(k, W, colliders, lamps); hillside(k, colliders); if (D > 0.2) gratings(k); manholes(k);
  object.add(...k.meshes(materials, { prefix: 'street-', cast: (n) => n !== 'wireFine' && n !== 'mirror' }));
  for (const m of object.children) if (m.material === materials.wire) m.renderOrder = 8; // 半透明の縁が空と海の上へ正しく重なるよう最後に描く
  return { object, colliders, lamps };
}
