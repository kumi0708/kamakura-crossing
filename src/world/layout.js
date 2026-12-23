/**
 * 潮騒踏切 — 空間レイアウトの唯一の定義元 (Single Source of Truth)
 *
 * 座標系 (単位 m / 右手系 / Y が上)
 *   原点 : 踏切中心のレール頭頂面 (海抜およそ 10.2m)
 *   +X   : 東 (海に向かって左手)   -X : 西 (海に向かって右手・駅と島の方向)
 *   +Z   : 南 (海側)               -Z : 北 (坂の上)
 *
 * 平面位置は OpenStreetMap (© OpenStreetMap contributors, ODbL)、
 * 高さは国土地理院 標高タイルを参考に、作品用に簡略化した値。
 */

export const SEA_LEVEL = -10.2;

/** 折れ線補間 (キーは昇順) */
export function lerpTable(table, x) {
  const n = table.length;
  if (x <= table[0][0]) return table[0][1];
  if (x >= table[n - 1][0]) return table[n - 1][1];
  let i = 1;
  while (table[i][0] < x) i++;
  const [x0, y0] = table[i - 1], [x1, y1] = table[i];
  return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
}

/** 単調三次補間 (Fritsch–Carlson)。道路や線路を滑らかにする */
function monotoneCubic(table) {
  const n = table.length;
  const d = [], m = [];
  for (let i = 0; i < n - 1; i++) d.push((table[i + 1][1] - table[i][1]) / (table[i + 1][0] - table[i][0]));
  m.push(d[0]);
  for (let i = 1; i < n - 1; i++) m.push(d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i]));
  m.push(d[n - 2]);
  return (x) => {
    if (x <= table[0][0]) return table[0][1] + m[0] * (x - table[0][0]);
    if (x >= table[n - 1][0]) return table[n - 1][1] + m[n - 1] * (x - table[n - 1][0]);
    let i = 1;
    while (table[i][0] < x) i++;
    const [x0, y0] = table[i - 1], [x1, y1] = table[i];
    const h = x1 - x0, t = (x - x0) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * h * m[i - 1] + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * h * m[i];
  };
}

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;

// ───────────────────────── 線路・国道・海岸線 ─────────────────────────

/** 線路中心の Z (x の関数)。踏切の前後は完全な直線 */
export const railZ = monotoneCubic([
  [-460, 40], [-366, 36], [-282, 31], [-230, 21.3], [-174, 14.8], [-125, 9.2], [-72, 3.7], [-44, 0.8], [-28, 0],
  [78, 0], [129, -2], [182, -3.1], [226, -4.3], [300, -6], [460, -6],
]);
export const RAIL_HALF_WIDTH = 2.0;
export const RAIL_GAUGE = 1.067;
export const TRACK_LIMIT = 430;

/** 国道の中心線 Z */
export const r134Z = monotoneCubic([
  [-460, 47.8], [-387, 46.3], [-311, 42.5], [-264, 38.1], [-201, 29.2], [-159, 23.9], [-106, 17.6], [-70, 13.8],
  [-47, 12.0], [-9, 11.3], [45, 9.7], [109, 7.9], [178, 6.4], [244, 5.4], [326, 4.4], [460, 6],
]);
export const R134_HALF_WIDTH = 4.6;   // 車道 (2車線 + 路肩)
export const SEAWALK_WIDTH = 2.6;     // 海側歩道
/** 防潮壁の天端位置 */
export const seawallZ = (x) => r134Z(x) + R134_HALF_WIDTH + SEAWALK_WIDTH;

/** 平均水面での汀線 Z */
export const shoreZ = monotoneCubic([
  [-900, 118], [-600, 104], [-416, 90], [-258, 82], [-120, 70], [-36, 62], [13, 61], [90, 57], [160, 54], [245, 57], [320, 64], [420, 70], [700, 84], [1000, 110],
]);

// ───────────────────────── 坂道 ─────────────────────────

