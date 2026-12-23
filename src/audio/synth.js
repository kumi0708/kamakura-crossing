/**
 * 音の素材づくり
 *
 * すべて数式から Float32Array を生成する。録音・既存曲・公式音源は一切使わない。
 * Web Audio に依存しないので、波形の検査を単独で行える。
 */
export const rng = (seed) => { let s = (seed * 2654435761) >>> 0 || 1; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const TAU = Math.PI * 2;
const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const make = (sr, sec) => new Float32Array(Math.max(1, Math.round(sr * sec)));

/** 2 次フィルタ (RBJ)。type: lp / hp / bp */
function biquad(x, sr, type, f, q = 0.707) {
  const w = TAU * Math.min(0.45, f / sr), c = Math.cos(w), al = Math.sin(w) / (2 * q), a0 = 1 + al;
  const [b0, b1, b2] = type === 'lp' ? [(1 - c) / 2, 1 - c, (1 - c) / 2] : type === 'hp' ? [(1 + c) / 2, -(1 + c), (1 + c) / 2] : [al, 0, -al];
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0; const o = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) { const y = (b0 * x[i] + b1 * x1 + b2 * x2 + 2 * c * y1 - (1 - al) * y2) / a0; x2 = x1; x1 = x[i]; y2 = y1; y1 = y; o[i] = y; }
  return o;
}
const white = (n, r) => { const o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = r() * 2 - 1; return o; };
export function normalize(x, peak = 0.9) { let m = 1e-9; for (const v of x) m = Math.max(m, Math.abs(v)); const k = peak / m; for (let i = 0; i < x.length; i++) x[i] *= k; return x; }
const rmsTo = (x, r) => { let s = 0; for (const v of x) s += v * v; const k = r / Math.sqrt(s / x.length + 1e-12); for (let i = 0; i < x.length; i++) x[i] *= k; return x; };
/** 端の数 ms を落として、切れ目の雑音を防ぐ */
const edges = (x, sr, a = 0.001, b = 0.008) => { const na = Math.round(a * sr), nb = Math.round(b * sr), n = x.length; for (let i = 0; i < na; i++) x[i] *= i / na; for (let i = 0; i < nb; i++) x[n - 1 - i] *= i / nb; return x; };

/** 継ぎ目のない雑音。末尾を先頭へ等電力で重ねる */
export function noise(sr, sec, color, seed) {
  const n = Math.round(sr * sec), f = Math.round(sr * 0.4), r = rng(seed), x = new Float32Array(n + f);
  if (color === 'pink') { let a = 0, b = 0, c = 0, d = 0, e = 0; for (let i = 0; i < x.length; i++) { const w = r() * 2 - 1; a = 0.99765 * a + w * 0.099046; b = 0.963 * b + w * 0.2965164; c = 0.57 * c + w * 1.0526913; d = 0.995 * d + w * 0.05; e = 0.88 * e + w * 0.12; x[i] = a + b + c + d * 0.4 + e * 0.3 + w * 0.1848; } }
  else if (color === 'brown') { let a = 0; for (let i = 0; i < x.length; i++) { a = 0.9965 * a + (r() * 2 - 1) * 0.06; x[i] = a; } }
  else for (let i = 0; i < x.length; i++) x[i] = r() * 2 - 1;
  const o = x.slice(0, n); for (let i = 0; i < f; i++) { const t = (i / f) * Math.PI / 2; o[i] = x[i] * Math.sin(t) + x[n + i] * Math.cos(t); }
  let m = 0; for (const v of o) m += v; m /= n; for (let i = 0; i < n; i++) o[i] -= m;
  return rmsTo(o, 0.2);
}
/** 引き波のざらつき: 小石と泡がはじける疎らな粒 */
export function fizz(sr, sec, seed) {
  const n = Math.round(sr * sec), r = rng(seed), o = new Float32Array(n), grains = Math.round(sec * 620);
  for (let g = 0; g < grains; g++) { const at = Math.floor(r() * n), f = 1500 + r() * r() * 6500, len = Math.round(sr * (0.0015 + r() * 0.006)), a = (0.15 + r() ** 3) * (r() < 0.5 ? -1 : 1); for (let i = 0; i < len; i++) o[(at + i) % n] += a * Math.sin((TAU * f * i) / sr) * Math.exp((-4.5 * i) / len) * Math.min(1, i / 6); }
  return rmsTo(o, 0.14);
}

/**
 * 踏切の警報音 1 打。基音に、2.41 倍と 4.37 倍という割り切れない 2 つの倍音を重ねた独自の鐘
 */
