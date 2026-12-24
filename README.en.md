# Shiosai Crossing — 潮騒踏切

[日本語](README.md) | English

**[Try it in your browser](https://kumi0708.github.io/kamakura-crossing/)**

![Looking down the slope to the crossing and the sea](docs/media/hero.jpg)

A railway crossing sits at the foot of a slope, and right behind it is the sea. This is a walkable real-time 3D piece built on the terrain of Nissaka, a slope on the Shonan coast of Japan.
It renders with the Three.js WebGPU renderer and falls back to WebGL 2 where WebGPU is missing. It needs no external API and no server.

![The train hides the sea, then the sea returns](docs/media/pass.gif)

## What you can do

- **Walk** down the slope, over the crossing, along the coastal road and onto the beach. A lowered barrier stops you
- **Wait** as approach, warning, closing, passing and opening all follow the train's position on a single clock
- **Move time**: pause, slow motion, rewind, scrub, or call a train whenever you like
- **Change the light** through morning, noon, golden hour, sunset, blue hour and a moonlit night, on one continuous time of day
- **Shoot** with a fixed view, train follow, free flight, an automatic film camera, or photo mode (field of view, exposure, blur)

![From morning to moonlight](docs/media/times.jpg)

![Time of day in motion](docs/media/day.gif)

![At the crossing, beside the train, on the beach, at the station, from the air, and in the evening](docs/media/views.jpg)

## Controls

| Key | Action | Key | Action |
|---|---|---|---|
| `W A S D` / arrows | Walk, fly | `T` | Call a train |
| `Shift` | Jog | `Space` | Pause, play |
| Drag | Look around | `R` / `G` | Rewind (hold) / slow motion |
| `Q` `E` | Down, up (flight) | `N` | Next time of day |
| `1`–`6` | Walk, fly, train, fixed, film, photo | `M` / `F` | Sound / full screen |
| `H` | Hide the whole interface | `I` / `P` | Detailed stats / save a photo |

On touch devices, drag on the left side of the screen to walk and on the right side to look.

URL options: `?q=Ultra` (`High`, `Medium`, `Low`) sets quality, `?webgl` forces WebGL 2, `?hour=18.6` sets the time of day.

## Run it

Requires Node.js 22 or later.

```bash
npm install
npm run dev      # http://127.0.0.1:5178
```

```bash
npm test         # unit tests for the layout and the timetable
npm run build    # writes static files to dist/
```

### Publish on GitHub Pages

1. In the repository, set Settings → Pages → Source to "GitHub Actions"
2. Push to `main`. [.github/workflows/pages.yml](.github/workflows/pages.yml) tests, builds and publishes

The output uses relative paths, so it works under a sub-path as is.

## Performance

Measured on an Apple M2 (16 GB) in Chromium with a 1920×1080 window at device pixel ratio 2. Values are the median milliseconds per frame when rendering back to back; 16.7 ms or less corresponds to 60 fps.

| Quality | Output resolution (3D scale) | Slope | Train passing | Seaside | Aerial |
|---|---|---|---|---|---|
| High | 2860×1609 (56%) | 18.0 | 16.5 | 13.6 | 20.1 |
| Medium | 2231×1255 (60%) | 12.1 | 12.0 | 9.7 | 14.3 |
| Medium (WebGL 2) | 2231×1255 (60%) | 14.7 | 14.2 | 11.5 | 17.6 |
| Low | 1633×919 (67%) | 7.3 | 7.2 | 5.6 | 8.4 |

- Below 50 fps, the internal resolution drops automatically
- Ultra is meant for still images. It does not reach 60 fps on an M2
- The first launch takes about 15 seconds (High). Later launches are shorter because the browser caches the shaders
- To measure again, start the dev server and run `node tools/bench.mjs --q High --dpr 2`

## How it works

### System

```mermaid
flowchart LR
  clock["World clock<br/>core/clock.js"] --> rail["Timetable and crossing state<br/>rail/schedule.js"]
  tod["Time of day, sun and moon<br/>sky/timeofday.js"] --> sky["Sky and clouds<br/>sky/"]
  layout["Place definition<br/>world/layout.js"] --> world["Terrain, town, plants<br/>world/"]
  layout --> railway["Track, catenary, crossing, station<br/>rail/"]
  layout --> ocean["Sea<br/>ocean/"]
  rail --> railway
  rail --> train["Train<br/>rail/train.js"]
  rail --> cars["Cars<br/>traffic/"]
  rail --> audio["Spatial audio<br/>audio/"]
  clock --> ocean
  clock --> audio
  sky --> gi["Indirect light<br/>core/gi.js"]
  world --> gi
  ocean --> gi
  gi --> pipe["Render pipeline<br/>core/pipeline.js"]
  camera["Camera and walking<br/>camera/director.js"] --> pipe
  train --> pipe
  cars --> pipe
  railway --> pipe
```

The train, warning lights, barriers, cars, waves and sound are all computed from the world time alone. Nothing carries over from the previous frame, so the same time always gives the same scene, even after rewinding or jumping.

### Render pipeline

```mermaid
flowchart TD
  W["Wave synthesis<br/>3 tiles, displacement and slope"] --> S
  C["Cloud ray marching<br/>spread over dozens of frames"] --> S
  A["Atmospheric scattering tables"] --> S
  P["Light probe grid and environment cube"] --> S
  SH["Cascaded shadows<br/>3 cascades, variable penumbra"] --> S
  S["Main pass (HDR)<br/>colour, normal, velocity"] --> AO["GTAO"] --> CS["Contact shadows"] --> R["SSR (Ultra only)"] --> T["TAAU<br/>low resolution to output resolution"]
  T --> D["Depth of field (photo mode)"] --> B["Bloom"] --> E["Auto exposure"] --> K["Sharpening, local exposure"] --> L["Lens distortion, chromatic aberration"] --> F["Tone curve, vignette, grain"]
```

### Highlights

- **Sea** Waves from swell to ripples are split into three tiles (173 m, 34.7 m and 6.43 m) whose sizes avoid simple ratios, each summing dozens of Gerstner waves. Ripples too small to see survive as slope variance and return as roughness (LEAN mapping). One material handles average Fresnel, microfacet sun reflection, absorption and scattering in the water, and the foam of breakers and backwash
- **Sky** Its colour comes from Rayleigh and Mie scattering and ozone absorption. Clouds, sea reflections, haze and ambient light read the same table, so colours do not split at the horizon
- **Bounce light** A light probe grid around the slope and crossing is baked with one bounce, so sunlit asphalt lights the retaining walls. When the time of day moves, it is rebaked a few frames at a time
- **Terrain** The land used by roads and track is a distance function. The ground is cut at its edge and a retaining wall rises there, so walls follow the roads if you move them
- **Materials** Asphalt, concrete, masonry and rust are generated on the GPU at launch. There are no image files. Each pixel picks one of two differently rotated layers, which hides the repeating pattern. Patches, cracks, roadside sand, and the mud splash and moss at the foot of walls follow the ground height and the distance to its edge
- **Rock face** Strata and fracture noise carve the actual mesh. Darkness in the hollows and grass on the ledges follow that shape
- **Shadows** The distance to the occluder is searched, so nearby shadows are sharp and distant ones soft (a fixed softness on WebGL 2). Fine contact shadows are added in screen space
- **Resolution** The 3D scene is drawn at about 60% of the output resolution and rebuilt to full resolution from past frames. When the time or view jumps, past frames are discarded
- **Sound** Waves, warning bells, train, cars, birds and footsteps are synthesised with Web Audio and placed in space with HRTF. There are no recordings
- **Launch** All shader builds are issued in parallel before real rendering starts. The same approach on WebGL 2 cut the first launch from about 54 to 27 seconds. Built one by one, they took more than 50 seconds even on an M2

### Relation to the real place

| Based on reality | Staged for the piece |
|---|---|
| Relative positions and heights of the crossing, slope, track, coastal road and shoreline; the gradient (about 10–11% midway); road widths | The direction and height of the sun (chosen to light the sea well) and the train interval |
| Local features such as utility poles, retaining walls and the ring-patterned paving of the side road | Buildings, signs, the station name, and the design and numbers of the train |

The piece uses no scenes, characters, logos or music from any anime. The train "Shiogata S-12 / S-52" and the station "Shiomizaka" are fictional and unrelated to any railway company or real facility. If you visit the area, please keep off the crossing and roadway when taking photos, and be considerate of the people who live there.

## Current limits

- The sound was checked by measuring waveforms and timing. It has not been tuned by ear
- It has only been tested in Chromium on a Mac (M2). Safari, Firefox, Windows and real phones are untested
- You cannot walk up onto the station platform
- There are no passengers or driver on the train

## Folders

```text
src/core      clock, quality, indirect light, render pipeline, launch preparation
src/world     place definition, terrain, buildings, plants, street furniture, distance
src/rail      timetable, track, catenary, crossing, station, train
src/ocean     wave synthesis, shoreline, sea surface
src/sky       time of day, atmosphere, clouds
src/traffic   cars
src/audio     spatial audio
src/camera    walking and cameras
src/materials procedural materials
tools         capture, automated interaction checks, benchmark
```

Conventions for developers are in [docs/MODULE_CONTRACT.md](docs/MODULE_CONTRACT.md) (Japanese).

## License and credits

- Source code: [MIT License](LICENSE)
- Rendering library: [Three.js](https://threejs.org/) (MIT License)
- Positions are simplified from data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) (ODbL). This applies to `src/world/layout.js`
- Heights are informed by the [elevation tiles of the Geospatial Information Authority of Japan](https://maps.gsi.go.jp/development/ichiran.html), adapted for this piece
- All 3D models, textures and sounds were generated procedurally for this piece. No external assets are included