/** 坂の中心線 X (z の関数, z は負) */
export const roadX = monotoneCubic([
  [-240, -122], [-200, -66], [-182, -45], [-126, -29.5], [-97, -21.2], [-68.5, -15.1], [-45.4, -8.1], [-30, -3.6], [-17, -1.0], [-6.7, -0.3], [0, 0], [8, 0.3],
]);
/** 坂の高さ Y (z の関数)。中腹の勾配は約 10〜11% */
export const roadY = monotoneCubic([
  [-240, 15.2], [-200, 14.9], [-170, 14.4], [-150, 13.7], [-120, 11.9], [-95, 9.8], [-75, 7.8], [-60, 6.25], [-50, 5.15], [-42, 4.25], [-36, 3.6], [-30, 2.95],
  [-25, 2.4], [-20, 1.9], [-16, 1.48], [-12, 1.05], [-9, 0.7], [-6, 0.36], [-3.4, 0.08], [-1.8, 0], [10, 0],
]);
/** 車道の半幅 (踏切と交差点で広がる) */
export const roadHalfWidth = (z) => lerpTable([[-240, 2.9], [-70, 3.0], [-50, 3.3], [-30, 3.8], [-14, 4.0], [-3, 4.1], [0, 4.1]], z);
/** 西側歩道の幅 */
export const westWalkWidth = (z) => lerpTable([[-240, 1.4], [-60, 1.6], [-30, 2.2], [-12, 3.0], [-3, 3.4]], z);

/** 東へ上る脇道 (滑り止めの輪が並ぶコンクリート舗装) */
export const SIDE_ROAD = [[-8.1, -45.4, 4.6], [-2, -40.2, 4.35], [3.5, -36, 4.4], [12, -31.6, 5.2], [21.6, -28.6, 6.3], [39, -28, 8.4], [56, -26, 8.6], [90, -26.5, 7.9], [150, -29, 7.2], [240, -32, 6.4]];
export const SIDE_ROAD_HALF = 2.5;

/** 折れ線への最近点 → { d, t, y } */
function nearestOnPath(path, x, z) {
  let best = { d: 1e9, y: 0, x: 0, z: 0 };
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i], b = path[i + 1];
    const ex = b[0] - a[0], ez = b[1] - a[1];
    const t = Math.min(1, Math.max(0, ((x - a[0]) * ex + (z - a[1]) * ez) / (ex * ex + ez * ez)));
    const px = a[0] + ex * t, pz = a[1] + ez * t, d = Math.hypot(x - px, z - pz);
    if (d < best.d) best = { d, y: a[2] + (b[2] - a[2]) * t, x: px, z: pz };
  }
  return best;
}
export const sideRoadNearest = (x, z) => nearestOnPath(SIDE_ROAD, x, z);

/** 公園の平場 (西側・踏切のすぐ上) */
export const PARK = { x0: -33, x1: -8.6, z0: -23, z1: -8.2, y: 2.2 };

// ───────────────────────── 造成面 (擁壁の上) の高さ ─────────────────────────