export function bell(sr, f0 = 668) {
  const o = make(sr, 0.62), r = rng(11), hit = biquad(white(o.length, r), sr, 'bp', 3400, 1.1);
  for (let i = 0; i < o.length; i++) {
    const t = i / sr, at = Math.min(1, t / 0.0016);
    o[i] = at * (Math.sin(TAU * f0 * t) * Math.exp(-t / 0.135) + 0.33 * Math.sin(TAU * f0 * 1.0052 * t + 0.6) * Math.exp(-t / 0.2) + 0.52 * Math.sin(TAU * f0 * 2.41 * t + 0.3) * Math.exp(-t / 0.075) + 0.2 * Math.sin(TAU * f0 * 4.37 * t) * Math.exp(-t / 0.028)) + hit[i] * 0.55 * Math.exp(-t / 0.004);
  }
  return edges(normalize(o, 0.85), sr, 0, 0.05);
}

/** レール継ぎ目を車輪が踏む音 */
export function clack(sr, k) {
  const r = rng(40 + k), o = make(sr, 0.24), n = biquad(white(o.length, r), sr, 'bp', 1250 + 260 * k, 0.8), p = 1 + (r() - 0.5) * 0.09;
  for (let i = 0; i < o.length; i++) { const t = i / sr; o[i] = Math.sin(TAU * (84 * p * t + 1.3 * (1 - Math.exp(-t / 0.012)))) * Math.exp(-t / 0.042) * 1.0 + 0.34 * Math.sin(TAU * 247 * p * t) * Math.exp(-t / 0.03) + 0.15 * Math.sin(TAU * 1130 * p * t) * Math.exp(-t / 0.026) + 0.07 * Math.sin(TAU * 2670 * p * t) * Math.exp(-t / 0.035) + n[i] * 1.3 * Math.exp(-t / 0.011); }
  return edges(normalize(o), sr, 0.0006, 0.03);
}
/** 圧縮空気が抜ける音 */
export function airHiss(sr, sec, k) {
  const r = rng(70 + k), o = make(sr, sec), a = biquad(white(o.length, r), sr, 'hp', 1700), b = biquad(white(o.length, r), sr, 'bp', 820, 0.8);
  for (let i = 0; i < o.length; i++) { const t = i / sr, e = sm(0, 0.018, t) * (0.7 * Math.exp(-t / (sec * 0.13)) + 0.3 * Math.exp(-t / (sec * 0.36))); o[i] = (a[i] * 0.8 + b[i] * 0.9) * e; }
  return edges(normalize(o, 0.8), sr, 0.002, 0.06);
}
/** 扉: 空気音 → 戸車の転がり → 戸当たり */
export function door(sr, closing) {
  const r = rng(closing ? 91 : 90), o = make(sr, 2.4), w = white(o.length, r), h = biquad(w, sr, 'hp', 2200), m = biquad(w, sr, 'bp', 520, 0.9), T = closing ? 1.95 : 1.75;   // 車両側の扉の動き (約 2 秒) に合わせる
  for (let i = 0; i < o.length; i++) { const t = i / sr, roll = sm(0.12, 0.25, t) * sm(T, T - 0.1, t) * (0.6 + 0.4 * Math.sin(TAU * 23 * t + 2 * Math.sin(t * 9))), d = t - T; o[i] = h[i] * 0.4 * Math.exp(-t / 0.13) * sm(0, 0.01, t) + m[i] * 0.5 * roll + (d > 0 ? Math.exp(-d / 0.045) * (Math.sin(TAU * 96 * d) + 0.4 * Math.sin(TAU * 231 * d) + 0.5 * m[i]) + (d > 0.11 ? 0.35 * Math.exp(-(d - 0.11) / 0.03) * Math.sin(TAU * 118 * (d - 0.11)) : 0) : 0) * (closing ? 1 : 0.6); }
  return edges(normalize(o, 0.8), sr, 0.002, 0.05);
}
/** 発車の警笛: 控えめな 2 音 (独自の音程) */
export function horn(sr) {
  const o = make(sr, 1.0), r = rng(5), br = biquad(white(o.length, r), sr, 'bp', 1500, 0.7);
  for (let i = 0; i < o.length; i++) {
    const t = i / sr, e = sm(0, 0.055, t) * sm(0.78, 0.55, t), v = 1 + 0.004 * Math.sin(TAU * 5.3 * t) - 0.03 * Math.exp(-t / 0.03); let s = 0;
    for (const [f, a] of [[331, 1], [418, 0.82]]) for (let k = 1; k <= 7; k++) s += (a / k ** 1.25) * Math.sin(TAU * f * k * t * 1 + k * 0.7 + (v - 1) * 40);
    o[i] = (s * 0.5 + br[i] * 0.22) * e;
  }
  return edges(normalize(biquad(o, sr, 'lp', 2600), 0.75), sr, 0.002, 0.05);
}
/** 停車中の空気圧縮機 (1 秒で一巡) */
export function compressor(sr) {
  const o = make(sr, 1), r = rng(17), n = biquad(white(o.length, r), sr, 'bp', 420, 1);
  for (let i = 0; i < o.length; i++) { const t = i / sr, p = (t * 9) % 1, q = p / 9, a = Math.floor(t * 9) % 3 === 0 ? 1 : 0.72; o[i] = a * (Math.sin(TAU * 71 * q) * Math.exp(-q / 0.022) + n[i] * 0.9 * Math.exp(-q / 0.012)) * Math.min(1, q / 0.002) * sm(1, 0.96, p); }
  return rmsTo(o, 0.16);
}

