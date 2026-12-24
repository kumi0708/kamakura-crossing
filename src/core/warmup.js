/**
 * シェーダーの並列準備
 *
 * three は初めて描く時にパイプラインを 1 本ずつ同期で作るため、初回訪問では準備だけで数十秒止まる。
 * 起動中は生成をすべて非同期に回し、まだ出来ていない物の描画は飛ばす。全体を 1 度「空回し」して
 * 必要な分を一斉に発注し、出そろってから本番の描画を行う。
 * WebGL 2 でも KHR_parallel_shader_compile があれば同じやり方が使える (なければ従来どおり 1 本ずつ待つ)。
 */
export class Warmup {
  constructor(renderer) {
    this.total = 0; this.ready = 0; this.list = []; const b = (this.backend = renderer.backend); this.enabled = b.isWebGPUBackend === true || !!b.parallel; if (!this.enabled) return;
    this.create = b.createRenderPipeline; this.draw = b.draw; const self = this;
    b.createRenderPipeline = function (object, promises) { const own = []; self.create.call(b, object, own); self.log?.push([Math.round(performance.now()), object.context.renderTarget?.texture?.name || object.context.renderTarget?.constructor.name || '画面', object.context.id, object.material.name || object.material.type, object.object.name || object.object.type]); for (const p of own) { self.total++; self.list.push(p.then(() => { self.ready++; }, () => { self.ready++; })); } promises?.push(...own); };
    b.draw = function (object, info) { if (b.get(object.pipeline).pipeline === undefined) return; self.draw.call(b, object, info); };
  }
  /** 発注済みがすべて揃うまで待つ */
  async done(report) { while (this.list.length) { const l = this.list.splice(0); let live = true; const all = Promise.all(l).then(() => { live = false; }); while (live) { await Promise.race([all, new Promise((r) => setTimeout(r, 120))]); await report?.(this.ready / Math.max(1, this.total)); } } }
  /** 以後は通常の作り方へ戻す */
  finish() { if (!this.enabled) return; this.backend.createRenderPipeline = this.create; this.backend.draw = this.draw; }
}