const GX = [-200, -120, -90, -60, -40, -30, -20, -14, -10, -4, 3, 6, 10, 14, 20, 30, 40, 60, 90, 120, 200];
const GZ = [-240, -150, -120, -95, -75, -60, -50, -42, -36, -30, -25, -20, -16, -12, -8, -5, -3];
const GH = [
  [20, 20, 17, 15.5, 15, 15.5, 18, 19, 20, 22, 23, 23, 23, 23, 23, 23, 23, 23, 24, 26, 28],
  [20.5, 20.5, 16, 14.5, 13.5, 14, 17.5, 18, 19.5, 21, 21.5, 21.5, 21.5, 21.5, 21.5, 21.5, 21.5, 21.5, 22, 22, 26],
  [19.5, 19.5, 13.5, 13, 12.8, 12.8, 13.5, 16, 16, 18, 21, 21, 20, 20.5, 21.5, 21.5, 21.5, 21.8, 22, 22, 26],
  [19.5, 19.5, 16, 12.8, 12.8, 12.8, 12.8, 13, 14, 16.5, 18, 18, 18, 18, 18.5, 19.8, 20.6, 21.8, 22, 22, 25],
  [19.5, 19.5, 13.4, 12.8, 12.8, 12.8, 12.8, 13, 14, 16.5, 18, 18, 18.2, 18.2, 19.4, 19.8, 20, 21, 22, 21.4, 24],
  [19.5, 19.5, 13.2, 12.8, 12.8, 12.8, 12.8, 12.8, 12.8, 12.8, 12.8, 12.8, 12.6, 16, 19, 20, 20.2, 17, 16, 17, 21],
  [17, 16.7, 13, 12.9, 12.9, 12.9, 12.9, 12.8, 12.5, 12, 11.8, 12, 12.2, 12.2, 13, 14.2, 14.3, 12.5, 13.8, 16.4, 20],
  [16.5, 16.5, 12.9, 12.9, 12.9, 12.9, 12.9, 12.6, 9, 7, 7.5, 8, 9.9, 11.4, 12.5, 13.2, 14.2, 11, 13.5, 16.4, 18],
  [15.8, 15.8, 12.9, 12.9, 12.9, 12.9, 12.8, 9, 6, 5, 5.2, 5.4, 6.5, 7.5, 8.2, 9.8, 10.2, 12.2, 12.8, 14.3, 13],
  [12.4, 12.3, 12.5, 12.5, 8, 6.2, 5.4, 4.8, 4.2, 4, 4.4, 4.6, 5.4, 6, 7, 8.4, 9.2, 11, 9, 8, 7.4],
  [9.8, 9.7, 6.8, 5.6, 5.3, 5.2, 4.2, 3.4, 3.2, 3.4, 4, 4.2, 4.8, 5.4, 6.2, 7.6, 8.6, 8.6, 8, 7.6, 7.2],
  [8.4, 8.4, 5.2, 5.2, 5.1, 3, 2.2, 2.2, 2.2, 3, 4, 4.6, 5.4, 5.8, 6.2, 7.8, 9.2, 8.7, 7.9, 7.8, 7.4],
  [7.6, 7.6, 5.2, 5.2, 5.0, 2.4, 2.2, 2.2, 2.2, 3, 4, 4.8, 5.6, 5.9, 6.1, 7.6, 9.2, 8.5, 7.5, 7.7, 7],
  [6.3, 6.3, 5.2, 5.2, 4.9, 2.6, 2.2, 2.2, 2.2, 3, 4, 5, 5.6, 5.8, 5.9, 7.1, 9.2, 7.8, 7, 7, 6],
  [5.6, 5.6, 4.8, 4.8, 3.4, 2.4, 2.1, 1.6, 1.4, 3, 4, 5, 5.3, 5.4, 5.5, 6.6, 8.8, 6.6, 5.6, 5, 4.4],
  [4.7, 4.7, 2.5, 1.2, 1, 0.9, 0.8, 0.8, 0.7, 2.6, 3.4, 4.6, 5.0, 4.9, 5.0, 5.7, 7, 5, 4, 3.2, 2.6],
  [4.5, 4.5, 1.6, 1.0, 0.9, 0.8, 0.6, 0.5, 0.4, 2, 3, 4.2, 4.6, 4.6, 4.6, 5.2, 6, 4.6, 3.4, 2.4, 1.8],
];
/** 擁壁より外側 (宅地・高台) の地盤高 */
export function terraceY(x, z) {
  const zz = z - railZ(x);
  const f = (arr, v) => {
    if (v <= arr[0]) return [0, 0];
    if (v >= arr[arr.length - 1]) return [arr.length - 2, 1];
    let i = 1; while (arr[i] < v) i++;
    return [i - 1, (v - arr[i - 1]) / (arr[i] - arr[i - 1])];
  };
  const [i, u] = f(GX, x), [j, v] = f(GZ, zz);
  let h = mix(mix(GH[j][i], GH[j][i + 1], u), mix(GH[j + 1][i], GH[j + 1][i + 1], u), v);
  // 遠方は背後の丘へ持ち上げる
  h += smooth(150, 420, -z) * 22 + smooth(230, 420, Math.abs(x)) * 6 * smooth(10, 60, -zz);
  // 坂沿い: 標高データの升目では崖が一枚の高い壁になるため、低い擁壁とその上の植え込み斜面に分ける
  if (z < -19 && z > -200) {
    const d = sdHill(x, z), west = x < roadX(z);
    if (d < 40 && (west || z < -44)) h = smin(h, roadY(z) + (west ? 2.0 + 0.7 * smooth(-30, -60, z) : 2.7) + Math.max(0, d) * (west ? 0.66 : 0.5), 1.2);
  }
  return h;
}