/** 足音。かかと→つま先の 2 段。面の種類で粒の細かさと胴鳴りを変える */
export const SURFACES = ['asphalt', 'concrete', 'sand', 'ballast', 'wood'];
export function step(sr, surface, k) {
  const r = rng(200 + SURFACES.indexOf(surface) * 10 + k), o = make(sr, surface === 'ballast' || surface === 'sand' ? 0.36 : 0.26), n = o.length, w = white(n, r), toe = 0.075 + r() * 0.022, vary = 0.92 + r() * 0.16;
  const env = (t, at, a, d) => (t < at ? 0 : Math.min(1, (t - at) / a) * Math.exp(-(t - at) / d));
  if (surface === 'sand') { const a = biquad(biquad(w, sr, 'bp', 760 * vary, 0.5), sr, 'lp', 2600), b = biquad(w, sr, 'bp', 3100, 0.8); for (let i = 0; i < n; i++) { const t = i / sr; o[i] = a[i] * (env(t, 0, 0.022, 0.055) + 0.75 * env(t, toe + 0.03, 0.035, 0.07)) + b[i] * 0.14 * env(t, toe, 0.03, 0.08); } }
  else if (surface === 'ballast') {
    for (let g = 0; g < 26; g++) { const at = (g < 12 ? r() * 0.05 : toe + r() * 0.14) * sr | 0, f = 900 + r() * 3300, a = 0.25 + r() * 0.75, d = 0.003 + r() * 0.007; for (let i = 0; i < d * 6 * sr && at + i < n; i++) { const t = i / sr; o[at + i] += a * Math.sin(TAU * f * t + g) * Math.exp(-t / d) * Math.min(1, i / 8); } }
    const a = biquad(w, sr, 'bp', 1500, 0.6), b = biquad(w, sr, 'lp', 210); for (let i = 0; i < n; i++) { const t = i / sr; o[i] = o[i] * 0.55 + a[i] * 0.9 * (env(t, 0, 0.004, 0.03) + 0.7 * env(t, toe, 0.01, 0.05)) + b[i] * 2 * env(t, 0, 0.004, 0.03); }
  } else {
    const P = { asphalt: { f: 1250, q: 0.6, grit: 0.34, body: 118, b: 0.5, d: 0.017 }, concrete: { f: 1850, q: 0.8, grit: 0.16, body: 152, b: 0.42, d: 0.013 }, wood: { f: 980, q: 0.8, grit: 0.1, body: 102, b: 1.25, d: 0.016 } }[surface];
    const a = biquad(w, sr, 'bp', P.f * vary, P.q), g = biquad(w, sr, 'hp', 3600);
    for (let i = 0; i < n; i++) { const t = i / sr, e = env(t, 0, 0.0015, P.d) + 0.55 * env(t, toe, 0.003, P.d * 1.3), u = t - toe; o[i] = a[i] * 1.9 * e + g[i] * P.grit * (env(t, 0.004, 0.004, 0.03) + 0.9 * env(t, toe, 0.012, 0.045)) + P.b * (Math.sin(TAU * P.body * vary * t) * Math.exp(-t / (surface === 'wood' ? 0.05 : 0.022)) * Math.min(1, t / 0.002) + (u > 0 ? 0.4 * Math.sin(TAU * P.body * 1.32 * u) * Math.exp(-u / 0.028) : 0)) + (surface === 'wood' ? 0.3 * Math.sin(TAU * 268 * vary * t) * Math.exp(-t / 0.032) * Math.min(1, t / 0.002) : 0); }
  }
  return edges(normalize(o, 0.8), sr, 0.0005, 0.03);
}

