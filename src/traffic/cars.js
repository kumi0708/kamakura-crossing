/**
 * 国道と坂道を走る自動車
 *
 * 描画: 車種ごとの車体 4 + ガラス 4 + 車輪 1 + 番号板 1 + 路面の影と光だまり 1 = 11 回 (影の描画を除く)
 * 位置・灯火・車輪の回転はすべて frame.time / frame.rail.t の純粋関数。
 */
import * as THREE from 'three/webgpu';
import { Fn, attribute, positionPrevious, uv, vec2, vec3, vec4, float, mix, smoothstep, step, positionGeometry, normalGeometry, normalView, positionViewDirection, texture, abs, max, min, clamp, exp, length, dot, saturate, varying } from 'three/tsl';
import { vnoise } from '../materials/noise.js';
import { groundY } from '../world/layout.js';
import { buildCarTypes, wheelGeometry } from './carGeometry.js';
import { LANE_CARS, laneCar, laneCarZ, HILL_RUNS, HILL_TYPES, hillCar, pathAt } from './motion.js';

const TYPE_NAMES = ['sedan', 'wagon', 'truck', 'bus'];
/** 塗色 (線形)。潮と日差しで少し褪せた 80〜90 年代の街の色 */
const PAINTS = [
  [[0.62, 0.62, 0.59], [0.27, 0.28, 0.285], [0.2, 0.02, 0.018], [0.035, 0.06, 0.12], [0.4, 0.34, 0.235], [0.3, 0.42, 0.44]],
  [[0.53, 0.48, 0.36], [0.05, 0.12, 0.09], [0.24, 0.045, 0.026], [0.6, 0.59, 0.55]],
  [[0.66, 0.66, 0.62], [0.3, 0.44, 0.47], [0.6, 0.6, 0.56]],
  [[0.64, 0.57, 0.41], [0.6, 0.6, 0.55]],
];

/** 番号板の図柄 (架空の地名と番号) を 1 枚にまとめる */
function plateAtlas(kei) {
  const count = kei.length, cols = 4, rows = Math.ceil(count / 4), w = 256, h = 128, c = document.createElement('canvas'); c.width = cols * w; c.height = rows * h;
  const g = c.getContext('2d'), area = ['潮騒', '汐見', '浜風', '渚野'], kana = 'しおさいなぎはまかぜ'; let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < count; i++) {
    const x = (i % cols) * w, y = Math.floor(i / cols) * h, small = kei[i];
    g.fillStyle = small ? '#d9b21c' : '#e4e5de'; g.fillRect(x, y, w, h);
    g.strokeStyle = small ? '#17170f' : '#1c5a35'; g.fillStyle = g.strokeStyle; g.lineWidth = 3; g.strokeRect(x + 5, y + 5, w - 10, h - 10);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '600 32px "Hiragino Sans","Noto Sans JP",sans-serif'; g.fillText(`${area[i % 4]} ${40 + Math.floor(rnd() * 50)}`, x + w / 2, y + 29);
    g.font = '600 30px "Hiragino Sans","Noto Sans JP",sans-serif'; g.fillText(kana[Math.floor(rnd() * kana.length)], x + 30, y + 82);
    g.font = '700 66px "Helvetica Neue",Arial,sans-serif'; const n = () => Math.floor(rnd() * 10); g.fillText(`${1 + Math.floor(rnd() * 9)}${n()}-${n()}${n()}`, x + 146, y + 84, 190);
    for (const sx of [70, 186]) { g.beginPath(); g.arc(x + sx, y + 13, 4, 0, 7); g.fill(); }
    g.fillStyle = 'rgba(90,70,45,.16)'; for (let k = 0; k < 26; k++) g.fillRect(x + rnd() * w, y + rnd() * h, 3 + rnd() * 22, 2 + rnd() * 5);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
  return { tex: t, cols, rows };
}