/** 砂浜と海底の高さ */
export function beachY(x, z) {
  const s = shoreZ(x) - z;               // 正: 陸側の距離
  const wallTop = shoreZ(x) - seawallZ(x);
  if (s >= 0) return mix(SEA_LEVEL, -7.2, Math.pow(Math.min(1, s / Math.max(20, wallTop)), 0.72));
  return SEA_LEVEL - Math.min(14, -s * 0.042 + Math.min(1, -s / 40) * 0.35);
}

// ───────────────────────── 通路 (道路・線路・公園) の切り抜き ─────────────────────────

const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };

/** 坂の帯までの符号付き距離 (内側が負) */
export function sdHill(x, z) {
  if (z > -2) return 1e3;
  const c = roadX(z), slope = (roadX(z + 0.5) - roadX(z - 0.5));
  const k = 1 / Math.sqrt(1 + slope * slope);
  const dx = (x - c) * k;
  return dx > 0 ? dx - (roadHalfWidth(z) + 0.55) : -dx - (roadHalfWidth(z) + westWalkWidth(z));
}
export const sdSide = (x, z) => nearestOnPath(SIDE_ROAD, x, z).d - SIDE_ROAD_HALF - 0.3;
export const sdPark = (x, z) => {
  const dx = Math.max(PARK.x0 - x, x - PARK.x1), dz = Math.max(PARK.z0 - z, z - PARK.z1);
  return Math.max(dx, dz);
};
/** 線路から防潮壁までの海岸沿いの帯 */
export function sdCoast(x, z) {
  return Math.max(railZ(x) - 2.7 - z, z - seawallZ(x));
}
/** 駅前通路 (線路のすぐ北側・踏切から西の駅へ) */
export const sdStationPath = (x, z) => Math.max(x - 0, -122 - x, railZ(x) - 5.6 - z, z - (railZ(x) - 2.4));

/** 北東の警報機と遮断機を置くための、擁壁の角の切り欠き */
export const sdNotch = (x, z) => Math.max(3 - x, x - 6.5, railZ(x) - 4.6 - z, z - (railZ(x) - 2.4));

/** 全通路の合成。負なら「歩ける平場」、正なら擁壁の外 */
export function corridorSD(x, z) {
  let d = smin(sdHill(x, z), sdSide(x, z), 2.2);
  d = Math.min(d, sdPark(x, z));
  d = smin(d, sdStationPath(x, z), 1.2);
  d = smin(d, sdNotch(x, z), 0.8);
  return Math.min(d, sdCoast(x, z));
}

