/**
 * 作品内の時計
 *   cycle … 鉄道の周期時刻 (0..240 秒)。シークと「列車を呼ぶ」で動かす
 *   world … 波・風・車の時刻。cycle と同じ速さで進み、シークの差分も加わる
 *   rate  … 再生速度。負なら巻き戻し
 */
import { CYCLE, nextCallTime } from '../rail/schedule.js';
export class Clock {
  constructor(start = 8) { this.cycle = start; this.world = start; this.rate = 1; this.playing = true; this.speed = 1; this.current = 1; this.scrub = 0; }
  setSpeed(s) { this.speed = s; this.playing = true; }
  toggle() { this.playing = !this.playing; }
  seek(t) { const d = t - this.cycle; this.cycle = ((t % CYCLE) + CYCLE) % CYCLE; this.world += d; }
  call() { this.seek(nextCallTime(this.cycle)); this.playing = true; if (this.speed <= 0) this.speed = 1; }
  update(dt) {
    const target = this.scrub !== 0 ? this.scrub : this.playing ? this.speed : 0;
    // 速度の切り替えは映写機のように滑らかに
    this.current += (target - this.current) * (1 - Math.exp(-dt * 9)); if (Math.abs(target - this.current) < 0.002) this.current = target;
    const d = dt * this.current; this.rate = this.current; this.world += d; this.cycle = (((this.cycle + d) % CYCLE) + CYCLE) % CYCLE; return d;
  }
}
