# モジュール契約 (開発者向け)

作品名: **潮騒踏切 (Shiosai Crossing)**。湘南の実在の地形を土台にした独自作品。
既存アニメの場面・キャラクター・ロゴ・曲、鉄道会社の社章や実在企業のロゴは使わない。看板の文言・車両の意匠・番号は独自に作る。

## 形

```js
export async function create(ctx) {
  // ctx = { renderer, scene, camera, U, mats, quality }
  return {
    object,                 // THREE.Object3D (呼び出し側が scene に足す)
    update(frame) {},       // 毎フレーム。省略可
    colliders: [],          // 省略可: { type:'box', cx, cz, hx, hz, angle(rad, Y軸), y0, y1 } | { type:'circle', x, z, r, y0, y1 }
  };
}
```

- `frame = { dt, simDt, time, rate, rail, camera, night }`。`rail` は `src/rail/schedule.js` の `evaluateRail()` の戻り値。
- **動きは必ず `frame.time` / `frame.rail` / `U.time` の純粋関数にする。** `dt` の積分や `Date.now()`、`Math.random()` (毎フレーム) は禁止。
  一時停止・逆再生・シークで完全に同じ絵へ戻れることが作品の核。初期配置の乱数はシード付きで。
- `U` (`src/core/context.js`): `time, lightDir, lightColor, sunDir, night(0昼..1夜), wind, windPower` の uniform。
- `quality = { name:'Ultra'|'High'|'Medium'|'Low', vegetation:0..1, detail:0..1 }`
- 座標・寸法・配置は `src/world/layout.js` が唯一の定義元。原点は踏切中心のレール頭頂面、+X 東、+Z 海、Y 上、単位 m。
- 地面の高さは `groundY(x,z)`。地形・擁壁・路面・路面標示・海・空・遠景は別担当が作る。

## 素材

`three/webgpu` + TSL (`three/tsl`) を使う。`WebGLRenderer`・`ShaderMaterial`・`onBeforeCompile` は使えない。Three.js は r188。

- `mats.world(name, {scale,tint,rough,macro,rust,vertexTint,side,metal})` … 静的物。UV 不要のワールド投影
- `mats.local(name, {repeat,tint,rough,rust,metal,clearcoat,vertexTint,side})` … 動く物・小物。メッシュの UV を使う
- `mats.plain(hex, {rough,metal,side,emissive})` … 単色
- 名前: asphalt concrete concreteWall ringConcrete blockWall rock ballast sand soil stucco tileStone roofTile wood paintedMetal galvanized
- `vertexTint:true` は頂点色 (`color`, vec3, 線形) を掛ける。色違いを 1 マテリアルにまとめるのに使う

## 性能

- 目標は Apple M2 / 1080p / 60fps。**描画呼び出しを減らす**: 同じ素材の静的ジオメトリは `mergeGeometries` で統合、繰り返しは `InstancedMesh`。
- マテリアルの種類を増やさない (WebGPU のパイプライン生成は重い)。`castShadow` は影が見える物だけ。
- 新品に見せない。潮風による錆、雨だれ、日焼け、欠けを入れる。

## 確認

開発サーバーは起動済み: `http://127.0.0.1:5178/` (止めない・別ポートで増やさない)。

```bash
node tools/shot.mjs --url "http://127.0.0.1:5178/dev.html?m=rail/train&pos=9,3,9&look=0,1.5,0&fov=40&t=40&ground=-0.2" --out .shots/<担当名>-1.png
```

`m` はカンマ区切りで複数可。`t` は周期時刻 (秒)、`night=1` で夜、`sun=x,y,z`、`webgl` で WebGL 2。
複数視点は `--steps steps.json` でまとめると速い (`__dev.setView([x,y,z],[lx,ly,lz],fov)`, `__dev.setTime(t)`, `__dev.info()`)。
撮った PNG は Read で必ず目視し、直してから終える。1 回の実行は 1 分以内に収める。
