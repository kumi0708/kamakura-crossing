/**
 * 時刻 → 太陽・月・街の明かり
 *
 * 方位は「海の正面」を 0 とし、右 (西・島の方向) を正とする演出用の値。
 * 朝は左手の東から、夕は右手の海上へ沈むよう、季節をまたいで最も美しい配置を選んでいる。
 */
import { Vector3, Color, MathUtils } from 'three/webgpu';
import { U } from '../core/context.js';
import { sunTransmittance, SUN_ILLUMINANCE } from './atmosphere.js';

// [時刻, 方位(度), 高度(度)]
const SUN = [[0, 150, -50], [4.4, -104, -8], [5.2, -98, 0], [6.6, -80, 15], [9.5, -58, 44], [13.4, 24, 57], [16, 40, 30], [17.6, 37, 10.5], [18.6, 32, 2.0], [19.0, 31, -1.6], [19.6, 30, -6.2], [20.6, 40, -16], [24, 150, -50]];
const MOON = { azimuth: -13, elevation: 27 };

export const PRESETS = [
  { id: 'morning', label: '初夏の朝', hour: 6.9, clouds: 0.46 },
  { id: 'noon', label: '晴天の昼', hour: 13.4, clouds: 0.5 },
  { id: 'golden', label: 'ゴールデンアワー', hour: 17.55, clouds: 0.5 },
  { id: 'sunset', label: '夕暮れ', hour: 18.62, clouds: 0.55 },
  { id: 'blue', label: 'ブルーアワー', hour: 19.62, clouds: 0.5 },
  { id: 'night', label: '月明かりの夜', hour: 22.5, clouds: 0.38 },
];

const at = (h, k) => {
  let i = 1; while (i < SUN.length - 1 && SUN[i][0] < h) i++;
  const a = SUN[i - 1], b = SUN[i], t = MathUtils.clamp((h - a[0]) / (b[0] - a[0]), 0, 1);
  return MathUtils.lerp(a[k], b[k], t);
};
const dirFrom = (az, el, out) => {
  const a = az * MathUtils.DEG2RAD, e = el * MathUtils.DEG2RAD;
  return out.set(-Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
};

export class TimeOfDay {
  constructor() {
    this.hour = 13.4; this.target = 13.4; this.clouds = 0.5; this.cloudTarget = 0.5;
    this.sun = new Vector3(); this.moon = dirFrom(MOON.azimuth, MOON.elevation, new Vector3());
    this.sunColor = new Color(); this.lightColor = new Color(); this.cloudSunColor = new Color();
    this.version = 0; this.apply();
  }
  preset(id) { return PRESETS.find((p) => p.id === id); }
  /** 目標時刻へ滑らかに移る。immediate で即時 */
  goto(hour, { immediate = false, clouds } = {}) { this.target = hour; if (clouds !== undefined) this.cloudTarget = clouds; if (immediate) { this.hour = hour; this.clouds = this.cloudTarget; this.apply(); } }
  get moving() { return Math.abs(this.hour - this.target) > 1e-4; }
  update(dt) {
    if (!this.moving) return false;
    const d = this.target - this.hour, step = Math.sign(d) * Math.min(Math.abs(d), Math.max(0.25, Math.abs(d) * 1.1) * dt);
    this.hour += step; this.clouds += (this.cloudTarget - this.clouds) * Math.min(1, dt * 1.5);
    if (Math.abs(this.target - this.hour) < 0.002) { this.hour = this.target; this.clouds = this.cloudTarget; }
    this.apply();
    return true;
  }
  apply() {
    const el = at(this.hour, 2);
    dirFrom(at(this.hour, 1), el, this.sun);
    const T = sunTransmittance(this.sun.y, 0.02), Tc = sunTransmittance(this.sun.y, 1.8);
    const above = MathUtils.smoothstep(el, -0.9, 0.7);
    this.sunColor.setRGB(...T).multiplyScalar(SUN_ILLUMINANCE * above);
    this.cloudSunColor.setRGB(...Tc).multiplyScalar(SUN_ILLUMINANCE);
    this.night = 1 - MathUtils.smoothstep(el, -7.5, 1.5);
    // 直射光の主が太陽から月へ入れ替わる。境目では両方とも暗いので切り替えは見えない
    this.moonlight = MathUtils.smoothstep(-el, 5.5, 14);
    const useMoon = el < -2.2;
    this.dir = useMoon ? this.moon : this.sun;
    if (useMoon) this.lightColor.setRGB(0.52, 0.68, 1).multiplyScalar(0.15 * this.moonlight); else this.lightColor.copy(this.sunColor);
    U.sunDir.value.copy(this.sun); U.lightDir.value.copy(this.dir); U.lightColor.value.copy(this.lightColor); U.night.value = this.night;
    this.elevation = el; this.version++;
  }
}