/** 車体・車輪・乗員・灯具をまとめて受け持つ素材。違いは頂点属性 surf と個体属性から決める */
function bodyMaterial() {
  const m = new THREE.MeshStandardNodeMaterial();
  const vc = attribute('color', 'vec3'), sf = attribute('surf', 'vec4'), paint = attribute('iPaint', 'vec4'), st = attribute('iState', 'vec4');
  const p = positionGeometry, isPaint = step(0.5, sf.z), id = sf.w;
  let base = vc.mul(mix(vec3(1), paint.rgb, isPaint));
  // 日焼け (上面の退色) → 裾の砂ぼこり → 雨だれの順に重ねる
  const n1 = vnoise(p.xy.add(p.z.mul(0.7)).mul(5).add(paint.w.mul(17))), n2 = vnoise(vec2(p.x.mul(21).add(p.z.mul(19)), p.y.mul(2.2)).add(paint.w.mul(31)));
  const lum = dot(base, vec3(0.3, 0.6, 0.1));
  base = mix(base, vec3(lum).mul(0.9).add(0.05), isPaint.mul(max(normalGeometry.y, 0)).mul(n1.mul(0.22).add(0.06)));
  const solid = step(id, 0.5), low = smoothstep(0.78, 0.18, p.y), dust = low.mul(n1.mul(0.5).add(0.3)).add(n2.mul(n2).mul(0.12)).mul(solid).mul(sf.y.oneMinus().mul(0.7).add(0.3)).toVar();
  m.colorNode = mix(base, vec3(0.2, 0.175, 0.135), saturate(dust).mul(0.62));
  m.roughnessNode = clamp(sf.x.add(dust.mul(0.42)).add(isPaint.mul(n1.sub(0.5).mul(0.1))), 0.05, 1);
  m.metalnessNode = sf.y.mul(dust.mul(0.6).oneMinus());
  const is = (k) => step(k - 0.5, id).mul(step(id, k + 0.5));
  m.emissiveNode = vec3(1, 0.84, 0.6).mul(is(1).mul(st.x).mul(15))
    .add(vec3(1, 0.035, 0.02).mul(is(2).mul(st.x.mul(0.75).add(st.y.mul(2.3)))))
    .add(vec3(1, 0.36, 0.03).mul(is(3).mul(st.z).mul(5)))
    .add(vec3(1, 0.86, 0.6).mul(is(4).mul(st.x).mul(1.3)));
  m.name = 'car-body';
  return m;
}
/** 濃い窓ガラス。正面では車内が透け、斜めでは空と海を映す */
function glassMaterial() {
  const m = new THREE.MeshPhysicalNodeMaterial({ transparent: true, depthWrite: false, roughness: 0.045, metalness: 0, ior: 1.85 });
  const st = attribute('iState', 'vec4'), sf = attribute('surf', 'vec4');
  const f = abs(dot(normalView, positionViewDirection)).oneMinus();
  const haze = vnoise(positionGeometry.xy.mul(3.1)).mul(0.03);
  m.colorNode = vec3(0.012, 0.02, 0.019).add(haze.mul(0.5)).add(sf.x.mul(0));
  m.opacityNode = mix(float(0.6), float(0.97), f.mul(f).mul(f)).add(haze);
  // 夜は計器の照り返しで窓がほのかに明るむ
  m.emissiveNode = vec3(0.9, 0.62, 0.34).mul(st.x).mul(0.012);
  m.name = 'car-glass';
  return m;
}
/** 路面に落ちる影だまりと灯火の光だまりを 1 枚で描く (前乗算: rgb = 加算, a = 減光) */
function decalMaterial() {
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  m.blending = THREE.CustomBlending; m.blendEquation = THREE.AddEquation; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor;
  m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -2;
  const dim = attribute('iDim', 'vec4'), st = attribute('iState', 'vec4'), h = attribute('iRise', 'vec4');
  const u = positionGeometry.x, x = mix(dim.x.add(3.6).negate(), dim.x.add(17), u), z = positionGeometry.z.mul(4.2);
  // 坂では路面が曲がるので、前方 4 点の高さへ板を沿わせる
  const d = x.sub(dim.x), seg = (a, b) => saturate(d.sub(a).div(b - a));
  const rise = h.x.mul(seg(0, 3)).add(h.y.sub(h.x).mul(seg(3, 7))).add(h.z.sub(h.y).mul(seg(7, 12))).add(h.w.sub(h.z).mul(seg(12, 17)));
  // 個体の行列は自前の属性で掛ける (positionNode は InstancedMesh の行列を上書きするため)
  // 影は路面に落ちる絵なので、速度バッファには「動かない路面」として書き、TRAA の残像を防ぐ
  m.positionNode = Fn((_, builder) => {
    const lp = vec4(x, rise.add(0.03), z, 1), w = vec3(dot(attribute('iRow0', 'vec4'), lp), dot(attribute('iRow1', 'vec4'), lp), dot(attribute('iRow2', 'vec4'), lp)).toVar();
    if (builder.needsPreviousData?.()) positionPrevious.assign(w);
    return w;
  })();
  const q = varying(vec2(x, z)), hl = varying(dim.x), hw = varying(dim.y), lz = varying(dim.z), s = varying(st);
  const e = abs(q).sub(vec2(hl.sub(0.12), hw.sub(0.12))), sd = length(max(e, 0)).add(min(max(e.x, e.y), 0));
  m.opacityNode = smoothstep(0.42, -0.3, sd).mul(0.72);
  const f = q.x.sub(hl), beam = (o) => { const w = f.mul(0.13).add(0.42), k = q.y.sub(o).div(w); return exp(k.mul(k).negate()).div(w.mul(1.5)); };
  const along = smoothstep(0.1, 2.6, f).mul(exp(f.mul(-0.17))).mul(smoothstep(17, 11, f));
  const back = q.x.negate().sub(hl), tail = smoothstep(-0.05, 0.3, back).mul(exp(back.mul(-1.5))).mul(exp(q.y.div(hw).pow(2).mul(-1.1))).mul(smoothstep(3.6, 2.2, back));
  m.colorNode = vec3(1, 0.82, 0.56).mul(along.mul(beam(lz).add(beam(lz.negate()))).mul(s.x).mul(0.17)).add(vec3(1, 0.03, 0.015).mul(tail).mul(s.x.mul(0.025).add(s.y.mul(0.09).mul(s.x.mul(0.85).add(0.15)))));
  m.fog = false; m.name = 'car-decal';
  return m;
}