/** 海岸沿いの帯の高さ */
export function coastY(x, z) {
  const west = smooth(-40, -120, x) * -0.75;
  const cross = Math.abs(z - r134Z(x)) / R134_HALF_WIDTH;
  const rail = smooth(railZ(x) + 2.2, railZ(x) + 4.5, z);
  const crossing = Math.abs(x) < 5 ? 0 : 1;
  return west * rail + 0.02 - 0.035 * Math.min(1, cross) * crossing;
}
/** 通路内の地面の高さ */
export function corridorY(x, z) {
  if (sdCoast(x, z) <= 0.02) return coastY(x, z);
  if (sdNotch(x, z) <= 0.3 && x > 3.6) return Math.min(0.12, roadY(z));
  const dh = sdHill(x, z), ds = sdSide(x, z);
  const side = nearestOnPath(SIDE_ROAD, x, z);
  let y;
  const yh = roadY(z), wh = 1 / (0.25 + Math.max(0, dh + 1.0)), ws = 1 / (0.25 + Math.max(0, ds + 1.0));
  if (dh < 1.2 || ds < 1.2) {
    const a = dh < 1.2 ? wh * wh : 0, b = ds < 1.2 ? ws * ws : 0;
    y = (yh * a + side.y * b) / (a + b);
  }
  const dp = sdPark(x, z);
  if (y === undefined || (dp < 0 && dp < dh && dp < ds)) {
    if (dp <= 0.05) y = PARK.y;
    else if (sdStationPath(x, z) <= 0.3) y = mix(0.75, 0.55, smooth(-4, -40, x));
    else y = y ?? yh;
  }
  if (sdStationPath(x, z) <= 0.05 && x < roadX(z) - roadHalfWidth(z)) {
    y = mix(roadY(z), 0.7, smooth(-4, -14, x));
  }
  return y;
}

/** 砂浜へ下りる階段 (防潮壁の海側、踊り場付き) */
export const STAIRS = { x0: 9, x1: 23, zOffset: 0, width: 2.2, top: 0, bottom: -7.35 };
export function stairsY(x, z) {
  const z0 = seawallZ(x), inZ = z >= z0 - 0.1 && z <= z0 + STAIRS.width;
  if (!inZ || x < STAIRS.x0 - 1.8 || x > STAIRS.x1) return null;
  return mix(STAIRS.top, STAIRS.bottom, Math.min(1, Math.max(0, (x - STAIRS.x0) / (STAIRS.x1 - STAIRS.x0))));
}

/** 描画・歩行の両方で使う最終的な地面の高さ */
export function groundY(x, z) {
  if (z > seawallZ(x)) { const s = stairsY(x, z); return s !== null ? s : beachY(x, z); }
  return corridorSD(x, z) <= 0 ? corridorY(x, z) : terraceY(x, z);
}

// ───────────────────────── 建物・電柱・視点 ─────────────────────────

/** 建物 [cx, cz, 幅X, 奥行Z, 角度(度), 階数, 種別]。平面配置は実際の街区に沿う */
export const BUILDINGS = [
  [16.6, -11.4, 12.0, 11.6, -2, 2, 'villa'], [30.9, -14.3, 10.6, 12.0, -1, 2, 'house'], [44.8, -14.6, 11.6, 12.6, 2, 2, 'house'], [64.4, -13.8, 10.4, 11.0, 2, 2, 'house'],
  [77, -14.6, 9.6, 10.6, 1, 2, 'house'], [88.8, -15.1, 11, 11, 1, 2, 'house'], [103.3, -16.3, 12, 9, 0, 2, 'house'], [119.3, -16.2, 9.1, 11.6, -1, 2, 'house'], [133.2, -18.0, 11.4, 9.6, -2, 2, 'house'],
  [148.5, -17.6, 10, 11.4, -5, 3, 'apartment'], [178.4, -20.5, 12, 12, -4, 2, 'house'], [193.3, -18.6, 9.3, 11, -4, 2, 'house'],
  [64.4, -36.8, 9.2, 10.3, -3, 2, 'house'], [74.6, -38.4, 8.6, 6.3, -5, 2, 'house'], [86, -40.2, 10.6, 7, -6, 2, 'house'], [100, -40.4, 11, 12, -6, 2, 'house'],
  [27, -45, 11, 9, -14, 2, 'house'], [42, -46, 10, 9.4, -12, 2, 'house'], [16, -57, 11, 10, -18, 2, 'house'], [30, -62, 10, 10, -16, 2, 'house'], [45, -64, 10.5, 9, -14, 2, 'house'], [67, -60.4, 10.2, 7.6, -12, 2, 'house'],
  [6, -86.8, 15.8, 20, -18, 2, 'apartment'], [26, -84, 9, 11, -18, 2, 'house'], [45, -80.7, 6.8, 12, -20, 2, 'house'], [82, -67, 16, 8.5, -9, 2, 'house'],
  [-8.5, -110.4, 6.4, 11.6, -14, 2, 'house'], [-11.6, -122.8, 7.5, 11, -13, 2, 'house'], [-14.7, -135.6, 7, 11.4, -13, 2, 'house'], [-17.6, -148.4, 6.8, 11.5, -16, 2, 'house'], [-22, -161, 7, 11, -14, 2, 'house'],
  [-66, -19.0, 58, 15.5, 0, 3, 'clinic'], [-62, -50, 62, 25, -3, 4, 'clinic'],
  [-109, -64, 14, 10, -8, 2, 'house'], [-128, -40, 13, 15, -8, 2, 'house'], [-150, -44, 12, 12, -10, 2, 'house'], [-152, -20, 11, 9, -10, 2, 'house'], [-171, -17, 11, 9, -12, 2, 'house'], [-190, -14, 11, 9, -14, 2, 'house'],
];