/** トビ: 伸ばした笛のような声のあと、震えながら下りていく */
export function kite(sr, k) {
  const r = rng(300 + k), hold = 0.42 + r() * 0.2, fall = 1.35 + r() * 0.5, o = make(sr, hold + fall + 0.1), top = 2850 + r() * 260, low = top * 0.67; let ph = 0;
  for (let i = 0; i < o.length; i++) {
    const t = i / sr, u = (t - hold) / fall; let f, a;
    if (u < 0) { f = top * (0.8 + 0.2 * sm(0, 0.2, t)) + 22 * Math.sin(TAU * 7 * t); a = sm(0, 0.09, t) * 0.85; }
    else { const w = Math.sin(TAU * (10.5 * (t - hold) - 1.6 * u * (t - hold))); f = top + (low - top) * Math.min(1, u) ** 0.8 + 210 * w * sm(0, 0.08, u); a = (0.62 + 0.38 * w) * sm(1.02, 0.6, u); }
    ph += (TAU * f) / sr; o[i] = a * (Math.sin(ph) + 0.09 * Math.sin(2 * ph) + 0.03 * Math.sin(3 * ph));
  }
  return edges(normalize(o, 0.7), sr, 0.005, 0.06);
}
/** カモメ: 倍音の多い、かすれた短い声の連なり */
export function gull(sr, k) {
  const r = rng(330 + k), calls = 2 + Math.floor(r() * 3), o = make(sr, calls * 0.52 + 0.2), nz = biquad(white(o.length, r), sr, 'bp', 2400, 0.8), base = 640 + r() * 130;
  for (let c = 0; c < calls; c++) { const s = Math.round(c * 0.5 * sr), L = Math.round((0.3 + r() * 0.1) * sr), g = c === 0 ? 1 : 0.86 - c * 0.12; let ph = 0; for (let i = 0; i < L && s + i < o.length; i++) { const u = i / L, f = base * (1 + 0.62 * Math.sin(Math.PI * u ** 0.62) - 0.12 * u); ph += (TAU * f) / sr; let v = 0; for (let h = 1; h <= 8; h++) v += Math.sin(ph * h) * [0, 0.6, 1, 0.75, 0.5, 0.28, 0.16, 0.09, 0.05][h]; o[s + i] += g * sm(0, 0.1, u) * sm(1, 0.62, u) * v * (0.82 + 0.18 * Math.sin((TAU * 38 * i) / sr)) + nz[s + i] * 0.4 * g * Math.sin(Math.PI * u); } }
  return edges(normalize(o, 0.7), sr, 0.004, 0.05);
}
/** 朝夕の小鳥: 短い上下の掃引を並べたさえずり */
export function chirp(sr, k) {
  const r = rng(360 + k), n = 2 + Math.floor(r() * 4), o = make(sr, n * 0.17 + 0.15), base = 3500 + r() * 900;
  for (let c = 0; c < n; c++) { const s = Math.round((c * 0.16 + r() * 0.02) * sr), L = Math.round((0.05 + r() * 0.05) * sr), a = base * (1.05 + r() * 0.35), b = base * (0.8 + r() * 0.2), up = r() < 0.35; let ph = 0; for (let i = 0; i < L && s + i < o.length; i++) { const u = i / L; ph += (TAU * (up ? b + (a - b) * u * u : a + (b - a) * Math.sqrt(u))) / sr; o[s + i] += Math.sin(Math.PI * u) ** 0.8 * (Math.sin(ph) + 0.12 * Math.sin(2 * ph)) * (0.7 + 0.3 * r()); } }
  return edges(biquad(normalize(o, 0.6), sr, 'lp', 9000), sr, 0.003, 0.03);
}
/** 夜の虫。4 秒で一巡し、両端は無音 */
export function insect(sr, k) {
  const o = make(sr, 4), f = k ? 3240 : 4310;
  for (let i = 0; i < o.length; i++) {
    const t = i / sr; let a;
    if (k) { a = sm(0, 0.5, t) * sm(4, 3.5, t) * (0.55 + 0.45 * Math.sin(TAU * 52 * t)) * 0.7; }
    else { const g = t % 1, p = (g * 13) % 1; a = g < 0.7 ? Math.sin(Math.PI * p) ** 2 * Math.sin((Math.PI * g) / 0.7) ** 0.6 : 0; }
    o[i] = a * (Math.sin(TAU * f * t) + 0.18 * Math.sin(TAU * f * 1.007 * t));
  }
  return normalize(o, 0.5);
}
/** 残響: 坂の擁壁に返る早い反射と、開けた海辺らしい短い尾 */
export function impulse(sr, ch) {
  const o = make(sr, 1.5), r = rng(500 + ch), w = white(o.length, r); let lp = 0;
  for (let i = 0; i < o.length; i++) { const t = i / sr, k = 0.55 * Math.exp(-t * 1.6) + 0.04; lp += (w[i] - lp) * k; o[i] = lp * Math.exp(-t / 0.24) * sm(0.006, 0.05, t) * 0.5; }
  for (let e = 0; e < 9; e++) { const at = Math.round((0.011 + 0.0125 * e + r() * 0.009) * sr); o[at] += (r() < 0.5 ? -1 : 1) * 0.55 * Math.exp(-e * 0.32); }
  let s = 0; for (const v of o) s += v * v; const g = 1 / Math.sqrt(s); for (let i = 0; i < o.length; i++) o[i] *= g;
  return edges(o, sr, 0, 0.1);
}