export async function create(ctx) {
  const types = buildCarTypes(), group = new THREE.Group(); group.name = 'cars';
  // 個体一覧: 車線の車 → 坂の車 2 台 (閉塞ごとに 1 台。同時に坂へ現れるのは常に 1 台)
  const cars = [...LANE_CARS.map((c) => ({ ...c, lane: c })), ...HILL_RUNS.map((_, i) => ({ type: HILL_TYPES[i], hill: i, seed: 0.31 + i * 0.43 }))];
  const total = cars.length, counts = [0, 0, 0, 0];
  for (const c of cars) { const P = PAINTS[c.type]; c.slot = counts[c.type]++; c.paint = P[c.slot % P.length]; }
  const body = bodyMaterial(), glass = glassMaterial(), dyn = (n, k) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(n * k), k); a.setUsage(THREE.DynamicDrawUsage); return a; };
  const inst = (geo, mat, n, name) => { const m = new THREE.InstancedMesh(geo, mat, n); m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.frustumCulled = false; m.name = name; group.add(m); return m; };

  const sets = types.map((t, k) => {
    const n = Math.max(1, counts[k]), paint = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4), state = dyn(n, 4);
    for (const c of cars) if (c.type === k) paint.setXYZW(c.slot, ...c.paint, c.seed % 1);
    for (const g of [t.body, t.glass]) { g.setAttribute('iPaint', paint); g.setAttribute('iState', state); }
    const b = inst(t.body, body, n, `car-${t.name}`), g = inst(t.glass, glass, n, `car-${t.name}-glass`);
    b.castShadow = true; b.receiveShadow = true; g.renderOrder = 2; g.instanceMatrix = b.instanceMatrix;
    return { body: b, glass: g, state };
  });
  // 車輪
  const wg = wheelGeometry(), wPaint = new THREE.InstancedBufferAttribute(new Float32Array(total * 16), 4);
  wg.setAttribute('iPaint', wPaint); wg.setAttribute('iState', dyn(total * 4, 4));
  cars.forEach((c, i) => { for (let k = 0; k < 4; k++) wPaint.setXYZW(i * 4 + k, 1, 1, 1, c.seed % 1); });
  const wheels = inst(wg, body, total * 4, 'car-wheels'); wheels.receiveShadow = true;
  // 番号板
  const atlas = plateAtlas(cars.map((c) => c.type === 2)), pg = new THREE.PlaneGeometry(0.33, 0.165).rotateY(Math.PI / 2), cell = new THREE.InstancedBufferAttribute(new Float32Array(total * 4), 2), pState = dyn(total * 2, 1);
  cars.forEach((c, i) => { for (let k = 0; k < 2; k++) cell.setXY(i * 2 + k, i % atlas.cols, Math.floor(i / atlas.cols)); });
  pg.setAttribute('iCell', cell); pg.setAttribute('iLit', pState);
  const pm = new THREE.MeshStandardNodeMaterial({ roughness: 0.55 }), ic = attribute('iCell', 'vec2');
  const pc = texture(atlas.tex, vec2(uv().x.add(ic.x).div(atlas.cols), uv().y.sub(ic.y).add(atlas.rows - 1).div(atlas.rows)));
  pm.colorNode = pc.rgb; pm.emissiveNode = pc.rgb.mul(attribute('iLit', 'float')).mul(0.22); pm.name = 'car-plate';
  const plates = inst(pg, pm, total * 2, 'car-plates');
  // 影と光だまり
  const plane = new THREE.PlaneGeometry(1, 2, 18, 2).rotateX(-Math.PI / 2).translate(0.5, 0, 0), dg = new THREE.InstancedBufferGeometry();
  dg.setIndex(plane.index); dg.setAttribute('position', plane.attributes.position); dg.setAttribute('normal', plane.attributes.normal); dg.instanceCount = total;
  // 1 個体 24 要素 (行列 3 行 / 寸法 / 灯火 / 前方の路面の起伏) を 1 本のバッファに詰める
  const STRIDE = 24, dbuf = new THREE.InstancedInterleavedBuffer(new Float32Array(total * STRIDE), STRIDE, 1); dbuf.setUsage(THREE.DynamicDrawUsage);
  ['iRow0', 'iRow1', 'iRow2', 'iDim', 'iState', 'iRise'].forEach((n, k) => dg.setAttribute(n, new THREE.InterleavedBufferAttribute(dbuf, 4, k * 4)));
  const put = (i, k, x, y, z, w) => { const o = i * STRIDE + k * 4, A = dbuf.array; A[o] = x; A[o + 1] = y; A[o + 2] = z; A[o + 3] = w; };
  const putRows = (i, m) => { const e = m.elements; for (let k = 0; k < 3; k++) put(i, k, e[k], e[k + 4], e[k + 8], e[k + 12]); };
  cars.forEach((c, i) => { const t = types[c.type]; put(i, 3, t.L / 2, t.W / 2, t.lampZ, 0); });
  const decals = new THREE.Mesh(dg, decalMaterial()); decals.name = 'car-decals'; decals.frustumCulled = false; decals.renderOrder = 1; group.add(decals);

  // ───── 毎フレーム ─────
  const M = new THREE.Matrix4(), N = new THREE.Matrix4(), Q = new THREE.Matrix4(), S = new THREE.Matrix4(), G = new THREE.Matrix4(), ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
  const F = new THREE.Vector3(), Uv = new THREE.Vector3(), R = new THREE.Vector3(), front = new THREE.Vector3(), rear = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const list = [];
  const object = group; object.userData.cars = list;

  function update(frame) {
    const { time, night = 0 } = frame, railT = frame.rail.t; list.length = 0;
    cars.forEach((c, i) => {
      const t = types[c.type], set = sets[c.type], half = (t.wheels[0].x - t.wheels[1].x) / 2, axle = (t.wheels[0].x + t.wheels[1].x) / 2;
      let v, a = 0, run, steer = 0, brake = 0, turn = 0, h = null, pose = null;
      if (c.lane) {
        const m = laneCar(c, time); v = m.v; run = m.run; pose = m;
        const slope = (laneCarZ(c, m.x + 1) - laneCarZ(c, m.x - 1)) / 2;
        front.set(m.x + half * c.dir, 0, m.z + slope * half * c.dir); rear.set(m.x - half * c.dir, 0, m.z - slope * half * c.dir);
        front.y = groundY(front.x, front.z); rear.y = groundY(rear.x, rear.z);
      } else {
        h = hillCar(c.hill, railT);
        if (!h) { hide(i, c, set); return; }
        v = h.v; a = h.a; run = h.s; brake = h.brake; turn = h.indicator;
        front.set(...pathAt(h.s + axle + half)); rear.set(...pathAt(h.s + axle - half));
        const p0 = pathAt(h.s + axle + half - 0.6), p1 = pathAt(h.s + axle + half + 0.6); steer = Math.atan2(-(p1[2] - p0[2]), p1[0] - p0[0]) - Math.atan2(-(front.z - rear.z), front.x - rear.x);
        if (steer > Math.PI) steer -= Math.PI * 2; if (steer < -Math.PI) steer += Math.PI * 2;
      }
      F.subVectors(front, rear).normalize(); R.crossVectors(F, up).normalize(); Uv.crossVectors(R, F);
      // 路面に固定された基準 (車輪・影・光だまり)
      G.makeBasis(F, Uv, R); const cx = (front.x + rear.x) / 2, cy = (front.y + rear.y) / 2, cz = (front.z + rear.z) / 2; G.setPosition(cx - F.x * axle, cy - F.y * axle, cz - F.z * axle);
      // 車体だけが、ばねの上でわずかに揺れる (停車中は発動機の震え)
      const ph = c.seed * 50, go = Math.min(1, v / 8), hum = v < 0.3 ? Math.sin(time * 71 + ph) * 0.0009 : 0;
      const dy = go * (0.0055 * Math.sin(time * 8.3 + ph) + 0.0035 * Math.sin(time * 13.7 + ph * 1.7)) + hum;
      const pitch = go * 0.0028 * Math.sin(time * 6.1 + ph * 0.6) + a * 0.011, roll = go * 0.0045 * Math.sin(time * 3.7 + ph * 1.3) - steer * v * 0.012 + hum;
      M.copy(G).multiply(N.makeTranslation(0, dy, 0)).multiply(N.makeRotationZ(pitch)).multiply(N.makeRotationX(roll));
      set.body.setMatrixAt(c.slot, M);
      // 夕暮れには車ごとに少しずつ違う明るさで灯火を点ける
      const on = THREE.MathUtils.smoothstep(night, 0.14 + (c.seed * 7.3 % 1) * 0.16, 0.22 + (c.seed * 7.3 % 1) * 0.16), blink = turn && ((time * 1.42 + c.seed) % 1 + 1) % 1 < 0.55 ? 1 : 0;
      set.state.setXYZW(c.slot, on, brake, blink, c.seed); put(i, 4, on, brake, blink, 0);
      if (h) { const s = h.s + axle + half, k = F.y / Math.hypot(F.x, F.z), o = t.L / 2 - half - axle; const r = [3, 7, 12, 17].map((d) => (pathAt(s + o + d)[1] - front.y - k * (o + d))); put(i, 5, ...r); }
      const spin = -run / t.r;
      t.wheels.forEach((w, k) => { for (let q = 0; q < 2; q++) {
        N.copy(G).multiply(Q.makeTranslation(w.x, t.r, q ? -w.z : w.z)); if (k === 0 && steer) N.multiply(Q.makeRotationY(steer));
        if (q) N.multiply(Q.makeRotationY(Math.PI)); N.multiply(Q.makeRotationZ(q ? -spin : spin)).multiply(S.makeScale(t.r, t.r, t.r * 0.62)); wheels.setMatrixAt(i * 4 + k * 2 + q, N);
      } });
      t.plates.forEach((p, k) => { N.copy(M).multiply(Q.makeTranslation(p.x, p.y, p.z)); if (p.dir < 0) N.multiply(Q.makeRotationY(Math.PI)); plates.setMatrixAt(i * 2 + k, N); pState.setX(i * 2 + k, k ? on : 0); });
      putRows(i, G);
      list.push({ x: cx, y: cy + 0.6, z: cz, vx: F.x * v, vz: F.z * v, speed: v, accel: a, type: TYPE_NAMES[c.type], id: i });
    });
    for (const s of sets) { s.body.instanceMatrix.needsUpdate = true; s.state.needsUpdate = true; }
    wheels.instanceMatrix.needsUpdate = plates.instanceMatrix.needsUpdate = true; dbuf.needsUpdate = pState.needsUpdate = true;
  }
  function hide(i, c, set) { set.body.setMatrixAt(c.slot, ZERO); for (let k = 0; k < 4; k++) wheels.setMatrixAt(i * 4 + k, ZERO); for (let k = 0; k < 2; k++) plates.setMatrixAt(i * 2 + k, ZERO); putRows(i, ZERO); }
  return { object, update, colliders: [] };
}