/** 電柱 [x, z, 高さ, 種別]。wires でつなぐ順に並べる */
export const UTILITY_POLES = [
  { id: 'crossW', x: -6.6, z: -5.6, h: 11.5, transformer: false },
  { id: 'parkW', x: -34.5, z: -6.8, h: 11, transformer: true },
  { id: 'stationA', x: -66, z: -4.0, h: 11, transformer: false },
  { id: 'stationB', x: -98, z: -0.6, h: 11, transformer: true },
  { id: 'eastA', x: 23.6, z: -4.6, h: 8.6, transformer: false },
  { id: 'eastB', x: 54, z: -5.4, h: 9, transformer: true },
  { id: 'eastC', x: 84, z: -6.6, h: 9, transformer: false },
  { id: 'hill1', x: -10.8, z: -33, h: 11, transformer: false },
  { id: 'hill2', x: -18.8, z: -62, h: 11.5, transformer: true },
  { id: 'hill3', x: -26.4, z: -94, h: 11.5, transformer: false },
  { id: 'hill4', x: -36, z: -128, h: 11.5, transformer: true },
];
export const WIRE_RUNS = [
  ['stationB', 'stationA', 'parkW', 'crossW', 'eastA', 'eastB', 'eastC'],
  ['crossW', 'hill1', 'hill2', 'hill3', 'hill4'],
];

/** 踏切設備の位置 (北側 = 坂側, 南側 = 国道側) */
export const CROSSING = {
  halfWidth: 4.6,                      // 踏切道の半幅 (X)
  north: { z: -2.75 }, south: { z: 2.75 },
  signals: [
    { id: 'NE', x: 5.3, z: -3.3, facing: -1 }, { id: 'NW', x: -5.5, z: -3.3, facing: -1 },
    { id: 'SE', x: 5.5, z: 3.4, facing: 1 }, { id: 'SW', x: -5.5, z: 3.4, facing: 1 },
  ],
};

export const STATION = { x0: -171, x1: -114, side: 'sea', y: 0.95, stopS: -142 };

/** 主な視点 [位置, 注視点, 画角] */
export const VIEWPOINTS = {
  hill: { pos: [-4.6, roadY(-29.8) + 1.25, -29.8], look: [1.1, 2.15, 0], fov: 42 },
  crossing: { pos: [-1.6, roadY(-11) + 1.6, -11], look: [1.2, 1.2, 12], fov: 52 },
  beach: { pos: [12, beachY(12, 46) + 1.6, 46], look: [-40, -8, 90], fov: 55 },
};
