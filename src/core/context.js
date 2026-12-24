/** 全モジュールが共有する uniform と状態 */
import { uniform } from 'three/tsl';
import { Vector3, Color } from 'three/webgpu';

export const U = {
  /** 作品内の時刻 (秒)。停止・逆再生にも追従する。波・風・植生はすべてこれだけを見る */
  time: uniform(0),
  /** 太陽または月への単位ベクトル / 直射の色×強度 */
  lightDir: uniform(new Vector3(0.3, 0.8, 0.5).normalize()),
  lightColor: uniform(new Color(1, 1, 1)),
  /** 太陽そのものの向き (地平線下でも有効) */
  sunDir: uniform(new Vector3(0.3, 0.8, 0.5).normalize()),
  /** 0 = 昼, 1 = 夜。街灯・窓明かり・車両灯に使う */
  night: uniform(0),
  /** 風 (XZ 方向 m/s 相当, 突風込みの強さ) */
  wind: uniform(new Vector3(-0.35, 0, -0.94)),
  windPower: uniform(1),
  /** 少ない画素で描く分、模様は出力解像度に見合う細かさで読む (ミップの偏り) */
  mipBias: uniform(-0.6),
};
